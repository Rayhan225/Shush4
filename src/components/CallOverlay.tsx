import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  MicOff,
  Volume2,
  VolumeX,
  VideoOff,
  PhoneOff,
  Minimize2,
  Maximize2,
  SwitchCamera,
  Lock,
} from 'lucide-react';
import type { ActiveCallSession, Contact } from '../types/shush';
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
  onAcceptIncoming?: () => void;
  onEndCall: () => void;
}

function formatTimer(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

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
  onAcceptIncoming,
  onEndCall,
}) => {
  const [elapsedSec, setElapsedSec] = useState(0);
  const [controlsVisible, setControlsVisible] = useState(true);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (call.state !== 'connected') {
      setElapsedSec(0);
      return;
    }
    const t = setInterval(() => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - call.startedAt) / 1000)));
    }, 500);
    return () => clearInterval(t);
  }, [call.state, call.startedAt]);

  const hasRemoteVideo = Boolean(
    remoteStream && remoteStream.getVideoTracks().length > 0 && call.isVideoEnabled && !call.voiceFirstFallback
  );

  useEffect(() => {
    if (localVideoRef.current && localStream) {
      localVideoRef.current.srcObject = localStream;
      void localVideoRef.current.play().catch(() => {});
    }
  }, [localStream, call.isPiP, call.isVideoEnabled, call.voiceFirstFallback, call.state]);

  useEffect(() => {
    if (remoteVideoRef.current && remoteStream) {
      remoteVideoRef.current.srcObject = remoteStream;
      void remoteVideoRef.current.play().catch(() => {});
    }
    if (remoteAudioRef.current && remoteStream) {
      remoteAudioRef.current.srcObject = remoteStream;
      remoteAudioRef.current.muted = false;
      remoteAudioRef.current.volume = call.isSpeakerOn ? 1.0 : 0.72;
      void remoteAudioRef.current.play().catch(() => {});
    }
  }, [remoteStream, hasRemoteVideo, call.isPiP, call.isSpeakerOn, call.isVideoEnabled, call.voiceFirstFallback, call.state]);

  const resumePlaybackIfNeeded = () => {
    if (remoteAudioRef.current && remoteAudioRef.current.paused && remoteStream) {
      void remoteAudioRef.current.play().catch(() => {});
    }
    if (remoteVideoRef.current && remoteVideoRef.current.paused && remoteStream) {
      void remoteVideoRef.current.play().catch(() => {});
    }
  };

  useEffect(() => {
    if (call.isPiP || !call.isVideoEnabled || call.state !== 'connected') {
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
  }, [controlsVisible, call.isPiP, call.isVideoEnabled, call.state]);

  if (call.isPiP) {
    return (
      <motion.div
        drag
        dragConstraints={dragContainerRef}
        dragElastic={0.08}
        initial={{ scale: 0.85, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.85, opacity: 0 }}
        className="absolute top-16 right-3 z-40 w-32 h-44 rounded-2xl overflow-hidden bg-[var(--shush-surface)] border border-white/15 shadow-2xl cursor-grab active:cursor-grabbing flex flex-col justify-between"
      >
        <audio ref={remoteAudioRef} autoPlay playsInline className="sr-only" />
        <div className="absolute inset-0">
          {hasRemoteVideo ? (
            <video ref={remoteVideoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
          ) : contact.avatarUrl ? (
            <img
              src={contact.avatarUrl}
              alt={contact.displayName}
              className="w-full h-full object-cover opacity-80"
            />
          ) : (
            <div className="w-full h-full bg-[var(--shush-elevated)] flex items-center justify-center text-white font-display font-bold text-xl">
              {contact.initials}
            </div>
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-black/40" />
        </div>

        <div className="relative z-10 p-2 flex items-center justify-between">
          <span className="text-[10px] font-mono tabular-nums text-[var(--shush-secondary)] font-semibold">
            {call.state === 'connected' ? formatTimer(elapsedSec) : 'Calling'}
          </span>
          <button
            type="button"
            onClick={onTogglePiP}
            aria-label="Expand call"
            className="w-7 h-7 rounded-full bg-black/50 backdrop-blur-md text-white flex items-center justify-center"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="relative z-10 p-2 flex items-center justify-between gap-1">
          <span className="text-[11px] font-medium text-white truncate">{contact.displayName.split(' ')[0]}</span>
          <button
            type="button"
            onClick={onEndCall}
            aria-label="End call"
            className="w-7 h-7 rounded-full bg-red-500 text-white flex items-center justify-center shrink-0"
          >
            <PhoneOff className="w-3.5 h-3.5" />
          </button>
        </div>
      </motion.div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 20 }}
      transition={{ duration: 0.2 }}
      onClick={() => {
        resumePlaybackIfNeeded();
        setControlsVisible((v) => !v);
      }}
      className="absolute inset-0 z-40 bg-[#09121E] text-white flex flex-col justify-between overflow-hidden select-none"
    >
      <audio ref={remoteAudioRef} autoPlay playsInline className="sr-only" />

      <div className="absolute inset-0">
        {hasRemoteVideo ? (
          <video ref={remoteVideoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
        ) : (
          <div className="w-full h-full bg-gradient-to-br from-[#0E3F4B] via-[#0B1C30] to-[#1A143A]" />
        )}
        <div className="absolute inset-0 bg-gradient-to-b from-black/55 via-transparent to-black/75" />
      </div>

      {/* Top Bar */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative z-10 px-4 pt-[calc(1rem+env(safe-area-inset-top))] pb-2 flex items-center justify-between"
      >
        <button
          type="button"
          onClick={() => {
            hapticTick(8);
            onTogglePiP();
          }}
          aria-label="Minimize call"
          className="w-11 h-11 rounded-full bg-white/10 backdrop-blur-md border border-white/15 flex items-center justify-center text-white active:scale-95 transition-transform"
        >
          <Minimize2 className="w-5 h-5" />
        </button>

        <span className="text-xs font-medium text-white/80 inline-flex items-center gap-1.5">
          <Lock className="w-3 h-3 text-[var(--shush-secondary)]" />
          {call.voiceFirstFallback
            ? 'Keeping voice clear'
            : call.mode === 'video'
              ? 'End-to-end encrypted'
              : 'End-to-end encrypted'}
        </span>

        {call.isVideoEnabled && !call.voiceFirstFallback && onFlipCamera ? (
          <button
            type="button"
            onClick={() => {
              hapticTick(8);
              onFlipCamera();
            }}
            aria-label="Flip camera"
            className="w-11 h-11 rounded-full bg-white/10 backdrop-blur-md border border-white/15 flex items-center justify-center text-white active:scale-95 transition-transform"
          >
            <SwitchCamera className="w-5 h-5" />
          </button>
        ) : (
          <div className="w-11" />
        )}
      </div>

      {/* Center Peer Identity */}
      {!hasRemoteVideo && (
        <div className="relative z-10 flex flex-col items-center text-center px-6 -mt-8">
          <Avatar
            name={contact.displayName}
            initials={contact.initials}
            avatarUrl={contact.avatarUrl}
            accentTone={contact.accentTone}
            size="xl"
          />
          <h2 className="font-display text-2xl font-bold mt-4 tracking-tight">{contact.displayName}</h2>
          <p className="text-sm font-mono tabular-nums text-[var(--shush-accent)] mt-1">
            {call.state === 'ringing'
              ? call.direction === 'incoming'
                ? `Incoming ${call.mode} call...`
                : 'Ringing...'
              : call.state === 'connecting'
                ? 'Connecting...'
                : formatTimer(elapsedSec)}
          </p>
        </div>
      )}

      {hasRemoteVideo && call.state === 'connected' && (
        <div className="relative z-10 px-5 mt-auto mb-4 pointer-events-none">
          <div className="font-display font-bold text-lg drop-shadow">{contact.displayName}</div>
          <div className="text-xs font-mono tabular-nums text-[var(--shush-secondary)] drop-shadow">
            {formatTimer(elapsedSec)}
          </div>
        </div>
      )}

      {/* Local Camera Preview */}
      {call.isVideoEnabled && !call.voiceFirstFallback && localStream && (
        <div className="absolute right-4 bottom-32 z-20 w-24 h-34 rounded-2xl overflow-hidden bg-[#101D2E] border border-white/20 shadow-xl">
          <video ref={localVideoRef} autoPlay playsInline muted className="w-full h-full object-cover scale-x-[-1]" />
        </div>
      )}

      {/* Floating Glassmorphic Bottom Controls */}
      <motion.div
        initial={false}
        animate={{ opacity: controlsVisible ? 1 : 0, y: controlsVisible ? 0 : 28 }}
        transition={{ duration: 0.2 }}
        onClick={(e) => e.stopPropagation()}
        className={`relative z-20 px-5 pb-[calc(1.75rem+env(safe-area-inset-bottom))] pt-2 ${controlsVisible ? 'pointer-events-auto' : 'pointer-events-none'}`}
      >
        {call.direction === 'incoming' && call.state === 'ringing' && onAcceptIncoming ? (
          <div className="flex items-center justify-center gap-12">
            <button
              type="button"
              onClick={onEndCall}
              className="w-16 h-16 rounded-full bg-red-500 hover:bg-red-400 text-white flex items-center justify-center shadow-lg active:scale-95 transition-transform"
              aria-label="Decline"
            >
              <PhoneOff className="w-7 h-7" />
            </button>
            <button
              type="button"
              onClick={() => {
                hapticTick(16);
                onAcceptIncoming();
              }}
              className="w-16 h-16 rounded-full bg-[var(--shush-secondary)] text-[#041817] flex items-center justify-center shadow-lg active:scale-95 transition-transform"
              aria-label="Accept"
            >
              <ShushCallsIcon className="w-7 h-7" />
            </button>
          </div>
        ) : (
          <div className="mx-auto max-w-[340px] px-4 py-3 rounded-3xl bg-white/12 backdrop-blur-xl border border-white/15 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                hapticTick(8);
                onToggleSpeaker();
              }}
              aria-label={call.isSpeakerOn ? 'Switch to standard audio' : 'Speakerphone'}
              className={`w-12 h-12 rounded-full flex items-center justify-center transition-colors ${
                call.isSpeakerOn ? 'bg-white text-[#09121E]' : 'bg-white/10 text-white'
              }`}
            >
              {call.isSpeakerOn ? <Volume2 className="w-5 h-5" /> : <VolumeX className="w-5 h-5" />}
            </button>

            <button
              type="button"
              onClick={() => {
                hapticTick(8);
                onToggleVideo();
              }}
              aria-label={call.isVideoEnabled ? 'Turn off video' : 'Turn on video'}
              className={`w-12 h-12 rounded-full flex items-center justify-center transition-colors ${
                call.isVideoEnabled ? 'shush-brand-gradient text-[var(--shush-accent-fg)]' : 'bg-white/10 text-white'
              }`}
            >
              {call.isVideoEnabled ? <ShushVideoIcon className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
            </button>

            <button
              type="button"
              onClick={() => {
                hapticTick(8);
                onToggleMute();
              }}
              aria-label={call.isMuted ? 'Unmute' : 'Mute'}
              className={`w-12 h-12 rounded-full flex items-center justify-center transition-colors ${
                call.isMuted ? 'bg-white text-[#09121E]' : 'bg-white/10 text-white'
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
              className="w-12 h-12 rounded-full bg-red-500 hover:bg-red-400 text-white flex items-center justify-center active:scale-95 transition-transform"
            >
              <PhoneOff className="w-5 h-5" />
            </button>
          </div>
        )}
      </motion.div>
    </motion.div>
  );
};
