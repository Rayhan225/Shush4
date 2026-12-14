import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import QRCode from 'qrcode';
import { X, Copy, Check, QrCode, Volume2, ImagePlus, RefreshCw } from 'lucide-react';
import type { UserIdentity } from '../types/shush';
import { parseHandle } from '../crypto/vault';
import {
  ShushAcousticIcon,
  ShushMomentsIcon,
  ShushShareIcon,
  ShushUserAddIcon,
} from './ShushIcons';
import { emitAcousticInviteToken, startAcousticInviteListener } from '../transport/acousticPairing';
import { getPublicShareOrigin } from '../config/relayEndpoint';
import { useBackHandler } from '../utils/backNavigation';

interface AddContactModalProps {
  identity: UserIdentity;
  initialInviteCode?: string;
  batterySaver: boolean;
  onClose: () => void;
  onAddContactByHandle: (displayName: string, username: string, specialCode: string) => Promise<void>;
  onRotateInviteCode?: () => Promise<void>;
  onSecureCopy: (text: string, label: string) => void;
  onShareInvite: (handle: string, label?: string) => void;
}

export const AddContactModal: React.FC<AddContactModalProps> = ({
  identity,
  initialInviteCode,
  batterySaver,
  onClose,
  onAddContactByHandle,
  onRotateInviteCode,
  onSecureCopy,
  onShareInvite,
}) => {
  const [activeSection, setActiveSection] = useState<'add' | 'invite'>(
    initialInviteCode ? 'add' : 'add'
  );
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [rotatingCode, setRotatingCode] = useState(false);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [inputMode, setInputMode] = useState<'code' | 'scanner' | 'sound'>('code');
  const [handleInput, setHandleInput] = useState(initialInviteCode || '');
  const [aliasInput, setAliasInput] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const qrGalleryInputRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraPausedIdle, setCameraPausedIdle] = useState(false);
  const [cameraError, setCameraError] = useState('');

  // Nearby Acoustic Handshake state
  const [soundMode, setSoundMode] = useState<'idle' | 'sending' | 'listening'>('idle');
  const [soundStatus, setSoundStatus] = useState('');
  const acousticStopRef = useRef<(() => void) | null>(null);

  const stopQrCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraActive(false);
  }, []);

  const stopAcoustic = useCallback(() => {
    acousticStopRef.current?.();
    acousticStopRef.current = null;
    setSoundMode('idle');
  }, []);

  useBackHandler(true, 85, () => {
    stopQrCamera();
    stopAcoustic();
    onClose();
  });

  useEffect(() => {
    const inviteUri = `${getPublicShareOrigin()}/?invite=${encodeURIComponent(identity.handle)}`;
    QRCode.toDataURL(inviteUri, {
      width: 196,
      margin: 1,
      color: {
        dark: '#09121E',
        light: '#FFFFFF',
      },
    })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''));
  }, [identity.handle]);

  // Strict Auto-Closing QR Camera Scanner (releases immediately on hide, switch, close, or idle)
  useEffect(() => {
    if (activeSection !== 'add' || inputMode !== 'scanner' || cameraPausedIdle) {
      stopQrCamera();
      return;
    }
    let scanTimer: ReturnType<typeof setInterval> | null = null;
    let cancelled = false;
    const idleTimer = setTimeout(() => {
      if (!cancelled) {
        stopQrCamera();
        setCameraPausedIdle(true);
      }
    }, batterySaver ? 22_000 : 40_000);

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        stopQrCamera();
        setCameraPausedIdle(true);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then((s) => {
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = s;
        if (videoRef.current) {
          videoRef.current.srcObject = s;
          setCameraActive(true);
          setCameraError('');
        }

        const BarcodeDetectorCtor = (
          window as unknown as {
            BarcodeDetector?: new (opts: { formats: string[] }) => {
              detect: (src: HTMLVideoElement) => Promise<{ rawValue?: string }[]>;
            };
          }
        ).BarcodeDetector;

        if (BarcodeDetectorCtor) {
          const detector = new BarcodeDetectorCtor({ formats: ['qr_code'] });
          scanTimer = setInterval(async () => {
            if (!videoRef.current || videoRef.current.readyState < 2) return;
            try {
              const codes = await detector.detect(videoRef.current);
              for (const c of codes) {
                const parsed = parseHandle(c.rawValue || '');
                if (parsed) {
                  stopQrCamera();
                  setHandleInput(`${parsed.username}#${parsed.specialCode}`);
                  setInputMode('code');
                  break;
                }
              }
            } catch {
              // Keep scanning
            }
          }, 550);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCameraError('Allow camera access to scan a QR code, or paste their invite code instead.');
        }
      });

    return () => {
      cancelled = true;
      clearTimeout(idleTimer);
      if (scanTimer) clearInterval(scanTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      stopQrCamera();
    };
  }, [activeSection, inputMode, cameraPausedIdle, batterySaver, stopQrCamera]);

  // Auto-stop acoustic mic/speaker on tab switch, hide, or unmount
  useEffect(() => {
    if (activeSection !== 'add' || inputMode !== 'sound') {
      stopAcoustic();
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') stopAcoustic();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      stopAcoustic();
    };
  }, [activeSection, inputMode, stopAcoustic]);

  const handleEmitSoundInvite = async () => {
    stopAcoustic();
    setSoundMode('sending');
    setSoundStatus('Playing quiet proximity tone...');
    try {
      const stop = await emitAcousticInviteToken(identity.handle);
      acousticStopRef.current = stop;
      setTimeout(() => {
        setSoundMode((m) => (m === 'sending' ? 'idle' : m));
        setSoundStatus('Tone finished. Tap again to resend.');
      }, 3600);
    } catch {
      setSoundMode('idle');
      setSoundStatus('Could not play proximity tone on this device.');
    }
  };

  const handleListenSoundInvite = async () => {
    stopAcoustic();
    setSoundMode('listening');
    setSoundStatus('Listening for a nearby friend...');
    const timeout = setTimeout(() => {
      stopAcoustic();
      setSoundStatus('Stopped listening to save battery. Tap to try again.');
    }, 20_000);

    const stop = await startAcousticInviteListener(
      (decoded) => {
        clearTimeout(timeout);
        const parsed = parseHandle(decoded);
        stopAcoustic();
        if (parsed) {
          setHandleInput(`${parsed.username}#${parsed.specialCode}`);
          setSoundStatus(`Received ${parsed.username}#${parsed.specialCode}`);
          setInputMode('code');
        } else {
          setSoundStatus('Heard a signal, please try once more closer together.');
        }
      },
      (err) => {
        clearTimeout(timeout);
        setSoundMode('idle');
        setSoundStatus(err);
      }
    );
    acousticStopRef.current = () => {
      clearTimeout(timeout);
      stop();
    };
  };

  const handleCopyCode = () => {
    onSecureCopy(identity.handle, 'Your invite');
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const parsed = parseHandle(handleInput);
    if (!parsed) {
      setError('Enter a valid invite like alex#7K4M9 or paste an invite link.');
      return;
    }
    if (`${parsed.username.toLowerCase()}#${parsed.specialCode}` === identity.handle.toLowerCase()) {
      setError('That is your own invite code.');
      return;
    }
    setBusy(true);
    try {
      const label = aliasInput.trim() || parsed.username.replace(/[._-]/g, ' ');
      const capitalized = label.replace(/\b\w/g, (c) => c.toUpperCase());
      await onAddContactByHandle(capitalized, parsed.username, parsed.specialCode);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="absolute inset-0 z-40 bg-[var(--shush-bg)] flex flex-col"
    >
      <header className="min-h-[56px] px-4 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-3 flex items-center justify-between border-b border-[var(--shush-border)] shrink-0">
        <span className="font-display font-bold text-base">Add &amp; Share</span>
        <button
          type="button"
          onClick={() => {
            stopQrCamera();
            stopAcoustic();
            onClose();
          }}
          aria-label="Close"
          className="w-11 h-11 rounded-full flex items-center justify-center text-[var(--shush-muted)] hover:bg-[var(--shush-surface)] active:scale-95 transition-all"
        >
          <X className="w-5 h-5" />
        </button>
      </header>

      {/* Top 2-Tab Switcher: Add Contact | My Invite */}
      <div className="px-5 pt-3 pb-1 shrink-0">
        <div className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)]">
          <button
            type="button"
            onClick={() => setActiveSection('add')}
            className={`h-10 rounded-xl text-xs font-display font-semibold flex items-center justify-center gap-1.5 transition-colors ${
              activeSection === 'add'
                ? 'bg-[var(--shush-accent)] text-[var(--shush-accent-fg)]'
                : 'text-[var(--shush-muted)]'
            }`}
          >
            <ShushUserAddIcon className="w-4 h-4" />
            Add Contact
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('invite')}
            className={`h-10 rounded-xl text-xs font-display font-semibold flex items-center justify-center gap-1.5 transition-colors ${
              activeSection === 'invite'
                ? 'bg-[var(--shush-accent)] text-[var(--shush-accent-fg)]'
                : 'text-[var(--shush-muted)]'
            }`}
          >
            <QrCode className="w-4 h-4" />
            My Invite
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto no-scrollbar px-5 pt-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] space-y-5">
        {activeSection === 'invite' ? (
        /* Share Your Invite */
        <section className="rounded-3xl bg-[var(--shush-surface)] border border-[var(--shush-border)] p-5 flex flex-col items-center text-center">
          <div className="text-xs font-medium text-[var(--shush-muted)] mb-3">Your private invite</div>

          <div className="p-3 rounded-2xl bg-white shadow-sm mb-3.5">
            {qrDataUrl ? (
              <img src={qrDataUrl} alt="Your Shush QR" className="w-44 h-44 block" />
            ) : (
              <div className="w-44 h-44 flex items-center justify-center text-slate-400">
                <QrCode className="w-12 h-12" />
              </div>
            )}
          </div>

          <div className="font-mono text-base font-semibold tracking-wide mb-4">{identity.handle}</div>

          <div className="grid grid-cols-2 gap-2.5 w-full">
            <button
              type="button"
              onClick={handleCopyCode}
              className="h-11 rounded-xl bg-[var(--shush-elevated)] font-display font-semibold text-xs flex items-center justify-center gap-2 active:scale-95 transition-transform"
            >
              {copied ? (
                <Check className="w-4 h-4 text-[var(--shush-secondary)]" />
              ) : (
                <Copy className="w-4 h-4 text-[var(--shush-accent)]" />
              )}
              {copied ? 'Copied' : 'Copy Code'}
            </button>
            <button
              type="button"
              onClick={() => onShareInvite(identity.handle, identity.displayName)}
              className="h-11 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] font-display font-semibold text-xs flex items-center justify-center gap-2 active:scale-95 transition-transform"
            >
              <ShushShareIcon className="w-4 h-4" />
              Share Link
            </button>
          </div>

          {onRotateInviteCode && (
            <div className="mt-3 w-full">
              {!confirmRotate ? (
                <button
                  type="button"
                  disabled={rotatingCode}
                  onClick={() => setConfirmRotate(true)}
                  className="w-full h-10 rounded-xl text-xs font-medium text-[var(--shush-muted)] hover:text-[var(--shush-accent)] flex items-center justify-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${rotatingCode ? 'animate-spin' : ''}`} />
                  <span>Rotate / Reset Invite Code</span>
                </button>
              ) : (
                <div className="p-3 rounded-2xl bg-[var(--shush-bg)] border border-[var(--shush-border)] space-y-2 text-center">
                  <p className="text-[11px] text-[var(--shush-muted)] leading-relaxed">
                    Generate a fresh invite code? Old invite links will stop working; existing contacts stay updated automatically.
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={rotatingCode}
                      onClick={async () => {
                        setRotatingCode(true);
                        try {
                          await onRotateInviteCode();
                        } finally {
                          setRotatingCode(false);
                          setConfirmRotate(false);
                        }
                      }}
                      className="h-10 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] text-xs font-semibold"
                    >
                      {rotatingCode ? 'Rotating…' : 'Confirm Reset'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmRotate(false)}
                      className="h-10 rounded-xl bg-[var(--shush-elevated)] text-xs font-medium"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
        ) : (
        /* Add Someone (Code / QR / Nearby Sound) */
        <section className="rounded-3xl bg-[var(--shush-surface)] border border-[var(--shush-border)] p-5">
          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[var(--shush-bg)] mb-4">
            <button
              type="button"
              onClick={() => setInputMode('code')}
              className={`h-9 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 transition-colors ${
                inputMode === 'code'
                  ? 'bg-[var(--shush-elevated)] text-[var(--shush-fg)]'
                  : 'text-[var(--shush-muted)]'
              }`}
            >
              <ShushUserAddIcon className="w-3.5 h-3.5" />
              Code
            </button>
            <button
              type="button"
              onClick={() => {
                setCameraPausedIdle(false);
                setInputMode('scanner');
              }}
              className={`h-9 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 transition-colors ${
                inputMode === 'scanner'
                  ? 'bg-[var(--shush-elevated)] text-[var(--shush-fg)]'
                  : 'text-[var(--shush-muted)]'
              }`}
            >
              <ShushMomentsIcon className="w-3.5 h-3.5" />
              QR
            </button>
            <button
              type="button"
              onClick={() => setInputMode('sound')}
              className={`h-9 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 transition-colors ${
                inputMode === 'sound'
                  ? 'bg-[var(--shush-elevated)] text-[var(--shush-fg)]'
                  : 'text-[var(--shush-muted)]'
              }`}
            >
              <ShushAcousticIcon className="w-3.5 h-3.5" />
              Nearby
            </button>
          </div>

          {inputMode === 'code' && (
            <form onSubmit={handleSubmit} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[var(--shush-muted)] mb-1">
                  Invite code or link
                </label>
                <input
                  type="text"
                  value={handleInput}
                  onChange={(e) => setHandleInput(e.target.value)}
                  placeholder="name#CODE"
                  className="w-full h-11 px-3.5 rounded-xl bg-[var(--shush-bg)] border border-[var(--shush-border)] font-mono text-sm focus:outline-none focus:border-[var(--shush-accent)]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[var(--shush-muted)] mb-1">
                  Name (updates automatically once connected)
                </label>
                <input
                  type="text"
                  value={aliasInput}
                  onChange={(e) => setAliasInput(e.target.value)}
                  placeholder="Optional nickname"
                  className="w-full h-11 px-3.5 rounded-xl bg-[var(--shush-bg)] border border-[var(--shush-border)] text-sm focus:outline-none focus:border-[var(--shush-accent)]"
                />
              </div>

              {error && <p className="text-xs font-medium text-red-400">{error}</p>}

              <button
                type="submit"
                disabled={busy}
                className="w-full h-11 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] font-display font-semibold text-xs flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
              >
                <ShushUserAddIcon className="w-4 h-4" />
                {busy ? 'Adding...' : 'Add Contact'}
              </button>
            </form>
          )}

          {inputMode === 'scanner' && (
            <div className="space-y-3">
              <div className="relative h-48 rounded-2xl overflow-hidden bg-black flex items-center justify-center">
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className={`w-full h-full object-cover ${cameraActive ? 'opacity-100' : 'opacity-0'}`}
                />
                {(!cameraActive || cameraPausedIdle) && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center px-6 text-center text-white/75">
                    <ShushMomentsIcon className="w-7 h-7 mb-2 opacity-65" />
                    <p className="text-xs leading-relaxed mb-3">
                      {cameraPausedIdle
                        ? 'Camera paused to save battery.'
                        : cameraError || 'Opening camera...'}
                    </p>
                    {cameraPausedIdle && (
                      <button
                        type="button"
                        onClick={() => setCameraPausedIdle(false)}
                        className="h-9 px-4 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] text-xs font-semibold"
                      >
                        Resume Scanner
                      </button>
                    )}
                  </div>
                )}
                {cameraActive && !cameraPausedIdle && (
                  <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
                    <div className="w-32 h-32 rounded-2xl border-2 border-[var(--shush-accent)] shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
                  </div>
                )}
              </div>
              <input
                ref={qrGalleryInputRef}
                type="file"
                accept="image/*"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  setCameraError('');
                  try {
                    const BarcodeDetectorCtor = (
                      window as unknown as {
                        BarcodeDetector?: new (opts: { formats: string[] }) => {
                          detect: (src: ImageBitmap | HTMLImageElement) => Promise<{ rawValue?: string }[]>;
                        };
                      }
                    ).BarcodeDetector;
                    if (!BarcodeDetectorCtor) {
                      setCameraError('QR photo scan is not supported on this browser — paste the code instead.');
                      return;
                    }
                    const bitmap = await createImageBitmap(file);
                    const detector = new BarcodeDetectorCtor({ formats: ['qr_code'] });
                    const codes = await detector.detect(bitmap);
                    bitmap.close();
                    const found = codes.map((c) => parseHandle(c.rawValue || '')).find(Boolean);
                    if (found) {
                      stopQrCamera();
                      setHandleInput(`${found.username}#${found.specialCode}`);
                      setInputMode('code');
                    } else {
                      setCameraError('No valid Shush QR code found in that image.');
                    }
                  } catch {
                    setCameraError('Could not scan QR from that image. Try pasting their invite code.');
                  }
                }}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => qrGalleryInputRef.current?.click()}
                className="w-full h-11 rounded-xl bg-[var(--shush-elevated)] text-xs font-semibold flex items-center justify-center gap-2 active:scale-95 transition-transform"
              >
                <ImagePlus className="w-4 h-4 text-[var(--shush-accent)]" />
                <span>Scan QR from Gallery</span>
              </button>
              <p className="text-xs text-center text-[var(--shush-muted)]">
                Point your camera at a friend&apos;s Shush QR code or choose a screenshot from Gallery.
              </p>
            </div>
          )}

          {inputMode === 'sound' && (
            <div className="space-y-4 text-center py-2">
              <div className="w-14 h-14 rounded-2xl bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] flex items-center justify-center mx-auto">
                <ShushAcousticIcon className="w-7 h-7" />
              </div>
              <div>
                <div className="text-sm font-semibold mb-1">In-Room Proximity Pairing</div>
                <p className="text-xs text-[var(--shush-muted)] leading-relaxed">
                  Exchange invites with someone right next to you using a quiet sound signal — works even with no internet.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() =>
                    soundMode === 'sending' ? stopAcoustic() : void handleEmitSoundInvite()
                  }
                  className={`h-11 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 active:scale-95 transition-transform ${
                    soundMode === 'sending'
                      ? 'shush-brand-gradient text-[var(--shush-accent-fg)]'
                      : 'bg-[var(--shush-elevated)] text-[var(--shush-fg)]'
                  }`}
                >
                  <Volume2 className="w-4 h-4" />
                  {soundMode === 'sending' ? 'Playing...' : 'Send Tone'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    soundMode === 'listening' ? stopAcoustic() : void handleListenSoundInvite()
                  }
                  className={`h-11 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 active:scale-95 transition-transform ${
                    soundMode === 'listening'
                      ? 'shush-brand-gradient text-[var(--shush-accent-fg)]'
                      : 'bg-[var(--shush-accent-soft)] text-[var(--shush-accent)]'
                  }`}
                >
                  <ShushAcousticIcon className="w-4 h-4" />
                  {soundMode === 'listening' ? 'Stop' : 'Listen'}
                </button>
              </div>
              {soundStatus && <p className="text-xs text-[var(--shush-muted)]">{soundStatus}</p>}
            </div>
          )}
        </section>
        )}
      </div>
    </motion.div>
  );
};
