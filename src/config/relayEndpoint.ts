// Centralized Relay & Public Share URL resolution.
// - In browser / web preview: uses the same origin automatically.
// - Inside an installed Capacitor Android APK (served from https://localhost):
//   automatically connects over Wi-Fi / 4G / 5G to the live Shush relay server.

const DEFAULT_SHUSH_RELAY_ORIGIN =
  ((import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_SHUSH_RELAY_URL)
    ?.trim()
    .replace(/\/+$/, '') ||
  'https://ais-pre-6hx6uqspvqh4muka3v7hge-573045622817.asia-east1.run.app';

export function isNativeCapacitorRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean };
    ShushAndroid?: unknown;
  };
  if (win.ShushAndroid) return true;
  if (win.Capacitor?.isNativePlatform?.()) return true;
  const { protocol, hostname, port } = window.location;
  if (protocol === 'capacitor:' || protocol === 'file:') return true;
  // Capacitor Android WebView serves local assets on https://localhost (no dev port)
  if (
    (hostname === 'localhost' || hostname === '127.0.0.1') &&
    !port &&
    typeof navigator !== 'undefined' &&
    /; wv\)/i.test(navigator.userAgent)
  ) {
    return true;
  }
  return false;
}

export function getRelayHttpOrigin(): string {
  if (typeof window === 'undefined') return DEFAULT_SHUSH_RELAY_ORIGIN;
  if (isNativeCapacitorRuntime()) return DEFAULT_SHUSH_RELAY_ORIGIN;
  return window.location.origin;
}

export function apiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  if (isNativeCapacitorRuntime()) {
    return `${DEFAULT_SHUSH_RELAY_ORIGIN}${normalized}`;
  }
  return normalized;
}

export function getRelayWsUrl(): string {
  const origin = getRelayHttpOrigin();
  const wsOrigin = origin.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
  return `${wsOrigin}/ws`;
}

export function getPublicShareOrigin(): string {
  if (typeof window === 'undefined') return DEFAULT_SHUSH_RELAY_ORIGIN;
  if (isNativeCapacitorRuntime()) return DEFAULT_SHUSH_RELAY_ORIGIN;
  return window.location.origin;
}

// Bridge to native Android MainActivity helper (when running inside the APK)
export interface ShushAndroidBridge {
  requestAllPermissions?: () => void;
  getPermissionStates?: () => string;
  isOnline?: () => boolean;
  consumePendingShare?: () => string;
  setSystemBarTheme?: (bgHex: string, isDark: boolean) => void;
  setPrivacyScreenEnabled?: (enabled: boolean) => void;
  getSecurityCapabilities?: () => string;
  enrollBiometricUnlock?: (
    requestId: string,
    secretToSeal: string,
    title: string,
    subtitle: string,
    preferredType: string
  ) => void;
  authenticateBiometricUnlock?: (
    requestId: string,
    title: string,
    subtitle: string,
    preferredType: string,
    allowDeviceFallback: boolean
  ) => void;
  verifyDeviceIdentity?: (
    requestId: string,
    title: string,
    subtitle: string,
    preferredType: string
  ) => void;
  syncBiometricSecret?: (newSecret: string) => boolean;
  clearBiometricKey?: () => void;
  openDeviceSecuritySettings?: () => void;
  fetchTenorMedia?: (requestId: string, kind: 'gifs' | 'stickers', mode: 'trending' | 'search', query: string) => void;
  translateText?: (requestId: string, text: string, targetLang: string, sourceLang: string) => void;
  pickAndAuthGoogleDriveAccount?: (requestId: string, preferredEmail: string, scope: string) => void;
  getLinkedGoogleAccountEmail?: () => string;
  signOutGoogleDriveAccount?: (token: string) => void;
  minimizeApp?: () => void;
  startKeepAliveService?: (rendezvousId: string) => void;
  stopKeepAliveService?: () => void;
  clearNotifications?: () => void;
  setCallAudioMode?: (inCall: boolean, speakerOn: boolean) => void;
  saveFileToDownloads?: (dataUrl: string, fileName: string, mimeType: string) => boolean;
  beginNativeFileSave?: (transferId: string, fileName: string, mimeType: string) => boolean;
  appendNativeFileChunk?: (transferId: string, base64Chunk: string) => boolean;
  finishNativeFileSave?: (transferId: string) => boolean;
  abortNativeFileSave?: (transferId: string) => void;
  // Native Android integrations: notification privacy/quiet hours, quick-reply, media share, shortcuts, icon disguise
  syncNotificationPrefs?: (prefsJson: string) => void;
  pinContactShortcut?: (contactId: string, displayName: string, handle: string, avatarBase64?: string) => boolean;
  setAppIconDisguise?: (disguiseId: string) => boolean;
  consumePendingSharePayload?: () => string;
  consumePendingNotificationAction?: () => string;
}

export function getShushAndroidBridge(): ShushAndroidBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as unknown as { ShushAndroid?: ShushAndroidBridge }).ShushAndroid;
  return bridge || null;
}
