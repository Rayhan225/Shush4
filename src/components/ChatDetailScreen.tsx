import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ArrowLeft,
  Info,
  Plus,
  Clock,
  Check,
  CheckCheck,
  Play,
  Pause,
  Reply,
  Copy,
  Forward,
  Trash2,
  X,
  Camera,
  Image as ImageIcon,
  FileText,
  Star,
  Download,
  Sparkles,
  Smartphone,
  Shield,
  Pin,
  Smile,
  Zap,
  Pencil,
  Radio,
  Palette,
  Languages,
  Undo2,
  RotateCcw,
  Search,
  ChevronUp,
  ChevronDown,
  Eye,
  EyeOff,
  RefreshCw,
  Timer,
  BellOff,
  Video,
  BarChart3,
  MapPin,
  User,
  Calendar,
  CheckSquare,
  Square,
  PhoneCall,
  PhoneMissed,
  FolderOpen,
  Type,
  Lock,
  Volume2,
  VolumeX,
  Edit3,
  Bookmark,
} from 'lucide-react';
import type {
  ChatFontSize,
  ChatMessage,
  ChatThemeId,
  ChatWallpaperId,
  Contact,
  ContactCardData,
  CustomSticker,
  DisappearingTimerSec,
  LocationData,
  MediaDownloadPreference,
  PingKind,
  PollData,
  ReplyRef,
  ScheduledMessageItem,
  SketchStroke,
  StickerPack,
  WatchTogetherEvent,
} from '../types/shush';
import { getContactDisplayName } from '../data/seedData';
import { SHUSH_THEMES } from '../data/themes';
import { Avatar } from './Avatar';
import { formatShortTime } from './ChatListTab';
import { ProfilePreviewModal } from './ProfilePreviewModal';
import { FilePreviewModal } from './FilePreviewModal';
import { ExpressionTray } from './ExpressionTray';
import { StickerMakerModal } from './StickerMakerModal';
import { LiveSketchModal } from './LiveSketchModal';
import { WatchTogetherSheet } from './WatchTogetherSheet';
import { MediaComposerModal } from './MediaComposerModal';
import { PhotoLightboxModal, type LightboxPhotoItem } from './PhotoLightboxModal';
import { VideoNoteModal } from './VideoNoteModal';
import { PollCreatorModal } from './PollCreatorModal';
import { SharedMediaSheet } from './SharedMediaSheet';
import {
  ChatAppearanceSheet,
  ContactShareSheet,
  EmojiReactionPickerSheet,
  LinkActionSheet,
  LocationShareSheet,
  MessageInfoSheet,
  ReactionDetailsSheet,
  SelectTextSheet,
  SendOptionsSheet,
} from './ChatOverlays';
import { hapticTick } from '../transport/transportClient';
import { useBackHandler } from '../utils/backNavigation';
import {
  RichMessageText,
  deleteLastGrapheme,
  formatDaySeparator,
  formatDisappearingLabel,
  getChatFontClass,
  getWallpaperCss,
  isDifferentCalendarDay,
} from '../utils/richText';
import {
  SUPPORTED_LANGUAGES,
  getLanguageLabel,
  translateText,
} from '../utils/translator';
import {
  extractRealWaveform,
  formatDuration,
  getLocalMediaRecord,
  prepareLightAndHdImage,
  putLocalMediaRecord,
  readFileAsDataUrl,
  triggerDeviceDownload,
} from '../storage/mediaStore';
import {
  ShushCallsIcon,
  ShushMicIcon,
  ShushSendIcon,
  ShushShareIcon,
  ShushVideoIcon,
} from './ShushIcons';

interface ChatDetailScreenProps {
  contact: Contact;
  contacts: Contact[];
  messages: ChatMessage[];
  initialUnreadCount?: number;
  isOnline: boolean;
  mediaDownloadPreference: MediaDownloadPreference;
  showActiveStatus: boolean;
  showLastSeen: boolean;
  bandwidthSaver: boolean;
  recentEmojis: string[];
  customStickers: CustomSticker[];
  installedStickerPacks: StickerPack[];
  pingRippleTick: number;
  pingRippleLabel: string;
  sketchStrokes: SketchStroke[];
  autoOpenSketchTick: number;
  isPeerInSketch: boolean;
  remoteWatchEvent: WatchTogetherEvent | null;
  onUpdateMediaPreference: (pref: MediaDownloadPreference) => void;
  onBack: () => void;
  onPrewarmPeer: (contactId: string) => void;
  onTypingChange: (contactId: string, isTyping: boolean) => void;
  onSendText: (contactId: string, text: string, replyTo?: ReplyRef, opts?: { silent?: boolean }) => void;
  onSendVoice: (
    contactId: string,
    durationSec: number,
    waveform: number[],
    audioDataUrl: string,
    transcript?: string
  ) => void;
  onSendPhoto: (
    contactId: string,
    payload: {
      fileName: string;
      microPreviewDataUrl: string;
      lightDataUrl: string;
      lightBytes: number;
      hdDataUrl: string;
      hdBytes: number;
      caption: string;
      viewOnce?: boolean;
      albumGroupId?: string;
    }
  ) => void;
  onSendFile: (
    contactId: string,
    payload: {
      fileName: string;
      fileSizeBytes: number;
      mimeType: string;
      file?: Blob;
      dataUrl?: string;
    }
  ) => void;
  onEditMessage: (contactId: string, messageId: string, newText: string) => void;
  onToggleStarMessage: (contactId: string, messageId: string) => void;
  onSendPoll: (contactId: string, poll: PollData) => void;
  onVotePoll: (contactId: string, messageId: string, optionId: string) => void;
  onSendLocation: (contactId: string, location: LocationData) => void;
  onSendContactCard: (contactId: string, shared: Contact) => void;
  onSendVideoNote: (
    contactId: string,
    blob: Blob,
    durationSec: number,
    posterDataUrl?: string
  ) => void;
  onMarkViewOnceOpened: (contactId: string, messageId: string) => void;
  onSetDisappearingTimer: (contactId: string, timerSec: DisappearingTimerSec) => void;
  onSetChatWallpaper: (contactId: string, wallpaper: ChatWallpaperId, customUrl?: string) => void;
  chatFontSize: ChatFontSize;
  defaultChatWallpaper: ChatWallpaperId;
  onSetChatFontSize: (size: ChatFontSize) => void;
  scheduledMessages: ScheduledMessageItem[];
  onScheduleMessage: (
    contactId: string,
    text: string,
    scheduledFor: number,
    replyTo?: ReplyRef,
    silent?: boolean
  ) => void;
  onCancelScheduledMessage: (scheduledId: string) => void;
  onSaveVoiceTranscript: (contactId: string, messageId: string, transcript: string) => void;
  onAddContactFromCard: (card: ContactCardData) => void;
  onRetryVoiceDownload: (contactId: string, messageId: string) => Promise<string | null>;
  onPauseP2PTransfer: (transferId: string) => void;
  onResumeP2PTransfer: (transferId: string) => void;
  onCancelP2PTransfer: (transferId: string) => void;
  onMarkAttachmentSaved: (contactId: string, messageId: string) => void;
  onRemoveLocalAttachmentCopy: (contactId: string, messageId: string) => void;
  onSendSticker: (contactId: string, dataUrl: string, label?: string) => void;
  onSendGif: (contactId: string, gifUrl: string, title: string) => void;
  onSendSketchSnapshot: (contactId: string, dataUrl: string) => void;
  onShareCustomPack: (contactId: string) => void;
  onSaveCustomSticker: (dataUrl: string, label?: string) => void;
  onDeleteCustomSticker: (id: string) => void;
  onInstallStickerPack: (pack: StickerPack) => void;
  onRemoveStickerPack: (packId: string) => void;
  onRecordRecentEmoji: (emoji: string) => void;
  onSendPingTap: (contactId: string, kind: PingKind) => void;
  onSketchOpen: (contactId: string) => void;
  onSketchClose: (contactId: string) => void;
  onSketchAddStroke: (contactId: string, stroke: SketchStroke) => void;
  onSketchUndo: (contactId: string) => void;
  onSketchClear: (contactId: string) => void;
  onEmitWatchSync: (contactId: string, event: WatchTogetherEvent) => void;
  onTogglePinMessage: (contactId: string, messageId: string) => void;
  onSetChatTheme: (contactId: string, theme: ChatThemeId) => void;
  onSaveNickname: (contactId: string, nickname: string) => void;
  onUpgradePhotoToHd: (
    contactId: string,
    messageId: string,
    saveToDevice: boolean
  ) => Promise<void>;
  onDownloadFileAttachment: (
    contactId: string,
    messageId: string,
    saveToDevice: boolean
  ) => Promise<void>;
  onToggleReaction: (contactId: string, messageId: string, emoji: string) => void;
  onDeleteMessage: (contactId: string, messageId: string) => void;
  onUnsendMessage: (contactId: string, messageId: string) => void;
  onRestoreMessage: (contactId: string, message: ChatMessage) => void;
  onClearConversation?: (contactId: string, forEveryone: boolean) => void;
  onBlockContact?: (contactId: string) => void;
  onRemoveContact?: (contactId: string) => void;
  onBeforeExternalPicker?: () => void;
  preferredLanguage: string;
  onChangePreferredLanguage: (langCode: string) => void;
  onForwardMessage: (targetContactId: string, message: ChatMessage) => void;
  onToggleFavorite: (contactId: string) => void;
  onStartCall: (contactId: string, mode: 'voice' | 'video') => void;
  onSecureCopy: (text: string, label: string) => void;
  onShareInvite: (handle: string, label?: string) => void;
  onNotify: (msg: string) => void;
  focusMessageId?: string | null;
}

const DRAFTS_STORAGE_KEY = 'shush_chat_drafts_v1';

function readChatDraft(contactId: string): string {
  try {
    const raw = localStorage.getItem(DRAFTS_STORAGE_KEY);
    if (!raw) return '';
    const parsed = JSON.parse(raw) as Record<string, string>;
    return typeof parsed[contactId] === 'string' ? parsed[contactId] : '';
  } catch {
    return '';
  }
}

function writeChatDraft(contactId: string, text: string): void {
  try {
    const raw = localStorage.getItem(DRAFTS_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    if (text.trim()) {
      parsed[contactId] = text;
    } else {
      delete parsed[contactId];
    }
    localStorage.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(parsed));
  } catch {
    // Ignore storage quota errors
  }
}

const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '🔥', '🙏'];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatTransferSpeed(bps?: number): string {
  if (!bps || !Number.isFinite(bps) || bps <= 0) return '';
  if (bps < 1024 * 1024) return `${Math.max(1, Math.round(bps / 1024))} KB/s`;
  return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
}

