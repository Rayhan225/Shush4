import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Eraser,
  Maximize2,
  Minimize2,
  Pencil,
  RotateCw,
  Send,
  Sparkles,
  Sun,
  Moon,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import type { SketchStroke } from '../types/shush';
import { hapticTick } from '../transport/transportClient';

interface LiveSketchModalProps {
  contactName: string;
  isPeerOnline: boolean;
  isPeerInSketch: boolean;
  strokes: SketchStroke[];
  onAddLocalStroke: (stroke: SketchStroke) => void;
  onUndoLocal: () => void;
  onClearAll: () => void;
  onSendSnapshot: (dataUrl: string) => void;
  onSaveAsSticker: (dataUrl: string) => void;
  onClose: () => void;
}

const COLORS = [
  '#F4F7FA',
  '#FF6B5A',
  '#FFA52B',
  '#FACC15',
  '#4ADE80',
  '#2DD4BF',
  '#60A5FA',
  '#C084FC',
  '#111827',
];
const SIZES = [3, 6, 12, 20];

export const LiveSketchModal: React.FC<LiveSketchModalProps> = ({
  contactName,
  isPeerOnline,
  isPeerInSketch,
  strokes,
  onAddLocalStroke,
  onUndoLocal,
  onClearAll,
  onSendSnapshot,
  onSaveAsSticker,
  onClose,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [color, setColor] = useState(COLORS[1]);
  const [brushSize, setBrushSize] = useState(6);
  const [isEraser, setIsEraser] = useState(false);
  const [lightPaper, setLightPaper] = useState(false);
  const [landscapeMode, setLandscapeMode] = useState(false);
  const [hideControls, setHideControls] = useState(false);
  const [savedStickerFeedback, setSavedStickerFeedback] = useState(false);
  const [stageDims, setStageDims] = useState<{ w: number; h: number }>({ w: 900, h: 1200 });

  const activeStrokeRef = useRef<SketchStroke | null>(null);
  const drawingRef = useRef(false);
  const lastLiveEmitAtRef = useRef(0);

  // Attempt native Android screen orientation lock when toggling landscape mode (fallback: CSS 90deg full-screen stage)
  const toggleLandscapeMode = useCallback(() => {
    hapticTick(10);
    setLandscapeMode((prev) => {
      const next = !prev;
      try {
        const ori = window.screen?.orientation as
          | (ScreenOrientation & { lock?: (o: string) => Promise<void>; unlock?: () => void })
          | undefined;
        if (next && ori?.lock) {
          void ori.lock('landscape').catch(() => {});
        } else if (!next && ori?.unlock) {
          ori.unlock();
        }
      } catch {
        // Fallback CSS rotated landscape stage handles portrait-locked webviews seamlessly
      }
      return next;
    });
  }, []);

  useEffect(() => {
    return () => {
      try {
        const ori = window.screen?.orientation as
          | (ScreenOrientation & { unlock?: () => void })
          | undefined;
        ori?.unlock?.();
      } catch {
        // Ignore
      }
    };
  }, []);

  // Dynamically match canvas pixel buffer to full stage dimensions (crisp high-DPI full-bleed canvas)
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const syncSize = () => {
      const rect = el.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cssW = Math.max(240, landscapeMode ? rect.height : rect.width);
      const cssH = Math.max(240, landscapeMode ? rect.width : rect.height);
      const w = Math.round(cssW * dpr);
      const h = Math.round(cssH * dpr);
      setStageDims((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(el);
    window.addEventListener('resize', syncSize);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', syncSize);
    };
  }, [landscapeMode, hideControls]);

  const bgColor = lightPaper ? '#F8FAFC' : '#070E16';
  const dotColor = lightPaper ? 'rgba(15,23,42,0.10)' : 'rgba(255,255,255,0.06)';

  const renderStrokes = useCallback(
    (extraStroke?: SketchStroke | null) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = dotColor;
      const spacing = Math.max(28, Math.round(Math.min(w, h) / 22));
      for (let x = spacing; x < w; x += spacing) {
        for (let y = spacing; y < h; y += spacing) {
          ctx.fillRect(x, y, 2, 2);
        }
      }

      const list = extraStroke
        ? [...strokes.filter((s) => s.id !== extraStroke.id), extraStroke]
        : strokes;
      const refSpan = Math.min(w, h);
      for (const s of list) {
        if (s.points.length === 0) continue;
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = s.isEraser ? bgColor : s.color;
        ctx.lineWidth = Math.max(2, (s.size / 360) * refSpan);
        ctx.beginPath();
        const [x0, y0] = s.points[0];
        ctx.moveTo(x0 * w, y0 * h);
        if (s.points.length === 1) {
          ctx.lineTo(x0 * w + 0.5, y0 * h + 0.5);
        } else {
          for (let i = 1; i < s.points.length - 1; i++) {
            const [xi, yi] = s.points[i];
            const [xn, yn] = s.points[i + 1];
            const midX = ((xi + xn) * 0.5) * w;
            const midY = ((yi + yn) * 0.5) * h;
            ctx.quadraticCurveTo(xi * w, yi * h, midX, midY);
          }
          const [xl, yl] = s.points[s.points.length - 1];
          ctx.lineTo(xl * w, yl * h);
        }
        ctx.stroke();
        ctx.restore();
      }
    },
    [bgColor, dotColor, strokes]
  );

  useEffect(() => {
    renderStrokes(activeStrokeRef.current);
  }, [renderStrokes, stageDims]);

  const getNormalizedPoint = (e: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    if (landscapeMode) {
      // Container is rotated 90deg clockwise, so visual screen Y maps to canvas X and screen X inverted maps to canvas Y
      const nx = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      const ny = Math.max(0, Math.min(1, 1 - (e.clientX - rect.left) / rect.width));
      return [Number(nx.toFixed(4)), Number(ny.toFixed(4))];
    }
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return [Number(x.toFixed(4)), Number(y.toFixed(4))];
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const pt = getNormalizedPoint(e);
    const stroke: SketchStroke = {
      id: `stk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      color,
      size: isEraser ? brushSize * 2.4 : brushSize,
      isEraser,
      points: [pt],
    };
    activeStrokeRef.current = stroke;
    renderStrokes(stroke);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || !activeStrokeRef.current) return;
    const pt = getNormalizedPoint(e);
    const pts = activeStrokeRef.current.points;
    const last = pts[pts.length - 1];
    const dist = Math.hypot(pt[0] - last[0], pt[1] - last[1]);
    if (dist < 0.003) return;
    pts.push(pt);
    renderStrokes(activeStrokeRef.current);

    const now = Date.now();
    if (isPeerInSketch && now - lastLiveEmitAtRef.current >= 85) {
      lastLiveEmitAtRef.current = now;
      onAddLocalStroke({ ...activeStrokeRef.current, points: [...pts] });
    }
  };

  const finishStroke = () => {
    if (!drawingRef.current || !activeStrokeRef.current) return;
    drawingRef.current = false;
    const finished = activeStrokeRef.current;
    activeStrokeRef.current = null;
    if (finished.points.length > 0) {
      onAddLocalStroke({ ...finished, points: [...finished.points] });
    }
  };

  const exportTransparentSticker = (): string => {
    const off = document.createElement('canvas');
    off.width = 512;
    off.height = 512;
    const ctx = off.getContext('2d');
    if (!ctx) return '';
    for (const s of strokes) {
      if (s.points.length === 0) continue;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (s.isEraser) {
        ctx.globalCompositeOperation = 'destination-out';
        ctx.strokeStyle = 'rgba(0,0,0,1)';
      } else {
        ctx.strokeStyle = s.color;
      }
      ctx.lineWidth = (s.size / 360) * 512;
      ctx.beginPath();
      ctx.moveTo(s.points[0][0] * 512, s.points[0][1] * 512);
      for (let i = 1; i < s.points.length; i++) {
        ctx.lineTo(s.points[i][0] * 512, s.points[i][1] * 512);
      }
      if (s.points.length === 1) {
        ctx.lineTo(s.points[0][0] * 512 + 0.5, s.points[0][1] * 512 + 0.5);
      }
      ctx.stroke();
      ctx.restore();
    }
    return off.toDataURL('image/png');
  };

  const handleSend = () => {
    const canvas = canvasRef.current;
    if (!canvas || strokes.length === 0) return;
    hapticTick(14);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
    onSendSnapshot(dataUrl);
    onClose();
  };

  const handleSaveSticker = () => {
    if (strokes.length === 0) return;
    const dataUrl = exportTransparentSticker();
    if (!dataUrl) return;
    hapticTick([10, 30, 12]);
    onSaveAsSticker(dataUrl);
    setSavedStickerFeedback(true);
    setTimeout(() => setSavedStickerFeedback(false), 1800);
  };

  // Full-bleed inner UI — rotates 90deg seamlessly when landscapeMode is toggled on portrait phones
  const innerContent = (
    <div className="w-full h-full flex flex-col bg-[#050A10] relative overflow-hidden select-none">
      {/* Compact Floating Top Header */}
      <div
        className={`shrink-0 px-3 ${
          landscapeMode ? 'pt-2 pb-1.5' : 'pt-[calc(0.5rem+env(safe-area-inset-top))] pb-2'
        } flex items-center justify-between gap-2 bg-[#07101A]/90 backdrop-blur-md border-b border-white/10 z-20`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sketch pad"
            className="w-10 h-10 rounded-full bg-white/10 text-white flex items-center justify-center active:scale-95 transition-transform shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h3 className="font-display text-[14.5px] font-bold text-white truncate">
                Sketch · {contactName}
              </h3>
              {isPeerInSketch && (
                <span className="text-[10.5px] font-semibold text-emerald-400 shrink-0">
                  Live
                </span>
              )}
            </div>
            {!landscapeMode && (
              <p className="text-[11px] text-white/55 truncate">
                {isPeerInSketch
                  ? `Drawing live with ${contactName}`
                  : isPeerOnline
                    ? 'Syncs live when both open Sketch'
                    : 'Full-canvas sketch pad'}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              hapticTick(6);
              setLightPaper((v) => !v);
            }}
            aria-label={lightPaper ? 'Dark board' : 'Light paper'}
            title={lightPaper ? 'Dark board' : 'Light paper'}
            className="w-10 h-10 rounded-xl bg-white/10 text-white flex items-center justify-center active:scale-95 transition-transform"
          >
            {lightPaper ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={toggleLandscapeMode}
            aria-label={landscapeMode ? 'Switch to portrait' : 'Switch to landscape'}
            title={landscapeMode ? 'Portrait mode' : 'Landscape mode'}
            className={`h-10 px-2.5 rounded-xl flex items-center gap-1.5 text-[11.5px] font-semibold active:scale-95 transition-transform ${
              landscapeMode
                ? 'bg-[var(--shush-accent)] text-[var(--shush-accent-fg)]'
                : 'bg-white/10 text-white'
            }`}
          >
            <RotateCw className="w-4 h-4" />
            <span>{landscapeMode ? 'Portrait' : 'Landscape'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              hapticTick(6);
              setHideControls((v) => !v);
            }}
            aria-label={hideControls ? 'Show tools' : 'Maximize canvas'}
            title={hideControls ? 'Show tools' : 'Full canvas'}
            className="w-10 h-10 rounded-xl bg-white/10 text-white flex items-center justify-center active:scale-95 transition-transform"
          >
            {hideControls ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Edge-to-Edge Maximized Drawing Stage */}
      <div ref={stageRef} className="flex-1 min-h-0 w-full relative overflow-hidden">
        <canvas
          ref={canvasRef}
          width={stageDims.w}
          height={stageDims.h}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
          className="w-full h-full touch-none cursor-crosshair block"
        />

        {/* Quick Floating Send + Show Tools when canvas is maximized */}
        {hideControls && (
          <div className="absolute bottom-4 right-4 flex items-center gap-2 z-20">
            <button
              type="button"
              onClick={() => {
                hapticTick(8);
                onUndoLocal();
              }}
              disabled={strokes.length === 0}
              aria-label="Undo"
              className="w-11 h-11 rounded-full bg-black/70 backdrop-blur-md border border-white/15 text-white flex items-center justify-center disabled:opacity-35"
            >
              <Undo2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleSend}
              disabled={strokes.length === 0}
              className="h-11 px-4 rounded-full shush-brand-gradient text-[var(--shush-accent-fg)] text-[13px] font-semibold flex items-center gap-1.5 shadow-xl disabled:opacity-35"
            >
              <Send className="w-4 h-4" />
              Send
            </button>
          </div>
        )}
      </div>

      {/* Compact Tool Dock (Single Row in Landscape, Slim 2-Row in Portrait) */}
      {!hideControls && (
        <div
          className={`shrink-0 px-3 pt-2 ${
            landscapeMode ? 'pb-2' : 'pb-[calc(0.65rem+env(safe-area-inset-bottom))]'
          } border-t border-white/10 bg-[#0A131E]/95 backdrop-blur-md ${
            landscapeMode ? 'flex items-center justify-between gap-2' : 'space-y-2'
          }`}
        >
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
              {COLORS.map((c) => (
                <button
                  type="button"
                  key={c}
                  onClick={() => {
                    hapticTick(5);
                    setColor(c);
                    setIsEraser(false);
                  }}
                  aria-label={`Color ${c}`}
                  className={`w-7 h-7 rounded-full shrink-0 border border-white/20 transition-transform ${
                    !isEraser && color === c
                      ? 'scale-110 ring-2 ring-white ring-offset-2 ring-offset-[#0A131E]'
                      : ''
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => {
                  hapticTick(6);
                  setIsEraser((v) => !v);
                }}
                aria-label="Toggle eraser"
                className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                  isEraser ? 'bg-white text-black' : 'bg-white/10 text-white'
                }`}
              >
                {isEraser ? <Eraser className="w-4 h-4" /> : <Pencil className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  hapticTick(8);
                  onUndoLocal();
                }}
                disabled={strokes.length === 0}
                aria-label="Undo"
                className="w-10 h-10 rounded-xl bg-white/10 text-white flex items-center justify-center disabled:opacity-35"
              >
                <Undo2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  hapticTick(10);
                  onClearAll();
                }}
                disabled={strokes.length === 0}
                aria-label="Clear canvas"
                className="w-10 h-10 rounded-xl bg-white/10 text-rose-300 flex items-center justify-center disabled:opacity-35"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-1">
              {SIZES.map((sz) => (
                <button
                  type="button"
                  key={sz}
                  onClick={() => {
                    hapticTick(5);
                    setBrushSize(sz);
                  }}
                  aria-label={`Brush size ${sz}`}
                  className={`w-9 h-9 rounded-xl flex items-center justify-center border ${
                    brushSize === sz ? 'border-white bg-white/15' : 'border-white/10 bg-white/5'
                  }`}
                >
                  <span
                    className="rounded-full bg-white block"
                    style={{ width: Math.min(16, sz + 2), height: Math.min(16, sz + 2) }}
                  />
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleSaveSticker}
                disabled={strokes.length === 0}
                className="h-10 px-3 rounded-xl bg-white/10 text-white text-[12px] font-semibold flex items-center gap-1.5 disabled:opacity-35 active:scale-95 transition-transform"
              >
                {savedStickerFeedback ? (
                  <Check className="w-4 h-4 text-emerald-400" />
                ) : (
                  <Sparkles className="w-4 h-4" />
                )}
                <span>{savedStickerFeedback ? 'Saved' : 'Sticker'}</span>
              </button>
              <button
                type="button"
                onClick={handleSend}
                disabled={strokes.length === 0}
                className="h-10 px-4 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] text-[13px] font-semibold flex items-center gap-1.5 disabled:opacity-35 active:scale-95 transition-transform"
              >
                <Send className="w-4 h-4" />
                <span>Send</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  if (landscapeMode) {
    return (
      <div className="fixed inset-0 z-50 bg-[#050A10] overflow-hidden">
        <div
          className="absolute top-1/2 left-1/2 origin-center"
          style={{
            width: '100vh',
            height: '100vw',
            transform: 'translate(-50%, -50%) rotate(90deg)',
          }}
        >
          {innerContent}
        </div>
      </div>
    );
  }

  return <div className="fixed inset-0 z-50 bg-[#050A10]">{innerContent}</div>;
};
