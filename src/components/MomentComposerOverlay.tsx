import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  SwitchCamera,
  ImagePlus,
  Send,
  Zap,
  ZapOff,
  Type,
  PenTool,
  Users,
  Video,
  Camera,
  Check,
  Undo2,
  Smile,
} from 'lucide-react';
import type { Contact, MomentAudience, MomentLifetime, MomentMediaKind } from '../types/shush';
import { getContactDisplayName } from '../data/seedData';
import { useBackHandler } from '../utils/backNavigation';
import { hapticTick } from '../transport/transportClient';

export interface ComposedMomentPayload {
  mediaKind: MomentMediaKind;
  imageDataUrl: string;
  videoDataUrl?: string;
  textBg?: string;
  textFont?: string;
  textContent?: string;
  caption: string;
  lifetime: MomentLifetime;
  audience: MomentAudience;
  audienceContactIds: string[];
}

interface MomentComposerOverlayProps {
  contacts: Contact[];
  initialMode?: 'camera' | 'video' | 'text';
  onPublish: (payload: ComposedMomentPayload) => void;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

const TEXT_CARD_BACKGROUNDS = [
  'linear-gradient(135deg, #0f172a 0%, #1e3a8a 55%, #0ea5e9 100%)',
  'linear-gradient(135deg, #3b0764 0%, #9333ea 50%, #ec4899 100%)',
  'linear-gradient(135deg, #064e3b 0%, #059669 55%, #10b981 100%)',
  'linear-gradient(135deg, #450a0a 0%, #dc2626 55%, #f97316 100%)',
  'linear-gradient(135deg, #18181b 0%, #3f3f46 55%, #71717a 100%)',
  'linear-gradient(135deg, #1e1b4b 0%, #4338ca 55%, #06b6d4 100%)',
];

const TEXT_FONTS = [
  { id: 'display', label: 'Bold', className: 'font-display font-bold' },
  { id: 'serif', label: 'Serif', className: 'font-serif italic font-semibold' },
  { id: 'mono', label: 'Mono', className: 'font-mono font-semibold tracking-tight' },
];

const QUICK_STICKERS = ['✨', '🔥', '❤️', '😂', '🎉', '👀', '🌙', '💯'];

const DRAW_COLORS = ['#ffffff', '#38bdf8', '#f43f5e', '#facc15', '#34d399', '#a855f7'];

function compressPhotoFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read file'));
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxSide = 1080;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas unavailable'));
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.8));
      };
      img.onerror = () => reject(new Error('Invalid image'));
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read video'));
    reader.onload = () => resolve(String(reader.result || ''));
    reader.readAsDataURL(blob);
  });
}

