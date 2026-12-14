import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Camera,
  Type,
  Clock,
  Eye,
  Heart,
  Trash2,
  X,
  Send,
  BellOff,
  Bell,
  ChevronDown,
  ChevronUp,
  History,
  Pause,
  Play,
  Users,
  Plus,
} from 'lucide-react';
import type { Contact, InstantMoment, UserIdentity } from '../types/shush';
import { getContactDisplayName } from '../data/seedData';
import { hapticTick } from '../transport/transportClient';
import { useBackHandler } from '../utils/backNavigation';
import { MomentComposerOverlay, type ComposedMomentPayload } from './MomentComposerOverlay';

interface MomentsTabProps {
  identity: UserIdentity;
  contacts: Contact[];
  moments: InstantMoment[];
  momentMemories: InstantMoment[];
  onPublishMoment: (payload: ComposedMomentPayload) => void;
  onMarkMomentSeen: (momentId: string) => void;
  onReactToMoment: (momentId: string, emoji: string) => void;
  onReplyToMoment: (moment: InstantMoment, replyText: string) => void;
  onDeleteMoment: (momentId: string) => void;
  onToggleMuteContactMoments: (contactId: string) => void;
  onClearMemory: (momentId: string) => void;
  onNotify: (msg: string) => void;
}

const QUICK_REACTIONS = ['❤️', '🔥', '😂', '😮', '👏', '✨'];

const FONT_CLASS_MAP: Record<string, string> = {
  display: 'font-display font-bold',
  serif: 'font-serif italic font-semibold',
  mono: 'font-mono font-semibold tracking-tight',
};

