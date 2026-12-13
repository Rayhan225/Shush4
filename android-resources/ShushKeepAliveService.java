package app.shush.messenger;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.SystemClock;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;

import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/**
 * Persistent lightweight Android Foreground Service that maintains a TLS MQTT 3.1.1
 * connection to the Shush mesh broker even when the app is closed or swiped from recents.
 * Fires instant high-priority notifications for incoming messages, calls, contact adds, and pings
 * without keeping a heavy WebView alive in the background.
 */
public class ShushKeepAliveService extends Service {
    public static final String ACTION_START = "app.shush.messenger.ACTION_START_KEEPALIVE";
    public static final String ACTION_STOP = "app.shush.messenger.ACTION_STOP_KEEPALIVE";
    public static final String EXTRA_RENDEZVOUS_ID = "rendezvousId";

    private static final String PREFS_NAME = "shush_keepalive_prefs";
    private static final String PREF_RENDEZVOUS_ID = "rendezvous_id";

    private static final String CHANNEL_SERVICE = "shush_relay_service_v1";
    private static final String CHANNEL_ALERTS = "shush_alerts_v1";
    private static final int NOTIF_ID_FOREGROUND = 41001;

    private static final String MQTT_HOST = "broker.emqx.io";
    private static final int MQTT_PORT = 8883;

    public static volatile boolean isAppForeground = false;

    private final AtomicBoolean running = new AtomicBoolean(false);
    private final Set<String> seenPacketIds = Collections.synchronizedSet(new LinkedHashSet<>());
    private final java.util.Map<String, Integer> unreadBySender = new java.util.concurrent.ConcurrentHashMap<>();
    private Thread workerThread;
    private volatile SSLSocket activeSocket;
    private volatile String activeRendezvousId = "";
    private int packetIdCounter = 1;

    @Override
    public void onCreate() {
        super.onCreate();
        ensureNotificationChannels();
    }

    @Override
    public int onStartCommand(@Nullable Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;
        if (ACTION_STOP.equals(action)) {
            saveRendezvousId("");
            running.set(false);
            closeActiveSocket();
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
            stopSelf();
            return START_NOT_STICKY;
        }

        String rid = intent != null ? intent.getStringExtra(EXTRA_RENDEZVOUS_ID) : null;
        if (rid != null && !rid.trim().isEmpty()) {
            rid = rid.trim();
            saveRendezvousId(rid);
        } else {
            rid = loadRendezvousId();
        }

        if (rid == null || rid.isEmpty()) {
            stopSelf();
            return START_NOT_STICKY;
        }

        startInForeground();

        if (!rid.equals(activeRendezvousId) || !running.get()) {
            activeRendezvousId = rid;
            restartWorker();
        }

        return START_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        super.onTaskRemoved(rootIntent);
        String rid = loadRendezvousId();
        if (rid != null && !rid.isEmpty()) {
            Intent restartIntent = new Intent(getApplicationContext(), ShushKeepAliveService.class);
            restartIntent.setAction(ACTION_START);
            restartIntent.putExtra(EXTRA_RENDEZVOUS_ID, rid);
            PendingIntent pi = PendingIntent.getService(
                    getApplicationContext(),
                    41002,
                    restartIntent,
                    PendingIntent.FLAG_ONE_SHOT | PendingIntent.FLAG_IMMUTABLE
            );
            AlarmManager am = (AlarmManager) getSystemService(Context.ALARM_SERVICE);
            if (am != null) {
                am.set(AlarmManager.ELAPSED_REALTIME, SystemClock.elapsedRealtime() + 800, pi);
            }
        }
    }

    @Override
    public void onDestroy() {
        running.set(false);
        closeActiveSocket();
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void startInForeground() {
        Intent launchIntent = new Intent(this, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(
                this,
                0,
                launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Notification notif = new NotificationCompat.Builder(this, CHANNEL_SERVICE)
                .setContentTitle("Shush")
                .setContentText("Encrypted instant relay active")
                .setSmallIcon(R.drawable.ic_stat_shush)
                .setOngoing(true)
                .setSilent(true)
                .setPriority(NotificationCompat.PRIORITY_MIN)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .setContentIntent(pi)
                .build();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                    NOTIF_ID_FOREGROUND,
                    notif,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            );
        } else {
            startForeground(NOTIF_ID_FOREGROUND, notif);
        }
    }

    private void ensureNotificationChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        NotificationChannel serviceChan = new NotificationChannel(
                CHANNEL_SERVICE,
                "Shush Background Relay",
                NotificationManager.IMPORTANCE_MIN
        );
        serviceChan.setShowBadge(false);
        serviceChan.setSound(null, null);
        nm.createNotificationChannel(serviceChan);

        NotificationChannel alertChan = new NotificationChannel(
                CHANNEL_ALERTS,
                "Messages & Calls",
                NotificationManager.IMPORTANCE_HIGH
        );
        alertChan.enableVibration(true);
        alertChan.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        nm.createNotificationChannel(alertChan);
    }