function formatTransferEta(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '';
  if (sec < 60) return `${Math.ceil(sec)}s left`;
  const m = Math.floor(sec / 60);
  const s = Math.ceil(sec % 60);
  if (m < 60) return `${m}m ${s}s left`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m left`;
}

function pickVoiceRecorderMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return undefined;
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/ogg;codecs=opus',
    'audio/webm',
    'audio/mp4',
  ];
  return candidates.find((mime) => MediaRecorder.isTypeSupported(mime));
}

function formatRelativeLastSeen(ts: number): string {
  const diffMin = Math.max(1, Math.floor((Date.now() - ts) / 60_000));
  if (diffMin < 60) return `Last seen ${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `Last seen ${diffHr}h ago`;
  return `Last seen ${Math.floor(diffHr / 24)}d ago`;
}

export const ChatDetailScreen: React.FC<ChatDetailScreenProps> = ({
  contact,
  contacts,
  messages,
  isOnline,
  mediaDownloadPreference,
  showActiveStatus,
  showLastSeen,
  bandwidthSaver,
  recentEmojis,
  customStickers,
  installedStickerPacks,
  pingRippleTick,
  pingRippleLabel,
  sketchStrokes,
  autoOpenSketchTick,
  isPeerInSketch,
  remoteWatchEvent,
  onUpdateMediaPreference,
  onBack,
  onPrewarmPeer,
  onTypingChange,
  onSendText,
  onSendVoice,
  onSendPhoto,
  onSendFile,
  onEditMessage,
  onToggleStarMessage,
  onSendPoll,
  onVotePoll,
  onSendLocation,
  onSendContactCard,
  onSendVideoNote,
  onMarkViewOnceOpened,
  onSetDisappearingTimer,
  onSetChatWallpaper,
  chatFontSize,
  defaultChatWallpaper,
  onSetChatFontSize,
  scheduledMessages,
  onScheduleMessage,
  onCancelScheduledMessage,
  onSaveVoiceTranscript,
  onAddContactFromCard,
  onRetryVoiceDownload,
  onPauseP2PTransfer,
  onResumeP2PTransfer,
  onCancelP2PTransfer,
  onMarkAttachmentSaved,
  onRemoveLocalAttachmentCopy,
  onSendSticker,
  onSendGif,
  onSendSketchSnapshot,
  onShareCustomPack,
  onSaveCustomSticker,
  onDeleteCustomSticker,
  onInstallStickerPack,
  onRemoveStickerPack,
  onRecordRecentEmoji,
  onSendPingTap,
  onSketchOpen,
  onSketchClose,
  onSketchAddStroke,
  onSketchUndo,
  onSketchClear,
  onEmitWatchSync,
  onTogglePinMessage,
  onSetChatTheme,
  onSaveNickname,
  onUpgradePhotoToHd,
  onDownloadFileAttachment,
  onToggleReaction,
  onDeleteMessage,
  onUnsendMessage,
  onRestoreMessage,
  onClearConversation,
  onBlockContact,
  onRemoveContact,
  onBeforeExternalPicker,
  preferredLanguage,
  onChangePreferredLanguage,
  onForwardMessage,
  onToggleFavorite,
  onStartCall,
  onSecureCopy,
  onShareInvite,
  onNotify,
  initialUnreadCount = 0,
  focusMessageId = null,
}) => {
  const [draft, setDraft] = useState(() => readChatDraft(contact.id));
  const [draftUndoStack, setDraftUndoStack] = useState<string[]>([]);
  const [replyTo, setReplyTo] = useState<ReplyRef | null>(null);
  const [editingMsg, setEditingMsg] = useState<ChatMessage | null>(null);
  const [selectedMsg, setSelectedMsg] = useState<ChatMessage | null>(null);
  const [forwardingMsgs, setForwardingMsgs] = useState<ChatMessage[] | null>(null);
  const [multiSelectIds, setMultiSelectIds] = useState<string[]>([]);
  const [pendingComposerFiles, setPendingComposerFiles] = useState<File[] | null>(null);
  const [videoNoteOpen, setVideoNoteOpen] = useState(false);
  const [pollCreatorOpen, setPollCreatorOpen] = useState(false);
  const [contactShareOpen, setContactShareOpen] = useState(false);
  const [locationShareOpen, setLocationShareOpen] = useState(false);
  const [sendOptionsOpen, setSendOptionsOpen] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [sharedMediaTab, setSharedMediaTab] = useState<
    'media' | 'files' | 'voice' | 'links' | 'starred' | null
  >(null);
  const [messageInfoTarget, setMessageInfoTarget] = useState<ChatMessage | null>(null);
  const [selectTextTarget, setSelectTextTarget] = useState<string | null>(null);
  const [emojiPickerTarget, setEmojiPickerTarget] = useState<ChatMessage | null>(null);
  const [reactionDetailsTarget, setReactionDetailsTarget] = useState<ChatMessage | null>(null);
  const [activeLinkUrl, setActiveLinkUrl] = useState<string | null>(null);
  const [dragOverFiles, setDragOverFiles] = useState(false);
  const [expandedTranscripts, setExpandedTranscripts] = useState<Record<string, boolean>>({});
  const [playingVideoNoteId, setPlayingVideoNoteId] = useState<string | null>(null);
  const [mutedVideoNotes, setMutedVideoNotes] = useState<Record<string, boolean>>({});
  const [attachOpen, setAttachOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [showSafetyCode, setShowSafetyCode] = useState(false);

  // Sync per-chat draft to localStorage so Chats list shows "Draft: ..."
  useEffect(() => {
    setDraft(readChatDraft(contact.id));
    setEditingMsg(null);
    setMultiSelectIds([]);
  }, [contact.id]);

  useEffect(() => {
    if (!editingMsg) {
      writeChatDraft(contact.id, draft);
    }
  }, [contact.id, draft, editingMsg]);

  const [expressionOpen, setExpressionOpen] = useState(false);
  const [translatorOpen, setTranslatorOpen] = useState(false);
  const [composeTargetLang, setComposeTargetLang] = useState<string>(preferredLanguage || 'en');
  const [translatingDraft, setTranslatingDraft] = useState(false);
  const [msgTranslations, setMsgTranslations] = useState<
    Record<string, { text: string; detectedLang: string; targetLang: string }>
  >({});
  const [translatingMsgId, setTranslatingMsgId] = useState<string | null>(null);

  // Undo snackbar for Unsend (with brief grace window before wire wipe) and Delete for me
  const [pendingUndo, setPendingUndo] = useState<{
    kind: 'unsend' | 'delete';
    msg: ChatMessage;
  } | null>(null);
  const pendingUnsendTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingUnsendCommitRef = useRef<(() => void) | null>(null);

  const [stickerMakerOpen, setStickerMakerOpen] = useState(false);
  const [sketchOpen, setSketchOpen] = useState(false);
  const [watchOpen, setWatchOpen] = useState(false);
  const [profilePreviewOpen, setProfilePreviewOpen] = useState(false);
  const [pingPickerOpen, setPingPickerOpen] = useState(false);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const [activePinIndex, setActivePinIndex] = useState(0);
  const [nickEditDraft, setNickEditDraft] = useState(contact.nickname || '');
  const lastAutoSketchTickRef = useRef<number>(autoOpenSketchTick);
  const composerInputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (autoOpenSketchTick > lastAutoSketchTickRef.current) {
      lastAutoSketchTickRef.current = autoOpenSketchTick;
      setAttachOpen(false);
      setExpressionOpen(false);
      setSketchOpen(true);
    }
  }, [autoOpenSketchTick]);

  useEffect(() => {
    if (!focusMessageId) return;
    const t = window.setTimeout(() => {
      jumpToMessage(focusMessageId);
    }, 160);
    return () => window.clearTimeout(t);
  }, [focusMessageId, contact.id]);

  // Flush any pending unsend if user leaves chat before the 3.8s grace timer finishes
  useEffect(() => {
    return () => {
      if (pendingUnsendTimerRef.current) {
        clearTimeout(pendingUnsendTimerRef.current);
        pendingUnsendTimerRef.current = null;
      }
      if (pendingUnsendCommitRef.current) {
        const commit = pendingUnsendCommitRef.current;
        pendingUnsendCommitRef.current = null;
        commit();
      }
    };
  }, [contact.id]);

  // Accept stickers, GIFs, and photos inserted directly from ANY Android keyboard (Gboard, Samsung, SwiftKey)
  useEffect(() => {
    const onKeyboardMedia = async (ev: Event) => {
      const detail = (ev as CustomEvent<{ dataUrl?: string; mimeType?: string }>).detail;
      if (!detail?.dataUrl) return;
      const mime = (detail.mimeType || 'image/png').toLowerCase();
      hapticTick(10);
      if (mime.includes('gif')) {
        onSendGif(contact.id, detail.dataUrl, 'GIF');
        return;
      }
      if (mime.includes('webp')) {
        onSendSticker(contact.id, detail.dataUrl, 'Sticker');
        return;
      }
      try {
        const blobRes = await fetch(detail.dataUrl);
        const blob = await blobRes.blob();
        const file = new File([blob], `keyboard_${Date.now()}.png`, { type: mime });
        const prepared = await prepareLightAndHdImage(file, bandwidthSaver);
        onSendPhoto(contact.id, {
          fileName: file.name,
          ...prepared,
          caption: '',
        });
      } catch {
        onSendSticker(contact.id, detail.dataUrl, 'Image');
      }
    };
    window.addEventListener('shush:keyboard-media', onKeyboardMedia as EventListener);
    return () => {
      window.removeEventListener('shush:keyboard-media', onKeyboardMedia as EventListener);
    };
  }, [contact.id, bandwidthSaver, onSendGif, onSendSticker, onSendPhoto]);

  const [resolvedMedia, setResolvedMedia] = useState<Record<string, string>>({});
  const [lightboxMsg, setLightboxMsg] = useState<ChatMessage | null>(null);
  const [previewFileMsgId, setPreviewFileMsgId] = useState<string | null>(null);
  const [downloadingIds, setDownloadingIds] = useState<Record<string, boolean>>({});
  const [retryingVoiceIds, setRetryingVoiceIds] = useState<Record<string, boolean>>({});
  const [storagePrompt, setStoragePrompt] = useState<{
    msg: ChatMessage;
    kind: 'hd-photo' | 'file';
  } | null>(null);
  const [rememberChoice, setRememberChoice] = useState(false);

  // Android Back Arrow / Edge-Swipe Gestures: strictly ONE state back at a time
  useBackHandler(Boolean(pendingComposerFiles), 102, () => {
    setPendingComposerFiles(null);
  });
  useBackHandler(Boolean(lightboxMsg), 100, () => {
    setLightboxMsg(null);
  });
  useBackHandler(Boolean(emojiPickerTarget), 96, () => {
    setEmojiPickerTarget(null);
  });
  useBackHandler(Boolean(activeLinkUrl), 95, () => {
    setActiveLinkUrl(null);
  });
  useBackHandler(Boolean(sharedMediaTab), 94, () => {
    setSharedMediaTab(null);
  });
  useBackHandler(appearanceOpen, 93, () => {
    setAppearanceOpen(false);
  });
  useBackHandler(Boolean(messageInfoTarget), 92, () => {
    setMessageInfoTarget(null);
  });
  useBackHandler(Boolean(selectTextTarget), 92, () => {
    setSelectTextTarget(null);
  });
  useBackHandler(Boolean(reactionDetailsTarget), 92, () => {
    setReactionDetailsTarget(null);
  });
  useBackHandler(sendOptionsOpen, 92, () => {
    setSendOptionsOpen(false);
  });
  useBackHandler(contactShareOpen, 92, () => {
    setContactShareOpen(false);
  });
  useBackHandler(locationShareOpen, 92, () => {
    setLocationShareOpen(false);
  });
  useBackHandler(pollCreatorOpen, 92, () => {
    setPollCreatorOpen(false);
  });
  useBackHandler(videoNoteOpen, 96, () => {
    setVideoNoteOpen(false);
  });
  useBackHandler(Boolean(selectedMsg), 85, () => {
    setSelectedMsg(null);
  });
  useBackHandler(Boolean(forwardingMsgs), 84, () => {
    setForwardingMsgs(null);
  });
  useBackHandler(Boolean(storagePrompt), 83, () => {
    setStoragePrompt(null);
  });
  useBackHandler(pingPickerOpen, 82, () => {
    setPingPickerOpen(false);
  });
  useBackHandler(profilePreviewOpen, 82, () => {
    setProfilePreviewOpen(false);
  });
  useBackHandler(stickerMakerOpen, 82, () => {
    setStickerMakerOpen(false);
  });
  useBackHandler(sketchOpen, 82, () => {
    setSketchOpen(false);
    onSketchClose(contact.id);
  });
  useBackHandler(watchOpen, 82, () => {
    setWatchOpen(false);
  });
  useBackHandler(infoOpen, 80, () => {
    setInfoOpen(false);
  });
  useBackHandler(multiSelectIds.length > 0, 76, () => {
    setMultiSelectIds([]);
  });
  useBackHandler(Boolean(editingMsg), 70, () => {
    setEditingMsg(null);
    setDraft(readChatDraft(contact.id));
  });
  useBackHandler(attachOpen, 65, () => {
    setAttachOpen(false);
  });
  useBackHandler(expressionOpen, 62, () => {
    setExpressionOpen(false);
  });
  useBackHandler(translatorOpen, 60, () => {
    setTranslatorOpen(false);
  });
  useBackHandler(true, 40, () => {
    onBack();
  });

  // Real audio voice playback
  const [playingVoiceId, setPlayingVoiceId] = useState<string | null>(null);
  const [voiceSpeed, setVoiceSpeed] = useState<1 | 1.5 | 2>(1);
  const [voiceProgress, setVoiceProgress] = useState<Record<string, number>>({});
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const voiceSpeedRef = useRef<1 | 1.5 | 2>(1);
  voiceSpeedRef.current = voiceSpeed;
  const voiceProgressRef = useRef<Record<string, number>>({});
  voiceProgressRef.current = voiceProgress;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const resolvedMediaRef = useRef(resolvedMedia);
  resolvedMediaRef.current = resolvedMedia;
  const scrubbingVoiceIdRef = useRef<string | null>(null);

  // Real microphone voice recording (Opus speech compression + pause/resume + hold-to-record + live speech transcript)
  const [isRecording, setIsRecording] = useState(false);
  const [isRecordingPaused, setIsRecordingPaused] = useState(false);
  const [isRecordingLocked, setIsRecordingLocked] = useState(false);
  const [recordingSlideDx, setRecordingSlideDx] = useState(0);
  const [recordingSec, setRecordingSec] = useState(0);
  const [recordingBars, setRecordingBars] = useState<number[]>([]);
  const isRecordingRef = useRef(false);
  const recordingPausedRef = useRef(false);
  const recordingLockedRef = useRef(false);
  const recordingAccumMsRef = useRef(0);
  const recordingSegmentStartRef = useRef(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const analyserRef = useRef<{ ctx: AudioContext; analyser: AnalyserNode } | null>(null);
  const recordingTranscriptRef = useRef<string>('');
  const speechRecRef = useRef<{ stop: () => void } | null>(null);
  const micHoldRef = useRef<{ startX: number; startY: number; startAt: number; active: boolean } | null>(null);
  const sendHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sendHoldTriggeredRef = useRef(false);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isTypingSentRef = useRef(false);

  // Swipe-to-reply + double-tap quick-react gesture
  const [swipeMsgId, setSwipeMsgId] = useState<string | null>(null);
  const [swipeDx, setSwipeDx] = useState(0);
  const swipeDxRef = useRef(0);
  const swipeStartRef = useRef<{ x: number; y: number; msg: ChatMessage } | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTapMsgRef = useRef<{ id: string; at: number } | null>(null);

  // Instant in-conversation message search + Jump-to-Date
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const dateJumpInputRef = useRef<HTMLInputElement>(null);
  useBackHandler(searchOpen, 78, () => {
    setSearchOpen(false);
    setSearchQuery('');
  });

  const listEndRef = useRef<HTMLDivElement>(null);
  const listContainerRef = useRef<HTMLDivElement>(null);
  const unreadDividerRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef(true);
  const didInitialScrollRef = useRef(false);
  const prevMsgCountRef = useRef(messages.length);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const [newWhileScrolledUp, setNewWhileScrolledUp] = useState(0);
  const [unreadDividerMsgId] = useState<string | null>(() => {
    if (!initialUnreadCount || initialUnreadCount <= 0) return null;
    const peerMsgs = messages.filter((m) => m.sender === 'peer');
    if (peerMsgs.length === 0) return null;
    const idx = Math.max(0, peerMsgs.length - initialUnreadCount);
    return peerMsgs[idx]?.id || null;
  });
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Predictive pre-warm when opening chat
  useEffect(() => {
    onPrewarmPeer(contact.id);
    return () => {
      if (isTypingSentRef.current) {
        isTypingSentRef.current = false;
        onTypingChange(contact.id, false);
      }
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
      }
    };
  }, [contact.id, onPrewarmPeer, onTypingChange]);

  useEffect(() => {
    if (!didInitialScrollRef.current) {
      didInitialScrollRef.current = true;
      prevMsgCountRef.current = messages.length;
      requestAnimationFrame(() => {
        if (unreadDividerRef.current) {
          unreadDividerRef.current.scrollIntoView({ behavior: 'auto', block: 'center' });
        } else {
          listEndRef.current?.scrollIntoView({ behavior: 'auto' });
        }
      });
      return;
    }
    if (messages.length > prevMsgCountRef.current) {
      const addedCount = messages.length - prevMsgCountRef.current;
      const lastMsg = messages[messages.length - 1];
      if (isNearBottomRef.current || lastMsg?.sender === 'me') {
        listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
        setNewWhileScrolledUp(0);
      } else {
        setNewWhileScrolledUp((c) => c + addedCount);
      }
    }
    prevMsgCountRef.current = messages.length;
  }, [messages.length, contact.id]);

  // Hydrate HD photos, voice audio & circular video notes stored in IndexedDB
  useEffect(() => {
    let active = true;
    for (const m of messages) {
      const mediaId =
        m.attachment?.localMediaId || m.voiceNote?.mediaLocalId || m.videoNote?.localMediaId;
      if (mediaId && !resolvedMedia[mediaId]) {
        void getLocalMediaRecord(mediaId).then((val) => {
          if (active && val) {
            setResolvedMedia((prev) => (prev[mediaId] ? prev : { ...prev, [mediaId]: val }));
          }
        });
      }
    }
    return () => {
      active = false;
    };
  }, [messages, resolvedMedia]);

  // Strict mic cleanup on background/pagehide/unmount (zero battery drain)
  const abortVoiceRecording = () => {
    if (!isRecordingRef.current) return;
    isRecordingRef.current = false;
    recordingPausedRef.current = false;
    recordingLockedRef.current = false;
    recordingAccumMsRef.current = 0;
    recordingSegmentStartRef.current = 0;
    recordingTranscriptRef.current = '';
    if (speechRecRef.current) {
      try {
        speechRecRef.current.stop();
      } catch {
        // Ignore
      }
      speechRecRef.current = null;
    }
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    analyserRef.current?.ctx.close().catch(() => undefined);
    analyserRef.current = null;
    const mr = mediaRecorderRef.current;
    mediaRecorderRef.current = null;
    if (mr) {
      mr.onstop = null;
      if (mr.state !== 'inactive') {
        try {
          mr.stop();
        } catch {
          // Ignore
        }
      }
      mr.stream.getTracks().forEach((t) => t.stop());
    }
    setIsRecording(false);
    setIsRecordingPaused(false);
    setIsRecordingLocked(false);
    setRecordingSlideDx(0);
    setRecordingSec(0);
    setRecordingBars([]);
  };

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'hidden') {
        abortVoiceRecording();
        audioElRef.current?.pause();
        setPlayingVoiceId(null);
      }
    };
    const onPageHide = () => {
      abortVoiceRecording();
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', onPageHide);
      abortVoiceRecording();
    };
  }, []);

  // Live playback speed adjustment without restarting audio
  useEffect(() => {
    if (audioElRef.current) {
      audioElRef.current.playbackRate = voiceSpeed;
    }
  }, [voiceSpeed]);

  // Real voice note playback with direct IndexedDB hydration + automatic retry recovery
  useEffect(() => {
    if (!playingVoiceId) return;
    let cancelled = false;
    let activeAudio: HTMLAudioElement | null = null;

    const loadAndPlay = async () => {
      const msg = messagesRef.current.find((m) => m.id === playingVoiceId);
      if (!msg?.voiceNote) {
        if (!cancelled) setPlayingVoiceId(null);
        return;
      }

      const mediaLocalId = msg.voiceNote.mediaLocalId;
      let src =
        msg.voiceNote.audioDataUrl ||
        (mediaLocalId ? resolvedMediaRef.current[mediaLocalId] : undefined);

      // Hydrate directly from IndexedDB to avoid any race before resolvedMedia catches up
      if (!src && mediaLocalId) {
        try {
          const hydrated = await getLocalMediaRecord(mediaLocalId);
          if (hydrated) {
            src = hydrated;
            if (!cancelled) {
              setResolvedMedia((prev) =>
                prev[mediaLocalId] ? prev : { ...prev, [mediaLocalId]: hydrated }
              );
            }
          }
        } catch {
          // Continue to retry path
        }
      }

      // If still missing but recoverable blob metadata exists, fetch & decrypt it cleanly
      if (!src && msg.voiceNote.blobId && msg.voiceNote.keyB64) {
        if (!cancelled) {
          setRetryingVoiceIds((p) => ({ ...p, [msg.id]: true }));
        }
        try {
          const recovered = await onRetryVoiceDownload(contact.id, msg.id);
          if (recovered) {
            src = recovered;
            if (mediaLocalId && !cancelled) {
              setResolvedMedia((prev) => ({ ...prev, [mediaLocalId]: recovered }));
            }
          }
        } finally {
          if (!cancelled) {
            setRetryingVoiceIds((p) => ({ ...p, [msg.id]: false }));
          }
        }
      }

      if (cancelled) return;

      if (!src) {
        onNotify('Voice audio could not be loaded locally.');
        setPlayingVoiceId(null);
        return;
      }

      const audio = new Audio(src);
      audio.playbackRate = voiceSpeedRef.current;
      activeAudio = audio;
      audioElRef.current = audio;

      const applyInitialSeek = () => {
        const savedRatio = voiceProgressRef.current[playingVoiceId] || 0;
        if (savedRatio > 0.01 && savedRatio < 0.98 && Number.isFinite(audio.duration) && audio.duration > 0) {
          try {
            audio.currentTime = savedRatio * audio.duration;
          } catch {
            // Ignore seek failure before metadata ready
          }
        }
      };

      audio.onloadedmetadata = applyInitialSeek;
      audio.ontimeupdate = () => {
        if (scrubbingVoiceIdRef.current === playingVoiceId) return;
        const duration =
          Number.isFinite(audio.duration) && audio.duration > 0
            ? audio.duration
            : msg.voiceNote?.durationSec || 1;
        setVoiceProgress((p) => ({
          ...p,
          [playingVoiceId]: Math.max(0, Math.min(1, audio.currentTime / duration)),
        }));
      };
      audio.onended = () => {
        setPlayingVoiceId(null);
        setVoiceProgress((p) => ({ ...p, [playingVoiceId]: 0 }));
      };

      try {
        await audio.play();
        applyInitialSeek();
      } catch {
        if (!cancelled) setPlayingVoiceId(null);
      }
    };

    void loadAndPlay();

    return () => {
      cancelled = true;
      if (activeAudio) {
        activeAudio.pause();
        activeAudio.ontimeupdate = null;
        activeAudio.onended = null;
      }
      if (audioElRef.current === activeAudio) {
        audioElRef.current = null;
      }
    };
  }, [playingVoiceId, contact.id, onRetryVoiceDownload, onNotify]);

  const scrubVoiceAtPointer = (
    e: React.PointerEvent<HTMLDivElement>,
    msgId: string,
    fallbackDurationSec: number
  ) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    setVoiceProgress((p) => ({ ...p, [msgId]: ratio }));
    if (playingVoiceId === msgId && audioElRef.current) {
      const dur =
        Number.isFinite(audioElRef.current.duration) && audioElRef.current.duration > 0
          ? audioElRef.current.duration
          : fallbackDurationSec;
      if (dur > 0) {
        try {
          audioElRef.current.currentTime = ratio * dur;
        } catch {
          // Ignore seek errors on unbuffered streams
        }
      }
    }
  };

  const handleDraftChange = (val: string) => {
    setDraft(val);
    // Auto-resize multiline composer cleanly up to 4 lines
    requestAnimationFrame(() => {
      const el = composerInputRef.current;
      if (el) {
        el.style.height = 'auto';
        el.style.height = `${Math.min(el.scrollHeight, 108)}px`;
      }
    });
    if (val.trim().length > 0) {
      onPrewarmPeer(contact.id);
      if (!isTypingSentRef.current) {
        isTypingSentRef.current = true;
        onTypingChange(contact.id, true);
      }
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = setTimeout(() => {
        if (isTypingSentRef.current) {
          isTypingSentRef.current = false;
          onTypingChange(contact.id, false);
        }
      }, 2600);
    } else if (isTypingSentRef.current) {
      isTypingSentRef.current = false;
      onTypingChange(contact.id, false);
    }
  };

  const handleTranslateDraft = async (targetLang = composeTargetLang) => {
    const clean = draft.trim();
    if (!clean || translatingDraft) return;
    if (!isOnline) {
      onNotify('Connect online to translate text.');
      return;
    }
    setTranslatingDraft(true);
    hapticTick(8);
    try {
      const res = await translateText(clean, targetLang, 'auto');
      if (res && res.translatedText) {
        setDraftUndoStack((prev) => [...prev.slice(-8), draft]);
        handleDraftChange(res.translatedText);
      } else {
        onNotify('Could not translate right now. Try again.');
      }
    } finally {
      setTranslatingDraft(false);
    }
  };

  const handleUndoDraft = () => {
    if (draftUndoStack.length === 0) return;
    hapticTick(6);
    const prevText = draftUndoStack[draftUndoStack.length - 1];
    setDraftUndoStack((s) => s.slice(0, -1));
    handleDraftChange(prevText);
  };

  const handleTranslateMessage = async (msg: ChatMessage) => {
    if (!msg.text?.trim()) return;
    if (!isOnline) {
      onNotify('Connect online to translate messages.');
      return;
    }
    setTranslatingMsgId(msg.id);
    try {
      const res = await translateText(msg.text, preferredLanguage || 'en', 'auto');
      if (res && res.translatedText) {
        setMsgTranslations((prev) => ({
          ...prev,
          [msg.id]: {
            text: res.translatedText,
            detectedLang: res.detectedLanguage,
            targetLang: res.targetLanguage,
          },
        }));
      } else {
        onNotify('Could not translate this message right now.');
      }
    } finally {
      setTranslatingMsgId(null);
    }
  };

  const handleInitiateUnsend = (msg: ChatMessage) => {
    if (pendingUnsendTimerRef.current) {
      clearTimeout(pendingUnsendTimerRef.current);
      pendingUnsendTimerRef.current = null;
    }
    if (pendingUnsendCommitRef.current) {
      const prevCommit = pendingUnsendCommitRef.current;
      pendingUnsendCommitRef.current = null;
      prevCommit();
    }
    hapticTick(12);
    // Remove immediately from UI and start a 2.2s Undo grace window before broadcasting unsend to peer
    onDeleteMessage(contact.id, msg.id);
    setPendingUndo({ kind: 'unsend', msg });
    const commit = () => {
      onUnsendMessage(contact.id, msg.id);
    };
    pendingUnsendCommitRef.current = commit;
    pendingUnsendTimerRef.current = setTimeout(() => {
      pendingUnsendTimerRef.current = null;
      if (pendingUnsendCommitRef.current === commit) {
        pendingUnsendCommitRef.current = null;
        commit();
      }
      setPendingUndo((cur) => (cur?.msg.id === msg.id ? null : cur));
    }, 2200);
  };

  const handleInitiateDeleteLocal = (msg: ChatMessage) => {
    if (pendingUnsendTimerRef.current) {
      clearTimeout(pendingUnsendTimerRef.current);
      pendingUnsendTimerRef.current = null;
    }
    if (pendingUnsendCommitRef.current) {
      const prevCommit = pendingUnsendCommitRef.current;
      pendingUnsendCommitRef.current = null;
      prevCommit();
    }
    hapticTick(10);
    onDeleteMessage(contact.id, msg.id);
    setPendingUndo({ kind: 'delete', msg });
    pendingUnsendTimerRef.current = setTimeout(() => {
      pendingUnsendTimerRef.current = null;
      setPendingUndo((cur) => (cur?.msg.id === msg.id ? null : cur));
    }, 3000);
  };

  const handleUndoPendingRemoval = () => {
    if (!pendingUndo) return;
    if (pendingUnsendTimerRef.current) {
      clearTimeout(pendingUnsendTimerRef.current);
      pendingUnsendTimerRef.current = null;
    }
    pendingUnsendCommitRef.current = null;
    hapticTick(8);
    onRestoreMessage(contact.id, pendingUndo.msg);
    setPendingUndo(null);
  };

  const handleComposerPaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imgItem = items.find((it) => it.type.startsWith('image/'));
    if (imgItem) {
      const file = imgItem.getAsFile();
      if (file) {
        e.preventDefault();
        hapticTick(10);
        if (file.type === 'image/gif') {
          const dataUrl = await readFileAsDataUrl(file);
          onSendGif(contact.id, dataUrl, 'GIF');
          return;
        }
        if (file.type === 'image/webp') {
          const dataUrl = await readFileAsDataUrl(file);
          onSendSticker(contact.id, dataUrl, 'Sticker');
          return;
        }
        try {
          const prepared = await prepareLightAndHdImage(file, bandwidthSaver);
          onSendPhoto(contact.id, {
            fileName: file.name || `pasted_${Date.now()}.png`,
            ...prepared,
            caption: '',
          });
        } catch {
          onNotify('Could not send pasted image.');
        }
      }
    }
  };

  const handleSend = (opts?: { silent?: boolean }) => {
    const clean = draft.trim();
    if (!clean) return;
    hapticTick(8);
    if (isTypingSentRef.current) {
      isTypingSentRef.current = false;
      onTypingChange(contact.id, false);
    }
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    if (editingMsg) {
      onEditMessage(contact.id, editingMsg.id, clean);
      setEditingMsg(null);
      setDraft(readChatDraft(contact.id));
      setDraftUndoStack([]);
    } else {
      onSendText(contact.id, clean, replyTo || undefined, opts);
      setDraft('');
      writeChatDraft(contact.id, '');
      setDraftUndoStack([]);
      setReplyTo(null);
    }
    if (composerInputRef.current) {
      composerInputRef.current.style.height = 'auto';
      composerInputRef.current.focus({ preventScroll: true });
    }
  };

  const startVoiceRecording = async (locked = true) => {
    if (isRecordingRef.current) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      hapticTick(15);
      isRecordingRef.current = true;
      recordingPausedRef.current = false;
      recordingLockedRef.current = locked;
      recordingAccumMsRef.current = 0;
      recordingSegmentStartRef.current = Date.now();
      recordingTranscriptRef.current = '';
      setIsRecording(true);
      setIsRecordingPaused(false);
      setIsRecordingLocked(locked);
      setRecordingSlideDx(0);
      setRecordingSec(0);
      setRecordingBars([]);
      recordedChunksRef.current = [];

      // Optional live on-device speech-to-text capture if supported by Android WebView / browser
      try {
        const SpeechRec =
          (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown })
            .SpeechRecognition ||
          (window as unknown as { webkitSpeechRecognition?: new () => unknown })
            .webkitSpeechRecognition;
        if (SpeechRec) {
          const rec = new SpeechRec() as {
            continuous: boolean;
            interimResults: boolean;
            lang: string;
            onresult: ((ev: { results: ArrayLike<{ 0?: { transcript?: string } }> }) => void) | null;
            start: () => void;
            stop: () => void;
          };
          rec.continuous = true;
          rec.interimResults = true;
          rec.lang = preferredLanguage || navigator.language || 'en-US';
          rec.onresult = (ev) => {
            const parts: string[] = [];
            for (let i = 0; i < ev.results.length; i += 1) {
              const t = ev.results[i]?.[0]?.transcript;
              if (t) parts.push(t.trim());
            }
            recordingTranscriptRef.current = parts.join(' ').trim();
          };
          rec.start();
          speechRecRef.current = rec;
        }
      } catch {
        // Speech recognition is strictly optional
      }

      const preferredMime = pickVoiceRecorderMimeType();
      let mr: MediaRecorder;
      try {
        mr = new MediaRecorder(stream, {
          ...(preferredMime ? { mimeType: preferredMime } : {}),
          audioBitsPerSecond: 28_000,
        });
      } catch {
        mr = preferredMime ? new MediaRecorder(stream, { mimeType: preferredMime }) : new MediaRecorder(stream);
      }
      mediaRecorderRef.current = mr;
      mr.ondataavailable = (e) => {
        if (e.data.size > 0) recordedChunksRef.current.push(e.data);
      };
      mr.start(250);

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audioCtx = new AudioCtx();
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 64;
      source.connect(analyser);
      analyserRef.current = { ctx: audioCtx, analyser };
      const freqData = new Uint8Array(analyser.frequencyBinCount);

      recordTimerRef.current = setInterval(() => {
        if (recordingPausedRef.current) return;
        const elapsedMs =
          recordingAccumMsRef.current + (Date.now() - recordingSegmentStartRef.current);
        setRecordingSec(Math.max(1, Math.floor(elapsedMs / 1000)));
        analyser.getByteFrequencyData(freqData);
        const avg = freqData.reduce((a, b) => a + b, 0) / Math.max(1, freqData.length);
        const norm = Math.max(0.15, Math.min(1, avg / 140));
        setRecordingBars((prev) => [...prev.slice(-22), norm]);
      }, 180);
    } catch {
      onNotify('Allow microphone access to send voice messages.');
    }
  };

  const togglePauseVoiceRecording = () => {
    const mr = mediaRecorderRef.current;
    if (!isRecordingRef.current || !mr) return;
    hapticTick(8);
    if (!recordingPausedRef.current) {
      recordingAccumMsRef.current += Date.now() - recordingSegmentStartRef.current;
      recordingPausedRef.current = true;
      setIsRecordingPaused(true);
      if (mr.state === 'recording' && typeof mr.pause === 'function') {
        try {
          mr.pause();
        } catch {
          // Ignore browsers without pause support
        }
      }
    } else {
      recordingSegmentStartRef.current = Date.now();
      recordingPausedRef.current = false;
      setIsRecordingPaused(false);
      if (mr.state === 'paused' && typeof mr.resume === 'function') {
        try {
          mr.resume();
        } catch {
          // Ignore
        }
      }
    }
  };

  const stopVoiceRecording = (send: boolean) => {
    if (!isRecordingRef.current) return;
    const totalElapsedMs =
      recordingAccumMsRef.current +
      (recordingPausedRef.current ? 0 : Date.now() - recordingSegmentStartRef.current);
    const finalSec = Math.max(1, Math.round(totalElapsedMs / 1000));
    const capturedTranscript = recordingTranscriptRef.current.trim() || undefined;

    isRecordingRef.current = false;
    recordingPausedRef.current = false;
    recordingLockedRef.current = false;
    recordingAccumMsRef.current = 0;
    recordingSegmentStartRef.current = 0;
    recordingTranscriptRef.current = '';
    if (speechRecRef.current) {
      try {
        speechRecRef.current.stop();
      } catch {
        // Ignore
      }
      speechRecRef.current = null;
    }
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    analyserRef.current?.ctx.close().catch(() => undefined);
    analyserRef.current = null;

    const mr = mediaRecorderRef.current;
    mediaRecorderRef.current = null;
    setIsRecording(false);
    setIsRecordingPaused(false);
    setIsRecordingLocked(false);
    setRecordingSlideDx(0);
    setRecordingSec(0);
    setRecordingBars([]);

    if (mr && mr.state !== 'inactive') {
      mr.onstop = async () => {
        mr.stream.getTracks().forEach((t) => t.stop());
        if (!send) return;
        const blob = new Blob(recordedChunksRef.current, { type: mr.mimeType || 'audio/webm;codecs=opus' });
        const [waveform, dataUrl] = await Promise.all([
          extractRealWaveform(blob, 28),
          readFileAsDataUrl(blob),
        ]);
        hapticTick(10);
        onSendVoice(contact.id, finalSec, waveform, dataUrl, capturedTranscript);
      };
      try {
        if (mr.state === 'paused' && typeof mr.resume === 'function') {
          mr.resume();
        }
      } catch {
        // Ignore
      }
      mr.stop();
    } else if (mr) {
      mr.stream.getTracks().forEach((t) => t.stop());
    }
  };

  const handlePhotoFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    if (picked.length === 0) return;
    setAttachOpen(false);
    hapticTick(8);
    // Open native Pre-Send Media Composer (supports captions, View-Once, rotate/crop/draw/blur, multi-photo!)
    setPendingComposerFiles(picked);
  };

  const handleSendComposedMedia = async (
    items: { file: File; caption: string; viewOnce: boolean }[]
  ) => {
    setPendingComposerFiles(null);
    const albumGroupId = items.length > 1 ? `alb-${Date.now()}` : undefined;
    for (const item of items) {
      if (item.file.type.startsWith('video/')) {
        onSendFile(contact.id, {
          fileName: item.file.name || `video_${Date.now()}.mp4`,
          fileSizeBytes: item.file.size,
          mimeType: item.file.type || 'video/mp4',
          file: item.file,
        });
      } else {
        try {
          const prepared = await prepareLightAndHdImage(item.file, bandwidthSaver);
          onSendPhoto(contact.id, {
            fileName: item.file.name || `photo_${Date.now()}.jpg`,
            ...prepared,
            caption: item.caption,
            viewOnce: item.viewOnce || undefined,
            albumGroupId,
          });
        } catch {
          onNotify('Could not process one of the selected photos.');
        }
      }
    }
  };

  const handleGeneralFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    if (picked.length === 0) return;
    setAttachOpen(false);
    hapticTick(10);
    for (const file of picked) {
      onSendFile(contact.id, {
        fileName: file.name,
        fileSizeBytes: file.size,
        mimeType: file.type || 'application/octet-stream',
        file,
      });
    }
  };

  const handleDropFiles = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOverFiles(false);
    const files = Array.from(e.dataTransfer?.files || []);
    if (files.length === 0) return;
    const mediaFiles = files.filter(
      (f) => f.type.startsWith('image/') || f.type.startsWith('video/')
    );
    const otherFiles = files.filter(
      (f) => !f.type.startsWith('image/') && !f.type.startsWith('video/')
    );
    if (mediaFiles.length > 0) {
      setPendingComposerFiles(mediaFiles);
    }
    for (const f of otherFiles) {
      onSendFile(contact.id, {
        fileName: f.name,
        fileSizeBytes: f.size,
        mimeType: f.type || 'application/octet-stream',
        file: f,
      });
    }
  };

  const executeMediaDownload = async (
    msg: ChatMessage,
    kind: 'hd-photo' | 'file',
    saveToDevice: boolean
  ) => {
    setDownloadingIds((p) => ({ ...p, [msg.id]: true }));
    try {
      if (kind === 'hd-photo') {
        await onUpgradePhotoToHd(contact.id, msg.id, saveToDevice);
      } else {
        await onDownloadFileAttachment(contact.id, msg.id, saveToDevice);
      }
    } finally {
      setDownloadingIds((p) => ({ ...p, [msg.id]: false }));
    }
  };

  const requestMediaDownload = (msg: ChatMessage, kind: 'hd-photo' | 'file') => {
    if (downloadingIds[msg.id]) return;
    if (kind === 'file') {
      const att = msg.attachment;
      if (att?.localMediaId) {
        hapticTick(8);
        setPreviewFileMsgId(msg.id);
        return;
      }
      if (att?.transferMode === 'p2p' && att.transferId) {
        if (att.transferState === 'completed') {
          onNotify('Local copy was removed from this device.');
          return;
        }
        if (att.transferState === 'paused' || att.transferState === 'failed' || att.transferState === 'waiting-peer') {
          hapticTick(8);
          onResumeP2PTransfer(att.transferId);
        }
        return;
      }
    }
    if (mediaDownloadPreference === 'ask') {
      setRememberChoice(false);
      setStoragePrompt({ msg, kind });
    } else {
      void executeMediaDownload(msg, kind, mediaDownloadPreference === 'device');
    }
  };

  const toggleMultiSelect = (msgId: string) => {
    hapticTick(6);
    setMultiSelectIds((prev) =>
      prev.includes(msgId) ? prev.filter((id) => id !== msgId) : [...prev, msgId]
    );
  };

  const handlePointerDownMsg = (e: React.PointerEvent, msg: ChatMessage) => {
    if (multiSelectIds.length > 0) return;
    swipeDxRef.current = 0;
    swipeStartRef.current = { x: e.clientX, y: e.clientY, msg };
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = setTimeout(() => {
      hapticTick(18);
      setSelectedMsg(msg);
      swipeStartRef.current = null;
      swipeDxRef.current = 0;
      setSwipeDx(0);
      setSwipeMsgId(null);
    }, 450);
  };

  const handlePointerMoveMsg = (e: React.PointerEvent) => {
    if (!swipeStartRef.current) return;
    const dx = e.clientX - swipeStartRef.current.x;
    const dy = Math.abs(e.clientY - swipeStartRef.current.y);
    if (dy > 14 || Math.abs(dx) > 10) {
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    }
    const isOutgoing = swipeStartRef.current.msg.sender === 'me';
    // Swipe right on any message, or swipe left on outgoing messages
    if (dy < 28 && (dx > 8 || (isOutgoing && dx < -8))) {
      const clamped = dx > 0 ? Math.min(60, dx) : Math.max(-60, dx);
      swipeDxRef.current = clamped;
      setSwipeMsgId(swipeStartRef.current.msg.id);
      setSwipeDx(clamped);
    }
  };

  const handlePointerUpMsg = () => {
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    const currentDx = swipeDxRef.current;
    if (swipeStartRef.current && Math.abs(currentDx) >= 34) {
      const m = swipeStartRef.current.msg;
      hapticTick(12);
      const previewText =
        m.type === 'voice'
          ? 'Voice message'
          : m.type === 'image'
            ? m.viewOnce
              ? 'View-once photo'
              : 'Photo'
            : m.type === 'video-note'
              ? 'Video note'
              : m.type === 'poll'
                ? `Poll: ${m.poll?.question || ''}`
                : m.type === 'location'
                  ? m.location?.label || 'Shared location'
                  : m.type === 'contact-card'
                    ? m.contactCard?.displayName || 'Contact'
                    : m.attachment?.mimeType?.startsWith('video/')
                      ? 'Video'
                      : m.text || m.attachment?.fileName || 'Attachment';
      setReplyTo({
        messageId: m.id,
        senderName: m.sender === 'me' ? 'You' : contact.displayName,
        preview: previewText,
      });
      requestAnimationFrame(() => composerInputRef.current?.focus({ preventScroll: true }));
    } else if (swipeStartRef.current && Math.abs(currentDx) < 8) {
      // Double-tap a message to quick-react ❤️
      const m = swipeStartRef.current.msg;
      if (m.type !== 'call-event') {
        const now = Date.now();
        const prevTap = lastTapMsgRef.current;
        if (prevTap && prevTap.id === m.id && now - prevTap.at < 280) {
          lastTapMsgRef.current = null;
          hapticTick(10);
          onToggleReaction(contact.id, m.id, '❤️');
        } else {
          lastTapMsgRef.current = { id: m.id, at: now };
        }
      }
    }
    swipeStartRef.current = null;
    swipeDxRef.current = 0;
    setSwipeMsgId(null);
    setSwipeDx(0);
  };

  const getDisplayImageUrl = (msg: ChatMessage): string | undefined => {
    const att = msg.attachment;
    if (!att) return undefined;
    if (att.localMediaId && resolvedMedia[att.localMediaId]) {
      return resolvedMedia[att.localMediaId];
    }
    return att.lightDataUrl || att.microPreviewDataUrl;
  };

  const galleryLightboxPhotos = useMemo<LightboxPhotoItem[]>(() => {
    return messages
      .filter((m) => (m.type === 'image' || m.type === 'sketch') && !m.viewOnce && !m.viewOnceOpened)
      .map((m) => {
        const att = m.attachment;
        const src =
          (att?.localMediaId && resolvedMedia[att.localMediaId]) ||
          att?.lightDataUrl ||
          att?.microPreviewDataUrl ||
          '';
        return {
          messageId: m.id,
          src,
          caption: m.text || undefined,
          senderName: m.sender === 'me' ? 'You' : getContactDisplayName(contact),
          timestamp: m.timestamp,
          hdAvailable: att?.hdAvailable,
          hdDownloaded: att?.hdDownloaded,
          fileName: att?.fileName,
        };
      })
      .filter((it) => Boolean(it.src));
  }, [messages, resolvedMedia, contact]);

  const shownName = getContactDisplayName(contact);

  const jumpToMessage = (messageId: string) => {
    const el = document.querySelector(`[data-msg-id="${CSS.escape(messageId)}"]`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setHighlightedMsgId(messageId);
      hapticTick(8);
      setTimeout(() => {
        setHighlightedMsgId((curr) => (curr === messageId ? null : curr));
      }, 1500);
    } else {
      onNotify('Original message is no longer in this chat.');
    }
  };

  const pinnedMessages = (contact.pinnedMessageIds || [])
    .map((id) => messages.find((m) => m.id === id))
    .filter((m): m is ChatMessage => Boolean(m));
  const currentPinned = pinnedMessages.length > 0 ? pinnedMessages[activePinIndex % pinnedMessages.length] : null;

  const isVisibleOnline = showActiveStatus && contact.isOnline;
  const activeWallpaper = contact.chatWallpaper || defaultChatWallpaper || 'none';
  const wallpaperStyle = getWallpaperCss(activeWallpaper, contact.customWallpaperUrl);
  const disappearingSec = (contact.disappearingTimerSec || 0) as DisappearingTimerSec;
  const statusLine = contact.isSelfNotes
    ? 'Encrypted private notes · Only on your devices'
    : contact.isTyping
      ? 'typing...'
      : isVisibleOnline
        ? 'Active now'
        : showLastSeen && contact.lastSeenAt
          ? formatRelativeLastSeen(contact.lastSeenAt)
          : 'Messages deliver automatically';

  const selectedMultiMessages = useMemo(
    () => messages.filter((m) => multiSelectIds.includes(m.id)),
    [messages, multiSelectIds]
  );

  return (
    <motion.div
      data-theme={contact.chatTheme && contact.chatTheme !== 'default' ? contact.chatTheme : undefined}
      initial={{ opacity: 0, x: 20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 20 }}
      transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
      className="flex flex-col h-full bg-[var(--shush-bg)] text-[var(--shush-fg)] relative overflow-hidden"
    >
      {/* Subtle Visual Ping Ripple Ring (auto-fades; single notification banner handled at App level) */}
      {pingRippleTick > 0 && pingRippleLabel && (
        <div
          key={`ripple-${pingRippleTick}`}
          className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center overflow-hidden"
        >
          <div className="w-40 h-40 rounded-full border-2 border-[var(--shush-accent)] bg-[var(--shush-accent)]/15 animate-shush-ripple" />
        </div>
      )}

      {/* Floating Header (switches cleanly into Android Multi-Select Action Bar when selecting) */}
      {multiSelectIds.length > 0 ? (
        <header className="shrink-0 min-h-[56px] px-2 pt-[calc(0.6rem+env(safe-area-inset-top))] pb-2 flex items-center justify-between gap-1 bg-[var(--shush-surface)] border-b border-[var(--shush-border)] z-20 select-none">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setMultiSelectIds([])}
              aria-label="Exit selection"
              className="w-11 h-11 rounded-full flex items-center justify-center text-[var(--shush-fg)] hover:bg-[var(--shush-elevated)] active:scale-95"
            >
              <X className="w-5 h-5" />
            </button>
            <span className="font-display font-bold text-[16px] tabular-nums">
              {multiSelectIds.length} selected
            </span>
          </div>
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => {
                hapticTick(8);
                selectedMultiMessages.forEach((m) => onToggleStarMessage(contact.id, m.id));
                setMultiSelectIds([]);
                onNotify('Updated starred messages.');
              }}
              aria-label="Star selected"
              className="w-11 h-11 rounded-full flex items-center justify-center text-[var(--shush-fg)] hover:bg-[var(--shush-elevated)] active:scale-95"
            >
              <Star className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => {
                const combined = selectedMultiMessages
                  .map((m) => m.text || m.attachment?.fileName || `[${m.type}]`)
                  .join('\n');
                if (combined) onSecureCopy(combined, `${selectedMultiMessages.length} messages`);
                setMultiSelectIds([]);
              }}
              aria-label="Copy selected"
              className="w-11 h-11 rounded-full flex items-center justify-center text-[var(--shush-fg)] hover:bg-[var(--shush-elevated)] active:scale-95"
            >
              <Copy className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setForwardingMsgs(selectedMultiMessages);
                setMultiSelectIds([]);
              }}
              aria-label="Forward selected"
              className="w-11 h-11 rounded-full flex items-center justify-center text-[var(--shush-fg)] hover:bg-[var(--shush-elevated)] active:scale-95"
            >
              <Forward className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => {
                hapticTick(12);
                selectedMultiMessages.forEach((m) => onDeleteMessage(contact.id, m.id));
                setMultiSelectIds([]);
                onNotify(`Deleted ${selectedMultiMessages.length} message${selectedMultiMessages.length === 1 ? '' : 's'}.`);
              }}
              aria-label="Delete selected"
              className="w-11 h-11 rounded-full flex items-center justify-center text-rose-400 hover:bg-rose-500/10 active:scale-95"
            >
              <Trash2 className="w-5 h-5" />
            </button>
          </div>
        </header>
      ) : (
        <header className="shrink-0 min-h-[56px] px-2 pt-[calc(0.6rem+env(safe-area-inset-top))] pb-2 flex items-center justify-between gap-1 bg-[var(--shush-bg)]/95 backdrop-blur-md border-b border-[var(--shush-border)] z-20 select-none">
          <div className="flex items-center gap-1 min-w-0 flex-1">
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to chats"
              className="w-11 h-11 rounded-full flex items-center justify-center text-[var(--shush-fg)] hover:bg-[var(--shush-surface)] active:scale-95 transition-all shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>

            {contact.isSelfNotes ? (
              <div className="w-9 h-9 rounded-full bg-[var(--shush-accent-soft)] border border-[var(--shush-accent)]/35 text-[var(--shush-accent)] flex items-center justify-center shrink-0">
                <Bookmark className="w-4 h-4" />
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setProfilePreviewOpen(true)}
                aria-label={`Preview ${shownName}'s profile picture`}
                className="shrink-0 rounded-full active:scale-95 transition-transform"
              >
                <Avatar
                  name={shownName}
                  initials={contact.initials}
                  avatarUrl={contact.avatarUrl}
                  accentTone={contact.accentTone}
                  isOnline={isVisibleOnline}
                  size="sm"
                />
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setNickEditDraft(contact.nickname || '');
                setInfoOpen(true);
              }}
              className="flex items-center min-w-0 flex-1 text-left py-1 pl-2 rounded-xl"
            >
              <div className="min-w-0 flex-1">
                <div className="font-display font-semibold text-[15.5px] leading-tight truncate flex items-center gap-1.5">
                  <span className="truncate">{shownName}</span>
                  {disappearingSec > 0 && (
                    <Timer className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  )}
                </div>
                <div
                  className={`text-[11.5px] truncate leading-tight mt-0.5 ${
                    contact.isTyping
                      ? 'text-[var(--shush-accent)] font-medium'
                      : isVisibleOnline
                        ? 'text-[var(--shush-secondary)]'
                        : 'text-[var(--shush-muted)]'
                  }`}
                >
                  {disappearingSec > 0
                    ? `${statusLine} · Disappears ${formatDisappearingLabel(disappearingSec)}`
                    : statusLine}
                </div>
              </div>
            </button>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                hapticTick(6);
                setSearchOpen((v) => {
                  if (v) setSearchQuery('');
                  return !v;
                });
              }}
              aria-label="Search in conversation"
              className={`w-10 h-11 rounded-full flex items-center justify-center hover:bg-[var(--shush-surface)] active:scale-95 transition-all ${
                searchOpen ? 'text-[var(--shush-accent)]' : 'text-[var(--shush-fg)]'
              }`}
            >
              <Search className="w-[18px] h-[18px]" />
            </button>
            {!contact.isSelfNotes && (
              <>
                <button
                  type="button"
                  onClick={() => onStartCall(contact.id, 'voice')}
                  aria-label="Voice call"
                  className="w-10 h-11 rounded-full flex items-center justify-center text-[var(--shush-fg)] hover:bg-[var(--shush-surface)] active:scale-95 transition-all"
                >
                  <ShushCallsIcon className="w-[19px] h-[19px]" />
                </button>
                <button
                  type="button"
                  onClick={() => onStartCall(contact.id, 'video')}
                  aria-label="Video call"
                  className="w-10 h-11 rounded-full flex items-center justify-center text-[var(--shush-fg)] hover:bg-[var(--shush-surface)] active:scale-95 transition-all"
                >
                  <ShushVideoIcon className="w-[20px] h-[20px]" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                setNickEditDraft(contact.nickname || '');
                setInfoOpen(true);
              }}
              aria-label="Contact info"
              className="w-10 h-11 rounded-full flex items-center justify-center text-[var(--shush-muted)] hover:bg-[var(--shush-surface)] active:scale-95 transition-all"
            >
              <Info className="w-[19px] h-[19px]" />
            </button>
          </div>
        </header>
      )}

      {/* Instant In-Conversation Message Search */}
      {searchOpen && (() => {
        const q = searchQuery.trim().toLowerCase();
        const matches = q
          ? messages.filter((m) => {
              const txt = (m.text || '').toLowerCase();
              const fname = (m.attachment?.fileName || '').toLowerCase();
              const trans = (msgTranslations[m.id]?.text || '').toLowerCase();
              return txt.includes(q) || fname.includes(q) || trans.includes(q);
            })
          : [];
        const total = matches.length;
        const safeIdx = total > 0 ? Math.min(activeMatchIdx, total - 1) : 0;
        const stepMatch = (delta: number) => {
          if (total === 0) return;
          const next = (safeIdx + delta + total) % total;
          setActiveMatchIdx(next);
          jumpToMessage(matches[next].id);
        };
        return (
          <div className="shrink-0 px-3 py-2 bg-[var(--shush-surface)] border-b border-[var(--shush-border)] flex items-center gap-2 z-15">
            <div className="flex-1 h-9 px-3 rounded-xl bg-[var(--shush-bg)] border border-[var(--shush-border)] flex items-center gap-2 focus-within:border-[var(--shush-accent)]">
              <Search className="w-3.5 h-3.5 text-[var(--shush-muted)] shrink-0" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  const val = e.target.value;
                  setSearchQuery(val);
                  setActiveMatchIdx(0);
                  const clean = val.trim().toLowerCase();
                  if (clean) {
                    const hit = messages.find((m) => {
                      const txt = (m.text || '').toLowerCase();
                      const fname = (m.attachment?.fileName || '').toLowerCase();
                      const trans = (msgTranslations[m.id]?.text || '').toLowerCase();
                      return txt.includes(clean) || fname.includes(clean) || trans.includes(clean);
                    });
                    if (hit) jumpToMessage(hit.id);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    stepMatch(-1);
                  } else if (e.key === 'Escape') {
                    setSearchOpen(false);
                    setSearchQuery('');
                  }
                }}
                placeholder="Search messages in chat…"
                autoFocus
                className="flex-1 bg-transparent text-xs text-[var(--shush-fg)] placeholder:text-[var(--shush-muted)] outline-none"
              />
              {q && (
                <span className="text-[10.5px] font-mono tabular-nums text-[var(--shush-muted)] shrink-0">
                  {total > 0 ? `${safeIdx + 1}/${total}` : '0/0'}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                hapticTick(6);
                const el = dateJumpInputRef.current as (HTMLInputElement & { showPicker?: () => void }) | null;
                if (el?.showPicker) el.showPicker();
                else el?.click();
              }}
              aria-label="Jump to date"
              title="Jump to date"
              className="w-8 h-8 rounded-lg bg-[var(--shush-elevated)] text-[var(--shush-fg)] flex items-center justify-center shrink-0"
            >
              <Calendar className="w-4 h-4" />
            </button>
            <input
              ref={dateJumpInputRef}
              type="date"
              className="sr-only"
              onChange={(e) => {
                if (!e.target.value) return;
                const targetTs = new Date(`${e.target.value}T00:00:00`).getTime();
                const hit = messages.find((m) => m.timestamp >= targetTs);
                if (hit) {
                  jumpToMessage(hit.id);
                } else {
                  onNotify('No messages on or after that date.');
                }
                e.target.value = '';
              }}
            />
            <button
              type="button"
              disabled={total === 0}
              onClick={() => stepMatch(-1)}
              aria-label="Previous match"
              className="w-8 h-8 rounded-lg bg-[var(--shush-elevated)] text-[var(--shush-fg)] disabled:opacity-35 flex items-center justify-center"
            >
              <ChevronUp className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={total === 0}
              onClick={() => stepMatch(1)}
              aria-label="Next match"
              className="w-8 h-8 rounded-lg bg-[var(--shush-elevated)] text-[var(--shush-fg)] disabled:opacity-35 flex items-center justify-center"
            >
              <ChevronDown className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setSearchOpen(false);
                setSearchQuery('');
              }}
              aria-label="Close search"
              className="w-8 h-8 rounded-lg text-[var(--shush-muted)] flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        );
      })()}

      {/* Pinned Message Bar (Tap to jump & highlight) */}
      {currentPinned && (
        <div className="shrink-0 px-3.5 py-2 bg-[var(--shush-surface)] border-b border-[var(--shush-border)] flex items-center justify-between gap-2 z-10">
          <button
            type="button"
            onClick={() => {
              jumpToMessage(currentPinned.id);
              if (pinnedMessages.length > 1) {
                setActivePinIndex((i) => (i + 1) % pinnedMessages.length);
              }
            }}
            className="flex items-center gap-2 min-w-0 flex-1 text-left"
          >
            <Pin className="w-3.5 h-3.5 text-[var(--shush-accent)] shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="text-[10.5px] font-semibold text-[var(--shush-accent)]">
                Pinned {pinnedMessages.length > 1 ? `(${(activePinIndex % pinnedMessages.length) + 1}/${pinnedMessages.length})` : 'message'}
              </div>
              <div className="text-xs text-[var(--shush-muted)] truncate">
                {currentPinned.text || currentPinned.attachment?.fileName || currentPinned.type}
              </div>
            </div>
          </button>
          <button
            type="button"
            onClick={() => onTogglePinMessage(contact.id, currentPinned.id)}
            aria-label="Unpin message"
            className="w-7 h-7 rounded-lg text-[var(--shush-muted)] flex items-center justify-center shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Message Stream with Custom Chat Wallpaper & Drag-and-Drop Support */}
      <div
        ref={listContainerRef}
        style={wallpaperStyle}
        onDragOver={(e) => {
          e.preventDefault();
          if (!dragOverFiles) setDragOverFiles(true);
        }}
        onDragLeave={() => setDragOverFiles(false)}
        onDrop={handleDropFiles}
        onScroll={(e) => {
          const el = e.currentTarget;
          const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
          isNearBottomRef.current = distFromBottom < 120;
          setShowScrollDown(distFromBottom > 240);
          if (distFromBottom < 80) {
            setNewWhileScrolledUp(0);
          }
        }}
        className="flex-1 overflow-y-auto no-scrollbar px-3.5 py-4 space-y-1 relative"
      >
        {dragOverFiles && (
          <div className="pointer-events-none sticky inset-0 z-30 h-full min-h-[240px] rounded-3xl border-2 border-dashed border-[var(--shush-accent)] bg-[var(--shush-bg)]/85 backdrop-blur-sm flex flex-col items-center justify-center gap-2">
            <ImageIcon className="w-9 h-9 text-[var(--shush-accent)]" />
            <div className="font-display font-bold text-sm text-[var(--shush-fg)]">
              Drop files or photos to send
            </div>
          </div>
        )}

        {messages.length === 0 ? (
          <div className="py-16 text-center px-6">
            <div className="flex justify-center">
              {contact.isSelfNotes ? (
                <div className="w-16 h-16 rounded-full bg-[var(--shush-accent-soft)] border border-[var(--shush-accent)]/35 text-[var(--shush-accent)] flex items-center justify-center">
                  <Bookmark className="w-7 h-7" />
                </div>
              ) : (
                <Avatar
                  name={contact.displayName}
                  initials={contact.initials}
                  avatarUrl={contact.avatarUrl}
                  accentTone={contact.accentTone}
                  isOnline={isVisibleOnline}
                  size="lg"
                />
              )}
            </div>
            <div className="font-display font-bold text-base mt-3">{shownName}</div>
            <p className="text-xs text-[var(--shush-muted)] mt-1">
              {contact.isSelfNotes
                ? 'Save private notes, links, voice memos, photos, and files encrypted on your device.'
                : 'Messages and calls here stay strictly between the two of you.'}
            </p>
          </div>
        ) : (
          messages.map((msg, idx) => {
            const prev = messages[idx - 1];
            const next = messages[idx + 1];
            const showDayHeader = idx === 0 || (prev && isDifferentCalendarDay(prev.timestamp, msg.timestamp));
            const samePrev =
              !showDayHeader &&
              prev &&
              prev.type !== 'call-event' &&
              msg.type !== 'call-event' &&
              prev.sender === msg.sender &&
              msg.timestamp - prev.timestamp < 3 * 60 * 1000;
            const sameNext =
              next &&
              next.type !== 'call-event' &&
              msg.type !== 'call-event' &&
              !isDifferentCalendarDay(msg.timestamp, next.timestamp) &&
              next.sender === msg.sender &&
              next.timestamp - msg.timestamp < 3 * 60 * 1000;
            const isMe = msg.sender === 'me';
            const isSwiping = swipeMsgId === msg.id;
            const isMultiSelected = multiSelectIds.includes(msg.id);
            const reactionEntries = Object.entries(msg.reactions || {}).filter(
              ([, list]) => list.length > 0
            );
            const isPlaying = playingVoiceId === msg.id;
            const prog = voiceProgress[msg.id] || 0;
            const imgSrc = getDisplayImageUrl(msg);
            const isDownloading = Boolean(downloadingIds[msg.id]);
            const hdProg = msg.attachment?.hdProgress;

            const isPinned = (contact.pinnedMessageIds || []).includes(msg.id);
            const isHighlighted = highlightedMsgId === msg.id;
            const isVideoFile =
              msg.type === 'file' && Boolean(msg.attachment?.mimeType?.toLowerCase().startsWith('video/'));
            const isFramelessMedia =
              !isPinned &&
              !msg.replyTo &&
              !msg.viewOnce &&
              ((msg.type === 'sticker' && !msg.attachment?.sharedPack) ||
                msg.type === 'gif' ||
                msg.type === 'sketch' ||
                msg.type === 'video-note' ||
                (msg.type === 'image' && !msg.text) ||
                (isVideoFile && Boolean(imgSrc)));
            const translation = msgTranslations[msg.id];
            const isTranslatingThis = translatingMsgId === msg.id;

            // Centered In-Chat Call Event Bubble
            if (msg.type === 'call-event' && msg.callEvent) {
              const ce = msg.callEvent;
              const isMissed =
                ce.direction === 'missed' ||
                ce.endReason === 'declined' ||
                ce.endReason === 'no-answer';
              return (
                <React.Fragment key={msg.id}>
                  {showDayHeader && (
                    <div className="my-3 flex items-center justify-center select-none">
                      <span className="text-[11px] font-medium text-[var(--shush-muted)] tracking-wide">
                        {formatDaySeparator(msg.timestamp)}
                      </span>
                    </div>
                  )}
                  <div data-msg-id={msg.id} className="my-2.5 flex justify-center select-none">
                    <button
                      type="button"
                      onClick={() => onStartCall(contact.id, ce.mode)}
                      className="px-3.5 py-2 rounded-2xl bg-[var(--shush-surface)]/90 border border-[var(--shush-border)] flex items-center gap-2.5 active:scale-95 transition-transform"
                    >
                      <div
                        className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                          isMissed
                            ? 'bg-rose-500/15 text-rose-400'
                            : 'bg-[var(--shush-accent-soft)] text-[var(--shush-accent)]'
                        }`}
                      >
                        {isMissed ? (
                          <PhoneMissed className="w-4 h-4" />
                        ) : ce.mode === 'video' ? (
                          <Video className="w-4 h-4" />
                        ) : (
                          <PhoneCall className="w-4 h-4" />
                        )}
                      </div>
                      <div className="text-left">
                        <div className="text-[12.5px] font-semibold text-[var(--shush-fg)]">
                          {isMissed
                            ? `Missed ${ce.mode} call`
                            : `${ce.mode === 'video' ? 'Video' : 'Voice'} call`}
                        </div>
                        <div className="text-[11px] text-[var(--shush-muted)] font-mono tabular-nums">
                          {ce.durationSec > 0 ? formatDuration(ce.durationSec) : ce.direction} ·{' '}
                          {formatShortTime(msg.timestamp)} · Tap to call back
                        </div>
                      </div>
                    </button>
                  </div>
                </React.Fragment>
              );
            }

            return (
              <React.Fragment key={msg.id}>
                {showDayHeader && (
                  <div className="my-3 flex items-center justify-center select-none">
                    <span className="text-[11px] font-medium text-[var(--shush-muted)] tracking-wide">
                      {formatDaySeparator(msg.timestamp)}
                    </span>
                  </div>
                )}
                {msg.id === unreadDividerMsgId && (
                  <div ref={unreadDividerRef} className="my-3 flex items-center justify-center">
                    <span className="px-3.5 py-1 rounded-full bg-[var(--shush-accent-soft)] border border-[var(--shush-accent)]/30 text-[11px] font-semibold text-[var(--shush-accent)] shadow-sm">
                      {initialUnreadCount} unread message{initialUnreadCount === 1 ? '' : 's'}
                    </span>
                  </div>
                )}
              <div
                data-msg-id={msg.id}
                onClick={multiSelectIds.length > 0 ? () => toggleMultiSelect(msg.id) : undefined}
                className={`relative flex flex-col touch-pan-y ${isMe ? 'items-end' : 'items-start'} ${
                  samePrev ? 'mt-0.5' : 'mt-3'
                } ${isMultiSelected ? 'bg-[var(--shush-accent-soft)]/50 -mx-3.5 px-3.5 py-1 rounded-2xl' : ''}`}
                onPointerDown={(e) => handlePointerDownMsg(e, msg)}
                onPointerMove={handlePointerMoveMsg}
                onPointerUp={handlePointerUpMsg}
                onPointerCancel={handlePointerUpMsg}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setSelectedMsg(msg);
                }}
              >
                {multiSelectIds.length > 0 && (
                  <div className={`mb-1 flex items-center gap-1 text-[11px] font-semibold ${isMultiSelected ? 'text-[var(--shush-accent)]' : 'text-[var(--shush-muted)]'}`}>
                    {isMultiSelected ? <CheckSquare className="w-4 h-4" /> : <Square className="w-4 h-4" />}
                  </div>
                )}

                {isSwiping && Math.abs(swipeDx) > 14 && (
                  <div
                    style={{ opacity: Math.min(1, Math.abs(swipeDx) / 36) }}
                    className={`absolute ${swipeDx > 0 ? 'left-1' : 'right-1'} top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] flex items-center justify-center pointer-events-none`}
                  >
                    <Reply className="w-4 h-4" />
                  </div>
                )}

                <div
                  style={isSwiping ? { transform: `translateX(${swipeDx}px)` } : undefined}
                  className={`max-w-[82%] transition-transform duration-75 select-none ${
                    isHighlighted ? 'shush-msg-highlight ring-2 ring-[var(--shush-accent)] rounded-[20px]' : ''
                  } ${
                    isFramelessMedia
                      ? 'bg-transparent p-0'
                      : isMe
                        ? `shush-bubble-out-bg text-[var(--shush-bubble-out-fg)] rounded-[18px] ${
                            sameNext ? 'rounded-br-[12px]' : 'rounded-br-[4px]'
                          } px-3.5 py-2.5 shadow-xs`
                        : `bg-[var(--shush-bubble-in)] text-[var(--shush-fg)] rounded-[18px] ${
                            sameNext ? 'rounded-bl-[12px]' : 'rounded-bl-[4px]'
                          } px-3.5 py-2.5 shadow-xs`
                  }`}
                >
                  {isPinned && (
                    <div className="flex items-center gap-1 text-[10px] opacity-80 mb-1">
                      <Pin className="w-3 h-3" />
                      <span>Pinned</span>
                    </div>
                  )}

                  {msg.replyTo && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (msg.replyTo && !msg.replyTo.momentId) {
                          jumpToMessage(msg.replyTo.messageId);
                        }
                      }}
                      className={`w-full text-left mb-2 px-2.5 py-1.5 rounded-lg text-xs border-l-2 active:opacity-80 transition-opacity ${
                        isMe
                          ? 'bg-black/15 border-current/55 text-[var(--shush-bubble-out-fg)]'
                          : 'bg-[var(--shush-bg)]/55 border-[var(--shush-accent)] text-[var(--shush-muted)]'
                      }`}
                    >
                      <div className="font-semibold text-[11px] mb-0.5 flex items-center gap-1.5">
                        <span>{msg.replyTo.senderName}</span>
                        {msg.replyTo.momentId && (
                          <span className="text-[10px] opacity-80">· Moment</span>
                        )}
                      </div>
                      <div className="truncate opacity-90">{msg.replyTo.preview}</div>
                    </button>
                  )}

                  {/* Custom Sticker or Shared Sticker Pack */}
                  {msg.type === 'sticker' && msg.attachment?.sharedPack && (
                    <div className="space-y-2 min-w-[200px]">
                      <div className="flex items-center gap-2">
                        <Sparkles className="w-4 h-4 shrink-0" />
                        <span className="text-xs font-semibold">
                          Sticker Pack: {msg.attachment.sharedPack.name}
                        </span>
                      </div>
                      <div className="grid grid-cols-4 gap-1.5">
                        {msg.attachment.sharedPack.stickers.slice(0, 4).map((s) => (
                          <img
                            key={s.id}
                            src={s.dataUrl}
                            alt={s.label}
                            referrerPolicy="no-referrer"
                            className="w-11 h-11 rounded-lg bg-black/15 p-1 object-contain"
                          />
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (msg.attachment?.sharedPack) {
                            onInstallStickerPack({
                              ...msg.attachment.sharedPack,
                              installedAt: Date.now(),
                            });
                            onNotify(`Added "${msg.attachment.sharedPack.name}" to your stickers!`);
                          }
                        }}
                        className="w-full py-1.5 rounded-xl bg-black/18 text-xs font-semibold"
                      >
                        Add {msg.attachment.sharedPack.stickers.length} Stickers to My Packs
                      </button>
                    </div>
                  )}

                  {msg.type === 'sticker' && msg.attachment?.stickerDataUrl && !msg.attachment?.sharedPack && (
                    <img
                      src={msg.attachment.stickerDataUrl}
                      alt={msg.text || 'Sticker'}
                      referrerPolicy="no-referrer"
                      className="w-32 h-32 object-contain drop-shadow-md"
                    />
                  )}

                  {/* Online GIF — Frameless, zero extra outline */}
                  {msg.type === 'gif' && msg.attachment?.gifUrl && (
                    <div className="relative overflow-hidden rounded-[20px]">
                      <img
                        src={msg.attachment.gifUrl}
                        alt={msg.text || 'GIF'}
                        referrerPolicy="no-referrer"
                        className="w-full max-w-[248px] max-h-64 object-cover block rounded-[20px]"
                      />
                    </div>
                  )}

                  {/* Live Sketch Snapshot — Frameless, zero extra outline */}
                  {msg.type === 'sketch' && msg.attachment?.lightDataUrl && (
                    <div className="relative overflow-hidden rounded-[20px]">
                      <img
                        src={msg.attachment.lightDataUrl}
                        alt="Live Sketch"
                        onClick={(e) => {
                          e.stopPropagation();
                          setLightboxMsg(msg);
                        }}
                        className="w-full max-w-[248px] aspect-square object-cover cursor-pointer block rounded-[20px]"
                      />
                    </div>
                  )}

                  {/* View-Once Protected Photo Card */}
                  {msg.type === 'image' && msg.viewOnce && (
                    <button
                      type="button"
                      disabled={msg.viewOnceOpened || !imgSrc}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!msg.viewOnceOpened && imgSrc) {
                          hapticTick(10);
                          setLightboxMsg(msg);
                        }
                      }}
                      className={`flex items-center gap-2.5 min-w-[180px] py-1 text-left ${
                        msg.viewOnceOpened ? 'opacity-60' : 'active:opacity-80'
                      }`}
                    >
                      <div
                        className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                          msg.viewOnceOpened
                            ? 'bg-black/15'
                            : isMe
                              ? 'bg-black/20'
                              : 'bg-[var(--shush-accent-soft)] text-[var(--shush-accent)]'
                        }`}
                      >
                        <EyeOff className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-semibold">
                          {msg.viewOnceOpened ? 'Opened' : 'Photo · View once'}
                        </div>
                        <div className="text-[11px] opacity-75">
                          {msg.viewOnceOpened
                            ? 'Media removed after viewing'
                            : 'Tap to view once'}
                        </div>
                      </div>
                    </button>
                  )}

                  {/* 3-Stage Progressive Light + Resumable HD Photo — Frameless, zero extra outline */}
                  {msg.type === 'image' && msg.attachment && !msg.viewOnce && (
                    <div
                      className={`relative overflow-hidden rounded-[20px] ${
                        isFramelessMedia ? '' : 'mb-1.5'
                      }`}
                    >
                      {imgSrc && (
                        <img
                          src={imgSrc}
                          alt={msg.attachment.fileName}
                          onClick={(e) => {
                            e.stopPropagation();
                            setLightboxMsg(msg);
                          }}
                          className={`w-full max-w-[268px] max-h-72 object-cover cursor-pointer block rounded-[20px] ${
                            !msg.attachment.hdDownloaded &&
                            !msg.attachment.lightDataUrl &&
                            msg.attachment.microPreviewDataUrl
                              ? 'blur-[2px] scale-[1.02]'
                              : ''
                          }`}
                        />
                      )}

                      {msg.attachment.hdAvailable && !msg.attachment.hdDownloaded ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            requestMediaDownload(msg, 'hd-photo');
                          }}
                          disabled={isDownloading}
                          className="absolute bottom-2 left-2 px-2.5 py-1 rounded-full bg-black/68 backdrop-blur-md text-white text-[11px] font-medium inline-flex items-center gap-1.5 active:scale-95 transition-transform overflow-hidden"
                        >
                          {isDownloading && typeof hdProg === 'number' && hdProg > 0 && (
                            <span
                              style={{ width: `${Math.round(hdProg * 100)}%` }}
                              className="absolute inset-y-0 left-0 bg-[var(--shush-accent)]/40 pointer-events-none"
                            />
                          )}
                          <Download className="w-3.5 h-3.5 text-[var(--shush-accent-bright)] relative z-10" />
                          <span className="relative z-10">
                            {isDownloading
                              ? typeof hdProg === 'number' && hdProg > 0
                                ? `Loading HD ${Math.round(hdProg * 100)}%`
                                : 'Loading HD...'
                              : `HD · ${formatBytes(msg.attachment.hdBytes || msg.attachment.fileSizeBytes)}`}
                          </span>
                        </button>
                      ) : null}

                      {/* Clean floating timestamp on frameless images */}
                      {isFramelessMedia && !sameNext && (
                        <div className="absolute bottom-2 right-2 px-2 py-0.5 rounded-full bg-black/55 backdrop-blur-sm text-white text-[10px] font-mono tabular-nums inline-flex items-center gap-1 pointer-events-none">
                          <span>{formatShortTime(msg.timestamp)}</span>
                          {isMe && (
                            <span className="inline-flex items-center">
                              {msg.status === 'queued' && <Clock className="w-3 h-3 text-amber-200" />}
                              {msg.status === 'sent' && <Check className="w-3 h-3" />}
                              {msg.status === 'delivered' && <CheckCheck className="w-3 h-3" />}
                              {msg.status === 'read' && <CheckCheck className="w-3 h-3 text-[#7BF7E8]" />}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Inline Frameless Video Player (zero extra outlines!) */}
                  {isVideoFile && msg.attachment && imgSrc && (() => {
                    const att = msg.attachment;
                    const isP2PActive =
                      att.transferMode === 'p2p' &&
                      att.transferState &&
                      att.transferState !== 'completed';
                    const tPct = Math.round((att.transferProgress || 0) * 100);
                    const speedText = formatTransferSpeed(att.transferSpeedBps);
                    return (
                      <div className="relative overflow-hidden rounded-[20px] max-w-[268px] bg-black">
                        <video
                          src={imgSrc}
                          controls
                          playsInline
                          preload="metadata"
                          onClick={(e) => e.stopPropagation()}
                          className="w-full max-h-72 rounded-[20px] block bg-black"
                        />
                        {att.localMediaId && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              hapticTick(8);
                              setPreviewFileMsgId(msg.id);
                            }}
                            aria-label="Open video preview and save options"
                            className="absolute top-2 left-2 h-8 px-2.5 rounded-full bg-black/60 backdrop-blur-sm text-white text-[11px] font-medium inline-flex items-center gap-1 active:scale-95 transition-transform"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Open</span>
                          </button>
                        )}
                        {isFramelessMedia && !sameNext && (
                          <div className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-black/55 backdrop-blur-sm text-white text-[10px] font-mono tabular-nums inline-flex items-center gap-1 pointer-events-none">
                            <span>{formatShortTime(msg.timestamp)}</span>
                            {isMe && (
                              <span className="inline-flex items-center">
                                {msg.status === 'queued' && <Clock className="w-3 h-3 text-amber-200" />}
                                {msg.status === 'sent' && <Check className="w-3 h-3" />}
                                {msg.status === 'delivered' && <CheckCheck className="w-3 h-3" />}
                                {msg.status === 'read' && <CheckCheck className="w-3 h-3 text-[#7BF7E8]" />}
                              </span>
                            )}
                          </div>
                        )}
                        {isP2PActive && att.transferId && (
                          <div className="px-3 py-2 bg-black/80 text-white space-y-1.5">
                            <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                              <span className="truncate">
                                {att.transferState === 'transferring'
                                  ? `Sending ${tPct}%${speedText ? ` · ${speedText}` : ''}`
                                  : att.transferState === 'connecting'
                                    ? 'Connecting P2P…'
                                    : att.transferState === 'waiting-peer'
                                      ? `Waiting for ${shownName}…`
                                      : att.transferState === 'paused'
                                        ? `Paused (${tPct}%)`
                                        : att.transferState === 'canceled'
                                          ? 'Canceled'
                                          : 'Interrupted'}
                              </span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {(att.transferState === 'transferring' ||
                                  att.transferState === 'connecting' ||
                                  att.transferState === 'waiting-peer') && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onPauseP2PTransfer(att.transferId!);
                                    }}
                                    className="px-2 py-0.5 rounded bg-white/15 text-[10.5px] font-sans font-medium"
                                  >
                                    Pause
                                  </button>
                                )}
                                {(att.transferState === 'paused' || att.transferState === 'failed') && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onResumeP2PTransfer(att.transferId!);
                                    }}
                                    className="px-2 py-0.5 rounded bg-[var(--shush-accent)] text-[var(--shush-accent-fg)] text-[10.5px] font-sans font-semibold"
                                  >
                                    Resume
                                  </button>
                                )}
                                {att.transferState !== 'canceled' && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onCancelP2PTransfer(att.transferId!);
                                    }}
                                    aria-label="Cancel video transfer"
                                    className="p-0.5 text-white/75"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                            <div className="w-full h-1 rounded-full bg-white/20 overflow-hidden">
                              <div
                                style={{ width: `${Math.max(4, tPct)}%` }}
                                className="h-full rounded-full bg-[var(--shush-accent)] transition-all duration-200"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Zero-Server P2P & Vault File Attachment Card */}
                  {msg.type === 'file' && msg.attachment && !(isVideoFile && imgSrc) && (() => {
                    const att = msg.attachment;
                    const isP2P = att.transferMode === 'p2p';
                    const tState = att.transferState;
                    const tPct = Math.round((att.transferProgress || 0) * 100);
                    const speedText = formatTransferSpeed(att.transferSpeedBps);
                    const etaText = formatTransferEta(att.transferEtaSec);
                    const hasLocal = Boolean(att.localMediaId);
                    const showProgressBar =
                      isP2P &&
                      (tState === 'transferring' ||
                        tState === 'connecting' ||
                        tState === 'waiting-peer' ||
                        tState === 'paused');
                    const canPause =
                      isP2P &&
                      Boolean(att.transferId) &&
                      (tState === 'transferring' || tState === 'connecting' || tState === 'waiting-peer');
                    const canResume =
                      isP2P && Boolean(att.transferId) && (tState === 'paused' || tState === 'failed');
                    const canCancel =
                      isP2P &&
                      Boolean(att.transferId) &&
                      tState !== 'completed' &&
                      tState !== 'canceled';

                    const subtitle = (() => {
                      if (isP2P) {
                        if (tState === 'transferring') {
                          return [
                            formatBytes(att.fileSizeBytes),
                            `${tPct}%`,
                            speedText,
                            etaText,
                          ]
                            .filter(Boolean)
                            .join(' · ');
                        }
                        if (tState === 'connecting') {
                          return `${formatBytes(att.fileSizeBytes)} · Connecting P2P…`;
                        }
                        if (tState === 'waiting-peer') {
                          return `${formatBytes(att.fileSizeBytes)} · Waiting for ${shownName}…`;
                        }
                        if (tState === 'paused') {
                          return `${formatBytes(att.fileSizeBytes)} · Paused (${tPct}%)`;
                        }
                        if (tState === 'failed') {
                          return `${formatBytes(att.fileSizeBytes)} · Transfer interrupted`;
                        }
                        if (tState === 'canceled') {
                          return `${formatBytes(att.fileSizeBytes)} · Canceled`;
                        }
                        if (hasLocal) {
                          return `${formatBytes(att.fileSizeBytes)} · Direct P2P${att.savedToDevice ? ' · Saved' : ''}`;
                        }
                        if (tState === 'completed') {
                          return `${formatBytes(att.fileSizeBytes)} · Local copy removed`;
                        }
                      }
                      if (isDownloading) {
                        return typeof hdProg === 'number' && hdProg > 0
                          ? `Downloading ${Math.round(hdProg * 100)}%`
                          : 'Downloading…';
                      }
                      return `${formatBytes(att.fileSizeBytes)}${att.savedToDevice ? ' · Saved' : hasLocal ? ' · In Shush' : ''}`;
                    })();

                    return (
                      <div
                        className={`w-full mb-1.5 rounded-xl overflow-hidden ${
                          isMe ? 'bg-black/15' : 'bg-[var(--shush-surface)]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            requestMediaDownload(msg, 'file');
                          }}
                          className="w-full p-2.5 flex items-center gap-3 text-left active:opacity-85 transition-opacity"
                        >
                          <div
                            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                              isMe
                                ? 'bg-current/15 text-[var(--shush-bubble-out-fg)]'
                                : 'bg-[var(--shush-accent-soft)] text-[var(--shush-accent)]'
                            }`}
                          >
                            {isVideoFile ? <Play className="w-5 h-5" /> : <FileText className="w-5 h-5" />}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold truncate">{att.fileName}</div>
                            <div className="text-[11px] opacity-80 font-mono tabular-nums truncate mt-0.5">
                              {subtitle}
                            </div>
                          </div>
                          {hasLocal ? (
                            <Eye className="w-4 h-4 opacity-85 shrink-0" />
                          ) : (
                            <Download className="w-4 h-4 opacity-80 shrink-0" />
                          )}
                        </button>

                        {showProgressBar && (
                          <div className="px-2.5 pb-2">
                            <div className="w-full h-1.5 rounded-full bg-black/20 overflow-hidden">
                              <div
                                style={{
                                  width: `${Math.max(tState === 'connecting' ? 8 : 2, tPct)}%`,
                                }}
                                className={`h-full rounded-full transition-all duration-200 ${
                                  tState === 'paused'
                                    ? 'bg-amber-400'
                                    : isMe
                                      ? 'bg-current'
                                      : 'bg-[var(--shush-accent)]'
                                }`}
                              />
                            </div>
                          </div>
                        )}

                        {(canPause || canResume || canCancel) && att.transferId && (
                          <div className="px-2.5 pb-2 flex items-center gap-2">
                            {canPause && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  hapticTick(8);
                                  onPauseP2PTransfer(att.transferId!);
                                }}
                                className={`h-8 px-3 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 active:scale-95 transition-transform ${
                                  isMe
                                    ? 'bg-black/20 text-[var(--shush-bubble-out-fg)]'
                                    : 'bg-[var(--shush-elevated)] text-[var(--shush-fg)]'
                                }`}
                              >
                                <Pause className="w-3.5 h-3.5" />
                                <span>Pause</span>
                              </button>
                            )}
                            {canResume && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  hapticTick(8);
                                  onResumeP2PTransfer(att.transferId!);
                                }}
                                className={`h-8 px-3 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 active:scale-95 transition-transform ${
                                  isMe
                                    ? 'bg-black/25 text-[var(--shush-bubble-out-fg)]'
                                    : 'bg-[var(--shush-accent-soft)] text-[var(--shush-accent)]'
                                }`}
                              >
                                <Play className="w-3.5 h-3.5" />
                                <span>{tState === 'failed' ? 'Retry' : 'Resume'}</span>
                              </button>
                            )}
                            {canCancel && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  hapticTick(8);
                                  onCancelP2PTransfer(att.transferId!);
                                }}
                                className="h-8 px-2.5 rounded-lg text-[11px] font-medium opacity-75 hover:opacity-100 inline-flex items-center gap-1 active:scale-95 transition-transform"
                              >
                                <X className="w-3.5 h-3.5" />
                                <span>Cancel</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Real Voice Message Player with Scrubbing & Retry Recovery */}
                  {msg.type === 'voice' && msg.voiceNote && (() => {
                    const vn = msg.voiceNote;
                    const isVoiceRetrying =
                      Boolean(retryingVoiceIds[msg.id]) || vn.downloadState === 'downloading';
                    const isVoiceFailed = vn.downloadState === 'failed';
                    const currentSec = Math.round(prog * vn.durationSec);
                    return (
                      <div className="flex items-center gap-2.5 min-w-[225px] py-0.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (isVoiceFailed) {
                              setRetryingVoiceIds((p) => ({ ...p, [msg.id]: true }));
                              void onRetryVoiceDownload(contact.id, msg.id).then((url) => {
                                setRetryingVoiceIds((p) => ({ ...p, [msg.id]: false }));
                                if (url) {
                                  if (vn.mediaLocalId) {
                                    setResolvedMedia((prev) => ({ ...prev, [vn.mediaLocalId!]: url }));
                                  }
                                  setPlayingVoiceId(msg.id);
                                }
                              });
                              return;
                            }
                            setPlayingVoiceId(isPlaying ? null : msg.id);
                          }}
                          aria-label={isVoiceFailed ? 'Retry download' : isPlaying ? 'Pause' : 'Play'}
                          className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 active:scale-95 transition-transform ${
                            isMe
                              ? 'bg-black/18 text-[var(--shush-bubble-out-fg)]'
                              : 'shush-brand-gradient text-[var(--shush-accent-fg)]'
                          }`}
                        >
                          {isVoiceRetrying ? (
                            <RefreshCw className="w-4 h-4 animate-spin" />
                          ) : isVoiceFailed ? (
                            <RefreshCw className="w-4 h-4" />
                          ) : isPlaying ? (
                            <Pause className="w-4 h-4" />
                          ) : (
                            <Play className="w-4 h-4 ml-0.5" />
                          )}
                        </button>

                        <div className="flex-1 flex flex-col gap-1 min-w-0">
                          <div
                            role="slider"
                            aria-label="Voice message seek bar"
                            aria-valuemin={0}
                            aria-valuemax={vn.durationSec}
                            aria-valuenow={currentSec}
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              scrubbingVoiceIdRef.current = msg.id;
                              e.currentTarget.setPointerCapture(e.pointerId);
                              scrubVoiceAtPointer(e, msg.id, vn.durationSec);
                            }}
                            onPointerMove={(e) => {
                              if (scrubbingVoiceIdRef.current !== msg.id) return;
                              e.stopPropagation();
                              scrubVoiceAtPointer(e, msg.id, vn.durationSec);
                            }}
                            onPointerUp={(e) => {
                              if (scrubbingVoiceIdRef.current === msg.id) {
                                e.stopPropagation();
                                scrubbingVoiceIdRef.current = null;
                              }
                            }}
                            onPointerCancel={() => {
                              if (scrubbingVoiceIdRef.current === msg.id) {
                                scrubbingVoiceIdRef.current = null;
                              }
                            }}
                            className="flex items-end gap-[2px] h-7 cursor-pointer touch-none py-0.5"
                          >
                            {vn.waveform.map((amp, wIdx) => {
                              const ratio = wIdx / Math.max(1, vn.waveform.length);
                              const filled = ratio <= prog;
                              return (
                                <div
                                  key={wIdx}
                                  style={{ height: `${Math.max(18, Math.round(amp * 100))}%` }}
                                  className={`flex-1 rounded-full transition-colors ${
                                    filled
                                      ? isMe
                                        ? 'bg-current'
                                        : 'bg-[var(--shush-accent)]'
                                      : isMe
                                        ? 'bg-current/30'
                                        : 'bg-[var(--shush-muted)]/35'
                                  }`}
                                />
                              );
                            })}
                          </div>
                          <div className="flex items-center justify-between text-[10.5px] font-mono tabular-nums opacity-85">
                            <span>
                              {isVoiceRetrying
                                ? 'Loading…'
                                : isVoiceFailed
                                  ? 'Tap to retry'
                                  : isPlaying || prog > 0.01
                                    ? `${formatDuration(currentSec)} / ${formatDuration(vn.durationSec)}`
                                    : formatDuration(vn.durationSec)}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  hapticTick(6);
                                  if (vn.transcript) {
                                    setExpandedTranscripts((prev) => ({
                                      ...prev,
                                      [msg.id]: !prev[msg.id],
                                    }));
                                  } else {
                                    onSaveVoiceTranscript(
                                      contact.id,
                                      msg.id,
                                      'Transcript unavailable for this recording (live speech capture runs while recording).'
                                    );
                                    setExpandedTranscripts((prev) => ({
                                      ...prev,
                                      [msg.id]: true,
                                    }));
                                  }
                                }}
                                aria-label="Toggle voice transcript"
                                className={`px-1.5 py-0.5 rounded font-sans font-semibold ${
                                  expandedTranscripts[msg.id]
                                    ? 'bg-[var(--shush-accent)] text-[var(--shush-accent-fg)]'
                                    : isMe
                                      ? 'bg-black/18 text-[var(--shush-bubble-out-fg)]'
                                      : 'bg-[var(--shush-bg)]/60'
                                }`}
                              >
                                Aa
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setVoiceSpeed((s) => (s === 1 ? 1.5 : s === 1.5 ? 2 : 1));
                                }}
                                className={`px-1.5 py-0.5 rounded font-semibold ${
                                  isMe ? 'bg-black/18 text-[var(--shush-bubble-out-fg)]' : 'bg-[var(--shush-bg)]/60'
                                }`}
                              >
                                {voiceSpeed}x
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Voice Transcript Inline Box */}
                  {msg.type === 'voice' && msg.voiceNote?.transcript && expandedTranscripts[msg.id] && (
                    <div
                      className={`mt-2 pt-2 border-t text-[12.5px] leading-snug ${
                        isMe ? 'border-current/20 opacity-95' : 'border-[var(--shush-border)] text-[var(--shush-fg)]'
                      }`}
                    >
                      {msg.voiceNote.transcript}
                    </div>
                  )}

                  {/* Circular Round Video Note */}
                  {msg.type === 'video-note' && msg.videoNote && (() => {
                    const vnSrc =
                      msg.videoNote.videoDataUrl ||
                      (msg.videoNote.localMediaId ? resolvedMedia[msg.videoNote.localMediaId] : undefined);
                    const isPlayingVn = playingVideoNoteId === msg.id;
                    const isMutedVn = Boolean(mutedVideoNotes[msg.id]);
                    return (
                      <div className="relative w-52 h-52 rounded-full overflow-hidden border-2 border-[var(--shush-accent)]/60 bg-black shadow-lg">
                        {vnSrc ? (
                          <video
                            src={vnSrc}
                            poster={msg.videoNote.posterDataUrl}
                            playsInline
                            loop
                            muted={isMutedVn}
                            autoPlay={isPlayingVn}
                            onClick={(e) => {
                              e.stopPropagation();
                              const vid = e.currentTarget;
                              if (vid.paused) {
                                setPlayingVideoNoteId(msg.id);
                                void vid.play();
                              } else {
                                vid.pause();
                                setPlayingVideoNoteId(null);
                              }
                            }}
                            className="w-full h-full object-cover cursor-pointer"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-white/70 text-xs">
                            Loading video…
                          </div>
                        )}
                        <div className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-full bg-black/65 text-white text-[10.5px] font-mono tabular-nums">
                          {formatDuration(msg.videoNote.durationSec)}
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setMutedVideoNotes((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }));
                          }}
                          aria-label={isMutedVn ? 'Unmute video note' : 'Mute video note'}
                          className="absolute top-2.5 right-2.5 w-8 h-8 rounded-full bg-black/60 text-white flex items-center justify-center"
                        >
                          {isMutedVn ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    );
                  })()}

                  {/* Interactive In-Chat Poll */}
                  {msg.type === 'poll' && msg.poll && (() => {
                    const totalVotes = msg.poll.options.reduce((sum, o) => sum + o.voterIds.length, 0);
                    return (
                      <div className="min-w-[232px] space-y-2 py-0.5">
                        <div className="flex items-start gap-2">
                          <BarChart3 className="w-4 h-4 shrink-0 mt-0.5 opacity-85" />
                          <div className="font-display font-semibold text-[14.5px] leading-snug">
                            {msg.poll.question}
                          </div>
                        </div>
                        <div className="space-y-1.5">
                          {msg.poll.options.map((opt) => {
                            const voted = opt.voterIds.includes('me');
                            const pct = totalVotes > 0 ? Math.round((opt.voterIds.length / totalVotes) * 100) : 0;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  hapticTick(8);
                                  onVotePoll(contact.id, msg.id, opt.id);
                                }}
                                className={`w-full relative overflow-hidden rounded-xl px-3 py-2 text-left border transition-all active:scale-[0.99] ${
                                  voted
                                    ? isMe
                                      ? 'border-current/60 bg-black/20'
                                      : 'border-[var(--shush-accent)] bg-[var(--shush-accent-soft)]'
                                    : isMe
                                      ? 'border-current/20 bg-black/10'
                                      : 'border-[var(--shush-border)] bg-[var(--shush-bg)]/50'
                                }`}
                              >
                                <div
                                  style={{ width: `${pct}%` }}
                                  className={`absolute inset-y-0 left-0 transition-all duration-300 ${
                                    isMe ? 'bg-current/15' : 'bg-[var(--shush-accent)]/18'
                                  }`}
                                />
                                <div className="relative z-10 flex items-center justify-between gap-2 text-[13px]">
                                  <span className="inline-flex items-center gap-1.5 font-medium truncate">
                                    {voted && <Check className="w-3.5 h-3.5 shrink-0" />}
                                    <span className="truncate">{opt.text}</span>
                                  </span>
                                  <span className="font-mono text-[11px] tabular-nums opacity-85 shrink-0">
                                    {opt.voterIds.length > 0 ? `${pct}%` : ''}
                                  </span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                        <div className="text-[10.5px] opacity-75 font-mono tabular-nums">
                          {totalVotes} {totalVotes === 1 ? 'vote' : 'votes'}
                          {msg.poll.allowMultiple ? ' · Multiple choice' : ''}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Encrypted Location Card */}
                  {msg.type === 'location' && msg.location && (() => {
                    const loc = msg.location;
                    const mapUrl = `https://www.google.com/maps/search/?api=1&query=${loc.latitude},${loc.longitude}`;
                    return (
                      <div className="min-w-[224px] space-y-2 py-0.5">
                        <div className="flex items-center gap-2.5">
                          <div
                            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                              isMe
                                ? 'bg-black/20'
                                : 'bg-[var(--shush-accent-soft)] text-[var(--shush-accent)]'
                            }`}
                          >
                            <MapPin className="w-5 h-5" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-[13.5px] font-semibold truncate">
                              {loc.label || 'Shared Location'}
                            </div>
                            <div className="text-[11px] font-mono tabular-nums opacity-80">
                              {loc.latitude.toFixed(5)}, {loc.longitude.toFixed(5)}
                            </div>
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSecureCopy(`${loc.latitude}, ${loc.longitude}`, 'Coordinates');
                            }}
                            className={`h-8 rounded-lg text-[11.5px] font-semibold ${
                              isMe ? 'bg-black/18' : 'bg-[var(--shush-bg)]/60'
                            }`}
                          >
                            Copy GPS
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setActiveLinkUrl(mapUrl);
                            }}
                            className={`h-8 rounded-lg text-[11.5px] font-semibold ${
                              isMe ? 'bg-black/25' : 'bg-[var(--shush-accent-soft)] text-[var(--shush-accent)]'
                            }`}
                          >
                            Open Map
                          </button>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Shared Contact Card */}
                  {msg.type === 'contact-card' && msg.contactCard && (() => {
                    const card = msg.contactCard;
                    const alreadyAdded = contacts.some((c) => c.rendezvousId === card.rendezvousId);
                    return (
                      <div className="min-w-[224px] space-y-2.5 py-0.5">
                        <div className="flex items-center gap-2.5">
                          <Avatar
                            name={card.displayName}
                            initials={card.initials || card.displayName.slice(0, 2).toUpperCase()}
                            avatarUrl={card.avatarUrl}
                            accentTone={card.accentTone || 'from-cyan-500 to-indigo-500'}
                            size="sm"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-[13.5px] font-semibold truncate">{card.displayName}</div>
                            <div className="text-[11px] font-mono opacity-80 truncate">{card.handle}</div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            hapticTick(10);
                            onAddContactFromCard(card);
                          }}
                          className={`w-full h-9 rounded-xl text-[12px] font-semibold ${
                            isMe
                              ? 'bg-black/22'
                              : 'bg-[var(--shush-accent-soft)] text-[var(--shush-accent)]'
                          }`}
                        >
                          {alreadyAdded ? 'Open Chat' : 'Add Contact'}
                        </button>
                      </div>
                    );
                  })()}

                  {/* Rich Formatted Text (Bold, Italic, Strike, Code, Tap-to-Reveal Spoiler, Clickable Links) */}
                  {msg.type !== 'voice' &&
                    msg.type !== 'sticker' &&
                    msg.type !== 'gif' &&
                    msg.type !== 'sketch' &&
                    msg.type !== 'poll' &&
                    msg.type !== 'location' &&
                    msg.type !== 'contact-card' &&
                    msg.type !== 'video-note' &&
                    msg.text && (
                      <RichMessageText
                        text={msg.text}
                        isMine={isMe}
                        onLinkPress={(url) => setActiveLinkUrl(url)}
                        className={getChatFontClass(chatFontSize)}
                      />
                    )}

                  {/* On-Demand Inline Message Translation (only shown after user holds message -> Translate) */}
                  {(isTranslatingThis || translation) && (
                    <div
                      className={`mt-2 pt-2 border-t text-[13.5px] leading-[1.4] ${
                        isMe
                          ? 'border-current/20 text-[var(--shush-bubble-out-fg)]/95'
                          : 'border-[var(--shush-border)] text-[var(--shush-fg)]'
                      }`}
                    >
                      {isTranslatingThis ? (
                        <div className="flex items-center gap-1.5 text-[11.5px] opacity-80">
                          <Languages className="w-3.5 h-3.5 animate-pulse" />
                          <span>Translating…</span>
                        </div>
                      ) : translation ? (
                        <>
                          <div className="flex items-center justify-between gap-2 text-[10.5px] opacity-75 mb-1">
                            <span className="inline-flex items-center gap-1 font-medium">
                              <Languages className="w-3 h-3" />
                              {translation.detectedLang
                                ? `${getLanguageLabel(translation.detectedLang)} → ${getLanguageLabel(translation.targetLang)}`
                                : `Translated (${getLanguageLabel(translation.targetLang)})`}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setMsgTranslations((prev) => {
                                  const next = { ...prev };
                                  delete next[msg.id];
                                  return next;
                                });
                              }}
                              className="underline font-semibold opacity-90 hover:opacity-100"
                            >
                              Hide
                            </button>
                          </div>
                          <p className="whitespace-pre-wrap break-words">{translation.text}</p>
                        </>
                      ) : null}
                    </div>
                  )}

                  {/* Timestamp + quiet markers (edited, starred, silent, disappearing) */}
                  {(!sameNext || msg.editedAt || msg.starred || msg.silent || msg.expiresAt) &&
                    !(isFramelessMedia && msg.type === 'image') && (
                      <div
                        className={`mt-1 flex items-center justify-end gap-1.5 text-[10.5px] font-mono tabular-nums ${
                          isFramelessMedia
                            ? 'text-[var(--shush-muted)] px-1'
                            : isMe
                              ? 'text-[var(--shush-bubble-out-fg)]/75'
                              : 'text-[var(--shush-muted)]'
                        }`}
                      >
                        {msg.starred && <Star className="w-2.5 h-2.5 fill-current text-amber-400" />}
                        {msg.silent && <BellOff className="w-2.5 h-2.5 opacity-80" />}
                        {msg.expiresAt && <Timer className="w-2.5 h-2.5 opacity-80" />}
                        {msg.editedAt && <span className="font-sans italic opacity-85">edited</span>}
                        <span>{formatShortTime(msg.timestamp)}</span>
                        {isMe && (
                          <span className="inline-flex items-center ml-0.5">
                            {msg.status === 'queued' && <Clock className="w-3.5 h-3.5 opacity-80" />}
                            {msg.status === 'sent' && <Check className="w-3.5 h-3.5" />}
                            {msg.status === 'delivered' && <CheckCheck className="w-3.5 h-3.5" />}
                            {msg.status === 'read' && (
                              <CheckCheck className="w-3.5 h-3.5 text-[var(--shush-secondary)]" />
                            )}
                          </span>
                        )}
                      </div>
                    )}
                </div>

                {reactionEntries.length > 0 && (
                  <div className={`flex items-center gap-1 -mt-1.5 z-10 ${isMe ? 'mr-2' : 'ml-2'}`}>
                    {reactionEntries.map(([emoji, users]) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setReactionDetailsTarget(msg);
                        }}
                        className="h-6 px-1.5 rounded-full bg-[var(--shush-surface)] border border-[var(--shush-border)] text-xs inline-flex items-center gap-0.5 shadow-sm active:scale-95"
                      >
                        <span>{emoji}</span>
                        {users.length > 1 && <span className="text-[10px] font-mono">{users.length}</span>}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              </React.Fragment>
            );
          })
        )}
        <div ref={listEndRef} />
      </div>

      {/* WhatsApp-style Scroll-to-Bottom / New Messages Button */}
      {(showScrollDown || newWhileScrolledUp > 0) && (
        <div className="relative z-20 h-0">
          <button
            type="button"
            onClick={() => {
              listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
              setNewWhileScrolledUp(0);
              setShowScrollDown(false);
            }}
            aria-label="Scroll to latest messages"
            className="absolute right-4 bottom-3 w-10 h-10 rounded-full bg-[var(--shush-surface)] border border-[var(--shush-border)] shadow-lg flex items-center justify-center text-[var(--shush-fg)] active:scale-95 transition-transform"
          >
            <ChevronDown className="w-5 h-5" />
            {newWhileScrolledUp > 0 && (
              <span className="absolute -top-2 -right-1 min-w-[20px] h-5 px-1.5 rounded-full bg-[var(--shush-accent)] text-[var(--shush-accent-fg)] text-[10px] font-bold flex items-center justify-center">
                {newWhileScrolledUp > 99 ? '99+' : newWhileScrolledUp}
              </span>
            )}
          </button>
        </div>
      )}

      {/* Scheduled Messages Strip (quiet native indicator when messages are queued for later) */}
      {scheduledMessages.length > 0 && (
        <div className="px-4 py-1.5 bg-[var(--shush-surface)] border-t border-[var(--shush-border)] flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <Clock className="w-3.5 h-3.5 text-[var(--shush-accent)] shrink-0" />
            <span className="truncate text-[var(--shush-fg)]">
              <strong className="font-semibold">{scheduledMessages.length} scheduled</strong> · Next at{' '}
              <span className="font-mono tabular-nums">
                {new Date(
                  [...scheduledMessages].sort((a, b) => a.scheduledFor - b.scheduledFor)[0].scheduledFor
                ).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              const first = [...scheduledMessages].sort((a, b) => a.scheduledFor - b.scheduledFor)[0];
              if (first) onCancelScheduledMessage(first.id);
            }}
            className="text-[11px] font-semibold text-rose-400 shrink-0 px-2 py-1"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Editing Message Bar */}
      <AnimatePresence>
        {editingMsg && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            className="px-4 py-2 bg-[var(--shush-surface)] border-t border-[var(--shush-border)] flex items-center justify-between gap-3"
          >
            <div className="min-w-0 flex-1 pl-2.5 border-l-2 border-[var(--shush-accent)]">
              <div className="text-xs font-semibold text-[var(--shush-accent)] flex items-center gap-1.5">
                <Edit3 className="w-3.5 h-3.5" /> Editing message
              </div>
              <div className="text-xs text-[var(--shush-muted)] truncate">{editingMsg.text}</div>
            </div>
            <button
              type="button"
              onClick={() => {
                setEditingMsg(null);
                setDraft(readChatDraft(contact.id));
              }}
              className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--shush-muted)]"
            >
              <X className="w-4 h-4" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Quoted Reply Bar */}
      <AnimatePresence>
        {replyTo && !editingMsg && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            className="px-4 py-2 bg-[var(--shush-surface)] border-t border-[var(--shush-border)] flex items-center justify-between gap-3"
          >
            <div className="min-w-0 flex-1 pl-2.5 border-l-2 border-[var(--shush-accent)]">
              <div className="text-xs font-semibold text-[var(--shush-accent)]">
                Replying to {replyTo.senderName}
              </div>
              <div className="text-xs text-[var(--shush-muted)] truncate">{replyTo.preview}</div>
            </div>
            <button
              type="button"
              onClick={() => setReplyTo(null)}
              className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--shush-muted)]"
            >
              <X className="w-4 h-4" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Undo Grace Pill (after Unsend or Delete) */}
      <AnimatePresence>
        {pendingUndo && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            className="px-4 py-2 bg-[var(--shush-surface)] border-t border-[var(--shush-border)] flex items-center justify-between gap-3"
          >
            <span className="text-xs text-[var(--shush-muted)]">
              {pendingUndo.kind === 'unsend' ? 'Unsending message for everyone…' : 'Message removed'}
            </span>
            <button
              type="button"
              onClick={handleUndoPendingRemoval}
              className="h-8 px-3 rounded-xl bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] text-xs font-semibold inline-flex items-center gap-1.5 active:scale-95 transition-transform"
            >
              <Undo2 className="w-3.5 h-3.5" />
              Undo
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Built-in In-App Translator Keyboard Bar (Works with ANY Keyboard!) */}
      <AnimatePresence>
        {translatorOpen && (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            className="px-3 py-2 bg-[var(--shush-surface)] border-t border-[var(--shush-border)] space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--shush-fg)]">
                <Languages className="w-3.5 h-3.5 text-[var(--shush-accent)]" />
                <span>Auto → {getLanguageLabel(composeTargetLang)}</span>
              </div>
              <div className="flex items-center gap-1.5">
                {draftUndoStack.length > 0 && (
                  <button
                    type="button"
                    onClick={handleUndoDraft}
                    className="h-7 px-2.5 rounded-lg bg-[var(--shush-elevated)] text-[var(--shush-fg)] text-[11px] font-semibold inline-flex items-center gap-1 active:scale-95 transition-transform"
                  >
                    <Undo2 className="w-3 h-3" />
                    Undo
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleTranslateDraft(composeTargetLang)}
                  disabled={!draft.trim() || translatingDraft}
                  className="h-7 px-3 rounded-lg shush-brand-gradient text-[var(--shush-accent-fg)] text-[11px] font-semibold disabled:opacity-40 active:scale-95 transition-transform"
                >
                  {translatingDraft ? 'Translating…' : 'Translate Text'}
                </button>
                <button
                  type="button"
                  onClick={() => setTranslatorOpen(false)}
                  aria-label="Close translator"
                  className="w-7 h-7 rounded-full flex items-center justify-center text-[var(--shush-muted)]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {SUPPORTED_LANGUAGES.map((lang) => {
                const selected = composeTargetLang === lang.code;
                return (
                  <button
                    key={lang.code}
                    type="button"
                    onClick={() => {
                      hapticTick(6);
                      setComposeTargetLang(lang.code);
                      onChangePreferredLanguage(lang.code);
                    }}
                    className={`h-7 px-2.5 rounded-lg text-[11px] font-medium shrink-0 transition-colors ${
                      selected
                        ? 'bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] font-semibold border border-[var(--shush-accent)]/35'
                        : 'bg-[var(--shush-elevated)] text-[var(--shush-muted)]'
                    }`}
                  >
                    {lang.label}
                  </button>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Bottom Composer */}
      <div
        className={`shrink-0 px-3 pt-2.5 ${
          expressionOpen ? 'pb-2.5' : 'pb-[calc(0.75rem+env(safe-area-inset-bottom))]'
        } bg-[var(--shush-bg)] border-t border-[var(--shush-border)]`}
      >
        {isRecording ? (
          <>
            {!isRecordingLocked && (
              <div className="mb-1.5 px-2 flex items-center justify-between text-[11px] text-[var(--shush-muted)] select-none">
                <span>← Slide left to cancel</span>
                <span className="inline-flex items-center gap-1 text-[var(--shush-accent)]">
                  <Lock className="w-3 h-3" /> Slide up to lock
                </span>
              </div>
            )}
            <div
              style={
                !isRecordingLocked && recordingSlideDx < 0
                  ? { transform: `translateX(${Math.max(-96, recordingSlideDx)}px)` }
                  : undefined
              }
              className="min-h-[52px] px-2.5 py-1 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-accent)]/45 flex items-center gap-2 transition-transform duration-75"
            >
              <button
                type="button"
                onClick={() => stopVoiceRecording(false)}
                className="w-11 h-11 rounded-full flex items-center justify-center text-rose-400 hover:bg-rose-500/10 shrink-0 active:scale-95 transition-transform"
                aria-label="Cancel recording"
              >
                <Trash2 className="w-4 h-4" />
              </button>
              <div className="flex-1 flex items-center gap-2 min-w-0">
                <span
                  className={`text-xs font-mono tabular-nums font-semibold shrink-0 ${
                    isRecordingPaused ? 'text-amber-400' : 'text-rose-400'
                  }`}
                >
                  {formatDuration(recordingSec)}
                </span>
                <div className="flex-1 flex items-end gap-[2px] h-6 overflow-hidden">
                  {recordingBars.map((b, i) => (
                    <div
                      key={i}
                      style={{ height: `${Math.round(b * 100)}%` }}
                      className={`flex-1 rounded-full transition-colors ${
                        isRecordingPaused ? 'bg-[var(--shush-muted)]/55' : 'bg-[var(--shush-accent)]'
                      }`}
                    />
                  ))}
                </div>
              </div>
              <button
                type="button"
                onClick={togglePauseVoiceRecording}
                className="w-11 h-11 rounded-full bg-[var(--shush-elevated)] text-[var(--shush-fg)] flex items-center justify-center shrink-0 active:scale-95 transition-transform"
                aria-label={isRecordingPaused ? 'Resume recording' : 'Pause recording'}
              >
                {isRecordingPaused ? (
                  <ShushMicIcon className="w-4 h-4 text-[var(--shush-accent)]" />
                ) : (
                  <Pause className="w-4 h-4" />
                )}
              </button>
              <button
                type="button"
                onClick={() => stopVoiceRecording(true)}
                className="w-11 h-11 rounded-full shush-brand-gradient text-[var(--shush-accent-fg)] flex items-center justify-center shrink-0 active:scale-95 transition-transform"
                aria-label="Send voice message"
              >
                <ShushSendIcon className="w-4 h-4" />
              </button>
            </div>
          </>
        ) : (
          <div className="flex items-end gap-2">
            <button
              type="button"
              onClick={() => {
                setExpressionOpen(false);
                setAttachOpen(true);
              }}
              aria-label="Attach or launch tools"
              className="w-11 h-11 rounded-full bg-[var(--shush-surface)] border border-[var(--shush-border)] flex items-center justify-center text-[var(--shush-muted)] hover:text-[var(--shush-accent)] shrink-0 active:scale-95 transition-all"
            >
              <Plus className="w-5 h-5" />
            </button>

            <div className="flex-1 min-h-[44px] rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] focus-within:border-[var(--shush-accent)] flex items-end pl-1.5 pr-1.5 py-0.5 transition-colors">
              <button
                type="button"
                onClick={() => {
                  setTranslatorOpen(false);
                  setExpressionOpen((prev) => {
                    const next = !prev;
                    if (!next) {
                      setTimeout(() => composerInputRef.current?.focus({ preventScroll: true }), 40);
                    }
                    return next;
                  });
                }}
                aria-label="Emojis, Stickers, and GIFs"
                className={`w-9 h-10 rounded-full flex items-center justify-center shrink-0 ${
                  expressionOpen ? 'text-[var(--shush-accent)]' : 'text-[var(--shush-muted)]'
                }`}
              >
                <Smile className="w-5 h-5" />
              </button>
              <textarea
                ref={composerInputRef}
                rows={1}
                value={draft}
                enterKeyHint="send"
                autoComplete="on"
                autoCorrect="on"
                autoCapitalize="sentences"
                spellCheck
                onFocus={() => {
                  setExpressionOpen(false);
                  setTimeout(() => {
                    listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
                  }, 180);
                }}
                onChange={(e) => handleDraftChange(e.target.value)}
                onPaste={(e) => void handleComposerPaste(e)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                placeholder={editingMsg ? 'Edit message...' : 'Message...'}
                className="w-full py-2.5 px-1 bg-transparent text-[15px] leading-[1.35] resize-none max-h-[108px] focus:outline-none placeholder:text-[var(--shush-muted)]"
              />
              <button
                type="button"
                onClick={() => {
                  setExpressionOpen(false);
                  setTranslatorOpen((v) => !v);
                }}
                aria-label="In-app translator"
                title="Translate"
                className={`w-9 h-10 rounded-full flex items-center justify-center shrink-0 ${
                  translatorOpen ? 'text-[var(--shush-accent)]' : 'text-[var(--shush-muted)]'
                }`}
              >
                <Languages className="w-[19px] h-[19px]" />
              </button>
            </div>

            {draft.trim() ? (
              <button
                type="button"
                onPointerDown={(e) => {
                  e.preventDefault();
                  sendHoldTriggeredRef.current = false;
                  if (!editingMsg) {
                    sendHoldTimerRef.current = setTimeout(() => {
                      sendHoldTriggeredRef.current = true;
                      hapticTick(14);
                      setSendOptionsOpen(true);
                    }, 420);
                  }
                }}
                onPointerUp={() => {
                  if (sendHoldTimerRef.current) {
                    clearTimeout(sendHoldTimerRef.current);
                    sendHoldTimerRef.current = null;
                  }
                }}
                onPointerCancel={() => {
                  if (sendHoldTimerRef.current) {
                    clearTimeout(sendHoldTimerRef.current);
                    sendHoldTimerRef.current = null;
                  }
                }}
                onPointerLeave={() => {
                  if (sendHoldTimerRef.current) {
                    clearTimeout(sendHoldTimerRef.current);
                    sendHoldTimerRef.current = null;
                  }
                }}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  if (sendHoldTriggeredRef.current) {
                    sendHoldTriggeredRef.current = false;
                    return;
                  }
                  handleSend();
                }}
                aria-label={editingMsg ? 'Save edit' : 'Send (hold for silent or schedule)'}
                className="w-11 h-11 rounded-full shush-brand-gradient text-[var(--shush-accent-fg)] flex items-center justify-center shrink-0 active:scale-95 transition-all shush-brand-shadow"
              >
                {editingMsg ? <Check className="w-5 h-5" /> : <ShushSendIcon className="w-[18px] h-[18px]" />}
              </button>
            ) : (
              <button
                type="button"
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  micHoldRef.current = {
                    startX: e.clientX,
                    startY: e.clientY,
                    startAt: Date.now(),
                    active: true,
                  };
                  void startVoiceRecording(false);
                }}
                onPointerMove={(e) => {
                  const mh = micHoldRef.current;
                  if (!mh?.active || !isRecordingRef.current || recordingLockedRef.current) return;
                  const dx = e.clientX - mh.startX;
                  const dy = e.clientY - mh.startY;
                  if (dx < 0) setRecordingSlideDx(dx);
                  if (dx < -88) {
                    mh.active = false;
                    hapticTick(14);
                    stopVoiceRecording(false);
                  } else if (dy < -62) {
                    mh.active = false;
                    recordingLockedRef.current = true;
                    setIsRecordingLocked(true);
                    setRecordingSlideDx(0);
                    hapticTick(12);
                  }
                }}
                onPointerUp={() => {
                  const mh = micHoldRef.current;
                  micHoldRef.current = null;
                  if (!mh?.active || !isRecordingRef.current) return;
                  const heldMs = Date.now() - mh.startAt;
                  if (heldMs < 380) {
                    // Quick tap locks hands-free recording with Pause/Resume & Send controls
                    recordingLockedRef.current = true;
                    setIsRecordingLocked(true);
                    setRecordingSlideDx(0);
                  } else if (!recordingLockedRef.current) {
                    // Hold-and-release sends immediately!
                    stopVoiceRecording(true);
                  }
                }}
                onPointerCancel={() => {
                  micHoldRef.current = null;
                }}
                aria-label="Hold or tap to record voice message"
                className="w-11 h-11 rounded-full bg-[var(--shush-accent-soft)] border border-[var(--shush-accent)]/35 text-[var(--shush-accent)] flex items-center justify-center shrink-0 active:scale-95 transition-all touch-none"
              >
                <ShushMicIcon className="w-5 h-5" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Offline Emojis / Custom & Downloadable Stickers / Online GIFs Tray */}
      {expressionOpen && (
        <ExpressionTray
          isOnline={isOnline}
          recentEmojis={recentEmojis}
          customStickers={customStickers}
          installedPacks={installedStickerPacks}
          onPickEmoji={(ch) => {
            handleDraftChange(draft + ch);
            onRecordRecentEmoji(ch);
          }}
          onBackspace={() => {
            setDraft((prev) => {
              const next = deleteLastGrapheme(prev);
              return next;
            });
          }}
          onSendSticker={(url, lbl) => {
            onSendSticker(contact.id, url, lbl);
          }}
          onDeleteCustomSticker={onDeleteCustomSticker}
          onShareCustomPack={() => {
            onShareCustomPack(contact.id);
            setExpressionOpen(false);
          }}
          onOpenStickerMaker={() => {
            setExpressionOpen(false);
            setStickerMakerOpen(true);
          }}
          onInstallPack={onInstallStickerPack}
          onRemovePack={onRemoveStickerPack}
          onSendGif={(url, title) => onSendGif(contact.id, url, title)}
          onClose={() => setExpressionOpen(false)}
        />
      )}

      {/* Real Device Inputs (Gallery supports multi-pick photos/videos into MediaComposerModal) */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handlePhotoFilePicked}
        className="hidden"
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*,video/*"
        multiple
        onChange={handlePhotoFilePicked}
        className="hidden"
      />
      <input ref={fileInputRef} type="file" multiple onChange={handleGeneralFilePicked} className="hidden" />

      {/* Attachment Sheet */}
      <AnimatePresence>
        {attachOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setAttachOpen(false)}
            className="absolute inset-0 z-40 bg-black/55 backdrop-blur-xs flex items-end"
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ duration: 0.2 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full rounded-t-3xl bg-[var(--shush-surface)] border-t border-[var(--shush-border)] px-5 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
            >
              <div className="w-10 h-1.5 rounded-full bg-[var(--shush-border)] mx-auto mb-4" />
              <div className="font-display font-semibold text-base mb-4">Share &amp; Tools</div>

              <div className="grid grid-cols-4 gap-2.5 mb-3.5">
                <button
                  type="button"
                  onClick={() => {
                    onBeforeExternalPicker?.();
                    cameraInputRef.current?.click();
                  }}
                  className="min-h-[78px] flex flex-col items-center justify-center gap-1.5 py-2.5 px-1 rounded-2xl bg-[var(--shush-elevated)] active:scale-95 transition-transform"
                >
                  <div className="w-10 h-10 rounded-full bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] flex items-center justify-center">
                    <Camera className="w-5 h-5" />
                  </div>
                  <span className="text-[11px] font-medium">Camera</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onBeforeExternalPicker?.();
                    galleryInputRef.current?.click();
                  }}
                  className="min-h-[78px] flex flex-col items-center justify-center gap-1.5 py-2.5 px-1 rounded-2xl bg-[var(--shush-elevated)] active:scale-95 transition-transform"
                >
                  <div className="w-10 h-10 rounded-full bg-[var(--shush-secondary-soft)] text-[var(--shush-secondary)] flex items-center justify-center">
                    <ImageIcon className="w-5 h-5" />
                  </div>
                  <span className="text-[11px] font-medium">Gallery</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onBeforeExternalPicker?.();
                    fileInputRef.current?.click();
                  }}
                  className="min-h-[78px] flex flex-col items-center justify-center gap-1.5 py-2.5 px-1 rounded-2xl bg-[var(--shush-elevated)] active:scale-95 transition-transform"
                >
                  <div className="w-10 h-10 rounded-full bg-amber-500/15 text-amber-400 flex items-center justify-center">
                    <FileText className="w-5 h-5" />
                  </div>
                  <span className="text-[11px] font-medium">File</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAttachOpen(false);
                    setSketchOpen(true);
                    onSketchOpen(contact.id);
                  }}
                  className="min-h-[78px] flex flex-col items-center justify-center gap-1.5 py-2.5 px-1 rounded-2xl bg-[var(--shush-elevated)] active:scale-95 transition-transform"
                >
                  <div className="w-10 h-10 rounded-full bg-violet-500/15 text-violet-400 flex items-center justify-center">
                    <Pencil className="w-5 h-5" />
                  </div>
                  <span className="text-[11px] font-medium">Live Sketch</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAttachOpen(false);
                    setStickerMakerOpen(true);
                  }}
                  className="min-h-[78px] flex flex-col items-center justify-center gap-1.5 py-2.5 px-1 rounded-2xl bg-[var(--shush-elevated)] active:scale-95 transition-transform"
                >
                  <div className="w-10 h-10 rounded-full bg-pink-500/15 text-pink-400 flex items-center justify-center">
                    <Sparkles className="w-5 h-5" />
                  </div>
                  <span className="text-[11px] font-medium">Sticker</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAttachOpen(false);
                    setWatchOpen(true);
                  }}
                  className="min-h-[78px] flex flex-col items-center justify-center gap-1.5 py-2.5 px-1 rounded-2xl bg-[var(--shush-elevated)] active:scale-95 transition-transform"
                >
                  <div className="w-10 h-10 rounded-full bg-sky-500/15 text-sky-400 flex items-center justify-center">
                    <Radio className="w-5 h-5" />
                  </div>
                  <span className="text-[11px] font-medium">Watch Sync</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAttachOpen(false);
                    setPingPickerOpen(true);
                  }}
                  className="min-h-[78px] flex flex-col items-center justify-center gap-1.5 py-2.5 px-1 rounded-2xl bg-[var(--shush-elevated)] active:scale-95 transition-transform"
                >
                  <div className="w-10 h-10 rounded-full bg-emerald-500/15 text-emerald-400 flex items-center justify-center">
                    <Zap className="w-5 h-5" />
                  </div>
                  <span className="text-[11px] font-medium">Ping / Tap</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAttachOpen(false);
                    void startVoiceRecording(true);
                  }}
                  className="min-h-[78px] flex flex-col items-center justify-center gap-1.5 py-2.5 px-1 rounded-2xl bg-[var(--shush-elevated)] active:scale-95 transition-transform"
                >
                  <div className="w-10 h-10 rounded-full bg-rose-500/15 text-rose-400 flex items-center justify-center">
                    <ShushMicIcon className="w-5 h-5" />
                  </div>
                  <span className="text-[11px] font-medium">Voice</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAttachOpen(false);
                    setVideoNoteOpen(true);
                  }}
                  className="min-h-[78px] flex flex-col items-center justify-center gap-1.5 py-2.5 px-1 rounded-2xl bg-[var(--shush-elevated)] active:scale-95 transition-transform"
                >
                  <div className="w-10 h-10 rounded-full bg-cyan-500/15 text-cyan-400 flex items-center justify-center">
                    <Video className="w-5 h-5" />
                  </div>
                  <span className="text-[11px] font-medium">Video Note</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAttachOpen(false);
                    setPollCreatorOpen(true);
                  }}
                  className="min-h-[78px] flex flex-col items-center justify-center gap-1.5 py-2.5 px-1 rounded-2xl bg-[var(--shush-elevated)] active:scale-95 transition-transform"
                >
                  <div className="w-10 h-10 rounded-full bg-indigo-500/15 text-indigo-400 flex items-center justify-center">
                    <BarChart3 className="w-5 h-5" />
                  </div>
                  <span className="text-[11px] font-medium">Poll</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAttachOpen(false);
                    setLocationShareOpen(true);
                  }}
                  className="min-h-[78px] flex flex-col items-center justify-center gap-1.5 py-2.5 px-1 rounded-2xl bg-[var(--shush-elevated)] active:scale-95 transition-transform"
                >
                  <div className="w-10 h-10 rounded-full bg-teal-500/15 text-teal-400 flex items-center justify-center">
                    <MapPin className="w-5 h-5" />
                  </div>
                  <span className="text-[11px] font-medium">Location</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAttachOpen(false);
                    setContactShareOpen(true);
                  }}
                  className="min-h-[78px] flex flex-col items-center justify-center gap-1.5 py-2.5 px-1 rounded-2xl bg-[var(--shush-elevated)] active:scale-95 transition-transform"
                >
                  <div className="w-10 h-10 rounded-full bg-orange-500/15 text-orange-400 flex items-center justify-center">
                    <User className="w-5 h-5" />
                  </div>
                  <span className="text-[11px] font-medium">Contact</span>
                </button>
              </div>

              <p className="text-[11px] text-[var(--shush-muted)] text-center">
                Tip: Long-press Send to schedule or send silently. Double-tap any message to react ❤️.
              </p>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Download Storage Prompt */}
      <AnimatePresence>
        {storagePrompt && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setStoragePrompt(null)}
            className="absolute inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end"
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              onClick={(e) => e.stopPropagation()}
              className="w-full rounded-t-3xl bg-[var(--shush-surface)] border-t border-[var(--shush-border)] px-5 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
            >
              <div className="w-10 h-1.5 rounded-full bg-[var(--shush-border)] mx-auto mb-4" />
              <div className="font-display font-bold text-base mb-1">
                {storagePrompt.kind === 'hd-photo' ? 'Download HD photo' : 'Download file'}
              </div>
              <p className="text-xs text-[var(--shush-muted)] mb-4">
                Choose where to keep this {storagePrompt.kind === 'hd-photo' ? 'photo' : 'file'}. Downloading HD replaces the light version automatically.
              </p>

              <div className="space-y-2.5 mb-4">
                <button
                  type="button"
                  onClick={() => {
                    const current = storagePrompt;
                    if (rememberChoice) onUpdateMediaPreference('app-only');
                    setStoragePrompt(null);
                    void executeMediaDownload(current.msg, current.kind, false);
                  }}
                  className="w-full p-3.5 rounded-2xl bg-[var(--shush-accent-soft)] border border-[var(--shush-accent)]/35 text-left flex items-center gap-3 active:scale-[0.99] transition-transform"
                >
                  <div className="w-10 h-10 rounded-xl bg-[var(--shush-accent)]/20 text-[var(--shush-accent)] flex items-center justify-center shrink-0">
                    <Shield className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold">Keep in Shush only</div>
                    <div className="text-xs text-[var(--shush-muted)]">
                      Hidden from your phone&apos;s gallery and downloads
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const current = storagePrompt;
                    if (rememberChoice) onUpdateMediaPreference('device');
                    setStoragePrompt(null);
                    void executeMediaDownload(current.msg, current.kind, true);
                  }}
                  className="w-full p-3.5 rounded-2xl bg-[var(--shush-elevated)] border border-[var(--shush-border)] text-left flex items-center gap-3 active:scale-[0.99] transition-transform"
                >
                  <div className="w-10 h-10 rounded-xl bg-[var(--shush-bg)] text-[var(--shush-fg)] flex items-center justify-center shrink-0">
                    <Smartphone className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold">Save to device too</div>
                    <div className="text-xs text-[var(--shush-muted)]">
                      Downloads a copy directly to your phone
                    </div>
                  </div>
                </button>
              </div>

              <label className="flex items-center gap-2.5 text-xs text-[var(--shush-muted)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={rememberChoice}
                  onChange={(e) => setRememberChoice(e.target.checked)}
                  className="accent-[var(--shush-accent)] w-4 h-4 rounded"
                />
                <span>Remember my choice (changeable in Settings)</span>
              </label>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Upgraded Fullscreen Photo Lightbox (Pinch-Zoom, Swipe Gallery, Swipe-Down Dismiss, View-Once Burn) */}
      {lightboxMsg && (() => {
        if (lightboxMsg.viewOnce) {
          const voSrc = getDisplayImageUrl(lightboxMsg);
          if (!voSrc) return null;
          return (
            <PhotoLightboxModal
              photos={[
                {
                  messageId: lightboxMsg.id,
                  src: voSrc,
                  caption: lightboxMsg.text || undefined,
                  senderName: lightboxMsg.sender === 'me' ? 'You' : shownName,
                  timestamp: lightboxMsg.timestamp,
                  viewOnce: true,
                  fileName: lightboxMsg.attachment?.fileName,
                },
              ]}
              initialIndex={0}
              onViewOnceClosed={(mid) => onMarkViewOnceOpened(contact.id, mid)}
              onClose={() => setLightboxMsg(null)}
            />
          );
        }
        const idx = galleryLightboxPhotos.findIndex((p) => p.messageId === lightboxMsg.id);
        if (idx < 0) return null;
        return (
          <PhotoLightboxModal
            photos={galleryLightboxPhotos}
            initialIndex={idx}
            onUpgradeHd={(mid) => {
              const target = messages.find((m) => m.id === mid);
              setLightboxMsg(null);
              if (target) requestMediaDownload(target, 'hd-photo');
            }}
            onSaveToDevice={(item) => {
              triggerDeviceDownload(item.src, item.fileName || 'shush_photo.jpg');
              onNotify('Saved to device.');
            }}
            onClose={() => setLightboxMsg(null)}
          />
        );
      })()}

      {/* Long-Press Reactions & Actions */}
      <AnimatePresence>
        {selectedMsg && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setSelectedMsg(null)}
            className="absolute inset-0 z-40 bg-black/55 backdrop-blur-xs flex flex-col justify-end px-4 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))]"
          >
            <motion.div
              initial={{ y: 24, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 24, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="space-y-3"
            >
              <div className="flex items-center justify-around px-2 py-2 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] shadow-xl">
                {REACTION_EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => {
                      hapticTick(8);
                      onToggleReaction(contact.id, selectedMsg.id, emoji);
                      setSelectedMsg(null);
                    }}
                    className="w-10 h-10 rounded-full text-xl hover:bg-[var(--shush-elevated)] active:scale-125 transition-transform flex items-center justify-center"
                  >
                    {emoji}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    const target = selectedMsg;
                    setSelectedMsg(null);
                    setEmojiPickerTarget(target);
                  }}
                  aria-label="More emoji reactions"
                  className="w-10 h-10 rounded-full bg-[var(--shush-elevated)] text-[var(--shush-fg)] active:scale-95 transition-transform flex items-center justify-center"
                >
                  <Plus className="w-5 h-5" />
                </button>
              </div>

              <div className="rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] overflow-hidden divide-y divide-[var(--shush-border)] max-h-[55vh] overflow-y-auto no-scrollbar">
                <button
                  type="button"
                  onClick={() => {
                    setReplyTo({
                      messageId: selectedMsg.id,
                      senderName: selectedMsg.sender === 'me' ? 'You' : shownName,
                      preview: selectedMsg.text || selectedMsg.attachment?.fileName || selectedMsg.type,
                    });
                    setSelectedMsg(null);
                  }}
                  className="w-full h-12 px-4 flex items-center gap-3 text-sm font-medium"
                >
                  <Reply className="w-4 h-4 text-[var(--shush-accent)]" />
                  Reply
                </button>
                {selectedMsg.sender === 'me' && selectedMsg.type === 'text' && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingMsg(selectedMsg);
                      setDraft(selectedMsg.text);
                      setReplyTo(null);
                      setSelectedMsg(null);
                      requestAnimationFrame(() => composerInputRef.current?.focus({ preventScroll: true }));
                    }}
                    className="w-full h-12 px-4 flex items-center gap-3 text-sm font-medium"
                  >
                    <Edit3 className="w-4 h-4 text-[var(--shush-accent)]" />
                    Edit message
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    hapticTick(8);
                    onToggleStarMessage(contact.id, selectedMsg.id);
                    setSelectedMsg(null);
                  }}
                  className="w-full h-12 px-4 flex items-center gap-3 text-sm font-medium"
                >
                  <Star
                    className={`w-4 h-4 ${
                      selectedMsg.starred ? 'text-amber-400 fill-current' : 'text-[var(--shush-accent)]'
                    }`}
                  />
                  {selectedMsg.starred ? 'Unstar message' : 'Star message'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onTogglePinMessage(contact.id, selectedMsg.id);
                    setSelectedMsg(null);
                  }}
                  className="w-full h-12 px-4 flex items-center gap-3 text-sm font-medium"
                >
                  <Pin className="w-4 h-4 text-[var(--shush-accent)]" />
                  {(contact.pinnedMessageIds || []).includes(selectedMsg.id) ? 'Unpin message' : 'Pin message'}
                </button>
                {selectedMsg.text && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = selectedMsg;
                      setSelectedMsg(null);
                      void handleTranslateMessage(target);
                    }}
                    className="w-full h-12 px-4 flex items-center gap-3 text-sm font-medium"
                  >
                    <Languages className="w-4 h-4 text-[var(--shush-accent)]" />
                    Translate to {getLanguageLabel(preferredLanguage || 'en')}
                  </button>
                )}
                {selectedMsg.text && (
                  <button
                    type="button"
                    onClick={() => {
                      onSecureCopy(selectedMsg.text, 'Message');
                      setSelectedMsg(null);
                    }}
                    className="w-full h-12 px-4 flex items-center gap-3 text-sm font-medium"
                  >
                    <Copy className="w-4 h-4 text-[var(--shush-muted)]" />
                    Copy
                  </button>
                )}
                {selectedMsg.text && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectTextTarget(selectedMsg.text);
                      setSelectedMsg(null);
                    }}
                    className="w-full h-12 px-4 flex items-center gap-3 text-sm font-medium"
                  >
                    <Type className="w-4 h-4 text-[var(--shush-muted)]" />
                    Select text
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setMessageInfoTarget(selectedMsg);
                    setSelectedMsg(null);
                  }}
                  className="w-full h-12 px-4 flex items-center gap-3 text-sm font-medium"
                >
                  <Info className="w-4 h-4 text-[var(--shush-muted)]" />
                  Message info
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMultiSelectIds([selectedMsg.id]);
                    setSelectedMsg(null);
                  }}
                  className="w-full h-12 px-4 flex items-center gap-3 text-sm font-medium"
                >
                  <CheckSquare className="w-4 h-4 text-[var(--shush-muted)]" />
                  Select multiple
                </button>
                {contacts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setForwardingMsgs([selectedMsg]);
                      setSelectedMsg(null);
                    }}
                    className="w-full h-12 px-4 flex items-center gap-3 text-sm font-medium"
                  >
                    <Forward className="w-4 h-4 text-[var(--shush-muted)]" />
                    Forward
                  </button>
                )}
                {selectedMsg.sender === 'me' && !contact.isSelfNotes && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = selectedMsg;
                      setSelectedMsg(null);
                      handleInitiateUnsend(target);
                    }}
                    className="w-full h-12 px-4 flex items-center gap-3 text-sm font-medium text-amber-400"
                  >
                    <RotateCcw className="w-4 h-4" />
                    Unsend for everyone
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const target = selectedMsg;
                    setSelectedMsg(null);
                    handleInitiateDeleteLocal(target);
                  }}
                  className="w-full h-12 px-4 flex items-center gap-3 text-sm font-medium text-rose-400"
                >
                  <Trash2 className="w-4 h-4" />
                  Delete for me
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Forward Picker (supports single or multi-selected messages) */}
      <AnimatePresence>
        {forwardingMsgs && forwardingMsgs.length > 0 && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setForwardingMsgs(null)}
            className="absolute inset-0 z-40 bg-black/55 backdrop-blur-xs flex items-end"
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              onClick={(e) => e.stopPropagation()}
              className="w-full rounded-t-3xl bg-[var(--shush-surface)] border-t border-[var(--shush-border)] px-5 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))] max-h-[65%] overflow-y-auto"
            >
              <div className="w-10 h-1.5 rounded-full bg-[var(--shush-border)] mx-auto mb-4" />
              <div className="font-display font-semibold text-base mb-3">
                Forward {forwardingMsgs.length > 1 ? `${forwardingMsgs.length} messages ` : ''}to
              </div>
              <div className="space-y-1">
                {contacts
                  .filter((c) => c.id !== contact.id)
                  .map((target) => (
                    <button
                      key={target.id}
                      type="button"
                      onClick={() => {
                        forwardingMsgs.forEach((m) => onForwardMessage(target.id, m));
                        setForwardingMsgs(null);
                      }}
                      className="w-full p-2.5 rounded-xl flex items-center gap-3 hover:bg-[var(--shush-elevated)] text-left"
                    >
                      <Avatar
                        name={target.displayName}
                        initials={target.initials}
                        avatarUrl={target.avatarUrl}
                        accentTone={target.accentTone}
                        size="sm"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold truncate">{target.displayName}</div>
                        <div className="text-xs font-mono text-[var(--shush-muted)] truncate">
                          {target.handle}
                        </div>
                      </div>
                    </button>
                  ))}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Contact Info, Nickname, Per-Chat Theme & Copy/Share Sheet */}
      <AnimatePresence>
        {infoOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setInfoOpen(false)}
            className="absolute inset-0 z-40 bg-black/55 backdrop-blur-xs flex items-end"
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-h-[85%] overflow-y-auto rounded-t-3xl bg-[var(--shush-surface)] border-t border-[var(--shush-border)] px-5 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))] space-y-4"
            >
              <div className="w-10 h-1.5 rounded-full bg-[var(--shush-border)] mx-auto" />
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setInfoOpen(false);
                      setProfilePreviewOpen(true);
                    }}
                    className="rounded-full active:scale-95 transition-transform"
                  >
                    <Avatar
                      name={shownName}
                      initials={contact.initials}
                      avatarUrl={contact.avatarUrl}
                      accentTone={contact.accentTone}
                      isOnline={isVisibleOnline}
                      size="md"
                    />
                  </button>
                  <div>
                    <div className="font-display font-bold text-base">{shownName}</div>
                    {contact.nickname && contact.nickname.trim() !== contact.displayName && (
                      <div className="text-[11px] text-[var(--shush-muted)]">Profile: {contact.displayName}</div>
                    )}
                    <div className="text-xs font-mono text-[var(--shush-muted)]">{contact.handle}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onToggleFavorite(contact.id)}
                  className={`w-10 h-10 rounded-full flex items-center justify-center border transition-colors ${
                    contact.favorite
                      ? 'bg-amber-500/15 border-amber-500/35 text-amber-400'
                      : 'border-[var(--shush-border)] text-[var(--shush-muted)]'
                  }`}
                  aria-label="Favorite"
                >
                  <Star className={`w-4 h-4 ${contact.favorite ? 'fill-current' : ''}`} />
                </button>
              </div>

              {/* Private Local Nickname */}
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={nickEditDraft}
                  onChange={(e) => setNickEditDraft(e.target.value)}
                  maxLength={32}
                  placeholder="Set private nickname (only you see this)"
                  className="flex-1 h-10 px-3 rounded-xl bg-[var(--shush-bg)] border border-[var(--shush-border)] text-xs focus:outline-none focus:border-[var(--shush-accent)]"
                />
                <button
                  type="button"
                  onClick={() => {
                    onSaveNickname(contact.id, nickEditDraft.trim());
                    hapticTick(8);
                  }}
                  className="h-10 px-3.5 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] text-xs font-semibold"
                >
                  Save
                </button>
              </div>

              {/* Per-Chat Theme Picker */}
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--shush-muted)]">
                  <Palette className="w-3.5 h-3.5 text-[var(--shush-accent)]" />
                  <span>Chat theme (this chat only)</span>
                </div>
                <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                  <button
                    type="button"
                    onClick={() => onSetChatTheme(contact.id, 'default')}
                    className={`px-3 py-2 rounded-xl border text-xs font-semibold shrink-0 ${
                      !contact.chatTheme || contact.chatTheme === 'default'
                        ? 'border-[var(--shush-accent)] bg-[var(--shush-accent-soft)] text-[var(--shush-accent)]'
                        : 'border-[var(--shush-border)] bg-[var(--shush-bg)] text-[var(--shush-muted)]'
                    }`}
                  >
                    App Default
                  </button>
                  {SHUSH_THEMES.map((t) => {
                    const active = contact.chatTheme === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => onSetChatTheme(contact.id, t.id)}
                        className={`px-2.5 py-2 rounded-xl border text-xs font-medium shrink-0 flex items-center gap-1.5 ${
                          active
                            ? 'border-[var(--shush-accent)] bg-[var(--shush-accent-soft)]'
                            : 'border-[var(--shush-border)] bg-[var(--shush-bg)]'
                        }`}
                      >
                        <span
                          className="w-3.5 h-3.5 rounded-full border border-white/25"
                          style={{ backgroundColor: t.swatchAccent }}
                        />
                        <span>{t.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Quick Chat Hubs: Shared Media, Starred, Wallpaper & Disappearing Timer */}
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setInfoOpen(false);
                    setSharedMediaTab('media');
                  }}
                  className="p-3 rounded-2xl bg-[var(--shush-elevated)] flex flex-col items-center gap-1.5 active:scale-95 transition-transform"
                >
                  <FolderOpen className="w-4 h-4 text-[var(--shush-accent)]" />
                  <span className="text-[11px] font-semibold">Media &amp; Files</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInfoOpen(false);
                    setSharedMediaTab('starred');
                  }}
                  className="p-3 rounded-2xl bg-[var(--shush-elevated)] flex flex-col items-center gap-1.5 active:scale-95 transition-transform"
                >
                  <Star className="w-4 h-4 text-amber-400" />
                  <span className="text-[11px] font-semibold">Starred</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInfoOpen(false);
                    setAppearanceOpen(true);
                  }}
                  className="p-3 rounded-2xl bg-[var(--shush-elevated)] flex flex-col items-center gap-1.5 active:scale-95 transition-transform"
                >
                  <Timer className="w-4 h-4 text-[var(--shush-accent)]" />
                  <span className="text-[11px] font-semibold">
                    {disappearingSec > 0 ? formatDisappearingLabel(disappearingSec) : 'Timer & BG'}
                  </span>
                </button>
              </div>

              {!contact.isSelfNotes && (
                <>
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => onSecureCopy(contact.handle, `${shownName}'s invite`)}
                      className="h-11 rounded-xl bg-[var(--shush-elevated)] text-xs font-semibold inline-flex items-center justify-center gap-2"
                    >
                      <Copy className="w-4 h-4 text-[var(--shush-accent)]" />
                      Copy Contact
                    </button>
                    <button
                      type="button"
                      onClick={() => onShareInvite(contact.handle, shownName)}
                      className="h-11 rounded-xl bg-[var(--shush-accent-soft)] text-[var(--shush-accent)] text-xs font-semibold inline-flex items-center justify-center gap-2"
                    >
                      <ShushShareIcon className="w-4 h-4" />
                      Share Contact
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowSafetyCode((v) => !v)}
                    className="w-full p-3.5 rounded-2xl bg-[var(--shush-bg)] border border-[var(--shush-border)] text-left"
                  >
                    <div className="flex items-center justify-between text-xs font-medium">
                      <span>Safety verification code</span>
                      <span className="text-[var(--shush-accent)]">{showSafetyCode ? 'Hide' : 'View'}</span>
                    </div>
                    {showSafetyCode && (
                      <div className="mt-2 font-mono text-[11px] leading-relaxed tracking-wider text-[var(--shush-muted)]">
                        {contact.fingerprint}
                      </div>
                    )}
                  </button>
                </>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Global Ping / Tap Picker */}
      <AnimatePresence>
        {pingPickerOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setPingPickerOpen(false)}
            className="absolute inset-0 z-40 bg-black/55 backdrop-blur-xs flex items-end"
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              onClick={(e) => e.stopPropagation()}
              className="w-full rounded-t-3xl bg-[var(--shush-surface)] border-t border-[var(--shush-border)] px-5 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))] space-y-3"
            >
              <div className="w-10 h-1.5 rounded-full bg-[var(--shush-border)] mx-auto" />
              <div>
                <div className="font-display font-bold text-base">Send a Global Ping to {shownName}</div>
                <p className="text-xs text-[var(--shush-muted)]">
                  Ultra-lightweight haptic &amp; ripple pulse — no text message needed.
                </p>
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                {(
                  [
                    { kind: 'ping' as PingKind, emoji: '⚡', title: 'Ping', sub: 'Quick nudge' },
                    { kind: 'tap' as PingKind, emoji: '👋', title: 'Tap', sub: 'Say hi' },
                    { kind: 'thinking' as PingKind, emoji: '💫', title: 'Thinking', sub: 'Of you' },
                  ]
                ).map((item) => (
                  <button
                    key={item.kind}
                    type="button"
                    onClick={() => {
                      onSendPingTap(contact.id, item.kind);
                      setPingPickerOpen(false);
                    }}
                    className="p-3 rounded-2xl bg-[var(--shush-elevated)] border border-[var(--shush-border)] flex flex-col items-center gap-1 active:scale-95 transition-transform"
                  >
                    <span className="text-2xl">{item.emoji}</span>
                    <span className="text-xs font-semibold">{item.title}</span>
                    <span className="text-[10px] text-[var(--shush-muted)]">{item.sub}</span>
                  </button>
                ))}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modals: Profile Picture Preview, Sticker Maker, Live Sketch, Watch Together */}
      {profilePreviewOpen && (
        <ProfilePreviewModal
          contact={contact}
          onSaveNickname={onSaveNickname}
          onClearConversation={onClearConversation}
          onBlockContact={onBlockContact}
          onRemoveContact={onRemoveContact}
          onClose={() => setProfilePreviewOpen(false)}
        />
      )}

      {stickerMakerOpen && (
        <StickerMakerModal
          onSaveSticker={(url, lbl) => {
            onSaveCustomSticker(url, lbl);
            onNotify('Saved to My Stickers!');
          }}
          onClose={() => setStickerMakerOpen(false)}
        />
      )}

      {sketchOpen && (
        <LiveSketchModal
          contactName={shownName}
          isPeerOnline={contact.isOnline}
          isPeerInSketch={isPeerInSketch}
          strokes={sketchStrokes}
          onAddLocalStroke={(s) => onSketchAddStroke(contact.id, s)}
          onUndoLocal={() => onSketchUndo(contact.id)}
          onClearAll={() => onSketchClear(contact.id)}
          onSendSnapshot={(url) => onSendSketchSnapshot(contact.id, url)}
          onSaveAsSticker={(url) => onSaveCustomSticker(url, 'Sketch')}
          onClose={() => {
            setSketchOpen(false);
            onSketchClose(contact.id);
          }}
        />
      )}

      {watchOpen && (
        <WatchTogetherSheet
          contactName={shownName}
          remoteEvent={remoteWatchEvent}
          onEmitSync={(ev) => onEmitWatchSync(contact.id, ev)}
          onClose={() => setWatchOpen(false)}
        />
      )}

      {/* In-App Encrypted File Preview Modal (Preview first + Save to Device) */}
      <AnimatePresence>
        {(() => {
          if (!previewFileMsgId) return null;
          const targetMsg = messages.find((m) => m.id === previewFileMsgId);
          if (!targetMsg?.attachment?.localMediaId) return null;
          return (
            <FilePreviewModal
              attachment={targetMsg.attachment}
              localMediaId={targetMsg.attachment.localMediaId}
              onClose={() => setPreviewFileMsgId(null)}
              onSavedToDevice={() => onMarkAttachmentSaved(contact.id, targetMsg.id)}
              onDeleteLocalCopy={() => onRemoveLocalAttachmentCopy(contact.id, targetMsg.id)}
              onNotify={onNotify}
            />
          );
        })()}
      </AnimatePresence>

      {/* Pre-Send Media Composer (Multi-pick, Captions, View-Once, Rotate/Crop/Draw/Privacy-Blur) */}
      {pendingComposerFiles && pendingComposerFiles.length > 0 && (
        <MediaComposerModal
          initialFiles={pendingComposerFiles}
          contactName={shownName}
          onSend={(items) => void handleSendComposedMedia(items)}
          onClose={() => setPendingComposerFiles(null)}
        />
      )}

      {/* Circular Round Video Note Recorder */}
      {videoNoteOpen && (
        <VideoNoteModal
          contactName={shownName}
          onSend={(blob, dur, poster) => {
            setVideoNoteOpen(false);
            onSendVideoNote(contact.id, blob, dur, poster);
          }}
          onClose={() => setVideoNoteOpen(false)}
        />
      )}

      {/* In-Chat Poll Creator */}
      {pollCreatorOpen && (
        <PollCreatorModal
          onCreatePoll={(poll) => {
            setPollCreatorOpen(false);
            onSendPoll(contact.id, poll);
          }}
          onClose={() => setPollCreatorOpen(false)}
        />
      )}

      {/* Shared Media / Files / Voice / Links / Starred Hub */}
      {sharedMediaTab && (
        <SharedMediaSheet
          title={shownName}
          messages={messages}
          initialTab={sharedMediaTab}
          onJumpToMessage={(mid) => {
            setSharedMediaTab(null);
            setTimeout(() => jumpToMessage(mid), 120);
          }}
          onOpenPhoto={(mid) => {
            const target = messages.find((m) => m.id === mid);
            setSharedMediaTab(null);
            if (target) setLightboxMsg(target);
          }}
          onOpenFile={(m) => {
            setSharedMediaTab(null);
            requestMediaDownload(m, 'file');
          }}
          onOpenLink={(url) => {
            setSharedMediaTab(null);
            setActiveLinkUrl(url);
          }}
          onClose={() => setSharedMediaTab(null)}
        />
      )}

      {/* Chat Wallpaper, Text Size & Disappearing Messages Timer */}
      {appearanceOpen && (
        <ChatAppearanceSheet
          wallpaper={activeWallpaper}
          fontSize={chatFontSize}
          disappearingTimerSec={disappearingSec}
          isSelfNotes={contact.isSelfNotes}
          onChangeWallpaper={(wp, customUrl) => onSetChatWallpaper(contact.id, wp, customUrl)}
          onChangeFontSize={onSetChatFontSize}
          onChangeDisappearing={(sec) => onSetDisappearingTimer(contact.id, sec)}
          onClose={() => setAppearanceOpen(false)}
        />
      )}

      {/* Message Delivery Info Sheet */}
      {messageInfoTarget && (
        <MessageInfoSheet
          message={messageInfoTarget}
          peerName={shownName}
          onClose={() => setMessageInfoTarget(null)}
        />
      )}

      {/* Partial Select Text Sheet */}
      {selectTextTarget && (
        <SelectTextSheet
          text={selectTextTarget}
          onCopyAll={() => onSecureCopy(selectTextTarget, 'Message')}
          onClose={() => setSelectTextTarget(null)}
        />
      )}

      {/* Full Emoji Reaction Picker */}
      {emojiPickerTarget && (
        <EmojiReactionPickerSheet
          onPick={(emoji) => onToggleReaction(contact.id, emojiPickerTarget.id, emoji)}
          onClose={() => setEmojiPickerTarget(null)}
        />
      )}

      {/* Reaction Details Sheet */}
      {reactionDetailsTarget && (
        <ReactionDetailsSheet
          reactions={reactionDetailsTarget.reactions}
          peerName={shownName}
          onToggleMyReaction={(emoji) =>
            onToggleReaction(contact.id, reactionDetailsTarget.id, emoji)
          }
          onClose={() => setReactionDetailsTarget(null)}
        />
      )}

      {/* Silent Send & Schedule Message Sheet */}
      {sendOptionsOpen && (
        <SendOptionsSheet
          onSendSilently={() => handleSend({ silent: true })}
          onSchedule={(scheduledFor) => {
            const clean = draft.trim();
            if (!clean) return;
            onScheduleMessage(contact.id, clean, scheduledFor, replyTo || undefined);
            setDraft('');
            writeChatDraft(contact.id, '');
            setReplyTo(null);
          }}
          onClose={() => setSendOptionsOpen(false)}
        />
      )}

      {/* Contact Card Share Sheet */}
      {contactShareOpen && (
        <ContactShareSheet
          contacts={contacts}
          excludeContactId={contact.id}
          onShareContact={(shared) => onSendContactCard(contact.id, shared)}
          onClose={() => setContactShareOpen(false)}
        />
      )}

      {/* Encrypted Location Share Sheet */}
      {locationShareOpen && (
        <LocationShareSheet
          contactName={shownName}
          onSendLocation={(loc) => onSendLocation(contact.id, loc)}
          onClose={() => setLocationShareOpen(false)}
        />
      )}

      {/* Native Android Link Action Sheet */}
      {activeLinkUrl && (
        <LinkActionSheet
          url={activeLinkUrl}
          onCopy={(url) => onSecureCopy(url, 'Link')}
          onClose={() => setActiveLinkUrl(null)}
        />
      )}
    </motion.div>
  );
};

export { putLocalMediaRecord };