function formatMomentAgo(ts: number, nowMs = Date.now()): string {
  const diffMin = Math.max(0, Math.floor((nowMs - ts) / 60000));
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const hrs = Math.floor(diffMin / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return new Date(ts).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

interface StoryGroup {
  ownerId: string;
  ownerName: string;
  ownerAvatarUrl?: string;
  accentTone?: string;
  initials: string;
  items: InstantMoment[];
  hasUnseen: boolean;
  muted: boolean;
}

export const MomentsTab: React.FC<MomentsTabProps> = ({
  identity,
  contacts,
  moments,
  momentMemories,
  onPublishMoment,
  onMarkMomentSeen,
  onReactToMoment,
  onReplyToMoment,
  onDeleteMoment,
  onToggleMuteContactMoments,
  onClearMemory,
  onNotify,
}) => {
  const [composerMode, setComposerMode] = useState<'camera' | 'video' | 'text' | null>(null);
  const [showMutedSection, setShowMutedSection] = useState(false);
  const [memoriesOpen, setMemoriesOpen] = useState(false);

  // Story Viewer State (auto-advances across moments & across contacts)
  const [viewerPlaylist, setViewerPlaylist] = useState<StoryGroup[]>([]);
  const [groupIdx, setGroupIdx] = useState(0);
  const [itemIdx, setItemIdx] = useState(0);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [progress, setProgress] = useState(0); // 0..100
  const [replyText, setReplyText] = useState('');
  const [viewersSheetOpen, setViewersSheetOpen] = useState(false);

  const holdTimerRef = useRef<number | null>(null);
  const contactMap = useMemo(() => new Map(contacts.map((c) => [c.id, c])), [contacts]);

  useBackHandler(viewersSheetOpen, 105, () => setViewersSheetOpen(false));
  useBackHandler(viewerOpen, 100, () => {
    setViewerOpen(false);
    setViewersSheetOpen(false);
    setReplyText('');
  });
  useBackHandler(memoriesOpen, 80, () => setMemoriesOpen(false));

  const [liveNow, setLiveNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setLiveNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const activeMoments = useMemo(
    () => moments.filter((m) => m.expiresAt > liveNow),
    [moments, liveNow]
  );

  const myMoments = useMemo(
    () =>
      activeMoments
        .filter((m) => m.ownerId === 'me')
        .sort((a, b) => a.createdAt - b.createdAt),
    [activeMoments]
  );

  const { activeGroups, mutedGroups } = useMemo(() => {
    const byOwner = new Map<string, InstantMoment[]>();
    for (const m of activeMoments) {
      if (m.ownerId === 'me') continue;
      const list = byOwner.get(m.ownerId) || [];
      list.push(m);
      byOwner.set(m.ownerId, list);
    }

    const active: StoryGroup[] = [];
    const muted: StoryGroup[] = [];

    for (const [ownerId, items] of byOwner.entries()) {
      items.sort((a, b) => a.createdAt - b.createdAt);
      const c = contactMap.get(ownerId);
      const group: StoryGroup = {
        ownerId,
        ownerName: c ? getContactDisplayName(c) : items[0]?.ownerName || 'Contact',
        ownerAvatarUrl: c?.avatarUrl || items[0]?.ownerAvatarUrl,
        accentTone: c?.accentTone,
        initials: c?.initials || (items[0]?.ownerName || 'C').slice(0, 2).toUpperCase(),
        items,
        hasUnseen: items.some((x) => !x.seenByMe),
        muted: Boolean(c?.momentsMuted),
      };
      if (group.muted) muted.push(group);
      else active.push(group);
    }

    const sortGroups = (arr: StoryGroup[]) =>
      arr.sort((a, b) => {
        if (a.hasUnseen !== b.hasUnseen) return a.hasUnseen ? -1 : 1;
        const aLatest = a.items[a.items.length - 1]?.createdAt || 0;
        const bLatest = b.items[b.items.length - 1]?.createdAt || 0;
        return bLatest - aLatest;
      });

    return { activeGroups: sortGroups(active), mutedGroups: sortGroups(muted) };
  }, [activeMoments, contactMap]);

  const activeGroup = viewerOpen ? viewerPlaylist[groupIdx] || null : null;
  const activeMoment = activeGroup ? activeGroup.items[itemIdx] || null : null;

  // Mark seen whenever a peer moment opens
  useEffect(() => {
    if (!viewerOpen || !activeMoment) return;
    if (activeMoment.ownerId !== 'me' && !activeMoment.seenByMe) {
      onMarkMomentSeen(activeMoment.id);
    }
  }, [viewerOpen, activeMoment?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const advanceStory = (dir: 1 | -1) => {
    if (!activeGroup) return;
    if (dir === 1) {
      if (itemIdx + 1 < activeGroup.items.length) {
        setItemIdx((i) => i + 1);
        setProgress(0);
      } else if (groupIdx + 1 < viewerPlaylist.length) {
        setGroupIdx((g) => g + 1);
        setItemIdx(0);
        setProgress(0);
      } else {
        setViewerOpen(false);
        setReplyText('');
      }
    } else {
      if (itemIdx > 0) {
        setItemIdx((i) => i - 1);
        setProgress(0);
      } else if (groupIdx > 0) {
        const prevGroup = viewerPlaylist[groupIdx - 1];
        setGroupIdx((g) => g - 1);
        setItemIdx(Math.max(0, prevGroup.items.length - 1));
        setProgress(0);
      } else {
        setProgress(0);
      }
    }
  };

  // Auto-advance timer with progress bar (pauses while holding, typing reply, or viewing viewers)
  useEffect(() => {
    if (!viewerOpen || !activeMoment || isPaused || viewersSheetOpen || replyText.length > 0) {
      return;
    }
    const durationMs = activeMoment.mediaKind === 'video' ? 12000 : 5500;
    const stepMs = 60;
    const increment = (stepMs / durationMs) * 100;

    const timer = window.setInterval(() => {
      setProgress((prev) => {
        if (prev + increment >= 100) {
          window.clearInterval(timer);
          setTimeout(() => advanceStory(1), 0);
          return 100;
        }
        return prev + increment;
      });
    }, stepMs);

    return () => window.clearInterval(timer);
  }, [viewerOpen, activeMoment?.id, isPaused, viewersSheetOpen, replyText.length, groupIdx, itemIdx]); // eslint-disable-line react-hooks/exhaustive-deps

  const openPlaylistAt = (playlist: StoryGroup[], startGroupIdx: number) => {
    if (!playlist[startGroupIdx] || playlist[startGroupIdx].items.length === 0) return;
    hapticTick(8);
    const targetGroup = playlist[startGroupIdx];
    const firstUnseen = targetGroup.items.findIndex((x) => !x.seenByMe);
    setViewerPlaylist(playlist);
    setGroupIdx(startGroupIdx);
    setItemIdx(firstUnseen >= 0 ? firstUnseen : 0);
    setProgress(0);
    setIsPaused(false);
    setReplyText('');
    setViewersSheetOpen(false);
    setViewerOpen(true);
  };

  const openMyStory = () => {
    if (myMoments.length === 0) {
      setComposerMode('camera');
      return;
    }
    openPlaylistAt(
      [
        {
          ownerId: 'me',
          ownerName: 'My Moments',
          ownerAvatarUrl: identity.avatarDataUrl,
          initials: identity.displayName.slice(0, 2).toUpperCase(),
          items: myMoments,
          hasUnseen: false,
          muted: false,
        },
      ],
      0
    );
  };

  return (
    <div className="flex flex-col h-full bg-[var(--shush-bg)] text-[var(--shush-fg)] relative">
      {/* Header */}
      <header className="px-4 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-2 flex items-center justify-between gap-2 shrink-0">
        <h1 className="text-xl font-display font-bold tracking-tight">Moments</h1>
        <button
          type="button"
          onClick={() => {
            hapticTick(8);
            setMemoriesOpen(true);
          }}
          aria-label="Private Memories Archive"
          className="h-10 px-3.5 rounded-xl bg-[var(--shush-surface)] border border-[var(--shush-border)] text-xs font-semibold text-[var(--shush-muted)] hover:text-[var(--shush-fg)] flex items-center gap-1.5 active:scale-95 transition-transform tabular-nums"
        >
          <History className="w-4 h-4 text-[var(--shush-accent)]" />
          <span>Memories{momentMemories.length > 0 ? ` (${momentMemories.length})` : ''}</span>
        </button>
      </header>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto no-scrollbar px-4 pt-2 pb-32 space-y-5">
        {/* My Status Card (Clean single tap surface) */}
        <section className="rounded-3xl bg-[var(--shush-surface)] border border-[var(--shush-border)] overflow-hidden">
          <button
            type="button"
            onClick={openMyStory}
            className="w-full p-4 flex items-center gap-3.5 text-left active:bg-[var(--shush-elevated)]/60 transition-colors"
          >
            <div className="relative shrink-0">
              <div
                className={`w-14 h-14 rounded-full overflow-hidden flex items-center justify-center text-sm font-display font-bold bg-[var(--shush-elevated)] ${
                  myMoments.length > 0
                    ? 'ring-2 ring-[var(--shush-accent)] ring-offset-2 ring-offset-[var(--shush-surface)]'
                    : ''
                }`}
              >
                {identity.avatarDataUrl ? (
                  <img src={identity.avatarDataUrl} alt={identity.displayName} className="w-full h-full object-cover" />
                ) : (
                  identity.displayName.slice(0, 2).toUpperCase()
                )}
              </div>
              {myMoments.length === 0 && (
                <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full shush-brand-gradient text-[var(--shush-accent-fg)] flex items-center justify-center border-2 border-[var(--shush-surface)]">
                  <Plus className="w-3 h-3" />
                </span>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-display font-bold">My Moment</div>
              <div className="text-xs text-[var(--shush-muted)] mt-0.5 truncate tabular-nums">
                {myMoments.length > 0
                  ? `${myMoments.length} active · ${myMoments.reduce((s, m) => s + m.seenByIds.length, 0)} views · Tap to view`
                  : 'Tap to add a photo, 30s video, or text update'}
              </div>
            </div>
          </button>
        </section>

        {/* Recent Updates */}
        <section>
          <div className="flex items-center justify-between mb-2.5 px-1">
            <h2 className="text-xs font-semibold text-[var(--shush-muted)]">
              Recent updates
            </h2>
            <span className="text-xs text-[var(--shush-muted)] tabular-nums">
              {activeGroups.length} {activeGroups.length === 1 ? 'person' : 'people'}
            </span>
          </div>

          {activeGroups.length === 0 ? (
            <div className="rounded-3xl bg-[var(--shush-surface)] border border-[var(--shush-border)] p-8 text-center">
              <p className="text-sm font-display font-semibold">No circle updates right now</p>
              <p className="text-xs text-[var(--shush-muted)] mt-1 max-w-[230px] mx-auto leading-relaxed">
                Moments from your contacts are end-to-end encrypted and disappear automatically.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {activeGroups.map((group, idx) => {
                const latest = group.items[group.items.length - 1];
                return (
                  <div
                    key={group.ownerId}
                    className="flex items-center gap-3 p-3 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)]"
                  >
                    <button
                      type="button"
                      onClick={() => openPlaylistAt(activeGroups, idx)}
                      className="flex items-center gap-3 flex-1 min-w-0 text-left"
                    >
                      <div
                        className={`w-12 h-12 rounded-full overflow-hidden flex items-center justify-center text-xs font-bold shrink-0 ${
                          group.accentTone || 'bg-[var(--shush-elevated)]'
                        } ${
                          group.hasUnseen
                            ? 'ring-2 ring-[var(--shush-accent)] ring-offset-2 ring-offset-[var(--shush-surface)]'
                            : 'ring-2 ring-[var(--shush-border)] ring-offset-2 ring-offset-[var(--shush-surface)]'
                        }`}
                      >
                        {group.ownerAvatarUrl ? (
                          <img src={group.ownerAvatarUrl} alt={group.ownerName} className="w-full h-full object-cover" />
                        ) : (
                          group.initials
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-display font-semibold truncate">{group.ownerName}</div>
                        <div className="text-xs text-[var(--shush-muted)] mt-0.5 flex items-center gap-1.5 tabular-nums">
                          <Clock className="w-3 h-3 shrink-0" />
                          <span>{formatMomentAgo(latest.createdAt, liveNow)}</span>
                          <span>·</span>
                          <span>
                            {group.items.length} {group.items.length === 1 ? 'update' : 'updates'}
                          </span>
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        hapticTick(8);
                        onToggleMuteContactMoments(group.ownerId);
                      }}
                      aria-label={`Mute ${group.ownerName}'s moments`}
                      title="Mute updates"
                      className="w-10 h-10 rounded-full flex items-center justify-center text-[var(--shush-muted)] hover:text-[var(--shush-fg)]"
                    >
                      <BellOff className="w-4 h-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Collapsed Muted Updates Section */}
        {mutedGroups.length > 0 && (
          <section>
            <button
              type="button"
              onClick={() => setShowMutedSection((v) => !v)}
              className="w-full flex items-center justify-between px-1 py-2 text-xs font-semibold text-[var(--shush-muted)] tabular-nums"
            >
              <span>Muted updates ({mutedGroups.length})</span>
              {showMutedSection ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>

            {showMutedSection && (
              <div className="space-y-2 mt-1 opacity-80">
                {mutedGroups.map((group, idx) => (
                  <div
                    key={group.ownerId}
                    className="flex items-center gap-3 p-3 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)]"
                  >
                    <button
                      type="button"
                      onClick={() => openPlaylistAt(mutedGroups, idx)}
                      className="flex items-center gap-3 flex-1 min-w-0 text-left"
                    >
                      <div
                        className={`w-11 h-11 rounded-full overflow-hidden flex items-center justify-center text-xs font-bold shrink-0 ${
                          group.accentTone || 'bg-[var(--shush-elevated)]'
                        }`}
                      >
                        {group.ownerAvatarUrl ? (
                          <img src={group.ownerAvatarUrl} alt="" className="w-full h-full object-cover" />
                        ) : (
                          group.initials
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold truncate">{group.ownerName}</div>
                        <div className="text-xs text-[var(--shush-muted)]">
                          {group.items.length} muted update{group.items.length === 1 ? '' : 's'}
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        hapticTick(8);
                        onToggleMuteContactMoments(group.ownerId);
                      }}
                      className="h-9 px-3 rounded-xl bg-[var(--shush-elevated)] text-xs font-semibold flex items-center gap-1"
                    >
                      <Bell className="w-3.5 h-3.5" />
                      Unmute
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>

      {/* Thumb-Zone Dual FAB Stack (Text Moment + Camera/Video Moment) */}
      <div className="absolute right-4 bottom-4 z-20 flex flex-col items-center gap-3">
        <button
          type="button"
          onClick={() => {
            hapticTick(8);
            setComposerMode('text');
          }}
          aria-label="Create text moment"
          className="w-11 h-11 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] text-[var(--shush-fg)] shadow-lg flex items-center justify-center active:scale-95 transition-transform"
        >
          <Type className="w-5 h-5" />
        </button>
        <button
          type="button"
          onClick={() => {
            hapticTick(10);
            setComposerMode('camera');
          }}
          aria-label="Capture photo or video moment"
          className="w-14 h-14 rounded-2xl shush-brand-gradient text-[var(--shush-accent-fg)] shush-brand-shadow flex items-center justify-center active:scale-95 transition-transform"
        >
          <Camera className="w-6 h-6" />
        </button>
      </div>

      {/* Fullscreen Story Composer */}
      {composerMode && (
        <MomentComposerOverlay
          contacts={contacts}
          initialMode={composerMode}
          onPublish={(payload) => {
            onPublishMoment(payload);
            setComposerMode(null);
          }}
          onClose={() => setComposerMode(null)}
          onNotify={onNotify}
        />
      )}

      {/* Fullscreen Story Viewer (Progress Bars, Tap Left/Right, Hold-to-Pause, Auto-Advance Across Contacts) */}
      <AnimatePresence>
        {viewerOpen && activeGroup && activeMoment && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black text-white flex flex-col select-none"
          >
            {/* Top Progress Segments + Header */}
            <div className="absolute top-0 inset-x-0 z-30 px-3 pt-[calc(0.65rem+env(safe-area-inset-top))] pb-3 bg-gradient-to-b from-black/80 to-transparent">
              <div className="flex items-center gap-1 mb-3">
                {activeGroup.items.map((item, idx) => (
                  <div key={item.id} className="h-1 flex-1 rounded-full bg-white/25 overflow-hidden">
                    <div
                      style={{
                        width:
                          idx < itemIdx ? '100%' : idx === itemIdx ? `${Math.min(100, progress)}%` : '0%',
                      }}
                      className="h-full bg-white transition-[width] duration-75 linear"
                    />
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-9 h-9 rounded-full overflow-hidden flex items-center justify-center text-xs font-bold shrink-0 ${
                      activeGroup.accentTone || 'bg-white/15'
                    }`}
                  >
                    {activeGroup.ownerAvatarUrl ? (
                      <img src={activeGroup.ownerAvatarUrl} alt="" className="w-full h-full object-cover" />
                    ) : (
                      activeGroup.initials
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-bold truncate">{activeGroup.ownerName}</div>
                    <div className="text-[11px] text-white/75 flex items-center gap-1.5">
                      <span>{formatMomentAgo(activeMoment.createdAt, liveNow)}</span>
                      {activeMoment.audience && activeMoment.audience !== 'all' && (
                        <>
                          <span>·</span>
                          <span className="inline-flex items-center gap-0.5 text-[var(--shush-accent)]">
                            <Users className="w-3 h-3" />
                            {activeMoment.audience === 'only' ? 'Close Friends' : 'Custom'}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setIsPaused((p) => !p)}
                    aria-label={isPaused ? 'Resume story' : 'Pause story'}
                    className="w-9 h-9 rounded-full bg-black/40 flex items-center justify-center"
                  >
                    {isPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
                  </button>
                  {activeMoment.ownerId === 'me' && (
                    <button
                      type="button"
                      onClick={() => {
                        hapticTick(12);
                        onDeleteMoment(activeMoment.id);
                        setViewerOpen(false);
                      }}
                      aria-label="Delete moment"
                      className="w-9 h-9 rounded-full bg-black/40 text-red-400 flex items-center justify-center"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setViewerOpen(false)}
                    aria-label="Close viewer"
                    className="w-9 h-9 rounded-full bg-black/40 flex items-center justify-center"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Story Media + Tap Left/Right + Hold-to-Pause Surface */}
            <div
              className="flex-1 relative flex items-center justify-center overflow-hidden"
              onPointerDown={() => {
                holdTimerRef.current = window.setTimeout(() => setIsPaused(true), 180);
              }}
              onPointerUp={(e) => {
                if (holdTimerRef.current !== null) {
                  window.clearTimeout(holdTimerRef.current);
                  holdTimerRef.current = null;
                }
                if (isPaused) {
                  setIsPaused(false);
                  return;
                }
                const rect = e.currentTarget.getBoundingClientRect();
                const ratio = (e.clientX - rect.left) / rect.width;
                if (ratio < 0.34) advanceStory(-1);
                else advanceStory(1);
              }}
              onPointerLeave={() => {
                if (holdTimerRef.current !== null) {
                  window.clearTimeout(holdTimerRef.current);
                  holdTimerRef.current = null;
                }
                setIsPaused(false);
              }}
            >
              {activeMoment.mediaKind === 'text' ? (
                <div
                  style={{
                    background:
                      activeMoment.textBg ||
                      'linear-gradient(135deg, #0f172a 0%, #1e3a8a 55%, #0ea5e9 100%)',
                  }}
                  className="w-full h-full flex items-center justify-center px-8 text-center"
                >
                  <p
                    className={`text-2xl sm:text-3xl leading-snug break-words ${
                      FONT_CLASS_MAP[activeMoment.textFont || 'display'] || 'font-display font-bold'
                    }`}
                  >
                    {activeMoment.textContent || activeMoment.caption}
                  </p>
                </div>
              ) : activeMoment.mediaKind === 'video' && activeMoment.videoDataUrl ? (
                <video
                  key={activeMoment.id}
                  src={activeMoment.videoDataUrl}
                  autoPlay
                  loop
                  playsInline
                  className="w-full h-full object-contain"
                />
              ) : (
                <img
                  src={activeMoment.imageDataUrl}
                  alt={activeMoment.caption || 'Moment'}
                  className="w-full h-full object-contain"
                />
              )}

              {activeMoment.caption && activeMoment.mediaKind !== 'text' && (
                <div className="absolute bottom-24 inset-x-4 text-center pointer-events-none">
                  <span className="inline-block px-3.5 py-2 rounded-2xl bg-black/65 backdrop-blur-md text-sm">
                    {activeMoment.caption}
                  </span>
                </div>
              )}
            </div>

            {/* Bottom Controls: Viewers (own) OR Quick Reactions + Reply (peer) */}
            <div className="px-4 pt-2 pb-[calc(1.2rem+env(safe-area-inset-bottom))] bg-gradient-to-t from-black via-black/85 to-transparent z-30">
              {activeMoment.ownerId === 'me' ? (
                <button
                  type="button"
                  onClick={() => setViewersSheetOpen(true)}
                  className="w-full h-11 rounded-2xl bg-white/12 backdrop-blur-md text-xs font-semibold flex items-center justify-center gap-2"
                >
                  <Eye className="w-4 h-4 text-[var(--shush-accent)]" />
                  <span>
                    Viewed by {activeMoment.seenByIds.length}
                    {activeMoment.reactions && activeMoment.reactions.length > 0
                      ? ` · ${activeMoment.reactions.length} reaction${
                          activeMoment.reactions.length === 1 ? '' : 's'
                        }`
                      : ''}
                  </span>
                </button>
              ) : (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-around">
                    {QUICK_REACTIONS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => {
                          hapticTick(10);
                          onReactToMoment(activeMoment.id, emoji);
                          onNotify(`Reacted ${emoji}`);
                        }}
                        className={`w-10 h-10 rounded-full flex items-center justify-center text-xl active:scale-125 transition-transform ${
                          activeMoment.myReaction === emoji ? 'bg-white/25 ring-2 ring-white' : 'bg-white/10'
                        }`}
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const clean = replyText.trim();
                      if (!clean) return;
                      hapticTick(10);
                      onReplyToMoment(activeMoment, clean);
                      setReplyText('');
                      onNotify(`Replied to ${activeGroup.ownerName}`);
                    }}
                    className="flex items-center gap-2"
                  >
                    <input
                      type="text"
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      placeholder={`Reply privately to ${activeGroup.ownerName}…`}
                      className="flex-1 h-11 px-4 rounded-full bg-white/12 border border-white/20 text-sm text-white placeholder-white/60 focus:outline-none"
                    />
                    <button
                      type="submit"
                      aria-label="Send reply"
                      className="w-11 h-11 rounded-full shush-brand-gradient text-[var(--shush-accent-fg)] flex items-center justify-center shrink-0"
                    >
                      <Send className="w-4 h-4" />
                    </button>
                  </form>
                </div>
              )}
            </div>

            {/* Own Moment Viewers & Reactions Sheet */}
            {viewersSheetOpen && (
              <div
                className="fixed inset-0 z-50 bg-black/65 flex items-end justify-center"
                onClick={() => setViewersSheetOpen(false)}
              >
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="w-full max-w-md max-h-[60vh] flex flex-col rounded-t-3xl bg-[var(--shush-surface)] text-[var(--shush-fg)] px-5 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
                >
                  <div className="w-10 h-1.5 rounded-full bg-[var(--shush-border)] mx-auto mb-2" />
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-base font-display font-bold">
                      Viewed by ({activeMoment.seenByIds.length})
                    </h3>
                    <button
                      type="button"
                      onClick={() => setViewersSheetOpen(false)}
                      aria-label="Close"
                      className="w-11 h-11 -mr-2 rounded-full flex items-center justify-center text-[var(--shush-muted)]"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>
                  <div className="flex-1 overflow-y-auto no-scrollbar space-y-2">
                    {activeMoment.seenByIds.length === 0 ? (
                      <p className="text-xs text-[var(--shush-muted)] text-center py-6">
                        No views yet.
                      </p>
                    ) : (
                      activeMoment.seenByIds.map((vid) => {
                        const c = contactMap.get(vid);
                        const reaction = activeMoment.reactions?.find((r) => r.contactId === vid);
                        return (
                          <div
                            key={vid}
                            className="flex items-center justify-between px-3 py-2.5 rounded-xl bg-[var(--shush-bg)]"
                          >
                            <span className="text-sm font-medium">{getContactDisplayName(c)}</span>
                            {reaction ? (
                              <span className="text-lg">{reaction.emoji}</span>
                            ) : (
                              <Heart className="w-3.5 h-3.5 text-[var(--shush-muted)] opacity-40" />
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Private Memories Archive Modal */}
      <AnimatePresence>
        {memoriesOpen && (
          <motion.div
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 24 }}
            className="fixed inset-0 z-50 bg-[var(--shush-bg)] text-[var(--shush-fg)] flex flex-col"
          >
            <header className="px-3 pt-[calc(0.65rem+env(safe-area-inset-top))] pb-2.5 border-b border-[var(--shush-border)] flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMemoriesOpen(false)}
                  className="w-11 h-11 rounded-full flex items-center justify-center"
                >
                  <X className="w-5 h-5" />
                </button>
                <div>
                  <h2 className="text-lg font-display font-bold">Private Memories</h2>
                  <p className="text-xs text-[var(--shush-muted)]">
                    Your archived Moments — visible only to you
                  </p>
                </div>
              </div>
            </header>

            <div className="flex-1 overflow-y-auto no-scrollbar p-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
              {momentMemories.length === 0 ? (
                <div className="py-20 text-center px-6">
                  <History className="w-8 h-8 text-[var(--shush-muted)] mx-auto mb-2.5" />
                  <p className="text-sm font-semibold">No archived memories yet</p>
                  <p className="text-xs text-[var(--shush-muted)] mt-1">
                    Your Moments are automatically saved here privately when you post them.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  {momentMemories.map((mem) => (
                    <div
                      key={mem.id}
                      className="rounded-2xl overflow-hidden border border-[var(--shush-border)] bg-[var(--shush-surface)] flex flex-col"
                    >
                      <div className="relative aspect-[3/4] bg-black flex items-center justify-center overflow-hidden">
                        {mem.mediaKind === 'text' ? (
                          <div
                            style={{ background: mem.textBg }}
                            className="w-full h-full flex items-center justify-center p-3 text-center text-white text-sm font-bold"
                          >
                            {mem.textContent}
                          </div>
                        ) : mem.mediaKind === 'video' && mem.videoDataUrl ? (
                          <video src={mem.videoDataUrl} muted playsInline className="w-full h-full object-cover" />
                        ) : (
                          <img src={mem.imageDataUrl} alt="" className="w-full h-full object-cover" />
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            hapticTick(8);
                            onClearMemory(mem.id);
                          }}
                          aria-label="Remove memory"
                          className="absolute top-2 right-2 w-8 h-8 rounded-full bg-black/60 text-white flex items-center justify-center"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="p-2.5 text-[11px] text-[var(--shush-muted)] flex items-center justify-between">
                        <span>{new Date(mem.createdAt).toLocaleDateString()}</span>
                        <span>{mem.seenByIds.length} views</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
