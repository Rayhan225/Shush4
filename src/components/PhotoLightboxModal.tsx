import React, { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, EyeOff, Sparkles, X } from 'lucide-react';
import { hapticTick } from '../transport/transportClient';
import { useBackHandler } from '../utils/backNavigation';

export interface LightboxPhotoItem {
  messageId: string;
  src: string;
  caption?: string;
  senderName: string;
  timestamp: number;
  viewOnce?: boolean;
  hdAvailable?: boolean;
  hdDownloaded?: boolean;
  fileName?: string;
}

interface PhotoLightboxModalProps {
  photos: LightboxPhotoItem[];
  initialIndex: number;
  onClose: () => void;
  onSaveToDevice?: (item: LightboxPhotoItem) => void;
  onUpgradeHd?: (messageId: string) => void;
  onViewOnceClosed?: (messageId: string) => void;
}

export const PhotoLightboxModal: React.FC<PhotoLightboxModalProps> = ({
  photos,
  initialIndex,
  onClose,
  onSaveToDevice,
  onUpgradeHd,
  onViewOnceClosed,
}) => {
  const [index, setIndex] = useState(Math.max(0, Math.min(initialIndex, photos.length - 1)));
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragDownY, setDragDownY] = useState(0);

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartScaleRef = useRef(1);
  const panStartRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const lastTapAtRef = useRef(0);

  const item = photos[index];

  const handleClose = () => {
    if (item?.viewOnce && onViewOnceClosed) {
      onViewOnceClosed(item.messageId);
    }
    onClose();
  };

  useBackHandler(true, 98, handleClose);

  if (!item) return null;

  const canNavigate = !item.viewOnce && photos.length > 1;

  const goTo = (nextIdx: number) => {
    if (!canNavigate) return;
    const clamped = Math.max(0, Math.min(photos.length - 1, nextIdx));
    if (clamped !== index) {
      hapticTick(6);
      setIndex(clamped);
      setScale(1);
      setOffset({ x: 0, y: 0 });
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      pinchStartDistRef.current = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      pinchStartScaleRef.current = scale;
      panStartRef.current = null;
      swipeStartRef.current = null;
      return;
    }

    // Double-tap to zoom in/out
    const now = Date.now();
    if (now - lastTapAtRef.current < 280) {
      lastTapAtRef.current = 0;
      hapticTick(8);
      if (scale > 1.1) {
        setScale(1);
        setOffset({ x: 0, y: 0 });
      } else {
        setScale(2.5);
      }
      return;
    }
    lastTapAtRef.current = now;

    if (scale > 1.05) {
      panStartRef.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
    } else {
      swipeStartRef.current = { x: e.clientX, y: e.clientY };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2 && pinchStartDistRef.current) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const nextScale = Math.max(1, Math.min(4, pinchStartScaleRef.current * (dist / pinchStartDistRef.current)));
      setScale(nextScale);
      if (nextScale <= 1.02) setOffset({ x: 0, y: 0 });
      return;
    }

    if (panStartRef.current && scale > 1.05) {
      const dx = e.clientX - panStartRef.current.x;
      const dy = e.clientY - panStartRef.current.y;
      setOffset({ x: panStartRef.current.ox + dx, y: panStartRef.current.oy + dy });
      return;
    }

    if (swipeStartRef.current && scale <= 1.05) {
      const dy = e.clientY - swipeStartRef.current.y;
      const dx = e.clientX - swipeStartRef.current.x;
      if (dy > 18 && Math.abs(dy) > Math.abs(dx)) {
        setDragDownY(Math.min(220, dy));
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) {
      pinchStartDistRef.current = null;
    }

    if (swipeStartRef.current && scale <= 1.05) {
      const dx = e.clientX - swipeStartRef.current.x;
      const dy = e.clientY - swipeStartRef.current.y;
      if (dy > 110 && Math.abs(dy) > Math.abs(dx)) {
        setDragDownY(0);
        swipeStartRef.current = null;
        handleClose();
        return;
      }
      if (canNavigate && Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy)) {
        if (dx < 0 && index < photos.length - 1) goTo(index + 1);
        else if (dx > 0 && index > 0) goTo(index - 1);
      }
    }

    setDragDownY(0);
    panStartRef.current = null;
    swipeStartRef.current = null;
  };

  const timeStr = new Date(item.timestamp).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  return (
    <div
      className="fixed inset-0 z-50 bg-black flex flex-col select-none"
      style={{
        backgroundColor: `rgba(0, 0, 0, ${Math.max(0.35, 1 - dragDownY / 280)})`,
      }}
    >
      {/* Top Bar */}
      <div className="shrink-0 px-3 pt-[calc(0.65rem+env(safe-area-inset-top))] pb-2.5 flex items-center justify-between gap-2 bg-gradient-to-b from-black/80 to-transparent z-20">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close photo"
            className="w-11 h-11 rounded-full bg-white/10 text-white flex items-center justify-center active:scale-95 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <div className="text-[14px] font-semibold text-white truncate">{item.senderName}</div>
            <div className="text-[11px] text-white/65 font-mono tabular-nums">
              {item.viewOnce
                ? 'View once · Disappears on close'
                : canNavigate
                  ? `${index + 1} / ${photos.length} · ${timeStr}`
                  : timeStr}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!item.viewOnce && item.hdAvailable && !item.hdDownloaded && onUpgradeHd && (
            <button
              type="button"
              onClick={() => {
                hapticTick(10);
                onUpgradeHd(item.messageId);
              }}
              className="h-10 px-3 rounded-full bg-white/15 text-white text-[12px] font-semibold flex items-center gap-1 active:scale-95"
            >
              <Sparkles className="w-3.5 h-3.5 text-[var(--shush-accent)]" />
              HD
            </button>
          )}
          {!item.viewOnce && onSaveToDevice && (
            <button
              type="button"
              onClick={() => {
                hapticTick(10);
                onSaveToDevice(item);
              }}
              aria-label="Save photo to device"
              className="w-11 h-11 rounded-full bg-white/10 text-white flex items-center justify-center active:scale-95"
            >
              <Download className="w-5 h-5" />
            </button>
          )}
          {item.viewOnce && (
            <span className="h-9 px-3 rounded-full bg-amber-500/20 text-amber-300 text-[11.5px] font-semibold inline-flex items-center gap-1.5">
              <EyeOff className="w-3.5 h-3.5" />
              View Once
            </span>
          )}
        </div>
      </div>

      {/* Interactive Zoom / Swipe Stage */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="flex-1 min-h-0 relative flex items-center justify-center overflow-hidden touch-none"
      >
        <img
          src={item.src}
          alt={item.caption || 'Photo'}
          draggable={false}
          className="max-w-full max-h-full object-contain transition-transform duration-75"
          style={{
            transform: `translate3d(${offset.x}px, ${offset.y + dragDownY}px, 0) scale(${scale})`,
          }}
        />

        {canNavigate && index > 0 && scale <= 1.05 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              goTo(index - 1);
            }}
            aria-label="Previous photo"
            className="absolute left-2 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-black/50 text-white/90 flex items-center justify-center active:scale-90"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}
        {canNavigate && index < photos.length - 1 && scale <= 1.05 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              goTo(index + 1);
            }}
            aria-label="Next photo"
            className="absolute right-2 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-black/50 text-white/90 flex items-center justify-center active:scale-90"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Caption Footer */}
      {item.caption && (
        <div className="shrink-0 px-5 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))] bg-gradient-to-t from-black/85 to-transparent text-center">
          <p className="text-[14px] text-white/95 leading-snug max-w-md mx-auto">{item.caption}</p>
        </div>
      )}
    </div>
  );
};
