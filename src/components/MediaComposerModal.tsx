import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Crop,
  EyeOff,
  Pencil,
  Plus,
  RotateCw,
  Send,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { hapticTick } from '../transport/transportClient';
import { useBackHandler } from '../utils/backNavigation';

export interface ComposedMediaItem {
  id: string;
  file: File;
  previewUrl: string;
  isImage: boolean;
  caption: string;
}

interface MediaComposerModalProps {
  initialFiles: File[];
  contactName: string;
  onSend: (items: { file: File; caption: string; viewOnce: boolean }[]) => void;
  onClose: () => void;
}

type CropPreset = 'free' | '1:1' | '4:3' | '16:9';
type ToolMode = 'none' | 'draw' | 'blur';

const DRAW_COLORS = ['#FFFFFF', '#FF6B5A', '#FACC15', '#4ADE80', '#38BDF8', '#C084FC', '#111827'];

interface MarkupStroke {
  tool: 'draw' | 'blur';
  color: string;
  size: number;
  points: [number, number][];
}

export const MediaComposerModal: React.FC<MediaComposerModalProps> = ({
  initialFiles,
  contactName,
  onSend,
  onClose,
}) => {
  const [items, setItems] = useState<ComposedMediaItem[]>(() =>
    initialFiles.map((file, idx) => ({
      id: `mc-${Date.now()}-${idx}`,
      file,
      previewUrl: URL.createObjectURL(file),
      isImage: file.type.startsWith('image/'),
      caption: '',
    }))
  );
  const [activeIdx, setActiveIdx] = useState(0);
  const [viewOnce, setViewOnce] = useState(false);
  const [editingImage, setEditingImage] = useState(false);
  const [toolMode, setToolMode] = useState<ToolMode>('none');
  const [drawColor, setDrawColor] = useState(DRAW_COLORS[1]);
  const [rotationDeg, setRotationDeg] = useState(0);
  const [cropPreset, setCropPreset] = useState<CropPreset>('free');
  const [strokes, setStrokes] = useState<MarkupStroke[]>([]);
  const [savingEdit, setSavingEdit] = useState(false);

  const editCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const loadedImgRef = useRef<HTMLImageElement | null>(null);
  const drawingRef = useRef(false);
  const activeStrokeRef = useRef<MarkupStroke | null>(null);
  const addMoreInputRef = useRef<HTMLInputElement | null>(null);

  useBackHandler(true, 96, () => {
    if (editingImage) {
      setEditingImage(false);
      setToolMode('none');
      setStrokes([]);
      setRotationDeg(0);
      setCropPreset('free');
    } else {
      onClose();
    }
  });

  // Cleanup blob URLs on unmount
  const itemsRef = useRef(items);
  itemsRef.current = items;
  useEffect(() => {
    return () => {
      itemsRef.current.forEach((it) => URL.revokeObjectURL(it.previewUrl));
    };
  }, []);

  const currentItem = items[activeIdx] || items[0];

  // Render image into edit canvas with rotation, crop, draw, and privacy blur strokes
  const renderEditCanvas = (extraStroke?: MarkupStroke | null) => {
    const canvas = editCanvasRef.current;
    const img = loadedImgRef.current;
    if (!canvas || !img) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rad = (rotationDeg * Math.PI) / 180;
    const swapped = rotationDeg % 180 !== 0;
    const baseW = swapped ? img.naturalHeight : img.naturalWidth;
    const baseH = swapped ? img.naturalWidth : img.naturalHeight;

    let cropW = baseW;
    let cropH = baseH;
    if (cropPreset === '1:1') {
      const side = Math.min(baseW, baseH);
      cropW = side;
      cropH = side;
    } else if (cropPreset === '4:3') {
      if (baseW / baseH > 4 / 3) {
        cropH = baseH;
        cropW = Math.round(baseH * (4 / 3));
      } else {
        cropW = baseW;
        cropH = Math.round(baseW * (3 / 4));
      }
    } else if (cropPreset === '16:9') {
      if (baseW / baseH > 16 / 9) {
        cropH = baseH;
        cropW = Math.round(baseH * (16 / 9));
      } else {
        cropW = baseW;
        cropH = Math.round(baseW * (9 / 16));
      }
    }

    const maxDim = 1280;
    const scale = Math.min(1, maxDim / Math.max(cropW, cropH));
    const cw = Math.max(200, Math.round(cropW * scale));
    const ch = Math.max(200, Math.round(cropH * scale));
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }

    ctx.clearRect(0, 0, cw, ch);
    ctx.save();
    ctx.translate(cw / 2, ch / 2);
    ctx.rotate(rad);
    const drawW = img.naturalWidth * scale;
    const drawH = img.naturalHeight * scale;
    ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();

    const allStrokes = extraStroke ? [...strokes, extraStroke] : strokes;
    const refSpan = Math.min(cw, ch);
    for (const s of allStrokes) {
      if (s.points.length === 0) continue;
      if (s.tool === 'blur') {
        // Pixelated privacy redaction along stroke points
        const radius = Math.max(14, Math.round((s.size / 300) * refSpan));
        for (const [nx, ny] of s.points) {
          const px = Math.round(nx * cw);
          const py = Math.round(ny * ch);
          const bx = Math.max(0, px - radius);
          const by = Math.max(0, py - radius);
          const bw = Math.min(cw - bx, radius * 2);
          const bh = Math.min(ch - by, radius * 2);
          if (bw < 4 || bh < 4) continue;
          // Sample 6x6 blocks for crisp irreversible mosaic redaction
          const block = Math.max(8, Math.round(radius / 2.2));
          for (let x = bx; x < bx + bw; x += block) {
            for (let y = by; y < by + bh; y += block) {
              const dist = Math.hypot(x + block / 2 - px, y + block / 2 - py);
              if (dist > radius) continue;
              const sample = ctx.getImageData(
                Math.min(cw - 1, x),
                Math.min(ch - 1, y),
                1,
                1
              ).data;
              ctx.fillStyle = `rgb(${sample[0]},${sample[1]},${sample[2]})`;
              ctx.fillRect(x, y, Math.min(block, bx + bw - x), Math.min(block, by + bh - y));
            }
          }
        }
      } else {
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = s.color;
        ctx.lineWidth = Math.max(3, (s.size / 360) * refSpan);
        ctx.beginPath();
        ctx.moveTo(s.points[0][0] * cw, s.points[0][1] * ch);
        for (let i = 1; i < s.points.length; i++) {
          ctx.lineTo(s.points[i][0] * cw, s.points[i][1] * ch);
        }
        if (s.points.length === 1) {
          ctx.lineTo(s.points[0][0] * cw + 0.5, s.points[0][1] * ch + 0.5);
        }
        ctx.stroke();
        ctx.restore();
      }
    }
  };

  useEffect(() => {
    if (!editingImage || !currentItem?.isImage) return;
    const img = new Image();
    img.onload = () => {
      loadedImgRef.current = img;
      renderEditCanvas();
    };
    img.src = currentItem.previewUrl;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingImage, currentItem?.id]);

  useEffect(() => {
    if (editingImage) renderEditCanvas();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rotationDeg, cropPreset, strokes, editingImage]);

  const getCanvasNormPt = (e: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const rect = e.currentTarget.getBoundingClientRect();
    return [
      Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    ];
  };

  const handleEditPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (toolMode === 'none') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const stroke: MarkupStroke = {
      tool: toolMode,
      color: drawColor,
      size: toolMode === 'blur' ? 18 : 7,
      points: [getCanvasNormPt(e)],
    };
    activeStrokeRef.current = stroke;
    renderEditCanvas(stroke);
  };

  const handleEditPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || !activeStrokeRef.current) return;
    const pt = getCanvasNormPt(e);
    const pts = activeStrokeRef.current.points;
    const last = pts[pts.length - 1];
    if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) < 0.008) return;
    pts.push(pt);
    renderEditCanvas(activeStrokeRef.current);
  };

  const handleEditPointerUp = () => {
    if (!drawingRef.current || !activeStrokeRef.current) return;
    drawingRef.current = false;
    const done = activeStrokeRef.current;
    activeStrokeRef.current = null;
    setStrokes((prev) => [...prev, done]);
  };

  const applyImageEdits = async () => {
    const canvas = editCanvasRef.current;
    if (!canvas || !currentItem) return;
    setSavingEdit(true);
    try {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.9)
      );
      if (blob) {
        const editedFile = new File([blob], currentItem.file.name.replace(/\.\w+$/, '.jpg'), {
          type: 'image/jpeg',
        });
        const nextUrl = URL.createObjectURL(editedFile);
        setItems((prev) =>
          prev.map((it, i) => {
            if (i !== activeIdx) return it;
            URL.revokeObjectURL(it.previewUrl);
            return { ...it, file: editedFile, previewUrl: nextUrl };
          })
        );
        hapticTick(12);
      }
      setEditingImage(false);
      setToolMode('none');
      setStrokes([]);
      setRotationDeg(0);
      setCropPreset('free');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleAddMoreFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    const next = files.map((file, idx) => ({
      id: `mc-${Date.now()}-${idx}`,
      file,
      previewUrl: URL.createObjectURL(file),
      isImage: file.type.startsWith('image/'),
      caption: '',
    }));
    setItems((prev) => {
      const merged = [...prev, ...next];
      setActiveIdx(prev.length);
      return merged;
    });
  };

  const removeActiveItem = () => {
    if (items.length <= 1) {
      onClose();
      return;
    }
    hapticTick(8);
    const removed = items[activeIdx];
    URL.revokeObjectURL(removed.previewUrl);
    const next = items.filter((_, i) => i !== activeIdx);
    setItems(next);
    setActiveIdx(Math.max(0, activeIdx - 1));
  };

  const handleSendAll = () => {
    if (items.length === 0) return;
    hapticTick(14);
    onSend(
      items.map((it) => ({
        file: it.file,
        caption: it.caption.trim(),
        viewOnce,
      }))
    );
    onClose();
  };

  if (!currentItem) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black flex flex-col select-none">
      {/* Top Android Toolbar */}
      <div className="shrink-0 px-3 pt-[calc(0.6rem+env(safe-area-inset-top))] pb-2.5 flex items-center justify-between gap-2 bg-black/80 backdrop-blur-md z-20">
        <button
          type="button"
          onClick={() => {
            if (editingImage) {
              setEditingImage(false);
              setToolMode('none');
              setStrokes([]);
              setRotationDeg(0);
              setCropPreset('free');
            } else {
              onClose();
            }
          }}
          aria-label="Cancel"
          className="w-11 h-11 rounded-full bg-white/10 text-white flex items-center justify-center active:scale-95 transition-transform"
        >
          <X className="w-5 h-5" />
        </button>

        {editingImage ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                hapticTick(6);
                setRotationDeg((r) => (r + 90) % 360);
              }}
              aria-label="Rotate 90 degrees"
              className="w-10 h-10 rounded-xl bg-white/10 text-white flex items-center justify-center active:scale-95"
            >
              <RotateCw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                hapticTick(6);
                const order: CropPreset[] = ['free', '1:1', '4:3', '16:9'];
                setCropPreset(order[(order.indexOf(cropPreset) + 1) % order.length]);
              }}
              className={`h-10 px-2.5 rounded-xl text-[11.5px] font-semibold flex items-center gap-1 ${
                cropPreset !== 'free'
                  ? 'bg-[var(--shush-accent)] text-[var(--shush-accent-fg)]'
                  : 'bg-white/10 text-white'
              }`}
            >
              <Crop className="w-4 h-4" />
              <span>{cropPreset === 'free' ? 'Crop' : cropPreset}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                hapticTick(6);
                setToolMode((m) => (m === 'draw' ? 'none' : 'draw'));
              }}
              aria-label="Draw"
              className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                toolMode === 'draw'
                  ? 'bg-[var(--shush-accent)] text-[var(--shush-accent-fg)]'
                  : 'bg-white/10 text-white'
              }`}
            >
              <Pencil className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                hapticTick(6);
                setToolMode((m) => (m === 'blur' ? 'none' : 'blur'));
              }}
              aria-label="Privacy blur redaction"
              title="Blur faces or sensitive info"
              className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                toolMode === 'blur'
                  ? 'bg-[var(--shush-accent)] text-[var(--shush-accent-fg)]'
                  : 'bg-white/10 text-white'
              }`}
            >
              <EyeOff className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setStrokes((prev) => prev.slice(0, -1))}
              disabled={strokes.length === 0}
              aria-label="Undo"
              className="w-10 h-10 rounded-xl bg-white/10 text-white flex items-center justify-center disabled:opacity-35"
            >
              <Undo2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => void applyImageEdits()}
              disabled={savingEdit}
              className="h-10 px-3.5 rounded-xl bg-emerald-500 text-slate-950 text-[12.5px] font-bold flex items-center gap-1 active:scale-95"
            >
              <Check className="w-4 h-4" />
              Done
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            {currentItem.isImage && (
              <button
                type="button"
                onClick={() => {
                  hapticTick(8);
                  setEditingImage(true);
                }}
                className="h-10 px-3.5 rounded-full bg-white/12 text-white text-[12.5px] font-semibold flex items-center gap-1.5 active:scale-95"
              >
                <Pencil className="w-4 h-4" />
                Edit · Blur · Crop
              </button>
            )}
            {items.length > 1 && (
              <button
                type="button"
                onClick={removeActiveItem}
                aria-label="Remove item"
                className="w-10 h-10 rounded-full bg-white/10 text-rose-300 flex items-center justify-center active:scale-95"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Color Swatches Bar when Draw Mode is active */}
      {editingImage && toolMode === 'draw' && (
        <div className="shrink-0 px-4 py-2 flex items-center justify-center gap-2.5 bg-black/75">
          {DRAW_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setDrawColor(c)}
              className={`w-7 h-7 rounded-full border border-white/30 ${
                drawColor === c ? 'ring-2 ring-white scale-115' : ''
              }`}
              style={{ backgroundColor: c }}
            />
          ))}
        </div>
      )}

      {editingImage && toolMode === 'blur' && (
        <div className="shrink-0 px-4 py-1.5 text-center text-[11.5px] text-white/75 bg-black/75">
          Drag over faces, text, or numbers to permanently pixelate before sending
        </div>
      )}

      {/* Main Media Preview / Edit Canvas */}
      <div className="flex-1 min-h-0 flex items-center justify-center p-3 overflow-hidden">
        {editingImage && currentItem.isImage ? (
          <canvas
            ref={editCanvasRef}
            onPointerDown={handleEditPointerDown}
            onPointerMove={handleEditPointerMove}
            onPointerUp={handleEditPointerUp}
            onPointerCancel={handleEditPointerUp}
            className="max-w-full max-h-full object-contain rounded-xl touch-none"
          />
        ) : currentItem.isImage ? (
          <img
            src={currentItem.previewUrl}
            alt={currentItem.file.name}
            className="max-w-full max-h-full object-contain rounded-xl"
          />
        ) : (
          <video
            src={currentItem.previewUrl}
            controls
            playsInline
            className="max-w-full max-h-full rounded-xl"
          />
        )}
      </div>

      {/* Bottom Thumbnail Strip + Caption + View-Once + Send */}
      {!editingImage && (
        <div className="shrink-0 px-3 pt-2 pb-[calc(0.75rem+env(safe-area-inset-bottom))] bg-black/85 backdrop-blur-md border-t border-white/10 space-y-2.5">
          {/* Multi-pick filmstrip */}
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
            {items.map((it, idx) => (
              <button
                key={it.id}
                type="button"
                onClick={() => setActiveIdx(idx)}
                className={`relative w-12 h-12 rounded-xl overflow-hidden shrink-0 border-2 transition-all ${
                  idx === activeIdx ? 'border-[var(--shush-accent)] scale-105' : 'border-white/15 opacity-70'
                }`}
              >
                {it.isImage ? (
                  <img src={it.previewUrl} alt="" className="w-full h-full object-cover" />
                ) : (
                  <div className="w-full h-full bg-slate-800 text-[10px] text-white flex items-center justify-center font-mono">
                    VID
                  </div>
                )}
              </button>
            ))}
            <button
              type="button"
              onClick={() => addMoreInputRef.current?.click()}
              aria-label="Add more photos"
              className="w-12 h-12 rounded-xl border border-dashed border-white/30 bg-white/5 text-white/80 flex items-center justify-center shrink-0 active:scale-95"
            >
              <Plus className="w-5 h-5" />
            </button>
            <input
              ref={addMoreInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={handleAddMoreFiles}
              className="hidden"
            />
          </div>

          {/* Caption + View-Once Toggle + Send */}
          <div className="flex items-center gap-2">
            <div className="flex-1 min-w-0 flex items-center gap-1.5 rounded-full bg-white/12 px-3.5 min-h-[46px]">
              <input
                type="text"
                value={currentItem.caption}
                onChange={(e) => {
                  const val = e.target.value;
                  setItems((prev) =>
                    prev.map((it, i) => (i === activeIdx ? { ...it, caption: val } : it))
                  );
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSendAll();
                  }
                }}
                placeholder={`Add a caption for ${contactName}...`}
                className="flex-1 min-w-0 bg-transparent text-[14px] text-white placeholder:text-white/55 focus:outline-none py-2"
              />
              <button
                type="button"
                onClick={() => {
                  hapticTick(10);
                  setViewOnce((v) => !v);
                }}
                aria-label="Toggle View Once"
                title={viewOnce ? 'View Once enabled' : 'Send as View Once'}
                className={`w-8 h-8 rounded-full border-2 text-[12px] font-mono font-bold flex items-center justify-center shrink-0 transition-all ${
                  viewOnce
                    ? 'border-[var(--shush-accent)] bg-[var(--shush-accent)] text-[var(--shush-accent-fg)]'
                    : 'border-dashed border-white/55 text-white/75'
                }`}
              >
                1
              </button>
            </div>

            <button
              type="button"
              onClick={handleSendAll}
              aria-label="Send media"
              className="w-12 h-12 rounded-full shush-brand-gradient text-[var(--shush-accent-fg)] flex items-center justify-center shrink-0 active:scale-95 transition-transform shush-brand-shadow"
            >
              <Send className="w-5 h-5 translate-x-[1px]" />
            </button>
          </div>

          {viewOnce && (
            <p className="text-[11px] text-center text-[var(--shush-accent)] font-medium">
              View Once active · Photo disappears right after {contactName} opens it
            </p>
          )}
        </div>
      )}
    </div>
  );
};
