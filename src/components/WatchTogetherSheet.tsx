import React, { useEffect, useRef, useState } from 'react';
import { FolderOpen, Headphones, Pause, Play, Radio, Video, X } from 'lucide-react';
import type { WatchTogetherEvent } from '../types/shush';
import { hapticTick } from '../transport/transportClient';

interface WatchTogetherSheetProps {
  contactName: string;
  remoteEvent: WatchTogetherEvent | null;
  onEmitSync: (event: WatchTogetherEvent) => void;
  onClose: () => void;
}

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const WatchTogetherSheet: React.FC<WatchTogetherSheetProps> = ({
  contactName,
  remoteEvent,
  onEmitSync,
  onClose,
}) => {
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [mediaName, setMediaName] = useState<string>('');
  const [mediaKind, setMediaKind] = useState<'video' | 'audio'>('video');
  const [mediaFingerprint, setMediaFingerprint] = useState<string>('');
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rate, setRate] = useState(1);
  const [syncNotice, setSyncNotice] = useState<string>('Pick the same local video or audio file to stay in lockstep.');

  const sessionIdRef = useRef(`wt-${Date.now()}`);
  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const applyingRemoteRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      if (mediaUrl) URL.revokeObjectURL(mediaUrl);
    };
  }, [mediaUrl]);

  // Apply incoming lockstep play/pause/seek/rate events from peer
  useEffect(() => {
    if (!remoteEvent) return;
    if (remoteEvent.action === 'close') {
      setSyncNotice(`${contactName} left Watch Together`);
      return;
    }

    const el = mediaRef.current;
    if (!el) {
      setSyncNotice(
        `${contactName} is ready with "${remoteEvent.mediaName}" — pick your local copy to sync!`
      );
      return;
    }

    applyingRemoteRef.current = true;
    const elapsedSec = Math.max(0, (Date.now() - remoteEvent.sentAt) / 1000);
    const targetPos =
      remoteEvent.action === 'play'
        ? remoteEvent.positionSec + elapsedSec * remoteEvent.playbackRate
        : remoteEvent.positionSec;

    if (Math.abs(el.currentTime - targetPos) > 0.35) {
      el.currentTime = Math.min(el.duration || targetPos, Math.max(0, targetPos));
    }
    if (el.playbackRate !== remoteEvent.playbackRate) {
      el.playbackRate = remoteEvent.playbackRate;
      setRate(remoteEvent.playbackRate);
    }

    if (remoteEvent.action === 'play') {
      void el.play().catch(() => {});
      setIsPlaying(true);
      setSyncNotice(`Synced play from ${contactName} at ${formatSec(targetPos)}`);
    } else if (remoteEvent.action === 'pause') {
      el.pause();
      setIsPlaying(false);
      setSyncNotice(`${contactName} paused at ${formatSec(targetPos)}`);
    } else if (remoteEvent.action === 'seek') {
      setSyncNotice(`${contactName} jumped to ${formatSec(targetPos)}`);
    } else if (remoteEvent.action === 'rate') {
      setSyncNotice(`${contactName} set speed to ${remoteEvent.playbackRate}x`);
    }

    setTimeout(() => {
      applyingRemoteRef.current = false;
    }, 220);
  }, [remoteEvent, contactName]);

  const emitAction = (action: WatchTogetherEvent['action'], pos?: number, nextRate?: number) => {
    if (applyingRemoteRef.current) return;
    const el = mediaRef.current;
    onEmitSync({
      sessionId: sessionIdRef.current,
      mediaFingerprint: mediaFingerprint || mediaName,
      mediaName: mediaName || 'Local media',
      action,
      positionSec: pos ?? el?.currentTime ?? 0,
      playbackRate: nextRate ?? rate,
      sentAt: Date.now(),
    });
  };

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (mediaUrl) URL.revokeObjectURL(mediaUrl);
    const nextUrl = URL.createObjectURL(file);
    setMediaUrl(nextUrl);
    setMediaName(file.name);
    setMediaKind(file.type.startsWith('audio/') ? 'audio' : 'video');
    setMediaFingerprint(`${file.name}:${file.size}`);
    setIsPlaying(false);
    setCurrentTime(0);
    setSyncNotice(`Loaded locally (0 bytes uploaded). Tap Play to sync with ${contactName}.`);
    e.target.value = '';
  };

  const togglePlay = () => {
    const el = mediaRef.current;
    if (!el) return;
    hapticTick(10);
    if (el.paused) {
      void el.play().catch(() => {});
      setIsPlaying(true);
      emitAction('play', el.currentTime);
    } else {
      el.pause();
      setIsPlaying(false);
      emitAction('pause', el.currentTime);
    }
  };

  const handleSeek = (nextSec: number) => {
    const el = mediaRef.current;
    if (!el) return;
    el.currentTime = nextSec;
    setCurrentTime(nextSec);
    emitAction('seek', nextSec);
  };

  const cycleRate = () => {
    const rates = [0.75, 1, 1.25, 1.5];
    const next = rates[(rates.indexOf(rate) + 1) % rates.length];
    setRate(next);
    if (mediaRef.current) mediaRef.current.playbackRate = next;
    emitAction('rate', mediaRef.current?.currentTime ?? 0, next);
  };

  return (
    <div
      className="absolute inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end justify-center"
      onClick={() => {
        emitAction('close');
        onClose();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full bg-[var(--shush-surface)] border-t border-[var(--shush-border)] rounded-t-3xl px-4 pt-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-3.5 max-h-[90%] overflow-y-auto no-scrollbar"
      >
        <div className="w-10 h-1.5 rounded-full bg-[var(--shush-border)] mx-auto" />
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] flex items-center justify-center shrink-0">
              <Radio className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-[15px] font-display font-bold text-[var(--shush-fg)] truncate">
                Watch / Listen Together
              </h3>
              <p className="text-[11px] text-[var(--shush-muted)] truncate">
                1-on-1 lockstep sync with {contactName}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              emitAction('close');
              onClose();
            }}
            aria-label="Close Watch Together"
            className="w-11 h-11 rounded-full bg-[var(--shush-elevated)] text-[var(--shush-muted)] flex items-center justify-center shrink-0 active:scale-95 transition-transform"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="text-[12px] text-[var(--shush-muted)] bg-[var(--shush-elevated)] px-3.5 py-2.5 rounded-xl">
          {syncNotice}
        </p>

        {mediaUrl ? (
          <div className="space-y-3">
            {mediaKind === 'video' ? (
              <div className="rounded-2xl overflow-hidden bg-black aspect-video">
                <video
                  ref={(node) => {
                    mediaRef.current = node;
                  }}
                  src={mediaUrl}
                  playsInline
                  onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                  onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
                  onEnded={() => setIsPlaying(false)}
                  className="w-full h-full object-contain"
                />
              </div>
            ) : (
              <div className="rounded-2xl bg-[var(--shush-elevated)] p-5 flex flex-col items-center gap-2">
                <Headphones className="w-10 h-10 text-[var(--shush-accent)]" />
                <p className="text-[13px] font-semibold text-[var(--shush-fg)] text-center truncate max-w-full">
                  {mediaName}
                </p>
                <audio
                  ref={(node) => {
                    mediaRef.current = node;
                  }}
                  src={mediaUrl}
                  onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                  onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
                  onEnded={() => setIsPlaying(false)}
                />
              </div>
            )}

            <div className="space-y-1">
              <input
                type="range"
                min={0}
                max={duration || 1}
                step={0.1}
                value={currentTime}
                onChange={(e) => handleSeek(Number(e.target.value))}
                className="w-full accent-[var(--shush-accent)]"
              />
              <div className="flex justify-between text-[11px] font-mono text-[var(--shush-muted)] tabular-nums">
                <span>{formatSec(currentTime)}</span>
                <span>{formatSec(duration)}</span>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="h-11 px-3.5 rounded-xl bg-[var(--shush-elevated)] text-[var(--shush-fg)] text-[12px] font-medium flex items-center gap-1.5 active:scale-95 transition-transform"
              >
                <FolderOpen className="w-4 h-4" />
                Switch File
              </button>

              <button
                type="button"
                onClick={togglePlay}
                className="w-12 h-12 rounded-full shush-brand-gradient text-[var(--shush-accent-fg)] flex items-center justify-center active:scale-95 transition-transform shadow-md"
                aria-label={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5 ml-0.5" />}
              </button>

              <button
                type="button"
                onClick={cycleRate}
                className="h-11 px-3.5 rounded-xl bg-[var(--shush-elevated)] text-[var(--shush-fg)] text-[12px] font-mono font-semibold tabular-nums active:scale-95 transition-transform"
              >
                {rate}x
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="w-full py-9 px-4 rounded-2xl border border-dashed border-[var(--shush-border)] bg-[var(--shush-elevated)] flex flex-col items-center justify-center gap-2 text-[var(--shush-fg)] active:scale-[0.98] transition-transform"
          >
            <div className="flex items-center gap-2 text-[var(--shush-accent)]">
              <Video className="w-6 h-6" />
              <Headphones className="w-6 h-6" />
            </div>
            <span className="text-[14px] font-semibold">Pick a local video or audio track</span>
            <span className="text-[11px] text-[var(--shush-muted)]">
              Nothing is uploaded · only play, pause &amp; seek sync
            </span>
          </button>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="video/*,audio/*"
          onChange={handleFilePick}
          className="hidden"
        />
      </div>
    </div>
  );
};
