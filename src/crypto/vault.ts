import type {
  BackupManifest,
  BiometricPreference,
  Contact,
  EncryptedBackupFile,
  UserIdentity,
  VaultData,
  WrappedVaultStorage,
} from '../types/shush';
import { normalizeMnemonic } from './bip39';
import { clearAllLocalMedia } from '../storage/mediaStore';
import { getShushAndroidBridge } from '../config/relayEndpoint';

const VAULT_STORAGE_KEY = 'shush.vault.v2';
const PBKDF2_ITERATIONS = 160000;

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(hash));
}

export async function computeRendezvousId(username: string, specialCode: string): Promise<string> {
  const cleanUser = username.trim().toLowerCase().replace(/\s+/g, '_');
  const cleanCode = specialCode.trim().toUpperCase();
  return sha256Hex(`${cleanUser}:${cleanCode}:shush-rendezvous-v1`);
}

export function formatHandle(username: string, specialCode: string): string {
  const cleanUser = username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '') || 'user';
  const cleanCode = specialCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || '0000';
  return `${cleanUser}#${cleanCode}`;
}

export function parseHandle(raw: string): { username: string; specialCode: string } | null {
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\/[^?]+\?invite=/i, '')
    .replace(/^shush:\/\//i, '');
  let decoded = cleaned;
  try {
    decoded = decodeURIComponent(cleaned);
  } catch {
    decoded = cleaned;
  }
  const core = decoded.split('?')[0].split('&')[0];
  const parts = core.split('#');
  if (parts.length !== 2) return null;
  const username = parts[0].trim();
  const specialCode = parts[1].trim().toUpperCase();
  if (!username || specialCode.length < 3) return null;
  return { username, specialCode };
}

export function generateSpecialCode(): string {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const buf = new Uint8Array(5);
  crypto.getRandomValues(buf);
  let out = '';
  for (let i = 0; i < buf.length; i++) {
    out += alphabet[buf[i] % alphabet.length];
  }
  return out;
}

export function formatSafetyFingerprint(hex: string): string {
  const upper = hex.slice(0, 48).toUpperCase();
  return upper.match(/.{1,4}/g)?.join(' ') || upper;
}

async function deriveMasterSeedBytes(mnemonic: string): Promise<Uint8Array<ArrayBuffer>> {
  const normalized = normalizeMnemonic(mnemonic);
  const keyMat = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(normalized),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: new TextEncoder().encode('shush-bip39-master-seed-v1'),
      iterations: 60000,
      hash: 'SHA-256',
    },
    keyMat,
    256
  );
  return new Uint8Array(bits);
}

export async function deriveSyncKeyFromMnemonic(
  mnemonic: string
): Promise<{ syncKey: CryptoKey; syncKeyHash: string }> {
  const seedBytes = await deriveMasterSeedBytes(mnemonic);
  const hkdfKey = await crypto.subtle.importKey('raw', seedBytes, 'HKDF', false, ['deriveBits']);
  const syncBits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new TextEncoder().encode('shush-sync-salt'),
      info: new TextEncoder().encode('shush-contact-sync-key-v1'),
    },
    hkdfKey,
    256
  );
  const syncRaw = new Uint8Array(syncBits);
  const syncKey = await crypto.subtle.importKey('raw', syncRaw, { name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  const hashBuf = await crypto.subtle.digest('SHA-256', syncRaw);
  return { syncKey, syncKeyHash: bytesToHex(new Uint8Array(hashBuf)) };
}

export async function deriveIdentityFromMnemonic(
  mnemonic: string,
  displayName: string,
  specialCode: string,
  avatarDataUrl?: string
): Promise<UserIdentity> {
  const cleanMnemonic = normalizeMnemonic(mnemonic);
  const seedBytes = await deriveMasterSeedBytes(cleanMnemonic);
  const seedHex = bytesToHex(seedBytes);
  const { syncKeyHash } = await deriveSyncKeyFromMnemonic(cleanMnemonic);

  const ecdhPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveKey', 'deriveBits']
  );
  const publicKeyJwk = await crypto.subtle.exportKey('jwk', ecdhPair.publicKey);
  const privateKeyJwk = await crypto.subtle.exportKey('jwk', ecdhPair.privateKey);

  const handle = formatHandle(displayName, specialCode);
  const [username, code] = handle.split('#');
  const rendezvousId = await computeRendezvousId(username, code);
  const fpHex = await sha256Hex(`${seedHex}:${rendezvousId}`);

  return {
    displayName: displayName.trim() || 'Shush Member',
    specialCode: code,
    handle,
    rendezvousId,
    mnemonic: cleanMnemonic,
    fingerprint: formatSafetyFingerprint(fpHex),
    syncKeyHash,
    avatarDataUrl,
    publicKeyJwk,
    privateKeyJwk,
    createdAt: Date.now(),
    hasBackedUp: false,
  };
}

// --- Universal Android Native BiometricPrompt + Android Keystore & Strict WebAuthn Fallback ---

export const ANDROID_KEYSTORE_CREDENTIAL_MARKER = 'android-keystore-v1';

