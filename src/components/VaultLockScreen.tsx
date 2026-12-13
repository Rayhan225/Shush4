import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Delete, RotateCcw } from 'lucide-react';
import type { BiometricPreference } from '../types/shush';
import type { DeviceSecurityCapabilities } from '../crypto/vault';
import { hapticTick } from '../transport/transportClient';
import { ShushMark } from './ShushMark';
import { ShushFaceIdIcon, ShushFingerprintIcon } from './ShushIcons';

interface VaultLockScreenProps {
  fingerprintEnabled: boolean;
  biometricPreference: BiometricPreference;
  canFingerprintQuickUnlock: boolean;
  deviceSecurityCaps?: DeviceSecurityCapabilities | null;
  onUnlockWithPin: (pin: string) => Promise<void>;
  onFingerprintUnlock: () => Promise<{ ok: boolean; userCanceled?: boolean; error?: string }>;
  onResetVault: () => void;
}

export const VaultLockScreen: React.FC<VaultLockScreenProps> = ({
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
  const [error, setError] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [bioActive, setBioActive] = useState(false);
  const [shake, setShake] = useState(false);
  const [confirmWipe, setConfirmWipe] = useState(false);
  const autoPromptedRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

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

  const attemptPin = async (candidate: string) => {
    setUnlocking(true);
    setError('');
    try {
      await onUnlockWithPin(candidate);
      if (mountedRef.current) setPin('');
    } catch {
      hapticTick([30, 50, 30]);
      if (mountedRef.current) {
        setShake(true);
        setError('Wrong PIN. Try again.');
        setTimeout(() => {
          if (mountedRef.current) {
            setShake(false);
            setPin('');
          }
        }, 380);
      }
    } finally {
      if (mountedRef.current) setUnlocking(false);
    }
  };

  const handleDigit = (d: string) => {
    if (unlocking || pin.length >= 6) return;
    hapticTick(8);
    const next = pin + d;
    setPin(next);
    setError('');
    if (next.length === 6) {
      void attemptPin(next);
    }
  };

  const triggerBiometricPrompt = useCallback(
    async (withHaptic: boolean) => {
      if (unlocking || bioActive || !canUseBiometrics) return;
      if (withHaptic) hapticTick(12);
      setBioActive(true);
      setError('');
      try {
        const res = await onFingerprintUnlock();
        if (!mountedRef.current) return;
        if (!res.ok && !res.userCanceled) {
          hapticTick([22, 40, 22]);
          setError(res.error || 'Use your 6-digit PIN to unlock.');
        }
      } catch {
        if (mountedRef.current) {
          setError('Use your 6-digit PIN to unlock.');
        }
      } finally {
        if (mountedRef.current) setBioActive(false);
      }
    },
    [unlocking, bioActive, canUseBiometrics, onFingerprintUnlock]
  );

  // Immediately and automatically invoke Android BiometricPrompt / Face ID on mount or app resume
  useEffect(() => {
    if (!canUseBiometrics) return;
    if (!autoPromptedRef.current) {
      autoPromptedRef.current = true;
      const timer = setTimeout(() => {
        void triggerBiometricPrompt(false);
      }, 90);
      return () => clearTimeout(timer);
    }
  }, [canUseBiometrics, triggerBiometricPrompt]);

  useEffect(() => {
    if (!canUseBiometrics) return;
    const onVis = () => {
      if (document.visibilityState === 'visible' && !bioActive && !unlocking) {
        void triggerBiometricPrompt(false);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [canUseBiometrics, bioActive, unlocking, triggerBiometricPrompt]);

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
          {bioActive
            ? `Verifying ${biometricNoun.toLowerCase()}…`
            : canUseBiometrics
              ? `Enter PIN or tap ${biometricNoun.toLowerCase()}`
              : 'Enter your 6-digit PIN'}
        </p>
      </div>

      {/* Direct PIN Pad (with instant Biometric trigger in bottom-left slot) */}
      <div className="flex-1 flex flex-col justify-center">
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

        <div className="h-5 text-center mb-5">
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
              onClick={() => handleDigit(n)}
              className="h-14 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] text-xl font-display font-semibold tabular-nums active:scale-95 active:bg-[var(--shush-accent-soft)] transition-all"
            >
              {n}
            </button>
          ))}

          {canUseBiometrics ? (
            <button
              type="button"
              onClick={() => void triggerBiometricPrompt(true)}
              disabled={bioActive || unlocking}
              aria-label={`Unlock with ${biometricNoun}`}
              className="h-14 rounded-2xl bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] border border-[var(--shush-accent)]/35 flex items-center justify-center active:scale-95 transition-all disabled:opacity-60"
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
            onClick={() => handleDigit('0')}
            className="h-14 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] text-xl font-display font-semibold tabular-nums active:scale-95 active:bg-[var(--shush-accent-soft)] transition-all"
          >
            0
          </button>

          <button
            type="button"
            onClick={() => {
              if (unlocking || pin.length === 0) return;
              hapticTick(6);
              setPin((p) => p.slice(0, -1));
            }}
            aria-label="Backspace"
            className="h-14 rounded-2xl flex items-center justify-center text-[var(--shush-muted)] active:scale-95 transition-all"
          >
            <Delete className="w-6 h-6" />
          </button>
        </div>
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
            Forgot PIN? Reset app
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
