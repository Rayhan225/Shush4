import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowLeft, Search, Star, X, MessageSquare, Image as ImageIcon, Mic, FileText, MapPin, BarChart2 } from 'lucide-react';
import type { ChatMessage, Contact } from '../types/shush';
import { getContactDisplayName } from '../data/seedData';
import { useBackHandler } from '../utils/backNavigation';
import { hapticTick } from '../transport/transportClient';

interface GlobalStarredModalProps {
  contacts: Contact[];
  messages: Record<string, ChatMessage[]>;
  onOpenChat: (contactId: string, focusMessageId?: string) => void;
  onUnstarMessage: (contactId: string, messageId: string) => void;
  onClose: () => void;
}

function formatDateLabel(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export const GlobalStarredModal: React.FC<GlobalStarredModalProps> = ({
  contacts,
  messages,
  onOpenChat,
  onUnstarMessage,
  onClose,
}) => {
  const [query, setQuery] = useState('');

  useBackHandler(true, 80, onClose);

  const contactById = useMemo(() => {
    const map = new Map<string, Contact>();
    for (const c of contacts) map.set(c.id, c);
    return map;
  }, [contacts]);

  const starredEntries = useMemo(() => {
    const list: { contactId: string; contact?: Contact; message: ChatMessage }[] = [];
    for (const [contactId, msgs] of Object.entries(messages)) {
      for (const m of msgs || []) {
        if (m.starred) {
          list.push({ contactId, contact: contactById.get(contactId), message: m });
        }
      }
    }
    list.sort((a, b) => b.message.timestamp - a.message.timestamp);
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter(({ contact, message }) => {
      const name = getContactDisplayName(contact).toLowerCase();
      return (
        name.includes(q) ||
        message.text.toLowerCase().includes(q) ||
        (message.attachment?.fileName || '').toLowerCase().includes(q) ||
        (message.poll?.question || '').toLowerCase().includes(q)
      );
    });
  }, [messages, contactById, query]);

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
          className="w-11 h-11 rounded-full flex items-center justify-center text-[var(--shush-fg)] active:scale-95 transition-transform"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div className="flex-1 min-w-0">
          <h2 className="text-lg font-display font-bold tracking-tight">Starred Messages</h2>
          <p className="text-xs text-[var(--shush-muted)]">
            {starredEntries.length} saved across all chats
          </p>
        </div>
      </header>

      <div className="px-4 py-2.5 shrink-0">
        <div className="relative">
          <Search className="w-4 h-4 text-[var(--shush-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search starred messages"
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

      <div className="flex-1 overflow-y-auto no-scrollbar px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] space-y-2.5">
        {starredEntries.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center px-6">
            <div className="w-14 h-14 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] flex items-center justify-center text-[var(--shush-muted)] mb-3">
              <Star className="w-6 h-6" />
            </div>
            <p className="text-sm font-semibold">No starred messages yet</p>
            <p className="text-xs text-[var(--shush-muted)] mt-1 max-w-[240px]">
              Long-press any message in a chat and tap Star to keep important details right here.
            </p>
          </div>
        ) : (
          starredEntries.map(({ contactId, contact, message }) => {
            const chatName = contact?.isSelfNotes ? 'Saved Messages' : getContactDisplayName(contact);
            const senderLabel = message.sender === 'me' ? 'You' : chatName;
            return (
              <div
                key={`${contactId}-${message.id}`}
                className="rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] p-3.5 transition-colors"
              >
                <div className="flex items-center justify-between gap-2 mb-2">
                  <button
                    type="button"
                    onClick={() => {
                      hapticTick(8);
                      onClose();
                      onOpenChat(contactId, message.id);
                    }}
                    className="flex items-center gap-2 min-w-0 text-left flex-1"
                  >
                    <div
                      className={`w-7 h-7 rounded-full overflow-hidden flex items-center justify-center text-[11px] font-bold shrink-0 ${
                        contact?.accentTone || 'bg-[var(--shush-elevated)] text-[var(--shush-fg)]'
                      }`}
                    >
                      {contact?.avatarUrl ? (
                        <img src={contact.avatarUrl} alt={chatName} className="w-full h-full object-cover" />
                      ) : (
                        contact?.initials || 'S'
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">
                        {senderLabel}
                        {message.sender === 'me' && !contact?.isSelfNotes && (
                          <span className="text-[var(--shush-muted)] font-normal"> → {chatName}</span>
                        )}
                      </div>
                      <div className="text-[11px] text-[var(--shush-muted)]">
                        {formatDateLabel(message.timestamp)}
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      hapticTick(8);
                      onUnstarMessage(contactId, message.id);
                    }}
                    aria-label="Remove star"
                    className="w-9 h-9 rounded-full flex items-center justify-center text-amber-400 active:scale-90 transition-transform shrink-0"
                  >
                    <Star className="w-4 h-4 fill-current" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    hapticTick(8);
                    onClose();
                    onOpenChat(contactId, message.id);
                  }}
                  className="w-full text-left"
                >
                  {message.type === 'image' && message.attachment?.lightDataUrl && (
                    <img
                      src={message.attachment.lightDataUrl}
                      alt={message.attachment.fileName}
                      className="w-full max-h-40 object-cover rounded-xl mb-2"
                    />
                  )}
                  <div className="flex items-start gap-2 text-sm text-[var(--shush-fg)]">
                    {message.type === 'voice' && <Mic className="w-4 h-4 text-[var(--shush-accent)] mt-0.5 shrink-0" />}
                    {message.type === 'image' && !message.attachment?.lightDataUrl && (
                      <ImageIcon className="w-4 h-4 text-[var(--shush-accent)] mt-0.5 shrink-0" />
                    )}
                    {message.type === 'file' && <FileText className="w-4 h-4 text-[var(--shush-accent)] mt-0.5 shrink-0" />}
                    {message.type === 'location' && <MapPin className="w-4 h-4 text-[var(--shush-accent)] mt-0.5 shrink-0" />}
                    {message.type === 'poll' && <BarChart2 className="w-4 h-4 text-[var(--shush-accent)] mt-0.5 shrink-0" />}
                    {message.type === 'text' && <MessageSquare className="w-4 h-4 text-[var(--shush-muted)] mt-0.5 shrink-0" />}
                    <span className="line-clamp-3 break-words">
                      {message.type === 'poll'
                        ? `Poll: ${message.poll?.question || message.text}`
                        : message.type === 'file'
                          ? message.attachment?.fileName || message.text
                          : message.type === 'voice'
                            ? `Voice note (${message.voiceNote?.durationSec || 0}s)${message.voiceNote?.transcript ? ` — ${message.voiceNote.transcript}` : ''}`
                            : message.text || message.type}
                    </span>
                  </div>
                </button>
              </div>
            );
          })
        )}
      </div>
    </motion.div>
  );
};
