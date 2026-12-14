import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  MicOff,
  Volume2,
  Volume1,
  VideoOff,
  PhoneOff,
  Minimize2,
  Maximize2,
  SwitchCamera,
  Lock,
  WifiOff,
  RefreshCw,
} from 'lucide-react';
import type {
  ActiveCallSession,
  CallNetworkQuality,
  CallQualityPreset,
  Contact,
} from '../types/shush';
import { getContactDisplayName } from '../data/seedData';
import { Avatar } from './Avatar';
import { hapticTick } from '../transport/transportClient';
import { ShushCallsIcon, ShushMicIcon, ShushVideoIcon } from './ShushIcons';

interface CallOverlayProps {
  call: ActiveCallSession;
  contact: Contact;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  dragContainerRef: React.RefObject<HTMLDivElement | null>;
  onToggleMute: () => void;
  onToggleSpeaker: () => void;
  onToggleVideo: () => void;
  onFlipCamera?: () => void;
  onTogglePiP: () => void;
  onChangeQualityPreset?: (preset: CallQualityPreset) => void;
  onAcceptIncoming?: () => void;
  onAcceptIncomingAudioOnly?: () => void;
  onDeclineIncoming?: () => void;
  onAcceptVideoUpgrade?: () => void;
  onDismissVideoUpgrade?: () => void;
  onEndCall: () => void;
}