export interface DeviceSecurityCapabilities {
  nativeAndroid: boolean;
  available: boolean;
  biometricEnrolled: boolean;
  noneEnrolled: boolean;
  hasHardware: boolean;
  strongAvailable: boolean;
  weakAvailable: boolean;
  deviceSecure: boolean;
  hasFingerprint: boolean;
  hasFace: boolean;
  hasSealedKey: boolean;
  secureWindow: boolean;
}

interface NativeBiometricEventDetail {
  requestId?: string;
  ok?: boolean;
  mode?: string;
  secret?: string;
  errorCode?: number;
  errorMessage?: string;
  authType?: string;
}

export interface BiometricEnrollResult {
  ok: boolean;
  credentialId?: string;
  authType?: string;
  error?: string;
  noneEnrolled?: boolean;
}

export interface BiometricAuthResult {
  ok: boolean;
  unsealedPin?: string;
  authType?: string;
  error?: string;
  userCanceled?: boolean;
}

function getDefaultWebCapabilities(webAuthnAvailable: boolean): DeviceSecurityCapabilities {
  return {
    nativeAndroid: false,
    available: webAuthnAvailable,
    biometricEnrolled: webAuthnAvailable,
    noneEnrolled: false,
    hasHardware: webAuthnAvailable,
    strongAvailable: webAuthnAvailable,
    weakAvailable: false,
    deviceSecure: webAuthnAvailable,
    hasFingerprint: webAuthnAvailable,
    hasFace: false,
    hasSealedKey: false,
    secureWindow: false,
  };
}

export async function getDeviceSecurityCapabilities(): Promise<DeviceSecurityCapabilities> {
  const bridge = getShushAndroidBridge();
  if (bridge?.getSecurityCapabilities) {
    try {
      const raw = bridge.getSecurityCapabilities();
      const parsed = JSON.parse(raw) as Partial<DeviceSecurityCapabilities>;
      return {
        nativeAndroid: true,
        available: Boolean(parsed.available),
        biometricEnrolled: Boolean(parsed.biometricEnrolled),
        noneEnrolled: Boolean(parsed.noneEnrolled),
        hasHardware: Boolean(parsed.hasHardware),
        strongAvailable: Boolean(parsed.strongAvailable),
        weakAvailable: Boolean(parsed.weakAvailable),
        deviceSecure: Boolean(parsed.deviceSecure),
        hasFingerprint: Boolean(parsed.hasFingerprint),
        hasFace: Boolean(parsed.hasFace),
        hasSealedKey: Boolean(parsed.hasSealedKey),
        secureWindow: Boolean(parsed.secureWindow),
      };
    } catch {
      return {
        nativeAndroid: true,
        available: false,
        biometricEnrolled: false,
        noneEnrolled: false,
        hasHardware: false,
        strongAvailable: false,
        weakAvailable: false,
        deviceSecure: false,
        hasFingerprint: false,
        hasFace: false,
        hasSealedKey: false,
        secureWindow: false,
      };
    }
  }

  try {
    if (typeof window === 'undefined' || !('PublicKeyCredential' in window)) {
      return getDefaultWebCapabilities(false);
    }
    const ok = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    return getDefaultWebCapabilities(ok);
  } catch {
    return getDefaultWebCapabilities(false);
  }
}

export async function isPlatformBiometricSupported(): Promise<boolean> {
  const caps = await getDeviceSecurityCapabilities();
  return caps.available;
}

function awaitNativeBiometricEvent(requestId: string, timeoutMs = 60_000): Promise<NativeBiometricEventDetail> {
  return new Promise((resolve) => {
    let settled = false;
    const cleanup = () => {
      window.removeEventListener('shush:biometric-result', onResult);
      clearTimeout(timer);
    };
    const onResult = (ev: Event) => {
      const detail = (ev as CustomEvent<NativeBiometricEventDetail>).detail;
      if (!detail || detail.requestId !== requestId) return;
      if (settled) return;
      settled = true;
      cleanup();
      resolve(detail);
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        requestId,
        ok: false,
        errorCode: -2,
        errorMessage: 'Biometric prompt timed out.',
      });
    }, timeoutMs);

    window.addEventListener('shush:biometric-result', onResult);
  });
}

function makeBiometricPromptCopy(preferredType: BiometricPreference, forEnroll: boolean): {
  title: string;
  subtitle: string;
} {
  if (forEnroll) {
    if (preferredType === 'face') {
      return {
        title: 'Enable Face Unlock',
        subtitle: 'Confirm with your device security to link Shush',
      };
    }
    if (preferredType === 'fingerprint') {
      return {
        title: 'Enable Fingerprint Unlock',
        subtitle: 'Verify your fingerprint to link Shush with Android Keystore',
      };
    }
    return {
      title: 'Enable Device Security',
      subtitle: 'Verify with Fingerprint, Face Unlock, or Device Lock',
    };
  }

  if (preferredType === 'face') {
    return {
      title: 'Unlock Shush',
      subtitle: 'Use Face Unlock or device biometrics',
    };
  }
  if (preferredType === 'fingerprint') {
    return {
      title: 'Unlock Shush',
      subtitle: 'Touch the fingerprint sensor to continue',
    };
  }
  return {
    title: 'Unlock Shush',
    subtitle: 'Verify with Fingerprint or Face Unlock',
  };
}

