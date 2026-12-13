import React, { useState } from 'react';
import { Ban, Check, Copy, Eraser, Pencil, UserMinus, X } from 'lucide-react';
import type { Contact } from '../types/shush';
import { getContactDisplayName } from '../data/seedData';
import { hapticTick } from '../transport/transportClient';

interface ProfilePreviewModalProps {
  contact: Contact;
  onSaveNickname?: (contactId: string, nickname: string) => void;
  onClearConversation?: (contactId: string, forEveryone: boolean) => void;
  onBlockContact?: (contactId: string) => void;
  onRemoveContact?: (contactId: string) => void;
  onClose: () => void;
}

export const ProfilePreviewModal: React.FC<ProfilePreviewModalProps> = ({
  contact,
  onSaveNickname,
  onClearConversation,
  onBlockContact,
  onRemoveContact,
  onClose,
}) => {
  const [copied, setCopied] = useState(false);
  const [editingNick, setEditingNick] = useState(false);
  const [nickInput, setNickInput] = useState(contact.nickname || '');
  const [confirmAction, setConfirmAction] = useState<'clear' | 'block' | 'remove' | null>(null);

  const shownName = getContactDisplayName(contact);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(contact.handle);
      hapticTick(10);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore
    }
  };

  const handleSaveNick = () => {
    onSaveNickname?.(contact.id, nickInput.trim());
    hapticTick(10);
    setEditingNick(false);
  };

  return (
    <div
      className="absolute inset-0 z-50 bg-black/90 backdrop-blur-md flex flex-col items-center justify-center px-5 pt-[calc(1.25rem+env(safe-area-inset-top))] pb-[calc(1.25rem+env(safe-area-inset-bottom))] overflow-y-auto no-scrollbar"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[340px] flex flex-col items-center gap-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="w-full flex justify-end">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close profile preview"
            className="w-11 h-11 rounded-full bg-white/10 text-white flex items-center justify-center active:scale-95 transition-transform"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Fullscreen Crisp Avatar Preview */}
        <div className="w-56 h-56 rounded-full overflow-hidden border-2 border-white/15 shadow-2xl flex items-center justify-center bg-[#122130]">
          {contact.avatarUrl ? (
            <img
              src={contact.avatarUrl}
              alt={shownName}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className={`w-full h-full flex items-center justify-center text-6xl font-bold ${contact.accentTone}`}>
              {contact.initials}
            </div>
          )}
        </div>

        <div className="w-full text-center space-y-1">
          <h3 className="text-[22px] font-display font-bold text-white">{shownName}</h3>
          {contact.nickname && contact.nickname.trim() !== contact.displayName && (
            <p className="text-[12px] text-white/60">Profile name: {contact.displayName}</p>
          )}
          <div className="flex items-center justify-center gap-2 pt-1">
            <span className="text-[13px] font-mono text-white/75">{contact.handle}</span>
            <button
              type="button"
              onClick={() => void handleCopy()}
              aria-label="Copy handle"
              className="w-9 h-9 rounded-xl bg-white/10 text-white flex items-center justify-center active:scale-95 transition-transform"
            >
              {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {onSaveNickname && (
          <div className="w-full">
            {editingNick ? (
              <div className="flex items-center gap-2 bg-white/10 p-2 rounded-2xl">
                <input
                  type="text"
                  value={nickInput}
                  onChange={(e) => setNickInput(e.target.value)}
                  maxLength={32}
                  placeholder="Private nickname (only you see this)"
                  autoFocus
                  className="flex-1 h-10 bg-transparent px-2 text-[13px] text-white placeholder:text-white/50 outline-none"
                />
                <button
                  type="button"
                  onClick={handleSaveNick}
                  className="h-10 px-3.5 rounded-xl bg-[var(--shush-accent)] text-white text-[12px] font-semibold"
                >
                  Save
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setEditingNick(true)}
                className="w-full h-11 rounded-2xl bg-white/10 text-white text-[13px] font-medium flex items-center justify-center gap-2 active:scale-[0.98] transition-transform"
              >
                <Pencil className="w-4 h-4" />
                {contact.nickname ? 'Edit Nickname' : 'Set a Private Nickname'}
              </button>
            )}
          </div>
        )}

        {(onClearConversation || onBlockContact || onRemoveContact) && (
          <div className="w-full pt-1 space-y-2">
            {confirmAction === 'clear' ? (
              <div className="w-full rounded-2xl bg-amber-500/15 border border-amber-500/35 p-3.5 space-y-2.5 text-center">
                <p className="text-[12px] text-amber-100 leading-snug">
                  Clear entire conversation with <span className="font-semibold text-white">{shownName}</span>?
                </p>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setConfirmAction(null)}
                    className="h-9 rounded-xl bg-white/10 text-white text-[11px] font-semibold active:scale-95 transition-transform"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      hapticTick(12);
                      onClearConversation?.(contact.id, false);
                      onClose();
                    }}
                    className="h-9 rounded-xl bg-white/15 text-white text-[11px] font-semibold active:scale-95 transition-transform"
                  >
                    For Me
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      hapticTick([12, 24]);
                      onClearConversation?.(contact.id, true);
                      onClose();
                    }}
                    className="h-9 rounded-xl bg-amber-500 text-slate-950 text-[11px] font-semibold active:scale-95 transition-transform"
                  >
                    For Both
                  </button>
                </div>
              </div>
            ) : confirmAction === 'block' ? (
              <div className="w-full rounded-2xl bg-rose-500/15 border border-rose-500/35 p-3.5 space-y-2.5 text-center">
                <p className="text-[12px] text-rose-100 leading-snug">
                  Block <span className="font-semibold text-white">{shownName}</span>? They won&apos;t be able to message or call you. You can unblock anytime in Settings.
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmAction(null)}
                    className="h-10 rounded-xl bg-white/10 text-white text-[12px] font-semibold active:scale-95 transition-transform"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      hapticTick([15, 30]);
                      onBlockContact?.(contact.id);
                      onClose();
                    }}
                    className="h-10 rounded-xl bg-rose-500 text-white text-[12px] font-semibold active:scale-95 transition-transform"
                  >
                    Block User
                  </button>
                </div>
              </div>
            ) : confirmAction === 'remove' ? (
              <div className="w-full rounded-2xl bg-rose-500/15 border border-rose-500/35 p-3.5 space-y-2.5 text-center">
                <p className="text-[12px] text-rose-100 leading-snug">
                  Remove <span className="font-semibold text-white">{shownName}</span>? This deletes your chat history and removes the connection on both devices.
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmAction(null)}
                    className="h-10 rounded-xl bg-white/10 text-white text-[12px] font-semibold active:scale-95 transition-transform"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      hapticTick([15, 30]);
                      onRemoveContact?.(contact.id);
                      onClose();
                    }}
                    className="h-10 rounded-xl bg-rose-500 text-white text-[12px] font-semibold active:scale-95 transition-transform"
                  >
                    Remove Friend
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                {onClearConversation && (
                  <button
                    type="button"
                    onClick={() => {
                      hapticTick(8);
                      setConfirmAction('clear');
                    }}
                    className="w-full h-11 rounded-2xl bg-white/10 text-white text-[13px] font-medium flex items-center justify-center gap-2 active:scale-[0.98] transition-transform"
                  >
                    <Eraser className="w-4 h-4 text-amber-300" />
                    Clear Conversation
                  </button>
                )}
                <div className="grid grid-cols-2 gap-2">
                  {onBlockContact && (
                    <button
                      type="button"
                      onClick={() => {
                        hapticTick(8);
                        setConfirmAction('block');
                      }}
                      className="h-11 rounded-2xl bg-rose-500/12 border border-rose-500/25 text-rose-300 text-[13px] font-semibold flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform"
                    >
                      <Ban className="w-4 h-4" />
                      Block
                    </button>
                  )}
                  {onRemoveContact && (
                    <button
                      type="button"
                      onClick={() => {
                        hapticTick(8);
                        setConfirmAction('remove');
                      }}
                      className={`h-11 rounded-2xl bg-rose-500/15 border border-rose-500/25 text-rose-300 text-[13px] font-semibold flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform ${
                        !onBlockContact ? 'col-span-2' : ''
                      }`}
                    >
                      <UserMinus className="w-4 h-4" />
                      Remove
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