    private void saveRendezvousId(String rid) {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        prefs.edit().putString(PREF_RENDEZVOUS_ID, rid).apply();
    }

    private String loadRendezvousId() {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        return prefs.getString(PREF_RENDEZVOUS_ID, "");
    }

    private void closeActiveSocket() {
        SSLSocket s = activeSocket;
        activeSocket = null;
        if (s != null) {
            try {
                s.close();
            } catch (Exception ignored) {
                // Ignore
            }
        }
    }

    private void restartWorker() {
        running.set(false);
        closeActiveSocket();
        if (workerThread != null) {
            workerThread.interrupt();
        }
        running.set(true);
        workerThread = new Thread(this::runMqttLoop, "ShushKeepAliveMqtt");
        workerThread.setDaemon(true);
        workerThread.start();
    }

    private void runMqttLoop() {
        long backoffMs = 1000L;
        while (running.get()) {
            String rid = activeRendezvousId;
            if (rid == null || rid.isEmpty()) break;

            SSLSocket socket = null;
            Thread pingThread = null;
            try {
                SSLSocketFactory factory = (SSLSocketFactory) SSLSocketFactory.getDefault();
                socket = (SSLSocket) factory.createSocket();
                socket.connect(new InetSocketAddress(MQTT_HOST, MQTT_PORT), 8000);
                socket.setSoTimeout(75000);
                socket.startHandshake();
                activeSocket = socket;

                OutputStream out = socket.getOutputStream();
                InputStream in = socket.getInputStream();

                String clientId = "shbg_" + rid.substring(0, Math.min(10, rid.length()))
                        + "_" + Long.toHexString(System.nanoTime() & 0xFFFFFL);
                synchronized (out) {
                    out.write(buildConnectPacket(clientId, 55));
                    out.flush();
                }

                MqttPacket connack = readPacket(in);
                if (connack == null || connack.type != 2 || connack.payload.length < 2 || connack.payload[1] != 0) {
                    throw new IOException("MQTT CONNACK rejected");
                }

                backoffMs = 1000L;

                String inboxTopic = "shush/v2/in/" + rid;
                String queueTopic = "shush/v2/q/" + rid + "/+";
                synchronized (out) {
                    out.write(buildSubscribePacket(nextPacketId(), new String[]{inboxTopic, queueTopic}));
                    out.flush();
                }

                final OutputStream pingOut = out;
                final SSLSocket pingSocket = socket;
                pingThread = new Thread(() -> {
                    while (running.get() && activeSocket == pingSocket && !pingSocket.isClosed()) {
                        try {
                            Thread.sleep(42000L);
                            if (!running.get() || activeSocket != pingSocket || pingSocket.isClosed()) break;
                            synchronized (pingOut) {
                                pingOut.write(new byte[]{(byte) 0xC0, 0x00});
                                pingOut.flush();
                            }
                        } catch (InterruptedException ie) {
                            break;
                        } catch (Exception e) {
                            try {
                                pingSocket.close();
                            } catch (Exception ignored) {
                                // Ignore
                            }
                            break;
                        }
                    }
                }, "ShushMqttPing");
                pingThread.setDaemon(true);
                pingThread.start();

                while (running.get() && activeSocket == socket) {
                    MqttPacket pkt = readPacket(in);
                    if (pkt == null) break;
                    if (pkt.type == 3) {
                        handlePublishPacket(pkt.flags, pkt.payload);
                    }
                }
            } catch (Exception ignored) {
                // Reconnect cleanly with backoff
            } finally {
                if (pingThread != null) pingThread.interrupt();
                if (socket != null) {
                    try {
                        socket.close();
                    } catch (Exception ignored) {
                        // Ignore
                    }
                }
                if (activeSocket == socket) activeSocket = null;
            }

            if (!running.get()) break;
            try {
                Thread.sleep(backoffMs);
            } catch (InterruptedException ie) {
                if (!running.get()) break;
            }
            backoffMs = Math.min(backoffMs * 2L, 15000L);
        }
    }