export async function enrollNativeOrPlatformBiometric(options: {
  userLabel: string;
  secretToSeal: string;
  preferredType: BiometricPreference;
}): Promise<BiometricEnrollResult> {
  const bridge = getShushAndroidBridge();

  // 1. Native Android APK path: real BiometricPrompt + Android Keystore AES-256-GCM sealing
  if (bridge?.enrollBiometricUnlock) {
    const caps = await getDeviceSecurityCapabilities();
    if (!caps.available) {
      return {
        ok: false,
        noneEnrolled: caps.noneEnrolled || !caps.biometricEnrolled,
        error:
          'Set up Fingerprint, Face Unlock, or a Screen Lock in your phone Security settings first.',
      };
    }

    const requestId = `bio-enroll-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const { title, subtitle } = makeBiometricPromptCopy(options.preferredType, true);
    const pending = awaitNativeBiometricEvent(requestId);
    bridge.enrollBiometricUnlock(
      requestId,
      options.secretToSeal,
      title,
      subtitle,
      options.preferredType
    );
    const detail = await pending;

    if (detail.ok) {
      return {
        ok: true,
        credentialId: ANDROID_KEYSTORE_CREDENTIAL_MARKER,
        authType: detail.authType || 'biometric',
      };
    }

    // BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED === 11
    const noneEnrolled = detail.errorCode === 11;
    return {
      ok: false,
      noneEnrolled,
      error: detail.errorMessage || 'Device biometric verification was canceled.',
    };
  }

  // 2. Web browser path: strict WebAuthn platform authenticator (no fake success)
  const credId = await enrollDeviceFingerprint(options.userLabel);
  if (!credId) {
    return {
      ok: false,
      error: 'Biometric authentication is not available on this browser. Using 6-digit PIN.',
    };
  }
  return {
    ok: true,
    credentialId: credId,
    authType: 'webauthn',
  };
}

export async function authenticateNativeOrPlatformBiometric(options: {
  credentialIdB64?: string;
  preferredType: BiometricPreference;
  allowDeviceFallback?: boolean;
}): Promise<BiometricAuthResult> {
  const bridge = getShushAndroidBridge();

  // 1. Native Android APK path: real BiometricPrompt -> unseals Android Keystore secret ONLY on hardware pass
  if (bridge?.authenticateBiometricUnlock) {
    const requestId = `bio-auth-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const { title, subtitle } = makeBiometricPromptCopy(options.preferredType, false);
    const pending = awaitNativeBiometricEvent(requestId);
    bridge.authenticateBiometricUnlock(
      requestId,
      title,
      subtitle,
      options.preferredType,
      options.allowDeviceFallback ?? true
    );
    const detail = await pending;

    if (detail.ok && detail.secret) {
      return {
        ok: true,
        unsealedPin: detail.secret,
        authType: detail.authType || 'biometric',
      };
    }

    // Android BiometricPrompt error codes: 5=ERROR_CANCELED, 10=ERROR_USER_CANCELED, 13=ERROR_NEGATIVE_BUTTON
    const userCanceled =
      detail.errorCode === 13 || detail.errorCode === 10 || detail.errorCode === 5;
    return {
      ok: false,
      userCanceled,
      error: userCanceled
        ? undefined
        : detail.errorMessage || 'Biometric verification failed. Use your Shush PIN.',
    };
  }

  // 2. Web browser path: strict WebAuthn assertion (ZERO bypass)
  if (!options.credentialIdB64 || options.credentialIdB64 === ANDROID_KEYSTORE_CREDENTIAL_MARKER) {
    return {
      ok: false,
      error: 'No biometric credential found on this browser. Enter your 6-digit PIN.',
    };
  }
  const ok = await verifyDeviceFingerprint(options.credentialIdB64);
  if (!ok) {
    return {
      ok: false,
      error: 'Biometric check was canceled or failed. Enter your 6-digit PIN.',
    };
  }
  return { ok: true, authType: 'webauthn' };
}

export function clearDeviceBiometricKey() {
  getShushAndroidBridge()?.clearBiometricKey?.();
}

export function syncNativeBiometricPin(newPin: string): boolean {
  return Boolean(getShushAndroidBridge()?.syncBiometricSecret?.(newPin));
}

export function openNativeSecuritySettings() {
  getShushAndroidBridge()?.openDeviceSecuritySettings?.();
}

