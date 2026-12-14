import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Search,
  UserPlus,
  Lock,
  LockOpen,
  X,
  CheckCheck,
  Check,
  Image as ImageIcon,
  Paperclip,
  Bookmark,
  Pin,
  PinOff,
  Archive,
  ArchiveRestore,
  BellOff,
  Bell,
  FolderPlus,
  Folder,
  Star,
  BookUser,
  MoreVertical,
  MailOpen,
  Mail,
  Trash2,
  Eye,
  Clock,
  ShieldCheck,
  UserCheck,
  UserX,
  Ban,
  Mic,
  Link2,
  BarChart2,
  RefreshCw,
  MessageSquarePlus,
} from 'lucide-react';
import type {
  ChatFilter,
  ChatFolder,
  ChatMessage,
  Contact,
  ContactRequest,
  InstantMoment,
  UserIdentity,
} from '../types/shush';
import { getContactDisplayName } from '../data/seedData';
import { hapticTick, type TransportConnectionState } from '../transport/transportClient';
import { useBackHandler } from '../utils/backNavigation';
import { ShushMark } from './ShushMark';
import { ShushLockIcon, ShushVoiceIcon } from './ShushIcons';

type SearchCategory = 'all' | 'messages' | 'photos' | 'files' | 'voice' | 'links' | 'polls' | 'starred';

interface ChatListTabProps {
  identity: UserIdentity;
  contacts: Contact[];
  messages: Record<string, ChatMessage[]>;
  moments: InstantMoment[];
  folders: ChatFolder[];
  contactRequests: ContactRequest[];
  appLockEnabled: boolean;
  showActiveNowRail: boolean;
  connectionState: TransportConnectionState;
  savedMessagesContactId: string;
  scrollSignal?: number;
  onOpenChat: (contactId: string, focusMessageId?: string) => void;
  onOpenAddContact: () => void;
  onOpenStarredHub: () => void;
  onOpenContactsDirectory: () => void;
  onLockVault: () => void;
  onPromptSetupLock: () => void;
  onRefreshConnection: () => void;
  onVerifyLockedChatsAccess: () => Promise<boolean>;
  onTogglePinContact: (contactId: string) => void;
  onToggleArchiveContact: (contactId: string) => void;
  onToggleLockContact: (contactId: string) => void;
  onMuteContact: (contactId: string, durationMs: number | null) => void;
  onSetContactUnread: (contactId: string, unread: boolean) => void;
  onMarkAllRead: () => void;
  onDeleteContactChat: (contactId: string) => void;
  onCreateFolder: (name: string) => void;
  onDeleteFolder: (folderId: string) => void;
  onAssignContactFolders: (contactId: string, folderIds: string[]) => void;
  onAcceptContactRequest: (requestId: string) => void;
  onDeleteContactRequest: (requestId: string) => void;
  onBlockContactRequest: (requestId: string) => void;
  onPinHomeScreenShortcut?: (contact: Contact) => void;
}

function formatRowTime(ts: number, nowMs = Date.now()): string {
  const date = new Date(ts);
  const now = new Date(nowMs);
  const isToday = date.toDateString() === now.toDateString();
  if (isToday) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  const diffDays = Math.floor((now.getTime() - ts) / 86400000);
  if (diffDays < 7) {
    return date.toLocaleDateString([], { weekday: 'short' });
  }
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export const formatShortTime = formatRowTime;

function isContactMuted(contact: Contact, nowMs = Date.now()): boolean {
  if (!contact.mutedUntil) return false;
  return contact.mutedUntil === -1 || contact.mutedUntil > nowMs;
}

function highlightMatch(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) return text;
  const start = Math.max(0, idx - 26);
  const snippet = (start > 0 ? '…' : '') + text.slice(start, start + 110);
  const sIdx = snippet.toLowerCase().indexOf(q.toLowerCase());
  if (sIdx === -1) return snippet;
  return (
    <>
      {snippet.slice(0, sIdx)}
      <mark className="bg-[var(--shush-accent)]/25 text-[var(--shush-fg)] rounded px-0.5 font-semibold">
        {snippet.slice(sIdx, sIdx + q.length)}
      </mark>
      {snippet.slice(sIdx + q.length)}
    </>
  );
}

interface SwipeChatRowProps {
  contact: Contact;
  lastMsg?: ChatMessage;
  nowMs: number;
  selected: boolean;
  selectionMode: boolean;
  hasUnseenMoment: boolean;
  isMuted: boolean;
  onTap: () => void;
  onLongPress: () => void;
  onSwipeRightAction: () => void;
  onSwipeLeftArchive: () => void;
  onSwipeLeftMute: () => void;
}

