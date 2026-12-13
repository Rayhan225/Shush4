import React from 'react';
import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import { getShushAndroidBridge, isNativeCapacitorRuntime } from '../config/relayEndpoint';
import { exportEncryptedBackupBundle, importEncryptedBackupBundle } from '../crypto/vault';
import type { BackupManifest, VaultData } from '../types/shush';

export const SCOPES = ['https://www.googleapis.com/auth/drive.appdata'];

const DRIVE_BACKUP_FILENAME = 'shush_encrypted_vault_v1.shush';

const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(app);

function buildGoogleProvider(loginHint?: string): GoogleAuthProvider {
  const p = new GoogleAuthProvider();
  SCOPES.forEach((scope) => p.addScope(scope));
  const params: Record<string, string> = { prompt: 'select_account' };
  if (loginHint && loginHint.includes('@')) {
    params.login_hint = loginHint;
  }
  p.setCustomParameters(params);
  return p;
}

// Access token lives STRICTLY in volatile JS memory — never persisted to localStorage or sessionStorage
let isSigningIn = false;
let cachedAccessToken: string | null = null;
let cachedUserEmail: string | null = null;
let redirectResultChecked = false;

export interface DriveBackupMeta {
  id: string;
  fileId: string;
  name: string;
  modifiedTime: string;
  sizeBytes: number;
}

export type DriveBackupMetadata = DriveBackupMeta;

export function getLinkedDeviceGoogleEmail(): string | null {
  try {
    const email = getShushAndroidBridge()?.getLinkedGoogleAccountEmail?.()?.trim();
    return email || null;
  } catch {
    return null;
  }
}

export function initDriveAuth(
  onSignedIn?: (email: string | null, token: string, user?: User | null) => void,
  onSignedOut?: () => void
) {
  // Capture token if returning from a Firebase mobile/WebView redirect sign-in
  if (!redirectResultChecked) {
    redirectResultChecked = true;
    void getRedirectResult(auth)
      .then((result) => {
        if (!result) return;
        const credential = GoogleAuthProvider.credentialFromResult(result);
        if (credential?.accessToken) {
          cachedAccessToken = credential.accessToken;
          cachedUserEmail = result.user.email || cachedUserEmail || 'Google Account';
          onSignedIn?.(cachedUserEmail, cachedAccessToken, result.user);
        }
      })
      .catch(() => undefined);
  }

  // If already holding a live native/in-memory token, notify caller right away
  if (cachedAccessToken) {
    onSignedIn?.(cachedUserEmail || auth.currentUser?.email || getLinkedDeviceGoogleEmail(), cachedAccessToken, auth.currentUser);
  }

  return onAuthStateChanged(auth, (user) => {
    if (cachedAccessToken) {
      cachedUserEmail = cachedUserEmail || user?.email || getLinkedDeviceGoogleEmail();
      onSignedIn?.(cachedUserEmail, cachedAccessToken, user);
    } else if (!isSigningIn && !user) {
      cachedAccessToken = null;
      cachedUserEmail = null;
      onSignedOut?.();
    }
  });
}

export function getCachedDriveSession(): { email: string | null; hasToken: boolean } {
  return {
    email: cachedUserEmail || auth.currentUser?.email || getLinkedDeviceGoogleEmail(),
    hasToken: Boolean(cachedAccessToken),
  };
}

export function getDriveSession(): { accessToken: string; email: string } | null {
  if (!cachedAccessToken) return null;
  return {
    accessToken: cachedAccessToken,
    email: cachedUserEmail || auth.currentUser?.email || getLinkedDeviceGoogleEmail() || 'Google Account',
  };
}

interface NativeGoogleDriveAuthResult {
  requestId: string;
  ok: boolean;
  email?: string;
  accessToken?: string;
  canceled?: boolean;
  fallbackToWeb?: boolean;
  error?: string;
}

