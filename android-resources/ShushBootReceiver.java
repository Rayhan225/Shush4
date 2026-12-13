package app.shush.messenger;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

import androidx.core.content.ContextCompat;

/**
 * Automatically restarts ShushKeepAliveService after a device reboot
 * if an active Shush identity is configured.
 */
public class ShushBootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(action)
                && !"android.intent.action.QUICKBOOT_POWERON".equals(action)) {
            return;
        }
        SharedPreferences prefs = context.getSharedPreferences("shush_keepalive_prefs", Context.MODE_PRIVATE);
        String rid = prefs.getString("rendezvous_id", "");
        if (rid == null || rid.trim().isEmpty()) return;

        Intent svc = new Intent(context, ShushKeepAliveService.class);
        svc.setAction(ShushKeepAliveService.ACTION_START);
        svc.putExtra(ShushKeepAliveService.EXTRA_RENDEZVOUS_ID, rid.trim());
        ContextCompat.startForegroundService(context, svc);
    }
}