function formatTimer(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function getEndReasonLabel(reason?: ActiveCallSession['endReason']): string {
  switch (reason) {
    case 'declined':
      return 'Call declined';
    case 'busy':
      return 'On another call';
    case 'no-answer':
      return 'No answer';
    case 'unavailable':
      return 'Unavailable';
    case 'failed':
      return 'Connection lost';
    default:
      return 'Call ended';
  }
}

const SignalBars: React.FC<{ quality: CallNetworkQuality }> = ({ quality }) => {
  const activeCount =
    quality === 'excellent' ? 3 : quality === 'good' ? 3 : quality === 'fair' ? 2 : 1;
  const barColor =
    quality === 'poor'
      ? 'bg-rose-400'
      : quality === 'fair'
        ? 'bg-amber-400'
        : 'bg-emerald-400';

  return (
    <span
      className="inline-flex items-end gap-[2px] h-3"
      aria-label={`Signal quality: ${quality}`}
      title={`Signal: ${quality}`}
    >
      <span className={`w-[3px] h-1.5 rounded-full ${activeCount >= 1 ? barColor : 'bg-white/25'}`} />
      <span className={`w-[3px] h-2.5 rounded-full ${activeCount >= 2 ? barColor : 'bg-white/25'}`} />
      <span className={`w-[3px] h-3 rounded-full ${activeCount >= 3 ? barColor : 'bg-white/25'}`} />
    </span>
  );
};

export const CallOverlay: React.FC<CallOverlayProps> = ({
  call,
  contact,
  localStream,
  remoteStream,
  dragContainerRef,
  onToggleMute,
  onToggleSpeaker,
  onToggleVideo,
  onFlipCamera,
  onTogglePiP,
  onChangeQualityPreset,
  onAcceptIncoming,
  onAcceptIncomingAudioOnly,
  onDeclineIncoming,
  onAcceptVideoUpgrade,
  onDismissVideoUpgrade,
  onEndCall,
}) => {
  const displayName = getContactDisplayName(contact);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [audioPlayBlocked, setAudioPlayBlocked] = useState(false);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const attachedAudioTrackIdsRef = useRef<string>('');
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Elapsed timer persists cleanly across brief reconnecting states (never resets to 00:00)
  useEffect(() => {
    const baseTime = call.connectedAt || call.startedAt;
    if (call.state !== 'connected' && call.state !== 'reconnecting') {
      if (call.state !== 'ended') setElapsedSec(0);
      return;
    }
    const sync = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - baseTime) / 1000)));
    sync();
    const t = setInterval(sync, 500);
    return () => clearInterval(t);
  }, [call.state, call.connectedAt, call.startedAt]);

  // Independent remote vs local video availability
  const hasRemoteVideo = useMemo(() => {
    if (!remoteStream) return false;
    if (call.isRemoteVideoEnabled === false) return false;
    return remoteStream.getVideoTracks().some((t) => t.readyState === 'live');
  }, [remoteStream, call.isRemoteVideoEnabled]);

  const hasLocalVideo = useMemo(() => {
    if (!localStream || !call.isVideoEnabled || call.voiceFirstFallback) return false;
    return localStream.getVideoTracks().some((t) => t.readyState === 'live' && t.enabled);
  }, [localStream, call.isVideoEnabled, call.voiceFirstFallback]);

  // WhatsApp-style full-screen self-camera preview while ringing/connecting an outgoing video call
  const showFullScreenLocalPreview =
    !hasRemoteVideo &&
    hasLocalVideo &&
    call.mode === 'video' &&
    call.state !== 'ended';

  // Bind persistent remote audio stream ONLY when audio track IDs actually change (zero glitches on PiP/video toggle!)
  useEffect(() => {
    const audioEl = remoteAudioRef.current;
    if (!audioEl) return;
    const audioTracks = remoteStream?.getAudioTracks().filter((t) => t.readyState !== 'ended') || [];
    const trackSig = audioTracks.map((t) => t.id).join(',');

    if (audioTracks.length === 0) {
      if (attachedAudioTrackIdsRef.current !== '') {
        attachedAudioTrackIdsRef.current = '';
        audioEl.srcObject = null;
      }
      return;
    }

    if (attachedAudioTrackIdsRef.current !== trackSig) {
      attachedAudioTrackIdsRef.current = trackSig;
      audioEl.srcObject = new MediaStream(audioTracks);
    }

    audioEl.muted = false;
    audioEl.volume = call.isSpeakerOn ? 1.0 : 0.72;
    void audioEl
      .play()
      .then(() => setAudioPlayBlocked(false))
      .catch(() => setAudioPlayBlocked(true));
  }, [remoteStream, call.isSpeakerOn, call.state]);

  // Bind remote video stream cleanly
  useEffect(() => {
    const videoEl = remoteVideoRef.current;
    if (!videoEl || !remoteStream || !hasRemoteVideo) return;
    if (videoEl.srcObject !== remoteStream) {
      videoEl.srcObject = remoteStream;
    }
    void videoEl.play().catch(() => {});
  }, [remoteStream, hasRemoteVideo, call.isPiP, call.state]);

  // Bind local camera preview cleanly
  useEffect(() => {
    const videoEl = localVideoRef.current;
    if (!videoEl || !localStream || !hasLocalVideo) return;
    if (videoEl.srcObject !== localStream) {
      videoEl.srcObject = localStream;
    }
    void videoEl.play().catch(() => {});
  }, [localStream, hasLocalVideo, showFullScreenLocalPreview, call.isPiP, call.facingMode, call.state]);

  const resumePlaybackIfNeeded = () => {
    if (remoteAudioRef.current && remoteAudioRef.current.paused && remoteStream) {
      void remoteAudioRef.current
        .play()
        .then(() => setAudioPlayBlocked(false))
        .catch(() => {});
    }
    if (remoteVideoRef.current && remoteVideoRef.current.paused && remoteStream) {
      void remoteVideoRef.current.play().catch(() => {});
    }
  };

  // Auto-hide controls during active full-screen video calls (tap anywhere to reveal)
  useEffect(() => {
    if (call.isPiP || !hasRemoteVideo || call.state !== 'connected') {
      setControlsVisible(true);
      return;
    }
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    if (controlsVisible) {
      hideTimerRef.current = setTimeout(() => setControlsVisible(false), 4500);
    }
    return () => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    };
  }, [controlsVisible, call.isPiP, hasRemoteVideo, call.state]);

  const statusText = useMemo(() => {
    switch (call.state) {
      case 'calling':
        return 'Calling…';
      case 'ringing':
        return call.direction === 'incoming'
          ? call.mode === 'video'
            ? 'Incoming video call'
            : 'Incoming voice call'
          : 'Ringing…';
      case 'connecting':
        return 'Connecting…';
      case 'reconnecting':
        return 'Reconnecting…';
      case 'ended':
        return getEndReasonLabel(call.endReason);
      case 'connected':
        return formatTimer(elapsedSec);
    }
  }, [call.state, call.direction, call.mode, call.endReason, elapsedSec]);

  const isMirroredLocal = call.facingMode !== 'environment';
  const isIncomingRinging = call.direction === 'incoming' && call.state === 'ringing';
  const isRingingOrCalling =
    call.state === 'calling' || call.state === 'ringing' || call.state === 'connecting';

  return (
    <>
      {/* Persistent hidden remote audio element — NEVER unmounts on PiP or video toggles */}
      <audio ref={remoteAudioRef} autoPlay playsInline className="sr-only" />

      {call.isPiP ? (
        <motion.div
          drag
          dragConstraints={dragContainerRef}
          dragElastic={0.08}
          initial={{ scale: 0.85, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.85, opacity: 0 }}
          onClick={resumePlaybackIfNeeded}
          className="absolute top-16 right-3 z-40 w-36 h-48 rounded-2xl overflow-hidden bg-[#0C1624] border border-white/15 shadow-2xl cursor-grab active:cursor-grabbing flex flex-col justify-between select-none"
        >
          <div className="absolute inset-0">
            {hasRemoteVideo ? (
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover"
              />
            ) : contact.avatarUrl ? (
              <img
                src={contact.avatarUrl}
                alt={displayName}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover opacity-80"
              />
            ) : (
              <div className="w-full h-full bg-[#132338] flex items-center justify-center text-white font-display font-bold text-xl">
                {contact.initials}
              </div>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-black/50" />
          </div>

          <div className="relative z-10 p-2 flex items-center justify-between gap-1">
            <span
              className={`text-[10px] font-mono tabular-nums font-semibold truncate ${
                call.state === 'reconnecting' ? 'text-amber-300' : 'text-emerald-300'
              }`}
            >
              {call.state === 'connected'
                ? formatTimer(elapsedSec)
                : call.state === 'reconnecting'
                  ? 'Reconnecting'
                  : statusText}
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                hapticTick(8);
                onTogglePiP();
              }}
              aria-label="Expand call"
              className="w-8 h-8 rounded-full bg-black/55 backdrop-blur-md text-white flex items-center justify-center shrink-0 active:scale-95 transition-transform"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="relative z-10 p-2 flex items-center justify-between gap-1">
            <span className="text-[11px] font-medium text-white truncate">
              {displayName.split(' ')[0]}
            </span>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  hapticTick(8);
                  onToggleMute();
                }}
                aria-label={call.isMuted ? 'Unmute' : 'Mute'}
                className={`w-8 h-8 rounded-full flex items-center justify-center ${
                  call.isMuted ? 'bg-white text-[#09121E]' : 'bg-black/50 text-white'
                }`}
              >
                {call.isMuted ? <MicOff className="w-3.5 h-3.5" /> : <ShushMicIcon className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  hapticTick(14);
                  onEndCall();
                }}
                aria-label="End call"
                className="w-8 h-8 rounded-full bg-red-500 text-white flex items-center justify-center"
              >
                <PhoneOff className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </motion.div>
      ) : (
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 20 }}
          transition={{ duration: 0.18 }}
          onClick={() => {
            resumePlaybackIfNeeded();
            if (hasRemoteVideo && call.state === 'connected') {
              setControlsVisible((v) => !v);
            }
          }}
          className="absolute inset-0 z-40 bg-[#07111A] text-white flex flex-col justify-between overflow-hidden select-none"
        >
          {/* Video or Atmospheric Background Layer */}
          <div className="absolute inset-0">
            {hasRemoteVideo ? (
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover"
              />
            ) : showFullScreenLocalPreview ? (
              <video
                ref={localVideoRef}
                autoPlay
                playsInline
                muted
                className={`w-full h-full object-cover ${isMirroredLocal ? 'scale-x-[-1]' : ''}`}
              />
            ) : (
              <div className="w-full h-full bg-gradient-to-b from-[#0D2B2A] via-[#091722] to-[#060C14]" />
            )}
            <div
              className={`absolute inset-0 ${
                hasRemoteVideo
                  ? 'bg-gradient-to-b from-black/60 via-transparent to-black/80'
                  : showFullScreenLocalPreview
                    ? 'bg-gradient-to-b from-black/70 via-black/35 to-black/80'
                    : 'bg-gradient-to-b from-black/35 via-transparent to-black/65'
              }`}
            />
          </div>

          {/* Top Bar */}
          <motion.div
            initial={false}
            animate={{ opacity: controlsVisible || !hasRemoteVideo ? 1 : 0 }}
            transition={{ duration: 0.18 }}
            onClick={(e) => e.stopPropagation()}
            className="relative z-20 px-4 pt-[calc(1rem+env(safe-area-inset-top))] pb-2 flex items-center justify-between gap-2"
          >
            {call.state !== 'ended' ? (
              <button
                type="button"
                onClick={() => {
                  hapticTick(8);
                  onTogglePiP();
                }}
                aria-label="Minimize call"
                className="w-11 h-11 rounded-full bg-black/35 backdrop-blur-md border border-white/15 flex items-center justify-center text-white active:scale-95 transition-transform shrink-0"
              >
                <Minimize2 className="w-5 h-5" />
              </button>
            ) : (
              <div className="w-11" />
            )}

            <div className="flex flex-col items-center min-w-0">
              <div className="inline-flex items-center gap-1.5 text-xs font-medium text-white/85">
                <Lock className="w-3 h-3 text-emerald-400 shrink-0" />
                <span className="truncate">End-to-end encrypted</span>
                {(call.state === 'connected' || call.state === 'reconnecting') && call.networkQuality && (
                  <>
                    <span aria-hidden="true" className="text-white/40">·</span>
                    <SignalBars quality={call.networkQuality} />
                  </>
                )}
              </div>
              {call.voiceFirstFallback && call.state === 'connected' && (
                <span className="text-[11px] text-amber-300 mt-0.5">
                  Low connection · Keeping voice clear
                </span>
              )}
              {call.state === 'connected' && onChangeQualityPreset && (
                <div className="mt-2 inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-black/45 backdrop-blur-md border border-white/15">
                  {(['auto', 'hd', 'saver'] as CallQualityPreset[]).map((preset) => {
                    const active = (call.qualityPreset || 'auto') === preset;
                    const label = preset === 'auto' ? 'Auto' : preset === 'hd' ? 'HD' : 'Saver';
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          hapticTick(6);
                          onChangeQualityPreset(preset);
                        }}
                        className={`min-h-[28px] px-2.5 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors ${
                          active
                            ? 'bg-white text-[#09121E] font-semibold'
                            : 'text-white/75 hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {hasLocalVideo && onFlipCamera && call.state !== 'ended' ? (
              <button
                type="button"
                onClick={() => {
                  hapticTick(8);
                  onFlipCamera();
                }}
                aria-label="Flip camera"
                className="w-11 h-11 rounded-full bg-black/35 backdrop-blur-md border border-white/15 flex items-center justify-center text-white active:scale-95 transition-transform shrink-0"
              >
                <SwitchCamera className="w-5 h-5" />
              </button>
            ) : (
              <div className="w-11" />
            )}
          </motion.div>

          {/* Tap-to-unmute audio recovery notice if browser autoplay policy blocked remote audio */}
          {audioPlayBlocked && call.state === 'connected' && (
            <div className="relative z-30 px-4 flex justify-center">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  resumePlaybackIfNeeded();
                }}
                className="px-4 py-2 rounded-xl bg-amber-500/90 text-[#09121E] text-xs font-semibold shadow-lg"
              >
                Tap to enable call audio
              </button>
            </div>
          )}

          {/* Reconnecting Banner (WhatsApp-style calm in-call banner while ICE restarts) */}
          <AnimatePresence>
            {call.state === 'reconnecting' && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className="relative z-20 px-4 flex justify-center"
              >
                <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-2xl bg-black/60 backdrop-blur-md border border-amber-400/35 text-amber-200 text-xs font-medium">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span>Reconnecting… keeping your call active</span>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Center Peer Identity (shown for voice calls, ringing, ended, or when remote camera is off) */}
          {!hasRemoteVideo && (
            <div className="relative z-10 flex flex-col items-center text-center px-6 my-auto">
              <div className="relative flex items-center justify-center">
                {isRingingOrCalling && (
                  <>
                    <motion.span
                      animate={{ scale: [1, 1.38], opacity: [0.38, 0] }}
                      transition={{ duration: 1.8, repeat: Infinity, ease: 'easeOut' }}
                      className="absolute inset-0 rounded-full border-2 border-emerald-400/60 pointer-events-none"
                    />
                    <motion.span
                      animate={{ scale: [1, 1.62], opacity: [0.24, 0] }}
                      transition={{ duration: 1.8, repeat: Infinity, ease: 'easeOut', delay: 0.55 }}
                      className="absolute inset-0 rounded-full border border-emerald-300/40 pointer-events-none"
                    />
                  </>
                )}
                <Avatar
                  name={displayName}
                  initials={contact.initials}
                  avatarUrl={contact.avatarUrl}
                  accentTone={contact.accentTone}
                  size="xl"
                />
              </div>

              <h2 className="font-display text-[26px] font-bold mt-5 tracking-tight drop-shadow">
                {displayName}
              </h2>

              <p
                className={`text-sm font-mono tabular-nums mt-1.5 drop-shadow ${
                  call.state === 'reconnecting'
                    ? 'text-amber-300'
                    : call.state === 'ended'
                      ? 'text-rose-300'
                      : 'text-emerald-300'
                }`}
              >
                {call.state === 'reconnecting'
                  ? `Reconnecting… · ${formatTimer(elapsedSec)}`
                  : statusText}
              </p>

              {/* Remote mute / camera off clarity */}
              {call.state === 'connected' && (
                <div className="mt-2.5 flex items-center justify-center gap-2 text-xs text-white/75">
                  {call.isRemoteMuted && (
                    <span className="inline-flex items-center gap-1">
                      <MicOff className="w-3.5 h-3.5 text-rose-300" />
                      Muted
                    </span>
                  )}
                  {call.isRemoteMuted && call.mode === 'video' && call.isRemoteVideoEnabled === false && (
                    <span aria-hidden="true">·</span>
                  )}
                  {call.mode === 'video' && call.isRemoteVideoEnabled === false && (
                    <span className="inline-flex items-center gap-1">
                      <VideoOff className="w-3.5 h-3.5 text-white/65" />
                      Camera off
                    </span>
                  )}
                </div>
              )}

              {call.audioOnlyFallback && call.state !== 'ended' && (
                <p className="text-xs text-white/65 mt-2">Audio-only mode (camera unavailable)</p>
              )}
            </div>
          )}

          {/* Active Video Call Overlay Identity (Bottom-left subtle scrim label) */}
          {hasRemoteVideo && (
            <div className="relative z-10 px-5 mt-auto mb-3 pointer-events-none">
              <div className="flex items-center gap-2">
                <span className="font-display font-bold text-lg drop-shadow">{displayName}</span>
                {call.isRemoteMuted && (
                  <span className="inline-flex items-center gap-1 text-xs text-rose-300 drop-shadow">
                    <MicOff className="w-3.5 h-3.5" />
                    Muted
                  </span>
                )}
              </div>
              <div
                className={`text-xs font-mono tabular-nums drop-shadow flex items-center gap-1.5 ${
                  call.state === 'reconnecting' ? 'text-amber-300' : 'text-emerald-300'
                }`}
              >
                {call.state === 'reconnecting' && <WifiOff className="w-3 h-3" />}
                <span>
                  {call.state === 'reconnecting'
                    ? `Reconnecting… · ${formatTimer(elapsedSec)}`
                    : statusText}
                </span>
              </div>
            </div>
          )}

          {/* Draggable Local Camera PiP during active 2-way video call */}
          {hasRemoteVideo && hasLocalVideo && call.state !== 'ended' && (
            <motion.div
              drag
              dragConstraints={dragContainerRef}
              dragElastic={0.08}
              className="absolute right-4 bottom-32 z-20 w-26 h-38 rounded-2xl overflow-hidden bg-[#0E1B2B] border border-white/25 shadow-2xl cursor-grab active:cursor-grabbing"
            >
              <video
                ref={localVideoRef}
                autoPlay
                playsInline
                muted
                className={`w-full h-full object-cover ${isMirroredLocal ? 'scale-x-[-1]' : ''}`}
              />
            </motion.div>
          )}

          {/* WhatsApp-style Mid-Call Video Upgrade Prompt */}
          <AnimatePresence>
            {call.videoUpgradePending === 'incoming' && call.state === 'connected' && (
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 12 }}
                onClick={(e) => e.stopPropagation()}
                className="relative z-30 mx-4 mb-3 p-3.5 rounded-2xl bg-[#10202E]/95 backdrop-blur-xl border border-white/15 shadow-2xl flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white truncate">
                    {displayName} turned on video
                  </div>
                  <div className="text-[11px] text-white/70">Turn on your camera too?</div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={onDismissVideoUpgrade}
                    className="h-9 px-3 rounded-xl bg-white/10 text-white text-xs font-medium whitespace-nowrap"
                  >
                    Audio only
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      hapticTick(10);
                      onAcceptVideoUpgrade?.();
                    }}
                    className="h-9 px-3 rounded-xl bg-emerald-500 text-[#041817] text-xs font-semibold whitespace-nowrap"
                  >
                    Turn on
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Bottom Controls */}
          <motion.div
            initial={false}
            animate={{
              opacity: call.state === 'ended' ? 0.5 : controlsVisible || !hasRemoteVideo ? 1 : 0,
              y: controlsVisible || !hasRemoteVideo ? 0 : 28,
            }}
            transition={{ duration: 0.18 }}
            onClick={(e) => e.stopPropagation()}
            className={`relative z-20 px-5 pb-[calc(1.75rem+env(safe-area-inset-bottom))] pt-2 ${
              controlsVisible || !hasRemoteVideo ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
          >
            {isIncomingRinging && onAcceptIncoming ? (
              <div className="flex flex-col items-center gap-4">
                <div className="flex items-center justify-center gap-16">
                  <div className="flex flex-col items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        hapticTick(18);
                        (onDeclineIncoming || onEndCall)();
                      }}
                      className="w-16 h-16 rounded-full bg-red-500 hover:bg-red-400 text-white flex items-center justify-center shadow-xl active:scale-95 transition-transform"
                      aria-label="Decline call"
                    >
                      <PhoneOff className="w-7 h-7" />
                    </button>
                    <span className="text-xs font-medium text-white/80">Decline</span>
                  </div>

                  <div className="flex flex-col items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        hapticTick(18);
                        onAcceptIncoming();
                      }}
                      className="w-16 h-16 rounded-full bg-emerald-500 hover:bg-emerald-400 text-[#031B15] flex items-center justify-center shadow-xl active:scale-95 transition-transform"
                      aria-label="Accept call"
                    >
                      {call.mode === 'video' ? (
                        <ShushVideoIcon className="w-7 h-7" />
                      ) : (
                        <ShushCallsIcon className="w-7 h-7" />
                      )}
                    </button>
                    <span className="text-xs font-medium text-white/80">Accept</span>
                  </div>
                </div>

                {call.mode === 'video' && onAcceptIncomingAudioOnly && (
                  <button
                    type="button"
                    onClick={() => {
                      hapticTick(12);
                      onAcceptIncomingAudioOnly();
                    }}
                    className="h-10 px-4 rounded-xl bg-white/12 hover:bg-white/18 backdrop-blur-md text-xs font-medium text-white/90 active:scale-95 transition-all"
                  >
                    Accept with audio only
                  </button>
                )}
              </div>
            ) : call.state === 'ended' ? (
              <div className="h-16" />
            ) : (
              <div className="mx-auto max-w-[356px] px-4 py-3 rounded-3xl bg-[#0D1A26]/85 backdrop-blur-xl border border-white/15 flex items-center justify-between gap-2 shadow-2xl">
                <button
                  type="button"
                  onClick={() => {
                    hapticTick(8);
                    onToggleSpeaker();
                  }}
                  aria-label={call.isSpeakerOn ? 'Turn off speaker' : 'Turn on speaker'}
                  className={`w-12 h-12 rounded-full flex items-center justify-center transition-colors active:scale-95 ${
                    call.isSpeakerOn ? 'bg-white text-[#09121E]' : 'bg-white/12 text-white'
                  }`}
                >
                  {call.isSpeakerOn ? <Volume2 className="w-5 h-5" /> : <Volume1 className="w-5 h-5" />}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    hapticTick(8);
                    onToggleVideo();
                  }}
                  aria-label={call.isVideoEnabled ? 'Turn off video' : 'Turn on video'}
                  className={`w-12 h-12 rounded-full flex items-center justify-center transition-colors active:scale-95 ${
                    call.isVideoEnabled && !call.voiceFirstFallback
                      ? 'bg-white text-[#09121E]'
                      : 'bg-white/12 text-white'
                  }`}
                >
                  {call.isVideoEnabled && !call.voiceFirstFallback ? (
                    <ShushVideoIcon className="w-5 h-5" />
                  ) : (
                    <VideoOff className="w-5 h-5" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    hapticTick(8);
                    onToggleMute();
                  }}
                  aria-label={call.isMuted ? 'Unmute microphone' : 'Mute microphone'}
                  className={`w-12 h-12 rounded-full flex items-center justify-center transition-colors active:scale-95 ${
                    call.isMuted ? 'bg-white text-[#09121E]' : 'bg-white/12 text-white'
                  }`}
                >
                  {call.isMuted ? <MicOff className="w-5 h-5" /> : <ShushMicIcon className="w-5 h-5" />}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    hapticTick(18);
                    onEndCall();
                  }}
                  aria-label="End call"
                  className="w-12 h-12 rounded-full bg-red-500 hover:bg-red-400 text-white flex items-center justify-center shadow-lg active:scale-95 transition-transform"
                >
                  <PhoneOff className="w-5 h-5" />
                </button>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </>
  );
};