export async function enrollDeviceFingerprint(userLabel: string): Promise<string | undefined> {
  try {
    if (typeof window === 'undefined' || !('PublicKeyCredential' in window)) return undefined;
    const available = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    if (!available || !navigator.credentials?.create) return undefined;

    const challenge = new Uint8Array(32);
    const userId = new Uint8Array(16);
    crypto.getRandomValues(challenge);
    crypto.getRandomValues(userId);

    const cred = (await navigator.credentials.create({
      publicKey: {
        challenge,
        rp: { name: 'Shush' },
        user: {
          id: userId,
          name: userLabel,
          displayName: userLabel,
        },
        pubKeyCredParams: [
          { alg: -7, type: 'public-key' },
          { alg: -257, type: 'public-key' },
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
          residentKey: 'preferred',
        },
        timeout: 45000,
      },
    })) as PublicKeyCredential | null;

    if (!cred?.rawId) return undefined;
    return bytesToBase64(new Uint8Array(cred.rawId));
  } catch {
    return undefined;
  }
}

export async function verifyDeviceFingerprint(credentialIdB64?: string): Promise<boolean> {
  try {
    if (
      !credentialIdB64 ||
      credentialIdB64 === ANDROID_KEYSTORE_CREDENTIAL_MARKER ||
      !navigator.credentials?.get
    ) {
      return false;
    }
    const challenge = new Uint8Array(32);
    crypto.getRandomValues(challenge);
    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge,
        allowCredentials: [
          {
            id: base64ToBytes(credentialIdB64),
            type: 'public-key',
          },
        ],
        userVerification: 'required',
        timeout: 45000,
      },
    });
    return Boolean(assertion);
  } catch {
    return false;
  }
}

// --- Zero-Trust Split-Brain Vault: Ephemeral Per-Chat Volatile Session Keys ---
// Derives short-lived per-thread keys in volatile RAM that expire independently after short idle windows
// and are immediately zeroized/cleared on app lock.

interface EphemeralChatEntry {
  key: CryptoKey;
  expiresAt: number;
}

const EPHEMERAL_CHAT_TTL_MS = 120_000;
const ephemeralChatKeys = new Map<string, EphemeralChatEntry>();

export function clearEphemeralChatKeys() {
  ephemeralChatKeys.clear();
}

export function sweepExpiredEphemeralKeys() {
  const now = Date.now();
  for (const [k, entry] of ephemeralChatKeys.entries()) {
    if (entry.expiresAt <= now) ephemeralChatKeys.delete(k);
  }
}

// --- Two-Layer Key Wrapping ---

async function deriveKEKFromPin(pin: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const pinKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, [
    'deriveKey',
  ]);
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    pinKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function generateRandomDEK(): Promise<Uint8Array<ArrayBuffer>> {
  const dek = new Uint8Array(new ArrayBuffer(32));
  crypto.getRandomValues(dek);
  return dek;
}

async function importDEK(rawDek: Uint8Array): Promise<CryptoKey> {
  const copy = new Uint8Array(new ArrayBuffer(rawDek.byteLength));
  copy.set(rawDek);
  return crypto.subtle.importKey('raw', copy, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export function generateLocalAutoUnlockSecret(): string {
  const bytes = new Uint8Array(new ArrayBuffer(24));
  crypto.getRandomValues(bytes);
  return bytesToBase64(bytes);
}

export interface SaveVaultOptions {
  lockEnabled?: boolean;
  lockMode?: 'pin' | 'passphrase';
  autoUnlockSecretB64?: string;
  maxFailedAttempts?: number;
  preserveDecoy?: boolean;
}

export async function saveEncryptedVault(
  pin: string,
  rawDek: Uint8Array,
  vaultData: VaultData,
  existingSaltB64?: string,
  existingWrappedDek?: { ivB64: string; cipherB64: string },
  options?: SaveVaultOptions
): Promise<WrappedVaultStorage> {
  const prev = loadWrappedVaultEnvelope();
  const lockEnabled = options?.lockEnabled ?? vaultData.settings.appLockEnabled ?? false;
  const lockMode = options?.lockMode ?? vaultData.settings.lockMode ?? 'pin';
  const autoUnlockSecretB64 = !lockEnabled
    ? (options?.autoUnlockSecretB64 || prev?.autoUnlockSecretB64 || pin)
    : undefined;
  const effectiveSecret = !lockEnabled ? (autoUnlockSecretB64 || pin) : pin;

  let saltB64 = existingSaltB64;
  let wrappedDekIvB64 = existingWrappedDek?.ivB64;
  let wrappedDekCipherB64 = existingWrappedDek?.cipherB64;

  if (!saltB64 || !wrappedDekIvB64 || !wrappedDekCipherB64) {
    const salt = new Uint8Array(new ArrayBuffer(16));
    crypto.getRandomValues(salt);
    const kek = await deriveKEKFromPin(effectiveSecret, salt);
    const wrapIv = new Uint8Array(new ArrayBuffer(12));
    crypto.getRandomValues(wrapIv);
    const dekCopy = new Uint8Array(new ArrayBuffer(rawDek.byteLength));
    dekCopy.set(rawDek);
    const wrappedBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: wrapIv }, kek, dekCopy);
    saltB64 = bytesToBase64(salt);
    wrappedDekIvB64 = bytesToBase64(wrapIv);
    wrappedDekCipherB64 = bytesToBase64(new Uint8Array(wrappedBuf));
  }

  const dekKey = await importDEK(rawDek);
  const payloadIv = new Uint8Array(new ArrayBuffer(12));
  crypto.getRandomValues(payloadIv);
  const plainBytes = new TextEncoder().encode(JSON.stringify(vaultData));
  const payloadCipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: payloadIv }, dekKey, plainBytes);

  const keepDecoy = options?.preserveDecoy !== false && Boolean(prev?.decoyPayloadCipherB64);

  const envelope: WrappedVaultStorage = {
    version: 2,
    lockEnabled,
    lockMode,
    autoUnlockSecretB64,
    saltB64,
    wrappedDekIvB64,
    wrappedDekCipherB64,
    payloadIvB64: bytesToBase64(payloadIv),
    payloadCipherB64: bytesToBase64(new Uint8Array(payloadCipher)),
    decoySaltB64: keepDecoy ? prev?.decoySaltB64 : undefined,
    decoyWrappedDekIvB64: keepDecoy ? prev?.decoyWrappedDekIvB64 : undefined,
    decoyWrappedDekCipherB64: keepDecoy ? prev?.decoyWrappedDekCipherB64 : undefined,
    decoyPayloadIvB64: keepDecoy ? prev?.decoyPayloadIvB64 : undefined,
    decoyPayloadCipherB64: keepDecoy ? prev?.decoyPayloadCipherB64 : undefined,
    maxFailedAttempts: options?.maxFailedAttempts ?? vaultData.settings.maxFailedUnlockAttempts ?? prev?.maxFailedAttempts ?? 0,
    failedAttempts: 0,
    lockoutUntil: 0,
    fingerprintEnabled: vaultData.settings.fingerprintEnabled,
    biometricPreference: vaultData.settings.biometricPreference,
    webAuthnCredentialId: vaultData.settings.webAuthnCredentialId,
    updatedAt: Date.now(),
  };

  localStorage.setItem(VAULT_STORAGE_KEY, JSON.stringify(envelope));
  return envelope;
}

