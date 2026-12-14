import React, { useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  KeyRound,
  Download,
  Upload,
  ArrowRight,
  ArrowLeft,
  Copy,
  Check,
  RefreshCw,
  Eye,
  EyeOff,
  Delete,
} from 'lucide-react';
import { generateMnemonic12, validateMnemonic12 } from '../crypto/bip39';
import {
  deriveIdentityFromMnemonic,
  enrollNativeOrPlatformBiometric,
  exportEncryptedBackupBundle,
  generateLocalAutoUnlockSecret,
  generateRandomDEK,
  generateSpecialCode,
  importEncryptedBackupBundle,
  saveEncryptedVault,
  formatHandle,
  decryptContactSyncBlob,
  deriveSyncKeyFromMnemonic,
} from '../crypto/vault';
import { createAvatarDataUrl } from '../storage/mediaStore';
import { DEFAULT_SETTINGS, normalizeSettings } from '../data/seedData';
import type { Contact, LockMode, UserIdentity, VaultData } from '../types/shush';
import { hapticTick, transportClient, claimUniqueIdentity } from '../transport/transportClient';
import {
  downloadAndDecryptDriveBackup,
  findDriveBackup,
  GoogleSignInButton,
  signInWithGoogleDrive,
} from '../services/googleDriveBackup';
import { ShushMark } from './ShushMark';
import { ShushFingerprintIcon, ShushMomentsIcon } from './ShushIcons';

interface OnboardingFlowProps {
  onComplete: (result: { vaultData: VaultData; rawDek: Uint8Array; pin: string }) => void;
  onNotify: (msg: string) => void;
  onSecureCopy: (text: string, label: string) => void;
}

type OnboardingStep = 'identity' | 'pin' | 'backup' | 'restore-seed' | 'restore-file' | 'restore-drive';

