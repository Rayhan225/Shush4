import React, { useMemo, useState } from 'react';
import {
  X,
  Clock,
  Check,
  CheckCheck,
  Image as ImageIcon,
  FileText,
  Copy,
  Sparkles,
  Film,
  Pencil,
  Camera,
  RefreshCw,
  WifiOff,
} from 'lucide-react';
import type { ChatFilter, ChatMessage, Contact, UserIdentity } from '../types/shush';
import { getContactDisplayName } from '../data/seedData';
import { Avatar } from './Avatar';
import { ShushMark } from './ShushMark';
import { ProfilePreviewModal } from './ProfilePreviewModal';
import { useBackHandler } from '../utils/backNavigation';
import {
  ShushLockIcon,
  ShushMicIcon,
  ShushSearchIcon,
  ShushShareIcon,
  ShushUserAddIcon,
} from './ShushIcons';

interface ChatListTabProps {
  identity: UserIdentity;
  contacts: Contact[];
  messagesByChat: Record<string, ChatMessage[]>;
  unseenMomentOwnerIds: Set<string>;
  showActiveStatus: boolean;
  isOnline: boolean;
  connectionState?: 'connected' | 'connecting' | 'offline';
  onSelectChat: (contactId: string) => void;
  onSaveNickname?: (contactId: string, nickname: string) => void;
  onClearConversation?: (contactId: string, forEveryone: boolean) => void;
  onBlockContact?: (contactId: string) => void;
  onRemoveContact?: (contactId: string) => void;
  onOpenAddContact: () => void;
  onOpenMoments?: () => void;
  onRetryConnect?: () => void;
  onLockNow: () => void;
  onShareInvite: (handle: string, label?: string) => void;
  onSecureCopy: (text: string, label: string) => void;
}

