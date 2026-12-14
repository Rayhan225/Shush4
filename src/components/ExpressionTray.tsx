import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Delete,
  Download,
  Film,
  Globe,
  Plus,
  Search,
  Share2,
  Smile,
  Sparkles,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import type { CustomSticker, StickerPack } from '../types/shush';
import { DEFAULT_RECENT_EMOJIS, EMOJI_CATEGORIES } from '../data/emojis';
import { hapticTick } from '../transport/transportClient';
import {
  apiUrl,
  getShushAndroidBridge,
  isNativeCapacitorRuntime,
} from '../config/relayEndpoint';
import {
  getOnlineAnimatedPackDef,
  getStickerPackById,
  listStickerPackSummaries,
} from '../data/stickerPacksCatalog';

interface PackSummary {
  id: string;
  name: string;
  author: string;
  category?: string;
  count: number;
  previewDataUrl: string;
  sizeKb: number;
  animated?: boolean;
}

interface MediaResultItem {
  id: string;
  title: string;
  previewUrl: string;
  url: string;
}

function fetchNativeTenorMedia(
  kind: 'gifs' | 'stickers',
  mode: 'trending' | 'search',
  query: string
): Promise<{ items: MediaResultItem[]; online: boolean } | null> {
  const bridge = getShushAndroidBridge();
  if (!bridge?.fetchTenorMedia) return Promise.resolve(null);

  return new Promise((resolve) => {
    const requestId = `tenor_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    let settled = false;
    const finish = (res: { items: MediaResultItem[]; online: boolean } | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      window.removeEventListener('shush:tenor-result', onResult as EventListener);
      resolve(res);
    };

    const onResult = (ev: Event) => {
      const detail = (ev as CustomEvent<{
        requestId?: string;
        items?: MediaResultItem[];
        online?: boolean;
      }>).detail;
      if (!detail || detail.requestId !== requestId) return;
      finish({
        items: Array.isArray(detail.items) ? detail.items : [],
        online: Boolean(detail.online),
      });
    };

    const timer = setTimeout(() => finish({ items: [], online: false }), 8500);
    window.addEventListener('shush:tenor-result', onResult as EventListener);
    try {
      bridge.fetchTenorMedia?.(requestId, kind, mode, query);
    } catch {
      finish(null);
    }
  });
}

async function loadTenorCatalog(
  kind: 'gifs' | 'stickers',
  mode: 'trending' | 'search',
  query: string
): Promise<{ items: MediaResultItem[]; online: boolean }> {
  // Prefer native Android HttpsURLConnection fetcher inside the installed APK (zero server needed!)
  const nativeRes = await fetchNativeTenorMedia(kind, mode, query);
  if (nativeRes) return nativeRes;

  if (isNativeCapacitorRuntime()) {
    return { items: [], online: false };
  }

  const trimmed = query.trim();
  const path =
    kind === 'stickers'
      ? trimmed
        ? `/api/stickers/search?q=${encodeURIComponent(trimmed)}`
        : '/api/stickers/trending'
      : trimmed
        ? `/api/gifs/search?q=${encodeURIComponent(trimmed)}`
        : '/api/gifs/trending';

  try {
    const r = await fetch(apiUrl(path));
    if (!r.ok) return { items: [], online: false };
    const data = (await r.json()) as { items?: MediaResultItem[]; online?: boolean };
    return { items: data.items || [], online: Boolean(data.online) };
  } catch {
    return { items: [], online: false };
  }
}

interface ExpressionTrayProps {
  isOnline: boolean;
  recentEmojis: string[];
  customStickers: CustomSticker[];
  installedPacks: StickerPack[];
  onPickEmoji: (emoji: string) => void;
  onBackspace?: () => void;
  onSendSticker: (dataUrl: string, label?: string) => void;
  onDeleteCustomSticker: (id: string) => void;
  onShareCustomPack: () => void;
  onOpenStickerMaker: () => void;
  onInstallPack: (pack: StickerPack) => void;
  onRemovePack: (packId: string) => void;
  onSendGif: (gifUrl: string, title: string) => void;
  onClose: () => void;
}

const GIF_QUICK_TAGS = [
  { label: 'Trending', query: '' },
  { label: 'Haha', query: 'laugh funny' },
  { label: 'Love', query: 'love heart hug' },
  { label: 'Wow', query: 'wow surprised' },
  { label: 'Sad', query: 'sad crying' },
  { label: 'Yes', query: 'yes agree' },
  { label: 'No', query: 'no nope' },
  { label: 'Dance', query: 'happy dance' },
  { label: 'Cats', query: 'funny cat' },
];

const ONLINE_STICKER_TAGS = [
  { label: 'Trending', query: '' },
  { label: 'Bubu Dudu', query: 'bubu dudu' },
  { label: 'Peach Goma', query: 'peach goma' },
  { label: 'Love', query: 'love kiss hug' },
  { label: 'Cats', query: 'cute cat' },
  { label: 'Funny', query: 'funny reaction' },
  { label: 'Anime', query: 'anime chibi' },
  { label: 'Morning', query: 'good morning' },
];

export const ExpressionTray: React.FC<ExpressionTrayProps> = ({
  isOnline,
  recentEmojis,
  customStickers,
  installedPacks,
  onPickEmoji,
  onBackspace,
  onSendSticker,
  onDeleteCustomSticker,
  onShareCustomPack,
  onOpenStickerMaker,
  onInstallPack,
  onRemovePack,
  onSendGif,
  onClose,
}) => {
  const [tab, setTab] = useState<'emoji' | 'stickers' | 'gifs'>('emoji');
  const [emojiSearch, setEmojiSearch] = useState('');
  const [activeEmojiCat, setActiveEmojiCat] = useState(EMOJI_CATEGORIES[0].id);

  // Draggable Android sheet height (persisted cleanly for session)
  const DEFAULT_TRAY_H = 336;
  const getMaxTrayH = () =>
    typeof window !== 'undefined' ? Math.max(420, Math.round(window.innerHeight * 0.72)) : 540;
  const [trayHeight, setTrayHeight] = useState<number>(() => {
    try {
      const saved = Number(sessionStorage.getItem('shush_expression_tray_h'));
      if (Number.isFinite(saved) && saved >= 250 && saved <= 680) return saved;
    } catch {
      // Ignore
    }
    return DEFAULT_TRAY_H;
  });
  const [isDraggingHeight, setIsDraggingHeight] = useState(false);
  const dragStartYRef = useRef<number | null>(null);
  const dragStartHRef = useRef<number>(DEFAULT_TRAY_H);
  const dragMovedRef = useRef(false);

  // Hold-to-repeat Backspace timer
  const backspaceTimerRef = useRef<number | null>(null);
  const backspaceIntervalRef = useRef<number | null>(null);

  const stopBackspaceRepeat = () => {
    if (backspaceTimerRef.current !== null) {
      window.clearTimeout(backspaceTimerRef.current);
      backspaceTimerRef.current = null;
    }
    if (backspaceIntervalRef.current !== null) {
      window.clearInterval(backspaceIntervalRef.current);
      backspaceIntervalRef.current = null;
    }
  };

  useEffect(() => () => stopBackspaceRepeat(), []);

  const triggerBackspaceDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    if (!onBackspace) return;
    hapticTick(8);
    onBackspace();
    stopBackspaceRepeat();
    backspaceTimerRef.current = window.setTimeout(() => {
      backspaceIntervalRef.current = window.setInterval(() => {
        hapticTick(4);
        onBackspace();
      }, 85);
    }, 340);
  };

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartYRef.current = e.clientY;
    dragStartHRef.current = trayHeight;
    dragMovedRef.current = false;
    setIsDraggingHeight(true);
  };

  const handleResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartYRef.current === null) return;
    const dy = dragStartYRef.current - e.clientY; // positive when dragging upwards
    if (Math.abs(dy) > 5) dragMovedRef.current = true;
    const maxH = getMaxTrayH();
    const next = Math.max(150, Math.min(maxH, dragStartHRef.current + dy));
    setTrayHeight(next);
  };

  const handleResizePointerUp = () => {
    if (dragStartYRef.current === null) return;
    dragStartYRef.current = null;
    setIsDraggingHeight(false);
    const maxH = getMaxTrayH();
    if (!dragMovedRef.current) {
      // Tap on handle toggles compact <-> expanded
      const isExpanded = trayHeight > DEFAULT_TRAY_H + 80;
      const target = isExpanded ? DEFAULT_TRAY_H : Math.min(maxH, Math.round(maxH * 0.92));
      setTrayHeight(target);
      try {
        sessionStorage.setItem('shush_expression_tray_h', String(target));
      } catch {
        // Ignore
      }
      hapticTick(8);
      return;
    }
    // Dragged way down -> dismiss tray naturally
    if (trayHeight < 210) {
      hapticTick(8);
      onClose();
      return;
    }
    const clamped = Math.max(260, Math.min(maxH, Math.round(trayHeight)));
    setTrayHeight(clamped);
    try {
      sessionStorage.setItem('shush_expression_tray_h', String(clamped));
    } catch {
      // Ignore
    }
  };

  const isExpandedTray = trayHeight > DEFAULT_TRAY_H + 80;

  // Stickers sub-view: 'my' | 'online' | 'store' | installedPackId
  const [stickerSection, setStickerSection] = useState<string>('online');
  const [storePacks, setStorePacks] = useState<PackSummary[]>([]);
  const [packSearch, setPackSearch] = useState('');
  const [loadingStore, setLoadingStore] = useState(false);
  const [downloadingPackId, setDownloadingPackId] = useState<string | null>(null);

  // Live WhatsApp-style Online Stickers
  const [onlineStickerQuery, setOnlineStickerQuery] = useState('');
  const [onlineStickers, setOnlineStickers] = useState<MediaResultItem[]>([]);
  const [loadingOnlineStickers, setLoadingOnlineStickers] = useState(false);
  const [onlineStickerOffline, setOnlineStickerOffline] = useState(false);

  // Online GIFs
  const [gifQuery, setGifQuery] = useState('');
  const [gifs, setGifs] = useState<MediaResultItem[]>([]);
  const [loadingGifs, setLoadingGifs] = useState(false);
  const [gifOfflineNotice, setGifOfflineNotice] = useState(false);

  const recents = recentEmojis.length > 0 ? recentEmojis : DEFAULT_RECENT_EMOJIS;

  const filteredEmojis = useMemo(() => {
    const q = emojiSearch.trim().toLowerCase();
    if (!q) {
      return EMOJI_CATEGORIES.find((c) => c.id === activeEmojiCat)?.items || [];
    }
    const out: { char: string; keywords: string }[] = [];
    for (const cat of EMOJI_CATEGORIES) {
      for (const item of cat.items) {
        if (item.keywords.includes(q) || item.char === q) {
          out.push(item);
        }
      }
    }
    return out;
  }, [emojiSearch, activeEmojiCat]);

  const filteredStorePacks = useMemo(() => {
    const q = packSearch.trim().toLowerCase();
    if (!q) return storePacks;
    return storePacks.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q) ||
        p.author.toLowerCase().includes(q)
    );
  }, [storePacks, packSearch]);

  // Default to 'my' if offline when switching to stickers
  useEffect(() => {
    if (!isOnline && (stickerSection === 'online' || stickerSection === 'store')) {
      setStickerSection('my');
    }
  }, [isOnline, stickerSection]);

  // Load downloadable sticker packs when user opens "Packs" while online
  useEffect(() => {
    if (tab !== 'stickers' || stickerSection !== 'store' || !isOnline) return;
    let cancelled = false;
    setLoadingStore(true);
    if (isNativeCapacitorRuntime()) {
      setStorePacks(listStickerPackSummaries());
      setLoadingStore(false);
      return;
    }
    fetch(apiUrl('/api/sticker-packs'))
      .then((r) => (r.ok ? r.json() : { packs: listStickerPackSummaries() }))
      .then((data: { packs?: PackSummary[] }) => {
        if (!cancelled) setStorePacks(data.packs && data.packs.length > 0 ? data.packs : listStickerPackSummaries());
      })
      .catch(() => {
        if (!cancelled) setStorePacks(listStickerPackSummaries());
      })
      .finally(() => {
        if (!cancelled) setLoadingStore(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, stickerSection, isOnline]);

  // Load live WhatsApp-style online stickers (debounced)
  useEffect(() => {
    if (tab !== 'stickers' || stickerSection !== 'online') return;
    if (!isOnline) {
      setOnlineStickerOffline(true);
      setOnlineStickers([]);
      return;
    }
    setOnlineStickerOffline(false);
    let cancelled = false;
    const timer = setTimeout(() => {
      setLoadingOnlineStickers(true);
      const q = onlineStickerQuery.trim();
      void loadTenorCatalog('stickers', q ? 'search' : 'trending', q || 'bubu dudu love cat cute')
        .then((data) => {
          if (cancelled) return;
          setOnlineStickers(data.items || []);
          setOnlineStickerOffline(!data.online && (!data.items || data.items.length === 0));
        })
        .catch(() => {
          if (!cancelled) {
            setOnlineStickers([]);
            setOnlineStickerOffline(true);
          }
        })
        .finally(() => {
          if (!cancelled) setLoadingOnlineStickers(false);
        });
    }, onlineStickerQuery.trim() ? 300 : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [tab, stickerSection, onlineStickerQuery, isOnline]);

  // Online-only GIF search / trending (debounced)
  useEffect(() => {
    if (tab !== 'gifs') return;
    if (!isOnline) {
      setGifOfflineNotice(true);
      setGifs([]);
      return;
    }
    setGifOfflineNotice(false);
    let cancelled = false;
    const timer = setTimeout(() => {
      setLoadingGifs(true);
      const q = gifQuery.trim();
      void loadTenorCatalog('gifs', q ? 'search' : 'trending', q)
        .then((data) => {
          if (cancelled) return;
          setGifs(data.items || []);
          setGifOfflineNotice(!data.online && (!data.items || data.items.length === 0));
        })
        .catch(() => {
          if (!cancelled) {
            setGifs([]);
            setGifOfflineNotice(true);
          }
        })
        .finally(() => {
          if (!cancelled) setLoadingGifs(false);
        });
    }, gifQuery.trim() ? 300 : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [tab, gifQuery, isOnline]);

  const handleDownloadPack = async (packId: string) => {
    if (!isOnline) return;
    setDownloadingPackId(packId);
    try {
      // Static curated packs are available immediately offline/standalone
      const staticPack = getStickerPackById(packId);
      if (staticPack) {
        hapticTick(12);
        onInstallPack({ ...staticPack, installedAt: Date.now() });
        setStickerSection(staticPack.id);
        return;
      }

      // Animated WhatsApp-style packs: resolve via native Tenor bridge in APK or server API on Web
      const onlineDef = getOnlineAnimatedPackDef(packId);
      if (onlineDef && isNativeCapacitorRuntime()) {
        const res = await loadTenorCatalog('stickers', 'search', onlineDef.searchQuery);
        if (res.items.length > 0) {
          const pack: StickerPack = {
            id: onlineDef.id,
            name: onlineDef.name,
            author: onlineDef.author,
            stickers: res.items.slice(0, 16).map((it) => ({
              id: `${onlineDef.id}-${it.id}`,
              label: it.title,
              dataUrl: it.url,
            })),
            installedAt: Date.now(),
          };
          hapticTick(12);
          onInstallPack(pack);
          setStickerSection(pack.id);
        }
        return;
      }

      const res = await fetch(apiUrl(`/api/sticker-packs/${encodeURIComponent(packId)}`));
      if (res.ok) {
        const data = (await res.json()) as { pack?: StickerPack };
        if (data.pack) {
          hapticTick(12);
          onInstallPack({ ...data.pack, installedAt: Date.now() });
          setStickerSection(data.pack.id);
        }
      }
    } finally {
      setDownloadingPackId(null);
    }
  };

  const activeInstalledPack = installedPacks.find((p) => p.id === stickerSection);

  return (
    <div
      className={`shrink-0 bg-[var(--shush-surface)] border-t border-[var(--shush-border)] flex flex-col pb-[env(safe-area-inset-bottom)] select-none ${
        isDraggingHeight ? '' : 'transition-[height] duration-200 ease-out'
      }`}
      style={{ height: `${trayHeight}px` }}
    >
      {/* Native Android Sheet Drag Handle — drag up/down to resize, drag low to dismiss, tap to toggle */}
      <div
        onPointerDown={handleResizePointerDown}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        onPointerCancel={handleResizePointerUp}
        role="slider"
        aria-label="Drag to resize tray"
        aria-valuemin={260}
        aria-valuemax={getMaxTrayH()}
        aria-valuenow={Math.round(trayHeight)}
        className="shrink-0 h-6 flex items-center justify-center touch-none cursor-ns-resize active:bg-white/[0.03]"
      >
        <div className="w-10 h-1 rounded-full bg-[var(--shush-muted)]/45" />
      </div>

      {/* Top Tabs Bar */}
      <div className="px-3 pb-2 flex items-center justify-between gap-2 border-b border-[var(--shush-border)]">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setTab('emoji')}
            className={`h-9 px-3 rounded-xl text-[12.5px] font-semibold flex items-center gap-1.5 transition-colors ${
              tab === 'emoji'
                ? 'bg-[var(--shush-accent-soft)] text-[var(--shush-accent)]'
                : 'text-[var(--shush-muted)] hover:text-[var(--shush-fg)]'
            }`}
          >
            <Smile className="w-4 h-4" />
            Emojis
          </button>
          <button
            type="button"
            onClick={() => setTab('stickers')}
            className={`h-9 px-3 rounded-xl text-[12.5px] font-semibold flex items-center gap-1.5 transition-colors ${
              tab === 'stickers'
                ? 'bg-[var(--shush-accent-soft)] text-[var(--shush-accent)]'
                : 'text-[var(--shush-muted)] hover:text-[var(--shush-fg)]'
            }`}
          >
            <Sparkles className="w-4 h-4" />
            Stickers
          </button>
          <button
            type="button"
            onClick={() => setTab('gifs')}
            className={`h-9 px-3 rounded-xl text-[12.5px] font-semibold flex items-center gap-1.5 transition-colors ${
              tab === 'gifs'
                ? 'bg-[var(--shush-accent-soft)] text-[var(--shush-accent)]'
                : 'text-[var(--shush-muted)] hover:text-[var(--shush-fg)]'
            }`}
          >
            <Film className="w-4 h-4" />
            GIFs
          </button>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              hapticTick(8);
              const maxH = getMaxTrayH();
              const next = isExpandedTray ? DEFAULT_TRAY_H : Math.min(maxH, Math.round(maxH * 0.92));
              setTrayHeight(next);
              try {
                sessionStorage.setItem('shush_expression_tray_h', String(next));
              } catch {
                // Ignore
              }
            }}
            aria-label={isExpandedTray ? 'Collapse tray' : 'Expand tray'}
            title={isExpandedTray ? 'Usual size' : 'Expand'}
            className="w-9 h-9 rounded-full text-[var(--shush-muted)] hover:bg-[var(--shush-elevated)] flex items-center justify-center shrink-0 active:scale-95 transition-transform"
          >
            {isExpandedTray ? (
              <ChevronDown className="w-4 h-4" />
            ) : (
              <ChevronUp className="w-4 h-4" />
            )}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close tray"
            className="w-9 h-9 rounded-full text-[var(--shush-muted)] hover:bg-[var(--shush-elevated)] flex items-center justify-center shrink-0 active:scale-95 transition-transform"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* EMOJIS TAB (100% offline) */}
      {tab === 'emoji' && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="px-3 pt-2.5 pb-1.5">
            <div className="h-9 flex items-center gap-2 px-3 rounded-xl bg-[var(--shush-elevated)]">
              <Search className="w-4 h-4 text-[var(--shush-muted)] shrink-0" />
              <input
                type="text"
                value={emojiSearch}
                onChange={(e) => setEmojiSearch(e.target.value)}
                placeholder="Search emojis..."
                className="w-full bg-transparent text-[13px] text-[var(--shush-fg)] placeholder:text-[var(--shush-muted)] outline-none"
              />
              {emojiSearch && (
                <button
                  type="button"
                  onClick={() => setEmojiSearch('')}
                  className="text-[var(--shush-muted)] p-0.5"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto no-scrollbar px-3 py-1 space-y-2.5">
            {!emojiSearch.trim() && (
              <div>
                <p className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--shush-muted)] mb-1">
                  Recent
                </p>
                <div className="grid grid-cols-8 gap-1">
                  {recents.map((ch) => (
                    <button
                      type="button"
                      key={`rec-${ch}`}
                      onClick={() => {
                        hapticTick(6);
                        onPickEmoji(ch);
                      }}
                      className="h-10 rounded-xl hover:bg-[var(--shush-elevated)] active:scale-90 text-[23px] flex items-center justify-center transition-transform"
                    >
                      {ch}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-8 gap-1">
              {filteredEmojis.map((item) => (
                <button
                  type="button"
                  key={item.char}
                  onClick={() => {
                    hapticTick(6);
                    onPickEmoji(item.char);
                  }}
                  className="h-10 rounded-xl hover:bg-[var(--shush-elevated)] active:scale-90 text-[23px] flex items-center justify-center transition-transform"
                >
                  {item.char}
                </button>
              ))}
            </div>
          </div>

          <div className="px-2 py-1.5 border-t border-[var(--shush-border)] flex items-center justify-between gap-1 shrink-0">
            <div className="flex-1 flex items-center justify-around overflow-x-auto no-scrollbar">
              {!emojiSearch.trim() ? (
                EMOJI_CATEGORIES.map((cat) => (
                  <button
                    type="button"
                    key={cat.id}
                    onClick={() => setActiveEmojiCat(cat.id)}
                    title={cat.label}
                    className={`w-9 h-9 rounded-xl text-[18px] flex items-center justify-center shrink-0 transition-colors ${
                      activeEmojiCat === cat.id ? 'bg-[var(--shush-accent-soft)]' : 'opacity-65'
                    }`}
                  >
                    {cat.icon}
                  </button>
                ))
              ) : (
                <span className="text-[11.5px] text-[var(--shush-muted)] px-2">
                  Tap an emoji to insert
                </span>
              )}
            </div>
            {onBackspace && (
              <button
                type="button"
                onPointerDown={triggerBackspaceDown}
                onPointerUp={stopBackspaceRepeat}
                onPointerLeave={stopBackspaceRepeat}
                onPointerCancel={stopBackspaceRepeat}
                aria-label="Delete last character or emoji"
                title="Delete (hold to repeat)"
                className="w-11 h-10 rounded-xl bg-[var(--shush-elevated)] text-[var(--shush-fg)] flex items-center justify-center shrink-0 active:scale-92 transition-transform touch-none"
              >
                <Delete className="w-[18px] h-[18px]" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* STICKERS TAB (Custom Offline + Installed Packs + Live Online Stickers + Pack Store) */}
      {tab === 'stickers' && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="px-3 py-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar border-b border-[var(--shush-border)] shrink-0">
            <button
              type="button"
              onClick={() => setStickerSection('online')}
              className={`h-8 px-3 rounded-xl text-[11.5px] font-semibold shrink-0 inline-flex items-center gap-1 transition-colors ${
                stickerSection === 'online'
                  ? 'shush-brand-gradient text-[var(--shush-accent-fg)]'
                  : 'bg-[var(--shush-elevated)] text-[var(--shush-muted)]'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              Discover
            </button>
            <button
              type="button"
              onClick={() => setStickerSection('store')}
              className={`h-8 px-3 rounded-xl text-[11.5px] font-semibold shrink-0 inline-flex items-center gap-1 transition-colors ${
                stickerSection === 'store'
                  ? 'shush-brand-gradient text-[var(--shush-accent-fg)]'
                  : 'bg-[var(--shush-elevated)] text-[var(--shush-muted)]'
              }`}
            >
              <Download className="w-3.5 h-3.5" />
              Packs
            </button>
            <button
              type="button"
              onClick={() => setStickerSection('my')}
              className={`h-8 px-3 rounded-xl text-[11.5px] font-semibold shrink-0 transition-colors ${
                stickerSection === 'my'
                  ? 'shush-brand-gradient text-[var(--shush-accent-fg)]'
                  : 'bg-[var(--shush-elevated)] text-[var(--shush-muted)]'
              }`}
            >
              Mine ({customStickers.length})
            </button>
            {installedPacks.map((pack) => (
              <button
                type="button"
                key={pack.id}
                onClick={() => setStickerSection(pack.id)}
                className={`h-8 px-3 rounded-xl text-[11.5px] font-semibold shrink-0 transition-colors ${
                  stickerSection === pack.id
                    ? 'shush-brand-gradient text-[var(--shush-accent-fg)]'
                    : 'bg-[var(--shush-elevated)] text-[var(--shush-muted)]'
                }`}
              >
                {pack.name}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto no-scrollbar p-3">
            {/* LIVE ONLINE STICKER DISCOVERY & SEARCH */}
            {stickerSection === 'online' && (
              <div className="space-y-2.5">
                <div className="h-9 flex items-center gap-2 px-3 rounded-xl bg-[var(--shush-elevated)]">
                  <Search className="w-4 h-4 text-[var(--shush-muted)] shrink-0" />
                  <input
                    type="text"
                    value={onlineStickerQuery}
                    onChange={(e) => setOnlineStickerQuery(e.target.value)}
                    placeholder="Search animated stickers (Bubu Dudu, cats, love...)"
                    disabled={!isOnline}
                    className="w-full bg-transparent text-[12.5px] text-[var(--shush-fg)] placeholder:text-[var(--shush-muted)] outline-none disabled:opacity-50"
                  />
                  {onlineStickerQuery && (
                    <button
                      type="button"
                      onClick={() => setOnlineStickerQuery('')}
                      className="text-[var(--shush-muted)] p-0.5"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {isOnline && (
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                    {ONLINE_STICKER_TAGS.map((tag) => {
                      const selected = onlineStickerQuery.trim() === tag.query;
                      return (
                        <button
                          key={tag.label}
                          type="button"
                          onClick={() => setOnlineStickerQuery(tag.query)}
                          className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold shrink-0 transition-colors ${
                            selected
                              ? 'bg-[var(--shush-accent-soft)] text-[var(--shush-accent)]'
                              : 'bg-[var(--shush-elevated)] text-[var(--shush-muted)]'
                          }`}
                        >
                          {tag.label}
                        </button>
                      );
                    })}
                  </div>
                )}

                {onlineStickerOffline || !isOnline ? (
                  <div className="py-8 flex flex-col items-center gap-2 text-center text-[var(--shush-muted)]">
                    <WifiOff className="w-6 h-6" />
                    <p className="text-[13px] font-medium text-[var(--shush-fg)]">
                      Online stickers appear when connected
                    </p>
                    <p className="text-[11px]">Your custom and downloaded packs always work offline.</p>
                  </div>
                ) : loadingOnlineStickers ? (
                  <div className="grid grid-cols-4 gap-2">
                    {Array.from({ length: 8 }).map((_, i) => (
                      <div
                        key={i}
                        className="aspect-square rounded-2xl bg-[var(--shush-elevated)] animate-pulse"
                      />
                    ))}
                  </div>
                ) : onlineStickers.length === 0 ? (
                  <p className="text-[12px] text-[var(--shush-muted)] py-8 text-center">
                    No stickers matched. Try another keyword.
                  </p>
                ) : (
                  <div className="grid grid-cols-4 gap-2">
                    {onlineStickers.map((stk) => (
                      <button
                        type="button"
                        key={stk.id}
                        onClick={() => {
                          hapticTick(10);
                          onSendSticker(stk.url, stk.title);
                        }}
                        className="aspect-square rounded-2xl bg-[var(--shush-elevated)]/70 p-1.5 flex items-center justify-center active:scale-95 transition-transform overflow-hidden"
                      >
                        <img
                          src={stk.previewUrl}
                          alt={stk.title}
                          referrerPolicy="no-referrer"
                          loading="lazy"
                          className="w-full h-full object-contain"
                        />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* MY CUSTOM STICKERS (100% OFFLINE) */}
            {stickerSection === 'my' && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={onOpenStickerMaker}
                    className="h-9 px-3 rounded-xl bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] text-[12px] font-semibold flex items-center gap-1.5 active:scale-95 transition-transform"
                  >
                    <Plus className="w-4 h-4" />
                    Create Sticker
                  </button>
                  {customStickers.length > 0 && (
                    <button
                      type="button"
                      onClick={onShareCustomPack}
                      className="h-9 px-3 rounded-xl bg-[var(--shush-elevated)] text-[var(--shush-fg)] text-[11.5px] font-medium flex items-center gap-1.5 active:scale-95 transition-transform"
                    >
                      <Share2 className="w-3.5 h-3.5 text-[var(--shush-accent)]" />
                      Share Pack
                    </button>
                  )}
                </div>

                {customStickers.length === 0 ? (
                  <p className="text-[12.5px] text-[var(--shush-muted)] py-7 text-center leading-relaxed">
                    Turn any photo or doodle into a reusable sticker stored privately on your phone.
                  </p>
                ) : (
                  <div className="grid grid-cols-4 gap-2">
                    {customStickers.map((stk) => (
                      <div key={stk.id} className="relative">
                        <button
                          type="button"
                          onClick={() => {
                            hapticTick(10);
                            onSendSticker(stk.dataUrl, stk.label);
                          }}
                          className="w-full aspect-square rounded-2xl bg-[var(--shush-elevated)] p-1.5 flex items-center justify-center active:scale-95 transition-transform"
                        >
                          <img
                            src={stk.dataUrl}
                            alt={stk.label || 'Sticker'}
                            className="w-full h-full object-contain"
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteCustomSticker(stk.id)}
                          aria-label="Delete sticker"
                          className="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-black/80 text-white flex items-center justify-center"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* INSTALLED PACK VIEW */}
            {activeInstalledPack && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[12.5px] font-semibold text-[var(--shush-fg)]">
                    {activeInstalledPack.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onRemovePack(activeInstalledPack.id);
                      setStickerSection('store');
                    }}
                    className="h-8 px-2.5 rounded-lg text-[11.5px] text-rose-400 hover:bg-rose-500/10 flex items-center gap-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Remove
                  </button>
                </div>
                <div className="grid grid-cols-4 gap-2">
                  {activeInstalledPack.stickers.map((stk) => (
                    <button
                      type="button"
                      key={stk.id}
                      onClick={() => {
                        hapticTick(10);
                        onSendSticker(stk.dataUrl, stk.label);
                      }}
                      className="aspect-square rounded-2xl bg-[var(--shush-elevated)] p-1.5 flex items-center justify-center active:scale-95 transition-transform overflow-hidden"
                    >
                      <img
                        src={stk.dataUrl}
                        alt={stk.label}
                        referrerPolicy="no-referrer"
                        loading="lazy"
                        className="w-full h-full object-contain"
                      />
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* DOWNLOADABLE WHATSAPP-STYLE PACK STORE */}
            {stickerSection === 'store' && (
              <div className="space-y-2.5">
                {!isOnline ? (
                  <div className="py-8 flex flex-col items-center gap-2 text-center text-[var(--shush-muted)]">
                    <WifiOff className="w-6 h-6" />
                    <p className="text-[13px] font-medium text-[var(--shush-fg)]">
                      Connect online to download sticker packs
                    </p>
                    <p className="text-[11px]">Packs you already downloaded stay ready offline.</p>
                  </div>
                ) : (
                  <>
                    <div className="h-9 flex items-center gap-2 px-3 rounded-xl bg-[var(--shush-elevated)]">
                      <Search className="w-4 h-4 text-[var(--shush-muted)] shrink-0" />
                      <input
                        type="text"
                        value={packSearch}
                        onChange={(e) => setPackSearch(e.target.value)}
                        placeholder="Filter packs (Bubu, Peach, Cats, Love...)"
                        className="w-full bg-transparent text-[12.5px] text-[var(--shush-fg)] placeholder:text-[var(--shush-muted)] outline-none"
                      />
                    </div>
                    {loadingStore ? (
                      <p className="text-[12.5px] text-[var(--shush-muted)] py-8 text-center">
                        Loading sticker packs...
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {filteredStorePacks.map((p) => {
                          const isInstalled = installedPacks.some((ip) => ip.id === p.id);
                          return (
                            <div
                              key={p.id}
                              className="p-2.5 rounded-2xl bg-[var(--shush-elevated)] flex items-center gap-3"
                            >
                              <img
                                src={p.previewDataUrl}
                                alt={p.name}
                                className="w-12 h-12 rounded-xl bg-black/20 p-1 object-contain shrink-0"
                              />
                              <div className="flex-1 min-w-0">
                                <p className="text-[13px] font-semibold text-[var(--shush-fg)] truncate">
                                  {p.name}
                                </p>
                                <p className="text-[11px] text-[var(--shush-muted)] truncate">
                                  {p.count} stickers · {p.animated ? 'Animated' : `${p.sizeKb} KB offline`}
                                </p>
                              </div>
                              {isInstalled ? (
                                <button
                                  type="button"
                                  onClick={() => setStickerSection(p.id)}
                                  className="h-9 px-3 rounded-xl bg-emerald-500/15 text-emerald-400 text-[11.5px] font-semibold inline-flex items-center gap-1 shrink-0"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  Open
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => void handleDownloadPack(p.id)}
                                  disabled={downloadingPackId === p.id}
                                  className="h-9 px-3.5 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] text-[11.5px] font-semibold shrink-0 active:scale-95 transition-transform disabled:opacity-60"
                                >
                                  {downloadingPackId === p.id ? 'Adding...' : 'Add'}
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ONLINE GIFS TAB (WhatsApp-grade Tenor library) */}
      {tab === 'gifs' && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="px-3 pt-2.5 pb-1.5 space-y-2 shrink-0">
            <div className="h-9 flex items-center gap-2 px-3 rounded-xl bg-[var(--shush-elevated)]">
              <Search className="w-4 h-4 text-[var(--shush-muted)] shrink-0" />
              <input
                type="text"
                value={gifQuery}
                onChange={(e) => setGifQuery(e.target.value)}
                placeholder="Search GIFs..."
                disabled={!isOnline}
                className="w-full bg-transparent text-[13px] text-[var(--shush-fg)] placeholder:text-[var(--shush-muted)] outline-none disabled:opacity-50"
              />
              {gifQuery && (
                <button
                  type="button"
                  onClick={() => setGifQuery('')}
                  className="text-[var(--shush-muted)] p-0.5"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {isOnline && (
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {GIF_QUICK_TAGS.map((tag) => {
                  const selected = gifQuery.trim() === tag.query;
                  return (
                    <button
                      key={tag.label}
                      type="button"
                      onClick={() => setGifQuery(tag.query)}
                      className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold shrink-0 transition-colors ${
                        selected
                          ? 'bg-[var(--shush-accent-soft)] text-[var(--shush-accent)]'
                          : 'bg-[var(--shush-elevated)] text-[var(--shush-muted)]'
                      }`}
                    >
                      {tag.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto no-scrollbar px-3 pb-3">
            {gifOfflineNotice || !isOnline ? (
              <div className="py-8 flex flex-col items-center gap-2 text-center text-[var(--shush-muted)]">
                <WifiOff className="w-6 h-6" />
                <p className="text-[13px] font-medium text-[var(--shush-fg)]">
                  GIFs are available when you&apos;re online
                </p>
                <p className="text-[11px]">Emojis and your saved stickers always work offline.</p>
              </div>
            ) : loadingGifs ? (
              <div className="grid grid-cols-2 gap-2">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div
                    key={i}
                    className="aspect-[4/3] rounded-xl bg-[var(--shush-elevated)] animate-pulse"
                  />
                ))}
              </div>
            ) : gifs.length === 0 ? (
              <p className="text-[12.5px] text-[var(--shush-muted)] py-8 text-center">
                No GIFs found. Try another search.
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {gifs.map((g) => (
                  <button
                    type="button"
                    key={g.id}
                    onClick={() => {
                      hapticTick(10);
                      onSendGif(g.url, g.title);
                    }}
                    className="aspect-[4/3] rounded-xl overflow-hidden bg-[var(--shush-elevated)] active:scale-[0.97] transition-transform"
                  >
                    <img
                      src={g.previewUrl}
                      alt={g.title}
                      referrerPolicy="no-referrer"
                      loading="lazy"
                      className="w-full h-full object-cover block"
                    />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
