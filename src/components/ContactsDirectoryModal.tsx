import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowLeft, Search, UserPlus, X, Pin } from 'lucide-react';
import type { Contact } from '../types/shush';
import { getContactDisplayName } from '../data/seedData';
import { useBackHandler } from '../utils/backNavigation';
import { hapticTick } from '../transport/transportClient';
import { ShushPhoneIcon, ShushVideoIcon } from './ShushIcons';

interface ContactsDirectoryModalProps {
  contacts: Contact[];
  onOpenChat: (contactId: string) => void;
  onStartCall: (contactId: string, mode: 'voice' | 'video') => void;
  onAddContact: () => void;
  onPinShortcut?: (contact: Contact) => void;
  onClose: () => void;
}

export const ContactsDirectoryModal: React.FC<ContactsDirectoryModalProps> = ({
  contacts,
  onOpenChat,
  onStartCall,
  onAddContact,
  onPinShortcut,
  onClose,
}) => {
  const [query, setQuery] = useState('');

  useBackHandler(true, 80, onClose);

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = contacts
      .filter((c) => !c.isSelfNotes)
      .filter((c) => {
        if (!q) return true;
        return (
          getContactDisplayName(c).toLowerCase().includes(q) ||
          c.handle.toLowerCase().includes(q) ||
          (c.bio || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => getContactDisplayName(a).localeCompare(getContactDisplayName(b)));

    const sections = new Map<string, Contact[]>();
    for (const c of list) {
      const first = (getContactDisplayName(c).charAt(0) || '#').toUpperCase();
      const letter = /[A-Z]/.test(first) ? first : '#';
      const arr = sections.get(letter) || [];
      arr.push(c);
      sections.set(letter, arr);
    }
    return Array.from(sections.entries());
  }, [contacts, query]);

  const totalCount = contacts.filter((c) => !c.isSelfNotes).length;

  return (
    <motion.div
      initial={{ opacity: 0, x: 24 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 24 }}
      transition={{ duration: 0.18 }}
      className="absolute inset-0 z-50 flex flex-col bg-[var(--shush-bg)] text-[var(--shush-fg)]"
    >
      <header className="px-3 pt-[calc(0.65rem+env(safe-area-inset-top))] pb-2.5 border-b border-[var(--shush-border)] flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onClose}
          aria-label="Back"
          className="w-11 h-11 rounded-full flex items-center justify-center active:scale-95 transition-transform"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div className="flex-1 min-w-0">
          <h2 className="text-lg font-display font-bold tracking-tight">Contacts</h2>
          <p className="text-xs text-[var(--shush-muted)]">
            {totalCount} {totalCount === 1 ? 'person' : 'people'} in your circle
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            onClose();
            onAddContact();
          }}
          className="h-10 px-3.5 rounded-xl bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] text-xs font-semibold flex items-center gap-1.5 active:scale-95 transition-transform"
        >
          <UserPlus className="w-4 h-4" />
          Add
        </button>
      </header>

      <div className="px-4 py-2.5 shrink-0">
        <div className="relative">
          <Search className="w-4 h-4 text-[var(--shush-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by name, handle, or bio"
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
      </div>

      <div className="flex-1 overflow-y-auto no-scrollbar px-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
        {grouped.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center px-6">
            <p className="text-sm font-semibold">No contacts found</p>
            <p className="text-xs text-[var(--shush-muted)] mt-1">
              Invite someone with their Shush handle or QR code to get started.
            </p>
          </div>
        ) : (
          grouped.map(([letter, list]) => (
            <div key={letter} className="mb-3">
              <div className="px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--shush-accent)] sticky top-0 bg-[var(--shush-bg)]/95 backdrop-blur-sm z-10">
                {letter}
              </div>
              <div className="space-y-1">
                {list.map((contact) => {
                  const name = getContactDisplayName(contact);
                  return (
                    <div
                      key={contact.id}
                      className="flex items-center gap-3 px-2.5 py-2.5 rounded-2xl hover:bg-[var(--shush-surface)]/80 transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          hapticTick(8);
                          onClose();
                          onOpenChat(contact.id);
                        }}
                        className="flex items-center gap-3 flex-1 min-w-0 text-left"
                      >
                        <div className="relative shrink-0">
                          <div
                            className={`w-11 h-11 rounded-full overflow-hidden flex items-center justify-center text-sm font-display font-semibold ${contact.accentTone}`}
                          >
                            {contact.avatarUrl ? (
                              <img src={contact.avatarUrl} alt={name} className="w-full h-full object-cover" />
                            ) : (
                              contact.initials
                            )}
                          </div>
                          {contact.isOnline && (
                            <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-400 border-2 border-[var(--shush-bg)]" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-semibold truncate flex items-center gap-1.5">
                            <span>{name}</span>
                            {contact.statusEmoji && <span className="text-xs">{contact.statusEmoji}</span>}
                          </div>
                          <div className="text-xs text-[var(--shush-muted)] truncate">
                            {contact.bio ? contact.bio : contact.handle}
                          </div>
                        </div>
                      </button>

                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            hapticTick(8);
                            onClose();
                            onStartCall(contact.id, 'voice');
                          }}
                          aria-label={`Voice call ${name}`}
                          className="w-10 h-10 rounded-full flex items-center justify-center text-[var(--shush-muted)] hover:text-[var(--shush-accent)] active:scale-90 transition-transform"
                        >
                          <ShushPhoneIcon className="w-[18px] h-[18px]" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            hapticTick(8);
                            onClose();
                            onStartCall(contact.id, 'video');
                          }}
                          aria-label={`Video call ${name}`}
                          className="w-10 h-10 rounded-full flex items-center justify-center text-[var(--shush-muted)] hover:text-[var(--shush-accent)] active:scale-90 transition-transform"
                        >
                          <ShushVideoIcon className="w-[18px] h-[18px]" />
                        </button>
                        {onPinShortcut && (
                          <button
                            type="button"
                            onClick={() => {
                              hapticTick(8);
                              onPinShortcut(contact);
                            }}
                            aria-label={`Pin ${name} to home screen`}
                            title="Pin to Home Screen"
                            className="w-10 h-10 rounded-full flex items-center justify-center text-[var(--shush-muted)] hover:text-[var(--shush-accent)] active:scale-90 transition-transform"
                          >
                            <Pin className="w-[18px] h-[18px]" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>
    </motion.div>
  );
};