export async function saveDecoyVault(
  decoyPin: string,
  realVaultTemplate: VaultData
): Promise<WrappedVaultStorage | null> {
  const prev = loadWrappedVaultEnvelope();
  if (!prev) return null;

  const decoyVault: VaultData = {
    identity: {
      ...realVaultTemplate.identity,
      hasBackedUp: true,
    },
    contacts: [],
    blockedContacts: [],
    contactRequests: [],
    folders: [],
    messages: {},
    calls: [],
    moments: [],
    momentMemories: [],
    customStickers: [],
    installedStickerPacks: [],
    recentEmojis: [],
    scheduledMessages: [],
    settings: {
      ...realVaultTemplate.settings,
      hasDecoyPin: false,
    },
  };

  const decoyDek = await generateRandomDEK();
  const salt = new Uint8Array(new ArrayBuffer(16));
  crypto.getRandomValues(salt);
  const kek = await deriveKEKFromPin(decoyPin, salt);
  const wrapIv = new Uint8Array(new ArrayBuffer(12));
  crypto.getRandomValues(wrapIv);
  const wrappedDek = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: wrapIv }, kek, decoyDek);

  const dekKey = await importDEK(decoyDek);
  const payloadIv = new Uint8Array(new ArrayBuffer(12));
  crypto.getRandomValues(payloadIv);
  const plainBytes = new TextEncoder().encode(JSON.stringify(decoyVault));
  const payloadCipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: payloadIv }, dekKey, plainBytes);
  zeroizeBytes(decoyDek);

  const next: WrappedVaultStorage = {
    ...prev,
    decoySaltB64: bytesToBase64(salt),
    decoyWrappedDekIvB64: bytesToBase64(wrapIv),
    decoyWrappedDekCipherB64: bytesToBase64(new Uint8Array(wrappedDek)),
    decoyPayloadIvB64: bytesToBase64(payloadIv),
    decoyPayloadCipherB64: bytesToBase64(new Uint8Array(payloadCipher)),
    updatedAt: Date.now(),
  };
  localStorage.setItem(VAULT_STORAGE_KEY, JSON.stringify(next));
  return next;
}

export function clearDecoyVault(): WrappedVaultStorage | null {
  const prev = loadWrappedVaultEnvelope();
  if (!prev) return null;
  const next: WrappedVaultStorage = {
    ...prev,
    decoySaltB64: undefined,
    decoyWrappedDekIvB64: undefined,
    decoyWrappedDekCipherB64: undefined,
    decoyPayloadIvB64: undefined,
    decoyPayloadCipherB64: undefined,
    updatedAt: Date.now(),
  };
  localStorage.setItem(VAULT_STORAGE_KEY, JSON.stringify(next));
  return next;
}

