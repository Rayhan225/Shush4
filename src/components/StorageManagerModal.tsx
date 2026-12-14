import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowLeft,
  HardDrive,
  Image as ImageIcon,
  Film,
  Mic,
  FileText,
  Trash2,
  Activity,
  RotateCcw,
} from 'lucide-react';
import type { ChatMessage, Contact, DataUsageStats } from '../types/shush';
import { getContactDisplayName } from '../data/seedData';
import {
  estimateDataUrlBytes,
  getDeviceStorageEstimate,
  getLocalMediaByteInventory,
} from '../storage/mediaStore';
import { useBackHandler } from '../utils/backNavigation';
import { hapticTick } from '../transport/transportClient';

interface StorageManagerModalProps {
  contacts: Contact[];
  messages: Record<string, ChatMessage[]>;
  mediaRetentionDays: 0 | 7 | 30;
  dataUsage?: DataUsageStats;
  onUpdateRetentionDays: (days: 0 | 7 | 30) => void;
  onClearChatMedia: (contactId: string) => void;
  onClearAllCachedMedia: () => void;
  onResetDataUsage: () => void;
  onOpenChat: (contactId: string) => void;
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function measureMessageMediaBytes(
  m: ChatMessage,
  indexedById: Record<string, number>
): {
  category: 'photos' | 'videos' | 'voice' | 'files' | 'none';
  bytes: number;
} {
  if (m.type === 'image') {
    const idbBytes = m.attachment?.localMediaId ? indexedById[m.attachment.localMediaId] || 0 : 0;
    const inlineBytes = m.attachment?.lightDataUrl
      ? estimateDataUrlBytes(m.attachment.lightDataUrl)
      : 0;
    const bytes =
      idbBytes ||
      (m.attachment?.hdDownloaded && m.attachment?.hdBytes ? m.attachment.hdBytes : 0) ||
      inlineBytes ||
      m.attachment?.lightBytes ||
      0;
    return { category: 'photos', bytes };
  }
  if (m.type === 'video-note') {
    const idbBytes = m.videoNote?.localMediaId ? indexedById[m.videoNote.localMediaId] || 0 : 0;
    const inlineBytes = m.videoNote?.videoDataUrl
      ? estimateDataUrlBytes(m.videoNote.videoDataUrl)
      : 0;
    return { category: 'videos', bytes: idbBytes || inlineBytes };
  }
  if (m.type === 'voice') {
    const idbBytes = m.voiceNote?.mediaLocalId ? indexedById[m.voiceNote.mediaLocalId] || 0 : 0;
    const inlineBytes = m.voiceNote?.audioDataUrl
      ? estimateDataUrlBytes(m.voiceNote.audioDataUrl)
      : 0;
    return { category: 'voice', bytes: idbBytes || inlineBytes };
  }
  if (m.type === 'file') {
    const mime = m.attachment?.mimeType || '';
    const idbBytes = m.attachment?.localMediaId ? indexedById[m.attachment.localMediaId] || 0 : 0;
    const inlineBytes = m.attachment?.lightDataUrl
      ? estimateDataUrlBytes(m.attachment.lightDataUrl)
      : 0;
    const bytes =
      idbBytes ||
      (m.attachment?.hdDownloaded && m.attachment?.fileSizeBytes ? m.attachment.fileSizeBytes : 0) ||
      inlineBytes ||
      0;
    if (mime.startsWith('video/')) return { category: 'videos', bytes };
    if (mime.startsWith('image/')) return { category: 'photos', bytes };
    return { category: 'files', bytes };
  }
  return { category: 'none', bytes: 0 };
}

export const StorageManagerModal: React.FC<StorageManagerModalProps> = ({
  contacts,
  messages,
  mediaRetentionDays,
  dataUsage,
  onUpdateRetentionDays,
  onClearChatMedia,
  onClearAllCachedMedia,
  onResetDataUsage,
  onOpenChat,
  onClose,
}) => {
  const [subTab, setSubTab] = useState<'storage' | 'large' | 'network'>('storage');
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [inventory, setInventory] = useState<{
    totalBytes: number;
    chunkBytes: number;
    byId: Record<string, number>;
  }>({ totalBytes: 0, chunkBytes: 0, byId: {} });
  const [deviceEstimate, setDeviceEstimate] = useState<{
    usageBytes: number;
    quotaBytes: number;
  } | null>(null);
  const [loadingInventory, setLoadingInventory] = useState(true);

  useBackHandler(true, 80, onClose);

  const refreshInventory = useCallback(async () => {
    try {
      const [inv, est] = await Promise.all([
        getLocalMediaByteInventory(),
        getDeviceStorageEstimate(),
      ]);
      setInventory(inv);
      setDeviceEstimate(est);
    } finally {
      setLoadingInventory(false);
    }
  }, []);

  useEffect(() => {
    void refreshInventory();
  }, [refreshInventory, messages]);

  const summary = useMemo(() => {
    let photos = 0;
    let videos = 0;
    let voice = 0;
    let files = 0;
    const perChat: {
      contactId: string;
      contact?: Contact;
      totalBytes: number;
      mediaCount: number;
    }[] = [];
    const largeFiles: {
      contactId: string;
      contact?: Contact;
      message: ChatMessage;
      bytes: number;
    }[] = [];

    const contactMap = new Map(contacts.map((c) => [c.id, c]));

    for (const [contactId, list] of Object.entries(messages)) {
      let chatBytes = 0;
      let mediaCount = 0;
      for (const m of list || []) {
        const measured = measureMessageMediaBytes(m, inventory.byId);
        if (measured.bytes > 0) {
          chatBytes += measured.bytes;
          mediaCount += 1;
          if (measured.category === 'photos') photos += measured.bytes;
          else if (measured.category === 'videos') videos += measured.bytes;
          else if (measured.category === 'voice') voice += measured.bytes;
          else if (measured.category === 'files') files += measured.bytes;
          if (measured.bytes >= 5 * 1024 * 1024) {
            largeFiles.push({
              contactId,
              contact: contactMap.get(contactId),
              message: m,
              bytes: measured.bytes,
            });
          }
        }
      }
      if (chatBytes > 0) {
        perChat.push({
          contactId,
          contact: contactMap.get(contactId),
          totalBytes: chatBytes,
          mediaCount,
        });
      }
    }

    perChat.sort((a, b) => b.totalBytes - a.totalBytes);
    largeFiles.sort((a, b) => b.bytes - a.bytes);
    const total = photos + videos + voice + files + inventory.chunkBytes;
    return { photos, videos, voice, files, chunks: inventory.chunkBytes, total, perChat, largeFiles };
  }, [contacts, messages, inventory]);

  const usageTotal =
    (dataUsage?.messagesBytes || 0) +
    (dataUsage?.mediaBytes || 0) +
    (dataUsage?.p2pBytes || 0) +
    (dataUsage?.callsBytes || 0);

  const deviceUsedRatio =
    deviceEstimate && deviceEstimate.quotaBytes > 0
      ? Math.min(100, Math.max(1, (deviceEstimate.usageBytes / deviceEstimate.quotaBytes) * 100))
      : 0;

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
          <h2 className="text-lg font-display font-bold tracking-tight">Storage &amp; Data</h2>
          <p className="text-xs text-[var(--shush-muted)] tabular-nums">
            {loadingInventory
              ? 'Measuring local storage…'
              : `${formatBytes(summary.total)} stored locally`}
          </p>
        </div>
      </header>

      {/* Segmented Sub-Navigation */}
      <div className="px-4 py-2.5 shrink-0">
        <div className="grid grid-cols-3 gap-1 p-1 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)]">
          {(
            [
              { id: 'storage', label: 'By Chat' },
              { id: 'large', label: `Large (${summary.largeFiles.length})` },
              { id: 'network', label: 'Network' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`h-9 rounded-xl text-xs font-semibold transition-colors tabular-nums ${
                subTab === t.id
                  ? 'bg-[var(--shush-accent)] text-[var(--shush-accent-fg)]'
                  : 'text-[var(--shush-muted)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto no-scrollbar px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] space-y-4">
        {subTab === 'storage' && (
          <>
            {/* Real Local Storage Breakdown */}
            <div className="rounded-3xl bg-[var(--shush-surface)] border border-[var(--shush-border)] p-4">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <HardDrive className="w-4 h-4 text-[var(--shush-accent)]" />
                  <span className="text-sm font-semibold">Local media storage</span>
                </div>
                <span className="text-sm font-display font-bold tabular-nums">
                  {formatBytes(summary.total)}
                </span>
              </div>

              {/* Segmented Bar */}
              <div className="h-3 rounded-full bg-[var(--shush-bg)] overflow-hidden flex mb-3.5">
                {summary.total > 0 ? (
                  <>
                    <div
                      style={{ width: `${(summary.photos / summary.total) * 100}%` }}
                      className="bg-sky-400 h-full"
                    />
                    <div
                      style={{ width: `${(summary.videos / summary.total) * 100}%` }}
                      className="bg-violet-400 h-full"
                    />
                    <div
                      style={{ width: `${(summary.voice / summary.total) * 100}%` }}
                      className="bg-emerald-400 h-full"
                    />
                    <div
                      style={{ width: `${((summary.files + summary.chunks) / summary.total) * 100}%` }}
                      className="bg-amber-400 h-full"
                    />
                  </>
                ) : (
                  <div className="w-full h-full bg-[var(--shush-border)]/40" />
                )}
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="flex items-center justify-between px-3 py-2.5 rounded-xl bg-[var(--shush-bg)]">
                  <span className="flex items-center gap-1.5 text-[var(--shush-muted)]">
                    <ImageIcon className="w-3.5 h-3.5 text-sky-400" />
                    Photos
                  </span>
                  <span className="font-semibold tabular-nums">{formatBytes(summary.photos)}</span>
                </div>
                <div className="flex items-center justify-between px-3 py-2.5 rounded-xl bg-[var(--shush-bg)]">
                  <span className="flex items-center gap-1.5 text-[var(--shush-muted)]">
                    <Film className="w-3.5 h-3.5 text-violet-400" />
                    Videos
                  </span>
                  <span className="font-semibold tabular-nums">{formatBytes(summary.videos)}</span>
                </div>
                <div className="flex items-center justify-between px-3 py-2.5 rounded-xl bg-[var(--shush-bg)]">
                  <span className="flex items-center gap-1.5 text-[var(--shush-muted)]">
                    <Mic className="w-3.5 h-3.5 text-emerald-400" />
                    Voice
                  </span>
                  <span className="font-semibold tabular-nums">{formatBytes(summary.voice)}</span>
                </div>
                <div className="flex items-center justify-between px-3 py-2.5 rounded-xl bg-[var(--shush-bg)]">
                  <span className="flex items-center gap-1.5 text-[var(--shush-muted)]">
                    <FileText className="w-3.5 h-3.5 text-amber-400" />
                    Files
                  </span>
                  <span className="font-semibold tabular-nums">
                    {formatBytes(summary.files + summary.chunks)}
                  </span>
                </div>
              </div>

              {deviceEstimate && deviceEstimate.quotaBytes > 0 && (
                <div className="mt-3.5 pt-3 border-t border-[var(--shush-border)]/70 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-[var(--shush-muted)] tabular-nums">
                    <span>Total app data on device</span>
                    <span>
                      {formatBytes(deviceEstimate.usageBytes)} / {formatBytes(deviceEstimate.quotaBytes)}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[var(--shush-bg)] overflow-hidden">
                    <div
                      style={{ width: `${deviceUsedRatio}%` }}
                      className="h-full shush-brand-gradient rounded-full"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Auto-Cleanup Retention Policy */}
            <div className="rounded-3xl bg-[var(--shush-surface)] border border-[var(--shush-border)] p-4">
              <div className="text-sm font-semibold mb-0.5">Auto-cleanup media cache</div>
              <p className="text-xs text-[var(--shush-muted)] mb-3">
                Clear old cached media blobs automatically while keeping your text history intact.
              </p>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { days: 0 as const, label: 'Keep Forever' },
                    { days: 30 as const, label: '30 Days' },
                    { days: 7 as const, label: '7 Days' },
                  ]
                ).map((opt) => (
                  <button
                    key={opt.days}
                    type="button"
                    onClick={() => {
                      hapticTick(8);
                      onUpdateRetentionDays(opt.days);
                    }}
                    className={`h-10 rounded-xl text-xs font-semibold border transition-colors ${
                      mediaRetentionDays === opt.days
                        ? 'bg-[var(--shush-accent)] text-[var(--shush-accent-fg)] border-transparent'
                        : 'bg-[var(--shush-bg)] border-[var(--shush-border)] text-[var(--shush-muted)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Per-Chat Storage List */}
            <div>
              <div className="flex items-center justify-between mb-2 px-1">
                <h3 className="text-xs font-semibold text-[var(--shush-muted)]">
                  Storage by chat
                </h3>
                {summary.total > 0 &&
                  (!confirmClearAll ? (
                    <button
                      type="button"
                      onClick={() => setConfirmClearAll(true)}
                      className="text-xs font-semibold text-red-400"
                    >
                      Clear all cache
                    </button>
                  ) : (
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          hapticTick(12);
                          onClearAllCachedMedia();
                          setConfirmClearAll(false);
                          window.setTimeout(() => void refreshInventory(), 250);
                        }}
                        className="text-xs font-semibold text-red-400"
                      >
                        Confirm clear
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClearAll(false)}
                        className="text-xs text-[var(--shush-muted)]"
                      >
                        Cancel
                      </button>
                    </div>
                  ))}
              </div>

              {summary.perChat.length === 0 ? (
                <div className="rounded-3xl bg-[var(--shush-surface)] border border-[var(--shush-border)] p-6 text-center text-xs text-[var(--shush-muted)]">
                  No cached media files stored on this device.
                </div>
              ) : (
                <div className="space-y-2">
                  {summary.perChat.map((entry) => {
                    const name = entry.contact?.isSelfNotes
                      ? 'Saved Messages'
                      : getContactDisplayName(entry.contact);
                    return (
                      <div
                        key={entry.contactId}
                        className="flex items-center gap-3 p-3 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)]"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenChat(entry.contactId);
                          }}
                          className="flex items-center gap-3 flex-1 min-w-0 text-left"
                        >
                          <div
                            className={`w-10 h-10 rounded-full overflow-hidden flex items-center justify-center text-xs font-bold shrink-0 ${
                              entry.contact?.accentTone || 'bg-[var(--shush-elevated)]'
                            }`}
                          >
                            {entry.contact?.avatarUrl ? (
                              <img src={entry.contact.avatarUrl} alt={name} className="w-full h-full object-cover" />
                            ) : (
                              entry.contact?.initials || 'S'
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="text-sm font-semibold truncate">{name}</div>
                            <div className="text-xs text-[var(--shush-muted)] tabular-nums">
                              {formatBytes(entry.totalBytes)} · {entry.mediaCount} item
                              {entry.mediaCount === 1 ? '' : 's'}
                            </div>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            hapticTick(10);
                            onClearChatMedia(entry.contactId);
                            window.setTimeout(() => void refreshInventory(), 250);
                          }}
                          aria-label={`Clear media for ${name}`}
                          className="h-10 px-3.5 rounded-xl bg-red-500/12 text-red-400 text-xs font-semibold flex items-center gap-1.5 active:scale-95 transition-transform shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Clean
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}

        {subTab === 'large' && (
          <div className="space-y-2.5">
            <p className="text-xs text-[var(--shush-muted)] px-1">
              Cached media &amp; files larger than 5 MB on this device.
            </p>
            {summary.largeFiles.length === 0 ? (
              <div className="rounded-3xl bg-[var(--shush-surface)] border border-[var(--shush-border)] p-8 text-center">
                <p className="text-sm font-semibold">No large files stored</p>
                <p className="text-xs text-[var(--shush-muted)] mt-1">
                  Files over 5 MB stored locally will appear here for quick cleanup.
                </p>
              </div>
            ) : (
              summary.largeFiles.map((item) => (
                <button
                  key={`${item.contactId}-${item.message.id}`}
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenChat(item.contactId);
                  }}
                  className="w-full flex items-center justify-between gap-3 p-3.5 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] text-left active:scale-[0.99] transition-transform"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">
                      {item.message.attachment?.fileName || item.message.text || 'Large Media'}
                    </div>
                    <div className="text-xs text-[var(--shush-muted)] mt-0.5 tabular-nums">
                      {getContactDisplayName(item.contact)} ·{' '}
                      {new Date(item.message.timestamp).toLocaleDateString()}
                    </div>
                  </div>
                  <span className="text-xs font-bold text-[var(--shush-accent)] tabular-nums shrink-0">
                    {formatBytes(item.bytes)}
                  </span>
                </button>
              ))
            )}
          </div>
        )}

        {subTab === 'network' && (
          <div className="space-y-3">
            <div className="rounded-3xl bg-[var(--shush-surface)] border border-[var(--shush-border)] p-4">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <Activity className="w-4 h-4 text-[var(--shush-accent)]" />
                  <span className="text-sm font-semibold">Real-time network usage</span>
                </div>
                <span className="text-sm font-display font-bold tabular-nums">
                  {formatBytes(usageTotal)}
                </span>
              </div>
              <div className="space-y-2.5 text-xs">
                <div className="flex items-center justify-between py-2 border-b border-[var(--shush-border)]/60">
                  <span className="text-[var(--shush-muted)]">Encrypted messages</span>
                  <span className="font-semibold tabular-nums">
                    {formatBytes(dataUsage?.messagesBytes || 0)}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2 border-b border-[var(--shush-border)]/60">
                  <span className="text-[var(--shush-muted)]">Photos, voice &amp; moments</span>
                  <span className="font-semibold tabular-nums">
                    {formatBytes(dataUsage?.mediaBytes || 0)}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2 border-b border-[var(--shush-border)]/60">
                  <span className="text-[var(--shush-muted)]">Direct P2P file streams</span>
                  <span className="font-semibold tabular-nums">
                    {formatBytes(dataUsage?.p2pBytes || 0)}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2">
                  <span className="text-[var(--shush-muted)]">Audio &amp; video calls</span>
                  <span className="font-semibold tabular-nums">
                    {formatBytes(dataUsage?.callsBytes || 0)}
                  </span>
                </div>
              </div>
              <div className="mt-4 pt-3 border-t border-[var(--shush-border)] flex items-center justify-between">
                <span className="text-[11px] text-[var(--shush-muted)] tabular-nums">
                  Measured since {new Date(dataUsage?.resetAt || Date.now()).toLocaleDateString()}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    hapticTick(8);
                    onResetDataUsage();
                  }}
                  className="h-9 px-3 rounded-xl bg-[var(--shush-accent-soft)] inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--shush-accent)]"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset stats
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </motion.div>
  );
};