    private void handlePublishPacket(int flags, byte[] payload) {
        if (isAppForeground) return;
        if (payload.length < 2) return;
        int topicLen = ((payload[0] & 0xFF) << 8) | (payload[1] & 0xFF);
        if (2 + topicLen > payload.length) return;
        int qos = (flags >> 1) & 0x03;
        int offset = 2 + topicLen + (qos > 0 ? 2 : 0);
        if (offset >= payload.length) return;

        String jsonStr = new String(payload, offset, payload.length - offset, StandardCharsets.UTF_8).trim();
        if (jsonStr.isEmpty()) return;

        try {
            JSONObject obj = new JSONObject(jsonStr);
            String type = obj.optString("type", "");
            String dedupeKey = "";
            String title = "Shush";
            String body = "";
            boolean isCall = false;

            String notifGroupKey = "";
            if ("relay:envelope".equals(type)) {
                String mid = obj.optString("messageId", "");
                String senderId = obj.optString("senderRendezvousId", "peer");
                dedupeKey = "env:" + mid;
                notifGroupKey = "msg:" + senderId;
                title = obj.optString("senderDisplayName", "New message");
                int count = unreadBySender.getOrDefault(senderId, 0) + 1;
                unreadBySender.put(senderId, count);
                body = count > 1 ? count + " new encrypted messages" : "New encrypted message";
            } else if ("contact:add".equals(type)) {
                String aid = obj.optString("addId", "");
                String senderId = obj.optString("senderRendezvousId", "peer");
                dedupeKey = "cadd:" + aid;
                notifGroupKey = "cadd:" + senderId;
                String name = obj.optString("senderDisplayName", "Someone");
                title = "New Contact";
                body = name + " added you on Shush";
            } else if ("ping:tap".equals(type)) {
                String pid = obj.optString("pingId", "");
                String senderId = obj.optString("senderRendezvousId", "peer");
                dedupeKey = "ping:" + pid;
                notifGroupKey = "ping:single";
                title = obj.optString("senderDisplayName", "Contact");
                String kind = obj.optString("kind", "ping");
                body = "thinking".equals(kind) ? "Is thinking of you ✨" : "tap".equals(kind) ? "Tapped you 👋" : "Pinged you ⚡";
            } else if ("call:missed".equals(type)) {
                String cid = obj.optString("callId", "");
                String senderId = obj.optString("senderRendezvousId", "peer");
                dedupeKey = "cmiss:" + cid;
                notifGroupKey = "call:" + senderId;
                title = obj.optString("senderDisplayName", "Contact");
                String mode = obj.optString("mode", "voice");
                body = "Missed " + mode + " call";
            } else if ("signal:receive".equals(type)) {
                JSONObject sig = obj.optJSONObject("signal");
                String callEvent = sig != null ? sig.optString("callEvent", "") : "";
                JSONObject sdp = sig != null ? sig.optJSONObject("sdp") : null;
                String fromId = obj.optString("fromRendezvousId", "peer");
                String callId = sig != null ? sig.optString("callId", "") : "";

                if ("hangup".equals(callEvent) || "decline".equals(callEvent)) {
                    NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                    if (nm != null) {
                        int cancelId = ("call:" + fromId).hashCode();
                        nm.cancel(cancelId == NOTIF_ID_FOREGROUND ? cancelId + 1 : cancelId);
                    }
                    return;
                }

                if ("invite".equals(callEvent) || (sdp != null && "offer".equals(sdp.optString("type", "")))) {
                    String sigId = !callId.isEmpty()
                            ? callId
                            : obj.optString("signalId", String.valueOf(System.currentTimeMillis()));
                    dedupeKey = "call:" + sigId;
                    notifGroupKey = "call:" + fromId;
                    JSONObject meta = obj.optJSONObject("callMeta");
                    title = meta != null ? meta.optString("callerName", "Incoming call") : "Incoming call";
                    String mode = sig != null && !sig.optString("mode", "").isEmpty()
                            ? sig.optString("mode", "voice")
                            : (meta != null ? meta.optString("mode", "voice") : "voice");
                    body = "Incoming " + mode + " call…";
                    isCall = true;
                } else {
                    return;
                }
            } else {
                return;
            }

            if (!dedupeKey.isEmpty() && !seenPacketIds.add(dedupeKey)) {
                return;
            }
            if (seenPacketIds.size() > 400) {
                seenPacketIds.clear();
            }

            postAlertNotification(title, body, notifGroupKey.hashCode(), isCall);
        } catch (Exception ignored) {
            // Ignore malformed packets
        }
    }