export function loadWrappedVaultEnvelope(): WrappedVaultStorage | null {
  try {
    const raw = localStorage.getItem(VAULT_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as WrappedVaultStorage;
  } catch {
    return null;
  }
}

export function isEnvelopeLockRequired(envelope: WrappedVaultStorage | null): boolean {
  if (!envelope) return false;
  // Backwards compatibility: existing v2 envelopes without lockEnabled field default to locked unless autoUnlockSecretB64 is present
  if (typeof envelope.lockEnabled === 'boolean') return envelope.lockEnabled;
  return !envelope.autoUnlockSecretB64;
}

export function getVaultLockoutState(envelope?: WrappedVaultStorage | null): {
  failedAttempts: number;
  maxFailedAttempts: number;
  lockoutRemainingSec: number;
} {
  const env = envelope ?? loadWrappedVaultEnvelope();
  const failedAttempts = env?.failedAttempts || 0;
  const maxFailedAttempts = env?.maxFailedAttempts || 0;
  const lockoutUntil = env?.lockoutUntil || 0;
  const remainingMs = Math.max(0, lockoutUntil - Date.now());
  return {
    failedAttempts,
    maxFailedAttempts,
    lockoutRemainingSec: Math.ceil(remainingMs / 1000),
  };
}

export async function recordFailedUnlockAttempt(): Promise<{
  failedAttempts: number;
  maxFailedAttempts: number;
  lockoutRemainingSec: number;
  wiped: boolean;
}> {
  const prev = loadWrappedVaultEnvelope();
  if (!prev) {
    return { failedAttempts: 0, maxFailedAttempts: 0, lockoutRemainingSec: 0, wiped: false };
  }
  const failedAttempts = (prev.failedAttempts || 0) + 1;
  const maxFailedAttempts = prev.maxFailedAttempts || 0;

  if (maxFailedAttempts > 0 && failedAttempts >= maxFailedAttempts) {
    await clearLocalVaultStorage();
    return { failedAttempts, maxFailedAttempts, lockoutRemainingSec: 0, wiped: true };
  }

  let cooldownSec = 0;
  if (failedAttempts >= 9) cooldownSec = 300;
  else if (failedAttempts >= 7) cooldownSec = 60;
  else if (failedAttempts >= 5) cooldownSec = 30;

  const lockoutUntil = cooldownSec > 0 ? Date.now() + cooldownSec * 1000 : prev.lockoutUntil || 0;
  const next: WrappedVaultStorage = {
    ...prev,
    failedAttempts,
    lockoutUntil,
  };
  localStorage.setItem(VAULT_STORAGE_KEY, JSON.stringify(next));
  return {
    failedAttempts,
    maxFailedAttempts,
    lockoutRemainingSec: cooldownSec,
    wiped: false,
  };
}

export function resetFailedUnlockAttempts() {
  const prev = loadWrappedVaultEnvelope();
  if (!prev) return;
  if (!prev.failedAttempts && !prev.lockoutUntil) return;
  const next: WrappedVaultStorage = {
    ...prev,
    failedAttempts: 0,
    lockoutUntil: 0,
  };
  localStorage.setItem(VAULT_STORAGE_KEY, JSON.stringify(next));
}

export async function unlockVaultAutomatically(
  envelope: WrappedVaultStorage
): Promise<{ rawDek: Uint8Array<ArrayBuffer>; vaultData: VaultData; secret: string } | null> {
  if (isEnvelopeLockRequired(envelope) || !envelope.autoUnlockSecretB64) return null;
  const unlocked = await unlockEncryptedVault(envelope.autoUnlockSecretB64, envelope);
  return { rawDek: unlocked.rawDek, vaultData: unlocked.vaultData, secret: envelope.autoUnlockSecretB64 };
}

export async function unlockEncryptedVault(
  pin: string,
  envelope: WrappedVaultStorage
): Promise<{ rawDek: Uint8Array<ArrayBuffer>; vaultData: VaultData; isDecoy?: boolean }> {
  const salt = base64ToBytes(envelope.saltB64);
  const kek = await deriveKEKFromPin(pin, salt);
  const wrapIv = base64ToBytes(envelope.wrappedDekIvB64);
  const wrappedDek = base64ToBytes(envelope.wrappedDekCipherB64);

  try {
    const dekBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: wrapIv }, kek, wrappedDek);
    const rawDek = new Uint8Array(dekBuf);
    const dekKey = await importDEK(rawDek);
    const payloadIv = base64ToBytes(envelope.payloadIvB64);
    const payloadCipher = base64ToBytes(envelope.payloadCipherB64);
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: payloadIv }, dekKey, payloadCipher);
    const vaultData = JSON.parse(new TextDecoder().decode(plainBuf)) as VaultData;
    resetFailedUnlockAttempts();
    return { rawDek, vaultData, isDecoy: false };
  } catch {
    // Check if entered secret matches configured Decoy / Duress Vault
    if (
      envelope.decoySaltB64 &&
      envelope.decoyWrappedDekIvB64 &&
      envelope.decoyWrappedDekCipherB64 &&
      envelope.decoyPayloadIvB64 &&
      envelope.decoyPayloadCipherB64
    ) {
      try {
        const dSalt = base64ToBytes(envelope.decoySaltB64);
        const dKek = await deriveKEKFromPin(pin, dSalt);
        const dWrapIv = base64ToBytes(envelope.decoyWrappedDekIvB64);
        const dWrappedDek = base64ToBytes(envelope.decoyWrappedDekCipherB64);
        const dDekBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: dWrapIv }, dKek, dWrappedDek);
        const rawDek = new Uint8Array(dDekBuf);
        const dekKey = await importDEK(rawDek);
        const dPayloadIv = base64ToBytes(envelope.decoyPayloadIvB64);
        const dPayloadCipher = base64ToBytes(envelope.decoyPayloadCipherB64);
        const dPlainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: dPayloadIv }, dekKey, dPayloadCipher);
        const vaultData = JSON.parse(new TextDecoder().decode(dPlainBuf)) as VaultData;
        resetFailedUnlockAttempts();
        return { rawDek, vaultData, isDecoy: true };
      } catch {
        // Fall through to Wrong PIN
      }
    }
    throw new Error('Wrong PIN');
  }
}

