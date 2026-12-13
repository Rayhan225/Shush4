import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  X,
  SwitchCamera,
  Download,
  Trash2,
  Eye,
  Clock,
  Image as ImageIcon,
  Check,
  ChevronUp,
} from 'lucide-react';
import type { Contact, InstantMoment, MomentLifetime, UserIdentity } from '../types/shush';
import { getContactDisplayName } from '../data/seedData';
import { Avatar } from './Avatar';
import { ShushMomentsIcon, ShushSendIcon } from './ShushIcons';
import { prepareLightAndHdImage, triggerDeviceDownload } from '../storage/mediaStore';
import { hapticTick } from '../transport/transportClient';
import { formatShortTime } from './ChatListTab';
import { useBackHandler } from '../utils/backNavigation';

interface MomentsTabProps {
  identity: UserIdentity;
  contacts: Contact[];
  moments: InstantMoment[];
  batterySaver: boolean;
  bandwidthSaver: boolean;
  onPublishMoment: (imageDataUrl: string, caption: string, lifetime: MomentLifetime) => void;
  onMarkMomentSeen: (momentId: string) => void;
  onReactToMoment: (momentId: string, emoji: string) => void;
  onReplyToMoment: (contactId: string, moment: InstantMoment, replyText: string) => void;
  onDismissSeenMoment: (momentId: string) => void;
  onDeleteOwnMoment: (momentId: string) => void;
  onNotify: (msg: string) => void;
}

const MOMENT_REACTIONS = ['❤️', '🔥', '😂', '😮', '👏', '✨'];

function formatTimeLeft(expiresAt: number): string {
  const diffMs = Math.max(0, expiresAt - Date.now());
  const hrs = Math.floor(diffMs / (60 * 60 * 1000));
  const mins = Math.floor((diffMs % (60 * 60 * 1000)) / (60 * 1000));
  if (hrs >= 1) return `${hrs}h left`;
  if (mins >= 1) return `${mins}m left`;
  return 'Ending soon';
}