function requestNativeAndroidDeviceGoogleAuth(
  preferredEmail: string,
  scope: string
): Promise<NativeGoogleDriveAuthResult | null> {
  const bridge = getShushAndroidBridge();
  if (!bridge?.pickAndAuthGoogleDriveAccount) return Promise.resolve(null);

  return new Promise((resolve) => {
    const requestId = `gdrive_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    let settled = false;
    const finish = (val: NativeGoogleDriveAuthResult | null) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('shush:google-drive-auth', onEvent as EventListener);
      window.clearTimeout(timer);
      resolve(val);
    };

    const onEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<NativeGoogleDriveAuthResult>).detail;
      if (!detail || detail.requestId !== requestId) return;
      finish(detail);
    };

    const timer = window.setTimeout(() => {
      finish({
        requestId,
        ok: false,
        fallbackToWeb: true,
        error: 'Timed out waiting for device Google account.',
      });
    }, 65000);

    window.addEventListener('shush:google-drive-auth', onEvent as EventListener);
    try {
      bridge.pickAndAuthGoogleDriveAccount?.(requestId, preferredEmail, scope);
    } catch {
      finish({ requestId, ok: false, fallbackToWeb: true });
    }
  });
}

export async function signInWithGoogleDrive(options?: {
  switchAccount?: boolean;
  loginHint?: string;
}): Promise<{ email: string; accessToken: string }> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('Connect to the internet to sign in to Google Drive.');
  }
  isSigningIn = true;
  try {
    let loginHint = options?.loginHint || '';

    // 1) Native Android On-Device Google Account Sync (AccountManager + Google Play Services)
    const bridge = getShushAndroidBridge();
    if (bridge?.pickAndAuthGoogleDriveAccount) {
      const preferred = options?.switchAccount
        ? ''
        : loginHint || getLinkedDeviceGoogleEmail() || '';
      const nativeRes = await requestNativeAndroidDeviceGoogleAuth(preferred, SCOPES[0]);

      if (nativeRes?.ok && nativeRes.accessToken) {
        cachedAccessToken = nativeRes.accessToken;
        cachedUserEmail = nativeRes.email || preferred || 'Google Account';
        return {
          email: cachedUserEmail,
          accessToken: cachedAccessToken,
        };
      }

      if (nativeRes?.canceled) {
        throw new Error('Google account selection canceled.');
      }

      if (nativeRes?.email) {
        loginHint = nativeRes.email;
      }

      // If Play Services returned a hard non-fallback error, surface it
      if (nativeRes && !nativeRes.fallbackToWeb && nativeRes.error) {
        throw new Error(nativeRes.error);
      }

      // Never kick the user out to an external browser inside the native Android app
      if (isNativeCapacitorRuntime()) {
        throw new Error(
          nativeRes?.error ||
            'Could not connect directly to your phone Google account. Make sure Google Play Services is available and this APK signing key is authorized.'
        );
      }
    }

    if (isNativeCapacitorRuntime()) {
      throw new Error('Native Google account bridge unavailable in this build.');
    }

    // 2) Web / Firebase OAuth sign-in (with on-device login_hint when available & automatic redirect fallback)
    const googleProvider = buildGoogleProvider(loginHint || undefined);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (!credential?.accessToken) {
        throw new Error('Could not obtain Google Drive permission. Please try again.');
      }
      cachedAccessToken = credential.accessToken;
      cachedUserEmail = result.user.email || loginHint || 'Google Account';
      return {
        email: cachedUserEmail,
        accessToken: cachedAccessToken,
      };
    } catch (popupErr: unknown) {
      const code = (popupErr as { code?: string })?.code || '';
      if (
        code === 'auth/popup-blocked' ||
        code === 'auth/operation-not-supported-in-this-environment' ||
        code === 'auth/web-storage-unsupported'
      ) {
        await signInWithRedirect(auth, googleProvider);
        throw new Error('Continuing Google sign-in…');
      }
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        throw new Error('Google sign-in canceled.');
      }
      throw popupErr instanceof Error
        ? popupErr
        : new Error('Could not connect to Google Drive. Please try again.');
    }
  } finally {
    isSigningIn = false;
  }
}

export async function signOutGoogleDrive(): Promise<void> {
  const prevToken = cachedAccessToken || '';
  cachedAccessToken = null;
  cachedUserEmail = null;
  try {
    getShushAndroidBridge()?.signOutGoogleDriveAccount?.(prevToken);
  } catch {
    // Ignore bridge cleanup error
  }
  await auth.signOut().catch(() => undefined);
}

async function requireToken(overrideToken?: string): Promise<string> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('Google Drive backup is available when online.');
  }
  const token = overrideToken || cachedAccessToken;
  if (!token) {
    throw new Error('Sign in with Google first.');
  }
  return token;
}

export async function findDriveBackup(accessToken?: string): Promise<DriveBackupMetadata | null> {
  const token = await requireToken(accessToken);
  const query = encodeURIComponent(`name='${DRIVE_BACKUP_FILENAME}' and trashed=false`);
  const url = `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${query}&fields=files(id,name,modifiedTime,size)&orderBy=modifiedTime%20desc&pageSize=1`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) {
    cachedAccessToken = null;
    throw new Error('Google session expired. Please sign in again.');
  }
  if (!res.ok) {
    throw new Error('Could not check your Google Drive backup.');
  }
  const data = (await res.json()) as {
    files?: { id: string; name: string; modifiedTime: string; size?: string }[];
  };
  const first = data.files?.[0];
  if (!first) return null;
  return {
    id: first.id,
    fileId: first.id,
    name: first.name,
    modifiedTime: first.modifiedTime,
    sizeBytes: Number(first.size || 0),
  };
}

// End-to-end encrypted BEFORE touching Google Drive (zero-knowledge appDataFolder)
export async function uploadEncryptedDriveBackup(
  accessToken: string,
  passphrase: string,
  vaultData: VaultData,
  existingFileId?: string
): Promise<DriveBackupMetadata> {
  const token = await requireToken(accessToken);
  const { content } = await exportEncryptedBackupBundle(passphrase, vaultData);

  const metadata = existingFileId
    ? { name: DRIVE_BACKUP_FILENAME }
    : { name: DRIVE_BACKUP_FILENAME, parents: ['appDataFolder'] };

  const boundary = `shush_boundary_${Date.now()}`;
  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json\r\n\r\n` +
    `${content}\r\n` +
    `--${boundary}--`;

  const uploadUrl = existingFileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingFileId)}?uploadType=multipart&fields=id,name,modifiedTime,size`
    : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime,size';

  const res = await fetch(uploadUrl, {
    method: existingFileId ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body,
  });

  if (res.status === 401) {
    cachedAccessToken = null;
    throw new Error('Google session expired. Please sign in again.');
  }
  if (!res.ok) {
    throw new Error('Could not upload encrypted backup to Google Drive.');
  }

  const uploaded = (await res.json()) as {
    id: string;
    name: string;
    modifiedTime: string;
    size?: string;
  };
  return {
    id: uploaded.id,
    fileId: uploaded.id,
    name: uploaded.name,
    modifiedTime: uploaded.modifiedTime,
    sizeBytes: Number(uploaded.size || content.length),
  };
}

export async function downloadAndDecryptDriveBackup(
  accessToken: string,
  fileId: string,
  passphrase: string
): Promise<{ manifest: BackupManifest; vaultData: VaultData }> {
  const token = await requireToken(accessToken);
  const targetId = fileId || (await findDriveBackup(token))?.id;
  if (!targetId) {
    throw new Error('No Shush backup found in this Google Drive account.');
  }

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(targetId)}?alt=media`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (res.status === 401) {
    cachedAccessToken = null;
    throw new Error('Google session expired. Please sign in again.');
  }
  if (!res.ok) {
    throw new Error('Could not download backup from Google Drive.');
  }

  const rawText = await res.text();
  return importEncryptedBackupBundle(passphrase, rawText);
}