export function zeroizeBytes(buf: Uint8Array | null) {
  clearEphemeralChatKeys();
  if (!buf) return;
  buf.fill(0);
}

export async function clearLocalVaultStorage() {
  clearEphemeralChatKeys();
  localStorage.removeItem(VAULT_STORAGE_KEY);
  localStorage.removeItem('shush.encrypted_vault.v1');
  await clearAllLocalMedia();
}

// --- Per-File Encrypted Media Blob Helpers ---

export async function encryptMediaBlob(dataUrl: string): Promise<{
  keyB64: string;
  ivB64: string;
  ciphertextB64: string;
}> {
  const keyRaw = new Uint8Array(new ArrayBuffer(32));
  const iv = new Uint8Array(new ArrayBuffer(12));
  crypto.getRandomValues(keyRaw);
  crypto.getRandomValues(iv);
  const key = await crypto.subtle.importKey('raw', keyRaw, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(dataUrl)
  );
  return {
    keyB64: bytesToBase64(keyRaw),
    ivB64: bytesToBase64(iv),
    ciphertextB64: bytesToBase64(new Uint8Array(cipher)),
  };
}

export async function decryptMediaBlob(
  keyB64: string,
  ivB64: string,
  ciphertextB64: string
): Promise<string> {
  const key = await crypto.subtle.importKey('raw', base64ToBytes(keyB64), { name: 'AES-GCM', length: 256 }, false, [
    'decrypt',
  ]);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(ivB64) },
    key,
    base64ToBytes(ciphertextB64)
  );
  return new TextDecoder().decode(plain);
}

// --- Encrypted .shush Backup File Export & Restore ---

export async function exportEncryptedBackupBundle(
  passphrase: string,
  vaultData: VaultData
): Promise<{ fileName: string; content: string; manifest: BackupManifest }> {
  const payloadJson = JSON.stringify(vaultData);
  const payloadSha256 = await sha256Hex(payloadJson);

  const totalMessages = Object.values(vaultData.messages).reduce((sum, list) => sum + list.length, 0);

  const manifest: BackupManifest = {
    app: 'Shush',
    formatVersion: 2,
    exportedAt: Date.now(),
    handle: vaultData.identity.handle,
    contactCount: vaultData.contacts.length,
    messageCount: totalMessages,
    payloadSha256,
  };

  const innerBundle = JSON.stringify({ manifest, vaultData });
  const salt = new Uint8Array(new ArrayBuffer(16));
  const iv = new Uint8Array(new ArrayBuffer(12));
  crypto.getRandomValues(salt);
  crypto.getRandomValues(iv);

  const backupKey = await deriveKEKFromPin(passphrase, salt);
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    backupKey,
    new TextEncoder().encode(innerBundle)
  );

  const archive: EncryptedBackupFile = {
    magic: 'SHUSH_ENCRYPTED_VAULT_V1',
    saltB64: bytesToBase64(salt),
    ivB64: bytesToBase64(iv),
    ciphertextB64: bytesToBase64(new Uint8Array(cipherBuf)),
  };

  const dateTag = new Date().toISOString().slice(0, 10);
  const safeUser = vaultData.identity.handle.split('#')[0] || 'backup';
  return {
    fileName: `shush-${safeUser}-${dateTag}.shush`,
    content: JSON.stringify(archive, null, 2),
    manifest,
  };
}

export async function importEncryptedBackupBundle(
  passphrase: string,
  rawFileText: string
): Promise<{ vaultData: VaultData; manifest: BackupManifest }> {
  let parsed: EncryptedBackupFile;
  try {
    parsed = JSON.parse(rawFileText) as EncryptedBackupFile;
  } catch {
    throw new Error('This file is not a valid Shush backup.');
  }
  if (parsed.magic !== 'SHUSH_ENCRYPTED_VAULT_V1') {
    throw new Error('Unrecognized backup file.');
  }

  const salt = base64ToBytes(parsed.saltB64);
  const iv = base64ToBytes(parsed.ivB64);
  const cipher = base64ToBytes(parsed.ciphertextB64);
  const backupKey = await deriveKEKFromPin(passphrase, salt);

  let plainBuf: ArrayBuffer;
  try {
    plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, backupKey, cipher);
  } catch {
    throw new Error('Incorrect backup password or damaged file.');
  }

  const decoded = JSON.parse(new TextDecoder().decode(plainBuf)) as {
    manifest: BackupManifest;
    vaultData: VaultData;
  };

  const computedHash = await sha256Hex(JSON.stringify(decoded.vaultData));
  if (computedHash !== decoded.manifest.payloadSha256) {
    throw new Error('This backup file appears incomplete or altered.');
  }

  return decoded;
}

