import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ArrowLeft,
  KeyRound,
  Download,
  Upload,
  Copy,
  Check,
  Trash2,
  X,
  AlertTriangle,
  Camera,
  HardDrive,
  Sparkles,
  LogOut,
  Pencil,
  Eye,
  EyeOff,
  CheckCheck,
  MessageSquareMore,
  ShieldCheck,
  Wifi,
  Vibrate,
  Clock,
  Cloud,
  CloudUpload,
  CloudDownload,
  Volume2,
  Radio,
  Languages,
  ChevronRight,
  Search,
  Ban,
  Star,
  Bell,
  Moon,
  Timer,
  ShieldAlert,
  Smartphone,
  UserCheck,
  History,
  Sparkles as SparklesIcon,
} from 'lucide-react';
import type {
  AppIconDisguiseId,
  AppSettings,
  AutoBackupSchedule,
  AutoSaverMode,
  BiometricPreference,
  DisappearingTimerSec,
  LeaveLockDelay,
  LockMode,
  MediaDownloadPreference,
  NotificationPrivacyMode,
  NotificationToneId,
  UserIdentity,
  VaultData,
} from '../types/shush';
import {
  clearDeviceBiometricKey,
  enrollNativeOrPlatformBiometric,
  exportEncryptedBackupBundle,
  getDeviceSecurityCapabilities,
  importEncryptedBackupBundle,
  openNativeSecuritySettings,
  type DeviceSecurityCapabilities,
} from '../crypto/vault';
import {
  clearAllLocalMedia,
  createAvatarDataUrl,
  getDeviceStorageEstimate,
} from '../storage/mediaStore';
import { SHUSH_THEMES } from '../data/themes';
import type { DevicePowerNetworkState } from '../hooks/useDevicePowerNetwork';
import { getShushAndroidBridge } from '../config/relayEndpoint';
import { hapticTick, playNotificationTone } from '../transport/transportClient';
import { useBackHandler } from '../utils/backNavigation';
import { SUPPORTED_LANGUAGES, getDefaultPreferredLanguage } from '../utils/translator';
import {
  deleteDriveBackup,
  downloadAndDecryptDriveBackup,
  findDriveBackup,
  getDriveSession,
  getLinkedDeviceGoogleEmail,
  GoogleSignInButton,
  initDriveAuth,
  signInWithGoogleDrive,
  signOutGoogleDrive,
  uploadEncryptedDriveBackup,
  type DriveBackupMetadata,
} from '../services/googleDriveBackup';
import {
  ShushBatteryLeafIcon,
  ShushCallsIcon,
  ShushFaceIdIcon,
  ShushFingerprintIcon,
  ShushLockIcon,
  ShushPaletteIcon,
  ShushShareIcon,
} from './ShushIcons';