export const OnboardingFlow: React.FC<OnboardingFlowProps> = ({ onComplete, onNotify, onSecureCopy }) => {
  const [step, setStep] = useState<OnboardingStep>('identity');
  const [displayName, setDisplayName] = useState('');
  const [specialCode, setSpecialCode] = useState(() => generateSpecialCode());
  const [avatarDataUrl, setAvatarDataUrl] = useState<string | undefined>(undefined);
  const [generatedMnemonic] = useState(() => generateMnemonic12());

  // Optional PIN / Passphrase + Universal Biometrics setup
  const [lockMode, setLockMode] = useState<LockMode>('pin');
  const [pinStage, setPinStage] = useState<'create' | 'confirm'>('create');
  const [pinEntry, setPinEntry] = useState('');
  const [firstPin, setFirstPin] = useState('');
  const [passphraseEntry, setPassphraseEntry] = useState('');
  const [passphraseConfirm, setPassphraseConfirm] = useState('');
  const [pinError, setPinError] = useState('');
  const [fingerprintEnabled, setFingerprintEnabled] = useState(true);
  const [busy, setBusy] = useState(false);

  const [pendingResult, setPendingResult] = useState<{
    vaultData: VaultData;
    rawDek: Uint8Array;
    pin: string;
  } | null>(null);

  const [showWords, setShowWords] = useState(false);
  const [copiedWords, setCopiedWords] = useState(false);
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [showPassphraseInput, setShowPassphraseInput] = useState(false);

  const [restorePhrase, setRestorePhrase] = useState('');
  const [restoreDisplayName, setRestoreDisplayName] = useState('');
  const [restoreSpecialCode, setRestoreSpecialCode] = useState(() => generateSpecialCode());
  const [restoreError, setRestoreError] = useState('');

  const [restoreFileText, setRestoreFileText] = useState('');
  const [restoreFileName, setRestoreFileName] = useState('');
  const [restoreFilePass, setRestoreFilePass] = useState('');
  const [restoredVaultCandidate, setRestoredVaultCandidate] = useState<VaultData | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);

  const [pendingIdentity, setPendingIdentity] = useState<UserIdentity | null>(null);
  const [pendingRestoredContacts, setPendingRestoredContacts] = useState<Contact[] | null>(null);
  const [driveAccessToken, setDriveAccessToken] = useState<string | null>(null);
  const [driveAccountEmail, setDriveAccountEmail] = useState<string | null>(null);
  const [driveBackupMeta, setDriveBackupMeta] = useState<{ id: string; modifiedTime?: string } | null>(null);
  const [drivePass, setDrivePass] = useState('');

  const previewHandle = formatHandle(displayName || 'you', specialCode);

  const handleAvatarSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const cropped = await createAvatarDataUrl(file);
      setAvatarDataUrl(cropped);
    } catch {
      onNotify('Could not read that photo. Please try another.');
    }
    e.target.value = '';
  };

  const handleStartCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = displayName.trim();
    if (trimmed.length < 2) {
      onNotify('Enter a name so your contacts know who you are.');
      return;
    }
    setBusy(true);
    try {
      const identity = await deriveIdentityFromMnemonic(
        generatedMnemonic,
        trimmed,
        specialCode,
        avatarDataUrl
      );
      const claim = await claimUniqueIdentity(identity.rendezvousId, identity.publicKeyJwk);
      if (!claim.ok) {
        onNotify(claim.error || 'That username & code is already taken. Try a new code.');
        setSpecialCode(generateSpecialCode());
        return;
      }
      setPendingIdentity(identity);
      setPendingRestoredContacts(null);
      setRestoredVaultCandidate(null);
      hapticTick(12);
      setStep('pin');
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreFromSeed = async (e: React.FormEvent) => {
    e.preventDefault();
    setRestoreError('');
    const check = validateMnemonic12(restorePhrase);
    if (!check.valid) {
      setRestoreError(check.reason || 'Please enter all 12 recovery words.');
      return;
    }
    const name = restoreDisplayName.trim() || 'Shush Member';
    setBusy(true);
    try {
      const identity = await deriveIdentityFromMnemonic(restorePhrase, name, restoreSpecialCode);
      const { syncKeyHash } = await deriveSyncKeyFromMnemonic(restorePhrase);

      const recoveredContacts = await new Promise<Contact[] | null>((resolve) => {
        const timeout = setTimeout(() => resolve(null), 1600);
        transportClient.setListeners({
          contactsSyncResult: async (blob) => {
            clearTimeout(timeout);
            if (blob) {
              try {
                const decrypted = await decryptContactSyncBlob(restorePhrase, blob.ciphertext, blob.iv);
                resolve(decrypted);
                return;
              } catch {
                resolve(null);
                return;
              }
            }
            resolve(null);
          },
        });
        transportClient.connect(identity.rendezvousId, identity.publicKeyJwk);
        transportClient.getEncryptedContactsBlob(syncKeyHash);
      });

      setPendingIdentity(identity);
      setPendingRestoredContacts(recoveredContacts);
      setRestoredVaultCandidate(null);
      onNotify(
        recoveredContacts && recoveredContacts.length > 0
          ? `Welcome back — restored ${recoveredContacts.length} contact${recoveredContacts.length === 1 ? '' : 's'}.`
          : 'Account restored. Choose a PIN to finish.'
      );
      setStep('pin');
    } catch (err) {
      setRestoreError(err instanceof Error ? err.message : 'Could not restore with those words.');
    } finally {
      setBusy(false);
    }
  };

  const handleFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setRestoreFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      setRestoreFileText(String(reader.result || ''));
      setRestoreError('');
    };
    reader.readAsText(file);
  };

  const handleDecryptBackupFile = async (e: React.FormEvent) => {
    e.preventDefault();
    setRestoreError('');
    if (!restoreFileText) {
      setRestoreError('Choose a backup file first.');
      return;
    }
    if (!restoreFilePass.trim()) {
      setRestoreError('Enter your backup password.');
      return;
    }
    setBusy(true);
    try {
      const { vaultData, manifest } = await importEncryptedBackupBundle(restoreFilePass, restoreFileText);
      setRestoredVaultCandidate(vaultData);
      setPendingIdentity(vaultData.identity);
      onNotify(`Backup ready (${manifest.contactCount} contacts, ${manifest.messageCount} messages).`);
      setStep('pin');
    } catch (err) {
      setRestoreError(err instanceof Error ? err.message : 'Could not open that backup.');
    } finally {
      setBusy(false);
    }
  };

  const finalizeVault = async (opts: {
    appLockEnabled: boolean;
    secret: string;
    chosenLockMode: LockMode;
  }) => {
    if (!pendingIdentity) return;
    setBusy(true);
    try {
      const rawDek = await generateRandomDEK();
      let webAuthnCredentialId: string | undefined;
      let actualBiometricEnabled = false;
      if (opts.appLockEnabled && fingerprintEnabled) {
        const enrollRes = await enrollNativeOrPlatformBiometric({
          userLabel: pendingIdentity.displayName,
          secretToSeal: opts.secret,
          preferredType: 'auto',
        });
        if (enrollRes.ok && enrollRes.credentialId) {
          webAuthnCredentialId = enrollRes.credentialId;
          actualBiometricEnabled = true;
        } else {
          onNotify(
            enrollRes.error ||
              'Lock enabled. You can link Fingerprint or Face Unlock anytime in Settings.'
          );
        }
      }

      let vaultData: VaultData;
      if (restoredVaultCandidate) {
        vaultData = {
          ...restoredVaultCandidate,
          moments: restoredVaultCandidate.moments || [],
          settings: normalizeSettings({
            ...restoredVaultCandidate.settings,
            appLockEnabled: opts.appLockEnabled,
            lockMode: opts.chosenLockMode,
            lockOnLeave: opts.appLockEnabled ? restoredVaultCandidate.settings.lockOnLeave : false,
            fingerprintEnabled: actualBiometricEnabled,
            biometricPreference: actualBiometricEnabled ? 'auto' : 'pin-only',
            webAuthnCredentialId,
          }),
        };
      } else {
        vaultData = {
          identity: pendingIdentity,
          contacts: pendingRestoredContacts ?? [],
          messages: {},
          calls: [],
          moments: [],
          settings: {
            ...DEFAULT_SETTINGS,
            appLockEnabled: opts.appLockEnabled,
            lockMode: opts.chosenLockMode,
            lockOnLeave: false,
            fingerprintEnabled: actualBiometricEnabled,
            biometricPreference: actualBiometricEnabled ? 'auto' : 'pin-only',
            webAuthnCredentialId,
          },
        };
      }

      await saveEncryptedVault(opts.secret, rawDek, vaultData, undefined, undefined, {
        lockEnabled: opts.appLockEnabled,
        lockMode: opts.chosenLockMode,
        autoUnlockSecretB64: opts.appLockEnabled ? undefined : opts.secret,
      });
      const bundle = { vaultData, rawDek, pin: opts.secret };
      setPendingResult(bundle);

      if (restoredVaultCandidate || pendingRestoredContacts) {
        onComplete(bundle);
      } else {
        setStep('backup');
      }
    } finally {
      setBusy(false);
    }
  };

  const finalizeVaultWithPin = async (confirmedPin: string) => {
    await finalizeVault({
      appLockEnabled: true,
      secret: confirmedPin,
      chosenLockMode: 'pin',
    });
  };

  const handleSkipLockSetup = async () => {
    if (busy || !pendingIdentity) return;
    hapticTick(8);
    const localAutoSecret = generateLocalAutoUnlockSecret();
    await finalizeVault({
      appLockEnabled: false,
      secret: localAutoSecret,
      chosenLockMode: 'pin',
    });
  };

  const handlePassphraseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const p1 = passphraseEntry.trim();
    const p2 = passphraseConfirm.trim();
    if (p1.length < 6) {
      setPinError('Use at least 6 characters for your passphrase.');
      return;
    }
    if (p1 !== p2) {
      hapticTick([25, 40, 25]);
      setPinError('Passphrases did not match.');
      return;
    }
    setPinError('');
    await finalizeVault({
      appLockEnabled: true,
      secret: p1,
      chosenLockMode: 'passphrase',
    });
  };

  const handlePinDigit = (digit: string) => {
    if (busy || pinEntry.length >= 6) return;
    hapticTick(8);
    const next = pinEntry + digit;
    setPinEntry(next);
    setPinError('');

    if (next.length === 6) {
      if (pinStage === 'create') {
        setFirstPin(next);
        setTimeout(() => {
          setPinEntry('');
          setPinStage('confirm');
        }, 140);
      } else if (next === firstPin) {
        void finalizeVaultWithPin(next);
      } else {
        hapticTick([25, 40, 25]);
        setPinError('PINs did not match. Try again.');
        setTimeout(() => {
          setPinEntry('');
          setFirstPin('');
          setPinStage('create');
        }, 360);
      }
    }
  };

  const handleExportShushBackup = async () => {
    if (!pendingResult) return;
    if (backupPassphrase.trim().length < 6) {
      onNotify('Choose a backup password with at least 6 characters.');
      return;
    }
    setBusy(true);
    try {
      const updatedVault: VaultData = {
        ...pendingResult.vaultData,
        identity: { ...pendingResult.vaultData.identity, hasBackedUp: true },
      };
      const { fileName, content } = await exportEncryptedBackupBundle(backupPassphrase, updatedVault);
      const blob = new Blob([content], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);

      await saveEncryptedVault(pendingResult.pin, pendingResult.rawDek, updatedVault);
      onNotify('Backup saved.');
      onComplete({ ...pendingResult, vaultData: updatedVault });
    } finally {
      setBusy(false);
    }
  };

  const handleEnterApp = async () => {
    if (!pendingResult) return;
    const updatedVault: VaultData = {
      ...pendingResult.vaultData,
      identity: { ...pendingResult.vaultData.identity, hasBackedUp: showWords },
    };
    await saveEncryptedVault(pendingResult.pin, pendingResult.rawDek, updatedVault);
    onComplete({ ...pendingResult, vaultData: updatedVault });
  };

  const words = (pendingResult?.vaultData.identity.mnemonic || generatedMnemonic).split(' ');

  return (
    <div className="flex flex-col h-full bg-[var(--shush-bg)] text-[var(--shush-fg)] overflow-y-auto no-scrollbar">
      <div className="flex-1 flex flex-col px-6 pt-[calc(1.75rem+env(safe-area-inset-top))] pb-[calc(1.5rem+env(safe-area-inset-bottom))] max-w-md mx-auto w-full">
        {(step === 'identity' || step === 'pin' || step === 'backup') && (
          <div className="flex items-center gap-2 mb-7">
            {(['identity', 'pin', 'backup'] as const).map((s, idx) => {
              const activeIdx = step === 'identity' ? 0 : step === 'pin' ? 1 : 2;
              return (
                <div
                  key={s}
                  className={`h-1 flex-1 rounded-full transition-colors duration-200 ${
                    idx <= activeIdx ? 'shush-brand-gradient' : 'bg-[var(--shush-border)]'
                  }`}
                />
              );
            })}
          </div>
        )}

        <AnimatePresence mode="wait">
          {step === 'identity' && (
            <motion.div
              key="identity"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              transition={{ duration: 0.2 }}
              className="flex-1 flex flex-col"
            >
              <div className="flex items-center gap-3 mb-5">
                <ShushMark className="w-11 h-11 shadow-md" />
                <span className="font-display font-bold text-2xl tracking-tight">Shush</span>
              </div>

              <h1 className="text-2xl font-display font-bold tracking-tight mb-1.5">
                A quiet space for your circle
              </h1>
              <p className="text-sm text-[var(--shush-muted)] leading-relaxed mb-6">
                No phone numbers or public search. Only people you invite can reach you.
              </p>

              {/* Profile Photo Picker */}
              <div className="flex items-center gap-4 mb-5">
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleAvatarSelected}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => avatarInputRef.current?.click()}
                  className="relative w-16 h-16 rounded-full bg-[var(--shush-surface)] border border-[var(--shush-border)] flex items-center justify-center overflow-hidden shrink-0 active:scale-95 transition-transform"
                  aria-label="Choose profile photo"
                >
                  {avatarDataUrl ? (
                    <img src={avatarDataUrl} alt="Your profile" className="w-full h-full object-cover" />
                  ) : (
                    <ShushMomentsIcon className="w-6 h-6 text-[var(--shush-accent)]" />
                  )}
                </button>
                <div className="text-left">
                  <button
                    type="button"
                    onClick={() => avatarInputRef.current?.click()}
                    className="text-sm font-semibold text-[var(--shush-accent)]"
                  >
                    {avatarDataUrl ? 'Change photo' : 'Add a profile photo'}
                  </button>
                  <p className="text-xs text-[var(--shush-muted)]">Shared only with contacts you add</p>
                </div>
              </div>

              <form onSubmit={handleStartCreate} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-[var(--shush-muted)] mb-1.5">
                    Your name
                  </label>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="How friends know you"
                    autoFocus
                    className="w-full h-12 px-4 rounded-xl bg-[var(--shush-surface)] border border-[var(--shush-border)] text-base focus:outline-none focus:border-[var(--shush-accent)] transition-colors"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-medium text-[var(--shush-muted)]">Private code</label>
                    <button
                      type="button"
                      onClick={() => setSpecialCode(generateSpecialCode())}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[var(--shush-accent)]"
                    >
                      <RefreshCw className="w-3 h-3" />
                      New code
                    </button>
                  </div>
                  <input
                    type="text"
                    value={specialCode}
                    maxLength={8}
                    onChange={(e) => setSpecialCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                    className="w-full h-12 px-4 rounded-xl bg-[var(--shush-surface)] border border-[var(--shush-border)] font-mono text-sm tracking-widest uppercase focus:outline-none focus:border-[var(--shush-accent)] transition-colors"
                  />
                  <p className="mt-2 text-xs text-[var(--shush-muted)]">
                    Your invite:{' '}
                    <span className="font-mono font-medium text-[var(--shush-fg)]">{previewHandle}</span>
                  </p>
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full h-12 mt-1 rounded-xl shush-brand-gradient active:scale-[0.98] text-[var(--shush-accent-fg)] font-display font-semibold text-sm flex items-center justify-center gap-2 transition-all disabled:opacity-60 shadow-md"
                >
                  <span>{busy ? 'Setting up...' : 'Continue'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>

              <div className="mt-auto pt-7 border-t border-[var(--shush-border)]">
                <p className="text-xs font-medium text-[var(--shush-muted)] mb-3">Returning to Shush?</p>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setRestoreError('');
                      setStep('restore-drive');
                    }}
                    className="h-11 px-2 rounded-xl bg-[var(--shush-surface)] border border-[var(--shush-border)] text-[11px] font-medium flex items-center justify-center gap-1 hover:border-[var(--shush-accent)]/50 transition-colors"
                  >
                    <Download className="w-3.5 h-3.5 text-[var(--shush-secondary)] shrink-0" />
                    <span className="whitespace-nowrap">Google Drive</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRestoreError('');
                      setStep('restore-seed');
                    }}
                    className="h-11 px-2 rounded-xl bg-[var(--shush-surface)] border border-[var(--shush-border)] text-[11px] font-medium flex items-center justify-center gap-1 hover:border-[var(--shush-accent)]/50 transition-colors"
                  >
                    <KeyRound className="w-3.5 h-3.5 text-[var(--shush-accent)] shrink-0" />
                    <span className="whitespace-nowrap">12 Words</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRestoreError('');
                      setStep('restore-file');
                    }}
                    className="h-11 px-2 rounded-xl bg-[var(--shush-surface)] border border-[var(--shush-border)] text-[11px] font-medium flex items-center justify-center gap-1 hover:border-[var(--shush-accent)]/50 transition-colors"
                  >
                    <Upload className="w-3.5 h-3.5 text-[var(--shush-accent)] shrink-0" />
                    <span className="whitespace-nowrap">Backup File</span>
                  </button>
                </div>
              </div>
            </motion.div>
          )}

          {step === 'pin' && (
            <motion.div
              key="pin"
              initial={{ opacity: 0, x: 18 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -18 }}
              transition={{ duration: 0.2 }}
              className="flex-1 flex flex-col"
            >
              <div className="flex items-center justify-between mb-3">
                <button
                  type="button"
                  onClick={() => {
                    setPinEntry('');
                    setFirstPin('');
                    setPassphraseEntry('');
                    setPassphraseConfirm('');
                    setPinStage('create');
                    setStep('identity');
                  }}
                  className="-ml-2 w-11 h-11 rounded-full flex items-center justify-center text-[var(--shush-muted)]"
                  aria-label="Back"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSkipLockSetup()}
                  className="min-h-[44px] px-3.5 rounded-xl bg-[var(--shush-surface)] border border-[var(--shush-border)] text-xs font-semibold text-[var(--shush-accent)] active:scale-95 transition-transform disabled:opacity-60"
                >
                  Skip for now
                </button>
              </div>

              <div className="text-center mb-4">
                <div className="w-12 h-12 rounded-2xl bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] flex items-center justify-center mx-auto mb-3">
                  <ShushFingerprintIcon className="w-6 h-6" />
                </div>
                <h2 className="text-xl font-display font-bold mb-1">
                  {lockMode === 'passphrase'
                    ? 'App Lock (Optional)'
                    : pinStage === 'create'
                      ? 'App Lock (Optional)'
                      : 'Confirm your PIN'}
                </h2>
                <p className="text-xs text-[var(--shush-muted)] leading-relaxed">
                  {lockMode === 'passphrase'
                    ? 'Set a strong passphrase, or skip and enable App Lock anytime in Settings.'
                    : pinStage === 'create'
                      ? 'Add a PIN & biometrics now, or skip and set it up anytime in Settings.'
                      : 'Enter the same 6 digits once more.'}
                </p>
              </div>

              {/* Lock Mode Segmented Switcher */}
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[var(--shush-surface)] border border-[var(--shush-border)] mb-4">
                <button
                  type="button"
                  onClick={() => {
                    setLockMode('pin');
                    setPinError('');
                    setPinStage('create');
                    setPinEntry('');
                    setFirstPin('');
                  }}
                  className={`h-9 rounded-lg text-xs font-semibold transition-colors ${
                    lockMode === 'pin'
                      ? 'bg-[var(--shush-accent)] text-[var(--shush-accent-fg)]'
                      : 'text-[var(--shush-muted)]'
                  }`}
                >
                  6-Digit PIN
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLockMode('passphrase');
                    setPinError('');
                  }}
                  className={`h-9 rounded-lg text-xs font-semibold transition-colors ${
                    lockMode === 'passphrase'
                      ? 'bg-[var(--shush-accent)] text-[var(--shush-accent-fg)]'
                      : 'text-[var(--shush-muted)]'
                  }`}
                >
                  Passphrase
                </button>
              </div>

              <button
                type="button"
                onClick={() => setFingerprintEnabled((v) => !v)}
                className="flex items-center justify-between px-4 py-3 mb-4 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)]"
              >
                <div className="flex items-center gap-3">
                  <ShushFingerprintIcon className="w-5 h-5 text-[var(--shush-accent)]" />
                  <div className="text-left">
                    <div className="text-sm font-medium">Fingerprint / Face Unlock</div>
                    <div className="text-xs text-[var(--shush-muted)]">Unlock instantly on Android</div>
                  </div>
                </div>
                <div
                  className={`w-10 h-6 rounded-full p-0.5 transition-colors ${
                    fingerprintEnabled ? 'bg-[var(--shush-accent)]' : 'bg-[var(--shush-border)]'
                  }`}
                >
                  <div
                    className={`w-5 h-5 rounded-full bg-white transition-transform ${
                      fingerprintEnabled ? 'translate-x-4' : 'translate-x-0'
                    }`}
                  />
                </div>
              </button>

              {lockMode === 'pin' ? (
                <>
                  <div className="flex items-center justify-center gap-4 my-3">
                    {[0, 1, 2, 3, 4, 5].map((idx) => (
                      <div
                        key={idx}
                        className={`w-3.5 h-3.5 rounded-full transition-all duration-150 ${
                          idx < pinEntry.length
                            ? 'bg-[var(--shush-accent)] scale-110'
                            : 'bg-[var(--shush-border)]'
                        }`}
                      />
                    ))}
                  </div>

                  <div className="h-5 text-center mb-2">
                    {pinError ? (
                      <p className="text-xs font-medium text-red-400">{pinError}</p>
                    ) : busy ? (
                      <p className="text-xs text-[var(--shush-accent)] font-medium">Securing your space…</p>
                    ) : null}
                  </div>

                  <div className="grid grid-cols-3 gap-2.5 mt-auto max-w-[280px] mx-auto w-full">
                    {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => handlePinDigit(n)}
                        className="h-13 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] text-xl font-display font-semibold tabular-nums active:scale-95 active:bg-[var(--shush-accent-soft)] transition-all"
                      >
                        {n}
                      </button>
                    ))}
                    <div />
                    <button
                      type="button"
                      onClick={() => handlePinDigit('0')}
                      className="h-13 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] text-xl font-display font-semibold tabular-nums active:scale-95 active:bg-[var(--shush-accent-soft)] transition-all"
                    >
                      0
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (busy || pinEntry.length === 0) return;
                        hapticTick(6);
                        setPinEntry((p) => p.slice(0, -1));
                      }}
                      aria-label="Backspace"
                      className="h-13 rounded-2xl flex items-center justify-center text-[var(--shush-muted)] active:scale-95 transition-all"
                    >
                      <Delete className="w-6 h-6" />
                    </button>
                  </div>
                </>
              ) : (
                <form onSubmit={handlePassphraseSubmit} className="space-y-3 mt-1 flex-1 flex flex-col">
                  <input
                    type="password"
                    value={passphraseEntry}
                    onChange={(e) => {
                      setPassphraseEntry(e.target.value);
                      setPinError('');
                    }}
                    placeholder="Enter passphrase (6+ characters)"
                    className="w-full h-12 px-4 rounded-xl bg-[var(--shush-surface)] border border-[var(--shush-border)] text-sm focus:outline-none focus:border-[var(--shush-accent)]"
                  />
                  <input
                    type="password"
                    value={passphraseConfirm}
                    onChange={(e) => {
                      setPassphraseConfirm(e.target.value);
                      setPinError('');
                    }}
                    placeholder="Confirm passphrase"
                    className="w-full h-12 px-4 rounded-xl bg-[var(--shush-surface)] border border-[var(--shush-border)] text-sm focus:outline-none focus:border-[var(--shush-accent)]"
                  />
                  {pinError && <p className="text-xs font-medium text-red-400">{pinError}</p>}
                  <div className="mt-auto space-y-2.5 pt-4">
                    <button
                      type="submit"
                      disabled={busy}
                      className="w-full h-12 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] font-display font-semibold text-sm disabled:opacity-60"
                    >
                      {busy ? 'Securing your space…' : 'Set Passphrase & Continue'}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSkipLockSetup()}
                      className="w-full h-11 rounded-xl bg-[var(--shush-surface)] border border-[var(--shush-border)] text-xs font-medium text-[var(--shush-muted)]"
                    >
                      Continue without lock screen
                    </button>
                  </div>
                </form>
              )}
            </motion.div>
          )}

          {step === 'backup' && pendingResult && (
            <motion.div
              key="backup"
              initial={{ opacity: 0, x: 18 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -18 }}
              transition={{ duration: 0.2 }}
              className="flex-1 flex flex-col"
            >
              <div className="w-12 h-12 rounded-2xl bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] flex items-center justify-center mb-4">
                <KeyRound className="w-6 h-6" />
              </div>

              <h2 className="text-xl font-display font-bold mb-1.5">Keep a recovery copy</h2>
              <p className="text-sm text-[var(--shush-muted)] leading-relaxed mb-5">
                Since everything lives on your phone, saving your recovery words or a backup file makes switching devices effortless.
              </p>

              <div className="rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] p-4 mb-4">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-sm font-semibold">12 Recovery Words</span>
                  <button
                    type="button"
                    onClick={() => setShowWords((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--shush-accent)]"
                  >
                    {showWords ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    {showWords ? 'Hide' : 'Show'}
                  </button>
                </div>

                {showWords ? (
                  <>
                    <div className="grid grid-cols-3 gap-2 mb-3">
                      {words.map((word, i) => (
                        <div
                          key={`${word}-${i}`}
                          className="px-2.5 py-2 rounded-lg bg-[var(--shush-bg)] border border-[var(--shush-border)] text-xs font-mono flex items-center gap-1.5"
                        >
                          <span className="text-[var(--shush-muted)] tabular-nums w-4">{i + 1}.</span>
                          <span className="font-medium truncate">{word}</span>
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onSecureCopy(words.join(' '), 'Recovery words');
                        setCopiedWords(true);
                        setTimeout(() => setCopiedWords(false), 2500);
                      }}
                      className="w-full h-10 rounded-xl bg-[var(--shush-elevated)] text-xs font-medium flex items-center justify-center gap-1.5"
                    >
                      {copiedWords ? (
                        <Check className="w-3.5 h-3.5 text-[var(--shush-secondary)]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedWords ? 'Copied' : 'Copy words'}
                    </button>
                  </>
                ) : (
                  <p className="text-xs text-[var(--shush-muted)]">Keep these words somewhere safe and private.</p>
                )}
              </div>

              <div className="rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] p-4 mb-6">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-sm font-semibold">Save a Backup File</div>
                    <div className="text-xs text-[var(--shush-muted)]">Locked with a password you choose</div>
                  </div>
                  {!showPassphraseInput && (
                    <button
                      type="button"
                      onClick={() => setShowPassphraseInput(true)}
                      className="h-9 px-3 rounded-lg bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Save
                    </button>
                  )}
                </div>

                {showPassphraseInput && (
                  <div className="mt-3 space-y-2.5">
                    <input
                      type="password"
                      value={backupPassphrase}
                      onChange={(e) => setBackupPassphrase(e.target.value)}
                      placeholder="Backup password (6+ characters)"
                      className="w-full h-11 px-3.5 rounded-xl bg-[var(--shush-bg)] border border-[var(--shush-border)] text-sm focus:outline-none focus:border-[var(--shush-accent)]"
                    />
                    <button
                      type="button"
                      onClick={handleExportShushBackup}
                      disabled={busy}
                      className="w-full h-11 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] text-xs font-display font-semibold flex items-center justify-center gap-2"
                    >
                      <Download className="w-4 h-4" />
                      {busy ? 'Saving...' : 'Download Backup & Enter'}
                    </button>
                  </div>
                )}
              </div>

              <div className="mt-auto">
                <button
                  type="button"
                  onClick={handleEnterApp}
                  className="w-full h-12 rounded-xl shush-brand-gradient active:scale-[0.98] text-[var(--shush-accent-fg)] font-display font-semibold text-sm transition-all shadow-md"
                >
                  {showWords ? 'Done — Open Shush' : 'I’ll do this later'}
                </button>
              </div>
            </motion.div>
          )}

          {step === 'restore-seed' && (
            <motion.div
              key="restore-seed"
              initial={{ opacity: 0, x: 18 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -18 }}
              transition={{ duration: 0.2 }}
              className="flex-1 flex flex-col"
            >
              <button
                type="button"
                onClick={() => setStep('identity')}
                className="self-start -ml-2 mb-4 w-11 h-11 rounded-full flex items-center justify-center text-[var(--shush-muted)]"
                aria-label="Back"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>

              <h2 className="text-xl font-display font-bold mb-1.5">Restore with Recovery Words</h2>
              <p className="text-xs text-[var(--shush-muted)] mb-5 leading-relaxed">
                Enter your 12 words to bring back your account and saved contacts.
              </p>

              <form onSubmit={handleRestoreFromSeed} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-[var(--shush-muted)] mb-1.5">
                    12 recovery words
                  </label>
                  <textarea
                    rows={3}
                    value={restorePhrase}
                    onChange={(e) => setRestorePhrase(e.target.value)}
                    placeholder="Enter all 12 words separated by spaces"
                    className="w-full p-3.5 rounded-xl bg-[var(--shush-surface)] border border-[var(--shush-border)] font-mono text-sm focus:outline-none focus:border-[var(--shush-accent)]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[var(--shush-muted)] mb-1.5">
                      Your name
                    </label>
                    <input
                      type="text"
                      value={restoreDisplayName}
                      onChange={(e) => setRestoreDisplayName(e.target.value)}
                      placeholder="Name"
                      className="w-full h-11 px-3.5 rounded-xl bg-[var(--shush-surface)] border border-[var(--shush-border)] text-sm focus:outline-none focus:border-[var(--shush-accent)]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--shush-muted)] mb-1.5">
                      Private code
                    </label>
                    <input
                      type="text"
                      value={restoreSpecialCode}
                      onChange={(e) => setRestoreSpecialCode(e.target.value.toUpperCase())}
                      className="w-full h-11 px-3.5 rounded-xl bg-[var(--shush-surface)] border border-[var(--shush-border)] font-mono text-sm uppercase focus:outline-none focus:border-[var(--shush-accent)]"
                    />
                  </div>
                </div>

                {restoreError && <p className="text-xs font-medium text-red-400">{restoreError}</p>}

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full h-12 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] font-display font-semibold text-sm disabled:opacity-60"
                >
                  {busy ? 'Restoring...' : 'Restore Account'}
                </button>
              </form>
            </motion.div>
          )}

          {step === 'restore-file' && (
            <motion.div
              key="restore-file"
              initial={{ opacity: 0, x: 18 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -18 }}
              transition={{ duration: 0.2 }}
              className="flex-1 flex flex-col"
            >
              <button
                type="button"
                onClick={() => setStep('identity')}
                className="self-start -ml-2 mb-4 w-11 h-11 rounded-full flex items-center justify-center text-[var(--shush-muted)]"
                aria-label="Back"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>

              <h2 className="text-xl font-display font-bold mb-1.5">Restore Backup File</h2>
              <p className="text-xs text-[var(--shush-muted)] mb-5 leading-relaxed">
                Select your saved Shush backup file to restore your profile, contacts, and chats.
              </p>

              <form onSubmit={handleDecryptBackupFile} className="space-y-4">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".shush,application/json"
                  onChange={handleFileSelected}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full py-6 px-4 rounded-2xl border-2 border-dashed border-[var(--shush-border)] bg-[var(--shush-surface)] flex flex-col items-center gap-2 hover:border-[var(--shush-accent)] transition-colors"
                >
                  <Upload className="w-6 h-6 text-[var(--shush-accent)]" />
                  <span className="text-sm font-medium">{restoreFileName || 'Choose backup file'}</span>
                </button>

                <div>
                  <label className="block text-xs font-medium text-[var(--shush-muted)] mb-1.5">
                    Backup password
                  </label>
                  <input
                    type="password"
                    value={restoreFilePass}
                    onChange={(e) => setRestoreFilePass(e.target.value)}
                    placeholder="Enter password"
                    className="w-full h-12 px-4 rounded-xl bg-[var(--shush-surface)] border border-[var(--shush-border)] text-sm focus:outline-none focus:border-[var(--shush-accent)]"
                  />
                </div>

                {restoreError && <p className="text-xs font-medium text-red-400">{restoreError}</p>}

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full h-12 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] font-display font-semibold text-sm disabled:opacity-60"
                >
                  {busy ? 'Opening backup...' : 'Restore Backup'}
                </button>
              </form>
            </motion.div>
          )}

          {step === 'restore-drive' && (
            <motion.div
              key="restore-drive"
              initial={{ opacity: 0, x: 18 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -18 }}
              transition={{ duration: 0.2 }}
              className="flex-1 flex flex-col"
            >
              <button
                type="button"
                onClick={() => setStep('identity')}
                className="self-start -ml-2 mb-4 w-11 h-11 rounded-full flex items-center justify-center text-[var(--shush-muted)]"
                aria-label="Back"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>

              <h2 className="text-xl font-display font-bold mb-1.5">Restore from Google Drive</h2>
              <p className="text-xs text-[var(--shush-muted)] mb-5 leading-relaxed">
                Sign in to your Google account to unlock your encrypted Shush backup stored privately in your Drive app folder.
              </p>

              {!driveAccessToken ? (
                <div className="space-y-4">
                  <GoogleSignInButton
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      setRestoreError('');
                      try {
                        const sess = await signInWithGoogleDrive();
                        setDriveAccessToken(sess.accessToken);
                        setDriveAccountEmail(sess.email);
                        const meta = await findDriveBackup(sess.accessToken);
                        setDriveBackupMeta(meta ? { id: meta.id, modifiedTime: meta.modifiedTime } : null);
                        if (!meta) {
                          setRestoreError('No encrypted Shush backup found on this Google account.');
                        }
                      } catch (err) {
                        setRestoreError(err instanceof Error ? err.message : 'Google sign-in canceled.');
                      } finally {
                        setBusy(false);
                      }
                    }}
                  />
                  {restoreError && <p className="text-xs font-medium text-red-400">{restoreError}</p>}
                </div>
              ) : (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!driveBackupMeta || !drivePass.trim()) {
                      setRestoreError('Enter your backup password.');
                      return;
                    }
                    setBusy(true);
                    setRestoreError('');
                    try {
                      const { vaultData, manifest } = await downloadAndDecryptDriveBackup(
                        driveAccessToken,
                        driveBackupMeta.id,
                        drivePass
                      );
                      setRestoredVaultCandidate(vaultData);
                      setPendingIdentity(vaultData.identity);
                      onNotify(`Google Drive backup ready (${manifest.contactCount} contacts).`);
                      setStep('pin');
                    } catch (err) {
                      setRestoreError(err instanceof Error ? err.message : 'Incorrect backup password.');
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="space-y-4"
                >
                  <div className="p-3.5 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] text-xs">
                    <div className="font-semibold text-[var(--shush-fg)]">{driveAccountEmail || 'Google Account'}</div>
                    <div className="text-[var(--shush-muted)] mt-0.5">
                      {driveBackupMeta
                        ? `Encrypted backup found${driveBackupMeta.modifiedTime ? ` · ${new Date(driveBackupMeta.modifiedTime).toLocaleDateString()}` : ''}`
                        : 'No Shush backup stored on this account'}
                    </div>
                  </div>

                  {driveBackupMeta && (
                    <>
                      <div>
                        <label className="block text-xs font-medium text-[var(--shush-muted)] mb-1.5">
                          Backup password
                        </label>
                        <input
                          type="password"
                          value={drivePass}
                          onChange={(e) => setDrivePass(e.target.value)}
                          placeholder="Enter your encryption password"
                          className="w-full h-12 px-4 rounded-xl bg-[var(--shush-surface)] border border-[var(--shush-border)] text-sm focus:outline-none focus:border-[var(--shush-accent)]"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={busy}
                        className="w-full h-12 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] font-display font-semibold text-sm disabled:opacity-60"
                      >
                        {busy ? 'Unlocking Drive backup...' : 'Restore from Google Drive'}
                      </button>
                    </>
                  )}

                  {restoreError && <p className="text-xs font-medium text-red-400">{restoreError}</p>}
                </form>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
};