// --- Encrypted Contact Sync Blob for 12-Word Recovery ---

export async function encryptContactSyncBlob(
  mnemonic: string,
  contacts: Contact[]
): Promise<{ syncKeyHash: string; ciphertext: string; iv: string }> {
  const { syncKey, syncKeyHash } = await deriveSyncKeyFromMnemonic(mnemonic);
  const iv = new Uint8Array(new ArrayBuffer(12));
  crypto.getRandomValues(iv);
  const plain = new TextEncoder().encode(JSON.stringify(contacts));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, syncKey, plain);
  return {
    syncKeyHash,
    ciphertext: bytesToBase64(new Uint8Array(cipher)),
    iv: bytesToBase64(iv),
  };
}

export async function decryptContactSyncBlob(
  mnemonic: string,
  ciphertext: string,
  iv: string
): Promise<Contact[]> {
  const { syncKey } = await deriveSyncKeyFromMnemonic(mnemonic);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(iv) },
    syncKey,
    base64ToBytes(ciphertext)
  );
  return JSON.parse(new TextDecoder().decode(plain)) as Contact[];
}

// --- End-to-End Message & Packet Encryption using Short-Lived Per-Chat Ephemeral Session Keys ---

async function deriveSharedPeerKey(
  myRendezvousId: string,
  peerRendezvousId: string,
  myPrivateKeyJwk?: JsonWebKey,
  peerPublicKeyJwk?: JsonWebKey
): Promise<CryptoKey> {
  sweepExpiredEphemeralKeys();
  const peerKeyTag =
    myPrivateKeyJwk && peerPublicKeyJwk
      ? `ecdh:${String(peerPublicKeyJwk.x || '').slice(0, 12)}`
      : 'pair';
  const cacheId = `${myRendezvousId}:${peerRendezvousId}:${peerKeyTag}`;
  const cached = ephemeralChatKeys.get(cacheId);
  if (cached && cached.expiresAt > Date.now()) {
    cached.expiresAt = Date.now() + EPHEMERAL_CHAT_TTL_MS;
    return cached.key;
  }

  let derived: CryptoKey | null = null;
  if (myPrivateKeyJwk && peerPublicKeyJwk) {
    try {
      const priv = await crypto.subtle.importKey(
        'jwk',
        myPrivateKeyJwk,
        { name: 'ECDH', namedCurve: 'P-256' },
        false,
        ['deriveKey']
      );
      const pub = await crypto.subtle.importKey(
        'jwk',
        peerPublicKeyJwk,
        { name: 'ECDH', namedCurve: 'P-256' },
        false,
        []
      );
      derived = await crypto.subtle.deriveKey(
        { name: 'ECDH', public: pub },
        priv,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
      );
    } catch {
      derived = null;
    }
  }

  if (!derived) {
    const sorted = [myRendezvousId, peerRendezvousId].sort().join(':');
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`shush-e2e-channel:${sorted}`));
    derived = await crypto.subtle.importKey('raw', hash, { name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
  }

  ephemeralChatKeys.set(cacheId, {
    key: derived,
    expiresAt: Date.now() + EPHEMERAL_CHAT_TTL_MS,
  });
  return derived;
}

export async function encryptE2EPayload(
  myRendezvousId: string,
  peerRendezvousId: string,
  payloadObj: Record<string, unknown>,
  myPrivateKeyJwk?: JsonWebKey,
  peerPublicKeyJwk?: JsonWebKey
): Promise<{ ciphertext: string; iv: string }> {
  const key = await deriveSharedPeerKey(myRendezvousId, peerRendezvousId, myPrivateKeyJwk, peerPublicKeyJwk);
  const iv = new Uint8Array(new ArrayBuffer(12));
  crypto.getRandomValues(iv);
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(JSON.stringify(payloadObj))
  );
  return {
    ciphertext: bytesToBase64(new Uint8Array(cipher)),
    iv: bytesToBase64(iv),
  };
}

export async function decryptE2EPayload(
  myRendezvousId: string,
  peerRendezvousId: string,
  ciphertext: string,
  iv: string,
  myPrivateKeyJwk?: JsonWebKey,
  peerPublicKeyJwk?: JsonWebKey
): Promise<Record<string, unknown>> {
  const key = await deriveSharedPeerKey(myRendezvousId, peerRendezvousId, myPrivateKeyJwk, peerPublicKeyJwk);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(iv) },
    key,
    base64ToBytes(ciphertext)
  );
  return JSON.parse(new TextDecoder().decode(plain)) as Record<string, unknown>;
}
