import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { PhoneIncoming, PhoneOutgoing, PhoneMissed, Plus, Trash2, X } from 'lucide-react';
import type { CallRecord, Contact } from '../types/shush';
import { getContactDisplayName } from '../data/seedData';
import { Avatar } from './Avatar';
import { formatShortTime } from './ChatListTab';
import { ShushCallsIcon, ShushVideoIcon } from './ShushIcons';

interface CallsTabProps {
  calls: CallRecord[];
  contacts: Contact[];
  showActiveStatus: boolean;
  onStartCall: (contactId: string, mode: 'voice' | 'video') => void;
  onDeleteCall?: (callId: string) => void;
  onClearCalls?: () => void;
  onOpenAddContact: () => void;
}

function formatDuration(sec: number): string {
  if (sec <= 0) return 'No answer';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const CallsTab: React.FC<CallsTabProps> = ({
  calls,
  contacts,
  showActiveStatus,
  onStartCall,
  onDeleteCall,
  onClearCalls,
  onOpenAddContact,
}) => {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const contactMap = new Map(contacts.map((c) => [c.id, c]));

  return (
    <div className="flex flex-col h-full relative">
      <header className="shrink-0 min-h-[56px] px-4 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-2.5 flex items-center justify-between bg-[var(--shush-bg)]/95 backdrop-blur-md border-b border-[var(--shush-border)] sticky top-0 z-20">
        <span className="font-display text-xl font-bold tracking-tight">Calls</span>
        <div className="flex items-center gap-2">
          {calls.length > 0 && onClearCalls && (
            confirmClear ? (
              <div className="flex items-center gap-1.5 bg-[var(--shush-surface)] border border-[var(--shush-border)] rounded-xl px-2 py-1">
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="text-[11px] font-medium text-[var(--shush-muted)] px-1.5 py-0.5"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClearCalls();
                    setConfirmClear(false);
                  }}
                  className="text-[11px] font-semibold text-rose-400 px-1.5 py-0.5"
                >
                  Clear All
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                aria-label="Clear call history"
                className="h-9 px-2.5 rounded-xl bg-[var(--shush-surface)] border border-[var(--shush-border)] text-[var(--shush-muted)] hover:text-rose-400 text-xs font-medium inline-flex items-center gap-1 active:scale-95 transition-all"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear
              </button>
            )
          )}
          {contacts.length > 0 && (
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              className="h-10 px-3.5 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] font-display font-semibold text-xs inline-flex items-center gap-1.5 active:scale-95 transition-transform"
            >
              <Plus className="w-4 h-4" />
              New Call
            </button>
          )}
        </div>
      </header>

      <div className="flex-1 overflow-y-auto no-scrollbar pb-20">
        {calls.length === 0 ? (
          <div className="px-6 py-20 text-center">
            <div className="w-14 h-14 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] text-[var(--shush-muted)] flex items-center justify-center mx-auto mb-4">
              <ShushCallsIcon className="w-6 h-6" />
            </div>
            <p className="text-sm font-semibold mb-1">No recent calls</p>
            <p className="text-xs text-[var(--shush-muted)] max-w-[240px] mx-auto leading-relaxed mb-5">
              Voice and video calls with your contacts will appear here.
            </p>
            {contacts.length > 0 ? (
              <button
                type="button"
                onClick={() => setPickerOpen(true)}
                className="h-10 px-4 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] text-xs font-display font-semibold"
              >
                Start a Call
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenAddContact}
                className="h-10 px-4 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] text-xs font-display font-semibold"
              >
                Add Someone First
              </button>
            )}
          </div>
        ) : (
          <ul>
            {calls.map((call) => {
              const contact = contactMap.get(call.contactId);
              if (!contact) return null;
              const isMissed = call.direction === 'missed';

              return (
                <li
                  key={call.id}
                  className="px-4 py-3 flex items-center gap-3.5 hover:bg-white/[0.02]"
                >
                  <Avatar
                    name={contact.displayName}
                    initials={contact.initials}
                    avatarUrl={contact.avatarUrl}
                    accentTone={contact.accentTone}
                    isOnline={showActiveStatus && contact.isOnline}
                    size="md"
                  />

                  <div className="flex-1 min-w-0 border-b border-[var(--shush-border)]/75 pb-3 -mb-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div
                        className={`font-display font-semibold text-[15px] truncate ${
                          isMissed ? 'text-red-400' : 'text-[var(--shush-fg)]'
                        }`}
                      >
                        {getContactDisplayName(contact)}
                      </div>
                      <div className="flex items-center gap-1.5 text-xs text-[var(--shush-muted)] mt-0.5">
                        {call.direction === 'incoming' && (
                          <PhoneIncoming className="w-3.5 h-3.5 text-[var(--shush-secondary)] shrink-0" />
                        )}
                        {call.direction === 'outgoing' && (
                          <PhoneOutgoing className="w-3.5 h-3.5 text-[var(--shush-muted)] shrink-0" />
                        )}
                        {call.direction === 'missed' && (
                          <PhoneMissed className="w-3.5 h-3.5 text-red-400 shrink-0" />
                        )}
                        <span>{call.mode === 'video' ? 'Video call' : 'Voice call'}</span>
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-[var(--shush-muted)] mt-0.5">
                        {formatShortTime(call.timestamp)} · {formatDuration(call.durationSec)}
                      </div>
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onStartCall(contact.id, 'voice')}
                        aria-label={`Voice call ${contact.displayName}`}
                        className="w-10 h-10 rounded-full flex items-center justify-center text-[var(--shush-accent)] hover:bg-[var(--shush-accent-soft)] active:scale-95 transition-all"
                      >
                        <ShushCallsIcon className="w-[18px] h-[18px]" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onStartCall(contact.id, 'video')}
                        aria-label={`Video call ${contact.displayName}`}
                        className="w-10 h-10 rounded-full flex items-center justify-center text-[var(--shush-accent)] hover:bg-[var(--shush-accent-soft)] active:scale-95 transition-all"
                      >
                        <ShushVideoIcon className="w-[18px] h-[18px]" />
                      </button>
                      {onDeleteCall && (
                        <button
                          type="button"
                          onClick={() => onDeleteCall(call.id)}
                          aria-label="Delete call record"
                          className="w-9 h-9 rounded-full flex items-center justify-center text-[var(--shush-muted)] hover:text-rose-400 active:scale-95 transition-all"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Contact Call Picker */}
      <AnimatePresence>
        {pickerOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setPickerOpen(false)}
            className="absolute inset-0 z-40 bg-black/55 backdrop-blur-xs flex items-end"
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              onClick={(e) => e.stopPropagation()}
              className="w-full rounded-t-3xl bg-[var(--shush-surface)] border-t border-[var(--shush-border)] px-5 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))] max-h-[70%] overflow-y-auto"
            >
              <div className="w-10 h-1.5 rounded-full bg-white/20 mx-auto mb-4" />
              <div className="flex items-center justify-between mb-3">
                <span className="font-display font-bold text-base">Start a call</span>
                <button
                  type="button"
                  onClick={() => setPickerOpen(false)}
                  className="w-10 h-10 rounded-full flex items-center justify-center text-[var(--shush-muted)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="space-y-1">
                {contacts.map((c) => (
                  <div
                    key={c.id}
                    className="p-2.5 rounded-xl flex items-center justify-between gap-3 hover:bg-white/5"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar
                        name={c.displayName}
                        initials={c.initials}
                        avatarUrl={c.avatarUrl}
                        accentTone={c.accentTone}
                        isOnline={showActiveStatus && c.isOnline}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <div className="text-sm font-semibold truncate">{getContactDisplayName(c)}</div>
                        <div className="text-xs text-[var(--shush-muted)] truncate">
                          {showActiveStatus ? (c.isOnline ? 'Active now' : 'Offline') : c.handle}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setPickerOpen(false);
                          onStartCall(c.id, 'voice');
                        }}
                        className="w-10 h-10 rounded-full bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] flex items-center justify-center"
                        aria-label={`Voice call ${c.displayName}`}
                      >
                        <ShushCallsIcon className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPickerOpen(false);
                          onStartCall(c.id, 'video');
                        }}
                        className="w-10 h-10 rounded-full bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] flex items-center justify-center"
                        aria-label={`Video call ${c.displayName}`}
                      >
                        <ShushVideoIcon className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