const SwipeChatRow: React.FC<SwipeChatRowProps> = ({
  contact,
  lastMsg,
  nowMs,
  selected,
  selectionMode,
  hasUnseenMoment,
  isMuted,
  onTap,
  onLongPress,
  onSwipeRightAction,
  onSwipeLeftArchive,
  onSwipeLeftMute,
}) => {
  const [offsetX, setOffsetX] = useState(0);
  const touchStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const swipingRef = useRef(false);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressFiredRef = useRef(false);

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    touchStartRef.current = { x: t.clientX, y: t.clientY, time: Date.now() };
    swipingRef.current = false;
    longPressFiredRef.current = false;
    clearLongPress();
    longPressTimerRef.current = window.setTimeout(() => {
      longPressFiredRef.current = true;
      hapticTick(18);
      onLongPress();
    }, 460);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!touchStartRef.current || selectionMode) return;
    const t = e.touches[0];
    const dx = t.clientX - touchStartRef.current.x;
    const dy = t.clientY - touchStartRef.current.y;
    if (Math.abs(dx) > 10 || Math.abs(dy) > 10) {
      clearLongPress();
    }
    if (!swipingRef.current) {
      if (Math.abs(dx) > 16 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        swipingRef.current = true;
      } else {
        return;
      }
    }
    const clamped = Math.max(-128, Math.min(92, dx));
    setOffsetX(clamped);
  };

  const handleTouchEnd = () => {
    clearLongPress();
    if (swipingRef.current) {
      if (offsetX > 62) {
        hapticTick(14);
        onSwipeRightAction();
        setOffsetX(0);
      } else if (offsetX < -88) {
        hapticTick(14);
        onSwipeLeftArchive();
        setOffsetX(0);
      } else if (offsetX < -42) {
        // Snap open to reveal Mute + Archive buttons
        setOffsetX(-116);
      } else {
        setOffsetX(0);
      }
      swipingRef.current = false;
      touchStartRef.current = null;
      return;
    }
    touchStartRef.current = null;
  };

  const name = contact.isSelfNotes ? 'Saved Messages' : getContactDisplayName(contact);

  return (
    <div className="relative overflow-hidden rounded-2xl">
      {/* Swipe Right Background (Pin / Read) */}
      {!selectionMode && (
        <div
          className={`absolute inset-y-0 left-0 w-24 flex items-center justify-start pl-4 bg-[var(--shush-accent)]/20 text-[var(--shush-accent)] transition-opacity ${
            offsetX > 8 ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          <div className="flex flex-col items-center gap-0.5 text-[10px] font-semibold">
            {contact.pinned ? <PinOff className="w-4 h-4" /> : <Pin className="w-4 h-4" />}
            <span>{contact.pinned ? 'Unpin' : 'Pin'}</span>
          </div>
        </div>
      )}

      {/* Swipe Left Background (Mute + Archive) */}
      {!selectionMode && !contact.isSelfNotes && (
        <div
          className={`absolute inset-y-0 right-0 flex items-stretch transition-opacity ${
            offsetX < -8 ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          <button
            type="button"
            onClick={() => {
              hapticTick(10);
              onSwipeLeftMute();
              setOffsetX(0);
            }}
            className="w-14 bg-amber-500/20 text-amber-400 flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold"
          >
            {isMuted ? <Bell className="w-4 h-4" /> : <BellOff className="w-4 h-4" />}
            <span>{isMuted ? 'Unmute' : 'Mute'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              hapticTick(10);
              onSwipeLeftArchive();
              setOffsetX(0);
            }}
            className="w-15 bg-[var(--shush-elevated)] text-[var(--shush-fg)] flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold"
          >
            {contact.archived ? <ArchiveRestore className="w-4 h-4" /> : <Archive className="w-4 h-4" />}
            <span>{contact.archived ? 'Restore' : 'Archive'}</span>
          </button>
        </div>
      )}

      {/* Foreground Row */}
      <div
        style={{ transform: `translate3d(${offsetX}px, 0, 0)` }}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onContextMenu={(e) => {
          e.preventDefault();
          hapticTick(16);
          onLongPress();
        }}
        onClick={() => {
          if (longPressFiredRef.current) return;
          if (offsetX !== 0) {
            setOffsetX(0);
            return;
          }
          onTap();
        }}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onTap();
          }
        }}
        className={`relative z-10 w-full flex items-center gap-3 px-3 py-3 rounded-2xl text-left transition-transform duration-150 cursor-pointer select-none ${
          selected
            ? 'bg-[var(--shush-accent-soft)] border border-[var(--shush-accent)]/40'
            : 'bg-[var(--shush-bg)] active:bg-[var(--shush-surface)] hover:bg-[var(--shush-surface)]/70'
        }`}
      >
        {/* Avatar / Selection Check */}
        <div className="relative shrink-0">
          {contact.isSelfNotes ? (
            <div className="w-12 h-12 rounded-full shush-brand-gradient text-[var(--shush-accent-fg)] flex items-center justify-center shadow-sm">
              <Bookmark className="w-5 h-5" />
            </div>
          ) : (
            <div
              className={`w-12 h-12 rounded-full overflow-hidden flex items-center justify-center text-sm font-display font-semibold ${
                contact.accentTone
              } ${
                hasUnseenMoment
                  ? 'ring-2 ring-[var(--shush-accent)] ring-offset-2 ring-offset-[var(--shush-bg)]'
                  : ''
              }`}
            >
              {contact.avatarUrl ? (
                <img src={contact.avatarUrl} alt={name} className="w-full h-full object-cover" />
              ) : (
                contact.initials
              )}
            </div>
          )}

          {selected ? (
            <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-[var(--shush-accent)] text-[var(--shush-accent-fg)] flex items-center justify-center border-2 border-[var(--shush-bg)]">
              <Check className="w-3 h-3" />
            </span>
          ) : (
            !contact.isSelfNotes &&
            contact.isOnline && (
              <span className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-emerald-400 border-2 border-[var(--shush-bg)]" />
            )
          )}
        </div>

        {/* Name + Preview */}
        <div className="flex-1 min-w-0">
          <div className="flex items-baseline justify-between gap-2 mb-0.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="font-display font-semibold text-[15px] truncate">{name}</span>
              {contact.statusEmoji && <span className="text-xs shrink-0">{contact.statusEmoji}</span>}
              {Boolean(contact.disappearingTimerSec) && (
                <Clock className="w-3 h-3 text-[var(--shush-muted)] shrink-0" />
              )}
              {isMuted && <BellOff className="w-3 h-3 text-[var(--shush-muted)] shrink-0" />}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {contact.pinned && <Pin className="w-3 h-3 text-[var(--shush-accent)]" />}
              {lastMsg && (
                <span
                  className={`text-[11px] tabular-nums ${
                    contact.unreadCount > 0
                      ? 'text-[var(--shush-accent)] font-semibold'
                      : 'text-[var(--shush-muted)]'
                  }`}
                >
                  {formatRowTime(lastMsg.timestamp, nowMs)}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 text-[13px] text-[var(--shush-muted)] truncate">
              {contact.isTyping ? (
                <span className="text-[var(--shush-accent)] font-medium">typing…</span>
              ) : lastMsg ? (
                <>
                  {lastMsg.sender === 'me' && !contact.isSelfNotes && (
                    <span className="shrink-0">
                      {lastMsg.status === 'read' ? (
                        <CheckCheck className="w-3.5 h-3.5 text-[var(--shush-accent)]" />
                      ) : lastMsg.status === 'delivered' ? (
                        <CheckCheck className="w-3.5 h-3.5 text-[var(--shush-muted)]" />
                      ) : (
                        <Check className="w-3.5 h-3.5 text-[var(--shush-muted)]" />
                      )}
                    </span>
                  )}
                  {lastMsg.type === 'voice' && (
                    <ShushVoiceIcon className="w-3.5 h-3.5 text-[var(--shush-accent)] shrink-0" />
                  )}
                  {lastMsg.type === 'image' && (
                    <ImageIcon className="w-3.5 h-3.5 text-[var(--shush-accent)] shrink-0" />
                  )}
                  {lastMsg.type === 'file' && (
                    <Paperclip className="w-3.5 h-3.5 text-[var(--shush-accent)] shrink-0" />
                  )}
                  <span
                    className={`truncate ${
                      contact.unreadCount > 0 ? 'text-[var(--shush-fg)] font-medium' : ''
                    }`}
                  >
                    {lastMsg.type === 'voice'
                      ? `Voice note (${lastMsg.voiceNote?.durationSec || 0}s)`
                      : lastMsg.type === 'image'
                        ? lastMsg.viewOnce
                          ? 'View-once photo'
                          : lastMsg.text || 'Photo'
                        : lastMsg.type === 'file'
                          ? lastMsg.attachment?.fileName || 'File'
                          : lastMsg.type === 'gif'
                            ? 'GIF'
                            : lastMsg.type === 'sticker'
                              ? 'Sticker'
                              : lastMsg.type === 'poll'
                                ? `Poll: ${lastMsg.poll?.question || lastMsg.text}`
                                : lastMsg.type === 'location'
                                  ? `Location: ${lastMsg.location?.label || 'Pinned spot'}`
                                  : lastMsg.type === 'video-note'
                                    ? 'Video note'
                                    : lastMsg.text}
                  </span>
                </>
              ) : (
                <span className="truncate opacity-80">
                  {contact.isSelfNotes ? 'Private notes, links & files to yourself' : contact.bio || contact.handle}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {contact.unreadCount > 0 && (
                <span
                  className={`min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold flex items-center justify-center tabular-nums ${
                    isMuted
                      ? 'bg-[var(--shush-elevated)] text-[var(--shush-muted)]'
                      : 'shush-brand-gradient text-[var(--shush-accent-fg)]'
                  }`}
                >
                  {contact.unreadCount > 99 ? '99+' : contact.unreadCount}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export const ChatListTab: React.FC<ChatListTabProps> = ({
  identity,
  contacts,
  messages,
  moments,
  folders,
  contactRequests,
  appLockEnabled,
  showActiveNowRail,
  connectionState,
  savedMessagesContactId,
  scrollSignal,
  onOpenChat,
  onOpenAddContact,
  onOpenStarredHub,
  onOpenContactsDirectory,
  onLockVault,
  onPromptSetupLock,
  onRefreshConnection,
  onVerifyLockedChatsAccess,
  onTogglePinContact,
  onToggleArchiveContact,
  onToggleLockContact,
  onMuteContact,
  onSetContactUnread,
  onMarkAllRead,
  onDeleteContactChat,
  onCreateFolder,
  onDeleteFolder,
  onAssignContactFolders,
  onAcceptContactRequest,
  onDeleteContactRequest,
  onBlockContactRequest,
  onPinHomeScreenShortcut,
}) => {
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [searchCategory, setSearchCategory] = useState<SearchCategory>('all');
  const [filter, setFilter] = useState<ChatFilter>('all');
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null);
  const [showArchivedView, setShowArchivedView] = useState(false);
  const [showLockedView, setShowLockedView] = useState(false);
  const [showRequestsDrawer, setShowRequestsDrawer] = useState(false);
  const [overflowOpen, setOverflowOpen] = useState(false);

  // Live clock so relative timestamps, mute expiry, and moment badges update in real time
  const [liveNow, setLiveNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setLiveNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // Selection mode & modals
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectionMoreOpen, setSelectionMoreOpen] = useState(false);
  const [peekContactId, setPeekContactId] = useState<string | null>(null);
  const [muteSheetContactIds, setMuteSheetContactIds] = useState<string[] | null>(null);
  const [folderManagerOpen, setFolderManagerOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [assignFolderContactIds, setAssignFolderContactIds] = useState<string[] | null>(null);

  // Pull-to-refresh state
  const listRef = useRef<HTMLDivElement>(null);
  const pullStartYRef = useRef<number | null>(null);
  const [pullDist, setPullDist] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const selectionMode = selectedIds.length > 0;
  useEffect(() => {
    if (!selectionMode) setSelectionMoreOpen(false);
  }, [selectionMode]);

  // Back handlers for Android navigation
  useBackHandler(selectionMoreOpen, 72, () => setSelectionMoreOpen(false));
  useBackHandler(overflowOpen, 70, () => setOverflowOpen(false));
  useBackHandler(Boolean(peekContactId), 80, () => setPeekContactId(null));
  useBackHandler(Boolean(muteSheetContactIds), 80, () => setMuteSheetContactIds(null));
  useBackHandler(folderManagerOpen, 80, () => setFolderManagerOpen(false));
  useBackHandler(Boolean(assignFolderContactIds), 80, () => setAssignFolderContactIds(null));
  useBackHandler(showRequestsDrawer, 65, () => setShowRequestsDrawer(false));
  useBackHandler(selectionMode, 60, () => setSelectedIds([]));
  useBackHandler(showArchivedView, 55, () => setShowArchivedView(false));
  useBackHandler(showLockedView, 55, () => setShowLockedView(false));
  useBackHandler(searchOpen, 50, () => {
    setSearchOpen(false);
    setQuery('');
    setSearchCategory('all');
  });

  // Tap active Chats tab -> scroll to top or jump to next unread
  useEffect(() => {
    if (!scrollSignal) return;
    if (listRef.current && listRef.current.scrollTop > 40) {
      listRef.current.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const nextUnread = contacts.find((c) => !c.archived && !c.locked && c.unreadCount > 0);
    if (nextUnread) {
      hapticTick(8);
      onOpenChat(nextUnread.id);
    }
  }, [scrollSignal]); // eslint-disable-line react-hooks/exhaustive-deps

  const unseenMomentOwnerIds = useMemo(() => {
    const set = new Set<string>();
    for (const m of moments) {
      if (m.ownerId !== 'me' && !m.seenByMe && m.expiresAt > liveNow) {
        set.add(m.ownerId);
      }
    }
    return set;
  }, [moments, liveNow]);

  const savedNotesContact = useMemo(
    () => contacts.find((c) => c.id === savedMessagesContactId || c.isSelfNotes) || null,
    [contacts, savedMessagesContactId]
  );

  const archivedCount = useMemo(
    () => contacts.filter((c) => c.archived && !c.locked && !c.isSelfNotes).length,
    [contacts]
  );

  const lockedCount = useMemo(
    () => contacts.filter((c) => c.locked && !c.isSelfNotes).length,
    [contacts]
  );

  const totalUnreadCount = useMemo(
    () => contacts.reduce((sum, c) => sum + (!c.archived && !c.locked ? c.unreadCount : 0), 0),
    [contacts]
  );

  const activeNowContacts = useMemo(
    () =>
      contacts
        .filter((c) => !c.isSelfNotes && !c.locked && !c.archived && (c.isOnline || unseenMomentOwnerIds.has(c.id)))
        .slice(0, 12),
    [contacts, unseenMomentOwnerIds]
  );

  const sortedContacts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...contacts]
      .filter((c) => {
        if (showLockedView) return Boolean(c.locked);
        if (showArchivedView) return Boolean(c.archived) && !c.locked;
        if (c.locked || c.archived) return false;
        if (activeFolderId) {
          if (!c.folderIds?.includes(activeFolderId)) return false;
        } else {
          if (filter === 'unread' && c.unreadCount === 0) return false;
          if (filter === 'favorites' && !c.favorite) return false;
          if (filter === 'online' && !c.isOnline) return false;
        }
        if (!q) return true;
        return (
          getContactDisplayName(c).toLowerCase().includes(q) ||
          c.handle.toLowerCase().includes(q) ||
          (c.bio || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        // Pinned chats first (up to 5)
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
        if (a.pinned && b.pinned) {
          return (b.pinnedAt || 0) - (a.pinnedAt || 0);
        }
        const aList = messages[a.id] || [];
        const bList = messages[b.id] || [];
        const aTime = aList[aList.length - 1]?.timestamp || 0;
        const bTime = bList[bList.length - 1]?.timestamp || 0;
        if (bTime !== aTime) return bTime - aTime;
        if (a.isSelfNotes !== b.isSelfNotes) return a.isSelfNotes ? 1 : -1;
        return getContactDisplayName(a).localeCompare(getContactDisplayName(b));
      });
  }, [contacts, messages, query, filter, activeFolderId, showArchivedView, showLockedView]);

  // Global Categorized Message Search Results
  const globalSearchMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    const shouldShowCategory = searchOpen && (q.length > 0 || searchCategory !== 'all');
    if (!shouldShowCategory) return [];

    const contactMap = new Map(contacts.map((c) => [c.id, c]));
    const results: { contactId: string; contact: Contact; message: ChatMessage }[] = [];

    for (const [contactId, list] of Object.entries(messages)) {
      const contact = contactMap.get(contactId);
      if (!contact || contact.locked) continue;
      for (const m of list || []) {
        if (searchCategory === 'photos' && m.type !== 'image' && m.type !== 'video-note') continue;
        if (searchCategory === 'files' && m.type !== 'file') continue;
        if (searchCategory === 'voice' && m.type !== 'voice') continue;
        if (searchCategory === 'polls' && m.type !== 'poll') continue;
        if (searchCategory === 'starred' && !m.starred) continue;
        if (searchCategory === 'links' && !/https?:\/\/\S+/i.test(m.text || '')) continue;
        if (searchCategory === 'messages' && m.type !== 'text') continue;

        if (q) {
          const haystack = [
            m.text,
            m.attachment?.fileName || '',
            m.poll?.question || '',
            m.voiceNote?.transcript || '',
            m.location?.label || '',
            getContactDisplayName(contact),
          ]
            .join(' ')
            .toLowerCase();
          if (!haystack.includes(q)) continue;
        }
        results.push({ contactId, contact, message: m });
      }
    }

    results.sort((a, b) => b.message.timestamp - a.message.timestamp);
    return results.slice(0, 40);
  }, [contacts, messages, query, searchCategory, searchOpen]);

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }, []);

  const handleOpenLockedFolder = async () => {
    hapticTick(10);
    const ok = await onVerifyLockedChatsAccess();
    if (ok) {
      setShowArchivedView(false);
      setShowLockedView(true);
    }
  };

  // Pull-to-refresh handlers
  const handleListTouchStart = (e: React.TouchEvent) => {
    if (listRef.current && listRef.current.scrollTop <= 0) {
      pullStartYRef.current = e.touches[0].clientY;
    } else {
      pullStartYRef.current = null;
    }
  };

  const handleListTouchMove = (e: React.TouchEvent) => {
    if (pullStartYRef.current === null || refreshing) return;
    const dy = e.touches[0].clientY - pullStartYRef.current;
    if (dy > 8 && listRef.current && listRef.current.scrollTop <= 0) {
      setPullDist(Math.min(72, Math.round(dy * 0.48)));
    } else {
      setPullDist(0);
    }
  };

  const handleListTouchEnd = () => {
    if (pullDist >= 48 && !refreshing) {
      hapticTick(14);
      setRefreshing(true);
      onRefreshConnection();
      setTimeout(() => {
        setRefreshing(false);
        setPullDist(0);
      }, 850);
    } else {
      setPullDist(0);
    }
    pullStartYRef.current = null;
  };

  const peekContact = peekContactId ? contacts.find((c) => c.id === peekContactId) || null : null;
  const peekMessages = peekContactId ? (messages[peekContactId] || []).slice(-5) : [];

  return (
    <div className="flex flex-col h-full bg-[var(--shush-bg)] text-[var(--shush-fg)] relative">
      {/* Contextual Multi-Select Action Bar OR Standard Header */}
      {selectionMode ? (
        <header className="px-3 pt-[calc(0.65rem+env(safe-area-inset-top))] pb-2.5 bg-[var(--shush-surface)] border-b border-[var(--shush-border)] flex items-center justify-between gap-2 shrink-0 z-20">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              aria-label="Cancel selection"
              className="w-11 h-11 rounded-full flex items-center justify-center active:scale-95"
            >
              <X className="w-5 h-5" />
            </button>
            <span className="font-display font-bold text-base tabular-nums">
              {selectedIds.length}
            </span>
          </div>
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => {
                hapticTick(10);
                selectedIds.forEach((id) => onTogglePinContact(id));
                setSelectedIds([]);
              }}
              aria-label="Pin or unpin"
              title="Pin / Unpin"
              className="w-11 h-11 rounded-full flex items-center justify-center text-[var(--shush-fg)] active:scale-90"
            >
              <Pin className="w-[19px] h-[19px]" />
            </button>
            <button
              type="button"
              onClick={() => {
                hapticTick(10);
                setMuteSheetContactIds([...selectedIds]);
              }}
              aria-label="Mute or unmute"
              title="Mute / Unmute"
              className="w-11 h-11 rounded-full flex items-center justify-center text-[var(--shush-fg)] active:scale-90"
            >
              <BellOff className="w-[19px] h-[19px]" />
            </button>
            <button
              type="button"
              onClick={() => {
                hapticTick(14);
                selectedIds.forEach((id) => onDeleteContactChat(id));
                setSelectedIds([]);
              }}
              aria-label="Clear selected chats"
              title="Clear Chat"
              className="w-11 h-11 rounded-full flex items-center justify-center text-red-400 active:scale-90"
            >
              <Trash2 className="w-[19px] h-[19px]" />
            </button>
            <button
              type="button"
              onClick={() => setSelectionMoreOpen((v) => !v)}
              aria-label="More selection actions"
              className="w-11 h-11 rounded-full flex items-center justify-center text-[var(--shush-fg)] active:scale-90"
            >
              <MoreVertical className="w-[19px] h-[19px]" />
            </button>
          </div>
        </header>
      ) : (
        <header className="px-4 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-2 flex items-center justify-between gap-2 shrink-0">
          {showArchivedView || showLockedView ? (
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => {
                  setShowArchivedView(false);
                  setShowLockedView(false);
                }}
                className="w-11 h-11 -ml-2 rounded-full flex items-center justify-center active:scale-95"
                aria-label="Back to Chats"
              >
                <X className="w-5 h-5" />
              </button>
              <div>
                <h1 className="text-lg font-display font-bold tracking-tight flex items-center gap-1.5">
                  {showLockedView ? (
                    <>
                      <Lock className="w-4 h-4 text-[var(--shush-accent)]" />
                      Locked Chats
                    </>
                  ) : (
                    <>
                      <Archive className="w-4 h-4 text-[var(--shush-accent)]" />
                      Archived
                    </>
                  )}
                </h1>
                <p className="text-[11px] text-[var(--shush-muted)]">
                  {showLockedView
                    ? 'Hidden from main inbox and notifications'
                    : 'Swipe left on any chat to unarchive'}
                </p>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2.5 min-w-0">
              <ShushMark className="w-8 h-8 shrink-0" />
              <div className="min-w-0">
                <h1 className="text-xl font-display font-bold tracking-tight leading-none">Shush</h1>
                {connectionState !== 'connected' ? (
                  <p className="text-[11px] font-medium text-amber-400 mt-0.5">
                    {connectionState === 'connecting' ? 'Connecting…' : 'Offline · queued'}
                  </p>
                ) : identity.statusEmoji || identity.bio ? (
                  <p className="text-[11px] text-[var(--shush-muted)] truncate max-w-[180px] mt-0.5">
                    {identity.statusEmoji ? `${identity.statusEmoji} ` : ''}
                    {identity.bio || ''}
                  </p>
                ) : null}
              </div>
            </div>
          )}

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setSearchOpen((v) => !v);
                if (searchOpen) {
                  setQuery('');
                  setSearchCategory('all');
                }
              }}
              aria-label="Search chats and messages"
              className={`w-11 h-11 rounded-full flex items-center justify-center transition-colors ${
                searchOpen
                  ? 'bg-[var(--shush-accent-soft)] text-[var(--shush-accent)]'
                  : 'text-[var(--shush-muted)] hover:text-[var(--shush-fg)]'
              }`}
            >
              <Search className="w-5 h-5" />
            </button>

            {appLockEnabled && (
              <button
                type="button"
                onClick={onLockVault}
                aria-label="Lock Shush"
                className="w-11 h-11 rounded-full flex items-center justify-center text-[var(--shush-muted)] hover:text-[var(--shush-fg)] transition-colors"
              >
                <ShushLockIcon className="w-[19px] h-[19px]" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setOverflowOpen((v) => !v)}
              aria-label="More options"
              className="w-11 h-11 rounded-full flex items-center justify-center text-[var(--shush-muted)] hover:text-[var(--shush-fg)] transition-colors"
            >
              <MoreVertical className="w-5 h-5" />
            </button>
          </div>
        </header>
      )}

      {/* Multi-Select Overflow Menu */}
      <AnimatePresence>
        {selectionMode && selectionMoreOpen && (
          <>
            <div className="fixed inset-0 z-30" onClick={() => setSelectionMoreOpen(false)} />
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: -6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: -6 }}
              transition={{ duration: 0.14 }}
              className="absolute right-3 top-[calc(3.8rem+env(safe-area-inset-top))] z-40 w-56 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] shadow-2xl overflow-hidden py-1"
            >
              <button
                type="button"
                onClick={() => {
                  hapticTick(10);
                  selectedIds.forEach((id) => onToggleArchiveContact(id));
                  setSelectionMoreOpen(false);
                  setSelectedIds([]);
                }}
                className="w-full px-4 py-3 text-left text-sm flex items-center gap-3 hover:bg-[var(--shush-elevated)]"
              >
                <Archive className="w-4 h-4 text-[var(--shush-accent)]" />
                <span>{showArchivedView ? 'Unarchive' : 'Archive'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  hapticTick(10);
                  selectedIds.forEach((id) => onToggleLockContact(id));
                  setSelectionMoreOpen(false);
                  setSelectedIds([]);
                }}
                className="w-full px-4 py-3 text-left text-sm flex items-center gap-3 hover:bg-[var(--shush-elevated)]"
              >
                <Lock className="w-4 h-4 text-[var(--shush-accent)]" />
                <span>{showLockedView ? 'Unlock Chat' : 'Lock Chat'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  hapticTick(10);
                  setSelectionMoreOpen(false);
                  setAssignFolderContactIds([...selectedIds]);
                }}
                className="w-full px-4 py-3 text-left text-sm flex items-center gap-3 hover:bg-[var(--shush-elevated)]"
              >
                <FolderPlus className="w-4 h-4 text-[var(--shush-accent)]" />
                <span>Add to Folder</span>
              </button>
              {selectedIds.length === 1 && (
                <button
                  type="button"
                  onClick={() => {
                    hapticTick(10);
                    setPeekContactId(selectedIds[0]);
                    setSelectionMoreOpen(false);
                    setSelectedIds([]);
                  }}
                  className="w-full px-4 py-3 text-left text-sm flex items-center gap-3 hover:bg-[var(--shush-elevated)]"
                >
                  <Eye className="w-4 h-4 text-[var(--shush-accent)]" />
                  <span>Peek Privately</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  hapticTick(10);
                  selectedIds.forEach((id) => {
                    const c = contacts.find((x) => x.id === id);
                    if (c) onSetContactUnread(id, c.unreadCount === 0);
                  });
                  setSelectionMoreOpen(false);
                  setSelectedIds([]);
                }}
                className="w-full px-4 py-3 text-left text-sm flex items-center gap-3 hover:bg-[var(--shush-elevated)]"
              >
                <Mail className="w-4 h-4 text-[var(--shush-accent)]" />
                <span>Mark Read / Unread</span>
              </button>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Overflow Menu */}
      <AnimatePresence>
        {overflowOpen && (
          <>
            <div className="fixed inset-0 z-30" onClick={() => setOverflowOpen(false)} />
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: -6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: -6 }}
              transition={{ duration: 0.14 }}
              className="absolute right-3 top-[calc(3.8rem+env(safe-area-inset-top))] z-40 w-56 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] shadow-2xl overflow-hidden py-1"
            >
              <button
                type="button"
                onClick={() => {
                  setOverflowOpen(false);
                  onOpenAddContact();
                }}
                className="w-full px-4 py-3 text-left text-sm flex items-center gap-3 hover:bg-[var(--shush-elevated)]"
              >
                <UserPlus className="w-4 h-4 text-[var(--shush-accent)]" />
                <span>Add Contact / My QR</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOverflowOpen(false);
                  onOpenContactsDirectory();
                }}
                className="w-full px-4 py-3 text-left text-sm flex items-center gap-3 hover:bg-[var(--shush-elevated)]"
              >
                <BookUser className="w-4 h-4 text-[var(--shush-accent)]" />
                <span>Contacts Directory</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOverflowOpen(false);
                  onOpenStarredHub();
                }}
                className="w-full px-4 py-3 text-left text-sm flex items-center gap-3 hover:bg-[var(--shush-elevated)]"
              >
                <Star className="w-4 h-4 text-amber-400" />
                <span>Starred Messages</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOverflowOpen(false);
                  setFolderManagerOpen(true);
                }}
                className="w-full px-4 py-3 text-left text-sm flex items-center gap-3 hover:bg-[var(--shush-elevated)]"
              >
                <FolderPlus className="w-4 h-4 text-[var(--shush-accent)]" />
                <span>Chat Folders</span>
              </button>
              {totalUnreadCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setOverflowOpen(false);
                    hapticTick(10);
                    onMarkAllRead();
                  }}
                  className="w-full px-4 py-3 text-left text-sm flex items-center gap-3 hover:bg-[var(--shush-elevated)]"
                >
                  <MailOpen className="w-4 h-4 text-emerald-400" />
                  <span>Mark All as Read</span>
                </button>
              )}
              {savedNotesContact && (
                <button
                  type="button"
                  onClick={() => {
                    setOverflowOpen(false);
                    onOpenChat(savedNotesContact.id);
                  }}
                  className="w-full px-4 py-3 text-left text-sm flex items-center gap-3 hover:bg-[var(--shush-elevated)]"
                >
                  <Bookmark className="w-4 h-4 text-[var(--shush-accent)]" />
                  <span>Saved Messages</span>
                </button>
              )}
              {!appLockEnabled && (
                <button
                  type="button"
                  onClick={() => {
                    setOverflowOpen(false);
                    onPromptSetupLock();
                  }}
                  className="w-full px-4 py-3 text-left text-sm flex items-center gap-3 hover:bg-[var(--shush-elevated)] border-t border-[var(--shush-border)]"
                >
                  <ShieldCheck className="w-4 h-4 text-[var(--shush-accent)]" />
                  <span>Set Up App Lock</span>
                </button>
              )}
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Categorized Global Search Bar */}
      <AnimatePresence>
        {searchOpen && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="overflow-hidden px-4 shrink-0"
          >
            <div className="relative mb-2">
              <Search className="w-4 h-4 text-[var(--shush-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                autoFocus
                placeholder="Search people, messages, files, links…"
                className="w-full h-11 pl-10 pr-10 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] text-sm focus:outline-none focus:border-[var(--shush-accent)]"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear search"
                  className="absolute right-1 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center text-[var(--shush-muted)]"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Category Tabs */}
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-2">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'messages', label: 'Messages' },
                  { id: 'photos', label: 'Photos' },
                  { id: 'files', label: 'Files' },
                  { id: 'voice', label: 'Voice' },
                  { id: 'links', label: 'Links' },
                  { id: 'polls', label: 'Polls' },
                  { id: 'starred', label: 'Starred' },
                ] as const
              ).map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSearchCategory(cat.id)}
                  className={`h-8 px-3 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors ${
                    searchCategory === cat.id
                      ? 'bg-[var(--shush-accent)] text-[var(--shush-accent-fg)]'
                      : 'bg-[var(--shush-surface)] border border-[var(--shush-border)] text-[var(--shush-muted)]'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Folder & Filter Bar (Main Inbox View Only) */}
      {!showArchivedView && !showLockedView && !searchOpen && (
        <div className="px-4 py-1.5 flex items-center gap-2 overflow-x-auto no-scrollbar shrink-0">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'unread', label: totalUnreadCount > 0 ? `Unread (${totalUnreadCount})` : 'Unread' },
              { id: 'favorites', label: 'Favorites' },
              { id: 'online', label: 'Active' },
            ] as const
          ).map((item) => {
            const active = !activeFolderId && filter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveFolderId(null);
                  setFilter(item.id);
                }}
                className={`h-9 px-3.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all ${
                  active
                    ? 'bg-[var(--shush-accent)] text-[var(--shush-accent-fg)]'
                    : 'bg-[var(--shush-surface)] text-[var(--shush-muted)] border border-[var(--shush-border)]'
                }`}
              >
                {item.label}
              </button>
            );
          })}

          {folders.map((folder) => {
            const active = activeFolderId === folder.id;
            return (
              <button
                key={folder.id}
                type="button"
                onClick={() => setActiveFolderId(active ? null : folder.id)}
                className={`h-9 px-3.5 rounded-xl text-xs font-semibold whitespace-nowrap flex items-center gap-1.5 transition-all ${
                  active
                    ? 'bg-[var(--shush-accent)] text-[var(--shush-accent-fg)]'
                    : 'bg-[var(--shush-surface)] text-[var(--shush-muted)] border border-[var(--shush-border)]'
                }`}
              >
                <Folder className="w-3.5 h-3.5" />
                <span>{folder.name}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setFolderManagerOpen(true)}
            aria-label="Manage chat folders"
            className="h-9 px-3 rounded-xl bg-[var(--shush-surface)] border border-dashed border-[var(--shush-border)] text-[var(--shush-muted)] hover:text-[var(--shush-accent)] flex items-center gap-1 text-xs font-medium shrink-0"
          >
            <FolderPlus className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Pull-to-Refresh Indicator */}
      {(pullDist > 0 || refreshing) && (
        <div
          style={{ height: refreshing ? 40 : pullDist }}
          className="flex items-center justify-center text-xs text-[var(--shush-accent)] gap-2 overflow-hidden shrink-0 transition-all"
        >
          <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          <span>{refreshing ? 'Refreshing connection…' : pullDist >= 48 ? 'Release to sync' : 'Pull to sync'}</span>
        </div>
      )}

      {/* Main Scrollable Inbox Body */}
      <div
        ref={listRef}
        onTouchStart={handleListTouchStart}
        onTouchMove={handleListTouchMove}
        onTouchEnd={handleListTouchEnd}
        className="flex-1 overflow-y-auto no-scrollbar px-2.5 pb-[calc(5.2rem+env(safe-area-inset-bottom))]"
      >
        {/* Active Now Horizontal Avatar Rail */}
        {!searchOpen && !showArchivedView && !showLockedView && showActiveNowRail && activeNowContacts.length > 0 && (
          <div className="px-1.5 pt-1 pb-2.5 flex items-center gap-3 overflow-x-auto no-scrollbar">
            {activeNowContacts.map((c) => {
              const name = getContactDisplayName(c);
              const hasMoment = unseenMomentOwnerIds.has(c.id);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onOpenChat(c.id)}
                  className="flex flex-col items-center gap-1 w-14 shrink-0 active:scale-95 transition-transform"
                >
                  <div className="relative">
                    <div
                      className={`w-12 h-12 rounded-full overflow-hidden flex items-center justify-center text-xs font-bold ${
                        c.accentTone
                      } ${
                        hasMoment
                          ? 'ring-2 ring-[var(--shush-accent)] ring-offset-2 ring-offset-[var(--shush-bg)]'
                          : ''
                      }`}
                    >
                      {c.avatarUrl ? (
                        <img src={c.avatarUrl} alt={name} className="w-full h-full object-cover" />
                      ) : (
                        c.initials
                      )}
                    </div>
                    {c.isOnline && (
                      <span className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-400 border-2 border-[var(--shush-bg)]" />
                    )}
                  </div>
                  <span className="text-[11px] text-[var(--shush-muted)] truncate w-full text-center">
                    {name.split(' ')[0]}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Incoming Contact Requests Banner */}
        {!searchOpen && !showArchivedView && !showLockedView && contactRequests.length > 0 && (
          <div className="px-1.5 mb-2">
            <button
              type="button"
              onClick={() => setShowRequestsDrawer((v) => !v)}
              className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-2xl bg-[var(--shush-accent-soft)] border border-[var(--shush-accent)]/30 text-left active:scale-[0.99] transition-transform"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <UserPlus className="w-4 h-4 text-[var(--shush-accent)] shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[var(--shush-fg)]">
                    {contactRequests.length} Contact Request{contactRequests.length === 1 ? '' : 's'}
                  </div>
                  <div className="text-[11px] text-[var(--shush-muted)] truncate">
                    Review before sharing read receipts or status
                  </div>
                </div>
              </div>
              <span className="text-xs font-semibold text-[var(--shush-accent)] shrink-0">
                {showRequestsDrawer ? 'Hide' : 'Review'}
              </span>
            </button>

            <AnimatePresence>
              {showRequestsDrawer && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  className="overflow-hidden mt-2 space-y-2"
                >
                  {contactRequests.map((req) => (
                    <div
                      key={req.id}
                      className="p-3 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] space-y-2.5"
                    >
                      <div className="flex items-center gap-3">
                        <div
                          className={`w-10 h-10 rounded-full overflow-hidden flex items-center justify-center text-xs font-bold shrink-0 ${req.accentTone}`}
                        >
                          {req.avatarUrl ? (
                            <img src={req.avatarUrl} alt={req.displayName} className="w-full h-full object-cover" />
                          ) : (
                            req.initials
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-semibold truncate">{req.displayName}</div>
                          <div className="text-xs text-[var(--shush-muted)] truncate">{req.handle}</div>
                        </div>
                      </div>
                      {req.previewText && (
                        <p className="text-xs text-[var(--shush-muted)] bg-[var(--shush-bg)] rounded-xl px-3 py-2 line-clamp-2">
                          “{req.previewText}”
                        </p>
                      )}
                      <div className="grid grid-cols-3 gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            hapticTick(10);
                            onAcceptContactRequest(req.id);
                          }}
                          className="h-9 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] text-xs font-semibold flex items-center justify-center gap-1"
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                          Accept
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            hapticTick(8);
                            onDeleteContactRequest(req.id);
                          }}
                          className="h-9 rounded-xl bg-[var(--shush-elevated)] text-xs font-semibold flex items-center justify-center gap-1"
                        >
                          <UserX className="w-3.5 h-3.5" />
                          Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            hapticTick(12);
                            onBlockContactRequest(req.id);
                          }}
                          className="h-9 rounded-xl bg-red-500/15 text-red-400 text-xs font-semibold flex items-center justify-center gap-1"
                        >
                          <Ban className="w-3.5 h-3.5" />
                          Block
                        </button>
                      </div>
                    </div>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}

        {/* Special Rows: Locked Chats + Archived Chats */}
        {!searchOpen && !showArchivedView && !showLockedView && !activeFolderId && filter === 'all' && (
          <div className="space-y-0.5 mb-1">
            {lockedCount > 0 && (
              <button
                type="button"
                onClick={() => void handleOpenLockedFolder()}
                className="w-full flex items-center justify-between px-3 py-2.5 rounded-2xl hover:bg-[var(--shush-surface)]/80 active:bg-[var(--shush-surface)] transition-colors"
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] flex items-center justify-center">
                    <Lock className="w-4 h-4" />
                  </div>
                  <span className="text-sm font-semibold">Locked Chats</span>
                </div>
                <span className="text-xs font-semibold text-[var(--shush-muted)] tabular-nums pr-1">
                  {lockedCount}
                </span>
              </button>
            )}

            {archivedCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  hapticTick(8);
                  setShowArchivedView(true);
                }}
                className="w-full flex items-center justify-between px-3 py-2.5 rounded-2xl hover:bg-[var(--shush-surface)]/80 active:bg-[var(--shush-surface)] transition-colors"
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-[var(--shush-surface)] border border-[var(--shush-border)] text-[var(--shush-muted)] flex items-center justify-center">
                    <Archive className="w-4 h-4" />
                  </div>
                  <span className="text-sm font-semibold">Archived</span>
                </div>
                <span className="text-xs font-semibold text-[var(--shush-muted)] tabular-nums pr-1">
                  {archivedCount}
                </span>
              </button>
            )}
          </div>
        )}

        {/* Categorized Global Message Search Results */}
        {searchOpen && (query.trim().length > 0 || searchCategory !== 'all') && (
          <div className="mb-3 px-1">
            <div className="px-2 py-1 text-[11px] font-bold uppercase tracking-wider text-[var(--shush-muted)]">
              {searchCategory === 'all' ? 'Matching Messages' : `${searchCategory} Results`} ({globalSearchMatches.length})
            </div>
            {globalSearchMatches.length === 0 ? (
              <p className="px-2 py-3 text-xs text-[var(--shush-muted)]">
                No matching messages in this category.
              </p>
            ) : (
              <div className="space-y-1.5 mt-1">
                {globalSearchMatches.map(({ contactId, contact, message }) => {
                  const name = contact.isSelfNotes ? 'Saved Messages' : getContactDisplayName(contact);
                  return (
                    <button
                      key={`search-${contactId}-${message.id}`}
                      type="button"
                      onClick={() => {
                        hapticTick(8);
                        onOpenChat(contactId, message.id);
                      }}
                      className="w-full text-left p-3 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] active:scale-[0.99] transition-transform"
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="text-xs font-bold truncate">{name}</span>
                        <span className="text-[11px] text-[var(--shush-muted)] tabular-nums shrink-0">
                          {formatRowTime(message.timestamp)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 text-xs text-[var(--shush-muted)]">
                        {message.type === 'voice' && <Mic className="w-3.5 h-3.5 text-[var(--shush-accent)] shrink-0" />}
                        {message.type === 'image' && <ImageIcon className="w-3.5 h-3.5 text-[var(--shush-accent)] shrink-0" />}
                        {message.type === 'file' && <Paperclip className="w-3.5 h-3.5 text-[var(--shush-accent)] shrink-0" />}
                        {message.type === 'poll' && <BarChart2 className="w-3.5 h-3.5 text-[var(--shush-accent)] shrink-0" />}
                        {searchCategory === 'links' && <Link2 className="w-3.5 h-3.5 text-[var(--shush-accent)] shrink-0" />}
                        <span className="truncate">
                          {highlightMatch(
                            message.type === 'file'
                              ? message.attachment?.fileName || message.text
                              : message.type === 'poll'
                                ? message.poll?.question || message.text
                                : message.text || message.type,
                            query
                          )}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Chat Rows */}
        {sortedContacts.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 px-6 text-center">
            <div className="w-14 h-14 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] flex items-center justify-center text-[var(--shush-muted)] mb-3">
              {showLockedView ? (
                <LockOpen className="w-6 h-6" />
              ) : showArchivedView ? (
                <Archive className="w-6 h-6" />
              ) : (
                <UserPlus className="w-6 h-6" />
              )}
            </div>
            <p className="text-sm font-display font-semibold">
              {showLockedView
                ? 'No locked chats'
                : showArchivedView
                  ? 'No archived chats'
                  : activeFolderId
                    ? 'This folder is empty'
                    : query
                      ? 'No matching chats'
                      : 'Your circle is quiet'}
            </p>
            <p className="text-xs text-[var(--shush-muted)] mt-1 max-w-[230px] leading-relaxed">
              {activeFolderId
                ? 'Long-press any chat to add it to this folder.'
                : 'Add someone with their private Shush handle or QR code.'}
            </p>
            {!showArchivedView && !showLockedView && !activeFolderId && !query && (
              <button
                type="button"
                onClick={onOpenAddContact}
                className="mt-4 h-11 px-5 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] text-xs font-display font-semibold active:scale-95 transition-transform"
              >
                Add Contact
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-0.5">
            {sortedContacts.map((contact) => {
              const list = messages[contact.id] || [];
              const lastMsg = list[list.length - 1];
              const isSelected = selectedIds.includes(contact.id);
              const muted = isContactMuted(contact, liveNow);
              return (
                <SwipeChatRow
                  key={contact.id}
                  contact={contact}
                  lastMsg={lastMsg}
                  nowMs={liveNow}
                  selected={isSelected}
                  selectionMode={selectionMode}
                  hasUnseenMoment={unseenMomentOwnerIds.has(contact.id)}
                  isMuted={muted}
                  onTap={() => {
                    if (selectionMode) {
                      hapticTick(6);
                      toggleSelect(contact.id);
                    } else {
                      onOpenChat(contact.id);
                    }
                  }}
                  onLongPress={() => toggleSelect(contact.id)}
                  onSwipeRightAction={() => onTogglePinContact(contact.id)}
                  onSwipeLeftArchive={() => onToggleArchiveContact(contact.id)}
                  onSwipeLeftMute={() => {
                    if (muted) onMuteContact(contact.id, null);
                    else setMuteSheetContactIds([contact.id]);
                  }}
                />
              );
            })}
          </div>
        )}
      </div>

      {/* Thumb-Zone Primary New Chat / Contacts FAB */}
      {!selectionMode && !searchOpen && !showArchivedView && !showLockedView && (
        <button
          type="button"
          onClick={() => {
            hapticTick(10);
            const hasPeers = contacts.some((c) => !c.isSelfNotes);
            if (hasPeers) onOpenContactsDirectory();
            else onOpenAddContact();
          }}
          aria-label="Start new chat"
          className="absolute right-4 bottom-4 z-20 w-14 h-14 rounded-2xl shush-brand-gradient text-[var(--shush-accent-fg)] shush-brand-shadow flex items-center justify-center active:scale-95 transition-transform"
        >
          <MessageSquarePlus className="w-6 h-6" />
        </button>
      )}

      {/* Peek Preview Modal (Read recent messages WITHOUT sending read receipt) */}
      <AnimatePresence>
        {peekContact && (
          <div
            className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-5"
            onClick={() => setPeekContactId(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.94 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-3xl bg-[var(--shush-surface)] border border-[var(--shush-border)] shadow-2xl overflow-hidden"
            >
              <div className="px-4 py-3 border-b border-[var(--shush-border)] flex items-center justify-between">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-9 h-9 rounded-full overflow-hidden flex items-center justify-center text-xs font-bold shrink-0 ${peekContact.accentTone}`}
                  >
                    {peekContact.avatarUrl ? (
                      <img src={peekContact.avatarUrl} alt="" className="w-full h-full object-cover" />
                    ) : (
                      peekContact.initials
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-bold truncate">{getContactDisplayName(peekContact)}</div>
                    <div className="text-[11px] text-[var(--shush-muted)]">
                      Preview · won’t send read receipts
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setPeekContactId(null)}
                  className="w-9 h-9 rounded-full flex items-center justify-center text-[var(--shush-muted)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-3.5 space-y-2 max-h-72 overflow-y-auto no-scrollbar bg-[var(--shush-bg)]/70">
                {peekMessages.length === 0 ? (
                  <p className="text-xs text-[var(--shush-muted)] text-center py-6">No messages yet.</p>
                ) : (
                  peekMessages.map((m) => (
                    <div
                      key={m.id}
                      className={`flex ${m.sender === 'me' ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`max-w-[82%] px-3 py-2 rounded-2xl text-xs leading-relaxed ${
                          m.sender === 'me'
                            ? 'bg-[var(--shush-accent)] text-[var(--shush-accent-fg)]'
                            : 'bg-[var(--shush-surface)] border border-[var(--shush-border)]'
                        }`}
                      >
                        <div className="break-words">{m.text || `[${m.type}]`}</div>
                        <div className="text-[10px] opacity-65 mt-0.5 text-right tabular-nums">
                          {formatRowTime(m.timestamp)}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="p-3 flex items-center gap-2 border-t border-[var(--shush-border)]">
                <button
                  type="button"
                  onClick={() => {
                    const id = peekContact.id;
                    setPeekContactId(null);
                    onOpenChat(id);
                  }}
                  className="flex-1 h-10 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] text-xs font-semibold"
                >
                  Open Chat
                </button>
                {onPinHomeScreenShortcut && !peekContact.isSelfNotes && (
                  <button
                    type="button"
                    onClick={() => {
                      hapticTick(8);
                      onPinHomeScreenShortcut(peekContact);
                      setPeekContactId(null);
                    }}
                    className="h-10 px-3 rounded-xl bg-[var(--shush-elevated)] text-xs font-semibold flex items-center gap-1"
                  >
                    <Pin className="w-3.5 h-3.5" />
                    Shortcut
                  </button>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Mute Duration Bottom Sheet */}
      <AnimatePresence>
        {muteSheetContactIds && (
          <div
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end justify-center"
            onClick={() => setMuteSheetContactIds(null)}
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 28, stiffness: 320 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-t-3xl bg-[var(--shush-surface)] border-t border-[var(--shush-border)] px-5 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))] space-y-2.5"
            >
              <div className="w-10 h-1.5 rounded-full bg-[var(--shush-border)] mx-auto mb-1" />
              <div className="flex items-center justify-between mb-1">
                <h3 className="text-base font-display font-bold">Mute Notifications</h3>
                <button
                  type="button"
                  onClick={() => setMuteSheetContactIds(null)}
                  aria-label="Close"
                  className="w-11 h-11 -mr-2 rounded-full flex items-center justify-center text-[var(--shush-muted)]"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              {(
                [
                  { label: 'For 1 hour', ms: 3600_000 },
                  { label: 'For 8 hours', ms: 8 * 3600_000 },
                  { label: 'For 1 week', ms: 7 * 86400_000 },
                  { label: 'Always (until unmuted)', ms: -1 },
                  { label: 'Unmute notifications', ms: null },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  onClick={() => {
                    hapticTick(8);
                    muteSheetContactIds.forEach((id) => onMuteContact(id, opt.ms));
                    setMuteSheetContactIds(null);
                    setSelectedIds([]);
                  }}
                  className="w-full h-12 px-4 rounded-2xl bg-[var(--shush-bg)] border border-[var(--shush-border)] text-sm font-medium text-left flex items-center justify-between active:scale-[0.99]"
                >
                  <span>{opt.label}</span>
                  {opt.ms === null ? (
                    <Bell className="w-4 h-4 text-[var(--shush-accent)]" />
                  ) : (
                    <BellOff className="w-4 h-4 text-[var(--shush-muted)]" />
                  )}
                </button>
              ))}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Folder Manager Bottom Sheet */}
      <AnimatePresence>
        {folderManagerOpen && (
          <div
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end justify-center"
            onClick={() => setFolderManagerOpen(false)}
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 28, stiffness: 320 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-t-3xl bg-[var(--shush-surface)] border-t border-[var(--shush-border)] px-5 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))] space-y-4"
            >
              <div className="w-10 h-1.5 rounded-full bg-[var(--shush-border)] mx-auto" />
              <div className="flex items-center justify-between">
                <h3 className="text-base font-display font-bold">Chat Folders</h3>
                <button
                  type="button"
                  onClick={() => setFolderManagerOpen(false)}
                  aria-label="Close"
                  className="w-11 h-11 -mr-2 rounded-full flex items-center justify-center text-[var(--shush-muted)]"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const clean = newFolderName.trim();
                  if (!clean) return;
                  hapticTick(8);
                  onCreateFolder(clean);
                  setNewFolderName('');
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  maxLength={24}
                  placeholder="New folder (e.g. Work, Family)"
                  className="flex-1 h-11 px-3.5 rounded-xl bg-[var(--shush-bg)] border border-[var(--shush-border)] text-sm focus:outline-none focus:border-[var(--shush-accent)]"
                />
                <button
                  type="submit"
                  className="h-11 px-4 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] text-xs font-semibold shrink-0"
                >
                  Create
                </button>
              </form>

              {folders.length === 0 ? (
                <p className="text-xs text-[var(--shush-muted)] text-center py-4">
                  Create custom folders, then long-press any chat to organize it.
                </p>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto no-scrollbar">
                  {folders.map((f) => {
                    const count = contacts.filter((c) => c.folderIds?.includes(f.id)).length;
                    return (
                      <div
                        key={f.id}
                        className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-[var(--shush-bg)] border border-[var(--shush-border)]"
                      >
                        <div className="flex items-center gap-2.5">
                          <Folder className="w-4 h-4 text-[var(--shush-accent)]" />
                          <div>
                            <div className="text-sm font-semibold">{f.name}</div>
                            <div className="text-[11px] text-[var(--shush-muted)]">
                              {count} chat{count === 1 ? '' : 's'}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            hapticTick(8);
                            if (activeFolderId === f.id) setActiveFolderId(null);
                            onDeleteFolder(f.id);
                          }}
                          className="w-9 h-9 rounded-full flex items-center justify-center text-red-400"
                          aria-label={`Delete folder ${f.name}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Assign Selected Chats to Folders Sheet */}
      <AnimatePresence>
        {assignFolderContactIds && (
          <div
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end justify-center"
            onClick={() => setAssignFolderContactIds(null)}
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 28, stiffness: 320 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-t-3xl bg-[var(--shush-surface)] border-t border-[var(--shush-border)] px-5 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))] space-y-3"
            >
              <div className="w-10 h-1.5 rounded-full bg-[var(--shush-border)] mx-auto" />
              <div className="flex items-center justify-between">
                <h3 className="text-base font-display font-bold">Add to Folder</h3>
                <button
                  type="button"
                  onClick={() => setAssignFolderContactIds(null)}
                  aria-label="Close"
                  className="w-11 h-11 -mr-2 rounded-full flex items-center justify-center text-[var(--shush-muted)]"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {folders.length === 0 ? (
                <div className="text-center py-4 space-y-3">
                  <p className="text-xs text-[var(--shush-muted)]">No folders yet.</p>
                  <button
                    type="button"
                    onClick={() => {
                      setAssignFolderContactIds(null);
                      setFolderManagerOpen(true);
                    }}
                    className="h-10 px-4 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] text-xs font-semibold"
                  >
                    Create First Folder
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  {folders.map((folder) => {
                    const firstContact = contacts.find((c) => c.id === assignFolderContactIds[0]);
                    const isMember = Boolean(firstContact?.folderIds?.includes(folder.id));
                    return (
                      <button
                        key={folder.id}
                        type="button"
                        onClick={() => {
                          hapticTick(8);
                          assignFolderContactIds.forEach((cid) => {
                            const c = contacts.find((x) => x.id === cid);
                            const current = c?.folderIds || [];
                            const next = isMember
                              ? current.filter((x) => x !== folder.id)
                              : Array.from(new Set([...current, folder.id]));
                            onAssignContactFolders(cid, next);
                          });
                        }}
                        className="w-full h-12 px-4 rounded-2xl bg-[var(--shush-bg)] border border-[var(--shush-border)] flex items-center justify-between text-sm font-medium"
                      >
                        <span className="flex items-center gap-2.5">
                          <Folder className="w-4 h-4 text-[var(--shush-accent)]" />
                          {folder.name}
                        </span>
                        {isMember && <Check className="w-4 h-4 text-[var(--shush-accent)]" />}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => {
                      setAssignFolderContactIds(null);
                      setSelectedIds([]);
                    }}
                    className="w-full h-11 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] text-xs font-semibold mt-2"
                  >
                    Done
                  </button>
                </div>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};
