import React, { useEffect, useRef, useState } from 'react';
import { Check, Eraser, Pencil, Send, Sparkles, Trash2, Undo2, X } from 'lucide-react';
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

const COLORS = ['#F4F7FA', '#FF6B5A', '#FFA52B', '#2DD4BF', '#60A5FA', '#C084FC', '#4ADE80'];
const SIZES = [3, 6, 12];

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
  const [color, setColor] = useState(COLORS[1]);
  const [brushSize, setBrushSize] = useState(6);
  const [isEraser, setIsEraser] = useState(false);
  const [savedStickerFeedback, setSavedStickerFeedback] = useState(false);

  const activeStrokeRef = useRef<SketchStroke | null>(null);
  const drawingRef = useRef(false);
  const lastLiveEmitAtRef = useRef(0);

  const renderStrokes = (extraStroke?: SketchStroke | null) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Subtle dark dot grid for diagram & map clarity
    ctx.fillStyle = '#070E16';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    for (let x = 24; x < w; x += 28) {
      for (let y = 24; y < h; y += 28) {
        ctx.fillRect(x, y, 1.5, 1.5);
      }
    }

    const list = extraStroke
      ? [...strokes.filter((s) => s.id !== extraStroke.id), extraStroke]
      : strokes;
    for (const s of list) {
      if (s.points.length === 0) continue;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = s.isEraser ? '#070E16' : s.color;
      ctx.lineWidth = (s.size / 360) * w;
      ctx.beginPath();
      const [x0, y0] = s.points[0];
      ctx.moveTo(x0 * w, y0 * h);
      for (let i = 1; i < s.points.length; i++) {
        const [xi, yi] = s.points[i];
        ctx.lineTo(xi * w, yi * h);
      }
      if (s.points.length === 1) {
        ctx.lineTo(x0 * w + 0.5, y0 * h + 0.5);
      }
      ctx.stroke();
      ctx.restore();
    }
  };

  useEffect(() => {
    renderStrokes(activeStrokeRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strokes]);

  const getNormalizedPoint = (e: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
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
    if (dist < 0.004) return;
    pts.push(pt);
    renderStrokes(activeStrokeRef.current);

    // Stream live updates while drawing when both contacts are in co-canvas together
    const now = Date.now();
    if (isPeerInSketch && now - lastLiveEmitAtRef.current >= 90) {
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
    off.width = 256;
    off.height = 256;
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
      ctx.lineWidth = (s.size / 360) * 256;
      ctx.beginPath();
      ctx.moveTo(s.points[0][0] * 256, s.points[0][1] * 256);
      for (let i = 1; i < s.points.length; i++) {
        ctx.lineTo(s.points[i][0] * 256, s.points[i][1] * 256);
      }
      if (s.points.length === 1) {
        ctx.lineTo(s.points[0][0] * 256 + 0.5, s.points[0][1] * 256 + 0.5);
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
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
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

  return (
    <div className="absolute inset-0 z-50 bg-[#050A10] flex flex-col">
      {/* Header */}
      <div className="shrink-0 px-4 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-3 flex items-center justify-between gap-2 border-b border-white/10">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="font-display text-[16px] font-bold text-white truncate">
              Live Sketch · {contactName}
            </h3>
            {isPeerInSketch && (
              <span className="inline-block w-2 h-2 rounded-full bg-emerald-400 shrink-0 animate-pulse" />
            )}
          </div>
          <p className="text-[11.5px] text-white/65 truncate mt-0.5">
            {isPeerInSketch
              ? `Drawing together live with ${contactName}`
              : isPeerOnline
                ? `Opens live automatically when ${contactName} is in this chat`
                : 'Solo sketch pad · send as a snapshot anytime'}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close sketch pad"
          className="w-11 h-11 rounded-full bg-white/10 text-white flex items-center justify-center active:scale-95 transition-transform shrink-0"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Responsive Square Canvas */}
      <div className="flex-1 min-h-0 flex items-center justify-center p-4 overflow-hidden">
        <div className="w-full max-w-[min(100%,400px)] aspect-square rounded-2xl overflow-hidden border border-white/15 shadow-2xl">
          <canvas
            ref={canvasRef}
            width={720}
            height={720}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishStroke}
            onPointerCancel={finishStroke}
            className="w-full h-full touch-none cursor-crosshair block"
          />
        </div>
      </div>

      {/* Drawing Controls */}
      <div className="shrink-0 px-4 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))] border-t border-white/10 bg-[#0A131E] space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {COLORS.map((c) => (
              <button
                type="button"
                key={c}
                onClick={() => {
                  setColor(c);
                  setIsEraser(false);
                }}
                aria-label={`Color ${c}`}
                className={`w-7 h-7 rounded-full transition-transform ${
                  !isEraser && color === c
                    ? 'scale-115 ring-2 ring-white ring-offset-2 ring-offset-[#0A131E]'
                    : ''
                }`}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setIsEraser((v) => !v)}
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

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {SIZES.map((sz) => (
              <button
                type="button"
                key={sz}
                onClick={() => setBrushSize(sz)}
                aria-label={`Brush size ${sz}`}
                className={`w-10 h-10 rounded-xl flex items-center justify-center border ${
                  brushSize === sz ? 'border-white bg-white/15' : 'border-white/10 bg-white/5'
                }`}
              >
                <span
                  className="rounded-full bg-white block"
                  style={{ width: Math.min(14, sz + 3), height: Math.min(14, sz + 3) }}
                />
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleSaveSticker}
              disabled={strokes.length === 0}
              className="h-11 px-3.5 rounded-xl bg-white/10 text-white text-[12px] font-semibold flex items-center gap-1.5 disabled:opacity-35 active:scale-95 transition-transform"
            >
              {savedStickerFeedback ? (
                <Check className="w-4 h-4 text-emerald-400" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              {savedStickerFeedback ? 'Saved!' : 'Sticker'}
            </button>
            <button
              type="button"
              onClick={handleSend}
              disabled={strokes.length === 0}
              className="h-11 px-4 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] text-[13px] font-semibold flex items-center gap-1.5 disabled:opacity-35 active:scale-95 transition-transform"
            >
              <Send className="w-4 h-4" />
              Send
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
