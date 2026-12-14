import React, { useState } from 'react';
import { BarChart3, Plus, Send, Trash2, X } from 'lucide-react';
import type { PollData } from '../types/shush';
import { hapticTick } from '../transport/transportClient';
import { useBackHandler } from '../utils/backNavigation';

interface PollCreatorModalProps {
  onCreatePoll: (poll: PollData) => void;
  onClose: () => void;
}

export const PollCreatorModal: React.FC<PollCreatorModalProps> = ({
  onCreatePoll,
  onClose,
}) => {
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState<string[]>(['', '']);
  const [allowMultiple, setAllowMultiple] = useState(false);

  useBackHandler(true, 92, onClose);

  const validOptions = options.map((o) => o.trim()).filter(Boolean);
  const canCreate = question.trim().length > 0 && validOptions.length >= 2;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canCreate) return;
    hapticTick(12);
    onCreatePoll({
      question: question.trim(),
      allowMultiple,
      options: validOptions.map((text, idx) => ({
        id: `opt-${idx + 1}-${Date.now().toString(36)}`,
        text,
        voterIds: [],
      })),
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-end justify-center"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-[var(--shush-surface)] border-t border-[var(--shush-border)] rounded-t-3xl px-4 pt-2 pb-[calc(1.25rem+env(safe-area-inset-bottom))] max-h-[86vh] flex flex-col"
      >
        <div className="w-10 h-1 rounded-full bg-[var(--shush-muted)]/40 mx-auto mb-3 shrink-0" />

        <div className="flex items-center justify-between mb-3 shrink-0">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-[var(--shush-accent)]" />
            <h3 className="font-display font-bold text-[16px] text-[var(--shush-fg)]">
              Create Poll
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close poll creator"
            className="w-10 h-10 rounded-full hover:bg-[var(--shush-elevated)] text-[var(--shush-muted)] flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto no-scrollbar space-y-3 pb-3">
          <div>
            <label className="block text-[11.5px] font-semibold text-[var(--shush-muted)] mb-1.5">
              Question
            </label>
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              maxLength={140}
              placeholder="Ask a question..."
              autoFocus
              className="w-full h-11 px-3.5 rounded-2xl bg-[var(--shush-elevated)] border border-[var(--shush-border)] text-[14px] text-[var(--shush-fg)] placeholder:text-[var(--shush-muted)] focus:outline-none focus:border-[var(--shush-accent)]/60"
            />
          </div>

          <div className="space-y-2">
            <label className="block text-[11.5px] font-semibold text-[var(--shush-muted)]">
              Options
            </label>
            {options.map((opt, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  type="text"
                  value={opt}
                  onChange={(e) =>
                    setOptions((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))
                  }
                  maxLength={80}
                  placeholder={`Option ${idx + 1}`}
                  className="flex-1 h-11 px-3.5 rounded-2xl bg-[var(--shush-elevated)] border border-[var(--shush-border)] text-[14px] text-[var(--shush-fg)] placeholder:text-[var(--shush-muted)] focus:outline-none focus:border-[var(--shush-accent)]/60"
                />
                {options.length > 2 && (
                  <button
                    type="button"
                    onClick={() => setOptions((prev) => prev.filter((_, i) => i !== idx))}
                    aria-label="Remove option"
                    className="w-10 h-10 rounded-xl bg-[var(--shush-elevated)] text-rose-400 flex items-center justify-center shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}

            {options.length < 6 && (
              <button
                type="button"
                onClick={() => {
                  hapticTick(6);
                  setOptions((prev) => [...prev, '']);
                }}
                className="w-full h-10 rounded-2xl border border-dashed border-[var(--shush-border)] text-[13px] font-semibold text-[var(--shush-accent)] flex items-center justify-center gap-1.5 active:scale-[0.98]"
              >
                <Plus className="w-4 h-4" />
                Add Option
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              hapticTick(6);
              setAllowMultiple((v) => !v);
            }}
            className="w-full min-h-[48px] px-3.5 rounded-2xl bg-[var(--shush-elevated)] flex items-center justify-between"
          >
            <span className="text-[13.5px] font-medium text-[var(--shush-fg)]">
              Allow multiple answers
            </span>
            <span
              className={`w-11 h-6 rounded-full p-0.5 transition-colors flex items-center ${
                allowMultiple ? 'bg-[var(--shush-accent)] justify-end' : 'bg-white/15 justify-start'
              }`}
            >
              <span className="w-5 h-5 rounded-full bg-white block shadow-sm" />
            </span>
          </button>
        </div>

        <button
          type="submit"
          disabled={!canCreate}
          className="w-full h-12 rounded-2xl shush-brand-gradient text-[var(--shush-accent-fg)] font-display font-semibold text-[14px] flex items-center justify-center gap-2 disabled:opacity-40 active:scale-[0.98] transition-transform shrink-0"
        >
          <Send className="w-4 h-4" />
          Send Poll
        </button>
      </form>
    </div>
  );
};
