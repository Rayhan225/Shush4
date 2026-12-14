import React, { useMemo, useState } from 'react';
import {
  FileText,
  Image as ImageIcon,
  Link2,
  Mic,
  Star,
  X,
  ArrowUpRight,
} from 'lucide-react';
import type { ChatMessage } from '../types/shush';
import { extractLinksFromText, getUrlHostname } from '../utils/richText';
import { formatBytes, formatDuration } from '../storage/mediaStore';
import { useBackHandler } from '../utils/backNavigation';

type HubTab = 'media' | 'files' | 'voice' | 'links' | 'starred';

interface SharedMediaSheetProps {
  title: string;
  messages: ChatMessage[];
  initialTab?: HubTab;
  onJumpToMessage: (messageId: string) => void;
  onOpenPhoto: (messageId: string) => void;
  onOpenFile: (message: ChatMessage) => void;
  onOpenLink: (url: string) => void;
  onClose: () => void;
}

export const SharedMediaSheet: React.FC<SharedMediaSheetProps> = ({
  title,
  messages,
  initialTab = 'media',
  onJumpToMessage,
  onOpenPhoto,
  onOpenFile,
  onOpenLink,
  onClose,
}) => {
  const [tab, setTab] = useState<HubTab>(initialTab);
  useBackHandler(true, 93, onClose);

  const mediaMessages = useMemo(
    () =>
      messages
        .filter(
          (m) =>
            (m.type === 'image' || m.type === 'sketch' || m.type === 'video-note') &&
            !m.viewOnce
        )
        .slice()
        .reverse(),
    [messages]
  );

  const fileMessages = useMemo(
    () => messages.filter((m) => m.type === 'file').slice().reverse(),
    [messages]
  );

  const voiceMessages = useMemo(
    () => messages.filter((m) => m.type === 'voice').slice().reverse(),
    [messages]
  );

  const linkItems = useMemo(() => {
    const out: { url: string; host: string; messageId: string; timestamp: number; text: string }[] =
      [];
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (!m.text) continue;
      const urls = extractLinksFromText(m.text);
      for (const url of urls) {
        out.push({
          url,
          host: getUrlHostname(url),
          messageId: m.id,
          timestamp: m.timestamp,
          text: m.text,
        });
      }
    }
    return out;
  }, [messages]);

  const starredMessages = useMemo(
    () => messages.filter((m) => m.starred).slice().reverse(),
    [messages]
  );

  const tabs: { id: HubTab; label: string; count: number }[] = [
    { id: 'media', label: 'Media', count: mediaMessages.length },
    { id: 'files', label: 'Files', count: fileMessages.length },
    { id: 'voice', label: 'Voice', count: voiceMessages.length },
    { id: 'links', label: 'Links', count: linkItems.length },
    { id: 'starred', label: 'Starred', count: starredMessages.length },
  ];

  const formatDate = (ts: number) =>
    new Date(ts).toLocaleDateString([], { month: 'short', day: 'numeric' });

  return (
    <div className="fixed inset-0 z-50 bg-[var(--shush-bg)] flex flex-col select-none">
      {/* Header */}
      <div className="shrink-0 px-3 pt-[calc(0.65rem+env(safe-area-inset-top))] pb-2 border-b border-[var(--shush-border)] flex items-center justify-between gap-2 bg-[var(--shush-surface)]">
        <div className="min-w-0 pl-1">
          <h3 className="font-display font-bold text-[16px] text-[var(--shush-fg)] truncate">
            {title}
          </h3>
          <p className="text-[11.5px] text-[var(--shush-muted)]">
            Shared media, files, voice notes &amp; links
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close shared media"
          className="w-11 h-11 rounded-full hover:bg-[var(--shush-elevated)] text-[var(--shush-fg)] flex items-center justify-center shrink-0"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Segmented Tabs */}
      <div className="shrink-0 px-3 py-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar border-b border-[var(--shush-border)] bg-[var(--shush-surface)]/70">
        {tabs.map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`h-9 px-3.5 rounded-xl text-[12.5px] font-semibold shrink-0 inline-flex items-center gap-1.5 transition-colors ${
                active
                  ? 'bg-[var(--shush-accent-soft)] text-[var(--shush-accent)]'
                  : 'text-[var(--shush-muted)] hover:text-[var(--shush-fg)]'
              }`}
            >
              <span>{t.label}</span>
              <span className="text-[11px] font-mono tabular-nums opacity-75">{t.count}</span>
            </button>
          );
        })}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto no-scrollbar p-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
        {tab === 'media' && (
          mediaMessages.length === 0 ? (
            <div className="py-16 text-center text-[var(--shush-muted)]">
              <ImageIcon className="w-8 h-8 mx-auto mb-2 opacity-50" />
              <p className="text-sm font-medium text-[var(--shush-fg)]">No photos or media yet</p>
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-1.5">
              {mediaMessages.map((m) => {
                const thumb =
                  m.type === 'video-note'
                    ? m.videoNote?.posterDataUrl
                    : m.attachment?.lightDataUrl || m.attachment?.microPreviewDataUrl;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      if (m.type === 'video-note') {
                        onClose();
                        onJumpToMessage(m.id);
                      } else {
                        onOpenPhoto(m.id);
                      }
                    }}
                    className="aspect-square rounded-xl overflow-hidden bg-[var(--shush-elevated)] relative active:scale-96 transition-transform"
                  >
                    {thumb ? (
                      <img src={thumb} alt="" className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-[var(--shush-muted)] text-xs">
                        Media
                      </div>
                    )}
                    {m.type === 'video-note' && (
                      <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/70 text-[10px] font-mono text-white">
                        {formatDuration(m.videoNote?.durationSec || 0)}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )
        )}

        {tab === 'files' && (
          fileMessages.length === 0 ? (
            <div className="py-16 text-center text-[var(--shush-muted)]">
              <FileText className="w-8 h-8 mx-auto mb-2 opacity-50" />
              <p className="text-sm font-medium text-[var(--shush-fg)]">No files shared yet</p>
            </div>
          ) : (
            <div className="space-y-2">
              {fileMessages.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onOpenFile(m)}
                  className="w-full min-h-[60px] px-3.5 py-2.5 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] flex items-center gap-3 text-left active:scale-[0.99]"
                >
                  <div className="w-10 h-10 rounded-xl bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] flex items-center justify-center shrink-0">
                    <FileText className="w-5 h-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-[13.5px] font-semibold text-[var(--shush-fg)] truncate">
                      {m.attachment?.fileName || 'File'}
                    </div>
                    <div className="text-[11.5px] text-[var(--shush-muted)] font-mono tabular-nums">
                      {formatBytes(m.attachment?.fileSizeBytes || 0)} · {formatDate(m.timestamp)}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )
        )}

        {tab === 'voice' && (
          voiceMessages.length === 0 ? (
            <div className="py-16 text-center text-[var(--shush-muted)]">
              <Mic className="w-8 h-8 mx-auto mb-2 opacity-50" />
              <p className="text-sm font-medium text-[var(--shush-fg)]">No voice messages yet</p>
            </div>
          ) : (
            <div className="space-y-2">
              {voiceMessages.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    onClose();
                    onJumpToMessage(m.id);
                  }}
                  className="w-full min-h-[58px] px-3.5 py-2.5 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] flex items-center gap-3 text-left active:scale-[0.99]"
                >
                  <div className="w-10 h-10 rounded-full bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] flex items-center justify-center shrink-0">
                    <Mic className="w-4 h-4" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-[13.5px] font-semibold text-[var(--shush-fg)]">
                      {m.sender === 'me' ? 'You' : title} ·{' '}
                      <span className="font-mono tabular-nums">
                        {formatDuration(m.voiceNote?.durationSec || 0)}
                      </span>
                    </div>
                    <div className="text-[11.5px] text-[var(--shush-muted)] truncate">
                      {m.voiceNote?.transcript || formatDate(m.timestamp)}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )
        )}

        {tab === 'links' && (
          linkItems.length === 0 ? (
            <div className="py-16 text-center text-[var(--shush-muted)]">
              <Link2 className="w-8 h-8 mx-auto mb-2 opacity-50" />
              <p className="text-sm font-medium text-[var(--shush-fg)]">No links shared yet</p>
            </div>
          ) : (
            <div className="space-y-2">
              {linkItems.map((item, idx) => (
                <div
                  key={`${item.messageId}-${idx}`}
                  className="rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] p-3 flex items-center gap-3"
                >
                  <div className="w-10 h-10 rounded-xl bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] flex items-center justify-center shrink-0">
                    <Link2 className="w-4 h-4" />
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenLink(item.url)}
                    className="flex-1 min-w-0 text-left"
                  >
                    <div className="text-[13.5px] font-semibold text-[var(--shush-fg)] truncate">
                      {item.host}
                    </div>
                    <div className="text-[11.5px] text-[var(--shush-accent)] truncate">
                      {item.url}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onJumpToMessage(item.messageId);
                    }}
                    aria-label="Jump to message"
                    className="w-9 h-9 rounded-full bg-[var(--shush-elevated)] text-[var(--shush-muted)] flex items-center justify-center shrink-0"
                  >
                    <ArrowUpRight className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )
        )}

        {tab === 'starred' && (
          starredMessages.length === 0 ? (
            <div className="py-16 text-center text-[var(--shush-muted)]">
              <Star className="w-8 h-8 mx-auto mb-2 opacity-50" />
              <p className="text-sm font-medium text-[var(--shush-fg)]">No starred messages yet</p>
              <p className="text-xs mt-1">Long-press any message and tap Star to bookmark it here.</p>
            </div>
          ) : (
            <div className="space-y-2">
              {starredMessages.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    onClose();
                    onJumpToMessage(m.id);
                  }}
                  className="w-full p-3.5 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] text-left active:scale-[0.99]"
                >
                  <div className="flex items-center justify-between text-[11px] text-[var(--shush-muted)] mb-1">
                    <span className="font-semibold text-[var(--shush-fg)]">
                      {m.sender === 'me' ? 'You' : title}
                    </span>
                    <span className="font-mono tabular-nums">{formatDate(m.timestamp)}</span>
                  </div>
                  <p className="text-[13.5px] text-[var(--shush-fg)] line-clamp-3">
                    {m.text ||
                      (m.type === 'voice'
                        ? `Voice message · ${formatDuration(m.voiceNote?.durationSec || 0)}`
                        : m.type === 'file'
                          ? m.attachment?.fileName || 'File'
                          : m.type === 'poll'
                            ? `Poll: ${m.poll?.question}`
                            : m.type)}
                  </p>
                </button>
              ))}
            </div>
          )
        )}
      </div>
    </div>
  );
};