export async function deleteDriveBackup(accessToken: string, fileId: string): Promise<void> {
  const token = await requireToken(accessToken);
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (res.status === 401) {
    cachedAccessToken = null;
    throw new Error('Google session expired. Please sign in again.');
  }
  if (!res.ok && res.status !== 404) {
    throw new Error('Could not delete backup from Google Drive.');
  }
}

// Official-styled Sign in with Google button (per Google branding guidelines)
export const GoogleSignInButton: React.FC<{
  onClick: () => void;
  disabled?: boolean;
  label?: string;
}> = ({ onClick, disabled, label = 'Sign in with Google' }) =>
  React.createElement(
    'button',
    {
      type: 'button',
      onClick,
      disabled,
      className:
        'w-full h-11 px-4 rounded-xl bg-white text-[#1F1F1F] border border-[#747775]/40 hover:bg-[#F8FAFD] active:scale-[0.98] transition-all flex items-center justify-center gap-3 font-medium text-sm shadow-xs disabled:opacity-50',
    },
    React.createElement(
      'svg',
      { viewBox: '0 0 48 48', className: 'w-[18px] h-[18px] shrink-0', 'aria-hidden': true },
      React.createElement('path', {
        fill: '#EA4335',
        d: 'M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z',
      }),
      React.createElement('path', {
        fill: '#4285F4',
        d: 'M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z',
      }),
      React.createElement('path', {
        fill: '#FBBC05',
        d: 'M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z',
      }),
      React.createElement('path', {
        fill: '#34A853',
        d: 'M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z',
      })
    ),
    React.createElement('span', null, label)
  );
