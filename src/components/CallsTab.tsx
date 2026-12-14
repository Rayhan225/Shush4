import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  PhoneIncoming,
  PhoneOutgoing,
  PhoneMissed,
  Trash2,
  X,
  Search,
  Link2,
  Copy,
  Check,
  MessageCircle,
  Radio,
  Shield,
  Clock,
  Share2,
} from 'lucide-react';
import type { CallRecord, Contact, UserIdentity } from '../types/shush';
import { getContactDisplayName } from '../data/seedData';
import { getPublicShareOrigin } from '../config/relayEndpoint';
import { useBackHandler } from '../utils/backNavigation';
import { hapticTick } from '../transport/transportClient';
import { ShushPhoneIcon, ShushVideoIcon } from './ShushIcons';

interface CallsTabProps {
  identity: UserIdentity;
  calls: CallRecord[];
  contacts: Contact[];
  onStartCall: (contactId: string, mode: 'voice' | 'video') => void;
  onClearCalls: () => void;
  onDeleteCallIds: (ids: string[]) => void;
  onSendQuickReply: (contactId: string, text: string) => void;
  onOpenChat: (contactId: string) => void;
  onNotify: (msg: string) => void;
}

interface GroupedCallEntry {
  key: string;
  contactId: string;
  direction: CallRecord['direction'];
  mode: CallRecord['mode'];
  latest: CallRecord;
  records: CallRecord[];
}

