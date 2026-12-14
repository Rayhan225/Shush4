import React, { useEffect, useRef, useState } from 'react';
import { RefreshCw, Send, Square, Trash2, Video, X } from 'lucide-react';
import { hapticTick } from '../transport/transportClient';
import { useBackHandler } from '../utils/backNavigation';

interface VideoNoteModalProps {
  contactName: string;
  onSend: (blob: Blob, durationSec: number, posterDataUrl?: string) => void;
  onClose: () => void;
}

const MAX_VIDEO_NOTE_SEC = 60;

export const VideoNoteModal: React.FC<VideoNoteModalProps> = ({
  contactName,
  onSend,
  onClose,
}) => {
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [phase, setPhase] = useState<'ready' | 'recording' | 'preview'>('ready');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [cameraError, setCameraError] = useState('');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const liveVideoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recordedBlobRef = useRef<Blob | null>(null);
  const posterRef = useRef<string | undefined>(undefined);
  const timerRef = useRef<number | null>(null);
  const startMsRef = useRef(0);

  useBackHandler(true, 96, onClose);

  const stopStream = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        // Ignore
      }
    }
    recorderRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  };

  const openCamera = async (facing: 'user' | 'environment') => {
    stopStream();
    setCameraError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: facing, width: { ideal: 480 }, height: { ideal: 480 } },
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      streamRef.current = stream;
      if (liveVideoRef.current) {
        liveVideoRef.current.srcObject = stream;
        void liveVideoRef.current.play().catch(() => {});
      }
    } catch {
      setCameraError('Camera or microphone permission unavailable.');
    }
  };

  useEffect(() => {
    if (phase !== 'preview') {
      void openCamera(facingMode);
    }
    return () => {
      stopStream();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [facingMode]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const capturePoster = (): string | undefined => {
    const vid = liveVideoRef.current;
    if (!vid || !vid.videoWidth) return undefined;
    try {
      const side = 240;
      const canvas = document.createElement('canvas');
      canvas.width = side;
      canvas.height = side;
      const ctx = canvas.getContext('2d');
      if (!ctx) return undefined;
      const minSide = Math.min(vid.videoWidth, vid.videoHeight);
      const sx = (vid.videoWidth - minSide) / 2;
      const sy = (vid.videoHeight - minSide) / 2;
      ctx.drawImage(vid, sx, sy, minSide, minSide, 0, 0, side, side);
      return canvas.toDataURL('image/jpeg', 0.72);
    } catch {
      return undefined;
    }
  };

  const startRecording = () => {
    const stream = streamRef.current;
    if (!stream) return;
    hapticTick(14);
    chunksRef.current = [];
    recordedBlobRef.current = null;
    posterRef.current = capturePoster();
    const preferred = [
      'video/webm;codecs=vp8,opus',
      'video/webm',
      'video/mp4',
    ].find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m));
    const rec = new MediaRecorder(stream, {
      ...(preferred ? { mimeType: preferred } : {}),
      videoBitsPerSecond: 420_000,
      audioBitsPerSecond: 32_000,
    });
    recorderRef.current = rec;
    rec.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
    };
    rec.onstop = () => {
      const mime = rec.mimeType || 'video/webm';
      const blob = new Blob(chunksRef.current, { type: mime });
      if (blob.size > 0) {
        recordedBlobRef.current = blob;
        setPreviewUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return URL.createObjectURL(blob);
        });
        setPhase('preview');
        streamRef.current?.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
    startMsRef.current = Date.now();
    setElapsedSec(0);
    setPhase('recording');
    rec.start(250);
    timerRef.current = window.setInterval(() => {
      const sec = Math.floor((Date.now() - startMsRef.current) / 1000);
      setElapsedSec(sec);
      if (sec >= MAX_VIDEO_NOTE_SEC) {
        stopRecording();
      }
    }, 200);
  };

  const stopRecording = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      hapticTick(10);
      recorderRef.current.stop();
    }
  };

  const handleRetake = () => {
    hapticTick(8);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    recordedBlobRef.current = null;
    setElapsedSec(0);
    setPhase('ready');
    void openCamera(facingMode);
  };

  const handleSend = () => {
    if (!recordedBlobRef.current) return;
    hapticTick(14);
    onSend(recordedBlobRef.current, Math.max(1, elapsedSec), posterRef.current);
    onClose();
  };

  const progress = Math.min(1, elapsedSec / MAX_VIDEO_NOTE_SEC);
  const ringR = 128;
  const ringCirc = 2 * Math.PI * ringR;

  return (
    <div className="fixed inset-0 z-50 bg-black/92 backdrop-blur-md flex flex-col items-center justify-between px-5 pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(1.5rem+env(safe-area-inset-bottom))] select-none">
      {/* Header */}
      <div className="w-full flex items-center justify-between">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close video note"
          className="w-11 h-11 rounded-full bg-white/10 text-white flex items-center justify-center active:scale-95"
        >
          <X className="w-5 h-5" />
        </button>
        <div className="text-center">
          <div className="text-[14px] font-display font-semibold text-white">Video Note</div>
          <div className="text-[11px] text-white/60">To {contactName} · Up to 60s</div>
        </div>
        <button
          type="button"
          disabled={phase === 'preview'}
          onClick={() => {
            hapticTick(8);
            setFacingMode((f) => (f === 'user' ? 'environment' : 'user'));
          }}
          aria-label="Flip camera"
          className="w-11 h-11 rounded-full bg-white/10 text-white flex items-center justify-center disabled:opacity-35 active:scale-95"
        >
          <RefreshCw className="w-4 h-4" />
        </button>
      </div>

      {/* Circular Frame + Progress Ring */}
      <div className="relative flex flex-col items-center justify-center">
        <div className="relative w-[268px] h-[268px] flex items-center justify-center">
          <svg
            width="268"
            height="268"
            viewBox="0 0 268 268"
            className="absolute inset-0 -rotate-90 pointer-events-none"
          >
            <circle
              cx="134"
              cy="134"
              r={ringR}
              fill="none"
              stroke="rgba(255,255,255,0.14)"
              strokeWidth="4"
            />
            {phase === 'recording' && (
              <circle
                cx="134"
                cy="134"
                r={ringR}
                fill="none"
                stroke="var(--shush-accent)"
                strokeWidth="4.5"
                strokeLinecap="round"
                strokeDasharray={ringCirc}
                strokeDashoffset={ringCirc * (1 - progress)}
                className="transition-[stroke-dashoffset] duration-200"
              />
            )}
          </svg>

          <div className="w-[244px] h-[244px] rounded-full overflow-hidden bg-slate-900 border border-white/15 relative flex items-center justify-center">
            {cameraError ? (
              <p className="text-xs text-rose-300 text-center px-6">{cameraError}</p>
            ) : phase === 'preview' && previewUrl ? (
              <video
                src={previewUrl}
                autoPlay
                loop
                playsInline
                className="w-full h-full object-cover"
              />
            ) : (
              <video
                ref={liveVideoRef}
                muted
                autoPlay
                playsInline
                className={`w-full h-full object-cover ${facingMode === 'user' ? '-scale-x-100' : ''}`}
              />
            )}
          </div>
        </div>

        <div className="mt-4 font-mono text-[14px] font-semibold tabular-nums text-white/90">
          {String(Math.floor(elapsedSec / 60)).padStart(2, '0')}:
          {String(elapsedSec % 60).padStart(2, '0')}
        </div>
      </div>

      {/* Controls */}
      <div className="w-full flex items-center justify-center gap-6">
        {phase === 'ready' && (
          <button
            type="button"
            disabled={Boolean(cameraError)}
            onClick={startRecording}
            aria-label="Start recording video note"
            className="w-18 h-18 rounded-full border-4 border-white/80 flex items-center justify-center active:scale-92 transition-transform disabled:opacity-35"
          >
            <span className="w-13 h-13 rounded-full bg-rose-500 flex items-center justify-center text-white">
              <Video className="w-5 h-5" />
            </span>
          </button>
        )}

        {phase === 'recording' && (
          <button
            type="button"
            onClick={stopRecording}
            aria-label="Stop recording"
            className="w-18 h-18 rounded-full border-4 border-rose-400 flex items-center justify-center active:scale-92 transition-transform"
          >
            <Square className="w-7 h-7 fill-rose-500 text-rose-500 rounded-sm" />
          </button>
        )}

        {phase === 'preview' && (
          <>
            <button
              type="button"
              onClick={handleRetake}
              className="h-12 px-5 rounded-full bg-white/12 text-white text-[13.5px] font-semibold flex items-center gap-2 active:scale-95"
            >
              <Trash2 className="w-4 h-4 text-rose-300" />
              Retake
            </button>
            <button
              type="button"
              onClick={handleSend}
              className="h-12 px-6 rounded-full shush-brand-gradient text-[var(--shush-accent-fg)] text-[13.5px] font-semibold flex items-center gap-2 active:scale-95 shush-brand-shadow"
            >
              <Send className="w-4 h-4" />
              Send Note
            </button>
          </>
        )}
      </div>
    </div>
  );
};