interface VaultSettingsTabProps {
  identity: UserIdentity;
  settings: AppSettings;
  vaultData: VaultData;
  currentPin: string;
  powerNet: DevicePowerNetworkState;
  onUpdateProfile: (patch: {
    displayName?: string;
    avatarDataUrl?: string;
    bio?: string;
    statusEmoji?: string;
  }) => Promise<void>;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onConfigureAppLock: (config: {
    enabled: boolean;
    lockMode?: LockMode;
    newSecret?: string;
    currentSecret?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onConfigureDecoyPin: (decoySecret: string | null) => Promise<{ ok: boolean; error?: string }>;
  onChangePin: (newPin: string, newLockMode?: LockMode) => Promise<void>;
  onMarkBackedUp: () => void;
  onRestoreBackupData: (restored: VaultData) => Promise<void>;
  onOpenStarredHub: () => void;
  onOpenStorageManager: () => void;
  onLockNow: () => void;
  onWipeVault: () => void;
  onUnblockContact?: (rendezvousId: string) => void;
  onSecureCopy: (text: string, label: string) => void;
  onShareInvite: (handle: string, label?: string) => void;
  onNotify: (msg: string) => void;
}

function formatStorageBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export const VaultSettingsTab: React.FC<VaultSettingsTabProps> = ({
  identity,
  settings,
  vaultData,
  currentPin,
  powerNet,
  onUpdateProfile,
  onUpdateSettings,
  onConfigureAppLock,
  onConfigureDecoyPin,
  onChangePin,
  onMarkBackedUp,
  onRestoreBackupData,
  onOpenStarredHub,
  onOpenStorageManager,
  onLockNow,
  onWipeVault,
  onUnblockContact,
  onSecureCopy,
  onShareInvite,
  onNotify,
}) => {
  // Settings Drill-Down Category & Search
  type SettingsCategory =
    | null
    | 'appearance'
    | 'security'
    | 'privacy'
    | 'notifications'
    | 'media'
    | 'backup'
    | 'device';
  const [activeCategory, setActiveCategory] = useState<SettingsCategory>(null);
  const [settingsSearch, setSettingsSearch] = useState('');

  // Profile edit + Rich About / Emoji status
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(identity.displayName);
  const [editingBio, setEditingBio] = useState(false);
  const [bioDraft, setBioDraft] = useState(identity.bio || '');
  const [statusEmojiDraft, setStatusEmojiDraft] = useState(identity.statusEmoji || '');
  const avatarInputRef = useRef<HTMLInputElement>(null);

  // Optional App Lock Setup / Disable & Decoy PIN sheets
  const [lockSetupOpen, setLockSetupOpen] = useState<'enable' | 'disable' | null>(null);
  const [lockSetupMode, setLockSetupMode] = useState<LockMode>(settings.lockMode || 'pin');
  const [lockSecret1, setLockSecret1] = useState('');
  const [lockSecret2, setLockSecret2] = useState('');
  const [lockSetupErr, setLockSetupErr] = useState('');
  const [lockSetupBusy, setLockSetupBusy] = useState(false);

  const [decoyModalOpen, setDecoyModalOpen] = useState(false);
  const [decoyInput, setDecoyInput] = useState('');
  const [decoyErr, setDecoyErr] = useState('');
  const [decoyBusy, setDecoyBusy] = useState(false);

  // Device compatibility & storage readouts
  const [deviceSecurityCaps, setDeviceSecurityCaps] = useState<DeviceSecurityCapabilities | null>(
    null
  );
  const [enrollingBiometric, setEnrollingBiometric] = useState(false);
  const [storageInfo, setStorageInfo] = useState<{ usageBytes: number; quotaBytes: number } | null>(
    null
  );
  const [permStatus, setPermStatus] = useState<{ camera: string; microphone: string }>({
    camera: 'ask',
    microphone: 'ask',
  });

  // PIN-gated recovery words modal
  const [seedModalOpen, setSeedModalOpen] = useState(false);
  const [seedPinInput, setSeedPinInput] = useState('');
  const [seedUnlocked, setSeedUnlocked] = useState(false);
  const [seedPinError, setSeedPinError] = useState('');

  // Backup file sheet
  const [backupSheet, setBackupSheet] = useState<'export' | 'import' | null>(null);
  const [backupPass, setBackupPass] = useState('');
  const [importFileText, setImportFileText] = useState('');
  const [importFileName, setImportFileName] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupError, setBackupError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  // Change PIN modal
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [oldPinVal, setOldPinVal] = useState('');
  const [newPinVal, setNewPinVal] = useState('');
  const [pinErr, setPinErr] = useState('');

  const [wipeConfirm, setWipeConfirm] = useState(false);
  const [langPickerOpen, setLangPickerOpen] = useState(false);
  const [langSearch, setLangSearch] = useState('');
  const [blockedListOpen, setBlockedListOpen] = useState(false);
  useBackHandler(langPickerOpen, 80, () => setLangPickerOpen(false));
  useBackHandler(blockedListOpen, 80, () => setBlockedListOpen(false));

  // Google Drive encrypted backup state (in-memory token only, explicit confirmations for overwrite/delete)
  const [driveSession, setDriveSession] = useState<{ accessToken: string; email: string | null } | null>(
    () => {
      const s = getDriveSession();
      return s ? { accessToken: s.accessToken, email: s.email } : null;
    }
  );
  const [linkedDeviceEmail, setLinkedDeviceEmail] = useState<string | null>(() =>
    getLinkedDeviceGoogleEmail()
  );
  const [driveBackupMeta, setDriveBackupMeta] = useState<DriveBackupMetadata | null>(null);
  const [driveModal, setDriveModal] = useState<'backup' | 'restore' | 'confirm-overwrite' | 'confirm-delete' | null>(null);
  const [drivePass, setDrivePass] = useState('');
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveError, setDriveError] = useState('');

  // Keep Google Drive auth state + redirect sign-ins + existing backup metadata in sync
  useEffect(() => {
    let active = true;
    const unsub = initDriveAuth(
      (email, token) => {
        if (!active) return;
        setDriveSession({ accessToken: token, email });
        if (email) setLinkedDeviceEmail(email);
        void findDriveBackup(token)
          .then((meta) => {
            if (active) setDriveBackupMeta(meta);
          })
          .catch(() => undefined);
      },
      () => {
        if (!active) return;
        setDriveSession(null);
      }
    );
    return () => {
      active = false;
      unsub();
    };
  }, []);

  // Android back arrow/gesture closes open settings sheets one step at a time
  useBackHandler(Boolean(driveModal) && !driveBusy, 90, () => setDriveModal(null));
  useBackHandler(pinModalOpen, 88, () => setPinModalOpen(false));
  useBackHandler(Boolean(backupSheet) && !backupBusy, 88, () => setBackupSheet(null));
  useBackHandler(seedModalOpen, 88, () => setSeedModalOpen(false));

  const handleConnectGoogleDrive = async (switchAccount = false) => {
    setDriveBusy(true);
    setDriveError('');
    try {
      const session = await signInWithGoogleDrive({ switchAccount });
      setDriveSession({ accessToken: session.accessToken, email: session.email });
      setLinkedDeviceEmail(session.email);
      const existing = await findDriveBackup(session.accessToken);
      setDriveBackupMeta(existing);
      onNotify(`Connected Google Drive${session.email ? ` (${session.email})` : ''}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in canceled.';
      setDriveError(msg);
      onNotify(msg);
    } finally {
      setDriveBusy(false);
    }
  };

  const executeDriveUpload = async () => {
    if (!driveSession) return;
    setDriveBusy(true);
    setDriveError('');
    try {
      const updated = await uploadEncryptedDriveBackup(
        driveSession.accessToken,
        drivePass,
        vaultData,
        driveBackupMeta?.id
      );
      setDriveBackupMeta(updated);
      onMarkBackedUp();
      onUpdateSettings({ lastDriveBackupAt: Date.now() });
      onNotify('Encrypted backup saved privately to Google Drive.');
      setDriveModal(null);
      setDrivePass('');
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Drive upload failed.');
    } finally {
      setDriveBusy(false);
    }
  };

  const handleDriveBackupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setDriveError('');
    if (drivePass.trim().length < 6) {
      setDriveError('Use an encryption password of at least 6 characters.');
      return;
    }
    // Mandatory user confirmation before overwriting an existing Google Drive backup
    if (driveBackupMeta) {
      setDriveModal('confirm-overwrite');
      return;
    }
    await executeDriveUpload();
  };

  const handleDriveRestoreSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!driveSession || !driveBackupMeta) return;
    setDriveError('');
    if (!drivePass.trim()) {
      setDriveError('Enter your backup password.');
      return;
    }
    setDriveBusy(true);
    try {
      const { vaultData: restored } = await downloadAndDecryptDriveBackup(
        driveSession.accessToken,
        driveBackupMeta.id,
        drivePass
      );
      await onRestoreBackupData(restored);
      onNotify('Restored from Google Drive backup.');
      setDriveModal(null);
      setDrivePass('');
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Incorrect backup password.');
    } finally {
      setDriveBusy(false);
    }
  };

  const handleConfirmDeleteDriveBackup = async () => {
    if (!driveSession || !driveBackupMeta) return;
    setDriveBusy(true);
    try {
      await deleteDriveBackup(driveSession.accessToken, driveBackupMeta.id);
      setDriveBackupMeta(null);
      setDriveModal(null);
      onNotify('Google Drive backup deleted.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete Drive backup.');
    } finally {
      setDriveBusy(false);
    }
  };

  const refreshDeviceReadouts = async () => {
    const [caps, est] = await Promise.all([
      getDeviceSecurityCapabilities(),
      getDeviceStorageEstimate(),
    ]);
    setDeviceSecurityCaps(caps);
    setStorageInfo(est);

    const nativePermsJson = getShushAndroidBridge()?.getPermissionStates?.();
    if (nativePermsJson) {
      try {
        const parsed = JSON.parse(nativePermsJson) as { camera?: string; microphone?: string };
        setPermStatus({
          camera: parsed.camera || 'On demand',
          microphone: parsed.microphone || 'On demand',
        });
        return;
      } catch {
        // Fall through to web permissions API
      }
    }

    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      const checkPerm = async (name: string) => {
        try {
          const res = await navigator.permissions.query({ name: name as PermissionName });
          return res.state === 'granted'
            ? 'Ready'
            : res.state === 'denied'
              ? 'Blocked'
              : 'On demand';
        } catch {
          return 'On demand';
        }
      };
      const [cam, mic] = await Promise.all([checkPerm('camera'), checkPerm('microphone')]);
      setPermStatus({ camera: cam, microphone: mic });
    }
  };

  useEffect(() => {
    void refreshDeviceReadouts();
    const onPermsUpdated = () => void refreshDeviceReadouts();
    const onFocus = () => void refreshDeviceReadouts();
    window.addEventListener('shush:permissions-updated', onPermsUpdated);
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('shush:permissions-updated', onPermsUpdated);
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  const handleAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const avatarDataUrl = await createAvatarDataUrl(file);
      await onUpdateProfile({ avatarDataUrl });
    } catch {
      onNotify('Could not update photo.');
    }
    e.target.value = '';
  };

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = nameDraft.trim();
    if (trimmed.length < 2) {
      onNotify('Enter at least 2 characters.');
      return;
    }
    setEditingName(false);
    await onUpdateProfile({ displayName: trimmed });
  };

  const handleSelectBiometricPref = async (pref: BiometricPreference) => {
    if (enrollingBiometric) return;
    if (pref === 'pin-only') {
      clearDeviceBiometricKey();
      onUpdateSettings({
        biometricPreference: 'pin-only',
        fingerprintEnabled: false,
        webAuthnCredentialId: undefined,
      });
      await refreshDeviceReadouts();
      onNotify('Using 6-digit PIN only.');
      return;
    }

    if (!currentPin) {
      onNotify('Unlock with your 6-digit PIN once to link device security.');
      return;
    }

    setEnrollingBiometric(true);
    try {
      const res = await enrollNativeOrPlatformBiometric({
        userLabel: identity.displayName,
        secretToSeal: currentPin,
        preferredType: pref,
      });
      await refreshDeviceReadouts();

      if (!res.ok || !res.credentialId) {
        onNotify(res.error || 'Biometric verification was canceled.');
        return;
      }

      onUpdateSettings({
        biometricPreference: pref,
        fingerprintEnabled: true,
        webAuthnCredentialId: res.credentialId,
      });
      const label =
        pref === 'face'
          ? 'Face Unlock verified & linked to device security.'
          : pref === 'fingerprint'
            ? 'Fingerprint verified & linked to Android Keystore.'
            : 'Device biometrics verified & enabled.';
      onNotify(label);
    } finally {
      setEnrollingBiometric(false);
    }
  };

  const handleClearMediaCache = async () => {
    await clearAllLocalMedia();
    const est = await getDeviceStorageEstimate();
    setStorageInfo(est);
    onNotify('Cached media cleared. Your chats stay intact.');
  };

  const handleVerifySeedPin = (e: React.FormEvent) => {
    e.preventDefault();
    if (seedPinInput === currentPin) {
      setSeedUnlocked(true);
      setSeedPinError('');
      onMarkBackedUp();
    } else {
      setSeedPinError(
        settings.lockMode === 'passphrase' ? 'Incorrect passphrase.' : 'Incorrect PIN.'
      );
    }
  };

  const handleExportVault = async (e: React.FormEvent) => {
    e.preventDefault();
    setBackupError('');
    if (backupPass.trim().length < 6) {
      setBackupError('Use a password of at least 6 characters.');
      return;
    }
    setBackupBusy(true);
    try {
      const { fileName, content } = await exportEncryptedBackupBundle(backupPass, vaultData);
      const blob = new Blob([content], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);
      onMarkBackedUp();
      onNotify('Backup file downloaded.');
      setBackupSheet(null);
      setBackupPass('');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleImportVault = async (e: React.FormEvent) => {
    e.preventDefault();
    setBackupError('');
    if (!importFileText) {
      setBackupError('Choose a backup file first.');
      return;
    }
    setBackupBusy(true);
    try {
      const { vaultData: restored } = await importEncryptedBackupBundle(backupPass, importFileText);
      await onRestoreBackupData(restored);
      onNotify('Backup restored.');
      setBackupSheet(null);
      setBackupPass('');
      setImportFileText('');
      setImportFileName('');
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : 'Could not open backup.');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleChangePinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinErr('');
    if (oldPinVal !== currentPin) {
      setPinErr(`Current ${settings.lockMode === 'passphrase' ? 'passphrase' : 'PIN'} is incorrect.`);
      return;
    }
    if ((settings.lockMode || 'pin') === 'pin' && !/^\d{6}$/.test(newPinVal)) {
      setPinErr('PIN must be 6 digits.');
      return;
    }
    if ((settings.lockMode || 'pin') === 'passphrase' && newPinVal.trim().length < 6) {
      setPinErr('Passphrase must be at least 6 characters.');
      return;
    }
    await onChangePin(newPinVal.trim(), settings.lockMode || 'pin');
    setPinModalOpen(false);
    setOldPinVal('');
    setNewPinVal('');
  };

  useBackHandler(Boolean(lockSetupOpen), 85, () => setLockSetupOpen(null));
  useBackHandler(decoyModalOpen, 85, () => setDecoyModalOpen(false));
  useBackHandler(activeCategory !== null, 60, () => setActiveCategory(null));

  const qSearch = settingsSearch.trim().toLowerCase();
  const showCategory = (cat: Exclude<SettingsCategory, null>, ...keywords: string[]) => {
    if (qSearch) {
      return keywords.some((k) => k.toLowerCase().includes(qSearch));
    }
    return activeCategory === cat;
  };

  const categoryTitles: Record<Exclude<SettingsCategory, null>, string> = {
    appearance: 'Appearance & Language',
    security: 'App Lock & Security',
    privacy: 'Privacy & Activity',
    notifications: 'Notifications & Sounds',
    media: 'Battery, Data & Media',
    backup: 'Backup & Recovery',
    device: 'Device, Storage & Reset',
  };

  const starredTotal = useMemo(() => {
    let count = 0;
    for (const list of Object.values(vaultData.messages || {})) {
      for (const m of list || []) {
        if (m.starred) count += 1;
      }
    }
    return count;
  }, [vaultData.messages]);

  const activeThemeObj = useMemo(
    () => SHUSH_THEMES.find((t) => t.id === settings.theme) || SHUSH_THEMES[0],
    [settings.theme]
  );

  const networkTotalBytes =
    (vaultData.dataUsage?.messagesBytes || 0) +
    (vaultData.dataUsage?.mediaBytes || 0) +
    (vaultData.dataUsage?.p2pBytes || 0) +
    (vaultData.dataUsage?.callsBytes || 0);

  const anySearchSectionMatches =
    !qSearch ||
    showCategory('appearance', 'appearance', 'theme', 'dark', 'light', 'amoled', 'icon', 'disguise', 'language', 'translate') ||
    showCategory('notifications', 'notification', 'quiet', 'dnd', 'sound', 'tone', 'ringtone', 'privacy', 'mute') ||
    showCategory('privacy', 'privacy', 'active', 'last seen', 'read', 'typing', 'moment', 'disappearing', 'timer', 'request', 'approval', 'memories', 'blocked') ||
    showCategory('security', 'lock', 'pin', 'passphrase', 'security', 'biometric', 'fingerprint', 'face', 'decoy', 'duress', 'wipe', 'screenshot', 'recents', 'blur') ||
    showCategory('media', 'battery', 'bandwidth', 'data', 'media', 'download', 'wifi', 'mobile', 'cellular', 'hd', 'haptic', 'ping', 'call') ||
    showCategory('device', 'device', 'storage', 'cache', 'network', 'usage', 'permission', 'camera', 'microphone', 'cleanup', 'reset', 'wipe', 'delete') ||
    showCategory('backup', 'backup', 'recovery', 'words', 'seed', 'google', 'drive', 'cloud', 'export', 'import', 'restore', 'schedule', 'auto');

  const leaveDelayOptions: { label: string; value: LeaveLockDelay }[] = [
    { label: 'Now', value: 0 },
    { label: '30s', value: 30 },
    { label: '1m', value: 60 },
    { label: '5m', value: 300 },
  ];

  const downloadPrefOptions: { label: string; value: MediaDownloadPreference }[] = [
    { label: 'Always ask', value: 'ask' },
    { label: 'In Shush', value: 'app-only' },
    { label: 'Save to phone', value: 'device' },
  ];

  const autoSaverOptions: { label: string; value: AutoSaverMode }[] = [
    { label: 'Auto', value: 'auto' },
    { label: 'On', value: 'on' },
    { label: 'Off', value: 'off' },
  ];

  const biometricOptions: { label: string; value: BiometricPreference }[] = [
    { label: 'Auto', value: 'auto' },
    { label: 'Fingerprint', value: 'fingerprint' },
    { label: 'Face ID', value: 'face' },
    { label: 'PIN only', value: 'pin-only' },
  ];

  const toneOptions: { label: string; value: NotificationToneId }[] = [
    { label: 'Chime', value: 'chime' },
    { label: 'Pulse', value: 'pulse' },
    { label: 'Bamboo', value: 'bamboo' },
    { label: 'Bell', value: 'bell' },
    { label: 'Silent', value: 'silent' },
  ];

  const privacyNotifOptions: { label: string; value: NotificationPrivacyMode }[] = [
    { label: 'Name & Text', value: 'full' },
    { label: 'Name Only', value: 'name-only' },
    { label: 'Hidden', value: 'hidden' },
  ];

  const defaultTimerOptions: { label: string; value: DisappearingTimerSec }[] = [
    { label: 'Off', value: 0 },
    { label: '5m', value: 300 },
    { label: '1h', value: 3600 },
    { label: '24h', value: 86400 },
    { label: '7d', value: 604800 },
  ];

  const disguiseOptions: { id: AppIconDisguiseId; label: string; badge: string }[] = [
    { id: 'shush', label: 'Shush', badge: 'Default' },
    { id: 'calculator', label: 'Calculator', badge: 'Stealth' },
    { id: 'notes', label: 'Notes', badge: 'Stealth' },
    { id: 'minimal', label: 'Minimal', badge: 'Mono' },
  ];

  const statusEmojiChoices = ['', '✨', '🎧', '💻', '🌙', '☕', '✈️', '🔕', '🎯'];

  const renderToggle = (checked: boolean, onToggle: () => void, label: string) => (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      onClick={onToggle}
      className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 ${
        checked ? 'shush-brand-gradient' : 'bg-[var(--shush-border)]'
      }`}
    >
      <div
        className={`w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
          checked ? 'translate-x-5' : 'translate-x-0'
        }`}
      />
    </button>
  );

  return (
    <div className="flex flex-col h-full relative bg-[var(--shush-bg)] text-[var(--shush-fg)]">
      <header className="shrink-0 min-h-[56px] px-4 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-2.5 flex items-center justify-between gap-2 bg-[var(--shush-bg)]/95 backdrop-blur-md border-b border-[var(--shush-border)] sticky top-0 z-20">
        {activeCategory && !qSearch ? (
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={() => {
                hapticTick(6);
                setActiveCategory(null);
              }}
              aria-label="Back to Settings"
              className="w-11 h-11 -ml-2 rounded-full flex items-center justify-center active:scale-95 transition-transform shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <h1 className="font-display text-lg font-bold tracking-tight truncate">
              {categoryTitles[activeCategory]}
            </h1>
          </div>
        ) : (
          <h1 className="font-display text-xl font-bold tracking-tight">Settings</h1>
        )}

        {!activeCategory && (
          settings.appLockEnabled ? (
            <button
              type="button"
              onClick={onLockNow}
              className="h-10 px-3.5 rounded-xl bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] text-xs font-semibold inline-flex items-center gap-1.5 active:scale-95 transition-transform shrink-0"
            >
              <ShushLockIcon className="w-3.5 h-3.5" />
              Lock
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setLockSetupMode('pin');
                setLockSecret1('');
                setLockSecret2('');
                setLockSetupErr('');
                setLockSetupOpen('enable');
              }}
              className="h-10 px-3.5 rounded-xl bg-[var(--shush-surface)] border border-[var(--shush-border)] text-xs font-semibold text-[var(--shush-accent)] inline-flex items-center gap-1.5 active:scale-95 transition-transform shrink-0"
            >
              <ShushLockIcon className="w-3.5 h-3.5" />
              Set Up Lock
            </button>
          )
        )}
      </header>

      <div className="flex-1 overflow-y-auto no-scrollbar px-4 py-3 pb-24 space-y-4">
        {/* Settings Search Bar (shown on Hub or while actively searching) */}
        {(!activeCategory || qSearch) && (
          <div className="relative">
            <Search className="w-4 h-4 text-[var(--shush-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={settingsSearch}
              onChange={(e) => setSettingsSearch(e.target.value)}
              placeholder="Search settings (lock, decoy, quiet hours, backup…)"
              className="w-full h-11 pl-10 pr-10 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] text-sm focus:outline-none focus:border-[var(--shush-accent)]"
            />
            {settingsSearch && (
              <button
                type="button"
                onClick={() => setSettingsSearch('')}
                aria-label="Clear search"
                className="absolute right-1 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center text-[var(--shush-muted)]"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        )}

        {!activeCategory && !qSearch && !identity.hasBackedUp && (
          <div className="p-3.5 rounded-2xl bg-amber-500/12 border border-amber-500/30 flex items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div className="text-xs">
                <div className="font-semibold text-amber-400">Save a recovery copy</div>
                <div className="text-[var(--shush-muted)]">
                  Keep your 12 recovery words somewhere safe.
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setSeedUnlocked(false);
                setSeedPinInput('');
                setSeedPinError('');
                setSeedModalOpen(true);
              }}
              className="h-9 px-3.5 rounded-xl bg-amber-400 text-[#120C04] text-xs font-semibold shrink-0"
            >
              View
            </button>
          </div>
        )}

        {/* Profile Card (Shown on Main Settings Hub) */}
        {!activeCategory && !qSearch && (
        <section className="rounded-3xl bg-[var(--shush-surface)] border border-[var(--shush-border)] p-4">
          <input
            ref={avatarInputRef}
            type="file"
            accept="image/*"
            onChange={handleAvatarChange}
            className="hidden"
          />

          <div className="flex items-center gap-3.5 mb-4">
            <button
              type="button"
              onClick={() => avatarInputRef.current?.click()}
              className="relative w-16 h-16 rounded-full bg-[var(--shush-accent-soft)] border border-[var(--shush-accent)]/40 text-[var(--shush-accent)] font-display font-bold text-lg flex items-center justify-center overflow-hidden shrink-0 active:scale-95 transition-transform"
              aria-label="Change profile photo"
            >
              {identity.avatarDataUrl ? (
                <img
                  src={identity.avatarDataUrl}
                  alt={identity.displayName}
                  className="w-full h-full object-cover"
                />
              ) : (
                <span>{identity.displayName.slice(0, 2).toUpperCase()}</span>
              )}
              <span className="absolute bottom-0 inset-x-0 bg-black/55 py-0.5 flex items-center justify-center">
                <Camera className="w-3 h-3 text-white" />
              </span>
            </button>

            <div className="min-w-0 flex-1">
              {editingName ? (
                <form onSubmit={handleSaveName} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    autoFocus
                    className="flex-1 min-w-0 h-9 px-2.5 rounded-lg bg-[var(--shush-bg)] border border-[var(--shush-accent)] text-sm focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="h-9 px-3 rounded-lg shush-brand-gradient text-[var(--shush-accent-fg)] text-xs font-semibold shrink-0"
                  >
                    Save
                  </button>
                </form>
              ) : (
                <div className="flex items-center gap-2">
                  <span className="font-display font-bold text-base truncate">
                    {identity.displayName}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setNameDraft(identity.displayName);
                      setEditingName(true);
                    }}
                    aria-label="Edit name"
                    className="w-7 h-7 rounded-full flex items-center justify-center text-[var(--shush-muted)] hover:text-[var(--shush-accent)]"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              <div className="font-mono text-xs text-[var(--shush-accent)] truncate mt-0.5">
                {identity.handle}
              </div>
              <div className="text-[11px] text-[var(--shush-muted)] mt-0.5">
                Updates automatically for all your contacts
              </div>
            </div>
          </div>

          {/* Rich About / Bio & Emoji Status */}
          <div className="mb-3.5 p-3 rounded-2xl bg-[var(--shush-bg)] border border-[var(--shush-border)]">
            {editingBio ? (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await onUpdateProfile({
                    bio: bioDraft.trim(),
                    statusEmoji: statusEmojiDraft,
                  });
                  setEditingBio(false);
                }}
                className="space-y-2.5"
              >
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                  {statusEmojiChoices.map((em) => (
                    <button
                      key={em || 'none'}
                      type="button"
                      onClick={() => setStatusEmojiDraft(em)}
                      className={`h-8 min-w-[32px] px-2 rounded-lg text-sm flex items-center justify-center ${
                        statusEmojiDraft === em
                          ? 'bg-[var(--shush-accent)] text-[var(--shush-accent-fg)]'
                          : 'bg-[var(--shush-surface)]'
                      }`}
                    >
                      {em || 'None'}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={bioDraft}
                    onChange={(e) => setBioDraft(e.target.value)}
                    maxLength={80}
                    placeholder="Add a short About / status line…"
                    className="flex-1 h-9 px-3 rounded-lg bg-[var(--shush-surface)] border border-[var(--shush-border)] text-xs focus:outline-none focus:border-[var(--shush-accent)]"
                  />
                  <button
                    type="submit"
                    className="h-9 px-3 rounded-lg shush-brand-gradient text-[var(--shush-accent-fg)] text-xs font-semibold shrink-0"
                  >
                    Save
                  </button>
                </div>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setBioDraft(identity.bio || '');
                  setStatusEmojiDraft(identity.statusEmoji || '');
                  setEditingBio(true);
                }}
                className="w-full flex items-center justify-between gap-2 text-left"
              >
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-[var(--shush-muted)]">About &amp; Status</div>
                  <div className="text-xs text-[var(--shush-fg)] truncate mt-0.5">
                    {identity.statusEmoji ? `${identity.statusEmoji} ` : ''}
                    {identity.bio || 'Tap to add an About line or emoji status'}
                  </div>
                </div>
                <Pencil className="w-3.5 h-3.5 text-[var(--shush-muted)] shrink-0" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onSecureCopy(identity.handle, 'Your invite')}
              className="h-10 rounded-xl bg-[var(--shush-elevated)] text-xs font-semibold inline-flex items-center justify-center gap-1.5"
            >
              <Copy className="w-3.5 h-3.5 text-[var(--shush-accent)]" />
              Copy Invite
            </button>
            <button
              type="button"
              onClick={() => onShareInvite(identity.handle, identity.displayName)}
              className="h-10 rounded-xl bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] text-xs font-semibold inline-flex items-center justify-center gap-1.5"
            >
              <ShushShareIcon className="w-3.5 h-3.5" />
              Share Invite
            </button>
          </div>
        </section>
        )}

        {/* Native WhatsApp/Signal-Style Drill-Down Settings Hub */}
        {!activeCategory && !qSearch && (
          <>
            <section className="rounded-3xl bg-[var(--shush-surface)] border border-[var(--shush-border)] overflow-hidden divide-y divide-[var(--shush-border)]">
              <button
                type="button"
                onClick={() => {
                  hapticTick(8);
                  onOpenStarredHub();
                }}
                className="w-full px-4 py-3.5 flex items-center gap-3.5 text-left active:bg-[var(--shush-elevated)]/60 transition-colors"
              >
                <div className="w-10 h-10 rounded-2xl bg-amber-500/15 text-amber-400 flex items-center justify-center shrink-0">
                  <Star className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold">Starred Messages</div>
                  <div className="text-xs text-[var(--shush-muted)] tabular-nums">
                    {starredTotal === 0
                      ? 'No starred messages yet'
                      : `${starredTotal} saved message${starredTotal === 1 ? '' : 's'}`}
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[var(--shush-muted)] shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => {
                  hapticTick(8);
                  onOpenStorageManager();
                }}
                className="w-full px-4 py-3.5 flex items-center gap-3.5 text-left active:bg-[var(--shush-elevated)]/60 transition-colors"
              >
                <div className="w-10 h-10 rounded-2xl bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] flex items-center justify-center shrink-0">
                  <HardDrive className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold">Storage &amp; Network Data</div>
                  <div className="text-xs text-[var(--shush-muted)] tabular-nums truncate">
                    {storageInfo ? formatStorageBytes(storageInfo.usageBytes) : 'Measuring…'}
                    {networkTotalBytes > 0 ? ` · ${formatStorageBytes(networkTotalBytes)} transferred` : ' · per-chat cleanup'}
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[var(--shush-muted)] shrink-0" />
              </button>
            </section>

            <section className="rounded-3xl bg-[var(--shush-surface)] border border-[var(--shush-border)] overflow-hidden divide-y divide-[var(--shush-border)]">
              {(
                [
                  {
                    id: 'security' as const,
                    title: 'App Lock & Security',
                    subtitle: settings.appLockEnabled
                      ? `${settings.lockMode === 'passphrase' ? 'Passphrase' : '6-digit PIN'}${
                          settings.fingerprintEnabled ? ' + Biometrics' : ''
                        }${settings.hasDecoyPin ? ' · Decoy active' : ''}`
                      : 'Lock screen off · Tap to configure',
                    icon: <ShushLockIcon className="w-5 h-5 text-[var(--shush-accent)]" />,
                    tint: 'bg-[var(--shush-accent-soft)]',
                  },
                  {
                    id: 'privacy' as const,
                    title: 'Privacy & Activity',
                    subtitle: `${settings.readReceipts ? 'Read receipts on' : 'Read receipts off'}${
                      (vaultData.blockedContacts || []).length > 0
                        ? ` · ${(vaultData.blockedContacts || []).length} blocked`
                        : ''
                    }`,
                    icon: <Eye className="w-5 h-5 text-emerald-400" />,
                    tint: 'bg-emerald-500/12',
                  },
                  {
                    id: 'notifications' as const,
                    title: 'Notifications & Sounds',
                    subtitle: settings.quietHours?.enabled
                      ? `Quiet hours ${String(settings.quietHours.startHour).padStart(2, '0')}:00–${String(settings.quietHours.endHour).padStart(2, '0')}:00`
                      : `Lock screen: ${
                          settings.notificationPrivacy === 'hidden'
                            ? 'Hidden'
                            : settings.notificationPrivacy === 'name-only'
                              ? 'Name only'
                              : 'Full preview'
                        }`,
                    icon: <Bell className="w-5 h-5 text-sky-400" />,
                    tint: 'bg-sky-500/12',
                  },
                  {
                    id: 'appearance' as const,
                    title: 'Appearance & Language',
                    subtitle: `${activeThemeObj.name}${
                      settings.appIconDisguise && settings.appIconDisguise !== 'shush'
                        ? ` · ${settings.appIconDisguise} disguise`
                        : ''
                    }`,
                    icon: <ShushPaletteIcon className="w-5 h-5 text-violet-400" />,
                    tint: 'bg-violet-500/12',
                  },
                  {
                    id: 'media' as const,
                    title: 'Battery, Data & Media',
                    subtitle:
                      powerNet.batteryLevel !== null
                        ? `Battery ${powerNet.batteryLevel}%${
                            powerNet.networkEffectiveType
                              ? ` · ${powerNet.networkEffectiveType.toUpperCase()}`
                              : ''
                          }`
                        : 'Auto-download rules & call data saver',
                    icon: <ShushBatteryLeafIcon className="w-5 h-5 text-teal-400" />,
                    tint: 'bg-teal-500/12',
                  },
                  {
                    id: 'backup' as const,
                    title: 'Backup & Recovery',
                    subtitle: driveSession
                      ? `Google Drive · ${driveSession.email || 'Connected'}`
                      : identity.hasBackedUp
                        ? 'Recovery words saved'
                        : 'Action needed · save 12 recovery words',
                    icon: <Cloud className="w-5 h-5 text-cyan-400" />,
                    tint: 'bg-cyan-500/12',
                  },
                  {
                    id: 'device' as const,
                    title: 'Device Permissions & Reset',
                    subtitle: `Camera ${permStatus.camera} · Mic ${permStatus.microphone}`,
                    icon: <Smartphone className="w-5 h-5 text-[var(--shush-muted)]" />,
                    tint: 'bg-[var(--shush-elevated)]',
                  },
                ]
              ).map((row) => (
                <button
                  key={row.id}
                  type="button"
                  onClick={() => {
                    hapticTick(8);
                    setActiveCategory(row.id);
                  }}
                  className="w-full px-4 py-3.5 flex items-center gap-3.5 text-left active:bg-[var(--shush-elevated)]/60 transition-colors"
                >
                  <div className={`w-10 h-10 rounded-2xl ${row.tint} flex items-center justify-center shrink-0`}>
                    {row.icon}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold truncate">{row.title}</div>
                    <div className="text-xs text-[var(--shush-muted)] truncate mt-0.5 tabular-nums">
                      {row.subtitle}
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[var(--shush-muted)] shrink-0" />
                </button>
              ))}
            </section>
          </>
        )}