export const MomentsTab: React.FC<MomentsTabProps> = ({
  identity,
  contacts,
  moments,
  batterySaver,
  bandwidthSaver,
  onPublishMoment,
  onMarkMomentSeen,
  onReactToMoment,
  onReplyToMoment,
  onDismissSeenMoment,
  onDeleteOwnMoment,
  onNotify,
}) => {
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraPausedIdle, setCameraPausedIdle] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [capturedImage, setCapturedImage] = useState<string | null>(null);
  const [caption, setCaption] = useState('');
  const [lifetime, setLifetime] = useState<MomentLifetime>('24h');

  const [viewingMomentId, setViewingMomentId] = useState<string | null>(null);
  const [viewersSheetOpen, setViewersSheetOpen] = useState(false);
  const [replyDraft, setReplyDraft] = useState('');
  const [burstEmoji, setBurstEmoji] = useState<string | null>(null);

  // Pull-down to exit gesture state for Moment viewer and Camera overlay
  const [viewerDragY, setViewerDragY] = useState(0);
  const [cameraDragY, setCameraDragY] = useState(0);
  const dragStartRef = useRef<{ y: number; x: number; time: number } | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const contactMap = useMemo(() => new Map(contacts.map((c) => [c.id, c])), [contacts]);

  // Filter strictly to unexpired moments from self or ADDED contacts only
  const activeMoments = useMemo(() => {
    const now = Date.now();
    return moments
      .filter((m) => m.expiresAt > now && (m.ownerId === 'me' || contactMap.has(m.ownerId)))
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [moments, contactMap]);

  const myMoments = useMemo(() => activeMoments.filter((m) => m.ownerId === 'me'), [activeMoments]);
  const contactMoments = useMemo(() => activeMoments.filter((m) => m.ownerId !== 'me'), [activeMoments]);

  // Always derive live moment from state so viewers/reactions update immediately while open
  const viewingMoment = useMemo(
    () => (viewingMomentId ? activeMoments.find((m) => m.id === viewingMomentId) || null : null),
    [viewingMomentId, activeMoments]
  );

  const stopCameraTracks = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
  }, []);

  // Strict Auto Camera Closing:
  // 1) Immediately releases hardware when leaving app (visibilitychange/pagehide)
  // 2) Immediately stops on capture, close, or tab switch/unmount
  // 3) Auto-pauses after idle timeout (22s in battery saver, 40s normally) so camera never drains battery
  useEffect(() => {
    if (!cameraOpen || capturedImage || cameraPausedIdle) {
      stopCameraTracks();
      return;
    }

    let cancelled = false;
    const idleMs = batterySaver ? 22_000 : 40_000;
    const idleTimer = setTimeout(() => {
      if (!cancelled) {
        stopCameraTracks();
        setCameraPausedIdle(true);
      }
    }, idleMs);

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        stopCameraTracks();
        setCameraPausedIdle(true);
      }
    };
    const onPageHide = () => stopCameraTracks();

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);

    const videoConstraints: MediaTrackConstraints = batterySaver
      ? { facingMode, width: { ideal: 960 }, height: { ideal: 720 }, frameRate: { ideal: 24, max: 24 } }
      : { facingMode, width: { ideal: 1280 }, height: { ideal: 960 } };

    navigator.mediaDevices
      ?.getUserMedia({ video: videoConstraints, audio: false })
      .then((s) => {
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = s;
        if (videoRef.current) {
          videoRef.current.srcObject = s;
          setCameraReady(true);
          setCameraError('');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCameraError('Camera access unavailable. You can pick a photo from your phone instead.');
        }
      });

    return () => {
      cancelled = true;
      clearTimeout(idleTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      stopCameraTracks();
    };
  }, [cameraOpen, facingMode, capturedImage, cameraPausedIdle, batterySaver, stopCameraTracks]);

  const handleSnapPhoto = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    hapticTick(14);
    const canvas = document.createElement('canvas');
    const maxDim = bandwidthSaver ? 960 : 1280;
    const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    if (facingMode === 'user') {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const snapped = canvas.toDataURL('image/jpeg', bandwidthSaver ? 0.74 : 0.84);
    stopCameraTracks();
    setCapturedImage(snapped);
  };

  const handlePickPhotoFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const prepared = await prepareLightAndHdImage(file, bandwidthSaver);
      stopCameraTracks();
      setCapturedImage(bandwidthSaver ? prepared.lightDataUrl : prepared.hdDataUrl);
      setCameraOpen(true);
    } catch {
      onNotify('Could not load that photo.');
    }
    e.target.value = '';
  };

  const handlePostMoment = () => {
    if (!capturedImage) return;
    hapticTick(12);
    onPublishMoment(capturedImage, caption.trim(), lifetime);
    setCapturedImage(null);
    setCaption('');
    setLifetime('24h');
    setCameraOpen(false);
    setCameraPausedIdle(false);
  };

  const handleOpenMoment = (m: InstantMoment) => {
    setViewingMomentId(m.id);
    setViewersSheetOpen(false);
    setReplyDraft('');
    if (m.ownerId !== 'me' && !m.seenByMe) {
      onMarkMomentSeen(m.id);
    }
  };

  const handleCloseViewer = useCallback(() => {
    if (viewingMoment && viewingMoment.ownerId !== 'me' && viewingMoment.lifetime === 'until-seen') {
      onDismissSeenMoment(viewingMoment.id);
    }
    setViewingMomentId(null);
    setViewersSheetOpen(false);
    setViewerDragY(0);
    setReplyDraft('');
  }, [viewingMoment, onDismissSeenMoment]);

  const handleCloseCamera = useCallback(() => {
    stopCameraTracks();
    setCapturedImage(null);
    setCameraOpen(false);
    setCameraPausedIdle(false);
    setCameraDragY(0);
  }, [stopCameraTracks]);

  // Android back arrow/gesture goes strictly ONE state back at a time
  useBackHandler(viewersSheetOpen, 95, () => setViewersSheetOpen(false));
  useBackHandler(Boolean(viewingMoment), 90, handleCloseViewer);
  useBackHandler(cameraOpen, 90, handleCloseCamera);

  const handleViewerTouchStart = (e: React.TouchEvent) => {
    if (viewersSheetOpen) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('input, textarea, button')) return;
    const t = e.touches[0];
    if (!t) return;
    dragStartRef.current = { y: t.clientY, x: t.clientX, time: Date.now() };
  };

  const handleViewerTouchMove = (e: React.TouchEvent) => {
    const start = dragStartRef.current;
    if (!start || viewersSheetOpen) return;
    const t = e.touches[0];
    if (!t) return;
    const dy = t.clientY - start.y;
    const dx = Math.abs(t.clientX - start.x);
    if (dy > 8 && dy > dx * 1.15) {
      setViewerDragY(Math.min(320, dy));
    } else if (dy < -55 && viewingMoment?.ownerId === 'me' && Math.abs(dy) > dx * 1.2) {
      dragStartRef.current = null;
      setViewerDragY(0);
      setViewersSheetOpen(true);
    }
  };

  const handleViewerTouchEnd = () => {
    const start = dragStartRef.current;
    dragStartRef.current = null;
    if (!start) return;
    const dt = Math.max(1, Date.now() - start.time);
    const velocity = viewerDragY / dt;
    if (viewerDragY > 92 || (viewerDragY > 45 && velocity > 0.45)) {
      hapticTick(8);
      handleCloseViewer();
    } else {
      setViewerDragY(0);
    }
  };

  const handleCameraTouchStart = (e: React.TouchEvent) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('input, textarea, button')) return;
    const t = e.touches[0];
    if (!t) return;
    dragStartRef.current = { y: t.clientY, x: t.clientX, time: Date.now() };
  };

  const handleCameraTouchMove = (e: React.TouchEvent) => {
    const start = dragStartRef.current;
    if (!start) return;
    const t = e.touches[0];
    if (!t) return;
    const dy = t.clientY - start.y;
    const dx = Math.abs(t.clientX - start.x);
    if (dy > 10 && dy > dx * 1.2) {
      setCameraDragY(Math.min(320, dy));
    }
  };

  const handleCameraTouchEnd = () => {
    const start = dragStartRef.current;
    dragStartRef.current = null;
    if (!start) return;
    const dt = Math.max(1, Date.now() - start.time);
    const velocity = cameraDragY / dt;
    if (cameraDragY > 96 || (cameraDragY > 48 && velocity > 0.45)) {
      hapticTick(8);
      handleCloseCamera();
    } else {
      setCameraDragY(0);
    }
  };

  const handleSendReaction = (emoji: string) => {
    if (!viewingMoment || viewingMoment.ownerId === 'me') return;
    hapticTick(10);
    onReactToMoment(viewingMoment.id, emoji);
    setBurstEmoji(emoji);
    setTimeout(() => setBurstEmoji(null), 650);
  };

  const handleSendReply = (e: React.FormEvent) => {
    e.preventDefault();
    if (!viewingMoment || viewingMoment.ownerId === 'me') return;
    const clean = replyDraft.trim();
    if (!clean) return;
    hapticTick(10);
    onReplyToMoment(viewingMoment.ownerId, viewingMoment, clean);
    setReplyDraft('');
    onNotify(`Reply sent to ${viewingMoment.ownerName}.`);
  };

  // Build detailed viewer + reaction roster for uploader's own Moment
  const viewerRows = useMemo(() => {
    if (!viewingMoment || viewingMoment.ownerId !== 'me') return [];
    const seenTimeMap = new Map<string, number>();
    (viewingMoment.seenByEntries || []).forEach((e) => seenTimeMap.set(e.contactId, e.seenAt));
    const reactionMap = new Map<string, string>();
    (viewingMoment.reactions || []).forEach((r) => reactionMap.set(r.contactId, r.emoji));

    const allIds = Array.from(
      new Set([
        ...viewingMoment.seenByIds,
        ...(viewingMoment.seenByEntries || []).map((e) => e.contactId),
        ...(viewingMoment.reactions || []).map((r) => r.contactId),
      ])
    );

    return allIds
      .map((cid) => {
        const contact = contactMap.get(cid);
        return {
          contactId: cid,
          contact,
          seenAt: seenTimeMap.get(cid),
          emoji: reactionMap.get(cid),
        };
      })
      .filter((row) => Boolean(row.contact));
  }, [viewingMoment, contactMap]);

  return (
    <div className="flex flex-col h-full relative">
      {/* Header */}
      <header className="shrink-0 min-h-[56px] px-4 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-2.5 flex items-center justify-between bg-[var(--shush-bg)]/95 backdrop-blur-md border-b border-[var(--shush-border)] sticky top-0 z-20">
        <span className="font-display text-xl font-bold tracking-tight">Moments</span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => uploadInputRef.current?.click()}
            aria-label="Pick photo"
            className="w-11 h-11 rounded-full flex items-center justify-center text-[var(--shush-muted)] hover:bg-white/5 active:scale-95 transition-all"
          >
            <ImageIcon className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setCapturedImage(null);
              setCaption('');
              setCameraPausedIdle(false);
              setCameraOpen(true);
            }}
            className="h-10 px-3.5 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] font-display font-semibold text-xs inline-flex items-center gap-1.5 active:scale-95 transition-transform shadow-sm"
          >
            <ShushMomentsIcon className="w-4 h-4" />
            Snap
          </button>
        </div>
      </header>

      <input
        ref={uploadInputRef}
        type="file"
        accept="image/*"
        onChange={handlePickPhotoFile}
        className="hidden"
      />

      <div className="flex-1 overflow-y-auto no-scrollbar px-4 py-4 pb-24 space-y-6">
        {/* Your Moments */}
        <section>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-xs font-semibold text-[var(--shush-muted)]">Your Moments</h2>
            {myMoments.length > 0 && (
              <span className="text-[11px] text-[var(--shush-muted)]">Only you can save yours</span>
            )}
          </div>

          <div className="flex items-center gap-3 overflow-x-auto no-scrollbar pb-1">
            <button
              type="button"
              onClick={() => {
                setCapturedImage(null);
                setCaption('');
                setCameraPausedIdle(false);
                setCameraOpen(true);
              }}
              className="w-24 h-32 rounded-2xl border border-dashed border-[var(--shush-accent)]/50 bg-[var(--shush-accent-soft)] flex flex-col items-center justify-center gap-2 shrink-0 active:scale-95 transition-transform"
            >
              <div className="w-10 h-10 rounded-full shush-brand-gradient text-[var(--shush-accent-fg)] flex items-center justify-center shadow-sm">
                <ShushMomentsIcon className="w-5 h-5" />
              </div>
              <span className="text-xs font-semibold text-[var(--shush-accent)]">Share now</span>
            </button>

            {myMoments.map((m) => {
              const rxCount = (m.reactions || []).length;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => handleOpenMoment(m)}
                  className="relative w-24 h-32 rounded-2xl overflow-hidden bg-[var(--shush-surface)] shrink-0 active:scale-95 transition-transform text-left border border-[var(--shush-border)]"
                >
                  <img src={m.imageDataUrl} alt="Your moment" className="w-full h-full object-cover" />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/20" />
                  {rxCount > 0 && (
                    <div className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-full bg-black/65 backdrop-blur-sm text-[10px] text-white">
                      {m.reactions![m.reactions!.length - 1].emoji} {rxCount > 1 ? rxCount : ''}
                    </div>
                  )}
                  <div className="absolute bottom-2 left-2 right-2 text-white">
                    <div className="text-[10px] font-medium flex items-center gap-1">
                      <Eye className="w-3 h-3 text-[var(--shush-accent)]" />
                      <span>{m.seenByIds.length}</span>
                    </div>
                    <div className="text-[10px] opacity-80 font-mono">{formatTimeLeft(m.expiresAt)}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Added Contacts' Moments ONLY */}
        <section>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-xs font-semibold text-[var(--shush-muted)]">From Your Circle</h2>
            <span className="text-[11px] text-[var(--shush-muted)]">Added contacts only</span>
          </div>

          {contactMoments.length === 0 ? (
            <div className="rounded-3xl bg-[var(--shush-surface)] border border-[var(--shush-border)] p-7 text-center">
              <div className="w-12 h-12 rounded-2xl bg-[var(--shush-elevated)] text-[var(--shush-muted)] flex items-center justify-center mx-auto mb-3">
                <ShushMomentsIcon className="w-5 h-5" />
              </div>
              <p className="text-sm font-semibold mb-1">No new moments yet</p>
              <p className="text-xs text-[var(--shush-muted)] leading-relaxed">
                Instant photos from your contacts stay up for 24 hours or until seen. React or reply right from any photo.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              {contactMoments.map((m) => {
                const owner = contactMap.get(m.ownerId);
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => handleOpenMoment(m)}
                    onContextMenu={(e) => e.preventDefault()}
                    className={`relative aspect-[3/4] rounded-2xl overflow-hidden bg-[var(--shush-surface)] text-left select-none active:scale-[0.98] transition-transform ${
                      !m.seenByMe
                        ? 'ring-2 ring-[var(--shush-accent)] ring-offset-2 ring-offset-[var(--shush-bg)]'
                        : 'border border-[var(--shush-border)]'
                    }`}
                  >
                    <img
                      src={m.imageDataUrl}
                      alt={`${m.ownerName}'s moment`}
                      draggable={false}
                      className={`w-full h-full object-cover pointer-events-none ${m.seenByMe ? 'opacity-85' : ''}`}
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-black/30" />

                    <div className="absolute top-2.5 left-2.5 flex items-center gap-2">
                      <Avatar
                        name={owner?.displayName || m.ownerName}
                        initials={owner?.initials || m.ownerName.slice(0, 2).toUpperCase()}
                        avatarUrl={owner?.avatarUrl || m.ownerAvatarUrl}
                        accentTone={owner?.accentTone}
                        size="xs"
                      />
                    </div>

                    {m.myReaction && (
                      <div className="absolute top-2.5 right-2.5 w-7 h-7 rounded-full bg-black/55 backdrop-blur-sm flex items-center justify-center text-sm">
                        {m.myReaction}
                      </div>
                    )}

                    <div className="absolute bottom-2.5 left-2.5 right-2.5 text-white">
                      <div className="text-xs font-semibold truncate">{owner ? getContactDisplayName(owner) : m.ownerName}</div>
                      <div className="text-[10px] text-white/75 flex items-center gap-1 mt-0.5">
                        {m.seenByMe ? (
                          <>
                            <Check className="w-3 h-3 text-[var(--shush-secondary)]" />
                            <span>Seen</span>
                          </>
                        ) : (
                          <>
                            <Clock className="w-3 h-3" />
                            <span>{m.lifetime === 'until-seen' ? 'View once' : formatTimeLeft(m.expiresAt)}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Instant Camera Capture Overlay (Auto-Closing Hardware Guard) */}
      <AnimatePresence>
        {cameraOpen && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            onTouchStart={handleCameraTouchStart}
            onTouchMove={handleCameraTouchMove}
            onTouchEnd={handleCameraTouchEnd}
            style={
              cameraDragY > 0
                ? {
                    transform: `translateY(${cameraDragY}px) scale(${Math.max(0.88, 1 - cameraDragY / 1400)})`,
                    opacity: Math.max(0.35, 1 - cameraDragY / 420),
                    borderRadius: `${Math.min(28, cameraDragY / 4)}px`,
                  }
                : undefined
            }
            className="absolute inset-0 z-50 bg-black text-white flex flex-col justify-between transition-transform duration-75 overflow-hidden"
          >
            <div className="px-4 pt-[calc(0.85rem+env(safe-area-inset-top))] pb-3 flex items-center justify-between z-10">
              <button
                type="button"
                onClick={handleCloseCamera}
                className="w-11 h-11 rounded-full bg-white/15 backdrop-blur-md flex items-center justify-center"
                aria-label="Close camera"
              >
                <X className="w-5 h-5" />
              </button>

              {!capturedImage && !cameraPausedIdle && (
                <button
                  type="button"
                  onClick={() => setFacingMode((f) => (f === 'environment' ? 'user' : 'environment'))}
                  className="w-11 h-11 rounded-full bg-white/15 backdrop-blur-md flex items-center justify-center"
                  aria-label="Flip camera"
                >
                  <SwitchCamera className="w-5 h-5" />
                </button>
              )}
            </div>

            {capturedImage ? (
              <>
                <div className="flex-1 flex items-center justify-center overflow-hidden px-2">
                  <img
                    src={capturedImage}
                    alt="Preview"
                    className="max-w-full max-h-full rounded-2xl object-contain"
                  />
                </div>
                <div className="px-4 pt-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-3 bg-gradient-to-t from-black via-black/90 to-transparent">
                  <input
                    type="text"
                    value={caption}
                    onChange={(e) => setCaption(e.target.value)}
                    placeholder="Add a short note..."
                    maxLength={120}
                    className="w-full h-11 px-4 rounded-xl bg-white/12 border border-white/15 text-sm text-white placeholder:text-white/55 focus:outline-none focus:border-[var(--shush-accent)]"
                  />

                  <div className="flex items-center justify-between gap-2">
                    <div className="inline-flex p-0.5 rounded-xl bg-white/12">
                      <button
                        type="button"
                        onClick={() => setLifetime('24h')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                          lifetime === '24h' ? 'shush-brand-gradient text-[var(--shush-accent-fg)]' : 'text-white/75'
                        }`}
                      >
                        24 hours
                      </button>
                      <button
                        type="button"
                        onClick={() => setLifetime('until-seen')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                          lifetime === 'until-seen' ? 'shush-brand-gradient text-[var(--shush-accent-fg)]' : 'text-white/75'
                        }`}
                      >
                        Until seen
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={handlePostMoment}
                      className="h-11 px-5 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] font-display font-semibold text-sm inline-flex items-center gap-2 active:scale-95 transition-transform"
                    >
                      <ShushSendIcon className="w-4 h-4" />
                      Share
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="flex-1 relative flex items-center justify-center overflow-hidden">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className={`w-full h-full object-cover ${facingMode === 'user' ? 'scale-x-[-1]' : ''} ${
                      cameraReady ? 'opacity-100' : 'opacity-0'
                    }`}
                  />
                  {(!cameraReady || cameraPausedIdle) && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center px-8 text-center">
                      <ShushMomentsIcon className="w-9 h-9 text-white/55 mb-3" />
                      <p className="text-sm text-white/80 mb-4">
                        {cameraPausedIdle
                          ? 'Camera closed automatically to save battery.'
                          : cameraError || 'Opening camera...'}
                      </p>
                      <div className="flex items-center gap-2.5">
                        {cameraPausedIdle && (
                          <button
                            type="button"
                            onClick={() => setCameraPausedIdle(false)}
                            className="h-10 px-4 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] text-xs font-semibold"
                          >
                            Resume Camera
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => uploadInputRef.current?.click()}
                          className="h-10 px-4 rounded-xl bg-white/15 text-xs font-semibold"
                        >
                          Choose Photo
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div className="px-6 pt-5 pb-[calc(1.75rem+env(safe-area-inset-bottom))] flex items-center justify-around bg-black">
                  <button
                    type="button"
                    onClick={() => uploadInputRef.current?.click()}
                    className="w-11 h-11 rounded-full bg-white/15 flex items-center justify-center"
                    aria-label="Pick from gallery"
                  >
                    <ImageIcon className="w-5 h-5" />
                  </button>

                  <button
                    type="button"
                    onClick={handleSnapPhoto}
                    disabled={!cameraReady}
                    aria-label="Take picture"
                    className="w-18 h-18 rounded-full border-4 border-white flex items-center justify-center active:scale-90 transition-transform disabled:opacity-40"
                  >
                    <div className="w-14 h-14 rounded-full bg-white" />
                  </button>

                  <div className="w-11 h-11" />
                </div>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Full-Screen Moment Viewer (Viewers List + Reactions + Direct Replies + Uploader-Only Save) */}
      <AnimatePresence>
        {viewingMoment && (
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 36 }}
            transition={{ duration: 0.18 }}
            onContextMenu={(e) => e.preventDefault()}
            onTouchStart={handleViewerTouchStart}
            onTouchMove={handleViewerTouchMove}
            onTouchEnd={handleViewerTouchEnd}
            style={
              viewerDragY > 0
                ? {
                    transform: `translateY(${viewerDragY}px) scale(${Math.max(0.88, 1 - viewerDragY / 1400)})`,
                    opacity: Math.max(0.32, 1 - viewerDragY / 420),
                    borderRadius: `${Math.min(28, viewerDragY / 4)}px`,
                  }
                : undefined
            }
            className="absolute inset-0 z-50 bg-black text-white flex flex-col justify-between select-none transition-transform duration-75 overflow-hidden"
          >
            {/* Pull-down visual indicator */}
            <div className="absolute top-[calc(0.35rem+env(safe-area-inset-top))] left-1/2 -translate-x-1/2 w-10 h-1 rounded-full bg-white/30 z-20 pointer-events-none" />
            {/* Header */}
            <div className="px-4 pt-[calc(0.85rem+env(safe-area-inset-top))] pb-3 flex items-center justify-between gap-3 z-10 bg-gradient-to-b from-black/80 to-transparent">
              <div className="flex items-center gap-2.5 min-w-0">
                <Avatar
                  name={viewingMoment.ownerId === 'me' ? identity.displayName : viewingMoment.ownerName}
                  initials={
                    (viewingMoment.ownerId === 'me' ? identity.displayName : viewingMoment.ownerName)
                      .slice(0, 2)
                      .toUpperCase()
                  }
                  avatarUrl={
                    viewingMoment.ownerId === 'me'
                      ? identity.avatarDataUrl
                      : contactMap.get(viewingMoment.ownerId)?.avatarUrl
                  }
                  size="xs"
                />
                <div className="min-w-0">
                  <div className="text-sm font-semibold truncate">
                    {viewingMoment.ownerId === 'me' ? 'You' : viewingMoment.ownerName}
                  </div>
                  <div className="text-[11px] text-white/70">
                    {viewingMoment.lifetime === 'until-seen'
                      ? 'Disappears after viewing'
                      : formatTimeLeft(viewingMoment.expiresAt)}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {/* STRICTLY ONLY THE UPLOADER CAN SAVE OR DELETE */}
                {viewingMoment.ownerId === 'me' && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        triggerDeviceDownload(
                          viewingMoment.imageDataUrl,
                          `shush-moment-${viewingMoment.createdAt}.jpg`
                        );
                        onNotify('Saved to your device.');
                      }}
                      aria-label="Save your photo"
                      className="h-9 px-3 rounded-full bg-white/15 backdrop-blur-md text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onDeleteOwnMoment(viewingMoment.id);
                        setViewingMomentId(null);
                      }}
                      aria-label="Delete moment"
                      className="w-9 h-9 rounded-full bg-red-500/25 text-red-300 flex items-center justify-center"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={handleCloseViewer}
                  aria-label="Close"
                  className="w-9 h-9 rounded-full bg-white/15 flex items-center justify-center"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Protected Image Stage */}
            <div className="flex-1 relative flex items-center justify-center overflow-hidden px-2">
              <img
                src={viewingMoment.imageDataUrl}
                alt="Moment"
                draggable={false}
                onContextMenu={(e) => e.preventDefault()}
                className="max-w-full max-h-full object-contain rounded-xl pointer-events-none"
              />
              <AnimatePresence>
                {burstEmoji && (
                  <motion.div
                    initial={{ scale: 0.4, opacity: 0, y: 24 }}
                    animate={{ scale: 1.5, opacity: 1, y: -24 }}
                    exit={{ scale: 2, opacity: 0, y: -70 }}
                    transition={{ duration: 0.55 }}
                    className="absolute text-5xl pointer-events-none"
                  >
                    {burstEmoji}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Footer: Uploader Viewers Drawer OR Contact Reaction + Direct Reply Bar */}
            <div className="px-4 pt-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))] bg-gradient-to-t from-black/92 via-black/75 to-transparent space-y-3">
              {viewingMoment.caption && (
                <p className="text-sm text-white text-center leading-relaxed">{viewingMoment.caption}</p>
              )}

              {viewingMoment.ownerId === 'me' ? (
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={() => setViewersSheetOpen(true)}
                    className="h-10 px-4 rounded-full bg-white/15 backdrop-blur-md border border-white/15 text-xs font-semibold inline-flex items-center gap-2 active:scale-95 transition-transform"
                  >
                    <Eye className="w-4 h-4 text-[var(--shush-accent)]" />
                    <span>
                      {viewerRows.length === 0
                        ? 'Not seen yet'
                        : `Seen by ${viewerRows.length} contact${viewerRows.length === 1 ? '' : 's'}`}
                    </span>
                    {(viewingMoment.reactions || []).length > 0 && (
                      <span className="text-white/80">
                        · {(viewingMoment.reactions || []).length} reaction
                        {(viewingMoment.reactions || []).length === 1 ? '' : 's'}
                      </span>
                    )}
                    <ChevronUp className="w-3.5 h-3.5 opacity-75" />
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {/* Quick Reactions */}
                  <div className="flex items-center justify-center gap-2">
                    {MOMENT_REACTIONS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => handleSendReaction(emoji)}
                        className={`w-10 h-10 rounded-full flex items-center justify-center text-lg active:scale-125 transition-transform ${
                          viewingMoment.myReaction === emoji
                            ? 'bg-white/25 ring-2 ring-[var(--shush-accent)]'
                            : 'bg-white/12 hover:bg-white/20'
                        }`}
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>

                  {/* Direct Reply to Moment */}
                  <form onSubmit={handleSendReply} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={replyDraft}
                      onChange={(e) => setReplyDraft(e.target.value)}
                      placeholder={`Reply to ${viewingMoment.ownerName}...`}
                      className="flex-1 h-11 px-4 rounded-full bg-white/14 border border-white/20 text-sm text-white placeholder:text-white/60 focus:outline-none focus:border-[var(--shush-accent)]"
                    />
                    <button
                      type="submit"
                      disabled={!replyDraft.trim()}
                      aria-label="Send reply"
                      className="w-11 h-11 rounded-full shush-brand-gradient text-[var(--shush-accent-fg)] flex items-center justify-center shrink-0 disabled:opacity-40 active:scale-95 transition-transform"
                    >
                      <ShushSendIcon className="w-4 h-4" />
                    </button>
                  </form>
                </div>
              )}
            </div>

            {/* Seen-By & Reactions Roster Bottom Sheet (Uploader Only) */}
            <AnimatePresence>
              {viewersSheetOpen && viewingMoment.ownerId === 'me' && (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  onClick={() => setViewersSheetOpen(false)}
                  className="absolute inset-0 z-20 bg-black/55 backdrop-blur-xs flex items-end"
                >
                  <motion.div
                    initial={{ y: '100%' }}
                    animate={{ y: 0 }}
                    exit={{ y: '100%' }}
                    transition={{ duration: 0.2 }}
                    onClick={(e) => e.stopPropagation()}
                    className="w-full max-h-[60%] rounded-t-3xl bg-[var(--shush-surface)] text-[var(--shush-fg)] border-t border-[var(--shush-border)] px-5 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))] flex flex-col"
                  >
                    <div className="w-10 h-1.5 rounded-full bg-white/20 mx-auto mb-4 shrink-0" />
                    <div className="flex items-center justify-between mb-3 shrink-0">
                      <span className="font-display font-bold text-base">
                        Seen by ({viewerRows.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => setViewersSheetOpen(false)}
                        className="w-10 h-10 rounded-full flex items-center justify-center text-[var(--shush-muted)]"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    {viewerRows.length === 0 ? (
                      <p className="text-xs text-[var(--shush-muted)] text-center py-8">
                        No contacts have opened this moment yet.
                      </p>
                    ) : (
                      <div className="overflow-y-auto no-scrollbar space-y-2.5">
                        {viewerRows.map((row) => (
                          <div
                            key={row.contactId}
                            className="flex items-center justify-between gap-3 py-1.5"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <Avatar
                                name={row.contact!.displayName}
                                initials={row.contact!.initials}
                                avatarUrl={row.contact!.avatarUrl}
                                accentTone={row.contact!.accentTone}
                                isOnline={row.contact!.isOnline}
                                size="sm"
                              />
                              <div className="min-w-0">
                                <div className="text-sm font-semibold truncate">
                                  {getContactDisplayName(row.contact!)}
                                </div>
                                <div className="text-[11px] text-[var(--shush-muted)]">
                                  {row.seenAt ? `Seen ${formatShortTime(row.seenAt)}` : 'Viewed'}
                                </div>
                              </div>
                            </div>
                            {row.emoji && <span className="text-xl shrink-0">{row.emoji}</span>}
                          </div>
                        ))}
                      </div>
                    )}
                  </motion.div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
