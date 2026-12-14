import React, { useMemo, useRef, useState } from 'react';
import {
  BellOff,
  Check,
  CheckCheck,
  Clock,
  Copy,
  ExternalLink,
  Image as ImageIcon,
  MapPin,
  Search,
  Send,
  Timer,
  Type,
  User,
  X,
} from 'lucide-react';
import type {
  ChatFontSize,
  ChatMessage,
  ChatWallpaperId,
  Contact,
  DisappearingTimerSec,
  LocationData,
} from '../types/shush';
import { EMOJI_CATEGORIES } from '../data/emojis';
import { getContactDisplayName } from '../data/seedData';
import { Avatar } from './Avatar';
import { CHAT_WALLPAPERS, formatDisappearingLabel } from '../utils/richText';
import { hapticTick } from '../transport/transportClient';
import { useBackHandler } from '../utils/backNavigation';

/* ---------- 1. Message Info Sheet ---------- */
export const MessageInfoSheet: React.FC<{
  message: ChatMessage;
  peerName: string;
  onClose: () => void;
}> = ({ message, peerName, onClose }) => {
  useBackHandler(true, 92, onClose);
  const fmt = (ts?: number) =>
    ts
      ? new Date(ts).toLocaleString([], {
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        })
      : '—';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end justify-center"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-[var(--shush-surface)] border-t border-[var(--shush-border)] rounded-t-3xl px-4 pt-2 pb-[calc(1.25rem+env(safe-area-inset-bottom))]"
      >
        <div className="w-10 h-1 rounded-full bg-[var(--shush-muted)]/40 mx-auto mb-3" />
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-display font-bold text-[16px] text-[var(--shush-fg)]">
            Message Info
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 rounded-full hover:bg-[var(--shush-elevated)] text-[var(--shush-muted)] flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="rounded-2xl bg-[var(--shush-elevated)] p-3.5 mb-3 text-[13.5px] text-[var(--shush-fg)] line-clamp-3">
          {message.text || `[${message.type}]`}
        </div>

        <div className="space-y-2.5 text-[13px]">
          <div className="flex items-center justify-between py-1.5 border-b border-[var(--shush-border)]/60">
            <span className="text-[var(--shush-muted)] inline-flex items-center gap-2">
              <Check className="w-4 h-4" /> Sent
            </span>
            <span className="font-mono tabular-nums text-[var(--shush-fg)]">
              {fmt(message.timestamp)}
            </span>
          </div>
          {message.sender === 'me' && (
            <>
              <div className="flex items-center justify-between py-1.5 border-b border-[var(--shush-border)]/60">
                <span className="text-[var(--shush-muted)] inline-flex items-center gap-2">
                  <CheckCheck className="w-4 h-4" /> Delivered to {peerName}
                </span>
                <span className="font-mono tabular-nums text-[var(--shush-fg)]">
                  {message.deliveredAt
                    ? fmt(message.deliveredAt)
                    : message.status === 'delivered' || message.status === 'read'
                      ? 'Delivered'
                      : 'Pending'}
                </span>
              </div>
              <div className="flex items-center justify-between py-1.5 border-b border-[var(--shush-border)]/60">
                <span className="text-[var(--shush-muted)] inline-flex items-center gap-2">
                  <CheckCheck className="w-4 h-4 text-[var(--shush-secondary)]" /> Read by{' '}
                  {peerName}
                </span>
                <span className="font-mono tabular-nums text-[var(--shush-fg)]">
                  {message.readAt
                    ? fmt(message.readAt)
                    : message.status === 'read'
                      ? 'Read'
                      : 'Not yet'}
                </span>
              </div>
            </>
          )}
          {message.editedAt && (
            <div className="flex items-center justify-between py-1.5 border-b border-[var(--shush-border)]/60">
              <span className="text-[var(--shush-muted)]">Edited</span>
              <span className="font-mono tabular-nums text-[var(--shush-fg)]">
                {fmt(message.editedAt)}
              </span>
            </div>
          )}
          {message.expiresAt && (
            <div className="flex items-center justify-between py-1.5 border-b border-[var(--shush-border)]/60">
              <span className="text-[var(--shush-muted)] inline-flex items-center gap-2">
                <Timer className="w-4 h-4 text-amber-400" /> Disappears
              </span>
              <span className="font-mono tabular-nums text-[var(--shush-fg)]">
                {fmt(message.expiresAt)}
              </span>
            </div>
          )}
          {message.silent && (
            <div className="flex items-center justify-between py-1.5">
              <span className="text-[var(--shush-muted)] inline-flex items-center gap-2">
                <BellOff className="w-4 h-4" /> Delivery
              </span>
              <span className="text-[var(--shush-fg)]">Sent silently</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

/* ---------- 2. Selectable Text Modal (for partial copy / OTPs) ---------- */
export const SelectTextSheet: React.FC<{
  text: string;
  onCopyAll: () => void;
  onClose: () => void;
}> = ({ text, onCopyAll, onClose }) => {
  useBackHandler(true, 92, onClose);
  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-end justify-center"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-[var(--shush-surface)] border-t border-[var(--shush-border)] rounded-t-3xl px-4 pt-2 pb-[calc(1.25rem+env(safe-area-inset-bottom))]"
      >
        <div className="w-10 h-1 rounded-full bg-[var(--shush-muted)]/40 mx-auto mb-3" />
        <div className="flex items-center justify-between mb-2">
          <div>
            <h3 className="font-display font-bold text-[15.5px] text-[var(--shush-fg)]">
              Select Text
            </h3>
            <p className="text-[11.5px] text-[var(--shush-muted)]">
              Long-press any word or number below to select part of it
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 rounded-full hover:bg-[var(--shush-elevated)] text-[var(--shush-muted)] flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="rounded-2xl bg-[var(--shush-elevated)] border border-[var(--shush-border)] p-4 my-3 max-h-[45vh] overflow-y-auto select-text text-[15px] leading-relaxed text-[var(--shush-fg)] whitespace-pre-wrap break-words">
          {text}
        </div>

        <button
          type="button"
          onClick={() => {
            onCopyAll();
            onClose();
          }}
          className="w-full h-11 rounded-2xl shush-brand-gradient text-[var(--shush-accent-fg)] font-semibold text-[13.5px] flex items-center justify-center gap-2 active:scale-[0.98]"
        >
          <Copy className="w-4 h-4" />
          Copy All
        </button>
      </div>
    </div>
  );
};

/* ---------- 3. Full Emoji Reaction Picker Sheet ---------- */
export const EmojiReactionPickerSheet: React.FC<{
  onPick: (emoji: string) => void;
  onClose: () => void;
}> = ({ onPick, onClose }) => {
  const [query, setQuery] = useState('');
  useBackHandler(true, 95, onClose);

  const allItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    const flat = EMOJI_CATEGORIES.flatMap((c) => c.items);
    if (!q) return flat;
    return flat.filter((it) => it.keywords.toLowerCase().includes(q) || it.char.includes(q));
  }, [query]);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end justify-center"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md h-[62vh] bg-[var(--shush-surface)] border-t border-[var(--shush-border)] rounded-t-3xl flex flex-col pb-[env(safe-area-inset-bottom)] select-none"
      >
        <div className="w-10 h-1 rounded-full bg-[var(--shush-muted)]/40 mx-auto my-2.5 shrink-0" />
        <div className="px-4 pb-2.5 flex items-center gap-2 shrink-0">
          <div className="flex-1 h-10 rounded-xl bg-[var(--shush-elevated)] px-3 flex items-center gap-2">
            <Search className="w-4 h-4 text-[var(--shush-muted)]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search any emoji reaction..."
              className="w-full bg-transparent text-[13.5px] text-[var(--shush-fg)] placeholder:text-[var(--shush-muted)] outline-none"
            />
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 rounded-full hover:bg-[var(--shush-elevated)] text-[var(--shush-muted)] flex items-center justify-center shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto no-scrollbar px-3 pb-4 grid grid-cols-8 gap-1 content-start">
          {allItems.map((it, idx) => (
            <button
              key={`${it.char}-${idx}`}
              type="button"
              onClick={() => {
                hapticTick(8);
                onPick(it.char);
                onClose();
              }}
              className="h-11 rounded-xl text-[24px] flex items-center justify-center hover:bg-[var(--shush-elevated)] active:scale-90 transition-transform"
            >
              {it.char}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

/* ---------- 4. Reaction Details Sheet ---------- */
export const ReactionDetailsSheet: React.FC<{
  reactions: Record<string, string[]>;
  peerName: string;
  onToggleMyReaction: (emoji: string) => void;
  onClose: () => void;
}> = ({ reactions, peerName, onToggleMyReaction, onClose }) => {
  useBackHandler(true, 92, onClose);
  const rows = Object.entries(reactions).flatMap(([emoji, who]) =>
    who.map((actor) => ({ emoji, actor }))
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end justify-center"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-[var(--shush-surface)] border-t border-[var(--shush-border)] rounded-t-3xl px-4 pt-2 pb-[calc(1.25rem+env(safe-area-inset-bottom))]"
      >
        <div className="w-10 h-1 rounded-full bg-[var(--shush-muted)]/40 mx-auto mb-3" />
        <div className="flex items-center justify-between mb-2">
          <h3 className="font-display font-bold text-[15.5px] text-[var(--shush-fg)]">
            Reactions ({rows.length})
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 rounded-full hover:bg-[var(--shush-elevated)] text-[var(--shush-muted)] flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="space-y-1.5 max-h-[40vh] overflow-y-auto">
          {rows.map((r, i) => (
            <button
              key={`${r.emoji}-${r.actor}-${i}`}
              type="button"
              disabled={r.actor !== 'me'}
              onClick={() => {
                if (r.actor === 'me') {
                  onToggleMyReaction(r.emoji);
                  onClose();
                }
              }}
              className="w-full min-h-[48px] px-3 rounded-2xl bg-[var(--shush-elevated)]/70 flex items-center justify-between text-left disabled:opacity-90"
            >
              <div>
                <div className="text-[14px] font-semibold text-[var(--shush-fg)]">
                  {r.actor === 'me' ? 'You' : peerName}
                </div>
                {r.actor === 'me' && (
                  <div className="text-[11px] text-[var(--shush-muted)]">Tap to remove</div>
                )}
              </div>
              <span className="text-[22px]">{r.emoji}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

/* ---------- 5. Silent Send & Schedule Send Sheet ---------- */
export const SendOptionsSheet: React.FC<{
  onSendSilently: () => void;
  onSchedule: (scheduledFor: number) => void;
  onClose: () => void;
}> = ({ onSendSilently, onSchedule, onClose }) => {
  const [customTime, setCustomTime] = useState('');
  useBackHandler(true, 92, onClose);

  const tomorrow9am = () => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
    return d.getTime();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end justify-center"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-[var(--shush-surface)] border-t border-[var(--shush-border)] rounded-t-3xl px-4 pt-2 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-2.5"
      >
        <div className="w-10 h-1 rounded-full bg-[var(--shush-muted)]/40 mx-auto mb-1" />
        <h3 className="font-display font-bold text-[16px] text-[var(--shush-fg)] px-1">
          Send Options
        </h3>

        <button
          type="button"
          onClick={() => {
            hapticTick(10);
            onSendSilently();
            onClose();
          }}
          className="w-full min-h-[54px] px-3.5 rounded-2xl bg-[var(--shush-elevated)] flex items-center gap-3 text-left active:scale-[0.98]"
        >
          <BellOff className="w-5 h-5 text-[var(--shush-accent)] shrink-0" />
          <div>
            <div className="text-[14px] font-semibold text-[var(--shush-fg)]">Send without sound</div>
            <div className="text-[11.5px] text-[var(--shush-muted)]">
              Delivers quietly with no notification chime or vibration
            </div>
          </div>
        </button>

        <div className="pt-1">
          <div className="text-[11.5px] font-semibold text-[var(--shush-muted)] px-1 mb-2 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5" /> Schedule Message
          </div>
          <div className="grid grid-cols-3 gap-2">
            {[
              { label: 'In 15 min', ts: Date.now() + 15 * 60_000 },
              { label: 'In 1 hour', ts: Date.now() + 60 * 60_000 },
              { label: 'Tomorrow 9 AM', ts: tomorrow9am() },
            ].map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  hapticTick(10);
                  onSchedule(preset.ts);
                  onClose();
                }}
                className="h-11 px-2 rounded-xl bg-[var(--shush-elevated)] text-[12px] font-semibold text-[var(--shush-fg)] active:scale-95"
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="mt-2.5 flex items-center gap-2">
            <input
              type="datetime-local"
              value={customTime}
              onChange={(e) => setCustomTime(e.target.value)}
              className="flex-1 h-11 px-3 rounded-xl bg-[var(--shush-elevated)] border border-[var(--shush-border)] text-[13px] text-[var(--shush-fg)] outline-none"
            />
            <button
              type="button"
              disabled={!customTime || new Date(customTime).getTime() <= Date.now()}
              onClick={() => {
                const ts = new Date(customTime).getTime();
                if (Number.isFinite(ts) && ts > Date.now()) {
                  hapticTick(10);
                  onSchedule(ts);
                  onClose();
                }
              }}
              className="h-11 px-4 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] text-[13px] font-semibold disabled:opacity-40"
            >
              Set
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

/* ---------- 6. Share Contact Card Sheet ---------- */
export const ContactShareSheet: React.FC<{
  contacts: Contact[];
  excludeContactId: string;
  onShareContact: (contact: Contact) => void;
  onClose: () => void;
}> = ({ contacts, excludeContactId, onShareContact, onClose }) => {
  useBackHandler(true, 92, onClose);
  const shareable = contacts.filter((c) => c.id !== excludeContactId && !c.isSelfNotes);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end justify-center"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-[var(--shush-surface)] border-t border-[var(--shush-border)] rounded-t-3xl px-4 pt-2 pb-[calc(1.25rem+env(safe-area-inset-bottom))] max-h-[70vh] flex flex-col"
      >
        <div className="w-10 h-1 rounded-full bg-[var(--shush-muted)]/40 mx-auto mb-3 shrink-0" />
        <div className="flex items-center justify-between mb-3 shrink-0">
          <div className="flex items-center gap-2">
            <User className="w-5 h-5 text-[var(--shush-accent)]" />
            <h3 className="font-display font-bold text-[16px] text-[var(--shush-fg)]">
              Share Contact
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 rounded-full hover:bg-[var(--shush-elevated)] text-[var(--shush-muted)] flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto no-scrollbar space-y-1.5">
          {shareable.length === 0 ? (
            <p className="text-center text-xs text-[var(--shush-muted)] py-10">
              No other contacts to share yet.
            </p>
          ) : (
            shareable.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  hapticTick(10);
                  onShareContact(c);
                  onClose();
                }}
                className="w-full min-h-[58px] px-3 rounded-2xl hover:bg-[var(--shush-elevated)] flex items-center gap-3 text-left active:scale-[0.99]"
              >
                <Avatar
                  name={getContactDisplayName(c)}
                  initials={c.initials}
                  avatarUrl={c.avatarUrl}
                  accentTone={c.accentTone}
                  size="sm"
                />
                <div className="flex-1 min-w-0">
                  <div className="text-[14px] font-semibold text-[var(--shush-fg)] truncate">
                    {getContactDisplayName(c)}
                  </div>
                  <div className="text-[11.5px] font-mono text-[var(--shush-muted)] truncate">
                    {c.handle}
                  </div>
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

/* ---------- 7. Location Share Confirmation Sheet ---------- */
export const LocationShareSheet: React.FC<{
  contactName: string;
  onSendLocation: (loc: LocationData) => void;
  onClose: () => void;
}> = ({ contactName, onSendLocation, onClose }) => {
  const [loc, setLoc] = useState<LocationData | null>(null);
  const [label, setLabel] = useState('');
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  useBackHandler(true, 92, onClose);

  const fetchGps = () => {
    if (!navigator.geolocation) {
      setErr('Location is unavailable on this device.');
      return;
    }
    setLoading(true);
    setErr('');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLoading(false);
        setLoc({
          latitude: Number(pos.coords.latitude.toFixed(6)),
          longitude: Number(pos.coords.longitude.toFixed(6)),
          accuracyM: Math.round(pos.coords.accuracy || 0),
        });
      },
      () => {
        setLoading(false);
        setErr('Location permission denied or GPS timed out.');
      },
      { enableHighAccuracy: true, timeout: 10_000 }
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end justify-center"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-[var(--shush-surface)] border-t border-[var(--shush-border)] rounded-t-3xl px-4 pt-2 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-3"
      >
        <div className="w-10 h-1 rounded-full bg-[var(--shush-muted)]/40 mx-auto" />
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <MapPin className="w-5 h-5 text-[var(--shush-accent)]" />
            <h3 className="font-display font-bold text-[16px] text-[var(--shush-fg)]">
              Share Location
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 rounded-full hover:bg-[var(--shush-elevated)] text-[var(--shush-muted)] flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="text-[12.5px] text-[var(--shush-muted)] leading-relaxed">
          Sent end-to-end encrypted only to {contactName}. Shush never tracks your location in the
          background.
        </p>

        {!loc ? (
          <button
            type="button"
            onClick={fetchGps}
            disabled={loading}
            className="w-full h-12 rounded-2xl bg-[var(--shush-elevated)] text-[var(--shush-fg)] font-semibold text-[13.5px] flex items-center justify-center gap-2 active:scale-[0.98]"
          >
            <MapPin className="w-4 h-4 text-[var(--shush-accent)]" />
            {loading ? 'Getting GPS coordinates…' : 'Get My Current Location'}
          </button>
        ) : (
          <div className="space-y-2.5">
            <div className="rounded-2xl bg-[var(--shush-elevated)] border border-[var(--shush-border)] p-3.5">
              <div className="text-[12px] text-[var(--shush-muted)] mb-1">Current Coordinates</div>
              <div className="font-mono text-[14px] font-semibold text-[var(--shush-fg)] tabular-nums">
                {loc.latitude.toFixed(5)}, {loc.longitude.toFixed(5)}
              </div>
              {loc.accuracyM ? (
                <div className="text-[11px] text-[var(--shush-muted)] mt-0.5">
                  Accuracy ±{loc.accuracyM}m
                </div>
              ) : null}
            </div>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Optional place label (e.g., Main entrance)"
              className="w-full h-11 px-3.5 rounded-2xl bg-[var(--shush-elevated)] border border-[var(--shush-border)] text-[13.5px] text-[var(--shush-fg)] placeholder:text-[var(--shush-muted)] outline-none"
            />
            <button
              type="button"
              onClick={() => {
                hapticTick(12);
                onSendLocation({ ...loc, label: label.trim() || undefined });
                onClose();
              }}
              className="w-full h-12 rounded-2xl shush-brand-gradient text-[var(--shush-accent-fg)] font-display font-semibold text-[14px] flex items-center justify-center gap-2 active:scale-[0.98]"
            >
              <Send className="w-4 h-4" />
              Send Encrypted Location
            </button>
          </div>
        )}
        {err && <p className="text-xs text-rose-400">{err}</p>}
      </div>
    </div>
  );
};

/* ---------- 8. Android-Native Link Action Sheet (no abrupt web popups) ---------- */
export const LinkActionSheet: React.FC<{
  url: string;
  onCopy: (url: string) => void;
  onClose: () => void;
}> = ({ url, onCopy, onClose }) => {
  useBackHandler(true, 95, onClose);
  const safeHref = /^https?:\/\//i.test(url) ? url : `https://${url}`;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end justify-center"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-[var(--shush-surface)] border-t border-[var(--shush-border)] rounded-t-3xl px-4 pt-2 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-3"
      >
        <div className="w-10 h-1 rounded-full bg-[var(--shush-muted)]/40 mx-auto" />
        <div className="space-y-1">
          <div className="text-[12px] font-semibold text-[var(--shush-muted)]">External Link</div>
          <div className="text-[13.5px] font-mono text-[var(--shush-fg)] break-all bg-[var(--shush-elevated)] rounded-xl p-3">
            {safeHref}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => {
              onCopy(safeHref);
              onClose();
            }}
            className="h-12 rounded-2xl bg-[var(--shush-elevated)] text-[var(--shush-fg)] font-semibold text-[13.5px] flex items-center justify-center gap-2 active:scale-95"
          >
            <Copy className="w-4 h-4" />
            Copy Link
          </button>
          <a
            href={safeHref}
            rel="noopener noreferrer"
            onClick={onClose}
            className="h-12 rounded-2xl shush-brand-gradient text-[var(--shush-accent-fg)] font-semibold text-[13.5px] flex items-center justify-center gap-2 active:scale-95"
          >
            <ExternalLink className="w-4 h-4" />
            Open Link
          </a>
        </div>
      </div>
    </div>
  );
};

/* ---------- 9. Chat Appearance & Disappearing Messages Sheet ---------- */
export const ChatAppearanceSheet: React.FC<{
  wallpaper: ChatWallpaperId;
  fontSize: ChatFontSize;
  disappearingTimerSec: DisappearingTimerSec;
  isSelfNotes?: boolean;
  onChangeWallpaper: (wp: ChatWallpaperId, customUrl?: string) => void;
  onChangeFontSize: (sz: ChatFontSize) => void;
  onChangeDisappearing: (sec: DisappearingTimerSec) => void;
  onClose: () => void;
}> = ({
  wallpaper,
  fontSize,
  disappearingTimerSec,
  isSelfNotes,
  onChangeWallpaper,
  onChangeFontSize,
  onChangeDisappearing,
  onClose,
}) => {
  const customInputRef = useRef<HTMLInputElement | null>(null);
  useBackHandler(true, 93, onClose);

  const timers: DisappearingTimerSec[] = [0, 300, 3600, 86400, 604800];
  const fontSizes: { id: ChatFontSize; label: string }[] = [
    { id: 'sm', label: 'Small' },
    { id: 'md', label: 'Medium' },
    { id: 'lg', label: 'Large' },
  ];

  const handleCustomPhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        hapticTick(10);
        onChangeWallpaper('custom', reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end justify-center"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-[var(--shush-surface)] border-t border-[var(--shush-border)] rounded-t-3xl px-4 pt-2 pb-[calc(1.25rem+env(safe-area-inset-bottom))] max-h-[85vh] overflow-y-auto no-scrollbar space-y-5"
      >
        <div className="w-10 h-1 rounded-full bg-[var(--shush-muted)]/40 mx-auto" />
        <div className="flex items-center justify-between">
          <h3 className="font-display font-bold text-[16px] text-[var(--shush-fg)]">
            Chat Wallpaper, Text &amp; Timer
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 rounded-full hover:bg-[var(--shush-elevated)] text-[var(--shush-muted)] flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Disappearing Messages */}
        {!isSelfNotes && (
          <div>
            <div className="text-[12px] font-semibold text-[var(--shush-muted)] mb-2 flex items-center gap-1.5">
              <Timer className="w-4 h-4 text-[var(--shush-accent)]" /> Disappearing Messages
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {timers.map((sec) => {
                const active = disappearingTimerSec === sec;
                return (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => {
                      hapticTick(8);
                      onChangeDisappearing(sec);
                    }}
                    className={`h-10 rounded-xl text-[11.5px] font-semibold transition-all ${
                      active
                        ? 'bg-[var(--shush-accent)] text-[var(--shush-accent-fg)]'
                        : 'bg-[var(--shush-elevated)] text-[var(--shush-fg)]'
                    }`}
                  >
                    {formatDisappearingLabel(sec)}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Font Size */}
        <div>
          <div className="text-[12px] font-semibold text-[var(--shush-muted)] mb-2 flex items-center gap-1.5">
            <Type className="w-4 h-4 text-[var(--shush-accent)]" /> Message Text Size
          </div>
          <div className="grid grid-cols-3 gap-2">
            {fontSizes.map((fs) => (
              <button
                key={fs.id}
                type="button"
                onClick={() => {
                  hapticTick(6);
                  onChangeFontSize(fs.id);
                }}
                className={`h-11 rounded-xl font-semibold transition-all ${
                  fontSize === fs.id
                    ? 'bg-[var(--shush-accent)] text-[var(--shush-accent-fg)]'
                    : 'bg-[var(--shush-elevated)] text-[var(--shush-fg)]'
                } ${fs.id === 'sm' ? 'text-[12px]' : fs.id === 'lg' ? 'text-[15px]' : 'text-[13.5px]'}`}
              >
                {fs.label}
              </button>
            ))}
          </div>
        </div>

        {/* Chat Wallpaper */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <span className="text-[12px] font-semibold text-[var(--shush-muted)] flex items-center gap-1.5">
              <ImageIcon className="w-4 h-4 text-[var(--shush-accent)]" /> Chat Wallpaper
            </span>
            <button
              type="button"
              onClick={() => customInputRef.current?.click()}
              className="text-[12px] font-semibold text-[var(--shush-accent)]"
            >
              Choose Photo
            </button>
            <input
              ref={customInputRef}
              type="file"
              accept="image/*"
              onChange={handleCustomPhoto}
              className="hidden"
            />
          </div>
          <div className="grid grid-cols-3 gap-2">
            {CHAT_WALLPAPERS.map((wp) => {
              const active = wallpaper === wp.id;
              return (
                <button
                  key={wp.id}
                  type="button"
                  onClick={() => {
                    hapticTick(8);
                    onChangeWallpaper(wp.id);
                  }}
                  className={`h-20 rounded-2xl border-2 relative overflow-hidden flex items-end p-2 text-left transition-all ${
                    active ? 'border-[var(--shush-accent)] scale-[1.02]' : 'border-[var(--shush-border)]'
                  }`}
                  style={{ background: wp.previewBg }}
                >
                  <span className="text-[11px] font-semibold text-white drop-shadow">
                    {wp.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