        {qSearch && !anySearchSectionMatches && (
          <div className="rounded-3xl bg-[var(--shush-surface)] border border-[var(--shush-border)] p-8 text-center">
            <p className="text-sm font-semibold">No matching settings</p>
            <p className="text-xs text-[var(--shush-muted)] mt-1">
              Try searching for lock, decoy, theme, quiet hours, or backup.
            </p>
          </div>
        )}

        {/* Appearance & Themes (Matched to Shush Icon + Curated Palettes + System Auto + App Disguise) */}
        {showCategory('appearance', 'appearance', 'theme', 'dark', 'light', 'amoled', 'icon', 'disguise', 'language', 'translate') && (
        <section className="rounded-3xl bg-[var(--shush-surface)] border border-[var(--shush-border)] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--shush-muted)]">
              <ShushPaletteIcon className="w-4 h-4 text-[var(--shush-accent)]" />
              <span>Appearance &amp; Themes</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-[var(--shush-muted)]">Auto system</span>
              {renderToggle(
                Boolean(settings.themeFollowSystem),
                () => onUpdateSettings({ themeFollowSystem: !settings.themeFollowSystem }),
                'Follow system dark and light theme'
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {SHUSH_THEMES.map((t) => {
              const selected = settings.theme === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onUpdateSettings({ theme: t.id, themeFollowSystem: false })}
                  className={`p-2.5 rounded-2xl border text-left transition-all active:scale-[0.98] ${
                    selected
                      ? 'border-[var(--shush-accent)] bg-[var(--shush-accent-soft)]'
                      : 'border-[var(--shush-border)] bg-[var(--shush-bg)]/55'
                  }`}
                >
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-1">
                      <span
                        className="w-4 h-4 rounded-full border border-white/15"
                        style={{ backgroundColor: t.swatchBg }}
                      />
                      <span
                        className="w-4 h-4 rounded-full -ml-1.5 border border-white/15"
                        style={{ backgroundColor: t.swatchAccent }}
                      />
                      <span
                        className="w-4 h-4 rounded-full -ml-1.5 border border-white/15"
                        style={{ backgroundColor: t.swatchSecondary }}
                      />
                    </div>
                    {selected && (
                      <span className="w-5 h-5 rounded-full shush-brand-gradient text-[var(--shush-accent-fg)] flex items-center justify-center">
                        <Check className="w-3 h-3" />
                      </span>
                    )}
                  </div>
                  <div className="text-xs font-semibold truncate">{t.name}</div>
                  <div className="text-[10.5px] text-[var(--shush-muted)] truncate">{t.subtitle}</div>
                </button>
              );
            })}
          </div>

          {/* App Icon Disguise */}
          <div className="pt-3 border-t border-[var(--shush-border)] space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold">
              <Smartphone className="w-4 h-4 text-[var(--shush-accent)]" />
              <span>App Icon &amp; Title Disguise</span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {disguiseOptions.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    hapticTick(8);
                    onUpdateSettings({ appIconDisguise: opt.id });
                    getShushAndroidBridge()?.setAppIconDisguise?.(opt.id);
                    onNotify(`App disguise set to ${opt.label}.`);
                  }}
                  className={`py-2 px-1.5 rounded-xl border text-center transition-colors ${
                    (settings.appIconDisguise || 'shush') === opt.id
                      ? 'border-[var(--shush-accent)] bg-[var(--shush-accent-soft)] text-[var(--shush-fg)]'
                      : 'border-[var(--shush-border)] bg-[var(--shush-bg)] text-[var(--shush-muted)]'
                  }`}
                >
                  <div className="text-[11px] font-semibold truncate">{opt.label}</div>
                  <div className="text-[9.5px] opacity-70">{opt.badge}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Preferred Translation Language */}
          {(() => {
            const activeCode = settings.preferredLanguage || getDefaultPreferredLanguage();
            const activeLang =
              SUPPORTED_LANGUAGES.find((l) => l.code === activeCode) || SUPPORTED_LANGUAGES[0];
            return (
              <button
                type="button"
                onClick={() => {
                  hapticTick(8);
                  setLangSearch('');
                  setLangPickerOpen(true);
                }}
                aria-label="Choose preferred translation language"
                className="w-full pt-3 mt-1 border-t border-[var(--shush-border)] flex items-center justify-between gap-3 text-left group active:opacity-80 transition-opacity"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-[var(--shush-accent)]/12 text-[var(--shush-accent)] flex items-center justify-center shrink-0">
                    <Languages className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold">Translation language</div>
                    <div className="text-[11px] text-[var(--shush-muted)] truncate">
                      Hold any message and tap Translate
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[var(--shush-bg)] border border-[var(--shush-border)] group-hover:border-[var(--shush-accent)]/50 transition-colors shrink-0">
                  <span className="text-xs font-semibold text-[var(--shush-fg)]">
                    {activeLang.label}
                  </span>
                  {activeLang.nativeName !== activeLang.label && (
                    <span className="text-[11px] text-[var(--shush-muted)]">
                      · {activeLang.nativeName}
                    </span>
                  )}
                  <ChevronRight className="w-3.5 h-3.5 text-[var(--shush-muted)] ml-0.5" />
                </div>
              </button>
            );
          })()}
        </section>
        )}

        {/* Notifications, Lock-Screen Privacy, Quiet Hours & Tones */}
        {showCategory('notifications', 'notification', 'quiet', 'dnd', 'sound', 'tone', 'ringtone', 'privacy', 'mute') && (
        <section className="rounded-3xl bg-[var(--shush-surface)] border border-[var(--shush-border)] overflow-hidden divide-y divide-[var(--shush-border)]">
          <div className="px-4 py-3 text-xs font-semibold text-[var(--shush-muted)]">
            Notifications &amp; Sounds
          </div>

          <div className="px-4 py-3.5 space-y-2.5">
            <div className="flex items-center gap-3">
              <Bell className="w-5 h-5 text-[var(--shush-accent)] shrink-0" />
              <div>
                <div className="text-sm font-medium">Lock-screen notification privacy</div>
                <div className="text-xs text-[var(--shush-muted)]">
                  Control how much detail appears on your lock screen
                </div>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {privacyNotifOptions.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onUpdateSettings({ notificationPrivacy: opt.value })}
                  className={`h-10 rounded-xl text-xs font-medium transition-colors ${
                    (settings.notificationPrivacy || 'full') === opt.value
                      ? 'shush-brand-gradient text-[var(--shush-accent-fg)] font-semibold'
                      : 'bg-[var(--shush-bg)] text-[var(--shush-muted)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="px-4 py-3.5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <Moon className="w-5 h-5 text-[var(--shush-secondary)] shrink-0" />
                <div>
                  <div className="text-sm font-medium">Quiet hours (Do Not Disturb)</div>
                  <div className="text-xs text-[var(--shush-muted)]">
                    Silence message alerts automatically during sleeping hours
                  </div>
                </div>
              </div>
              {renderToggle(
                Boolean(settings.quietHours?.enabled),
                () =>
                  onUpdateSettings({
                    quietHours: {
                      enabled: !settings.quietHours?.enabled,
                      startHour: settings.quietHours?.startHour ?? 23,
                      endHour: settings.quietHours?.endHour ?? 7,
                    },
                  }),
                'Quiet hours'
              )}
            </div>

            {settings.quietHours?.enabled && (
              <div className="pl-8 grid grid-cols-2 gap-2">
                <label className="text-xs text-[var(--shush-muted)]">
                  From
                  <select
                    value={settings.quietHours.startHour}
                    onChange={(e) =>
                      onUpdateSettings({
                        quietHours: { ...settings.quietHours!, startHour: Number(e.target.value) },
                      })
                    }
                    className="mt-1 w-full h-9 px-2.5 rounded-lg bg-[var(--shush-bg)] border border-[var(--shush-border)] text-xs text-[var(--shush-fg)]"
                  >
                    {Array.from({ length: 24 }, (_, h) => (
                      <option key={h} value={h}>
                        {String(h).padStart(2, '0')}:00
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs text-[var(--shush-muted)]">
                  Until
                  <select
                    value={settings.quietHours.endHour}
                    onChange={(e) =>
                      onUpdateSettings({
                        quietHours: { ...settings.quietHours!, endHour: Number(e.target.value) },
                      })
                    }
                    className="mt-1 w-full h-9 px-2.5 rounded-lg bg-[var(--shush-bg)] border border-[var(--shush-border)] text-xs text-[var(--shush-fg)]"
                  >
                    {Array.from({ length: 24 }, (_, h) => (
                      <option key={h} value={h}>
                        {String(h).padStart(2, '0')}:00
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
          </div>

          <div className="px-4 py-3.5 space-y-2.5">
            <div className="flex items-center gap-3">
              <Volume2 className="w-5 h-5 text-[var(--shush-accent)] shrink-0" />
              <div>
                <div className="text-sm font-medium">Message notification tone</div>
                <div className="text-xs text-[var(--shush-muted)]">Tap any sound to preview</div>
              </div>
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {toneOptions.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    onUpdateSettings({ notificationTone: opt.value });
                    playNotificationTone(opt.value);
                  }}
                  className={`h-10 rounded-xl text-[11px] font-medium transition-colors ${
                    (settings.notificationTone || 'chime') === opt.value
                      ? 'shush-brand-gradient text-[var(--shush-accent-fg)] font-semibold'
                      : 'bg-[var(--shush-bg)] text-[var(--shush-muted)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="px-4 py-3.5 space-y-2.5">
            <div className="flex items-center gap-3">
              <ShushCallsIcon className="w-5 h-5 text-[var(--shush-accent)] shrink-0" />
              <div>
                <div className="text-sm font-medium">Call ringtone</div>
                <div className="text-xs text-[var(--shush-muted)]">Incoming call alert tone</div>
              </div>
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {toneOptions.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    onUpdateSettings({ ringtone: opt.value });
                    playNotificationTone(opt.value);
                  }}
                  className={`h-10 rounded-xl text-[11px] font-medium transition-colors ${
                    (settings.ringtone || 'pulse') === opt.value
                      ? 'shush-brand-gradient text-[var(--shush-accent-fg)] font-semibold'
                      : 'bg-[var(--shush-bg)] text-[var(--shush-muted)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="px-4 py-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <SparklesIcon className="w-5 h-5 text-[var(--shush-accent)] shrink-0" />
              <div>
                <div className="text-sm font-medium">In-app sounds</div>
                <div className="text-xs text-[var(--shush-muted)]">
                  Soft sounds when receiving messages inside Shush
                </div>
              </div>
            </div>
            {renderToggle(
              settings.inAppSoundsEnabled !== false,
              () => onUpdateSettings({ inAppSoundsEnabled: settings.inAppSoundsEnabled === false }),
              'In-app sounds'
            )}
          </div>
        </section>
        )}

        {/* Privacy & Activity Controls */}
        {showCategory('privacy', 'privacy', 'active', 'last seen', 'read', 'typing', 'moment', 'disappearing', 'timer', 'request', 'approval', 'memories', 'blocked') && (
        <section className="rounded-3xl bg-[var(--shush-surface)] border border-[var(--shush-border)] overflow-hidden divide-y divide-[var(--shush-border)]">
          <div className="px-4 py-3 text-xs font-semibold text-[var(--shush-muted)]">
            Privacy & Activity
          </div>

          <div className="px-4 py-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Eye className="w-5 h-5 text-[var(--shush-secondary)] shrink-0" />
              <div>
                <div className="text-sm font-medium">Active status</div>
                <div className="text-xs text-[var(--shush-muted)]">
                  Let contacts see when you&apos;re online
                </div>
              </div>
            </div>
            {renderToggle(
              settings.showActiveStatus,
              () => onUpdateSettings({ showActiveStatus: !settings.showActiveStatus }),
              'Active status'
            )}
          </div>

          <div className="px-4 py-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Clock className="w-5 h-5 text-[var(--shush-secondary)] shrink-0" />
              <div>
                <div className="text-sm font-medium">Last seen</div>
                <div className="text-xs text-[var(--shush-muted)]">
                  Show when contacts were last active
                </div>
              </div>
            </div>
            {renderToggle(
              settings.showLastSeen,
              () => onUpdateSettings({ showLastSeen: !settings.showLastSeen }),
              'Last seen'
            )}
          </div>

          <div className="px-4 py-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <CheckCheck className="w-5 h-5 text-[var(--shush-accent)] shrink-0" />
              <div>
                <div className="text-sm font-medium">Read receipts</div>
                <div className="text-xs text-[var(--shush-muted)]">
                  Show when messages have been read
                </div>
              </div>
            </div>
            {renderToggle(
              settings.readReceipts,
              () => onUpdateSettings({ readReceipts: !settings.readReceipts }),
              'Read receipts'
            )}
          </div>

          <div className="px-4 py-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <MessageSquareMore className="w-5 h-5 text-[var(--shush-accent)] shrink-0" />
              <div>
                <div className="text-sm font-medium">Typing indicators</div>
                <div className="text-xs text-[var(--shush-muted)]">
                  Show when you&apos;re typing a reply
                </div>
              </div>
            </div>
            {renderToggle(
              settings.typingIndicators,
              () => onUpdateSettings({ typingIndicators: !settings.typingIndicators }),
              'Typing indicators'
            )}
          </div>

          <div className="px-4 py-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <EyeOff className="w-5 h-5 text-[var(--shush-accent)] shrink-0" />
              <div>
                <div className="text-sm font-medium">Moment seen receipts</div>
                <div className="text-xs text-[var(--shush-muted)]">
                  Tell friends when you view their Moments
                </div>
              </div>
            </div>
            {renderToggle(
              settings.momentSeenReceipts,
              () => onUpdateSettings({ momentSeenReceipts: !settings.momentSeenReceipts }),
              'Moment seen receipts'
            )}
          </div>

          <div className="px-4 py-3.5 space-y-2.5">
            <div className="flex items-center gap-3">
              <Timer className="w-5 h-5 text-[var(--shush-accent)] shrink-0" />
              <div>
                <div className="text-sm font-medium">Default disappearing timer</div>
                <div className="text-xs text-[var(--shush-muted)]">
                  Applied automatically to every new conversation
                </div>
              </div>
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {defaultTimerOptions.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onUpdateSettings({ defaultDisappearingTimerSec: opt.value })}
                  className={`h-10 rounded-xl text-xs font-medium transition-colors ${
                    (settings.defaultDisappearingTimerSec || 0) === opt.value
                      ? 'shush-brand-gradient text-[var(--shush-accent-fg)] font-semibold'
                      : 'bg-[var(--shush-bg)] text-[var(--shush-muted)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="px-4 py-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <UserCheck className="w-5 h-5 text-[var(--shush-secondary)] shrink-0" />
              <div>
                <div className="text-sm font-medium">Approve new contact requests</div>
                <div className="text-xs text-[var(--shush-muted)]">
                  Review unknown people before sharing read receipts or status
                </div>
              </div>
            </div>
            {renderToggle(
              settings.requireContactApproval !== false,
              () => onUpdateSettings({ requireContactApproval: settings.requireContactApproval === false }),
              'Approve new contact requests'
            )}
          </div>

          <div className="px-4 py-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Eye className="w-5 h-5 text-[var(--shush-accent)] shrink-0" />
              <div>
                <div className="text-sm font-medium">Show Active Now strip</div>
                <div className="text-xs text-[var(--shush-muted)]">
                  Quick horizontal avatar bar at the top of your inbox
                </div>
              </div>
            </div>
            {renderToggle(
              settings.showActiveNowRail !== false,
              () => onUpdateSettings({ showActiveNowRail: settings.showActiveNowRail === false }),
              'Show Active Now strip'
            )}
          </div>

          <div className="px-4 py-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <History className="w-5 h-5 text-[var(--shush-accent)] shrink-0" />
              <div>
                <div className="text-sm font-medium">Save own Moments to Memories</div>
                <div className="text-xs text-[var(--shush-muted)]">
                  Keep a private archive of your expired Moments on this phone
                </div>
              </div>
            </div>
            {renderToggle(
              settings.saveMomentsToMemories !== false,
              () => onUpdateSettings({ saveMomentsToMemories: settings.saveMomentsToMemories === false }),
              'Save Moments to Memories'
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              hapticTick(8);
              setBlockedListOpen(true);
            }}
            className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-white/[0.02] active:opacity-80 transition-all"
          >
            <div className="flex items-center gap-3 min-w-0">
              <Ban className="w-5 h-5 text-rose-400 shrink-0" />
              <div className="min-w-0">
                <div className="text-sm font-medium">Blocked contacts</div>
                <div className="text-xs text-[var(--shush-muted)]">
                  Manage people you&apos;ve blocked
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="px-2 py-0.5 rounded-lg bg-[var(--shush-bg)] border border-[var(--shush-border)] text-[11px] font-mono text-[var(--shush-muted)]">
                {(vaultData.blockedContacts || []).length}
              </span>
              <ChevronRight className="w-4 h-4 text-[var(--shush-muted)]" />
            </div>
          </button>
        </section>
        )}

        {/* Unlock & Security (Optional App Lock + Passphrase + Decoy PIN + Auto-Wipe + FLAG_SECURE) */}
        {showCategory('security', 'lock', 'pin', 'passphrase', 'security', 'biometric', 'fingerprint', 'face', 'decoy', 'duress', 'wipe', 'screenshot', 'recents', 'blur') && (
        <section className="rounded-3xl bg-[var(--shush-surface)] border border-[var(--shush-border)] overflow-hidden divide-y divide-[var(--shush-border)]">
          <div className="px-4 py-3 text-xs font-semibold text-[var(--shush-muted)]">
            App Lock &amp; Security
          </div>

          {/* Master Optional App Lock Toggle */}
          <div className="px-4 py-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <ShushLockIcon className="w-5 h-5 text-[var(--shush-accent)] shrink-0" />
              <div>
                <div className="text-sm font-medium">Require App Lock</div>
                <div className="text-xs text-[var(--shush-muted)]">
                  {settings.appLockEnabled
                    ? `Protected with ${settings.lockMode === 'passphrase' ? 'Passphrase' : '6-digit PIN'}${
                        settings.fingerprintEnabled ? ' + Biometrics' : ''
                      }`
                    : 'Off — Shush opens immediately without a lock screen'}
                </div>
              </div>
            </div>
            {renderToggle(
              Boolean(settings.appLockEnabled),
              () => {
                setLockSetupMode(settings.lockMode || 'pin');
                setLockSecret1('');
                setLockSecret2('');
                setLockSetupErr('');
                setLockSetupOpen(settings.appLockEnabled ? 'disable' : 'enable');
              },
              'Require App Lock'
            )}
          </div>

          {settings.appLockEnabled && (
            <>
              <div className="px-4 py-3.5 space-y-2.5">
                <div className="flex items-center gap-3">
                  {settings.biometricPreference === 'face' ? (
                    <ShushFaceIdIcon className="w-5 h-5 text-[var(--shush-accent)] shrink-0" />
                  ) : (
                    <ShushFingerprintIcon className="w-5 h-5 text-[var(--shush-accent)] shrink-0" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium">Quick unlock method</div>
                    <div className="text-xs text-[var(--shush-muted)]">
                      {enrollingBiometric
                        ? 'Waiting for phone security verification…'
                        : deviceSecurityCaps?.nativeAndroid
                          ? deviceSecurityCaps.biometricEnrolled
                            ? deviceSecurityCaps.hasSealedKey
                              ? 'Linked with Android BiometricPrompt & Keystore'
                              : 'Tap Auto, Fingerprint, or Face ID to verify & link'
                            : deviceSecurityCaps.deviceSecure
                              ? 'Phone screen lock detected · enroll Fingerprint or Face in Android Settings'
                              : 'No phone screen lock or biometrics set up yet'
                          : 'Supports Fingerprint, Face Unlock, or PIN'}
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {biometricOptions.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={enrollingBiometric}
                      onClick={() => void handleSelectBiometricPref(opt.value)}
                      className={`h-10 rounded-xl text-[11px] font-medium transition-colors disabled:opacity-60 ${
                        settings.biometricPreference === opt.value
                          ? 'shush-brand-gradient text-[var(--shush-accent-fg)] font-semibold'
                          : 'bg-[var(--shush-bg)] text-[var(--shush-muted)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                {deviceSecurityCaps?.nativeAndroid && !deviceSecurityCaps.biometricEnrolled && (
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => openNativeSecuritySettings()}
                      className="h-10 px-3.5 rounded-xl bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] text-xs font-semibold active:scale-95 transition-transform"
                    >
                      Open Phone Security Settings
                    </button>
                  </div>
                )}
              </div>

              <div className="px-4 py-3.5 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <LogOut className="w-5 h-5 text-[var(--shush-accent)] shrink-0" />
                    <div>
                      <div className="text-sm font-medium">Lock when leaving app</div>
                      <div className="text-xs text-[var(--shush-muted)]">
                        Never locks while you&apos;re actively inside Shush
                      </div>
                    </div>
                  </div>
                  {renderToggle(
                    settings.lockOnLeave,
                    () => onUpdateSettings({ lockOnLeave: !settings.lockOnLeave }),
                    'Lock when leaving app'
                  )}
                </div>

                {settings.lockOnLeave && (
                  <div>
                    <div className="text-[11px] text-[var(--shush-muted)] mb-2">
                      Lock delay after leaving
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {leaveDelayOptions.map((opt) => (
                        <button
                          key={opt.label}
                          type="button"
                          onClick={() => onUpdateSettings({ leaveLockDelaySeconds: opt.value })}
                          className={`h-10 rounded-xl text-xs font-mono font-medium transition-colors ${
                            settings.leaveLockDelaySeconds === opt.value
                              ? 'shush-brand-gradient text-[var(--shush-accent-fg)] font-semibold'
                              : 'bg-[var(--shush-bg)] text-[var(--shush-muted)]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  setPinErr('');
                  setPinModalOpen(true);
                }}
                className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left"
              >
                <div className="flex items-center gap-3">
                  <KeyRound className="w-5 h-5 text-[var(--shush-accent)] shrink-0" />
                  <div>
                    <div className="text-sm font-medium">
                      Change {settings.lockMode === 'passphrase' ? 'Passphrase' : 'PIN'}
                    </div>
                    <div className="text-xs text-[var(--shush-muted)]">
                      Update your {settings.lockMode === 'passphrase' ? 'vault passphrase' : '6-digit PIN'}
                    </div>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[var(--shush-muted)]" />
              </button>

              {/* Decoy / Duress PIN */}
              <button
                type="button"
                onClick={() => {
                  setDecoyInput('');
                  setDecoyErr('');
                  setDecoyModalOpen(true);
                }}
                className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left"
              >
                <div className="flex items-center gap-3">
                  <ShieldAlert className="w-5 h-5 text-amber-400 shrink-0" />
                  <div>
                    <div className="text-sm font-medium">Decoy / Duress PIN</div>
                    <div className="text-xs text-[var(--shush-muted)]">
                      {settings.hasDecoyPin
                        ? 'Active — opens a clean empty vault without erasing your real chats'
                        : 'Set an alternate PIN that opens an empty decoy workspace'}
                    </div>
                  </div>
                </div>
                <span className="text-xs font-semibold text-[var(--shush-accent)] shrink-0">
                  {settings.hasDecoyPin ? 'Manage' : 'Set'}
                </span>
              </button>

              {/* Auto-Wipe after failed attempts */}
              <div className="px-4 py-3.5 space-y-2.5">
                <div className="flex items-center gap-3">
                  <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0" />
                  <div>
                    <div className="text-sm font-medium">Auto-wipe on failed unlocks</div>
                    <div className="text-xs text-[var(--shush-muted)]">
                      Progressive lockout always applies; optionally erase vault after repeated failures
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {([0, 5, 10, 15] as const).map((cnt) => (
                    <button
                      key={cnt}
                      type="button"
                      onClick={() => onUpdateSettings({ maxFailedUnlockAttempts: cnt })}
                      className={`h-10 rounded-xl text-xs font-medium transition-colors ${
                        (settings.maxFailedUnlockAttempts || 0) === cnt
                          ? 'shush-brand-gradient text-[var(--shush-accent-fg)] font-semibold'
                          : 'bg-[var(--shush-bg)] text-[var(--shush-muted)]'
                      }`}
                    >
                      {cnt === 0 ? 'Off' : `${cnt} fails`}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          <div className="px-4 py-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <ShieldCheck className="w-5 h-5 text-[var(--shush-secondary)] shrink-0" />
              <div>
                <div className="text-sm font-medium">Block screenshots &amp; recents blur</div>
                <div className="text-xs text-[var(--shush-muted)]">
                  Enables Android FLAG_SECURE &amp; blurs chats when switching apps
                </div>
              </div>
            </div>
            {renderToggle(
              settings.privacyScreenOnSwitch,
              () => onUpdateSettings({ privacyScreenOnSwitch: !settings.privacyScreenOnSwitch }),
              'Privacy screen'
            )}
          </div>
        </section>
        )}

        {/* Battery, Bandwidth & Media */}
        {showCategory('media', 'battery', 'bandwidth', 'data', 'media', 'download', 'wifi', 'mobile', 'cellular', 'hd', 'haptic', 'ping', 'call') && (
        <section className="rounded-3xl bg-[var(--shush-surface)] border border-[var(--shush-border)] overflow-hidden divide-y divide-[var(--shush-border)]">
          <div className="px-4 py-3 text-xs font-semibold text-[var(--shush-muted)]">
            Battery, Data & Media
          </div>

          <div className="px-4 py-3.5 space-y-2.5">
            <div className="flex items-center gap-3">
              <ShushBatteryLeafIcon className="w-5 h-5 text-[var(--shush-secondary)] shrink-0" />
              <div>
                <div className="text-sm font-medium">Battery saver</div>
                <div className="text-xs text-[var(--shush-muted)] tabular-nums">
                  {powerNet.batteryLevel !== null
                    ? `Battery ${powerNet.batteryLevel}%${powerNet.batteryCharging ? ' (charging)' : ''} · ${
                        powerNet.effectiveBatterySaver ? 'Saving power now' : 'Auto-adapts when low'
                      }`
                    : 'Auto-pauses idle cameras & slows background activity'}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {autoSaverOptions.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onUpdateSettings({ batterySaverMode: opt.value })}
                  className={`h-10 rounded-xl text-xs font-medium transition-colors ${
                    settings.batterySaverMode === opt.value
                      ? 'shush-brand-gradient text-[var(--shush-accent-fg)] font-semibold'
                      : 'bg-[var(--shush-bg)] text-[var(--shush-muted)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="px-4 py-3.5 space-y-2.5">
            <div className="flex items-center gap-3">
              <Wifi className="w-5 h-5 text-[var(--shush-secondary)] shrink-0" />
              <div>
                <div className="text-sm font-medium">Bandwidth saver</div>
                <div className="text-xs text-[var(--shush-muted)]">
                  {powerNet.networkEffectiveType
                    ? `Network: ${powerNet.networkEffectiveType.toUpperCase()} · ${
                        powerNet.effectiveBandwidthSaver ? 'Light media active' : 'Adaptive quality'
                      }`
                    : 'Uses lighter photo previews & protects voice on weak signals'}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {autoSaverOptions.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onUpdateSettings({ bandwidthSaverMode: opt.value })}
                  className={`h-10 rounded-xl text-xs font-medium transition-colors ${
                    settings.bandwidthSaverMode === opt.value
                      ? 'shush-brand-gradient text-[var(--shush-accent-fg)] font-semibold'
                      : 'bg-[var(--shush-bg)] text-[var(--shush-muted)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="px-4 py-3.5 space-y-2.5">
            <div className="flex items-center gap-3">
              <HardDrive className="w-5 h-5 text-[var(--shush-accent)] shrink-0" />
              <div>
                <div className="text-sm font-medium">When downloading media</div>
                <div className="text-xs text-[var(--shush-muted)]">
                  Keep privately inside Shush or save to your phone
                </div>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {downloadPrefOptions.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onUpdateSettings({ mediaDownloadPreference: opt.value })}
                  className={`h-10 rounded-xl text-xs font-medium transition-colors ${
                    settings.mediaDownloadPreference === opt.value
                      ? 'shush-brand-gradient text-[var(--shush-accent-fg)] font-semibold'
                      : 'bg-[var(--shush-bg)] text-[var(--shush-muted)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="px-4 py-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Sparkles className="w-5 h-5 text-[var(--shush-accent)] shrink-0" />
              <div>
                <div className="text-sm font-medium">Auto-load HD photos</div>
                <div className="text-xs text-[var(--shush-muted)]">
                  Paused automatically when bandwidth saver is on
                </div>
              </div>
            </div>
            {renderToggle(
              settings.autoDownloadHd,
              () => onUpdateSettings({ autoDownloadHd: !settings.autoDownloadHd }),
              'Auto-load HD photos'
            )}
          </div>

          <div className="px-4 py-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <ShushCallsIcon className="w-5 h-5 text-[var(--shush-accent)] shrink-0" />
              <div>
                <div className="text-sm font-medium">Data saver on calls</div>
                <div className="text-xs text-[var(--shush-muted)]">
                  Prioritize clear voice & use lower video bitrate
                </div>
              </div>
            </div>
            {renderToggle(
              settings.dataSaverCalls,
              () => onUpdateSettings({ dataSaverCalls: !settings.dataSaverCalls }),
              'Data saver on calls'
            )}
          </div>

          <div className="px-4 py-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Vibrate className="w-5 h-5 text-[var(--shush-muted)] shrink-0" />
              <div>
                <div className="text-sm font-medium">Haptic feedback</div>
                <div className="text-xs text-[var(--shush-muted)]">
                  Subtle vibration on send, pings, and reactions
                </div>
              </div>
            </div>
            {renderToggle(
              settings.hapticsEnabled,
              () => onUpdateSettings({ hapticsEnabled: !settings.hapticsEnabled }),
              'Haptic feedback'
            )}
          </div>

          <div className="px-4 py-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Volume2 className="w-5 h-5 text-[var(--shush-accent)] shrink-0" />
              <div>
                <div className="text-sm font-medium">Ping chime sound</div>
                <div className="text-xs text-[var(--shush-muted)]">
                  Play a soft chime when someone sends a global Ping
                </div>
              </div>
            </div>
            {renderToggle(
              settings.pingSoundEnabled,
              () => onUpdateSettings({ pingSoundEnabled: !settings.pingSoundEnabled }),
              'Ping chime sound'
            )}
          </div>
          {/* Separate Wi-Fi vs Mobile Data Auto-Download Rules */}
          <div className="px-4 py-3.5 space-y-3">
            <div className="text-sm font-medium">Auto-download media rules</div>
            {(['wifi', 'cellular'] as const).map((net) => {
              const rules = settings.autoDownloadRules?.[net] || {
                photos: true,
                audio: true,
                videos: net === 'wifi',
                files: net === 'wifi',
              };
              return (
                <div key={net} className="space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--shush-muted)]">
                    {net === 'wifi' ? 'On Wi-Fi' : 'On Mobile Data'}
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {(['photos', 'audio', 'videos', 'files'] as const).map((kind) => (
                      <button
                        key={kind}
                        type="button"
                        onClick={() =>
                          onUpdateSettings({
                            autoDownloadRules: {
                              wifi: settings.autoDownloadRules?.wifi || {
                                photos: true,
                                audio: true,
                                videos: true,
                                files: true,
                              },
                              cellular: settings.autoDownloadRules?.cellular || {
                                photos: true,
                                audio: true,
                                videos: false,
                                files: false,
                              },
                              [net]: {
                                ...rules,
                                [kind]: !rules[kind],
                              },
                            },
                          })
                        }
                        className={`h-8 rounded-lg text-[11px] font-medium capitalize transition-colors ${
                          rules[kind]
                            ? 'bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] border border-[var(--shush-accent)]/35 font-semibold'
                            : 'bg-[var(--shush-bg)] text-[var(--shush-muted)] border border-[var(--shush-border)]'
                        }`}
                      >
                        {kind}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
        )}

        {/* Device Storage & Permissions */}
        {showCategory('device', 'device', 'storage', 'cache', 'network', 'usage', 'permission', 'camera', 'microphone', 'cleanup', 'reset', 'wipe', 'delete') && (
        <section className="rounded-3xl bg-[var(--shush-surface)] border border-[var(--shush-border)] overflow-hidden divide-y divide-[var(--shush-border)]">
          <div className="px-4 py-3 text-xs font-semibold text-[var(--shush-muted)]">
            Device &amp; Storage
          </div>

          <button
            type="button"
            onClick={() => {
              hapticTick(8);
              onOpenStorageManager();
            }}
            className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left"
          >
            <div className="flex items-center gap-3">
              <HardDrive className="w-5 h-5 text-[var(--shush-secondary)] shrink-0" />
              <div>
                <div className="text-sm font-medium">Manage Storage &amp; Network Usage</div>
                <div className="text-xs text-[var(--shush-muted)]">
                  {storageInfo
                    ? `${formatStorageBytes(storageInfo.usageBytes)} used · per-chat cleanup & retention`
                    : 'Per-chat media breakdown, large files & data counters'}
                </div>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-[var(--shush-muted)] shrink-0" />
          </button>

          <div className="px-4 py-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Trash2 className="w-5 h-5 text-[var(--shush-muted)] shrink-0" />
              <div>
                <div className="text-sm font-medium">Quick cache cleanup</div>
                <div className="text-xs text-[var(--shush-muted)]">
                  Clears temporary local media blobs safely
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleClearMediaCache()}
              className="h-8 px-3 rounded-lg bg-[var(--shush-elevated)] text-xs font-medium shrink-0"
            >
              Clear cache
            </button>
          </div>

          <div className="px-4 py-3 space-y-2.5">
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="p-2 rounded-xl bg-[var(--shush-bg)]/60">
                <div className="text-[10px] text-[var(--shush-muted)]">Camera</div>
                <div className="text-xs font-semibold mt-0.5">{permStatus.camera}</div>
              </div>
              <div className="p-2 rounded-xl bg-[var(--shush-bg)]/60">
                <div className="text-[10px] text-[var(--shush-muted)]">Microphone</div>
                <div className="text-xs font-semibold mt-0.5">{permStatus.microphone}</div>
              </div>
              <div className="p-2 rounded-xl bg-[var(--shush-bg)]/60">
                <div className="text-[10px] text-[var(--shush-muted)]">Biometrics</div>
                <div className="text-xs font-semibold mt-0.5">
                  {deviceSecurityCaps === null
                    ? '…'
                    : deviceSecurityCaps.biometricEnrolled
                      ? deviceSecurityCaps.hasSealedKey || !deviceSecurityCaps.nativeAndroid
                        ? 'Linked'
                        : 'Available'
                      : deviceSecurityCaps.deviceSecure
                        ? 'Device Lock'
                        : 'PIN mode'}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={async () => {
                getShushAndroidBridge()?.requestAllPermissions?.();
                try {
                  if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
                    await Notification.requestPermission();
                  }
                } catch {
                  // Ignore
                }
                try {
                  if (navigator.mediaDevices?.getUserMedia) {
                    const s = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
                    s.getTracks().forEach((t) => t.stop());
                  }
                } catch {
                  // User may grant individually
                }
                await refreshDeviceReadouts();
                onNotify('Permissions checked.');
              }}
              className="w-full h-10 rounded-xl bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] text-xs font-semibold flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform"
            >
              <ShieldCheck className="w-4 h-4" />
              Grant Camera, Mic &amp; Notification Access
            </button>
          </div>
        </section>
        )}

        {/* Backup & Recovery */}
        {showCategory('backup', 'backup', 'recovery', 'words', 'seed', 'google', 'drive', 'cloud', 'export', 'import', 'restore', 'schedule', 'auto') && (
        <section className="rounded-3xl bg-[var(--shush-surface)] border border-[var(--shush-border)] overflow-hidden divide-y divide-[var(--shush-border)]">
          <div className="px-4 py-3 text-xs font-semibold text-[var(--shush-muted)]">
            Backup & Recovery
          </div>

          <button
            type="button"
            onClick={() => {
              setSeedUnlocked(false);
              setSeedPinInput('');
              setSeedPinError('');
              setSeedModalOpen(true);
            }}
            className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left"
          >
            <div className="flex items-center gap-3">
              <KeyRound className="w-5 h-5 text-[var(--shush-accent)] shrink-0" />
              <div>
                <div className="text-sm font-medium">12 Recovery Words</div>
                <div className="text-xs text-[var(--shush-muted)]">
                  Restore your account on any new phone
                </div>
              </div>
            </div>
            <span className="text-xs font-semibold text-[var(--shush-accent)] shrink-0">View</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setBackupError('');
              setBackupPass('');
              setBackupSheet('export');
            }}
            className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left"
          >
            <div className="flex items-center gap-3">
              <Download className="w-5 h-5 text-[var(--shush-accent)] shrink-0" />
              <div>
                <div className="text-sm font-medium">Save Backup File</div>
                <div className="text-xs text-[var(--shush-muted)]">
                  Download a locked copy of your chats and contacts
                </div>
              </div>
            </div>
          </button>

          {/* Google Drive Private Encrypted Cloud Backup (WhatsApp-style recovery) */}
          <div className="px-4 py-3.5 space-y-3">
            <div className="flex items-start gap-3">
              <Cloud className="w-5 h-5 text-[var(--shush-secondary)] shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium">Google Drive Encrypted Backup</div>
                <div className="text-xs text-[var(--shush-muted)]">
                  Locked on your phone before upload into your private hidden Drive folder. Even Google cannot read it.
                </div>
                {driveSession && (
                  <div className="text-[11px] text-[var(--shush-secondary)] mt-1 flex items-center gap-1.5">
                    <Radio className="w-3 h-3" />
                    <span className="truncate">{driveSession.email || 'Connected to Google Drive'}</span>
                    {driveBackupMeta?.modifiedTime && (
                      <span className="text-[var(--shush-muted)]">
                        · {new Date(driveBackupMeta.modifiedTime).toLocaleDateString()}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            {!driveSession ? (
              <div className="pl-8 space-y-2">
                <GoogleSignInButton
                  onClick={() => void handleConnectGoogleDrive(false)}
                  disabled={driveBusy}
                  label={
                    driveBusy
                      ? 'Connecting Google account…'
                      : linkedDeviceEmail
                        ? `Sync with ${linkedDeviceEmail}`
                        : 'Sign in with Google'
                  }
                />
                {linkedDeviceEmail && (
                  <button
                    type="button"
                    disabled={driveBusy}
                    onClick={() => void handleConnectGoogleDrive(true)}
                    className="w-full h-9 px-3 rounded-xl bg-[var(--shush-elevated)] text-xs font-medium text-[var(--shush-fg)] disabled:opacity-50"
                  >
                    Choose another on-device Google account
                  </button>
                )}
                {driveError && (
                  <p className="text-[11px] text-rose-400 leading-snug">{driveError}</p>
                )}
              </div>
            ) : (
              <div className="pl-8 space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={driveBusy}
                    onClick={() => {
                      setDriveError('');
                      setDrivePass('');
                      setDriveModal('backup');
                    }}
                    className="h-9 px-3 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                  >
                    <CloudUpload className="w-3.5 h-3.5" />
                    Back Up Now
                  </button>
                  <button
                    type="button"
                    disabled={driveBusy || !driveBackupMeta}
                    onClick={() => {
                      setDriveError('');
                      setDrivePass('');
                      setDriveModal('restore');
                    }}
                    className="h-9 px-3 rounded-xl bg-[var(--shush-elevated)] text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-45"
                  >
                    <CloudDownload className="w-3.5 h-3.5 text-[var(--shush-secondary)]" />
                    Restore
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px] flex-wrap">
                  {driveBackupMeta ? (
                    <button
                      type="button"
                      onClick={() => setDriveModal('confirm-delete')}
                      className="text-rose-400 font-medium"
                    >
                      Delete Drive backup
                    </button>
                  ) : (
                    <span className="text-[var(--shush-muted)]">No Drive backup yet</span>
                  )}
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      disabled={driveBusy}
                      onClick={() => void handleConnectGoogleDrive(true)}
                      className="text-[var(--shush-accent)] font-medium"
                    >
                      Switch account
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await signOutGoogleDrive();
                        setDriveSession(null);
                        setLinkedDeviceEmail(null);
                        setDriveBackupMeta(null);
                        setDriveError('');
                        onNotify('Disconnected Google Drive.');
                      }}
                      className="text-[var(--shush-muted)] font-medium"
                    >
                      Sign out
                    </button>
                  </div>
                </div>
                {driveError && (
                  <p className="text-[11px] text-rose-400 leading-snug">{driveError}</p>
                )}
              </div>
            )}

            {/* Scheduled Auto-Backup to Google Drive */}
            <div className="pl-8 pt-2 border-t border-[var(--shush-border)]/70 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium">Scheduled Auto-Backup</span>
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] text-[var(--shush-muted)]">Wi-Fi only</span>
                  {renderToggle(
                    settings.autoBackupWifiOnly !== false,
                    () => onUpdateSettings({ autoBackupWifiOnly: settings.autoBackupWifiOnly === false }),
                    'Auto-backup on Wi-Fi only'
                  )}
                </div>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { label: 'Off', value: 'off' as AutoBackupSchedule },
                    { label: 'Daily', value: 'daily' as AutoBackupSchedule },
                    { label: 'Weekly', value: 'weekly' as AutoBackupSchedule },
                  ]
                ).map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => onUpdateSettings({ autoBackupSchedule: opt.value })}
                    className={`h-8 rounded-lg text-xs font-medium transition-colors ${
                      (settings.autoBackupSchedule || 'off') === opt.value
                        ? 'shush-brand-gradient text-[var(--shush-accent-fg)] font-semibold'
                        : 'bg-[var(--shush-bg)] text-[var(--shush-muted)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setBackupError('');
              setBackupPass('');
              setImportFileName('');
              setImportFileText('');
              setBackupSheet('import');
            }}
            className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left"
          >
            <div className="flex items-center gap-3">
              <Upload className="w-5 h-5 text-[var(--shush-secondary)] shrink-0" />
              <div>
                <div className="text-sm font-medium">Restore Backup File</div>
                <div className="text-xs text-[var(--shush-muted)]">
                  Bring back everything from a saved file
                </div>
              </div>
            </div>
          </button>
        </section>
        )}

        {/* Reset (Scoped cleanly to Device & Reset category or Reset search) */}
        {showCategory('device', 'reset', 'wipe', 'delete', 'device', 'clear') && (
        <section className="rounded-3xl bg-[var(--shush-surface)] border border-[var(--shush-border)] p-4">
          {!wipeConfirm ? (
            <button
              type="button"
              onClick={() => setWipeConfirm(true)}
              className="w-full h-11 rounded-xl bg-rose-500/12 text-rose-400 text-xs font-semibold flex items-center justify-center gap-2"
            >
              <Trash2 className="w-4 h-4" />
              Reset Shush on This Device
            </button>
          ) : (
            <div className="space-y-2.5 text-center">
              <p className="text-xs text-[var(--shush-muted)]">
                This clears all local chats and contacts from this device. Make sure you saved your recovery words or backup file first.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={onWipeVault}
                  className="h-10 rounded-xl bg-rose-500 text-white text-xs font-semibold"
                >
                  Confirm Reset
                </button>
                <button
                  type="button"
                  onClick={() => setWipeConfirm(false)}
                  className="h-10 rounded-xl bg-[var(--shush-elevated)] text-xs font-medium"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </section>
        )}
      </div>

      {/* Recovery Words Modal */}
      <AnimatePresence>
        {seedModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setSeedModalOpen(false)}
            className="absolute inset-0 z-40 bg-black/60 backdrop-blur-xs flex items-end"
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              onClick={(e) => e.stopPropagation()}
              className="w-full rounded-t-3xl bg-[var(--shush-surface)] border-t border-[var(--shush-border)] px-5 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
            >
              <div className="w-10 h-1.5 rounded-full bg-[var(--shush-border)] mx-auto mb-4" />
              <div className="flex items-center justify-between mb-3">
                <span className="font-display font-bold text-base">12 Recovery Words</span>
                <button
                  type="button"
                  onClick={() => setSeedModalOpen(false)}
                  className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--shush-muted)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {!seedUnlocked && settings.appLockEnabled ? (
                <form onSubmit={handleVerifySeedPin} className="space-y-3">
                  <p className="text-xs text-[var(--shush-muted)]">
                    Enter your {settings.lockMode === 'passphrase' ? 'passphrase' : 'PIN'} to show your recovery words.
                  </p>
                  <input
                    type="password"
                    inputMode={settings.lockMode === 'passphrase' ? 'text' : 'numeric'}
                    maxLength={settings.lockMode === 'passphrase' ? 64 : 6}
                    value={seedPinInput}
                    onChange={(e) =>
                      setSeedPinInput(
                        settings.lockMode === 'passphrase'
                          ? e.target.value
                          : e.target.value.replace(/\D/g, '')
                      )
                    }
                    placeholder={
                      settings.lockMode === 'passphrase' ? 'Enter passphrase' : '6-digit PIN'
                    }
                    autoFocus
                    className={`w-full h-12 px-4 rounded-xl bg-[var(--shush-bg)] border border-[var(--shush-border)] font-mono focus:outline-none focus:border-[var(--shush-accent)] ${
                      settings.lockMode === 'passphrase'
                        ? 'text-sm'
                        : 'text-center text-lg tracking-[0.4em]'
                    }`}
                  />
                  {seedPinError && <p className="text-xs text-rose-400">{seedPinError}</p>}
                  <button
                    type="submit"
                    className="w-full h-11 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] font-display font-semibold text-sm"
                  >
                    Show Words
                  </button>
                </form>
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-3 gap-2">
                    {identity.mnemonic.split(' ').map((word, idx) => (
                      <div
                        key={`${word}-${idx}`}
                        className="px-2.5 py-2 rounded-lg bg-[var(--shush-bg)] border border-[var(--shush-border)] font-mono text-xs flex items-center gap-1.5"
                      >
                        <span className="text-[var(--shush-muted)] tabular-nums w-4">{idx + 1}.</span>
                        <span className="font-medium truncate">{word}</span>
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => onSecureCopy(identity.mnemonic, 'Recovery words')}
                    className="w-full h-11 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] font-display font-semibold text-xs flex items-center justify-center gap-2"
                  >
                    <Copy className="w-4 h-4" />
                    Copy Recovery Words
                  </button>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Backup Export/Import Sheet */}
      <AnimatePresence>
        {backupSheet && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setBackupSheet(null)}
            className="absolute inset-0 z-40 bg-black/60 backdrop-blur-xs flex items-end"
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              onClick={(e) => e.stopPropagation()}
              className="w-full rounded-t-3xl bg-[var(--shush-surface)] border-t border-[var(--shush-border)] px-5 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
            >
              <div className="w-10 h-1.5 rounded-full bg-[var(--shush-border)] mx-auto mb-4" />
              <div className="flex items-center justify-between mb-3">
                <span className="font-display font-bold text-base">
                  {backupSheet === 'export' ? 'Save Backup File' : 'Restore Backup File'}
                </span>
                <button
                  type="button"
                  onClick={() => setBackupSheet(null)}
                  className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--shush-muted)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {backupSheet === 'export' ? (
                <form onSubmit={handleExportVault} className="space-y-3">
                  <p className="text-xs text-[var(--shush-muted)]">
                    Protect this backup with a password you&apos;ll remember.
                  </p>
                  <input
                    type="password"
                    value={backupPass}
                    onChange={(e) => setBackupPass(e.target.value)}
                    placeholder="Backup password (6+ characters)"
                    autoFocus
                    className="w-full h-11 px-3.5 rounded-xl bg-[var(--shush-bg)] border border-[var(--shush-border)] text-sm focus:outline-none focus:border-[var(--shush-accent)]"
                  />
                  {backupError && <p className="text-xs text-rose-400">{backupError}</p>}
                  <button
                    type="submit"
                    disabled={backupBusy}
                    className="w-full h-11 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] font-display font-semibold text-sm flex items-center justify-center gap-2"
                  >
                    <Download className="w-4 h-4" />
                    {backupBusy ? 'Saving...' : 'Download Backup'}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleImportVault} className="space-y-3">
                  <input
                    ref={fileRef}
                    type="file"
                    accept=".shush,application/json"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      setImportFileName(f.name);
                      const r = new FileReader();
                      r.onload = () => setImportFileText(String(r.result || ''));
                      r.readAsText(f);
                    }}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="w-full py-4 px-4 rounded-2xl border border-dashed border-[var(--shush-border)] bg-[var(--shush-bg)] text-xs font-medium flex items-center justify-center gap-2"
                  >
                    <Upload className="w-4 h-4 text-[var(--shush-accent)]" />
                    {importFileName || 'Choose backup file'}
                  </button>
                  <input
                    type="password"
                    value={backupPass}
                    onChange={(e) => setBackupPass(e.target.value)}
                    placeholder="Backup password"
                    className="w-full h-11 px-3.5 rounded-xl bg-[var(--shush-bg)] border border-[var(--shush-border)] text-sm focus:outline-none focus:border-[var(--shush-accent)]"
                  />
                  {backupError && <p className="text-xs text-rose-400">{backupError}</p>}
                  <button
                    type="submit"
                    disabled={backupBusy}
                    className="w-full h-11 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] font-display font-semibold text-sm flex items-center justify-center gap-2"
                  >
                    <Check className="w-4 h-4" />
                    {backupBusy ? 'Restoring...' : 'Restore'}
                  </button>
                </form>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Change PIN / Passphrase Modal */}
      <AnimatePresence>
        {pinModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setPinModalOpen(false)}
            className="absolute inset-0 z-40 bg-black/60 backdrop-blur-xs flex items-end"
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              onClick={(e) => e.stopPropagation()}
              className="w-full rounded-t-3xl bg-[var(--shush-surface)] border-t border-[var(--shush-border)] px-5 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
            >
              <div className="w-10 h-1.5 rounded-full bg-[var(--shush-border)] mx-auto mb-4" />
              <div className="font-display font-bold text-base mb-3">
                Change {settings.lockMode === 'passphrase' ? 'Passphrase' : 'PIN'}
              </div>
              <form onSubmit={handleChangePinSubmit} className="space-y-3">
                <input
                  type="password"
                  inputMode={settings.lockMode === 'passphrase' ? 'text' : 'numeric'}
                  maxLength={settings.lockMode === 'passphrase' ? 64 : 6}
                  value={oldPinVal}
                  onChange={(e) =>
                    setOldPinVal(
                      settings.lockMode === 'passphrase'
                        ? e.target.value
                        : e.target.value.replace(/\D/g, '')
                    )
                  }
                  placeholder={
                    settings.lockMode === 'passphrase' ? 'Current passphrase' : 'Current 6-digit PIN'
                  }
                  className="w-full h-11 px-3.5 rounded-xl bg-[var(--shush-bg)] border border-[var(--shush-border)] font-mono text-sm"
                />
                <input
                  type="password"
                  inputMode={settings.lockMode === 'passphrase' ? 'text' : 'numeric'}
                  maxLength={settings.lockMode === 'passphrase' ? 64 : 6}
                  value={newPinVal}
                  onChange={(e) =>
                    setNewPinVal(
                      settings.lockMode === 'passphrase'
                        ? e.target.value
                        : e.target.value.replace(/\D/g, '')
                    )
                  }
                  placeholder={
                    settings.lockMode === 'passphrase' ? 'New passphrase (6+ chars)' : 'New 6-digit PIN'
                  }
                  className="w-full h-11 px-3.5 rounded-xl bg-[var(--shush-bg)] border border-[var(--shush-border)] font-mono text-sm"
                />
                {pinErr && <p className="text-xs text-rose-400">{pinErr}</p>}
                <button
                  type="submit"
                  className="w-full h-11 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] font-display font-semibold text-sm"
                >
                  Save New {settings.lockMode === 'passphrase' ? 'Passphrase' : 'PIN'}
                </button>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Enable / Disable Optional App Lock Modal */}
      <AnimatePresence>
        {lockSetupOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => !lockSetupBusy && setLockSetupOpen(null)}
            className="absolute inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-end"
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              onClick={(e) => e.stopPropagation()}
              className="w-full rounded-t-3xl bg-[var(--shush-surface)] border-t border-[var(--shush-border)] px-5 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))] space-y-3"
            >
              <div className="w-10 h-1.5 rounded-full bg-[var(--shush-border)] mx-auto mb-2" />
              <div className="flex items-center justify-between">
                <h3 className="font-display font-bold text-base">
                  {lockSetupOpen === 'enable' ? 'Set Up App Lock' : 'Turn Off App Lock'}
                </h3>
                <button
                  type="button"
                  onClick={() => setLockSetupOpen(null)}
                  className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--shush-muted)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {lockSetupOpen === 'enable' ? (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setLockSetupErr('');
                    const s1 = lockSecret1.trim();
                    const s2 = lockSecret2.trim();
                    if (lockSetupMode === 'pin' && !/^\d{6}$/.test(s1)) {
                      setLockSetupErr('Enter a 6-digit PIN.');
                      return;
                    }
                    if (lockSetupMode === 'passphrase' && s1.length < 6) {
                      setLockSetupErr('Use at least 6 characters.');
                      return;
                    }
                    if (s1 !== s2) {
                      setLockSetupErr('Entries did not match.');
                      return;
                    }
                    setLockSetupBusy(true);
                    try {
                      const res = await onConfigureAppLock({
                        enabled: true,
                        lockMode: lockSetupMode,
                        newSecret: s1,
                      });
                      if (!res.ok) setLockSetupErr(res.error || 'Could not enable App Lock.');
                      else setLockSetupOpen(null);
                    } finally {
                      setLockSetupBusy(false);
                    }
                  }}
                  className="space-y-3"
                >
                  <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[var(--shush-bg)] border border-[var(--shush-border)]">
                    <button
                      type="button"
                      onClick={() => {
                        setLockSetupMode('pin');
                        setLockSecret1('');
                        setLockSecret2('');
                        setLockSetupErr('');
                      }}
                      className={`h-8 rounded-lg text-xs font-semibold ${
                        lockSetupMode === 'pin'
                          ? 'bg-[var(--shush-accent)] text-[var(--shush-accent-fg)]'
                          : 'text-[var(--shush-muted)]'
                      }`}
                    >
                      6-Digit PIN
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setLockSetupMode('passphrase');
                        setLockSecret1('');
                        setLockSecret2('');
                        setLockSetupErr('');
                      }}
                      className={`h-8 rounded-lg text-xs font-semibold ${
                        lockSetupMode === 'passphrase'
                          ? 'bg-[var(--shush-accent)] text-[var(--shush-accent-fg)]'
                          : 'text-[var(--shush-muted)]'
                      }`}
                    >
                      Passphrase
                    </button>
                  </div>
                  <input
                    type="password"
                    inputMode={lockSetupMode === 'pin' ? 'numeric' : 'text'}
                    maxLength={lockSetupMode === 'pin' ? 6 : 64}
                    value={lockSecret1}
                    onChange={(e) =>
                      setLockSecret1(
                        lockSetupMode === 'pin' ? e.target.value.replace(/\D/g, '') : e.target.value
                      )
                    }
                    placeholder={
                      lockSetupMode === 'pin' ? 'Choose 6-digit PIN' : 'Choose passphrase (6+ chars)'
                    }
                    className="w-full h-11 px-3.5 rounded-xl bg-[var(--shush-bg)] border border-[var(--shush-border)] text-sm"
                  />
                  <input
                    type="password"
                    inputMode={lockSetupMode === 'pin' ? 'numeric' : 'text'}
                    maxLength={lockSetupMode === 'pin' ? 6 : 64}
                    value={lockSecret2}
                    onChange={(e) =>
                      setLockSecret2(
                        lockSetupMode === 'pin' ? e.target.value.replace(/\D/g, '') : e.target.value
                      )
                    }
                    placeholder="Confirm"
                    className="w-full h-11 px-3.5 rounded-xl bg-[var(--shush-bg)] border border-[var(--shush-border)] text-sm"
                  />
                  {lockSetupErr && <p className="text-xs text-rose-400">{lockSetupErr}</p>}
                  <button
                    type="submit"
                    disabled={lockSetupBusy}
                    className="w-full h-11 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] text-sm font-display font-semibold disabled:opacity-60"
                  >
                    {lockSetupBusy ? 'Enabling…' : 'Enable App Lock'}
                  </button>
                </form>
              ) : (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setLockSetupErr('');
                    setLockSetupBusy(true);
                    try {
                      const res = await onConfigureAppLock({
                        enabled: false,
                        currentSecret: lockSecret1.trim(),
                      });
                      if (!res.ok) setLockSetupErr(res.error || 'Incorrect PIN/passphrase.');
                      else setLockSetupOpen(null);
                    } finally {
                      setLockSetupBusy(false);
                    }
                  }}
                  className="space-y-3"
                >
                  <p className="text-xs text-[var(--shush-muted)]">
                    Enter your current {settings.lockMode === 'passphrase' ? 'passphrase' : 'PIN'} to open Shush without a lock screen.
                  </p>
                  <input
                    type="password"
                    inputMode={settings.lockMode === 'passphrase' ? 'text' : 'numeric'}
                    maxLength={settings.lockMode === 'passphrase' ? 64 : 6}
                    value={lockSecret1}
                    onChange={(e) =>
                      setLockSecret1(
                        settings.lockMode === 'passphrase'
                          ? e.target.value
                          : e.target.value.replace(/\D/g, '')
                      )
                    }
                    placeholder={
                      settings.lockMode === 'passphrase' ? 'Current passphrase' : 'Current 6-digit PIN'
                    }
                    className="w-full h-11 px-3.5 rounded-xl bg-[var(--shush-bg)] border border-[var(--shush-border)] text-sm"
                  />
                  {lockSetupErr && <p className="text-xs text-rose-400">{lockSetupErr}</p>}
                  <button
                    type="submit"
                    disabled={lockSetupBusy}
                    className="w-full h-11 rounded-xl bg-rose-500 text-white text-sm font-display font-semibold disabled:opacity-60"
                  >
                    {lockSetupBusy ? 'Updating…' : 'Disable App Lock'}
                  </button>
                </form>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Decoy / Duress PIN Modal */}
      <AnimatePresence>
        {decoyModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => !decoyBusy && setDecoyModalOpen(false)}
            className="absolute inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-end"
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              onClick={(e) => e.stopPropagation()}
              className="w-full rounded-t-3xl bg-[var(--shush-surface)] border-t border-[var(--shush-border)] px-5 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))] space-y-3"
            >
              <div className="w-10 h-1.5 rounded-full bg-[var(--shush-border)] mx-auto mb-2" />
              <div className="flex items-center justify-between">
                <h3 className="font-display font-bold text-base">Decoy / Duress PIN</h3>
                <button
                  type="button"
                  onClick={() => setDecoyModalOpen(false)}
                  className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--shush-muted)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-xs text-[var(--shush-muted)] leading-relaxed">
                Entering this alternate secret on the lock screen opens a clean empty Shush workspace while keeping your real encrypted vault hidden and untouched.
              </p>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setDecoyErr('');
                  const val = decoyInput.trim();
                  if ((settings.lockMode || 'pin') === 'pin' && !/^\d{6}$/.test(val)) {
                    setDecoyErr('Decoy PIN must be 6 digits.');
                    return;
                  }
                  if ((settings.lockMode || 'pin') === 'passphrase' && val.length < 6) {
                    setDecoyErr('Decoy passphrase must be at least 6 characters.');
                    return;
                  }
                  if (val === currentPin) {
                    setDecoyErr('Decoy must be different from your real PIN/passphrase.');
                    return;
                  }
                  setDecoyBusy(true);
                  try {
                    const res = await onConfigureDecoyPin(val);
                    if (!res.ok) setDecoyErr(res.error || 'Could not save decoy PIN.');
                    else setDecoyModalOpen(false);
                  } finally {
                    setDecoyBusy(false);
                  }
                }}
                className="space-y-3"
              >
                <input
                  type="password"
                  inputMode={settings.lockMode === 'passphrase' ? 'text' : 'numeric'}
                  maxLength={settings.lockMode === 'passphrase' ? 64 : 6}
                  value={decoyInput}
                  onChange={(e) =>
                    setDecoyInput(
                      settings.lockMode === 'passphrase'
                        ? e.target.value
                        : e.target.value.replace(/\D/g, '')
                    )
                  }
                  placeholder={
                    settings.lockMode === 'passphrase' ? 'Decoy passphrase' : '6-digit Decoy PIN'
                  }
                  className="w-full h-11 px-3.5 rounded-xl bg-[var(--shush-bg)] border border-[var(--shush-border)] text-sm"
                />
                {decoyErr && <p className="text-xs text-rose-400">{decoyErr}</p>}
                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={decoyBusy}
                    className="flex-1 h-11 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] text-xs font-semibold"
                  >
                    {decoyBusy ? 'Saving…' : 'Save Decoy PIN'}
                  </button>
                  {settings.hasDecoyPin && (
                    <button
                      type="button"
                      disabled={decoyBusy}
                      onClick={async () => {
                        setDecoyBusy(true);
                        try {
                          await onConfigureDecoyPin(null);
                          setDecoyModalOpen(false);
                        } finally {
                          setDecoyBusy(false);
                        }
                      }}
                      className="h-11 px-4 rounded-xl bg-rose-500/15 text-rose-400 text-xs font-semibold"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Google Drive Backup / Restore / Explicit Confirmation Modal */}
      <AnimatePresence>
        {driveModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => !driveBusy && setDriveModal(null)}
            className="absolute inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-end"
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              onClick={(e) => e.stopPropagation()}
              className="w-full rounded-t-3xl bg-[var(--shush-surface)] border-t border-[var(--shush-border)] px-5 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))] space-y-3"
            >
              <div className="w-10 h-1.5 rounded-full bg-[var(--shush-border)] mx-auto mb-3" />

              {driveModal === 'backup' && (
                <form onSubmit={handleDriveBackupSubmit} className="space-y-3">
                  <div className="font-display font-bold text-base">Encrypt &amp; Upload to Google Drive</div>
                  <p className="text-xs text-[var(--shush-muted)]">
                    Choose an encryption password. Your chats, contacts, and stickers are locked on your phone before uploading.
                  </p>
                  <input
                    type="password"
                    value={drivePass}
                    onChange={(e) => setDrivePass(e.target.value)}
                    placeholder="Encryption password (6+ characters)"
                    autoFocus
                    className="w-full h-11 px-3.5 rounded-xl bg-[var(--shush-bg)] border border-[var(--shush-border)] text-sm focus:outline-none focus:border-[var(--shush-accent)]"
                  />
                  {driveError && <p className="text-xs text-rose-400">{driveError}</p>}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setDriveModal(null)}
                      className="h-11 rounded-xl bg-[var(--shush-elevated)] text-xs font-medium"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={driveBusy}
                      className="h-11 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] text-xs font-semibold"
                    >
                      {driveBusy ? 'Encrypting...' : 'Continue'}
                    </button>
                  </div>
                </form>
              )}

              {driveModal === 'confirm-overwrite' && (
                <div className="space-y-3">
                  <div className="font-display font-bold text-base">Replace existing Drive backup?</div>
                  <p className="text-xs text-[var(--shush-muted)] leading-relaxed">
                    You already have an encrypted Shush backup on Google Drive
                    {driveBackupMeta?.modifiedTime
                      ? ` from ${new Date(driveBackupMeta.modifiedTime).toLocaleString()}`
                      : ''}
                    . Proceeding will replace it with this new encrypted snapshot.
                  </p>
                  {driveError && <p className="text-xs text-rose-400">{driveError}</p>}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={driveBusy}
                      onClick={() => setDriveModal(null)}
                      className="h-11 rounded-xl bg-[var(--shush-elevated)] text-xs font-medium"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={driveBusy}
                      onClick={() => void executeDriveUpload()}
                      className="h-11 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] text-xs font-semibold"
                    >
                      {driveBusy ? 'Uploading...' : 'Confirm Replace'}
                    </button>
                  </div>
                </div>
              )}

              {driveModal === 'restore' && (
                <form onSubmit={handleDriveRestoreSubmit} className="space-y-3">
                  <div className="font-display font-bold text-base">Restore from Google Drive</div>
                  <p className="text-xs text-[var(--shush-muted)]">
                    Enter the encryption password you used when saving this backup.
                  </p>
                  <input
                    type="password"
                    value={drivePass}
                    onChange={(e) => setDrivePass(e.target.value)}
                    placeholder="Backup encryption password"
                    autoFocus
                    className="w-full h-11 px-3.5 rounded-xl bg-[var(--shush-bg)] border border-[var(--shush-border)] text-sm focus:outline-none focus:border-[var(--shush-accent)]"
                  />
                  {driveError && <p className="text-xs text-rose-400">{driveError}</p>}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setDriveModal(null)}
                      className="h-11 rounded-xl bg-[var(--shush-elevated)] text-xs font-medium"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={driveBusy}
                      className="h-11 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] text-xs font-semibold"
                    >
                      {driveBusy ? 'Restoring...' : 'Unlock & Restore'}
                    </button>
                  </div>
                </form>
              )}

              {driveModal === 'confirm-delete' && (
                <div className="space-y-3">
                  <div className="font-display font-bold text-base text-rose-400">Delete Google Drive backup?</div>
                  <p className="text-xs text-[var(--shush-muted)] leading-relaxed">
                    This permanently removes your encrypted Shush backup file from Google Drive. Your local chats on this phone will stay untouched.
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={driveBusy}
                      onClick={() => setDriveModal(null)}
                      className="h-11 rounded-xl bg-[var(--shush-elevated)] text-xs font-medium"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={driveBusy}
                      onClick={() => void handleConfirmDeleteDriveBackup()}
                      className="h-11 rounded-xl bg-rose-500 text-white text-xs font-semibold"
                    >
                      {driveBusy ? 'Deleting...' : 'Confirm Delete'}
                    </button>
                  </div>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Searchable Translation Language Picker Modal */}
      <AnimatePresence>
        {langPickerOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={() => setLangPickerOpen(false)}
          >
            <motion.div
              initial={{ y: 28, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 28, opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md max-h-[82vh] rounded-t-3xl sm:rounded-3xl bg-[var(--shush-surface)] border border-[var(--shush-border)] shadow-2xl flex flex-col overflow-hidden pb-[env(safe-area-inset-bottom)]"
            >
              <div className="px-4 pt-4 pb-3 border-b border-[var(--shush-border)] flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-[var(--shush-accent)]/15 text-[var(--shush-accent)] flex items-center justify-center">
                    <Languages className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-display font-bold text-sm">Translation Language</h3>
                    <p className="text-[11px] text-[var(--shush-muted)]">
                      Target language when translating messages
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setLangPickerOpen(false)}
                  aria-label="Close language picker"
                  className="w-9 h-9 rounded-full bg-[var(--shush-elevated)] text-[var(--shush-muted)] flex items-center justify-center active:scale-95 transition-transform"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="px-4 py-2.5 border-b border-[var(--shush-border)] shrink-0">
                <div className="h-10 px-3 rounded-xl bg-[var(--shush-bg)] border border-[var(--shush-border)] flex items-center gap-2 focus-within:border-[var(--shush-accent)]">
                  <Search className="w-4 h-4 text-[var(--shush-muted)] shrink-0" />
                  <input
                    type="text"
                    value={langSearch}
                    onChange={(e) => setLangSearch(e.target.value)}
                    placeholder="Search language or native script…"
                    className="flex-1 bg-transparent text-xs text-[var(--shush-fg)] placeholder:text-[var(--shush-muted)] outline-none"
                  />
                  {langSearch && (
                    <button
                      type="button"
                      onClick={() => setLangSearch('')}
                      aria-label="Clear search"
                      className="text-[var(--shush-muted)] hover:text-[var(--shush-fg)]"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto no-scrollbar p-2.5 space-y-1">
                {(() => {
                  const activeCode = settings.preferredLanguage || getDefaultPreferredLanguage();
                  const q = langSearch.trim().toLowerCase();
                  const filtered = SUPPORTED_LANGUAGES.filter(
                    (l) =>
                      !q ||
                      l.label.toLowerCase().includes(q) ||
                      l.nativeName.toLowerCase().includes(q) ||
                      l.code.toLowerCase().includes(q)
                  );
                  if (filtered.length === 0) {
                    return (
                      <div className="py-10 text-center text-xs text-[var(--shush-muted)]">
                        No matching language found.
                      </div>
                    );
                  }
                  return filtered.map((lang) => {
                    const selected = lang.code === activeCode;
                    return (
                      <button
                        key={lang.code}
                        type="button"
                        onClick={() => {
                          hapticTick(8);
                          onUpdateSettings({ preferredLanguage: lang.code });
                          setLangPickerOpen(false);
                        }}
                        className={`w-full px-3 py-2.5 rounded-2xl flex items-center justify-between gap-3 text-left transition-colors ${
                          selected
                            ? 'bg-[var(--shush-accent)]/15 border border-[var(--shush-accent)]/40'
                            : 'hover:bg-[var(--shush-elevated)] border border-transparent'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span
                            className={`w-9 h-7 rounded-lg text-[10px] font-mono font-bold flex items-center justify-center shrink-0 ${
                              selected
                                ? 'bg-[var(--shush-accent)] text-[var(--shush-accent-fg)]'
                                : 'bg-[var(--shush-bg)] text-[var(--shush-muted)] border border-[var(--shush-border)]'
                            }`}
                          >
                            {lang.code.split('-')[0].toUpperCase()}
                          </span>
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-[var(--shush-fg)] truncate">
                              {lang.label}
                            </div>
                            <div className="text-[11px] text-[var(--shush-muted)] truncate">
                              {lang.nativeName}
                            </div>
                          </div>
                        </div>
                        {selected && (
                          <div className="w-6 h-6 rounded-full bg-[var(--shush-accent)] text-[var(--shush-accent-fg)] flex items-center justify-center shrink-0">
                            <Check className="w-3.5 h-3.5" />
                          </div>
                        )}
                      </button>
                    );
                  });
                })()}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Blocked Contacts Modal */}
      <AnimatePresence>
        {blockedListOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={() => setBlockedListOpen(false)}
          >
            <motion.div
              initial={{ y: 28, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 28, opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md max-h-[80vh] rounded-t-3xl sm:rounded-3xl bg-[var(--shush-surface)] border border-[var(--shush-border)] shadow-2xl flex flex-col overflow-hidden pb-[env(safe-area-inset-bottom)]"
            >
              <div className="px-4 pt-4 pb-3 border-b border-[var(--shush-border)] flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-rose-500/15 text-rose-400 flex items-center justify-center">
                    <Ban className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-display font-bold text-sm">Blocked Contacts</h3>
                    <p className="text-[11px] text-[var(--shush-muted)]">
                      Blocked users cannot message or call you
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setBlockedListOpen(false)}
                  aria-label="Close blocked contacts"
                  className="w-9 h-9 rounded-full bg-[var(--shush-elevated)] text-[var(--shush-muted)] flex items-center justify-center active:scale-95 transition-transform"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto no-scrollbar p-3 space-y-2">
                {(() => {
                  const blocked = vaultData.blockedContacts || [];
                  if (blocked.length === 0) {
                    return (
                      <div className="py-12 text-center space-y-1.5">
                        <Ban className="w-8 h-8 text-[var(--shush-muted)]/50 mx-auto" />
                        <div className="text-xs font-semibold">No blocked contacts</div>
                        <p className="text-[11px] text-[var(--shush-muted)] max-w-[230px] mx-auto">
                          Anyone you block from their profile card will appear here.
                        </p>
                      </div>
                    );
                  }
                  return blocked.map((b) => (
                    <div
                      key={b.rendezvousId}
                      className="p-2.5 rounded-2xl bg-[var(--shush-bg)] border border-[var(--shush-border)] flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-full overflow-hidden shrink-0 flex items-center justify-center">
                          {b.avatarUrl ? (
                            <img
                              src={b.avatarUrl}
                              alt={b.displayName}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div
                              className={`w-full h-full flex items-center justify-center text-xs font-bold ${b.accentTone}`}
                            >
                              {b.initials}
                            </div>
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[var(--shush-fg)] truncate">
                            {b.displayName}
                          </div>
                          <div className="text-[11px] font-mono text-[var(--shush-muted)] truncate">
                            {b.handle}
                          </div>
                        </div>
                      </div>
                      {onUnblockContact && (
                        <button
                          type="button"
                          onClick={() => {
                            hapticTick(8);
                            onUnblockContact(b.rendezvousId);
                          }}
                          className="h-8 px-3 rounded-xl bg-[var(--shush-elevated)] border border-[var(--shush-border)] text-xs font-semibold text-[var(--shush-accent)] hover:border-[var(--shush-accent)]/50 active:scale-95 transition-all shrink-0"
                        >
                          Unblock
                        </button>
                      )}
                    </div>
                  ));
                })()}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
