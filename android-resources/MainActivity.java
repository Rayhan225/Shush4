package app.shush.messenger;

import android.Manifest;
import android.accounts.Account;
import android.accounts.AccountManager;
import android.app.Activity;
import android.app.KeyguardManager;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.IntentSender;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.drawable.Icon;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.app.ActivityCompat;
import androidx.core.app.RemoteInput;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ContentInfoCompat;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;
import com.google.android.gms.auth.GoogleAuthException;
import com.google.android.gms.auth.GoogleAuthUtil;
import com.google.android.gms.auth.UserRecoverableAuthException;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.Scope;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executor;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

public class MainActivity extends BridgeActivity {
    private static final int SHUSH_PERM_REQUEST_CODE = 7001;
    private static final int REQ_GOOGLE_ACCOUNT_PICKER = 7101;
    private static final int REQ_GOOGLE_DRIVE_CONSENT = 7102;
    private static final int REQ_GOOGLE_DRIVE_AUTHZ = 7103;
    private static final String KEYSTORE_PROVIDER = "AndroidKeyStore";
    private static final String BIOMETRIC_KEY_ALIAS = "shush_biometric_vault_key_v1";
    private static final String SECURE_PREFS_NAME = "shush_secure_keystore_prefs";
    private static final String PREF_SEALED_SECRET = "sealed_unlock_secret";
    private static final String PREF_SEALED_IV = "sealed_unlock_iv";
    private static final String PREF_LINKED_GOOGLE_EMAIL = "linked_google_drive_email";

    private ConnectivityManager connectivityManager;
    private ConnectivityManager.NetworkCallback networkCallback;
    private String pendingSharedText = "";
    private volatile String pendingSharedPayloadJson = "";
    private volatile String pendingNotificationActionJson = "";
    private volatile boolean currentlyOnline = true;
    private volatile boolean secureWindowFlag = false;
    private BiometricPrompt activeBiometricPrompt = null;
    private final ExecutorService mediaExecutor = Executors.newFixedThreadPool(2);
    private volatile String pendingDriveAuthRequestId = "";
    private volatile String pendingDriveAccountEmail = "";
    private volatile String pendingDriveScope = "https://www.googleapis.com/auth/drive.appdata";

    private static final class NativeFileSaveSession {
        final OutputStream outputStream;
        final Uri mediaStoreUri;
        final File legacyFile;

        NativeFileSaveSession(OutputStream outputStream, Uri mediaStoreUri, File legacyFile) {
            this.outputStream = outputStream;
            this.mediaStoreUri = mediaStoreUri;
            this.legacyFile = legacyFile;
        }
    }

    private final ConcurrentHashMap<String, NativeFileSaveSession> activeNativeFileSaves = new ConcurrentHashMap<>();

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Keep WebView cleanly below the Android status bar and above the gesture nav bar & native keyboard on every device
        Window window = getWindow();
        WindowCompat.setDecorFitsSystemWindows(window, true);
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        applySystemBarAppearance("#09121E", true);

        View rootContent = findViewById(android.R.id.content);
        if (rootContent != null) {
            ViewCompat.setOnApplyWindowInsetsListener(rootContent, (v, insets) -> {
                Insets imeInsets = insets.getInsets(WindowInsetsCompat.Type.ime());
                Insets sysInsets = insets.getInsets(WindowInsetsCompat.Type.systemBars());
                int bottomPad = Math.max(0, imeInsets.bottom - sysInsets.bottom);
                v.setPadding(0, 0, 0, bottomPad);
                return insets;
            });
        }

        captureShareIntent(getIntent());
        captureNotificationActionIntent(getIntent());
        configureWebView();
        registerBackNavigationHandler();
        registerNetworkMonitor();
        requestEssentialPermissionsIfNeeded();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (captureShareIntent(intent)) {
            dispatchPendingShareToWeb();
        }
        if (captureNotificationActionIntent(intent)) {
            dispatchPendingNotificationActionToWeb();
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        ShushKeepAliveService.isAppForeground = true;
        ShushKeepAliveService.clearAlertNotifications(this);
    }

    @Override
    public void onPause() {
        ShushKeepAliveService.isAppForeground = false;
        super.onPause();
    }

    @Override
    public void onDestroy() {
        ShushKeepAliveService.isAppForeground = false;
        applyCallAudioMode(false, false);
        super.onDestroy();
        mediaExecutor.shutdownNow();
        if (connectivityManager != null && networkCallback != null) {
            try {
                connectivityManager.unregisterNetworkCallback(networkCallback);
            } catch (Exception ignored) {
                // Already unregistered
            }
        }
    }