export const MomentComposerOverlay: React.FC<MomentComposerOverlayProps> = ({
  contacts,
  initialMode = 'camera',
  onPublish,
  onClose,
  onNotify,
}) => {
  const [mode, setMode] = useState<'camera' | 'video' | 'text'>(initialMode);
  const [facing, setFacing] = useState<'user' | 'environment'>('environment');
  const [torchOn, setTorchOn] = useState(false);
  const [zoomLevel, setZoomLevel] = useState(1);

  // Captured / Draft states
  const [capturedImage, setCapturedImage] = useState<string | null>(null);
  const [capturedVideo, setCapturedVideo] = useState<string | null>(null);
  const [isRecordingVideo, setIsRecordingVideo] = useState(false);
  const [recordSec, setRecordSec] = useState(0);

  // Text status card
  const [textContent, setTextContent] = useState('');
  const [bgIdx, setBgIdx] = useState(0);
  const [fontIdx, setFontIdx] = useState(0);

  // Photo overlay tools (drawing + text/sticker stamps)
  const [drawEnabled, setDrawEnabled] = useState(false);
  const [drawColor, setDrawColor] = useState(DRAW_COLORS[0]);
  const [overlayText, setOverlayText] = useState('');
  const [editingOverlayText, setEditingOverlayText] = useState(false);
  const [stickerOpen, setStickerOpen] = useState(false);
  const [stamps, setStamps] = useState<{ id: string; text: string; x: number; y: number }[]>([]);

  // Common metadata
  const [caption, setCaption] = useState('');
  const [lifetime, setLifetime] = useState<MomentLifetime>('24h');
  const [audience, setAudience] = useState<MomentAudience>('all');
  const [audienceContactIds, setAudienceContactIds] = useState<string[]>([]);
  const [audienceSheetOpen, setAudienceSheetOpen] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordTimerRef = useRef<number | null>(null);
  const pinchDistRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Drawing canvas on top of captured photo
  const drawCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const strokesRef = useRef<{ color: string; points: [number, number][] }[]>([]);
  const activeStrokeRef = useRef<{ color: string; points: [number, number][] } | null>(null);

  const shareableContacts = contacts.filter((c) => !c.isSelfNotes);

  useBackHandler(true, 100, () => {
    if (audienceSheetOpen) {
      setAudienceSheetOpen(false);
      return;
    }
    if (capturedImage || capturedVideo) {
      setCapturedImage(null);
      setCapturedVideo(null);
      strokesRef.current = [];
      setStamps([]);
      setOverlayText('');
      return;
    }
    onClose();
  });

  // Manage live camera stream when in camera or video mode and not previewing
  useEffect(() => {
    if (mode === 'text' || capturedImage || capturedVideo) {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      return;
    }

    let cancelled = false;
    const startCamera = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: facing,
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: mode === 'video',
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
      } catch {
        onNotify('Camera unavailable — pick a photo or video from gallery, or post a text card.');
      }
    };
    void startCamera();

    return () => {
      cancelled = true;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [mode, facing, capturedImage, capturedVideo, onNotify]);

  // Apply torch / zoom constraints cleanly if hardware supports it
  useEffect(() => {
    const track = streamRef.current?.getVideoTracks?.()[0];
    if (!track || typeof track.applyConstraints !== 'function') return;
    const advanced: Record<string, unknown> = {};
    if (facing === 'environment') advanced.torch = torchOn;
    if (zoomLevel > 1) advanced.zoom = zoomLevel;
    void track.applyConstraints({ advanced: [advanced as MediaTrackConstraintSet] }).catch(() => {});
  }, [torchOn, zoomLevel, facing]);

  const redrawOverlayCanvas = () => {
    const canvas = drawCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 6;
    for (const s of strokesRef.current) {
      if (s.points.length < 2) continue;
      ctx.strokeStyle = s.color;
      ctx.beginPath();
      ctx.moveTo(s.points[0][0] * canvas.width, s.points[0][1] * canvas.height);
      for (let i = 1; i < s.points.length; i++) {
        ctx.lineTo(s.points[i][0] * canvas.width, s.points[i][1] * canvas.height);
      }
      ctx.stroke();
    }
  };

  const handleCapturePhoto = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    hapticTick(14);
    const canvas = document.createElement('canvas');
    const maxSide = 1080;
    const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    if (facing === 'user') {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    setCapturedImage(canvas.toDataURL('image/jpeg', 0.84));
  };

  const stopVideoRecording = () => {
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    setIsRecordingVideo(false);
  };

  const handleToggleVideoRecord = () => {
    if (isRecordingVideo) {
      stopVideoRecording();
      return;
    }
    const stream = streamRef.current;
    if (!stream || typeof MediaRecorder === 'undefined') {
      onNotify('Video recording not supported here — pick a video from gallery.');
      return;
    }
    hapticTick(16);
    const chunks: BlobPart[] = [];
    const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
      ? 'video/webm;codecs=vp8,opus'
      : MediaRecorder.isTypeSupported('video/mp4')
        ? 'video/mp4'
        : 'video/webm';
    const rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 1_200_000 });
    recorderRef.current = rec;
    rec.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };
    rec.onstop = async () => {
      const blob = new Blob(chunks, { type: mimeType });
      if (blob.size > 0) {
        const dataUrl = await readBlobAsDataUrl(blob);
        setCapturedVideo(dataUrl);
      }
    };
    rec.start(250);
    setIsRecordingVideo(true);
    setRecordSec(0);
    recordTimerRef.current = window.setInterval(() => {
      setRecordSec((s) => {
        if (s + 1 >= 30) {
          stopVideoRecording();
          return 30;
        }
        return s + 1;
      });
    }, 1000);
  };

  const handleGalleryFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      if (file.type.startsWith('video/')) {
        if (file.size > 12 * 1024 * 1024) {
          onNotify('Choose a shorter video clip (under 12 MB) for Moments.');
          return;
        }
        const url = await readBlobAsDataUrl(file);
        setCapturedVideo(url);
        setMode('video');
      } else {
        const imgUrl = await compressPhotoFile(file);
        setCapturedImage(imgUrl);
        setMode('camera');
      }
    } catch {
      onNotify('Could not load selected media.');
    }
  };

  const flattenPhotoWithOverlays = async (baseImageUrl: string): Promise<string> => {
    if (strokesRef.current.length === 0 && !overlayText.trim() && stamps.length === 0) {
      return baseImageUrl;
    }
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(baseImageUrl);
        ctx.drawImage(img, 0, 0);

        // Draw freehand strokes
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = Math.max(5, Math.round(canvas.width * 0.01));
        for (const s of strokesRef.current) {
          if (s.points.length < 2) continue;
          ctx.strokeStyle = s.color;
          ctx.beginPath();
          ctx.moveTo(s.points[0][0] * canvas.width, s.points[0][1] * canvas.height);
          for (let i = 1; i < s.points.length; i++) {
            ctx.lineTo(s.points[i][0] * canvas.width, s.points[i][1] * canvas.height);
          }
          ctx.stroke();
        }

        // Draw sticker stamps
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `${Math.round(canvas.width * 0.12)}px sans-serif`;
        for (const st of stamps) {
          ctx.fillText(st.text, st.x * canvas.width, st.y * canvas.height);
        }

        // Draw centered text banner if added
        if (overlayText.trim()) {
          const fontSize = Math.round(canvas.width * 0.055);
          ctx.font = `700 ${fontSize}px system-ui, sans-serif`;
          const y = canvas.height * 0.48;
          ctx.fillStyle = 'rgba(0,0,0,0.58)';
          ctx.fillRect(0, y - fontSize * 0.9, canvas.width, fontSize * 1.8);
          ctx.fillStyle = '#ffffff';
          ctx.fillText(overlayText.trim(), canvas.width / 2, y);
        }

        resolve(canvas.toDataURL('image/jpeg', 0.84));
      };
      img.onerror = () => resolve(baseImageUrl);
      img.src = baseImageUrl;
    });
  };

  const handlePublish = async () => {
    hapticTick(12);
    if (mode === 'text') {
      const clean = textContent.trim();
      if (!clean) {
        onNotify('Write something for your text Moment.');
        return;
      }
      onPublish({
        mediaKind: 'text',
        imageDataUrl: '',
        textContent: clean,
        textBg: TEXT_CARD_BACKGROUNDS[bgIdx],
        textFont: TEXT_FONTS[fontIdx].id,
        caption: '',
        lifetime,
        audience,
        audienceContactIds,
      });
      return;
    }

    if (capturedVideo) {
      onPublish({
        mediaKind: 'video',
        imageDataUrl: '',
        videoDataUrl: capturedVideo,
        caption: caption.trim(),
        lifetime,
        audience,
        audienceContactIds,
      });
      return;
    }

    if (capturedImage) {
      const finalImage = await flattenPhotoWithOverlays(capturedImage);
      onPublish({
        mediaKind: 'image',
        imageDataUrl: finalImage,
        caption: caption.trim(),
        lifetime,
        audience,
        audienceContactIds,
      });
    }
  };

  const audienceSummary =
    audience === 'all'
      ? 'All contacts'
      : audience === 'only'
        ? `Close Friends (${audienceContactIds.length})`
        : `Except ${audienceContactIds.length}`;

  const isPreviewing = Boolean(capturedImage || capturedVideo || mode === 'text');

  return (
    <div className="fixed inset-0 z-50 bg-black text-white flex flex-col">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,video/*"
        onChange={handleGalleryFile}
        className="hidden"
      />

      {/* Top Controls Bar */}
      <div className="absolute top-0 inset-x-0 z-30 px-3 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-3 flex items-center justify-between bg-gradient-to-b from-black/75 to-transparent">
        <button
          type="button"
          onClick={() => {
            if (capturedImage || capturedVideo) {
              setCapturedImage(null);
              setCapturedVideo(null);
              strokesRef.current = [];
              setStamps([]);
              setOverlayText('');
            } else {
              onClose();
            }
          }}
          aria-label="Close"
          className="w-11 h-11 rounded-full bg-black/45 backdrop-blur-md flex items-center justify-center"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Center Mode / Editing Tools */}
        {capturedImage ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setDrawEnabled((v) => !v)}
              className={`w-10 h-10 rounded-full flex items-center justify-center ${
                drawEnabled ? 'bg-[var(--shush-accent)] text-black' : 'bg-black/45'
              }`}
              aria-label="Draw on photo"
            >
              <PenTool className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setEditingOverlayText((v) => !v)}
              className={`w-10 h-10 rounded-full flex items-center justify-center ${
                editingOverlayText || overlayText ? 'bg-[var(--shush-accent)] text-black' : 'bg-black/45'
              }`}
              aria-label="Add text overlay"
            >
              <Type className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setStickerOpen((v) => !v)}
              className={`w-10 h-10 rounded-full flex items-center justify-center ${
                stickerOpen ? 'bg-[var(--shush-accent)] text-black' : 'bg-black/45'
              }`}
              aria-label="Add sticker"
            >
              <Smile className="w-4 h-4" />
            </button>
            {strokesRef.current.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  strokesRef.current.pop();
                  redrawOverlayCanvas();
                }}
                className="w-10 h-10 rounded-full bg-black/45 flex items-center justify-center"
                aria-label="Undo stroke"
              >
                <Undo2 className="w-4 h-4" />
              </button>
            )}
          </div>
        ) : mode === 'text' ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setBgIdx((i) => (i + 1) % TEXT_CARD_BACKGROUNDS.length)}
              className="h-9 px-3 rounded-full bg-black/45 text-xs font-semibold"
            >
              Color
            </button>
            <button
              type="button"
              onClick={() => setFontIdx((i) => (i + 1) % TEXT_FONTS.length)}
              className="h-9 px-3 rounded-full bg-black/45 text-xs font-semibold"
            >
              {TEXT_FONTS[fontIdx].label}
            </button>
          </div>
        ) : !capturedVideo ? (
          <div className="flex items-center gap-2">
            {facing === 'environment' && (
              <button
                type="button"
                onClick={() => setTorchOn((v) => !v)}
                aria-label="Toggle flash"
                className={`w-10 h-10 rounded-full flex items-center justify-center ${
                  torchOn ? 'bg-amber-400 text-black' : 'bg-black/45'
                }`}
              >
                {torchOn ? <Zap className="w-4 h-4" /> : <ZapOff className="w-4 h-4" />}
              </button>
            )}
            <button
              type="button"
              onClick={() => setFacing((f) => (f === 'user' ? 'environment' : 'user'))}
              aria-label="Switch camera"
              className="w-10 h-10 rounded-full bg-black/45 flex items-center justify-center"
            >
              <SwitchCamera className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <div />
        )}

        {/* Audience Picker Button */}
        <button
          type="button"
          onClick={() => setAudienceSheetOpen(true)}
          className="h-9 px-3 rounded-full bg-black/50 backdrop-blur-md text-xs font-semibold flex items-center gap-1.5"
        >
          <Users className="w-3.5 h-3.5 text-[var(--shush-accent)]" />
          <span className="max-w-[96px] truncate">{audienceSummary}</span>
        </button>
      </div>

      {/* Main Stage */}
      <div
        className="flex-1 relative overflow-hidden flex items-center justify-center"
        onTouchMove={(e) => {
          if (e.touches.length === 2 && !isPreviewing) {
            const dx = e.touches[0].clientX - e.touches[1].clientX;
            const dy = e.touches[0].clientY - e.touches[1].clientY;
            const dist = Math.hypot(dx, dy);
            if (pinchDistRef.current !== null) {
              const delta = (dist - pinchDistRef.current) / 140;
              setZoomLevel((z) => Math.max(1, Math.min(3, Number((z + delta).toFixed(2)))));
            }
            pinchDistRef.current = dist;
          }
        }}
        onTouchEnd={() => {
          pinchDistRef.current = null;
        }}
      >
        {mode === 'text' ? (
          <div
            style={{ background: TEXT_CARD_BACKGROUNDS[bgIdx] }}
            className="w-full h-full flex flex-col items-center justify-center px-8"
          >
            <textarea
              value={textContent}
              onChange={(e) => setTextContent(e.target.value)}
              maxLength={240}
              rows={5}
              placeholder="Share a quick thought…"
              autoFocus
              className={`w-full bg-transparent text-white placeholder-white/60 text-center text-2xl sm:text-3xl leading-snug resize-none focus:outline-none ${TEXT_FONTS[fontIdx].className}`}
            />
          </div>
        ) : capturedVideo ? (
          <video
            src={capturedVideo}
            controls
            autoPlay
            loop
            playsInline
            className="w-full h-full object-contain bg-black"
          />
        ) : capturedImage ? (
          <div className="relative w-full h-full flex items-center justify-center">
            <img src={capturedImage} alt="Moment preview" className="w-full h-full object-contain" />
            <canvas
              ref={drawCanvasRef}
              width={720}
              height={1280}
              onPointerDown={(e) => {
                if (!drawEnabled) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const pt: [number, number] = [
                  (e.clientX - rect.left) / rect.width,
                  (e.clientY - rect.top) / rect.height,
                ];
                const stroke = { color: drawColor, points: [pt] };
                activeStrokeRef.current = stroke;
                strokesRef.current.push(stroke);
              }}
              onPointerMove={(e) => {
                if (!drawEnabled || !activeStrokeRef.current) return;
                const rect = e.currentTarget.getBoundingClientRect();
                activeStrokeRef.current.points.push([
                  (e.clientX - rect.left) / rect.width,
                  (e.clientY - rect.top) / rect.height,
                ]);
                redrawOverlayCanvas();
              }}
              onPointerUp={() => {
                activeStrokeRef.current = null;
              }}
              className={`absolute inset-0 w-full h-full ${drawEnabled ? 'touch-none cursor-crosshair' : 'pointer-events-none'}`}
            />

            {stamps.map((st) => (
              <div
                key={st.id}
                style={{ left: `${st.x * 100}%`, top: `${st.y * 100}%` }}
                className="absolute -translate-x-1/2 -translate-y-1/2 text-5xl pointer-events-none select-none"
              >
                {st.text}
              </div>
            ))}

            {overlayText.trim() && !editingOverlayText && (
              <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 bg-black/60 py-2.5 px-4 text-center text-lg font-bold">
                {overlayText}
              </div>
            )}

            {editingOverlayText && (
              <div className="absolute inset-x-4 top-1/3 z-30">
                <input
                  type="text"
                  value={overlayText}
                  onChange={(e) => setOverlayText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') setEditingOverlayText(false);
                  }}
                  onBlur={() => setEditingOverlayText(false)}
                  autoFocus
                  placeholder="Type overlay text…"
                  className="w-full h-12 px-4 rounded-xl bg-black/75 border border-white/30 text-center text-white text-base font-bold focus:outline-none"
                />
              </div>
            )}

            {drawEnabled && (
              <div className="absolute top-20 inset-x-0 flex items-center justify-center gap-2 z-30">
                {DRAW_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setDrawColor(c)}
                    style={{ backgroundColor: c }}
                    className={`w-7 h-7 rounded-full border-2 ${
                      drawColor === c ? 'border-white scale-115' : 'border-black/40'
                    }`}
                  />
                ))}
              </div>
            )}

            {stickerOpen && (
              <div className="absolute top-20 inset-x-4 z-30 p-2.5 rounded-2xl bg-black/75 backdrop-blur-md flex items-center justify-around">
                {QUICK_STICKERS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => {
                      hapticTick(8);
                      setStamps((prev) => [
                        ...prev,
                        {
                          id: `${Date.now()}-${Math.random()}`,
                          text: emoji,
                          x: 0.25 + Math.random() * 0.5,
                          y: 0.25 + Math.random() * 0.45,
                        },
                      ]);
                      setStickerOpen(false);
                    }}
                    className="text-2xl p-1 active:scale-90 transition-transform"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="relative w-full h-full bg-black">
            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              style={{ transform: `${facing === 'user' ? 'scaleX(-1)' : ''} scale(${zoomLevel})` }}
              className="w-full h-full object-cover transition-transform duration-75"
            />
            {zoomLevel > 1 && (
              <div className="absolute top-20 left-1/2 -translate-x-1/2 px-2.5 py-1 rounded-full bg-black/60 text-xs font-mono">
                {zoomLevel.toFixed(1)}×
              </div>
            )}
            {isRecordingVideo && (
              <div className="absolute top-20 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-red-600 text-xs font-bold tabular-nums flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
                0:{String(recordSec).padStart(2, '0')} / 0:30
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Controls */}
      <div className="px-4 pt-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))] bg-gradient-to-t from-black via-black/90 to-transparent space-y-3 z-30">
        {isPreviewing ? (
          <>
            {mode !== 'text' && (
              <input
                type="text"
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                maxLength={140}
                placeholder="Add a caption…"
                className="w-full h-11 px-4 rounded-2xl bg-white/12 border border-white/15 text-sm text-white placeholder-white/55 focus:outline-none"
              />
            )}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setLifetime('24h')}
                  className={`h-9 px-3 rounded-xl text-xs font-semibold ${
                    lifetime === '24h' ? 'bg-white text-black' : 'bg-white/12 text-white/80'
                  }`}
                >
                  24 Hours
                </button>
                <button
                  type="button"
                  onClick={() => setLifetime('until-seen')}
                  className={`h-9 px-3 rounded-xl text-xs font-semibold ${
                    lifetime === 'until-seen' ? 'bg-white text-black' : 'bg-white/12 text-white/80'
                  }`}
                >
                  Vanish on View
                </button>
              </div>
              <button
                type="button"
                onClick={() => void handlePublish()}
                className="h-11 px-5 rounded-2xl shush-brand-gradient text-[var(--shush-accent-fg)] text-sm font-display font-semibold flex items-center gap-2 active:scale-95 transition-transform"
              >
                <Send className="w-4 h-4" />
                <span>Share</span>
              </button>
            </div>
          </>
        ) : (
          <>
            {/* Mode Switcher: Photo | Video | Text */}
            <div className="flex items-center justify-center gap-4 text-xs font-semibold">
              {(
                [
                  { id: 'camera', label: 'Photo', icon: Camera },
                  { id: 'video', label: 'Video (30s)', icon: Video },
                  { id: 'text', label: 'Text Card', icon: Type },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    if (isRecordingVideo) stopVideoRecording();
                    setMode(m.id);
                  }}
                  className={`px-3 py-1.5 rounded-full flex items-center gap-1.5 transition-colors ${
                    mode === m.id ? 'bg-white text-black' : 'text-white/75'
                  }`}
                >
                  <m.icon className="w-3.5 h-3.5" />
                  <span>{m.label}</span>
                </button>
              ))}
            </div>

            <div className="flex items-center justify-around pt-1">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                aria-label="Pick from gallery"
                className="w-12 h-12 rounded-2xl bg-white/12 flex items-center justify-center active:scale-90 transition-transform"
              >
                <ImagePlus className="w-5 h-5" />
              </button>

              {mode === 'video' ? (
                <button
                  type="button"
                  onClick={handleToggleVideoRecord}
                  aria-label={isRecordingVideo ? 'Stop recording' : 'Record video moment'}
                  className="w-[74px] h-[74px] rounded-full border-4 border-white flex items-center justify-center active:scale-95 transition-transform"
                >
                  <div
                    className={`transition-all ${
                      isRecordingVideo ? 'w-7 h-7 rounded-md bg-red-500' : 'w-14 h-14 rounded-full bg-red-500'
                    }`}
                  />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleCapturePhoto}
                  aria-label="Take photo"
                  className="w-[74px] h-[74px] rounded-full border-4 border-white flex items-center justify-center active:scale-95 transition-transform"
                >
                  <div className="w-14 h-14 rounded-full bg-white" />
                </button>
              )}

              <button
                type="button"
                onClick={() => setMode('text')}
                aria-label="Create text moment"
                className="w-12 h-12 rounded-2xl bg-white/12 flex items-center justify-center active:scale-90 transition-transform"
              >
                <Type className="w-5 h-5" />
              </button>
            </div>
          </>
        )}
      </div>

      {/* Audience Privacy Picker Sheet */}
      {audienceSheetOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-end justify-center"
          onClick={() => setAudienceSheetOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[75vh] flex flex-col rounded-t-3xl bg-[var(--shush-surface)] text-[var(--shush-fg)] p-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-display font-bold">Who can see this Moment?</h3>
              <button
                type="button"
                onClick={() => setAudienceSheetOpen(false)}
                className="w-9 h-9 rounded-full flex items-center justify-center text-[var(--shush-muted)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'all', label: 'All Contacts' },
                  { id: 'except', label: 'Except…' },
                  { id: 'only', label: 'Close Friends' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setAudience(opt.id)}
                  className={`h-10 rounded-xl text-xs font-semibold border ${
                    audience === opt.id
                      ? 'bg-[var(--shush-accent)] text-[var(--shush-accent-fg)] border-transparent'
                      : 'bg-[var(--shush-bg)] border-[var(--shush-border)] text-[var(--shush-muted)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {audience !== 'all' && (
              <div className="flex-1 overflow-y-auto no-scrollbar space-y-1.5 pt-1">
                {shareableContacts.map((c) => {
                  const checked = audienceContactIds.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() =>
                        setAudienceContactIds((prev) =>
                          checked ? prev.filter((x) => x !== c.id) : [...prev, c.id]
                        )
                      }
                      className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl bg-[var(--shush-bg)] border border-[var(--shush-border)] text-sm"
                    >
                      <span className="truncate">{getContactDisplayName(c)}</span>
                      <span
                        className={`w-5 h-5 rounded-md flex items-center justify-center ${
                          checked
                            ? 'bg-[var(--shush-accent)] text-[var(--shush-accent-fg)]'
                            : 'border border-[var(--shush-border)]'
                        }`}
                      >
                        {checked && <Check className="w-3.5 h-3.5" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            <button
              type="button"
              onClick={() => setAudienceSheetOpen(false)}
              className="w-full h-11 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] text-xs font-semibold"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