function formatDuration(sec: number): string {
  if (sec <= 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatCallTime(ts: number, nowMs = Date.now()): string {
  const d = new Date(ts);
  const now = new Date(nowMs);
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

interface SwipeCallRowProps {
  group: GroupedCallEntry;
  contact?: Contact;
  nowMs: number;
  onOpenDetail: () => void;
  onStartCall: (mode: 'voice' | 'video') => void;
  onQuickReplyMissed: () => void;
  onDelete: () => void;
}

const SwipeCallRow: React.FC<SwipeCallRowProps> = ({
  group,
  contact,
  nowMs,
  onOpenDetail,
  onStartCall,
  onQuickReplyMissed,
  onDelete,
}) => {
  const [offsetX, setOffsetX] = useState(0);
  const startRef = useRef<{ x: number; y: number } | null>(null);
  const swipingRef = useRef(false);

  const name = getContactDisplayName(contact);
  const isMissed = group.direction === 'missed';

  return (
    <div className="relative overflow-hidden rounded-2xl">
      <div
        className={`absolute inset-y-0 right-0 w-20 flex items-center justify-center bg-red-500/20 text-red-400 transition-opacity ${
          offsetX < -10 ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        <button
          type="button"
          onClick={() => {
            hapticTick(12);
            onDelete();
            setOffsetX(0);
          }}
          className="flex flex-col items-center gap-0.5 text-[10px] font-semibold"
        >
          <Trash2 className="w-4 h-4" />
          <span>Delete</span>
        </button>
      </div>

      <div
        style={{ transform: `translate3d(${offsetX}px, 0, 0)` }}
        onTouchStart={(e) => {
          const t = e.touches[0];
          startRef.current = { x: t.clientX, y: t.clientY };
          swipingRef.current = false;
        }}
        onTouchMove={(e) => {
          if (!startRef.current) return;
          const t = e.touches[0];
          const dx = t.clientX - startRef.current.x;
          const dy = t.clientY - startRef.current.y;
          if (!swipingRef.current) {
            if (dx < -16 && Math.abs(dx) > Math.abs(dy) * 1.4) swipingRef.current = true;
            else return;
          }
          setOffsetX(Math.max(-88, Math.min(0, dx)));
        }}
        onTouchEnd={() => {
          if (swipingRef.current) {
            if (offsetX < -68) {
              hapticTick(12);
              onDelete();
              setOffsetX(0);
            } else if (offsetX < -34) {
              setOffsetX(-76);
            } else {
              setOffsetX(0);
            }
          }
          swipingRef.current = false;
          startRef.current = null;
        }}
        className="relative z-10 flex items-center gap-3 px-2.5 py-2.5 rounded-2xl bg-[var(--shush-bg)] hover:bg-[var(--shush-surface)]/80 transition-transform duration-150"
      >
        <button
          type="button"
          onClick={() => {
            if (offsetX !== 0) {
              setOffsetX(0);
              return;
            }
            hapticTick(8);
            onOpenDetail();
          }}
          className="flex items-center gap-3 flex-1 min-w-0 text-left"
        >
          <div
            className={`w-11 h-11 rounded-full overflow-hidden flex items-center justify-center text-sm font-display font-semibold shrink-0 ${
              contact?.accentTone || 'bg-[var(--shush-surface)] text-[var(--shush-fg)]'
            }`}
          >
            {contact?.avatarUrl ? (
              <img src={contact.avatarUrl} alt={name} className="w-full h-full object-cover" />
            ) : (
              contact?.initials || '?'
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className={`text-sm font-display font-semibold truncate ${isMissed ? 'text-red-400' : ''}`}>
              {name}
              {group.records.length > 1 && (
                <span className="ml-1 text-xs font-medium opacity-75">({group.records.length})</span>
              )}
            </div>
            <div className="flex items-center gap-1.5 text-xs text-[var(--shush-muted)] mt-0.5">
              {group.direction === 'missed' ? (
                <PhoneMissed className="w-3.5 h-3.5 text-red-400 shrink-0" />
              ) : group.direction === 'incoming' ? (
                <PhoneIncoming className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              ) : (
                <PhoneOutgoing className="w-3.5 h-3.5 text-[var(--shush-accent)] shrink-0" />
              )}
              <span className="truncate tabular-nums">
                {group.mode === 'video' ? 'Video' : 'Voice'}
                {group.latest.durationSec > 0 ? ` · ${formatDuration(group.latest.durationSec)}` : ''}
                {' · '}
                {formatCallTime(group.latest.timestamp, nowMs)}
              </span>
            </div>
          </div>
        </button>

        <div className="flex items-center gap-0.5 shrink-0">
          {isMissed && contact && (
            <button
              type="button"
              onClick={() => {
                hapticTick(8);
                onQuickReplyMissed();
              }}
              aria-label="Send quick callback message"
              title="Send callback reply"
              className="w-10 h-10 rounded-full flex items-center justify-center text-amber-400 hover:bg-[var(--shush-surface)] active:scale-90 transition-transform"
            >
              <MessageCircle className="w-[18px] h-[18px]" />
            </button>
          )}
          {contact && (
            <>
              <button
                type="button"
                onClick={() => onStartCall('voice')}
                aria-label={`Voice call ${name}`}
                className="w-11 h-11 rounded-full flex items-center justify-center text-[var(--shush-accent)] active:scale-90 transition-transform"
              >
                <ShushPhoneIcon className="w-[19px] h-[19px]" />
              </button>
              <button
                type="button"
                onClick={() => onStartCall('video')}
                aria-label={`Video call ${name}`}
                className="w-11 h-11 rounded-full flex items-center justify-center text-[var(--shush-accent)] active:scale-90 transition-transform"
              >
                <ShushVideoIcon className="w-[19px] h-[19px]" />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export const CallsTab: React.FC<CallsTabProps> = ({
  identity,
  calls,
  contacts,
  onStartCall,
  onClearCalls,
  onDeleteCallIds,
  onSendQuickReply,
  onOpenChat,
  onNotify,
}) => {
  const [filterMode, setFilterMode] = useState<'all' | 'missed'>('all');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');
  const [detailGroup, setDetailGroup] = useState<GroupedCallEntry | null>(null);
  const [callLinkOpen, setCallLinkOpen] = useState(false);
  const [linkMode, setLinkMode] = useState<'voice' | 'video'>('video');
  const [copiedLink, setCopiedLink] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [liveNow, setLiveNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setLiveNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useBackHandler(pickerOpen, 80, () => setPickerOpen(false));
  useBackHandler(Boolean(detailGroup), 80, () => setDetailGroup(null));
  useBackHandler(callLinkOpen, 80, () => setCallLinkOpen(false));
  useBackHandler(searchOpen, 60, () => {
    setSearchOpen(false);
    setSearchQuery('');
  });

  const contactMap = useMemo(() => new Map(contacts.map((c) => [c.id, c])), [contacts]);
  const callableContacts = useMemo(
    () => contacts.filter((c) => !c.isSelfNotes),
    [contacts]
  );

  // Group consecutive calls with same contact + direction + mode
  const groupedCalls = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = calls.filter((r) => {
      if (filterMode === 'missed' && r.direction !== 'missed') return false;
      if (!q) return true;
      const c = contactMap.get(r.contactId);
      return (
        getContactDisplayName(c).toLowerCase().includes(q) ||
        (c?.handle || '').toLowerCase().includes(q)
      );
    });

    const groups: GroupedCallEntry[] = [];
    for (const rec of filtered) {
      const prev = groups[groups.length - 1];
      if (
        prev &&
        prev.contactId === rec.contactId &&
        prev.direction === rec.direction &&
        prev.mode === rec.mode &&
        Math.abs(prev.latest.timestamp - rec.timestamp) < 6 * 3600_000
      ) {
        prev.records.push(rec);
      } else {
        groups.push({
          key: rec.id,
          contactId: rec.contactId,
          direction: rec.direction,
          mode: rec.mode,
          latest: rec,
          records: [rec],
        });
      }
    }
    return groups;
  }, [calls, filterMode, searchQuery, contactMap]);

  const missedCount = useMemo(
    () => calls.filter((c) => c.direction === 'missed').length,
    [calls]
  );

  const filteredPickerContacts = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    if (!q) return callableContacts;
    return callableContacts.filter(
      (c) =>
        getContactDisplayName(c).toLowerCase().includes(q) ||
        c.handle.toLowerCase().includes(q)
    );
  }, [callableContacts, pickerQuery]);

  const shareableCallUrl = `${getPublicShareOrigin()}/?call=${encodeURIComponent(
    identity.handle
  )}&mode=${linkMode}`;

  const handleCopyCallLink = async () => {
    try {
      await navigator.clipboard.writeText(shareableCallUrl);
      setCopiedLink(true);
      hapticTick(10);
      onNotify('Call link copied to clipboard.');
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      onNotify('Copy failed — share the link directly.');
    }
  };

  const handleShareCallLink = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: `Shush ${linkMode === 'video' ? 'Video' : 'Voice'} Call`,
          text: `Join me for an encrypted ${linkMode} call on Shush:`,
          url: shareableCallUrl,
        });
        return;
      } catch {
        // Fallback to copy
      }
    }
    void handleCopyCallLink();
  };

  return (
    <div className="flex flex-col h-full bg-[var(--shush-bg)] text-[var(--shush-fg)] relative">
      {/* Header */}
      <header className="px-4 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-2 flex items-center justify-between gap-2 shrink-0">
        <h1 className="text-xl font-display font-bold tracking-tight">Calls</h1>

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => {
              setSearchOpen((v) => !v);
              if (searchOpen) setSearchQuery('');
            }}
            aria-label="Search calls"
            className={`w-11 h-11 rounded-full flex items-center justify-center transition-colors ${
              searchOpen
                ? 'bg-[var(--shush-accent-soft)] text-[var(--shush-accent)]'
                : 'text-[var(--shush-muted)] hover:text-[var(--shush-fg)]'
            }`}
          >
            <Search className="w-5 h-5" />
          </button>

          {calls.length > 0 && !confirmClear && (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              aria-label="Clear call history"
              className="w-11 h-11 rounded-full flex items-center justify-center text-[var(--shush-muted)] hover:text-red-400 transition-colors"
            >
              <Trash2 className="w-[19px] h-[19px]" />
            </button>
          )}
          {confirmClear && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  hapticTick(12);
                  onClearCalls();
                  setConfirmClear(false);
                }}
                className="h-9 px-3 rounded-xl bg-red-500 text-white text-xs font-semibold"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="h-9 px-3 rounded-xl bg-[var(--shush-surface)] text-xs font-medium"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Search Bar */}
      <AnimatePresence>
        {searchOpen && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden px-4 pb-2 shrink-0"
          >
            <div className="relative">
              <Search className="w-4 h-4 text-[var(--shush-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                autoFocus
                placeholder="Search call history"
                className="w-full h-11 pl-10 pr-10 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] text-sm focus:outline-none focus:border-[var(--shush-accent)]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-1 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center text-[var(--shush-muted)]"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* All vs Missed Filter */}
      <div className="px-4 py-1.5 shrink-0">
        <div className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)]">
          <button
            type="button"
            onClick={() => setFilterMode('all')}
            className={`h-9 rounded-xl text-xs font-semibold transition-colors ${
              filterMode === 'all'
                ? 'bg-[var(--shush-accent)] text-[var(--shush-accent-fg)]'
                : 'text-[var(--shush-muted)]'
            }`}
          >
            All
          </button>
          <button
            type="button"
            onClick={() => setFilterMode('missed')}
            className={`h-9 rounded-xl text-xs font-semibold transition-colors tabular-nums ${
              filterMode === 'missed'
                ? 'bg-[var(--shush-accent)] text-[var(--shush-accent-fg)]'
                : 'text-[var(--shush-muted)]'
            }`}
          >
            Missed{missedCount > 0 ? ` (${missedCount})` : ''}
          </button>
        </div>
      </div>

      {/* Call Log List */}
      <div className="flex-1 overflow-y-auto no-scrollbar px-2.5 pt-1 pb-24">
        {/* Clean Call Link Entry Row (Single canonical entry point) */}
        {!searchOpen && (
          <button
            type="button"
            onClick={() => {
              hapticTick(8);
              setCallLinkOpen(true);
            }}
            className="w-full flex items-center gap-3 px-2.5 py-2.5 mb-2 rounded-2xl hover:bg-[var(--shush-surface)] active:bg-[var(--shush-surface)] transition-colors text-left"
          >
            <div className="w-11 h-11 rounded-full shush-brand-gradient text-[var(--shush-accent-fg)] flex items-center justify-center shrink-0">
              <Link2 className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-display font-semibold">Create call link</div>
              <div className="text-xs text-[var(--shush-muted)] truncate">
                Share a private encrypted link to call you
              </div>
            </div>
          </button>
        )}

        {groupedCalls.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 px-6 text-center">
            <div className="w-14 h-14 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] flex items-center justify-center text-[var(--shush-muted)] mb-3">
              <ShushPhoneIcon className="w-6 h-6" />
            </div>
            <p className="text-sm font-display font-semibold">
              {filterMode === 'missed' ? 'No missed calls' : 'No recent calls'}
            </p>
            <p className="text-xs text-[var(--shush-muted)] mt-1 max-w-[230px]">
              Tap the call button below to start an encrypted voice or video call.
            </p>
          </div>
        ) : (
          <div className="space-y-0.5">
            {groupedCalls.map((group) => {
              const contact = contactMap.get(group.contactId);
              return (
                <SwipeCallRow
                  key={group.key}
                  group={group}
                  contact={contact}
                  nowMs={liveNow}
                  onOpenDetail={() => setDetailGroup(group)}
                  onStartCall={(mode) => onStartCall(group.contactId, mode)}
                  onQuickReplyMissed={() => {
                    onSendQuickReply(group.contactId, "Can't talk right now — I'll call you back soon.");
                    onNotify(`Sent callback reply to ${getContactDisplayName(contact)}.`);
                  }}
                  onDelete={() => onDeleteCallIds(group.records.map((r) => r.id))}
                />
              );
            })}
          </div>
        )}
      </div>

      {/* Thumb-Zone Primary New Call FAB */}
      {!searchOpen && (
        <button
          type="button"
          onClick={() => {
            hapticTick(10);
            setPickerQuery('');
            setPickerOpen(true);
          }}
          aria-label="Start new call"
          className="absolute right-4 bottom-4 z-20 w-14 h-14 rounded-2xl shush-brand-gradient text-[var(--shush-accent-fg)] shush-brand-shadow flex items-center justify-center active:scale-95 transition-transform"
        >
          <ShushPhoneIcon className="w-6 h-6" />
        </button>
      )}

      {/* New Call Contact Picker Sheet */}
      <AnimatePresence>
        {pickerOpen && (
          <div
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end justify-center"
            onClick={() => setPickerOpen(false)}
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 28, stiffness: 320 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md max-h-[82vh] flex flex-col rounded-t-3xl bg-[var(--shush-surface)] border-t border-[var(--shush-border)] px-5 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
            >
              <div className="w-10 h-1.5 rounded-full bg-[var(--shush-border)] mx-auto mb-2 shrink-0" />
              <div className="flex items-center justify-between mb-3 shrink-0">
                <h3 className="text-base font-display font-bold">Start a Call</h3>
                <button
                  type="button"
                  onClick={() => setPickerOpen(false)}
                  aria-label="Close"
                  className="w-11 h-11 -mr-2 rounded-full flex items-center justify-center text-[var(--shush-muted)]"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="relative mb-3 shrink-0">
                <Search className="w-4 h-4 text-[var(--shush-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={pickerQuery}
                  onChange={(e) => setPickerQuery(e.target.value)}
                  placeholder="Search contacts to call"
                  className="w-full h-11 pl-10 pr-4 rounded-xl bg-[var(--shush-bg)] border border-[var(--shush-border)] text-sm focus:outline-none focus:border-[var(--shush-accent)]"
                />
              </div>

              <div className="flex-1 overflow-y-auto no-scrollbar space-y-1">
                {filteredPickerContacts.length === 0 ? (
                  <p className="text-xs text-[var(--shush-muted)] text-center py-8">
                    No matching contacts.
                  </p>
                ) : (
                  filteredPickerContacts.map((c) => {
                    const name = getContactDisplayName(c);
                    return (
                      <div
                        key={c.id}
                        className="flex items-center justify-between gap-3 px-2.5 py-2.5 rounded-2xl hover:bg-[var(--shush-bg)]"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={`w-10 h-10 rounded-full overflow-hidden flex items-center justify-center text-xs font-bold shrink-0 ${c.accentTone}`}
                          >
                            {c.avatarUrl ? (
                              <img src={c.avatarUrl} alt={name} className="w-full h-full object-cover" />
                            ) : (
                              c.initials
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="text-sm font-semibold truncate">{name}</div>
                            <div className="text-xs text-[var(--shush-muted)] truncate">
                              {c.isOnline ? 'Online' : c.handle}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setPickerOpen(false);
                              onStartCall(c.id, 'voice');
                            }}
                            className="w-10 h-10 rounded-full bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] flex items-center justify-center active:scale-90"
                            aria-label={`Voice call ${name}`}
                          >
                            <ShushPhoneIcon className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setPickerOpen(false);
                              onStartCall(c.id, 'video');
                            }}
                            className="w-10 h-10 rounded-full bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] flex items-center justify-center active:scale-90"
                            aria-label={`Video call ${name}`}
                          >
                            <ShushVideoIcon className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Call Detail Sheet */}
      <AnimatePresence>
        {detailGroup && (
          <div
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end justify-center"
            onClick={() => setDetailGroup(null)}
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
              {(() => {
                const contact = contactMap.get(detailGroup.contactId);
                const name = getContactDisplayName(contact);
                return (
                  <>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`w-11 h-11 rounded-full overflow-hidden flex items-center justify-center text-sm font-bold shrink-0 ${
                            contact?.accentTone || 'bg-[var(--shush-elevated)]'
                          }`}
                        >
                          {contact?.avatarUrl ? (
                            <img src={contact.avatarUrl} alt={name} className="w-full h-full object-cover" />
                          ) : (
                            contact?.initials || '?'
                          )}
                        </div>
                        <div className="min-w-0">
                          <h3 className="text-base font-display font-bold truncate">{name}</h3>
                          <p className="text-xs text-[var(--shush-muted)] truncate">{contact?.handle || ''}</p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setDetailGroup(null)}
                        aria-label="Close"
                        className="w-11 h-11 -mr-2 rounded-full flex items-center justify-center text-[var(--shush-muted)]"
                      >
                        <X className="w-5 h-5" />
                      </button>
                    </div>

                    {/* Quick Actions */}
                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const cid = detailGroup.contactId;
                          setDetailGroup(null);
                          onOpenChat(cid);
                        }}
                        className="h-11 rounded-xl bg-[var(--shush-bg)] border border-[var(--shush-border)] text-xs font-semibold flex items-center justify-center gap-1.5"
                      >
                        <MessageCircle className="w-4 h-4 text-[var(--shush-accent)]" />
                        Message
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const cid = detailGroup.contactId;
                          setDetailGroup(null);
                          onStartCall(cid, 'voice');
                        }}
                        className="h-11 rounded-xl bg-[var(--shush-bg)] border border-[var(--shush-border)] text-xs font-semibold flex items-center justify-center gap-1.5"
                      >
                        <ShushPhoneIcon className="w-4 h-4 text-[var(--shush-accent)]" />
                        Voice
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const cid = detailGroup.contactId;
                          setDetailGroup(null);
                          onStartCall(cid, 'video');
                        }}
                        className="h-11 rounded-xl bg-[var(--shush-bg)] border border-[var(--shush-border)] text-xs font-semibold flex items-center justify-center gap-1.5"
                      >
                        <ShushVideoIcon className="w-4 h-4 text-[var(--shush-accent)]" />
                        Video
                      </button>
                    </div>

                    {detailGroup.direction === 'missed' && (
                      <button
                        type="button"
                        onClick={() => {
                          onSendQuickReply(
                            detailGroup.contactId,
                            "Can't talk right now — I'll call you back soon."
                          );
                          onNotify(`Sent callback message to ${name}.`);
                          setDetailGroup(null);
                        }}
                        className="w-full h-11 rounded-xl bg-amber-500/15 text-amber-300 text-xs font-semibold"
                      >
                        Quick Reply: “Can’t talk now, I’ll call you back”
                      </button>
                    )}

                    {/* Grouped Entries Breakdown */}
                    <div className="space-y-2 max-h-56 overflow-y-auto no-scrollbar">
                      {detailGroup.records.map((rec) => (
                        <div
                          key={rec.id}
                          className="px-3.5 py-2.5 rounded-xl bg-[var(--shush-bg)] border border-[var(--shush-border)] flex items-center justify-between text-xs"
                        >
                          <div className="space-y-0.5">
                            <div className="font-semibold flex items-center gap-1.5">
                              <Clock className="w-3.5 h-3.5 text-[var(--shush-muted)]" />
                              <span>{formatCallTime(rec.timestamp)}</span>
                            </div>
                            <div className="text-[var(--shush-muted)] flex items-center gap-2">
                              <span className="capitalize">{rec.direction} {rec.mode}</span>
                              {rec.route && (
                                <span className="inline-flex items-center gap-1 text-[var(--shush-accent)]">
                                  {rec.route === 'webrtc' ? (
                                    <Shield className="w-3 h-3" />
                                  ) : (
                                    <Radio className="w-3 h-3" />
                                  )}
                                  {rec.route === 'webrtc' ? 'Direct P2P' : 'Encrypted Relay'}
                                </span>
                              )}
                            </div>
                          </div>
                          <span className="font-semibold tabular-nums">
                            {rec.durationSec > 0 ? formatDuration(rec.durationSec) : 'No answer'}
                          </span>
                        </div>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        hapticTick(10);
                        onDeleteCallIds(detailGroup.records.map((r) => r.id));
                        setDetailGroup(null);
                      }}
                      className="w-full h-11 rounded-xl bg-red-500/12 text-red-400 text-xs font-semibold flex items-center justify-center gap-1.5"
                    >
                      <Trash2 className="w-4 h-4" />
                      Remove from Call Log
                    </button>
                  </>
                );
              })()}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Shareable Call Link / Schedule Sheet */}
      <AnimatePresence>
        {callLinkOpen && (
          <div
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end justify-center"
            onClick={() => setCallLinkOpen(false)}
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
                <div>
                  <h3 className="text-base font-display font-bold">Create Call Link</h3>
                  <p className="text-xs text-[var(--shush-muted)]">
                    Anyone you share this with can ring you directly in Shush
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCallLinkOpen(false)}
                  aria-label="Close"
                  className="w-11 h-11 -mr-2 rounded-full flex items-center justify-center text-[var(--shush-muted)]"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[var(--shush-bg)] border border-[var(--shush-border)]">
                <button
                  type="button"
                  onClick={() => setLinkMode('video')}
                  className={`h-9 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 ${
                    linkMode === 'video'
                      ? 'bg-[var(--shush-accent)] text-[var(--shush-accent-fg)]'
                      : 'text-[var(--shush-muted)]'
                  }`}
                >
                  <ShushVideoIcon className="w-4 h-4" />
                  Video Call
                </button>
                <button
                  type="button"
                  onClick={() => setLinkMode('voice')}
                  className={`h-9 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 ${
                    linkMode === 'voice'
                      ? 'bg-[var(--shush-accent)] text-[var(--shush-accent-fg)]'
                      : 'text-[var(--shush-muted)]'
                  }`}
                >
                  <ShushPhoneIcon className="w-4 h-4" />
                  Voice Call
                </button>
              </div>

              <div className="p-3 rounded-xl bg-[var(--shush-bg)] border border-[var(--shush-border)] font-mono text-xs break-all text-[var(--shush-fg)]">
                {shareableCallUrl}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleCopyCallLink()}
                  className="h-11 rounded-xl bg-[var(--shush-elevated)] text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  {copiedLink ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                  {copiedLink ? 'Copied' : 'Copy Link'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleShareCallLink()}
                  className="h-11 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  <Share2 className="w-4 h-4" />
                  Share Link
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};
