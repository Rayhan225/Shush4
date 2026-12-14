import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Delete, Eye, EyeOff, Lock, RotateCcw, ShieldAlert } from 'lucide-react';
import type { BiometricPreference, LockMode } from '../types/shush';
import {
  getVaultLockoutState,
  recordFailedUnlockAttempt,
  type DeviceSecurityCapabilities,
} from '../crypto/vault';
import { hapticTick } from '../transport/transportClient';
import { ShushMark } from './ShushMark';
import { ShushFaceIdIcon, ShushFingerprintIcon } from './ShushIcons';

interface VaultLockScreenProps {
  lockMode?: LockMode;
  fingerprintEnabled: boolean;
  biometricPreference: BiometricPreference;
  canFingerprintQuickUnlock: boolean;
  deviceSecurityCaps?: DeviceSecurityCapabilities | null;
  onUnlockWithPin: (pin: string) => Promise<void>;
  onFingerprintUnlock: () => Promise<{ ok: boolean; userCanceled?: boolean; error?: string }>;
  onResetVault: () => void;
}

export const VaultLockScreen: React.FC<VaultLockScreenProps> = ({
  lockMode = 'pin',
  fingerprintEnabled,
  biometricPreference,
  canFingerprintQuickUnlock,
  deviceSecurityCaps,
  onUnlockWithPin,
  onFingerprintUnlock,
  onResetVault,
}) => {
  const canUseBiometrics =
    fingerprintEnabled && biometricPreference !== 'pin-only' && canFingerprintQuickUnlock;

  const [pin, setPin] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [error, setError] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [bioActive, setBioActive] = useState(false);
  const [shake, setShake] = useState(false);
  const [confirmWipe, setConfirmWipe] = useState(false);

  // Persistent Progressive Lockout Cooldown & Auto-Wipe warning state
  const [lockoutState, setLockoutState] = useState(() => getVaultLockoutState());
  const autoPromptedRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (lockoutState.lockoutRemainingSec <= 0) return;
    const id = setInterval(() => {
      const next = getVaultLockoutState();
      setLockoutState(next);
    }, 1000);
    return () => clearInterval(id);
  }, [lockoutState.lockoutRemainingSec]);

  const isLockedOut = lockoutState.lockoutRemainingSec > 0;

  const isFacePreferred =
    biometricPreference === 'face' ||
    (biometricPreference === 'auto' &&
      Boolean(deviceSecurityCaps?.hasFace) &&
      !deviceSecurityCaps?.hasFingerprint);

  const biometricNoun =
    biometricPreference === 'face'
      ? 'Face Unlock'
      : biometricPreference === 'fingerprint'
        ? 'Fingerprint'
        : deviceSecurityCaps?.biometricEnrolled
          ? deviceSecurityCaps.hasFace && deviceSecurityCaps.hasFingerprint
            ? 'Fingerprint or Face'
            : deviceSecurityCaps.hasFace
              ? 'Face Unlock'
              : 'Fingerprint'
          : deviceSecurityCaps?.deviceSecure
            ? 'Device Lock'
            : 'Biometrics';

  const attemptSecret = useCallback(
    async (candidate: string) => {
      if (isLockedOut || unlocking) return;
      setUnlocking(true);
      setError('');
      try {
        await onUnlockWithPin(candidate);
        if (mountedRef.current) {
          setPin('');
          setPassphrase('');
          setLockoutState(getVaultLockoutState());
        }
      } catch {
        hapticTick([30, 50, 30]);
        const failInfo = await recordFailedUnlockAttempt();
        if (!mountedRef.current) return;
        if (failInfo.wiped) {
          onResetVault();
          return;
        }
        setLockoutState({
          failedAttempts: failInfo.failedAttempts,
          maxFailedAttempts: failInfo.maxFailedAttempts,
          lockoutRemainingSec: failInfo.lockoutRemainingSec,
        });
        setShake(true);
        const remainingBeforeWipe =
          failInfo.maxFailedAttempts > 0
            ? Math.max(0, failInfo.maxFailedAttempts - failInfo.failedAttempts)
            : null;
        if (failInfo.lockoutRemainingSec > 0) {
          setError(`Too many attempts. Try again in ${failInfo.lockoutRemainingSec}s.`);
        } else if (remainingBeforeWipe !== null && remainingBeforeWipe <= 3) {
          setError(
            `Wrong ${lockMode === 'passphrase' ? 'passphrase' : 'PIN'}. ${remainingBeforeWipe} attempt${
              remainingBeforeWipe === 1 ? '' : 's'
            } before auto-wipe.`
          );
        } else {
          setError(lockMode === 'passphrase' ? 'Wrong passphrase. Try again.' : 'Wrong PIN. Try again.');
        }
        setTimeout(() => {
          if (mountedRef.current) {
            setShake(false);
            setPin('');
          }
        }, 380);
      } finally {
        if (mountedRef.current) setUnlocking(false);
      }
    },
    [isLockedOut, unlocking, onUnlockWithPin, onResetVault, lockMode]
  );

  const handleDigit = useCallback(
    (d: string) => {
      if (unlocking || isLockedOut || pin.length >= 6) return;
      hapticTick(8);
      const next = pin + d;
      setPin(next);
      setError('');
      if (next.length === 6) {
        void attemptSecret(next);
      }
    },
    [unlocking, isLockedOut, pin, attemptSecret]
  );

  // Physical keyboard support for PIN mode
  useEffect(() => {
    if (lockMode !== 'pin') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isLockedOut || unlocking) return;
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        handleDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        setPin((p) => p.slice(0, -1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lockMode, isLockedOut, unlocking, handleDigit]);

  const triggerBiometricPrompt = useCallback(
    async (withHaptic: boolean) => {
      if (unlocking || bioActive || !canUseBiometrics || isLockedOut) return;
      if (withHaptic) hapticTick(12);
      setBioActive(true);
      setError('');
      try {
        const res = await onFingerprintUnlock();
        if (!mountedRef.current) return;
        if (!res.ok && !res.userCanceled) {
          hapticTick([22, 40, 22]);
          setError(
            res.error ||
              (lockMode === 'passphrase'
                ? 'Use your passphrase to unlock.'
                : 'Use your 6-digit PIN to unlock.')
          );
        }
      } catch {
        if (mountedRef.current) {
          setError(
            lockMode === 'passphrase'
              ? 'Use your passphrase to unlock.'
              : 'Use your 6-digit PIN to unlock.'
          );
        }
      } finally {
        if (mountedRef.current) setBioActive(false);
      }
    },
    [unlocking, bioActive, canUseBiometrics, isLockedOut, onFingerprintUnlock, lockMode]
  );

  useEffect(() => {
    if (!canUseBiometrics || isLockedOut) return;
    if (!autoPromptedRef.current) {
      autoPromptedRef.current = true;
      const timer = setTimeout(() => {
        void triggerBiometricPrompt(false);
      }, 90);
      return () => clearTimeout(timer);
    }
  }, [canUseBiometrics, isLockedOut, triggerBiometricPrompt]);

  useEffect(() => {
    if (!canUseBiometrics || isLockedOut) return;
    const onVis = () => {
      if (document.visibilityState === 'visible' && !bioActive && !unlocking) {
        void triggerBiometricPrompt(false);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [canUseBiometrics, isLockedOut, bioActive, unlocking, triggerBiometricPrompt]);

  const formatCountdown = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return m > 0 ? `${m}:${String(s).padStart(2, '0')}` : `${s}s`;
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      className="absolute inset-0 z-50 flex flex-col justify-between gap-4 overflow-y-auto no-scrollbar px-6 pt-[calc(2rem+env(safe-area-inset-top))] pb-[calc(1.25rem+env(safe-area-inset-bottom))] bg-[var(--shush-bg)]/98 backdrop-blur-2xl text-[var(--shush-fg)]"
    >
      {/* Top Brand Header */}
      <div className="text-center shrink-0">
        <div className="flex justify-center mb-3">
          <ShushMark className="w-14 h-14 drop-shadow-[0_10px_24px_rgba(0,0,0,0.45)]" />
        </div>
        <h1 className="text-xl font-display font-bold tracking-tight">Shush</h1>
        <p className="text-xs text-[var(--shush-muted)] mt-1">
          {isLockedOut
            ? `Locked temporarily · retry in ${formatCountdown(lockoutState.lockoutRemainingSec)}`
            : bioActive
              ? `Verifying ${biometricNoun.toLowerCase()}…`
              : lockMode === 'passphrase'
                ? canUseBiometrics
                  ? `Enter passphrase or tap ${biometricNoun.toLowerCase()}`
                  : 'Enter your passphrase'
                : canUseBiometrics
                  ? `Enter PIN or tap ${biometricNoun.toLowerCase()}`
                  : 'Enter your 6-digit PIN'}
        </p>
      </div>

      {/* Cooldown Banner */}
      {isLockedOut && (
        <div className="mx-auto max-w-[300px] w-full px-4 py-3 rounded-2xl bg-red-500/12 border border-red-500/30 flex items-center gap-3 text-left">
          <ShieldAlert className="w-5 h-5 text-red-400 shrink-0" />
          <div className="text-xs">
            <div className="font-semibold text-red-300">Unlock paused</div>
            <div className="text-[var(--shush-muted)] mt-0.5 tabular-nums">
              Wait {formatCountdown(lockoutState.lockoutRemainingSec)} before trying again.
            </div>
          </div>
        </div>
      )}

      {/* Unlock Input Body */}
      <div className="flex-1 flex flex-col justify-center">
        {lockMode === 'passphrase' ? (
          <motion.form
            animate={shake ? { x: [-8, 8, -6, 6, 0] } : { x: 0 }}
            transition={{ duration: 0.3 }}
            onSubmit={(e) => {
              e.preventDefault();
              if (passphrase.trim()) void attemptSecret(passphrase.trim());
            }}
            className="w-full max-w-[300px] mx-auto space-y-3"
          >
            <div className="relative">
              <input
                type={showPass ? 'text' : 'password'}
                value={passphrase}
                disabled={isLockedOut || unlocking}
                onChange={(e) => {
                  setPassphrase(e.target.value);
                  setError('');
                }}
                autoFocus
                placeholder="Enter vault passphrase"
                className="w-full h-12 pl-4 pr-12 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] text-sm focus:outline-none focus:border-[var(--shush-accent)] disabled:opacity-50"
              />
              <button
                type="button"
                onClick={() => setShowPass((v) => !v)}
                aria-label={showPass ? 'Hide passphrase' : 'Show passphrase'}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-xl flex items-center justify-center text-[var(--shush-muted)]"
              >
                {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>

            <div className="min-h-[20px] text-center">
              {error ? (
                <p className="text-xs font-medium text-red-400">{error}</p>
              ) : unlocking || bioActive ? (
                <p className="text-xs font-medium text-[var(--shush-accent)]">Unlocking…</p>
              ) : null}
            </div>

            <button
              type="submit"
              disabled={isLockedOut || unlocking || !passphrase.trim()}
              className="w-full h-12 rounded-2xl shush-brand-gradient text-[var(--shush-accent-fg)] font-display font-semibold text-sm flex items-center justify-center gap-2 disabled:opacity-50 active:scale-[0.98] transition-all"
            >
              <Lock className="w-4 h-4" />
              <span>Unlock Shush</span>
            </button>

            {canUseBiometrics && (
              <button
                type="button"
                disabled={isLockedOut || bioActive || unlocking}
                onClick={() => void triggerBiometricPrompt(true)}
                className="w-full h-12 rounded-2xl bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] border border-[var(--shush-accent)]/35 font-medium text-sm flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {isFacePreferred ? (
                  <ShushFaceIdIcon className="w-5 h-5" />
                ) : (
                  <ShushFingerprintIcon className="w-5 h-5" />
                )}
                <span>Use {biometricNoun}</span>
              </button>
            )}
          </motion.form>
        ) : (
          <>
            {/* PIN Dots */}
            <motion.div
              animate={shake ? { x: [-8, 8, -6, 6, 0] } : { x: 0 }}
              transition={{ duration: 0.3 }}
              className="flex items-center justify-center gap-4 mb-3"
            >
              {[0, 1, 2, 3, 4, 5].map((idx) => (
                <div
                  key={idx}
                  className={`w-3.5 h-3.5 rounded-full transition-all duration-150 ${
                    idx < pin.length
                      ? error
                        ? 'bg-red-500'
                        : 'bg-[var(--shush-accent)] scale-110'
                      : 'bg-[var(--shush-border)]'
                  }`}
                />
              ))}
            </motion.div>

            <div className="min-h-[20px] text-center mb-5 px-2">
              {error ? (
                <p className="text-xs font-medium text-red-400">{error}</p>
              ) : unlocking || bioActive ? (
                <p className="text-xs font-medium text-[var(--shush-accent)]">Unlocking…</p>
              ) : null}
            </div>

            {/* Keypad */}
            <div className="w-full max-w-[276px] mx-auto grid grid-cols-3 gap-3">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((n) => (
                <button
                  key={n}
                  type="button"
                  disabled={isLockedOut || unlocking}
                  onClick={() => handleDigit(n)}
                  className="h-14 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] text-xl font-display font-semibold tabular-nums active:scale-95 active:bg-[var(--shush-accent-soft)] transition-all disabled:opacity-40"
                >
                  {n}
                </button>
              ))}

              {canUseBiometrics ? (
                <button
                  type="button"
                  onClick={() => void triggerBiometricPrompt(true)}
                  disabled={bioActive || unlocking || isLockedOut}
                  aria-label={`Unlock with ${biometricNoun}`}
                  className="h-14 rounded-2xl bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] border border-[var(--shush-accent)]/35 flex items-center justify-center active:scale-95 transition-all disabled:opacity-50"
                >
                  {isFacePreferred ? (
                    <ShushFaceIdIcon className="w-6 h-6" />
                  ) : (
                    <ShushFingerprintIcon className="w-6 h-6" />
                  )}
                </button>
              ) : (
                <div />
              )}

              <button
                type="button"
                disabled={isLockedOut || unlocking}
                onClick={() => handleDigit('0')}
                className="h-14 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] text-xl font-display font-semibold tabular-nums active:scale-95 active:bg-[var(--shush-accent-soft)] transition-all disabled:opacity-40"
              >
                0
              </button>

              <button
                type="button"
                disabled={isLockedOut || unlocking}
                onClick={() => {
                  if (unlocking || pin.length === 0) return;
                  hapticTick(6);
                  setPin((p) => p.slice(0, -1));
                }}
                aria-label="Backspace"
                className="h-14 rounded-2xl flex items-center justify-center text-[var(--shush-muted)] active:scale-95 transition-all disabled:opacity-40"
              >
                <Delete className="w-6 h-6" />
              </button>
            </div>
          </>
        )}
      </div>

      {/* Subtle Reset Option */}
      <div className="text-center shrink-0 pt-2">
        {!confirmWipe ? (
          <button
            type="button"
            onClick={() => setConfirmWipe(true)}
            className="min-h-[44px] px-3 text-xs text-[var(--shush-muted)] hover:text-red-400 transition-colors inline-flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Forgot {lockMode === 'passphrase' ? 'passphrase' : 'PIN'}? Reset app
          </button>
        ) : (
          <div className="flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={onResetVault}
              className="px-3.5 py-2 rounded-lg bg-red-500 text-white text-xs font-semibold"
            >
              Confirm Reset
            </button>
            <button
              type="button"
              onClick={() => setConfirmWipe(false)}
              className="px-3.5 py-2 rounded-lg bg-[var(--shush-elevated)] text-xs font-medium"
            >
              Cancel
            </button>
          </div>
        )}
      </div>
    </motion.div>
  );
};