export function formatShortTime(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const sameDay =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();
  if (sameDay) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export const ChatListTab: React.FC<ChatListTabProps> = ({
  identity,
  contacts,
  messagesByChat,
  unseenMomentOwnerIds,
  showActiveStatus,
  isOnline,
  connectionState,
  onSelectChat,
  onSaveNickname,
  onClearConversation,
  onBlockContact,
  onRemoveContact,
  onOpenAddContact,
  onOpenMoments,
  onRetryConnect,
  onLockNow,
  onShareInvite,
  onSecureCopy,
}) => {
  const [filter, setFilter] = useState<ChatFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [previewContact, setPreviewContact] = useState<Contact | null>(null);

  const effectiveConnState: 'connected' | 'connecting' | 'offline' =
    connectionState || (isOnline ? 'connected' : 'offline');

  // Android back arrow/gesture: dismiss avatar preview or active search one step at a time
  useBackHandler(Boolean(previewContact), 82, () => setPreviewContact(null));
  useBackHandler(searchQuery.trim().length > 0, 55, () => setSearchQuery(''));

  const unreadChatsCount = useMemo(
    () => contacts.filter((c) => c.unreadCount > 0).length,
    [contacts]
  );

  const filteredContacts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return contacts
      .filter((c) => {
        if (q) {
          const msgs = messagesByChat[c.id] || [];
          const shown = getContactDisplayName(c).toLowerCase();
          const hitName =
            shown.includes(q) ||
            c.displayName.toLowerCase().includes(q) ||
            c.handle.toLowerCase().includes(q);
          const hitMsg = msgs.some((m) => m.text.toLowerCase().includes(q));
          if (!hitName && !hitMsg) return false;
        }
        if (filter === 'unread') return c.unreadCount > 0;
        if (filter === 'favorites') return c.favorite;
        if (filter === 'online') return showActiveStatus && c.isOnline;
        return true;
      })
      .sort((a, b) => {
        const aLast = messagesByChat[a.id]?.[messagesByChat[a.id].length - 1]?.timestamp || 0;
        const bLast = messagesByChat[b.id]?.[messagesByChat[b.id].length - 1]?.timestamp || 0;
        return bLast - aLast;
      });
  }, [contacts, messagesByChat, filter, searchQuery, showActiveStatus]);

  const filterChips: { id: ChatFilter; label: string; count?: number }[] = [
    { id: 'all', label: 'All' },
    { id: 'unread', label: 'Unread', count: unreadChatsCount || undefined },
    { id: 'favorites', label: 'Favorites' },
    ...(showActiveStatus ? [{ id: 'online' as ChatFilter, label: 'Active' }] : []),
  ];

  const livePreviewContact = previewContact
    ? contacts.find((c) => c.id === previewContact.id) || previewContact
    : null;

  return (
    <div className="relative flex flex-col h-full bg-[var(--shush-bg)]">
      {/* Native Android Material-style Header */}
      <header className="shrink-0 min-h-[56px] px-4 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-2.5 flex items-center justify-between gap-2 bg-[var(--shush-bg)]/95 backdrop-blur-md sticky top-0 z-20">
        <div className="flex items-center gap-2.5 min-w-0">
          <ShushMark className="w-8 h-8 shrink-0" />
          <span className="font-display text-[22px] font-bold tracking-tight whitespace-nowrap text-[var(--shush-fg)]">
            Shush
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {onOpenMoments && (
            <button
              type="button"
              onClick={onOpenMoments}
              aria-label="Open Moments Camera"
              title="Moments"
              className="w-11 h-11 rounded-full flex items-center justify-center text-[var(--shush-fg)]/85 hover:bg-white/5 active:scale-95 transition-all"
            >
              <Camera className="w-[21px] h-[21px]" />
            </button>
          )}
          <button
            type="button"
            onClick={onLockNow}
            aria-label="Lock Shush"
            title="Lock now"
            className="w-11 h-11 rounded-full flex items-center justify-center text-[var(--shush-fg)]/85 hover:bg-white/5 active:scale-95 transition-all"
          >
            <ShushLockIcon className="w-[20px] h-[20px]" />
          </button>
        </div>
      </header>

      {/* Always-visible Rounded Native Search Bar */}
      <div className="shrink-0 px-4 pb-2.5">
        <div className="relative">
          <ShushSearchIcon className="w-[18px] h-[18px] text-[var(--shush-muted)] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search people or messages"
            className="w-full h-11 pl-11 pr-10 rounded-full bg-[var(--shush-surface)] border border-[var(--shush-border)]/70 text-[14.5px] text-[var(--shush-fg)] placeholder:text-[var(--shush-muted)] focus:outline-none focus:border-[var(--shush-accent)]/60 transition-colors"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--shush-muted)] p-1 rounded-full hover:bg-white/5"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Subtle Connectivity Strip — only when genuinely offline or slow to connect */}
      {effectiveConnState !== 'connected' && (
        <div className="shrink-0 mx-4 mb-2.5 px-3.5 py-2 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <WifiOff className="w-3.5 h-3.5 text-[var(--shush-accent)] shrink-0" />
            <span className="text-xs text-[var(--shush-muted)] truncate">
              {effectiveConnState === 'offline'
                ? 'Offline · Messages will send when back online'
                : 'Connecting…'}
            </span>
          </div>
          {onRetryConnect && effectiveConnState === 'connecting' && (
            <button
              type="button"
              onClick={onRetryConnect}
              className="text-xs font-semibold text-[var(--shush-accent)] inline-flex items-center gap-1 shrink-0 active:scale-95 transition-transform"
            >
              <RefreshCw className="w-3 h-3" />
              Retry
            </button>
          )}
        </div>
      )}

      {/* Native Filter Chips Bar */}
      <div className="shrink-0 px-4 pb-2.5 flex items-center gap-2 overflow-x-auto no-scrollbar">
        {filterChips.map((chip) => {
          const active = filter === chip.id;
          return (
            <button
              key={chip.id}
              type="button"
              onClick={() => setFilter(chip.id)}
              className={`h-9 px-3.5 rounded-full text-[13px] font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-all ${
                active
                  ? 'bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] border border-[var(--shush-accent)]/35 font-semibold'
                  : 'bg-[var(--shush-surface)] text-[var(--shush-muted)] border border-[var(--shush-border)]/70'
              }`}
            >
              <span>{chip.label}</span>
              {chip.count ? (
                <span className="text-[11px] font-mono font-semibold opacity-90">
                  {chip.count}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* Chat List or Clean First-Time Circle Card */}
      <div className="flex-1 overflow-y-auto no-scrollbar pb-24">
        {contacts.length === 0 ? (
          <div className="px-5 pt-6 pb-8 flex flex-col items-center text-center">
            <ShushMark className="w-16 h-16 mb-4 drop-shadow-[0_8px_20px_rgba(0,0,0,0.45)]" />
            <h2 className="font-display font-bold text-lg mb-1.5 text-[var(--shush-fg)]">
              Your circle starts here
            </h2>
            <p className="text-[13.5px] text-[var(--shush-muted)] max-w-[280px] leading-relaxed mb-6">
              Share your private invite with people you trust, or add theirs to begin chatting.
            </p>

            {/* Quick Share Card */}
            <div className="w-full rounded-3xl bg-[var(--shush-surface)] border border-[var(--shush-border)] p-4 mb-4">
              <div className="text-xs text-[var(--shush-muted)] mb-1">Your private invite</div>
              <div className="font-mono text-base font-semibold tracking-wide mb-3.5 text-[var(--shush-fg)]">
                {identity.handle}
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => onSecureCopy(identity.handle, 'Your invite')}
                  className="h-11 rounded-2xl bg-[var(--shush-elevated)] text-[var(--shush-fg)] text-xs font-semibold inline-flex items-center justify-center gap-1.5 active:scale-95 transition-transform"
                >
                  <Copy className="w-3.5 h-3.5 text-[var(--shush-accent)]" />
                  Copy
                </button>
                <button
                  type="button"
                  onClick={() => onShareInvite(identity.handle, identity.displayName)}
                  className="h-11 rounded-2xl bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] text-xs font-semibold inline-flex items-center justify-center gap-1.5 active:scale-95 transition-transform"
                >
                  <ShushShareIcon className="w-3.5 h-3.5" />
                  Share
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={onOpenAddContact}
              className="w-full h-12 rounded-2xl shush-brand-gradient active:scale-[0.98] text-[var(--shush-accent-fg)] font-display font-semibold text-sm inline-flex items-center justify-center gap-2 transition-all shush-brand-shadow"
            >
              <ShushUserAddIcon className="w-4 h-4" />
              Add Someone
            </button>
          </div>
        ) : filteredContacts.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <p className="text-sm font-medium mb-1">No conversations here</p>
            <p className="text-xs text-[var(--shush-muted)]">
              {filter === 'online'
                ? 'None of your contacts are active right now.'
                : 'Try switching filters or add someone new.'}
            </p>
          </div>
        ) : (
          <ul>
            {filteredContacts.map((contact) => {
              const list = messagesByChat[contact.id] || [];
              const last = list[list.length - 1];
              const shownName = getContactDisplayName(contact);

              return (
                <li key={contact.id}>
                  <div className="w-full min-h-[72px] px-4 py-3 flex items-center gap-3.5 hover:bg-white/[0.03] active:bg-white/[0.06] transition-colors">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setPreviewContact(contact);
                      }}
                      aria-label={`Preview ${shownName}'s photo`}
                      className="shrink-0 rounded-full active:scale-95 transition-transform"
                    >
                      <Avatar
                        name={shownName}
                        initials={contact.initials}
                        avatarUrl={contact.avatarUrl}
                        accentTone={contact.accentTone}
                        isOnline={showActiveStatus && contact.isOnline}
                        hasUnseenMoment={unseenMomentOwnerIds.has(contact.id)}
                        size="md"
                      />
                    </button>

                    <button
                      type="button"
                      onClick={() => onSelectChat(contact.id)}
                      className="flex-1 min-w-0 text-left"
                    >
                      <div className="flex items-baseline justify-between gap-2 mb-0.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-display font-semibold text-[15.5px] truncate text-[var(--shush-fg)]">
                            {shownName}
                          </span>
                        </div>
                        <span
                          className={`text-[11.5px] font-mono tabular-nums shrink-0 ${
                            contact.unreadCount > 0
                              ? 'text-[var(--shush-accent)] font-semibold'
                              : 'text-[var(--shush-muted)]'
                          }`}
                        >
                          {last ? formatShortTime(last.timestamp) : 'New'}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        {contact.isTyping ? (
                          <span className="text-[13.5px] font-medium text-[var(--shush-secondary)] truncate">
                            typing...
                          </span>
                        ) : (
                          <div className="flex items-center gap-1.5 min-w-0 text-[13.5px] text-[var(--shush-muted)]">
                            {last?.sender === 'me' && (
                              <span className="shrink-0">
                                {last.status === 'queued' && (
                                  <Clock className="w-3.5 h-3.5 text-[var(--shush-accent)]" />
                                )}
                                {last.status === 'sent' && <Check className="w-3.5 h-3.5" />}
                                {last.status === 'delivered' && <CheckCheck className="w-3.5 h-3.5" />}
                                {last.status === 'read' && (
                                  <CheckCheck className="w-3.5 h-3.5 text-[var(--shush-secondary)]" />
                                )}
                              </span>
                            )}
                            {last?.type === 'voice' && (
                              <ShushMicIcon className="w-3.5 h-3.5 text-[var(--shush-accent)] shrink-0" />
                            )}
                            {last?.type === 'image' && (
                              <ImageIcon className="w-3.5 h-3.5 text-[var(--shush-accent)] shrink-0" />
                            )}
                            {last?.type === 'file' && (
                              <FileText className="w-3.5 h-3.5 text-[var(--shush-accent)] shrink-0" />
                            )}
                            {last?.type === 'sticker' && (
                              <Sparkles className="w-3.5 h-3.5 text-[var(--shush-accent)] shrink-0" />
                            )}
                            {last?.type === 'gif' && (
                              <Film className="w-3.5 h-3.5 text-[var(--shush-accent)] shrink-0" />
                            )}
                            {last?.type === 'sketch' && (
                              <Pencil className="w-3.5 h-3.5 text-[var(--shush-accent)] shrink-0" />
                            )}
                            <span className="truncate">
                              {last
                                ? last.type === 'voice'
                                  ? `Voice message · 0:${String(last.voiceNote?.durationSec || 0).padStart(2, '0')}`
                                  : last.type === 'image'
                                    ? last.text || 'Photo'
                                    : last.type === 'file'
                                      ? last.attachment?.fileName || 'File'
                                      : last.type === 'sticker'
                                        ? last.attachment?.sharedPack
                                          ? `Sticker pack · ${last.attachment.sharedPack.name}`
                                          : 'Sticker'
                                        : last.type === 'gif'
                                          ? 'GIF'
                                          : last.type === 'sketch'
                                            ? 'Live sketch'
                                            : last.text
                                : 'Say hello'}
                            </span>
                          </div>
                        )}

                        {contact.unreadCount > 0 && (
                          <span className="min-w-[22px] h-[22px] px-1.5 rounded-full shush-brand-gradient text-[var(--shush-accent-fg)] text-[11px] font-mono font-bold tabular-nums flex items-center justify-center shrink-0">
                            {contact.unreadCount}
                          </span>
                        )}
                      </div>
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Thumb-friendly Material 3 Floating Action Button (FAB) — shown once contacts exist */}
      {contacts.length > 0 && (
        <button
          type="button"
          onClick={onOpenAddContact}
          aria-label="New chat or add contact"
          title="Add contact"
          className="absolute bottom-5 right-4 z-20 w-14 h-14 rounded-2xl shush-brand-gradient text-[var(--shush-accent-fg)] flex items-center justify-center shush-brand-shadow active:scale-92 transition-transform"
        >
          <ShushUserAddIcon className="w-6 h-6" />
        </button>
      )}

      {livePreviewContact && (
        <ProfilePreviewModal
          contact={livePreviewContact}
          onSaveNickname={onSaveNickname}
          onClearConversation={onClearConversation}
          onBlockContact={onBlockContact}
          onRemoveContact={onRemoveContact}
          onClose={() => setPreviewContact(null)}
        />
      )}
    </div>
  );
};
