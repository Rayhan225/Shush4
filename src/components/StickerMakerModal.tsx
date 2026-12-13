import React, { useEffect, useRef, useState } from 'react';
import { Check, Eraser, Image as ImageIcon, Pencil, RotateCcw, Sparkles, Wand2, X } from 'lucide-react';
import { hapticTick } from '../transport/transportClient';

interface StickerMakerModalProps {
  onSaveSticker: (dataUrl: string, label?: string) => void;
  onClose: () => void;
}

const DOODLE_COLORS = ['#F4F7FA', '#FF5E6A', '#FFA52B', '#2DD4BF', '#60A5FA', '#C084FC', '#FACC15'];

export const StickerMakerModal: React.FC<StickerMakerModalProps> = ({ onSaveSticker, onClose }) => {
  const [mode, setMode] = useState<'photo' | 'doodle'>('photo');
  const [label, setLabel] = useState('');
  const [hasPhoto, setHasPhoto] = useState(false);
  const [cutoutDone, setCutoutDone] = useState(false);
  const [tolerance, setTolerance] = useState(38);
  const [eraserSize, setEraserSize] = useState(22);
  const [doodleColor, setDoodleColor] = useState(DOODLE_COLORS[1]);
  const [doodleEraser, setDoodleEraser] = useState(false);
  const [hasDoodle, setHasDoodle] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const originalPhotoRef = useRef<HTMLImageElement | null>(null);
  const drawingRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const drawPhotoToCanvas = (img: HTMLImageElement) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Center-crop into square 256x256
    const side = Math.min(img.width, img.height);
    const sx = (img.width - side) / 2;
    const sy = (img.height - side) / 2;
    ctx.drawImage(img, sx, sy, side, side, 0, 0, canvas.width, canvas.height);
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (mode === 'photo' && originalPhotoRef.current) {
      drawPhotoToCanvas(originalPhotoRef.current);
      setCutoutDone(false);
    }
  }, [mode]);

  const handlePhotoSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        originalPhotoRef.current = img;
        setHasPhoto(true);
        setCutoutDone(false);
        drawPhotoToCanvas(img);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  // On-device edge-connected flood-fill background cutout (zero network, instant)
  const handleAutoCutout = () => {
    const canvas = canvasRef.current;
    if (!canvas || !hasPhoto) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    hapticTick(12);
    const w = canvas.width;
    const h = canvas.height;
    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;

    // Sample 4 corners to detect background color
    const corners = [
      0,
      (w - 1) * 4,
      (h - 1) * w * 4,
      ((h - 1) * w + (w - 1)) * 4,
    ];
    let bgR = 0;
    let bgG = 0;
    let bgB = 0;
    for (const idx of corners) {
      bgR += data[idx];
      bgG += data[idx + 1];
      bgB += data[idx + 2];
    }
    bgR /= 4;
    bgG /= 4;
    bgB /= 4;

    const visited = new Uint8Array(w * h);
    const queue = new Int32Array(w * h);
    let head = 0;
    let tail = 0;

    const pushIfSeed = (x: number, y: number) => {
      const pos = y * w + x;
      if (visited[pos]) return;
      visited[pos] = 1;
      queue[tail++] = pos;
    };

    for (let x = 0; x < w; x++) {
      pushIfSeed(x, 0);
      pushIfSeed(x, h - 1);
    }
    for (let y = 0; y < h; y++) {
      pushIfSeed(0, y);
      pushIfSeed(w - 1, y);
    }

    const threshold = tolerance * 2.2;
    while (head < tail) {
      const pos = queue[head++];
      const idx = pos * 4;
      const dr = data[idx] - bgR;
      const dg = data[idx + 1] - bgG;
      const db = data[idx + 2] - bgB;
      const dist = Math.sqrt(dr * dr + dg * dg + db * db);
      if (dist <= threshold) {
        data[idx + 3] = 0; // Erase background pixel
        const x = pos % w;
        const y = (pos - x) / w;
        if (x > 0 && !visited[pos - 1]) {
          visited[pos - 1] = 1;
          queue[tail++] = pos - 1;
        }
        if (x < w - 1 && !visited[pos + 1]) {
          visited[pos + 1] = 1;
          queue[tail++] = pos + 1;
        }
        if (y > 0 && !visited[pos - w]) {
          visited[pos - w] = 1;
          queue[tail++] = pos - w;
        }
        if (y < h - 1 && !visited[pos + w]) {
          visited[pos + w] = 1;
          queue[tail++] = pos + w;
        }
      }
    }

    ctx.putImageData(imgData, 0, 0);
    setCutoutDone(true);
  };

  const getCanvasPt = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const applyBrush = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (mode === 'photo' || doodleEraser) {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.strokeStyle = 'rgba(0,0,0,1)';
      ctx.lineWidth = eraserSize;
    } else {
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = doodleColor;
      ctx.lineWidth = 10;
    }

    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
    ctx.restore();
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (mode === 'photo' && !hasPhoto) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const pt = getCanvasPt(e);
    lastPtRef.current = pt;
    applyBrush(pt, { x: pt.x + 0.5, y: pt.y + 0.5 });
    if (mode === 'doodle') setHasDoodle(true);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || !lastPtRef.current) return;
    const pt = getCanvasPt(e);
    applyBrush(lastPtRef.current, pt);
    lastPtRef.current = pt;
  };

  const onPointerUp = () => {
    drawingRef.current = false;
    lastPtRef.current = null;
  };

  const handleReset = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (mode === 'photo' && originalPhotoRef.current) {
      drawPhotoToCanvas(originalPhotoRef.current);
      setCutoutDone(false);
    } else {
      setHasDoodle(false);
    }
  };

  const handleSave = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    hapticTick([10, 25, 12]);
    // Export compact WebP (or PNG fallback) for minimal device storage (~15-35 KB)
    let dataUrl = canvas.toDataURL('image/webp', 0.85);
    if (!dataUrl.startsWith('data:image/webp')) {
      dataUrl = canvas.toDataURL('image/png');
    }
    onSaveSticker(dataUrl, label.trim() || undefined);
    onClose();
  };

  const canSave = (mode === 'photo' && hasPhoto) || (mode === 'doodle' && hasDoodle);

  return (
    <div
      className="absolute inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end justify-center"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full bg-[var(--shush-surface)] border-t border-[var(--shush-border)] rounded-t-3xl px-4 pt-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-3.5 max-h-[92%] overflow-y-auto no-scrollbar"
      >
        <div className="w-10 h-1.5 rounded-full bg-[var(--shush-border)] mx-auto" />
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-[16px] font-display font-bold text-[var(--shush-fg)]">Sticker Maker</h3>
            <p className="text-[11px] text-[var(--shush-muted)]">
              Create locally on your device · zero upload
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sticker maker"
            className="w-11 h-11 rounded-full bg-[var(--shush-elevated)] text-[var(--shush-muted)] flex items-center justify-center active:scale-95 transition-transform"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-[var(--shush-elevated)]">
          <button
            type="button"
            onClick={() => setMode('photo')}
            className={`h-10 rounded-xl text-[12px] font-semibold flex items-center justify-center gap-1.5 transition ${
              mode === 'photo'
                ? 'shush-brand-gradient text-[var(--shush-accent-fg)] shadow-xs'
                : 'text-[var(--shush-muted)]'
            }`}
          >
            <ImageIcon className="w-3.5 h-3.5" />
            From Photo
          </button>
          <button
            type="button"
            onClick={() => setMode('doodle')}
            className={`h-10 rounded-xl text-[12px] font-semibold flex items-center justify-center gap-1.5 transition ${
              mode === 'doodle'
                ? 'shush-brand-gradient text-[var(--shush-accent-fg)] shadow-xs'
                : 'text-[var(--shush-muted)]'
            }`}
          >
            <Pencil className="w-3.5 h-3.5" />
            From Doodle
          </button>
        </div>

        {/* Checkerboard Canvas Preview */}
        <div className="flex flex-col items-center">
          <div
            className="relative w-60 h-60 rounded-2xl overflow-hidden border border-[var(--shush-border)]"
            style={{
              backgroundImage:
                'linear-gradient(45deg, rgba(255,255,255,0.06) 25%, transparent 25%), linear-gradient(-45deg, rgba(255,255,255,0.06) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(255,255,255,0.06) 75%), linear-gradient(-45deg, transparent 75%, rgba(255,255,255,0.06) 75%)',
              backgroundSize: '18px 18px',
              backgroundPosition: '0 0, 0 9px, 9px -9px, -9px 0',
              backgroundColor: '#0E1722',
            }}
          >
            <canvas
              ref={canvasRef}
              width={256}
              height={256}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              className="w-full h-full touch-none block cursor-crosshair"
            />
            {mode === 'photo' && !hasPhoto && (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-[var(--shush-muted)] hover:text-[var(--shush-fg)]"
              >
                <div className="w-12 h-12 rounded-2xl bg-[var(--shush-elevated)] flex items-center justify-center">
                  <ImageIcon className="w-6 h-6 text-[var(--shush-accent)]" />
                </div>
                <span className="text-[13px] font-medium">Choose a photo</span>
              </button>
            )}
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handlePhotoSelect}
            className="hidden"
          />
          {mode === 'photo' && hasPhoto && (
            <p className="text-[11px] text-[var(--shush-muted)] mt-1.5">
              Drag finger on the photo to erase any leftover background
            </p>
          )}
        </div>

        {mode === 'photo' ? (
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex-1 h-11 rounded-xl bg-[var(--shush-elevated)] text-[var(--shush-fg)] text-[12px] font-medium active:scale-95 transition-transform"
              >
                {hasPhoto ? 'Change Photo' : 'Pick Photo'}
              </button>
              <button
                type="button"
                onClick={handleAutoCutout}
                disabled={!hasPhoto}
                className="flex-1 h-11 rounded-xl bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] text-[12px] font-semibold flex items-center justify-center gap-1.5 disabled:opacity-40 active:scale-95 transition-transform"
              >
                <Wand2 className="w-3.5 h-3.5" />
                {cutoutDone ? 'Cut Out Again' : 'Auto Cutout'}
              </button>
              <button
                type="button"
                onClick={handleReset}
                disabled={!hasPhoto}
                aria-label="Reset photo"
                className="w-11 h-11 rounded-xl bg-[var(--shush-elevated)] text-[var(--shush-muted)] flex items-center justify-center disabled:opacity-40 active:scale-95 transition-transform shrink-0"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            </div>

            {hasPhoto && (
              <div className="grid grid-cols-2 gap-3 text-[11px] text-[var(--shush-muted)]">
                <label className="space-y-1">
                  <div className="flex justify-between">
                    <span>Cutout strength</span>
                    <span>{tolerance}</span>
                  </div>
                  <input
                    type="range"
                    min={15}
                    max={80}
                    value={tolerance}
                    onChange={(e) => setTolerance(Number(e.target.value))}
                    className="w-full accent-[var(--shush-accent)]"
                  />
                </label>
                <label className="space-y-1">
                  <div className="flex justify-between">
                    <span>Eraser brush</span>
                    <span>{eraserSize}px</span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={44}
                    value={eraserSize}
                    onChange={(e) => setEraserSize(Number(e.target.value))}
                    className="w-full accent-[var(--shush-accent)]"
                  />
                </label>
              </div>
            )}
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5">
              {DOODLE_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => {
                    setDoodleColor(c);
                    setDoodleEraser(false);
                  }}
                  className={`w-7 h-7 rounded-full shrink-0 ${
                    !doodleEraser && doodleColor === c ? 'ring-2 ring-white scale-110' : ''
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setDoodleEraser((v) => !v)}
                aria-label="Toggle eraser"
                className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                  doodleEraser ? 'bg-[var(--shush-accent)] text-white' : 'bg-[var(--shush-elevated)] text-[var(--shush-fg)]'
                }`}
              >
                <Eraser className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleReset}
                aria-label="Reset doodle"
                className="w-10 h-10 rounded-xl bg-[var(--shush-elevated)] text-[var(--shush-muted)] flex items-center justify-center"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        <input
          type="text"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          maxLength={24}
          placeholder="Optional sticker label (e.g. Haha)"
          className="w-full h-11 px-3.5 rounded-xl bg-[var(--shush-bg)] border border-[var(--shush-border)] text-[13px] text-[var(--shush-fg)] placeholder:text-[var(--shush-muted)] outline-none focus:border-[var(--shush-accent)]"
        />

        <button
          type="button"
          onClick={handleSave}
          disabled={!canSave}
          className="w-full h-12 rounded-2xl shush-brand-gradient text-[var(--shush-accent-fg)] text-[14px] font-display font-semibold flex items-center justify-center gap-2 disabled:opacity-40 active:scale-[0.98] transition-transform shadow-md"
        >
          <Sparkles className="w-4 h-4" />
          Save to My Stickers
          <Check className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