    private void postAlertNotification(String title, String body, int notifId, boolean isCall) {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        Intent launchIntent = new Intent(this, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(
                this,
                notifId,
                launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ALERTS)
                .setContentTitle(title)
                .setContentText(body)
                .setSmallIcon(R.drawable.ic_stat_shush)
                .setAutoCancel(true)
                .setOnlyAlertOnce(false)
                .setGroup("shush_messages_group")
                .setPriority(isCall ? NotificationCompat.PRIORITY_MAX : NotificationCompat.PRIORITY_HIGH)
                .setCategory(isCall ? NotificationCompat.CATEGORY_CALL : NotificationCompat.CATEGORY_MESSAGE)
                .setDefaults(NotificationCompat.DEFAULT_ALL)
                .setContentIntent(pi);

        int safeId = notifId == NOTIF_ID_FOREGROUND ? notifId + 1 : notifId;
        nm.notify(safeId, builder.build());
    }

    public static void clearAlertNotifications(Context ctx) {
        if (ctx == null) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            for (android.service.notification.StatusBarNotification sbn : nm.getActiveNotifications()) {
                if (sbn.getId() != NOTIF_ID_FOREGROUND) {
                    nm.cancel(sbn.getTag(), sbn.getId());
                }
            }
        }
    }

    private synchronized int nextPacketId() {
        packetIdCounter = (packetIdCounter % 65534) + 1;
        return packetIdCounter;
    }

    private static byte[] encodeUtf8String(String s) {
        byte[] utf8 = s.getBytes(StandardCharsets.UTF_8);
        byte[] out = new byte[2 + utf8.length];
        out[0] = (byte) ((utf8.length >> 8) & 0xFF);
        out[1] = (byte) (utf8.length & 0xFF);
        System.arraycopy(utf8, 0, out, 2, utf8.length);
        return out;
    }

    private static void writeRemainingLength(ByteArrayOutputStream out, int len) {
        int x = len;
        do {
            int encoded = x % 128;
            x /= 128;
            if (x > 0) encoded |= 128;
            out.write(encoded);
        } while (x > 0);
    }

    private static byte[] buildConnectPacket(String clientId, int keepAliveSec) throws IOException {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        body.write(encodeUtf8String("MQTT"));
        body.write(0x04); // MQTT 3.1.1
        body.write(0x02); // Clean session
        body.write((keepAliveSec >> 8) & 0xFF);
        body.write(keepAliveSec & 0xFF);
        body.write(encodeUtf8String(clientId));
        byte[] bodyBytes = body.toByteArray();

        ByteArrayOutputStream pkt = new ByteArrayOutputStream();
        pkt.write(0x10);
        writeRemainingLength(pkt, bodyBytes.length);
        pkt.write(bodyBytes);
        return pkt.toByteArray();
    }

    private static byte[] buildSubscribePacket(int packetId, String[] topics) throws IOException {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        body.write((packetId >> 8) & 0xFF);
        body.write(packetId & 0xFF);
        for (String t : topics) {
            body.write(encodeUtf8String(t));
            body.write(0x00); // QoS 0
        }
        byte[] bodyBytes = body.toByteArray();

        ByteArrayOutputStream pkt = new ByteArrayOutputStream();
        pkt.write(0x82);
        writeRemainingLength(pkt, bodyBytes.length);
        pkt.write(bodyBytes);
        return pkt.toByteArray();
    }

    private static class MqttPacket {
        final int type;
        final int flags;
        final byte[] payload;

        MqttPacket(int type, int flags, byte[] payload) {
            this.type = type;
            this.flags = flags;
            this.payload = payload;
        }
    }

    @Nullable
    private static MqttPacket readPacket(InputStream in) throws IOException {
        int first = in.read();
        if (first < 0) return null;
        int type = (first >> 4) & 0x0F;
        int flags = first & 0x0F;

        int multiplier = 1;
        int remainingLength = 0;
        int count = 0;
        int digit;
        do {
            digit = in.read();
            if (digit < 0) return null;
            remainingLength += (digit & 0x7F) * multiplier;
            multiplier *= 128;
            if (++count > 4) throw new IOException("Malformed MQTT remaining length");
        } while ((digit & 0x80) != 0);

        byte[] payload = new byte[remainingLength];
        if (remainingLength > 0) {
            DataInputStream dis = new DataInputStream(in);
            dis.readFully(payload);
        }
        return new MqttPacket(type, flags, payload);
    }
}