    @SuppressWarnings("deprecation")
    private void applyCallAudioMode(boolean inCall, boolean speakerOn) {
        runOnUiThread(() -> {
            try {
                AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
                if (am == null) return;
                if (!inCall) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        am.clearCommunicationDevice();
                    } else {
                        am.setSpeakerphoneOn(false);
                    }
                    am.setMode(AudioManager.MODE_NORMAL);
                    return;
                }
                am.setMode(AudioManager.MODE_IN_COMMUNICATION);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    List<AudioDeviceInfo> devices = am.getAvailableCommunicationDevices();
                    int targetType = speakerOn
                            ? AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
                            : AudioDeviceInfo.TYPE_BUILTIN_EARPIECE;
                    AudioDeviceInfo chosen = null;
                    for (AudioDeviceInfo dev : devices) {
                        if (dev.getType() == targetType) {
                            chosen = dev;
                            break;
                        }
                    }
                    if (chosen != null) {
                        am.setCommunicationDevice(chosen);
                    } else if (!speakerOn) {
                        am.clearCommunicationDevice();
                    }
                } else {
                    am.setSpeakerphoneOn(speakerOn);
                }
            } catch (Exception ignored) {
                // Keep default audio routing on unsupported devices
            }
        });
    }

    private void registerBackNavigationHandler() {
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (getBridge() == null || getBridge().getWebView() == null) {
                    moveTaskToBack(true);
                    return;
                }
                WebView webView = getBridge().getWebView();
                webView.evaluateJavascript(
                        "(function(){try{return window.__shushHandleBack ? (window.__shushHandleBack() ? 'true' : 'false') : 'false';}catch(e){return 'false';}})()",
                        value -> {
                            boolean handled = value != null && value.contains("true");
                            if (!handled) {
                                // At root Chats screen -> minimize smoothly without killing active state
                                moveTaskToBack(true);
                            }
                        }
                );
            }
        });
    }

    private void applySystemBarAppearance(String hexColor, boolean isDarkTheme) {
        runOnUiThread(() -> {
            try {
                Window window = getWindow();
                int color = Color.parseColor(hexColor);
                window.setStatusBarColor(color);
                window.setNavigationBarColor(color);
                WindowInsetsControllerCompat controller =
                        WindowCompat.getInsetsController(window, window.getDecorView());
                if (controller != null) {
                    controller.setAppearanceLightStatusBars(!isDarkTheme);
                    controller.setAppearanceLightNavigationBars(!isDarkTheme);
                }
            } catch (Exception ignored) {
                // Keep default system bar color
            }
        });
    }

    private void applySecureWindowFlag(boolean enabled) {
        secureWindowFlag = enabled;
        runOnUiThread(() -> {
            try {
                if (enabled) {
                    getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
                } else {
                    getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
                }
            } catch (Exception ignored) {
                // Ignore unsupported OEM window flags
            }
        });
    }

    private void configureWebView() {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        WebView webView = getBridge().getWebView();
        // Hide ugly native Android scrollbars completely
        webView.setVerticalScrollBarEnabled(false);
        webView.setHorizontalScrollBarEnabled(false);

        WebSettings settings = webView.getSettings();
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        // Strip WebView '; wv)' marker so OAuth web fallback never hits 403 disallowed_useragent
        String defaultUa = settings.getUserAgentString();
        if (defaultUa != null && defaultUa.contains("; wv")) {
            settings.setUserAgentString(
                    defaultUa.replace("; wv)", ")").replace("Version/4.0 ", "")
            );
        }

        // Expose native Android bridge for biometrics, Android Keystore, FLAG_SECURE, permissions, network, share target, Google Drive account sync, and system bars
        webView.addJavascriptInterface(new ShushAndroidJsBridge(), "ShushAndroid");

        // Accept images, GIFs, and stickers inserted directly from ANY Android keyboard (Gboard, Samsung Keyboard, SwiftKey, etc.)
        ViewCompat.setOnReceiveContentListener(
                webView,
                new String[]{"image/*"},
                (view, payload) -> {
                    try {
                        ClipData clip = payload.getClip();
                        if (clip != null && clip.getItemCount() > 0) {
                            Uri uri = clip.getItemAt(0).getUri();
                            if (uri != null) {
                                handleKeyboardMediaUriAsync(uri);
                                return null;
                            }
                        }
                    } catch (Exception ignored) {
                        // Fall through to default WebView handling
                    }
                    return payload;
                }
        );
    }

    private void handleKeyboardMediaUriAsync(Uri uri) {
        mediaExecutor.execute(() -> {
            try {
                String mime = getContentResolver().getType(uri);
                if (mime == null || !mime.startsWith("image/")) {
                    mime = "image/png";
                }
                final int maxBytes = 6 * 1024 * 1024;
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                try (InputStream is = getContentResolver().openInputStream(uri)) {
                    if (is == null) return;
                    byte[] buf = new byte[16384];
                    int total = 0;
                    int n;
                    while ((n = is.read(buf)) != -1) {
                        total += n;
                        if (total > maxBytes) return;
                        baos.write(buf, 0, n);
                    }
                }
                String b64 = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
                String dataUrl = "data:" + mime + ";base64," + b64;
                JSONObject detail = new JSONObject();
                detail.put("dataUrl", dataUrl);
                detail.put("mimeType", mime);
                dispatchEventToWeb("shush:keyboard-media", detail.toString());
            } catch (Exception ignored) {
                // Ignore unreadable URI
            }
        });
    }

    private void requestEssentialPermissionsIfNeeded() {
        List<String> needed = new ArrayList<>();
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
                != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.CAMERA);
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.RECORD_AUDIO);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.POST_NOTIFICATIONS);
            }
        }
        if (!needed.isEmpty()) {
            ActivityCompat.requestPermissions(
                    this,
                    needed.toArray(new String[0]),
                    SHUSH_PERM_REQUEST_CODE
            );
        }
    }

    @Override
    public void onRequestPermissionsResult(
            int requestCode,
            @NonNull String[] permissions,
            @NonNull int[] grantResults
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == SHUSH_PERM_REQUEST_CODE) {
            dispatchEventToWeb("shush:permissions-updated", buildPermissionStatesJson());
        }
    }

    private String buildPermissionStatesJson() {
        try {
            JSONObject obj = new JSONObject();
            boolean cam = ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
                    == PackageManager.PERMISSION_GRANTED;
            boolean mic = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                    == PackageManager.PERMISSION_GRANTED;
            boolean notif = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
                    || ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                    == PackageManager.PERMISSION_GRANTED;
            obj.put("camera", cam ? "Ready" : "On demand");
            obj.put("microphone", mic ? "Ready" : "On demand");
            obj.put("notifications", notif ? "Ready" : "On demand");
            return obj.toString();
        } catch (Exception e) {
            return "{}";
        }
    }

    // --- Android Keystore Hardware-Backed Secret Sealing (NEVER exposed directly to JS) ---

    private SecretKey getOrCreateKeystoreKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance(KEYSTORE_PROVIDER);
        keyStore.load(null);
        if (keyStore.containsAlias(BIOMETRIC_KEY_ALIAS)) {
            KeyStore.Entry entry = keyStore.getEntry(BIOMETRIC_KEY_ALIAS, null);
            if (entry instanceof KeyStore.SecretKeyEntry) {
                return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
            }
        }

        KeyGenerator keyGenerator = KeyGenerator.getInstance(
                KeyProperties.KEY_ALGORITHM_AES,
                KEYSTORE_PROVIDER
        );
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
                BIOMETRIC_KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setRandomizedEncryptionRequired(true)
                .build();
        keyGenerator.init(spec);
        return keyGenerator.generateKey();
    }

    private boolean sealUnlockSecretInKeystore(String plainSecret) {
        if (plainSecret == null || plainSecret.isEmpty()) return false;
        try {
            SecretKey key = getOrCreateKeystoreKey();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key);
            byte[] iv = cipher.getIV();
            byte[] cipherBytes = cipher.doFinal(plainSecret.getBytes(StandardCharsets.UTF_8));

            SharedPreferences prefs = getSharedPreferences(SECURE_PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit()
                    .putString(PREF_SEALED_IV, Base64.encodeToString(iv, Base64.NO_WRAP))
                    .putString(PREF_SEALED_SECRET, Base64.encodeToString(cipherBytes, Base64.NO_WRAP))
                    .apply();
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private String unsealUnlockSecretFromKeystore() {
        try {
            SharedPreferences prefs = getSharedPreferences(SECURE_PREFS_NAME, Context.MODE_PRIVATE);
            String ivB64 = prefs.getString(PREF_SEALED_IV, null);
            String cipherB64 = prefs.getString(PREF_SEALED_SECRET, null);
            if (ivB64 == null || cipherB64 == null) return null;

            SecretKey key = getOrCreateKeystoreKey();
            byte[] iv = Base64.decode(ivB64, Base64.NO_WRAP);
            byte[] cipherBytes = Base64.decode(cipherB64, Base64.NO_WRAP);

            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, iv));
            byte[] plainBytes = cipher.doFinal(cipherBytes);
            return new String(plainBytes, StandardCharsets.UTF_8);
        } catch (Exception e) {
            return null;
        }
    }

    private boolean hasSealedUnlockSecret() {
        try {
            SharedPreferences prefs = getSharedPreferences(SECURE_PREFS_NAME, Context.MODE_PRIVATE);
            return prefs.contains(PREF_SEALED_SECRET) && prefs.contains(PREF_SEALED_IV);
        } catch (Exception e) {
            return false;
        }
    }

    private void clearSealedUnlockSecret() {
        try {
            SharedPreferences prefs = getSharedPreferences(SECURE_PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit().remove(PREF_SEALED_SECRET).remove(PREF_SEALED_IV).apply();
        } catch (Exception ignored) {
            // Ignore
        }
        try {
            KeyStore keyStore = KeyStore.getInstance(KEYSTORE_PROVIDER);
            keyStore.load(null);
            if (keyStore.containsAlias(BIOMETRIC_KEY_ALIAS)) {
                keyStore.deleteEntry(BIOMETRIC_KEY_ALIAS);
            }
        } catch (Exception ignored) {
            // Ignore
        }
    }

    // --- Real Android BiometricPrompt & Device Credential Integration ---

    private String buildSecurityCapabilitiesJson() {
        try {
            BiometricManager bm = BiometricManager.from(this);
            int strongStatus = bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG);
            int weakStatus = bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_WEAK);
            boolean strongOk = strongStatus == BiometricManager.BIOMETRIC_SUCCESS;
            boolean weakOk = weakStatus == BiometricManager.BIOMETRIC_SUCCESS;
            boolean biometricEnrolled = strongOk || weakOk;
            boolean noneEnrolled = !biometricEnrolled && (
                    strongStatus == BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED
                            || weakStatus == BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED
            );

            KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
            boolean deviceSecure = km != null && km.isDeviceSecure();

            PackageManager pm = getPackageManager();
            boolean hasFingerprint = pm.hasSystemFeature(PackageManager.FEATURE_FINGERPRINT);
            boolean hasFace = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                    && pm.hasSystemFeature(PackageManager.FEATURE_FACE);
            boolean hasIris = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                    && pm.hasSystemFeature(PackageManager.FEATURE_IRIS);
            boolean hasHardware = hasFingerprint || hasFace || hasIris || biometricEnrolled || noneEnrolled;

            JSONObject obj = new JSONObject();
            obj.put("nativeAndroid", true);
            obj.put("available", biometricEnrolled || deviceSecure);
            obj.put("biometricEnrolled", biometricEnrolled);
            obj.put("noneEnrolled", noneEnrolled);
            obj.put("hasHardware", hasHardware);
            obj.put("strongAvailable", strongOk);
            obj.put("weakAvailable", weakOk);
            obj.put("deviceSecure", deviceSecure);
            obj.put("hasFingerprint", hasFingerprint);
            obj.put("hasFace", hasFace);
            obj.put("hasSealedKey", hasSealedUnlockSecret());
            obj.put("secureWindow", secureWindowFlag);
            return obj.toString();
        } catch (Exception e) {
            return "{\"nativeAndroid\":true,\"available\":false,\"biometricEnrolled\":false,\"deviceSecure\":false,\"hasSealedKey\":false}";
        }
    }

    private void dispatchBiometricResult(
            String requestId,
            boolean ok,
            String mode,
            String secret,
            int errorCode,
            String errorMessage,
            String authType
    ) {
        try {
            JSONObject detail = new JSONObject();
            detail.put("requestId", requestId);
            detail.put("ok", ok);
            detail.put("mode", mode);
            if (secret != null) {
                detail.put("secret", secret);
            }
            detail.put("errorCode", errorCode);
            if (errorMessage != null) {
                detail.put("errorMessage", errorMessage);
            }
            if (authType != null) {
                detail.put("authType", authType);
            }
            dispatchEventToWeb("shush:biometric-result", detail.toString());
        } catch (Exception ignored) {
            // Ignore JSON build failure
        }
    }

    private String resolveAuthTypeLabel(int authType) {
        if (authType == BiometricPrompt.AUTHENTICATION_RESULT_TYPE_BIOMETRIC) {
            return "biometric";
        }
        if (authType == BiometricPrompt.AUTHENTICATION_RESULT_TYPE_DEVICE_CREDENTIAL) {
            return "device_credential";
        }
        return "unknown";
    }

    @SuppressWarnings("deprecation")
    private BiometricPrompt.PromptInfo buildPromptInfo(
            String title,
            String subtitle,
            String preferredType,
            boolean allowDeviceFallback
    ) {
        BiometricManager bm = BiometricManager.from(this);
        int strongStatus = bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG);
        int weakStatus = bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_WEAK);
        boolean strongOk = strongStatus == BiometricManager.BIOMETRIC_SUCCESS;
        boolean weakOk = weakStatus == BiometricManager.BIOMETRIC_SUCCESS;
        boolean anyBioOk = strongOk || weakOk;

        KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
        boolean deviceSecure = km != null && km.isDeviceSecure();

        BiometricPrompt.PromptInfo.Builder builder = new BiometricPrompt.PromptInfo.Builder()
                .setTitle(title != null && !title.isEmpty() ? title : "Unlock Shush")
                .setSubtitle(subtitle != null && !subtitle.isEmpty() ? subtitle : "Verify with your device security")
                .setConfirmationRequired(false);

        boolean useDeviceCred = "device".equals(preferredType) || (!anyBioOk && allowDeviceFallback && deviceSecure);

        if (useDeviceCred) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                int auths = anyBioOk
                        ? (BiometricManager.Authenticators.BIOMETRIC_STRONG
                        | BiometricManager.Authenticators.BIOMETRIC_WEAK
                        | BiometricManager.Authenticators.DEVICE_CREDENTIAL)
                        : BiometricManager.Authenticators.DEVICE_CREDENTIAL;
                builder.setAllowedAuthenticators(auths);
            } else {
                // Compatible with Android 6–10 without crashing on BIOMETRIC_WEAK | DEVICE_CREDENTIAL
                builder.setDeviceCredentialAllowed(true);
            }
            // Note: AndroidX forbids calling setNegativeButtonText when DEVICE_CREDENTIAL is allowed
            return builder.build();
        }

        if (!anyBioOk) {
            return null;
        }

        int authenticators;
        if ("fingerprint".equals(preferredType) && strongOk) {
            authenticators = BiometricManager.Authenticators.BIOMETRIC_STRONG;
        } else {
            // Includes Class 3 Fingerprint AND Class 2 Face Unlock (Samsung, Xiaomi, OnePlus, Pixel, etc.)
            authenticators = BiometricManager.Authenticators.BIOMETRIC_STRONG
                    | BiometricManager.Authenticators.BIOMETRIC_WEAK;
        }

        builder.setAllowedAuthenticators(authenticators);
        builder.setNegativeButtonText("Use Shush PIN");
        return builder.build();
    }

    private void startNativeBiometricFlow(
            String requestId,
            String mode,
            String secretToSeal,
            String title,
            String subtitle,
            String preferredType,
            boolean allowDeviceFallback
    ) {
        runOnUiThread(() -> {
            try {
                if ("unlock".equals(mode) && !hasSealedUnlockSecret()) {
                    dispatchBiometricResult(
                            requestId,
                            false,
                            mode,
                            null,
                            -10,
                            "No hardware biometric key enrolled yet. Enter your Shush PIN once to enable.",
                            null
                    );
                    return;
                }

                BiometricPrompt.PromptInfo promptInfo = buildPromptInfo(
                        title,
                        subtitle,
                        preferredType,
                        allowDeviceFallback
                );

                if (promptInfo == null) {
                    dispatchBiometricResult(
                            requestId,
                            false,
                            mode,
                            null,
                            BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED,
                            "Set up Fingerprint, Face Unlock, or a Screen Lock in your phone's Security settings first.",
                            null
                    );
                    return;
                }

                Executor executor = ContextCompat.getMainExecutor(MainActivity.this);
                BiometricPrompt.AuthenticationCallback callback = new BiometricPrompt.AuthenticationCallback() {
                    @Override
                    public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                        super.onAuthenticationSucceeded(result);
                        activeBiometricPrompt = null;
                        String authType = resolveAuthTypeLabel(result.getAuthenticationType());

                        if ("enroll".equals(mode)) {
                            boolean sealed = sealUnlockSecretInKeystore(secretToSeal);
                            if (sealed) {
                                dispatchBiometricResult(requestId, true, mode, null, 0, null, authType);
                            } else {
                                dispatchBiometricResult(
                                        requestId,
                                        false,
                                        mode,
                                        null,
                                        -11,
                                        "Could not save key in Android Keystore.",
                                        authType
                                );
                            }
                            return;
                        }

                        if ("unlock".equals(mode)) {
                            String unsealed = unsealUnlockSecretFromKeystore();
                            if (unsealed != null && !unsealed.isEmpty()) {
                                dispatchBiometricResult(requestId, true, mode, unsealed, 0, null, authType);
                            } else {
                                clearSealedUnlockSecret();
                                dispatchBiometricResult(
                                        requestId,
                                        false,
                                        mode,
                                        null,
                                        -12,
                                        "Biometric key needs re-sync. Unlock with your Shush PIN once.",
                                        authType
                                );
                            }
                            return;
                        }

                        dispatchBiometricResult(requestId, true, mode, null, 0, null, authType);
                    }

                    @Override
                    public void onAuthenticationError(int errorCode, @NonNull CharSequence errString) {
                        super.onAuthenticationError(errorCode, errString);
                        activeBiometricPrompt = null;
                        dispatchBiometricResult(
                                requestId,
                                false,
                                mode,
                                null,
                                errorCode,
                                errString.toString(),
                                null
                        );
                    }

                    @Override
                    public void onAuthenticationFailed() {
                        super.onAuthenticationFailed();
                        // Android BiometricPrompt remains open and lets the user retry automatically.
                    }
                };

                if (activeBiometricPrompt != null) {
                    try {
                        activeBiometricPrompt.cancelAuthentication();
                    } catch (Exception ignored) {
                        // Ignore
                    }
                }

                activeBiometricPrompt = new BiometricPrompt(MainActivity.this, executor, callback);
                activeBiometricPrompt.authenticate(promptInfo);
            } catch (Exception e) {
                activeBiometricPrompt = null;
                dispatchBiometricResult(
                        requestId,
                        false,
                        mode,
                        null,
                        -1,
                        e.getMessage() != null ? e.getMessage() : "Device security prompt could not open.",
                        null
                );
            }
        });
    }

    private void openAndroidSecuritySettings() {
        runOnUiThread(() -> {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    Intent enrollIntent = new Intent(Settings.ACTION_BIOMETRIC_ENROLL);
                    enrollIntent.putExtra(
                            Settings.EXTRA_BIOMETRIC_AUTHENTICATORS_ALLOWED,
                            BiometricManager.Authenticators.BIOMETRIC_STRONG
                                    | BiometricManager.Authenticators.BIOMETRIC_WEAK
                    );
                    startActivity(enrollIntent);
                    return;
                }
            } catch (Exception ignored) {
                // Fall back to standard Security settings below
            }
            try {
                startActivity(new Intent(Settings.ACTION_SECURITY_SETTINGS));
            } catch (Exception ignored) {
                // Ignore if OEM blocks direct settings intent
            }
        });
    }

    // --- Network Connectivity Monitor ---

    private void registerNetworkMonitor() {
        connectivityManager = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        if (connectivityManager == null) return;

        currentlyOnline = checkCurrentNetworkOnline();

        networkCallback = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onAvailable(@NonNull Network network) {
                currentlyOnline = true;
                notifyWebNetworkState();
            }

            @Override
            public void onCapabilitiesChanged(
                    @NonNull Network network,
                    @NonNull NetworkCapabilities caps
            ) {
                boolean hasNet = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
                currentlyOnline = hasNet;
                notifyWebNetworkState();
            }

            @Override
            public void onLost(@NonNull Network network) {
                currentlyOnline = checkCurrentNetworkOnline();
                notifyWebNetworkState();
            }
        };

        try {
            NetworkRequest req = new NetworkRequest.Builder()
                    .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    .build();
            connectivityManager.registerNetworkCallback(req, networkCallback);
        } catch (Exception ignored) {
            // Fallback to web online events
        }
    }

    private boolean checkCurrentNetworkOnline() {
        if (connectivityManager == null) return true;
        try {
            Network active = connectivityManager.getActiveNetwork();
            if (active == null) return false;
            NetworkCapabilities caps = connectivityManager.getNetworkCapabilities(active);
            return caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
        } catch (Exception e) {
            return true;
        }
    }

    private String getActiveTransportLabel() {
        if (connectivityManager == null) return "unknown";
        try {
            Network active = connectivityManager.getActiveNetwork();
            if (active == null) return "none";
            NetworkCapabilities caps = connectivityManager.getNetworkCapabilities(active);
            if (caps == null) return "none";
            if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) return "wifi";
            if (caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) return "cellular";
            if (caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) return "ethernet";
            return "other";
        } catch (Exception e) {
            return "unknown";
        }
    }

    private void notifyWebNetworkState() {
        try {
            JSONObject detail = new JSONObject();
            detail.put("online", currentlyOnline);
            detail.put("transport", getActiveTransportLabel());
            dispatchEventToWeb("shush:network", detail.toString());
        } catch (Exception ignored) {
            // Ignore
        }
    }

    @SuppressWarnings("deprecation")
    private boolean captureShareIntent(Intent intent) {
        if (intent == null) return false;
        String action = intent.getAction();
        String type = intent.getType();
        if (Intent.ACTION_SEND.equals(action) && type != null) {
            if (type.startsWith("text/")) {
                String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
                String text = intent.getStringExtra(Intent.EXTRA_TEXT);
                StringBuilder sb = new StringBuilder();
                if (subject != null && !subject.trim().isEmpty()) sb.append(subject.trim());
                if (text != null && !text.trim().isEmpty()) {
                    if (sb.length() > 0) sb.append("\n");
                    sb.append(text.trim());
                }
                if (sb.length() > 0) {
                    pendingSharedText = sb.toString();
                    return true;
                }
            } else {
                Uri streamUri = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                        ? intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class)
                        : intent.getParcelableExtra(Intent.EXTRA_STREAM);
                if (streamUri != null) {
                    readSharedMediaUriAsync(streamUri, type);
                    return true;
                }
            }
        }
        return false;
    }

    private void readSharedMediaUriAsync(Uri uri, String fallbackMime) {
        mediaExecutor.execute(() -> {
            try {
                String mime = getContentResolver().getType(uri);
                if (mime == null || mime.trim().isEmpty()) {
                    mime = (fallbackMime != null && !fallbackMime.trim().isEmpty())
                            ? fallbackMime
                            : "application/octet-stream";
                }
                String fileName = "shared_file";
                try (Cursor cursor = getContentResolver().query(uri, null, null, null, null)) {
                    if (cursor != null && cursor.moveToFirst()) {
                        int nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                        if (nameIdx >= 0) {
                            String n = cursor.getString(nameIdx);
                            if (n != null && !n.trim().isEmpty()) fileName = n.trim();
                        }
                    }
                } catch (Exception ignored) {
                    // Use fallback name
                }

                final int maxBytes = 12 * 1024 * 1024;
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                int total = 0;
                try (InputStream is = getContentResolver().openInputStream(uri)) {
                    if (is == null) return;
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = is.read(buf)) != -1) {
                        total += n;
                        if (total > maxBytes) return;
                        baos.write(buf, 0, n);
                    }
                }
                String b64 = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
                String dataUrl = "data:" + mime + ";base64," + b64;
                JSONObject detail = new JSONObject();
                detail.put("kind", "media");
                detail.put("fileName", fileName);
                detail.put("mimeType", mime);
                detail.put("sizeBytes", total);
                detail.put("dataUrl", dataUrl);
                pendingSharedPayloadJson = detail.toString();
                dispatchEventToWeb("shush:external-share-media", pendingSharedPayloadJson);
            } catch (Exception ignored) {
                // Ignore unreadable URI
            }
        });
    }

    private boolean captureNotificationActionIntent(Intent intent) {
        if (intent == null) return false;
        String notifAction = intent.getStringExtra(ShushKeepAliveService.EXTRA_NOTIF_ACTION);
        String senderRid = intent.getStringExtra(ShushKeepAliveService.EXTRA_SENDER_RID);
        if (notifAction == null || senderRid == null || senderRid.isEmpty()) return false;
        try {
            JSONObject obj = new JSONObject();
            obj.put("action", notifAction);
            obj.put("senderRendezvousId", senderRid);
            if ("quick-reply".equals(notifAction)) {
                Bundle remoteInput = RemoteInput.getResultsFromIntent(intent);
                if (remoteInput != null) {
                    CharSequence reply = remoteInput.getCharSequence(ShushKeepAliveService.KEY_QUICK_REPLY);
                    if (reply != null) {
                        obj.put("replyText", reply.toString());
                    }
                }
            }
            pendingNotificationActionJson = obj.toString();
            ShushKeepAliveService.clearAlertNotifications(this);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private void dispatchPendingNotificationActionToWeb() {
        String payload = pendingNotificationActionJson;
        if (payload == null || payload.isEmpty()) return;
        dispatchEventToWeb("shush:notification-action", payload);
    }

    private void dispatchPendingShareToWeb() {
        if (pendingSharedText == null || pendingSharedText.isEmpty()) return;
        try {
            JSONObject detail = new JSONObject();
            detail.put("text", pendingSharedText);
            dispatchEventToWeb("shush:external-share", detail.toString());
        } catch (Exception ignored) {
            // Ignore
        }
    }

    // --- Standalone Native Tenor GIF & Transparent Sticker Fetcher (works with zero backend) ---

    private void fetchTenorMediaAsync(String requestId, String kind, String mode, String rawQuery) {
        mediaExecutor.execute(() -> {
            JSONArray items = new JSONArray();
            try {
                String safeQuery = (rawQuery == null ? "" : rawQuery)
                        .toLowerCase()
                        .replaceAll("[^a-z0-9\\s-]", " ")
                        .replaceAll("\\s+", " ")
                        .trim();
                if (safeQuery.length() > 40) {
                    safeQuery = safeQuery.substring(0, 40);
                }

                String targetUrl;
                if ("stickers".equals(kind)) {
                    String slug = safeQuery.isEmpty() ? "trending-cute-reactions" : safeQuery.replace(" ", "-");
                    targetUrl = "https://tenor.com/search/" + URLEncoder.encode(slug, "UTF-8") + "-stickers";
                } else {
                    if ("search".equals(mode) && !safeQuery.isEmpty()) {
                        targetUrl = "https://tenor.com/search/" + URLEncoder.encode(safeQuery.replace(" ", "-"), "UTF-8") + "-gifs";
                    } else {
                        targetUrl = "https://tenor.com/";
                    }
                }

                HttpURLConnection conn = (HttpURLConnection) new URL(targetUrl).openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(7000);
                conn.setReadTimeout(7000);
                conn.setRequestProperty(
                        "User-Agent",
                        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
                );
                conn.setRequestProperty("Accept", "text/html,application/xhtml+xml");
                conn.setRequestProperty("Accept-Language", "en-US,en;q=0.9");

                int code = conn.getResponseCode();
                if (code >= 200 && code < 300) {
                    StringBuilder sb = new StringBuilder();
                    try (BufferedReader reader = new BufferedReader(
                            new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                        String line;
                        while ((line = reader.readLine()) != null) {
                            sb.append(line).append('\n');
                        }
                    }
                    String html = sb.toString();

                    Pattern urlPat = Pattern.compile(
                            "https://media[0-9a-z.-]*\\.tenor\\.com/(?:m/)?[A-Za-z0-9_-]+/[A-Za-z0-9_.-]+\\.(?:gif|webp)"
                    );
                    Matcher urlMatcher = urlPat.matcher(html);
                    Set<String> uniqueUrls = new LinkedHashSet<>();
                    while (urlMatcher.find()) {
                        uniqueUrls.add(urlMatcher.group());
                    }

                    Pattern partPat = Pattern.compile(
                            "tenor\\.com/(?:m/)?([A-Za-z0-9_-]{8,14})(AAA[A-Za-z0-9]{2,3})/([^/]+)\\.(gif|webp)$"
                    );
                    Map<String, String[]> grouped = new LinkedHashMap<>();
                    // value: [title, tinyGif, fullGif, stickerWebp]
                    for (String u : uniqueUrls) {
                        Matcher pm = partPat.matcher(u);
                        if (!pm.find()) continue;
                        String id = pm.group(1);
                        String fmt = pm.group(2);
                        String slug = pm.group(3);
                        String ext = pm.group(4);
                        String[] entry = grouped.get(id);
                        if (entry == null) {
                            String title = slug.replaceAll("[-_]+", " ").trim();
                            if (title.length() > 60) title = title.substring(0, 60);
                            if (title.isEmpty()) title = "stickers".equals(kind) ? "Sticker" : "GIF";
                            entry = new String[]{title, null, null, null};
                            grouped.put(id, entry);
                        }
                        if ("webp".equals(ext) && ("AAAAm".equals(fmt) || "AAAAi".equals(fmt) || "AAAAj".equals(fmt))) {
                            entry[3] = u;
                        } else if ("gif".equals(ext) && "AAAAM".equals(fmt)) {
                            entry[1] = u;
                        } else if ("gif".equals(ext) && "AAAAC".equals(fmt)) {
                            entry[2] = u;
                        } else if ("webp".equals(ext) && entry[3] == null) {
                            entry[3] = u;
                        }
                    }

                    for (Map.Entry<String, String[]> e : grouped.entrySet()) {
                        String id = e.getKey();
                        String[] g = e.getValue();
                        JSONObject item = new JSONObject();
                        if ("stickers".equals(kind)) {
                            String stickerUrl = g[3] != null ? g[3] : (g[1] != null ? g[1] : g[2]);
                            if (stickerUrl == null) continue;
                            item.put("id", id);
                            item.put("title", g[0]);
                            item.put("previewUrl", stickerUrl);
                            item.put("url", stickerUrl);
                            item.put("width", 240);
                            item.put("height", 240);
                        } else {
                            String preview = g[1] != null ? g[1] : (g[2] != null ? g[2] : g[3]);
                            String full = g[2] != null ? g[2] : (g[1] != null ? g[1] : g[3]);
                            if (preview == null || full == null) continue;
                            item.put("id", id);
                            item.put("title", g[0]);
                            item.put("previewUrl", preview);
                            item.put("url", full);
                            item.put("width", 240);
                            item.put("height", 180);
                        }
                        items.put(item);
                        if (items.length() >= 36) break;
                    }
                }
                conn.disconnect();
            } catch (Exception ignored) {
                // Return empty items gracefully if offline
            }

            try {
                JSONObject detail = new JSONObject();
                detail.put("requestId", requestId);
                detail.put("items", items);
                detail.put("online", items.length() > 0);
                dispatchEventToWeb("shush:tenor-result", detail.toString());
            } catch (Exception ignored) {
                // Ignore
            }
        });
    }

    // --- Native Android On-Device Google Account Sync for Google Drive Encrypted Backups ---

    private String readLinkedGoogleAccountEmail() {
        try {
            SharedPreferences prefs = getSharedPreferences(SECURE_PREFS_NAME, Context.MODE_PRIVATE);
            String email = prefs.getString(PREF_LINKED_GOOGLE_EMAIL, "");
            return email != null ? email.trim() : "";
        } catch (Exception ignored) {
            return "";
        }
    }

    private void saveLinkedGoogleAccountEmail(String email) {
        try {
            SharedPreferences prefs = getSharedPreferences(SECURE_PREFS_NAME, Context.MODE_PRIVATE);
            if (email == null || email.trim().isEmpty()) {
                prefs.edit().remove(PREF_LINKED_GOOGLE_EMAIL).apply();
            } else {
                prefs.edit().putString(PREF_LINKED_GOOGLE_EMAIL, email.trim()).apply();
            }
        } catch (Exception ignored) {
            // Ignore preference failure
        }
    }

    private void dispatchGoogleDriveAuthResult(
            String requestId,
            boolean ok,
            String email,
            String accessToken,
            boolean canceled,
            boolean fallbackToWeb,
            String error
    ) {
        try {
            JSONObject detail = new JSONObject();
            detail.put("requestId", requestId != null ? requestId : "");
            detail.put("ok", ok);
            if (email != null && !email.isEmpty()) detail.put("email", email);
            if (accessToken != null && !accessToken.isEmpty()) detail.put("accessToken", accessToken);
            detail.put("canceled", canceled);
            detail.put("fallbackToWeb", fallbackToWeb);
            if (error != null && !error.isEmpty()) detail.put("error", error);
            dispatchEventToWeb("shush:google-drive-auth", detail.toString());
        } catch (Exception ignored) {
            // Ignore JSON error
        }
    }

    @SuppressWarnings("deprecation")
    private void startNativeGoogleDriveAuth(String requestId, String preferredEmail, String scope) {
        pendingDriveAuthRequestId = requestId != null ? requestId : "";
        pendingDriveScope = (scope == null || scope.trim().isEmpty())
                ? "https://www.googleapis.com/auth/drive.appdata"
                : scope.trim();

        String cleanPreferred = preferredEmail != null ? preferredEmail.trim() : "";
        if (!cleanPreferred.isEmpty() && cleanPreferred.contains("@")) {
            pendingDriveAccountEmail = cleanPreferred;
            fetchGoogleDriveTokenForAccount(pendingDriveAuthRequestId, cleanPreferred, pendingDriveScope, true);
            return;
        }

        // Launch Android's native on-device Google Account chooser (lists all Google accounts on the phone)
        runOnUiThread(() -> {
            try {
                Intent pickerIntent = AccountManager.newChooseAccountIntent(
                        null,
                        null,
                        new String[]{"com.google"},
                        null,
                        null,
                        null,
                        null
                );
                startActivityForResult(pickerIntent, REQ_GOOGLE_ACCOUNT_PICKER);
            } catch (Exception ex) {
                dispatchGoogleDriveAuthResult(
                        pendingDriveAuthRequestId,
                        false,
                        "",
                        "",
                        false,
                        true,
                        "Could not open device Google accounts."
                );
            }
        });
    }

    @SuppressWarnings("deprecation")
    private void fetchGoogleDriveTokenForAccount(
            String requestId,
            String email,
            String scope,
            boolean allowConsentPrompt
    ) {
        mediaExecutor.execute(() -> {
            try {
                Account account = new Account(email, "com.google");
                String token = GoogleAuthUtil.getToken(
                        getApplicationContext(),
                        account,
                        "oauth2:" + scope
                );
                if (token != null && !token.isEmpty()) {
                    saveLinkedGoogleAccountEmail(email);
                    dispatchGoogleDriveAuthResult(requestId, true, email, token, false, false, "");
                    return;
                }
                tryAuthorizationClientFallback(requestId, email, scope);
            } catch (UserRecoverableAuthException recoverable) {
                Intent consentIntent = recoverable.getIntent();
                if (allowConsentPrompt && consentIntent != null) {
                    runOnUiThread(() -> {
                        try {
                            startActivityForResult(consentIntent, REQ_GOOGLE_DRIVE_CONSENT);
                        } catch (Exception ex) {
                            tryAuthorizationClientFallback(requestId, email, scope);
                        }
                    });
                } else {
                    tryAuthorizationClientFallback(requestId, email, scope);
                }
            } catch (GoogleAuthException authEx) {
                // Usually indicates APK debug SHA-1 isn't registered in GCP — try AuthorizationClient then web OAuth with login_hint
                tryAuthorizationClientFallback(requestId, email, scope);
            } catch (Exception ioEx) {
                dispatchGoogleDriveAuthResult(
                        requestId,
                        false,
                        email,
                        "",
                        false,
                        true,
                        "Network error while syncing Google account."
                );
            }
        });
    }

    @SuppressWarnings("deprecation")
    private void tryAuthorizationClientFallback(String requestId, String email, String scope) {
        runOnUiThread(() -> {
            try {
                AuthorizationRequest.Builder builder = AuthorizationRequest.builder()
                        .setRequestedScopes(Collections.singletonList(new Scope(scope)));
                if (email != null && !email.isEmpty()) {
                    builder.setAccount(new Account(email, "com.google"));
                }
                Identity.getAuthorizationClient(MainActivity.this)
                        .authorize(builder.build())
                        .addOnSuccessListener(result -> {
                            if (result.hasResolution() && result.getPendingIntent() != null) {
                                try {
                                    startIntentSenderForResult(
                                            result.getPendingIntent().getIntentSender(),
                                            REQ_GOOGLE_DRIVE_AUTHZ,
                                            null,
                                            0,
                                            0,
                                            0
                                    );
                                } catch (IntentSender.SendIntentException sendEx) {
                                    dispatchGoogleDriveAuthResult(requestId, false, email, "", false, true, "");
                                }
                            } else {
                                String accessToken = result.getAccessToken();
                                if (accessToken != null && !accessToken.isEmpty()) {
                                    saveLinkedGoogleAccountEmail(email);
                                    dispatchGoogleDriveAuthResult(requestId, true, email, accessToken, false, false, "");
                                } else {
                                    dispatchGoogleDriveAuthResult(requestId, false, email, "", false, true, "");
                                }
                            }
                        })
                        .addOnFailureListener(e -> {
                            // Seamlessly hand off chosen on-device email to web OAuth fallback (with login_hint)
                            dispatchGoogleDriveAuthResult(requestId, false, email, "", false, true, "");
                        });
            } catch (Exception ex) {
                dispatchGoogleDriveAuthResult(requestId, false, email, "", false, true, "");
            }
        });
    }

    private void clearNativeGoogleDriveSession(String token) {
        saveLinkedGoogleAccountEmail("");
        if (token != null && !token.trim().isEmpty()) {
            final String tokenToClear = token.trim();
            mediaExecutor.execute(() -> {
                try {
                    GoogleAuthUtil.clearToken(getApplicationContext(), tokenToClear);
                } catch (Exception ignored) {
                    // Best-effort token invalidation
                }
            });
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_GOOGLE_ACCOUNT_PICKER) {
            if (resultCode == Activity.RESULT_OK && data != null) {
                String accountName = data.getStringExtra(AccountManager.KEY_ACCOUNT_NAME);
                if (accountName != null && !accountName.trim().isEmpty()) {
                    pendingDriveAccountEmail = accountName.trim();
                    saveLinkedGoogleAccountEmail(pendingDriveAccountEmail);
                    fetchGoogleDriveTokenForAccount(
                            pendingDriveAuthRequestId,
                            pendingDriveAccountEmail,
                            pendingDriveScope,
                            true
                    );
                    return;
                }
            }
            dispatchGoogleDriveAuthResult(pendingDriveAuthRequestId, false, "", "", true, false, "Google account selection canceled.");
            return;
        }

        if (requestCode == REQ_GOOGLE_DRIVE_CONSENT) {
            if (resultCode == Activity.RESULT_OK && pendingDriveAccountEmail != null && !pendingDriveAccountEmail.isEmpty()) {
                fetchGoogleDriveTokenForAccount(
                        pendingDriveAuthRequestId,
                        pendingDriveAccountEmail,
                        pendingDriveScope,
                        false
                );
            } else {
                dispatchGoogleDriveAuthResult(
                        pendingDriveAuthRequestId,
                        false,
                        pendingDriveAccountEmail,
                        "",
                        true,
                        false,
                        "Google Drive permission was not granted."
                );
            }
            return;
        }

        if (requestCode == REQ_GOOGLE_DRIVE_AUTHZ) {
            if (resultCode == Activity.RESULT_OK && data != null) {
                try {
                    AuthorizationResult res = Identity.getAuthorizationClient(this)
                            .getAuthorizationResultFromIntent(data);
                    String accessToken = res.getAccessToken();
                    if (accessToken != null && !accessToken.isEmpty()) {
                        saveLinkedGoogleAccountEmail(pendingDriveAccountEmail);
                        dispatchGoogleDriveAuthResult(
                                pendingDriveAuthRequestId,
                                true,
                                pendingDriveAccountEmail,
                                accessToken,
                                false,
                                false,
                                ""
                        );
                        return;
                    }
                } catch (Exception ignored) {
                    // Fall through to web fallback
                }
            }
            if (resultCode == Activity.RESULT_CANCELED) {
                dispatchGoogleDriveAuthResult(
                        pendingDriveAuthRequestId,
                        false,
                        pendingDriveAccountEmail,
                        "",
                        true,
                        false,
                        "Google Drive permission was canceled."
                );
            } else {
                dispatchGoogleDriveAuthResult(
                        pendingDriveAuthRequestId,
                        false,
                        pendingDriveAccountEmail,
                        "",
                        false,
                        true,
                        ""
                );
            }
            return;
        }

        super.onActivityResult(requestCode, resultCode, data);
    }

    private void dispatchEventToWeb(String eventName, String jsonDetail) {
        runOnUiThread(() -> {
            if (getBridge() == null || getBridge().getWebView() == null) return;
            String js = "window.dispatchEvent(new CustomEvent("
                    + JSONObject.quote(eventName)
                    + ", { detail: "
                    + jsonDetail
                    + " }));";
            getBridge().getWebView().evaluateJavascript(js, null);
        });
    }

    private class ShushAndroidJsBridge {
        @JavascriptInterface
        public void requestAllPermissions() {
            runOnUiThread(MainActivity.this::requestEssentialPermissionsIfNeeded);
        }

        @JavascriptInterface
        public String getPermissionStates() {
            return buildPermissionStatesJson();
        }

        @JavascriptInterface
        public boolean isOnline() {
            return checkCurrentNetworkOnline();
        }

        @JavascriptInterface
        public String consumePendingShare() {
            String text = pendingSharedText == null ? "" : pendingSharedText;
            pendingSharedText = "";
            return text;
        }

        @JavascriptInterface
        public void setSystemBarTheme(String bgHex, boolean isDark) {
            applySystemBarAppearance(bgHex, isDark);
        }

        @JavascriptInterface
        public void setPrivacyScreenEnabled(boolean enabled) {
            applySecureWindowFlag(enabled);
        }

        @JavascriptInterface
        public String getSecurityCapabilities() {
            return buildSecurityCapabilitiesJson();
        }

        @JavascriptInterface
        public void enrollBiometricUnlock(
                String requestId,
                String secretToSeal,
                String title,
                String subtitle,
                String preferredType
        ) {
            startNativeBiometricFlow(
                    requestId,
                    "enroll",
                    secretToSeal,
                    title,
                    subtitle,
                    preferredType,
                    true
            );
        }

        @JavascriptInterface
        public void authenticateBiometricUnlock(
                String requestId,
                String title,
                String subtitle,
                String preferredType,
                boolean allowDeviceFallback
        ) {
            startNativeBiometricFlow(
                    requestId,
                    "unlock",
                    null,
                    title,
                    subtitle,
                    preferredType,
                    allowDeviceFallback
            );
        }

        @JavascriptInterface
        public void verifyDeviceIdentity(
                String requestId,
                String title,
                String subtitle,
                String preferredType
        ) {
            startNativeBiometricFlow(
                    requestId,
                    "verify",
                    null,
                    title,
                    subtitle,
                    preferredType,
                    true
            );
        }

        @JavascriptInterface
        public boolean syncBiometricSecret(String newSecret) {
            if (!hasSealedUnlockSecret()) return false;
            return sealUnlockSecretInKeystore(newSecret);
        }

        @JavascriptInterface
        public void clearBiometricKey() {
            clearSealedUnlockSecret();
        }

        @JavascriptInterface
        public void openDeviceSecuritySettings() {
            openAndroidSecuritySettings();
        }

    // --- Standalone Native Auto-Detect Translator (Google Translate -> MyMemory Fallback) ---

    private void translateTextAsync(String requestId, String rawText, String rawTargetLang, String rawSourceLang) {
        mediaExecutor.execute(() -> {
            String translated = null;
            String detected = rawSourceLang != null && !rawSourceLang.isEmpty() ? rawSourceLang : "auto";
            String cleanText = rawText == null ? "" : rawText.trim();
            if (cleanText.length() > 700) cleanText = cleanText.substring(0, 700);
            String tl = (rawTargetLang == null || rawTargetLang.trim().isEmpty()) ? "en" : rawTargetLang.trim();
            String sl = (rawSourceLang == null || rawSourceLang.trim().isEmpty()) ? "auto" : rawSourceLang.trim();

            if (!cleanText.isEmpty()) {
                // Provider 1: Google Translate endpoint (fast & accurate on real phone networks)
                try {
                    String gUrl = "https://translate.googleapis.com/translate_a/single?client=gtx&sl="
                            + URLEncoder.encode(sl, "UTF-8")
                            + "&tl=" + URLEncoder.encode(tl, "UTF-8")
                            + "&dt=t&q=" + URLEncoder.encode(cleanText, "UTF-8");
                    HttpURLConnection conn = (HttpURLConnection) new URL(gUrl).openConnection();
                    conn.setRequestMethod("GET");
                    conn.setConnectTimeout(5000);
                    conn.setReadTimeout(5000);
                    conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36");
                    if (conn.getResponseCode() >= 200 && conn.getResponseCode() < 300) {
                        StringBuilder sb = new StringBuilder();
                        try (BufferedReader r = new BufferedReader(
                                new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                            String line;
                            while ((line = r.readLine()) != null) sb.append(line);
                        }
                        JSONArray root = new JSONArray(sb.toString());
                        JSONArray segs = root.optJSONArray(0);
                        if (segs != null) {
                            StringBuilder out = new StringBuilder();
                            for (int i = 0; i < segs.length(); i++) {
                                JSONArray seg = segs.optJSONArray(i);
                                if (seg != null) {
                                    String part = seg.optString(0, "");
                                    if (!part.isEmpty()) out.append(part);
                                }
                            }
                            if (out.length() > 0) translated = out.toString().trim();
                        }
                        String det = root.optString(2, "");
                        if (!det.isEmpty()) detected = det;
                    }
                    conn.disconnect();
                } catch (Exception ignored) {
                    // Fall through to Provider 2
                }

                // Provider 2: MyMemory auto-detect translation API (fallback)
                if (translated == null || translated.isEmpty()) {
                    try {
                        String mmSl = "auto".equals(sl) ? "autodetect" : sl;
                        String qText = cleanText.length() > 480 ? cleanText.substring(0, 480) : cleanText;
                        String mmUrl = "https://api.mymemory.translated.net/get?q="
                                + URLEncoder.encode(qText, "UTF-8")
                                + "&langpair=" + URLEncoder.encode(mmSl + "|" + tl, "UTF-8");
                        HttpURLConnection conn = (HttpURLConnection) new URL(mmUrl).openConnection();
                        conn.setRequestMethod("GET");
                        conn.setConnectTimeout(6000);
                        conn.setReadTimeout(6000);
                        if (conn.getResponseCode() >= 200 && conn.getResponseCode() < 300) {
                            StringBuilder sb = new StringBuilder();
                            try (BufferedReader r = new BufferedReader(
                                    new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                                String line;
                                while ((line = r.readLine()) != null) sb.append(line);
                            }
                            JSONObject root = new JSONObject(sb.toString());
                            JSONObject rd = root.optJSONObject("responseData");
                            if (rd != null) {
                                String txt = rd.optString("translatedText", "").trim();
                                if (!txt.isEmpty() && root.optInt("responseStatus", 200) != 403) {
                                    translated = txt;
                                    String det = rd.optString("detectedLanguage", "");
                                    if (!det.isEmpty()) detected = det;
                                }
                            }
                        }
                        conn.disconnect();
                    } catch (Exception ignored) {
                        // Return failure cleanly
                    }
                }
            }

            try {
                JSONObject detail = new JSONObject();
                detail.put("requestId", requestId);
                detail.put("ok", translated != null && !translated.isEmpty());
                if (translated != null) detail.put("translatedText", translated);
                detail.put("detectedLanguage", detected);
                dispatchEventToWeb("shush:translate-result", detail.toString());
            } catch (Exception ignored) {
                // Ignore
            }
        });
    }

        @JavascriptInterface
        public void fetchTenorMedia(String requestId, String kind, String mode, String query) {
            fetchTenorMediaAsync(requestId, kind, mode, query);
        }

        @JavascriptInterface
        public void translateText(String requestId, String text, String targetLang, String sourceLang) {
            translateTextAsync(requestId, text, targetLang, sourceLang);
        }

        @JavascriptInterface
        public void pickAndAuthGoogleDriveAccount(String requestId, String preferredEmail, String scope) {
            startNativeGoogleDriveAuth(requestId, preferredEmail, scope);
        }

        @JavascriptInterface
        public String getLinkedGoogleAccountEmail() {
            return readLinkedGoogleAccountEmail();
        }

        @JavascriptInterface
        public void signOutGoogleDriveAccount(String token) {
            clearNativeGoogleDriveSession(token);
        }

        @JavascriptInterface
        public void minimizeApp() {
            runOnUiThread(() -> moveTaskToBack(true));
        }

        @JavascriptInterface
        public void startKeepAliveService(String rendezvousId) {
            if (rendezvousId == null || rendezvousId.trim().isEmpty()) return;
            Intent svc = new Intent(MainActivity.this, ShushKeepAliveService.class);
            svc.setAction(ShushKeepAliveService.ACTION_START);
            svc.putExtra(ShushKeepAliveService.EXTRA_RENDEZVOUS_ID, rendezvousId.trim());
            ContextCompat.startForegroundService(MainActivity.this, svc);
        }

        @JavascriptInterface
        public void stopKeepAliveService() {
            Intent svc = new Intent(MainActivity.this, ShushKeepAliveService.class);
            svc.setAction(ShushKeepAliveService.ACTION_STOP);
            startService(svc);
        }

        @JavascriptInterface
        public void clearNotifications() {
            ShushKeepAliveService.clearAlertNotifications(MainActivity.this);
        }

        @JavascriptInterface
        public void setCallAudioMode(boolean inCall, boolean speakerOn) {
            applyCallAudioMode(inCall, speakerOn);
        }

        @JavascriptInterface
        public boolean saveFileToDownloads(String dataUrl, String fileName, String mimeType) {
            try {
                if (dataUrl == null || dataUrl.isEmpty()) return false;
                String safeName = (fileName == null || fileName.trim().isEmpty())
                        ? ("shush_" + System.currentTimeMillis())
                        : fileName.trim().replaceAll("[\\\\/:*?\"<>|]", "_");
                String safeMime = (mimeType == null || mimeType.trim().isEmpty())
                        ? "application/octet-stream"
                        : mimeType.trim();

                byte[] bytes;
                int commaIdx = dataUrl.indexOf(',');
                if (dataUrl.startsWith("data:") && commaIdx > 0) {
                    String header = dataUrl.substring(0, commaIdx);
                    String body = dataUrl.substring(commaIdx + 1);
                    if (header.contains(";base64")) {
                        bytes = Base64.decode(body, Base64.DEFAULT);
                    } else {
                        bytes = Uri.decode(body).getBytes("UTF-8");
                    }
                } else {
                    bytes = Base64.decode(dataUrl, Base64.DEFAULT);
                }

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                    values.put(MediaStore.Downloads.MIME_TYPE, safeMime);
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Shush");
                    Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri == null) return false;
                    try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                        if (out == null) return false;
                        out.write(bytes);
                        out.flush();
                    }
                    return true;
                } else {
                    File downloadsDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                    File shushDir = new File(downloadsDir, "Shush");
                    if (!shushDir.exists()) shushDir.mkdirs();
                    File outFile = new File(shushDir, safeName);
                    try (FileOutputStream fos = new FileOutputStream(outFile)) {
                        fos.write(bytes);
                        fos.flush();
                    }
                    return true;
                }
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean beginNativeFileSave(String transferId, String fileName, String mimeType) {
            if (transferId == null || transferId.trim().isEmpty()) return false;
            abortNativeFileSave(transferId);
            try {
                String safeName = (fileName == null || fileName.trim().isEmpty())
                        ? ("shush_" + System.currentTimeMillis())
                        : fileName.trim().replaceAll("[\\\\/:*?\"<>|]", "_");
                String safeMime = (mimeType == null || mimeType.trim().isEmpty())
                        ? "application/octet-stream"
                        : mimeType.trim();

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                    values.put(MediaStore.Downloads.MIME_TYPE, safeMime);
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Shush");
                    values.put(MediaStore.Downloads.IS_PENDING, 1);
                    Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri == null) return false;
                    OutputStream out = getContentResolver().openOutputStream(uri, "w");
                    if (out == null) {
                        getContentResolver().delete(uri, null, null);
                        return false;
                    }
                    activeNativeFileSaves.put(transferId, new NativeFileSaveSession(out, uri, null));
                    return true;
                } else {
                    File downloadsDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                    File shushDir = new File(downloadsDir, "Shush");
                    if (!shushDir.exists()) shushDir.mkdirs();
                    File outFile = new File(shushDir, safeName);
                    OutputStream fos = new FileOutputStream(outFile);
                    activeNativeFileSaves.put(transferId, new NativeFileSaveSession(fos, null, outFile));
                    return true;
                }
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean appendNativeFileChunk(String transferId, String base64Chunk) {
            if (transferId == null || base64Chunk == null) return false;
            NativeFileSaveSession session = activeNativeFileSaves.get(transferId);
            if (session == null) return false;
            try {
                byte[] chunkBytes = Base64.decode(base64Chunk, Base64.DEFAULT);
                synchronized (session) {
                    session.outputStream.write(chunkBytes);
                }
                return true;
            } catch (Exception e) {
                abortNativeFileSave(transferId);
                return false;
            }
        }

        @JavascriptInterface
        public boolean finishNativeFileSave(String transferId) {
            if (transferId == null) return false;
            NativeFileSaveSession session = activeNativeFileSaves.remove(transferId);
            if (session == null) return false;
            try {
                synchronized (session) {
                    session.outputStream.flush();
                    session.outputStream.close();
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && session.mediaStoreUri != null) {
                    ContentValues done = new ContentValues();
                    done.put(MediaStore.Downloads.IS_PENDING, 0);
                    getContentResolver().update(session.mediaStoreUri, done, null, null);
                }
                return true;
            } catch (Exception e) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && session.mediaStoreUri != null) {
                    try {
                        getContentResolver().delete(session.mediaStoreUri, null, null);
                    } catch (Exception ignored) {
                    }
                } else if (session.legacyFile != null && session.legacyFile.exists()) {
                    session.legacyFile.delete();
                }
                return false;
            }
        }

        @JavascriptInterface
        public void abortNativeFileSave(String transferId) {
            if (transferId == null) return;
            NativeFileSaveSession session = activeNativeFileSaves.remove(transferId);
            if (session == null) return;
            try {
                synchronized (session) {
                    session.outputStream.close();
                }
            } catch (Exception ignored) {
            }
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && session.mediaStoreUri != null) {
                    getContentResolver().delete(session.mediaStoreUri, null, null);
                } else if (session.legacyFile != null && session.legacyFile.exists()) {
                    session.legacyFile.delete();
                }
            } catch (Exception ignored) {
            }
        }

        @JavascriptInterface
        public void syncNotificationPrefs(String prefsJson) {
            if (prefsJson == null) return;
            SharedPreferences prefs = getSharedPreferences(
                    ShushKeepAliveService.PREFS_NAME,
                    Context.MODE_PRIVATE
            );
            prefs.edit().putString(ShushKeepAliveService.PREF_NOTIF_PREFS, prefsJson).apply();
        }

        @JavascriptInterface
        public String consumePendingSharePayload() {
            String out = pendingSharedPayloadJson;
            pendingSharedPayloadJson = "";
            return out != null ? out : "";
        }

        @JavascriptInterface
        public String consumePendingNotificationAction() {
            String out = pendingNotificationActionJson;
            pendingNotificationActionJson = "";
            return out != null ? out : "";
        }

        @JavascriptInterface
        public boolean setAppIconDisguise(String disguiseId) {
            try {
                SharedPreferences prefs = getSharedPreferences(SECURE_PREFS_NAME, Context.MODE_PRIVATE);
                prefs.edit().putString("app_icon_disguise", disguiseId != null ? disguiseId : "shush").apply();
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean pinContactShortcut(
                String contactId,
                String displayName,
                String handle,
                String avatarDataUrl
        ) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false;
            try {
                ShortcutManager sm = getSystemService(ShortcutManager.class);
                if (sm == null || !sm.isRequestPinShortcutSupported()) return false;
                Intent launch = new Intent(MainActivity.this, MainActivity.class);
                launch.setAction(Intent.ACTION_VIEW);
                launch.setData(Uri.parse("https://shush.app/?invite=" + URLEncoder.encode(handle, "UTF-8")));

                Icon shortcutIcon = Icon.createWithResource(MainActivity.this, R.mipmap.ic_launcher);
                if (avatarDataUrl != null && avatarDataUrl.contains(",")) {
                    try {
                        byte[] raw = Base64.decode(
                                avatarDataUrl.substring(avatarDataUrl.indexOf(',') + 1),
                                Base64.DEFAULT
                        );
                        Bitmap bmp = BitmapFactory.decodeByteArray(raw, 0, raw.length);
                        if (bmp != null) {
                            shortcutIcon = Icon.createWithAdaptiveBitmap(bmp);
                        }
                    } catch (Exception ignored) {
                        // Fall back to launcher icon
                    }
                }

                ShortcutInfo info = new ShortcutInfo.Builder(MainActivity.this, "shush_contact_" + contactId)
                        .setShortLabel(displayName != null && !displayName.isEmpty() ? displayName : "Shush Chat")
                        .setLongLabel(displayName != null && !displayName.isEmpty() ? displayName : "Shush Chat")
                        .setIcon(shortcutIcon)
                        .setIntent(launch)
                        .build();
                return sm.requestPinShortcut(info, null);
            } catch (Exception e) {
                return false;
            }
        }
    }
}
