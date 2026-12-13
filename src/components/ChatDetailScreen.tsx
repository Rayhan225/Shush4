import React, { useEffect, useRef, useState } from 'react';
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
} from 'lucide-react';
import type {
  ChatMessage,
  ChatThemeId,
  Contact,
  CustomSticker,
  MediaDownloadPreference,
  PingKind,
  ReplyRef,
  SketchStroke,
  StickerPack,
  WatchTogetherEvent,
} from '../types/shush';
import { getContactDisplayName } from '../data/seedData';
import { SHUSH_THEMES } from '../data/themes';
import { Avatar } from './Avatar';
import { formatShortTime } from './ChatListTab';
import { ProfilePreviewModal } from './ProfilePreviewModal';
import { ExpressionTray } from './ExpressionTray';
import { StickerMakerModal } from './StickerMakerModal';
import { LiveSketchModal } from './LiveSketchModal';
import { WatchTogetherSheet } from './WatchTogetherSheet';
import { hapticTick } from '../transport/transportClient';
import { useBackHandler } from '../utils/backNavigation';
import {
  SUPPORTED_LANGUAGES,
  getLanguageLabel,
  translateText,
} from '../utils/translator';
import {
  extractRealWaveform,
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
  onSendText: (contactId: string, text: string, replyTo?: ReplyRef) => void;
  onSendVoice: (contactId: string, durationSec: number, waveform: number[], audioDataUrl: string) => void;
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
    }
  ) => void;
  onSendFile: (
    contactId: string,
    payload: {
      fileName: string;
      fileSizeBytes: number;
      mimeType: string;
      dataUrl: string;
    }
  ) => void;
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
}

const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '🔥', '🙏'];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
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
}) => {
  const [draft, setDraft] = useState('');
  const [draftUndoStack, setDraftUndoStack] = useState<string[]>([]);
  const [replyTo, setReplyTo] = useState<ReplyRef | null>(null);
  const [selectedMsg, setSelectedMsg] = useState<ChatMessage | null>(null);
  const [forwardingMsg, setForwardingMsg] = useState<ChatMessage | null>(null);
  const [attachOpen, setAttachOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [showSafetyCode, setShowSafetyCode] = useState(false);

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
  const [downloadingIds, setDownloadingIds] = useState<Record<string, boolean>>({});
  const [storagePrompt, setStoragePrompt] = useState<{
    msg: ChatMessage;
    kind: 'hd-photo' | 'file';
  } | null>(null);
  const [rememberChoice, setRememberChoice] = useState(false);

  // Android Back Arrow / Edge-Swipe Gestures: strictly ONE state back at a time
  useBackHandler(Boolean(lightboxMsg), 100, () => {
    setLightboxMsg(null);
  });
  useBackHandler(Boolean(selectedMsg), 85, () => {
    setSelectedMsg(null);
  });
  useBackHandler(Boolean(forwardingMsg), 84, () => {
    setForwardingMsg(null);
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

  // Real microphone voice recording (strict auto-stop on leave/unmount)
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [recordingBars, setRecordingBars] = useState<number[]>([]);
  const isRecordingRef = useRef(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const analyserRef = useRef<{ ctx: AudioContext; analyser: AnalyserNode } | null>(null);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isTypingSentRef = useRef(false);

  // Swipe-to-reply gesture
  const [swipeMsgId, setSwipeMsgId] = useState<string | null>(null);
  const [swipeDx, setSwipeDx] = useState(0);
  const swipeDxRef = useRef(0);
  const swipeStartRef = useRef<{ x: number; y: number; msg: ChatMessage } | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Instant in-conversation message search
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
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

  // Hydrate HD photos & voice audio stored in IndexedDB
  useEffect(() => {
    let active = true;
    for (const m of messages) {
      const mediaId = m.attachment?.localMediaId || m.voiceNote?.mediaLocalId;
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

  // Real voice note playback
  useEffect(() => {
    if (!playingVoiceId) return;
    const msg = messages.find((m) => m.id === playingVoiceId);
    if (!msg?.voiceNote) return;

    const src =
      msg.voiceNote.audioDataUrl ||
      (msg.voiceNote.mediaLocalId ? resolvedMedia[msg.voiceNote.mediaLocalId] : undefined);

    if (!src) {
      onNotify('Voice audio not found locally.');
      setPlayingVoiceId(null);
      return;
    }

    const audio = new Audio(src);
    audio.playbackRate = voiceSpeed;
    audioElRef.current = audio;
    audio.ontimeupdate = () => {
      if (audio.duration > 0) {
        setVoiceProgress((p) => ({ ...p, [playingVoiceId]: audio.currentTime / audio.duration }));
      }
    };
    audio.onended = () => {
      setPlayingVoiceId(null);
      setVoiceProgress((p) => ({ ...p, [playingVoiceId]: 0 }));
    };
    void audio.play().catch(() => {
      setPlayingVoiceId(null);
    });

    return () => {
      audio.pause();
      audioElRef.current = null;
    };
  }, [playingVoiceId, voiceSpeed, messages, resolvedMedia, onNotify]);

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

  const handleSend = () => {
    const clean = draft.trim();
    if (!clean) return;
    hapticTick(8);
    if (isTypingSentRef.current) {
      isTypingSentRef.current = false;
      onTypingChange(contact.id, false);
    }
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    onSendText(contact.id, clean, replyTo || undefined);
    setDraft('');
    setDraftUndoStack([]);
    setReplyTo(null);
    if (composerInputRef.current) {
      composerInputRef.current.style.height = 'auto';
      composerInputRef.current.focus({ preventScroll: true });
    }
  };

  const startVoiceRecording = async () => {
    if (isRecordingRef.current) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      hapticTick(15);
      isRecordingRef.current = true;
      setIsRecording(true);
      setRecordingSec(0);
      setRecordingBars([]);
      recordedChunksRef.current = [];

      const mr = new MediaRecorder(stream);
      mediaRecorderRef.current = mr;
      mr.ondataavailable = (e) => {
        if (e.data.size > 0) recordedChunksRef.current.push(e.data);
      };
      mr.start();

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

      const started = Date.now();
      recordTimerRef.current = setInterval(() => {
        setRecordingSec(Math.max(1, Math.floor((Date.now() - started) / 1000)));
        analyser.getByteFrequencyData(freqData);
        const avg = freqData.reduce((a, b) => a + b, 0) / Math.max(1, freqData.length);
        const norm = Math.max(0.15, Math.min(1, avg / 140));
        setRecordingBars((prev) => [...prev.slice(-22), norm]);
      }, 180);
    } catch {
      onNotify('Allow microphone access to send voice messages.');
    }
  };

  const stopVoiceRecording = (send: boolean) => {
    if (!isRecordingRef.current) return;
    isRecordingRef.current = false;
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    analyserRef.current?.ctx.close().catch(() => undefined);
    analyserRef.current = null;

    const finalSec = Math.max(1, recordingSec);
    const mr = mediaRecorderRef.current;
    mediaRecorderRef.current = null;
    setIsRecording(false);
    setRecordingSec(0);
    setRecordingBars([]);

    if (mr && mr.state !== 'inactive') {
      mr.onstop = async () => {
        mr.stream.getTracks().forEach((t) => t.stop());
        if (!send) return;
        const blob = new Blob(recordedChunksRef.current, { type: mr.mimeType || 'audio/webm' });
        const [waveform, dataUrl] = await Promise.all([
          extractRealWaveform(blob, 24),
          readFileAsDataUrl(blob),
        ]);
        hapticTick(10);
        onSendVoice(contact.id, finalSec, waveform, dataUrl);
      };
      mr.stop();
    } else if (mr) {
      mr.stream.getTracks().forEach((t) => t.stop());
    }
  };

  const handlePhotoFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAttachOpen(false);
    if (file.type.startsWith('video/')) {
      if (file.size > 64 * 1024 * 1024) {
        onNotify('Please pick a video under 64 MB.');
        e.target.value = '';
        return;
      }
      try {
        const dataUrl = await readFileAsDataUrl(file);
        hapticTick(10);
        onSendFile(contact.id, {
          fileName: file.name || `video_${Date.now()}.mp4`,
          fileSizeBytes: file.size,
          mimeType: file.type || 'video/mp4',
          dataUrl,
        });
      } catch {
        onNotify('Could not read that video.');
      }
      e.target.value = '';
      return;
    }
    try {
      const prepared = await prepareLightAndHdImage(file, bandwidthSaver);
      hapticTick(10);
      onSendPhoto(contact.id, {
        fileName: file.name || `photo_${Date.now()}.jpg`,
        ...prepared,
        caption: '',
      });
    } catch {
      onNotify('Could not process that photo.');
    }
    e.target.value = '';
  };

  const handleGeneralFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAttachOpen(false);
    if (file.size > 64 * 1024 * 1024) {
      onNotify('Please pick a file under 64 MB.');
      e.target.value = '';
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      hapticTick(10);
      onSendFile(contact.id, {
        fileName: file.name,
        fileSizeBytes: file.size,
        mimeType: file.type || 'application/octet-stream',
        dataUrl,
      });
    } catch {
      onNotify('Could not read that file.');
    }
    e.target.value = '';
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
    if (kind === 'file' && msg.attachment?.localMediaId && resolvedMedia[msg.attachment.localMediaId]) {
      const url = resolvedMedia[msg.attachment.localMediaId];
      const a = document.createElement('a');
      a.href = url;
      a.download = msg.attachment.fileName || 'shush-file';
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.click();
      return;
    }
    if (mediaDownloadPreference === 'ask') {
      setRememberChoice(false);
      setStoragePrompt({ msg, kind });
    } else {
      void executeMediaDownload(msg, kind, mediaDownloadPreference === 'device');
    }
  };

  const handlePointerDownMsg = (e: React.PointerEvent, msg: ChatMessage) => {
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
            ? 'Photo'
            : m.attachment?.mimeType?.startsWith('video/')
              ? 'Video'
              : m.text || m.attachment?.fileName || 'Attachment';
      setReplyTo({
        messageId: m.id,
        senderName: m.sender === 'me' ? 'You' : contact.displayName,
        preview: previewText,
      });
      requestAnimationFrame(() => composerInputRef.current?.focus({ preventScroll: true }));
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
  const statusLine = contact.isTyping
    ? 'typing...'
    : isVisibleOnline
      ? 'Active now'
      : showLastSeen && contact.lastSeenAt
        ? formatRelativeLastSeen(contact.lastSeenAt)
        : 'Messages deliver automatically';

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

      {/* Floating Header */}
      <header className="shrink-0 min-h-[56px] px-2 pt-[calc(0.6rem+env(safe-area-inset-top))] pb-2 flex items-center justify-between gap-1 bg-[var(--shush-bg)]/95 backdrop-blur-md border-b border-[var(--shush-border)] z-20">
        <div className="flex items-center gap-1 min-w-0 flex-1">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to chats"
            className="w-11 h-11 rounded-full flex items-center justify-center text-[var(--shush-fg)] hover:bg-[var(--shush-surface)] active:scale-95 transition-all shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>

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

          <button
            type="button"
            onClick={() => {
              setNickEditDraft(contact.nickname || '');
              setInfoOpen(true);
            }}
            className="flex items-center min-w-0 flex-1 text-left py-1 pl-2 rounded-xl"
          >
            <div className="min-w-0 flex-1">
              <div className="font-display font-semibold text-[15.5px] leading-tight truncate">
                {shownName}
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
                {statusLine}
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

      {/* Message Stream */}
      <div
        ref={listContainerRef}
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
        {messages.length === 0 ? (
          <div className="py-16 text-center px-6">
            <div className="flex justify-center">
              <Avatar
                name={contact.displayName}
                initials={contact.initials}
                avatarUrl={contact.avatarUrl}
                accentTone={contact.accentTone}
                isOnline={isVisibleOnline}
                size="lg"
              />
            </div>
            <div className="font-display font-bold text-base mt-3">{contact.displayName}</div>
            <p className="text-xs text-[var(--shush-muted)] mt-1">
              Messages and calls here stay strictly between the two of you.
            </p>
          </div>
        ) : (
          messages.map((msg, idx) => {
            const prev = messages[idx - 1];
            const next = messages[idx + 1];
            const samePrev =
              prev && prev.sender === msg.sender && msg.timestamp - prev.timestamp < 3 * 60 * 1000;
            const sameNext =
              next && next.sender === msg.sender && next.timestamp - msg.timestamp < 3 * 60 * 1000;
            const isMe = msg.sender === 'me';
            const isSwiping = swipeMsgId === msg.id;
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
              ((msg.type === 'sticker' && !msg.attachment?.sharedPack) ||
                msg.type === 'gif' ||
                msg.type === 'sketch' ||
                (msg.type === 'image' && !msg.text) ||
                (isVideoFile && Boolean(imgSrc)));
            const translation = msgTranslations[msg.id];
            const isTranslatingThis = translatingMsgId === msg.id;

            return (
              <React.Fragment key={msg.id}>
                {msg.id === unreadDividerMsgId && (
                  <div ref={unreadDividerRef} className="my-3 flex items-center justify-center">
                    <span className="px-3.5 py-1 rounded-full bg-[var(--shush-accent-soft)] border border-[var(--shush-accent)]/30 text-[11px] font-semibold text-[var(--shush-accent)] shadow-sm">
                      {initialUnreadCount} unread message{initialUnreadCount === 1 ? '' : 's'}
                    </span>
                  </div>
                )}
              <div
                data-msg-id={msg.id}
                className={`relative flex flex-col touch-pan-y ${isMe ? 'items-end' : 'items-start'} ${
                  samePrev ? 'mt-0.5' : 'mt-3'
                }`}
                onPointerDown={(e) => handlePointerDownMsg(e, msg)}
                onPointerMove={handlePointerMoveMsg}
                onPointerUp={handlePointerUpMsg}
                onPointerCancel={handlePointerUpMsg}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setSelectedMsg(msg);
                }}
              >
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

                  {/* 3-Stage Progressive Light + Resumable HD Photo — Frameless, zero extra outline */}
                  {msg.type === 'image' && msg.attachment && (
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
                  {isVideoFile && msg.attachment && imgSrc && (
                    <div className="relative overflow-hidden rounded-[20px] max-w-[268px]">
                      <video
                        src={imgSrc}
                        controls
                        playsInline
                        preload="metadata"
                        onClick={(e) => e.stopPropagation()}
                        className="w-full max-h-72 rounded-[20px] block bg-black"
                      />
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
                    </div>
                  )}

                  {/* File Attachment (or Video not yet downloaded) */}
                  {msg.type === 'file' && msg.attachment && !(isVideoFile && imgSrc) && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        requestMediaDownload(msg, 'file');
                      }}
                      className={`w-full mb-1.5 p-2.5 rounded-xl flex items-center gap-3 text-left ${
                        isMe ? 'bg-black/15' : 'bg-[var(--shush-surface)]'
                      }`}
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
                        <div className="text-xs font-semibold truncate">{msg.attachment.fileName}</div>
                        <div className="text-[11px] opacity-75 font-mono tabular-nums">
                          {isDownloading
                            ? typeof hdProg === 'number' && hdProg > 0
                              ? `Downloading ${Math.round(hdProg * 100)}%`
                              : 'Downloading...'
                            : `${formatBytes(msg.attachment.fileSizeBytes)}${msg.attachment.savedToDevice ? ' · Saved' : ''}`}
                        </div>
                      </div>
                      <Download className="w-4 h-4 opacity-80 shrink-0" />
                    </button>
                  )}

                  {/* Real Voice Message Player */}
                  {msg.type === 'voice' && msg.voiceNote && (
                    <div className="flex items-center gap-2.5 min-w-[215px] py-0.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setPlayingVoiceId(isPlaying ? null : msg.id);
                        }}
                        aria-label={isPlaying ? 'Pause' : 'Play'}
                        className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                          isMe
                            ? 'bg-black/18 text-[var(--shush-bubble-out-fg)]'
                            : 'shush-brand-gradient text-[var(--shush-accent-fg)]'
                        }`}
                      >
                        {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
                      </button>

                      <div className="flex-1 flex flex-col gap-1">
                        <div className="flex items-end gap-[2px] h-7">
                          {msg.voiceNote.waveform.map((amp, wIdx) => {
                            const ratio = wIdx / msg.voiceNote!.waveform.length;
                            const filled = ratio <= prog;
                            return (
                              <div
                                key={wIdx}
                                style={{ height: `${Math.max(16, Math.round(amp * 100))}%` }}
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
                        <div className="flex items-center justify-between text-[10px] font-mono tabular-nums opacity-85">
                          <span>0:{String(msg.voiceNote.durationSec).padStart(2, '0')}</span>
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
                  )}

                  {msg.type !== 'voice' &&
                    msg.type !== 'sticker' &&
                    msg.type !== 'gif' &&
                    msg.type !== 'sketch' &&
                    msg.text && (
                      <p className="text-[15.5px] leading-[1.42] whitespace-pre-wrap break-words">
                        {msg.text}
                      </p>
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

                  {/* Timestamp inside standard bubbles (frameless photos already have a clean overlay pill) */}
                  {!sameNext && !(isFramelessMedia && msg.type === 'image') && (
                    <div
                      className={`mt-1 flex items-center justify-end gap-1.5 text-[10.5px] font-mono tabular-nums ${
                        isFramelessMedia
                          ? 'text-[var(--shush-muted)] px-1'
                          : isMe
                            ? 'text-[var(--shush-bubble-out-fg)]/75'
                            : 'text-[var(--shush-muted)]'
                      }`}
                    >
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
                        onClick={() => onToggleReaction(contact.id, msg.id, emoji)}
                        className="h-6 px-1.5 rounded-full bg-[var(--shush-surface)] border border-[var(--shush-border)] text-xs inline-flex items-center gap-0.5 shadow-sm"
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

      {/* Quoted Reply Bar */}
      <AnimatePresence>
        {replyTo && (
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
          <div className="h-12 px-3 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-accent)]/45 flex items-center gap-3">
            <button
              type="button"
              onClick={() => stopVoiceRecording(false)}
              className="w-10 h-10 rounded-full flex items-center justify-center text-rose-400 hover:bg-rose-500/10"
              aria-label="Cancel recording"
            >
              <Trash2 className="w-4 h-4" />
            </button>
            <div className="flex-1 flex items-center gap-2 min-w-0">
              <span className="text-xs font-mono tabular-nums text-rose-400 font-semibold shrink-0">
                0:{String(recordingSec).padStart(2, '0')}
              </span>
              <div className="flex-1 flex items-end gap-[2px] h-6 overflow-hidden">
                {recordingBars.map((b, i) => (
                  <div
                    key={i}
                    style={{ height: `${Math.round(b * 100)}%` }}
                    className="flex-1 bg-[var(--shush-accent)] rounded-full"
                  />
                ))}
              </div>
            </div>
            <button
              type="button"
              onClick={() => stopVoiceRecording(true)}
              className="w-10 h-10 rounded-full shush-brand-gradient text-[var(--shush-accent-fg)] flex items-center justify-center active:scale-95 transition-transform"
              aria-label="Send voice message"
            >
              <ShushSendIcon className="w-4 h-4" />
            </button>
          </div>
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
                placeholder="Message..."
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
                onPointerDown={(e) => e.preventDefault()}
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleSend}
                aria-label="Send"
                className="w-11 h-11 rounded-full shush-brand-gradient text-[var(--shush-accent-fg)] flex items-center justify-center shrink-0 active:scale-95 transition-all shush-brand-shadow"
              >
                <ShushSendIcon className="w-[18px] h-[18px]" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void startVoiceRecording()}
                aria-label="Record voice message"
                className="w-11 h-11 rounded-full bg-[var(--shush-accent-soft)] border border-[var(--shush-accent)]/35 text-[var(--shush-accent)] flex items-center justify-center shrink-0 active:scale-95 transition-all"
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
            setDraft((d) => d + ch);
            onRecordRecentEmoji(ch);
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

      {/* Real Device Inputs */}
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
        onChange={handlePhotoFilePicked}
        className="hidden"
      />
      <input ref={fileInputRef} type="file" onChange={handleGeneralFilePicked} className="hidden" />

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
                    void startVoiceRecording();
                  }}
                  className="min-h-[78px] flex flex-col items-center justify-center gap-1.5 py-2.5 px-1 rounded-2xl bg-[var(--shush-elevated)] active:scale-95 transition-transform"
                >
                  <div className="w-10 h-10 rounded-full bg-rose-500/15 text-rose-400 flex items-center justify-center">
                    <ShushMicIcon className="w-5 h-5" />
                  </div>
                  <span className="text-[11px] font-medium">Voice</span>
                </button>
              </div>

              <p className="text-[11px] text-[var(--shush-muted)] text-center">
                Photos fly fast as light previews with one-tap HD whenever you want full clarity.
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

      {/* Fullscreen Photo Lightbox */}
      <AnimatePresence>
        {lightboxMsg && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 z-50 bg-black flex flex-col justify-between"
          >
            <div className="px-4 pt-[calc(0.85rem+env(safe-area-inset-top))] pb-3 flex items-center justify-between text-white">
              <button
                type="button"
                onClick={() => setLightboxMsg(null)}
                className="w-11 h-11 rounded-full bg-white/10 flex items-center justify-center"
                aria-label="Close photo"
              >
                <X className="w-5 h-5" />
              </button>
              <div className="flex items-center gap-2">
                {lightboxMsg.attachment?.hdAvailable && !lightboxMsg.attachment?.hdDownloaded && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = lightboxMsg;
                      setLightboxMsg(null);
                      requestMediaDownload(target, 'hd-photo');
                    }}
                    className="h-10 px-3.5 rounded-full shush-brand-gradient text-[var(--shush-accent-fg)] text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Get HD
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const url = getDisplayImageUrl(lightboxMsg);
                    if (url) {
                      triggerDeviceDownload(url, lightboxMsg.attachment?.fileName || 'shush_photo.jpg');
                      onNotify('Saved to device.');
                    }
                  }}
                  className="h-10 px-3.5 rounded-full bg-white/15 text-white text-xs font-medium inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  Save
                </button>
              </div>
            </div>
            <div className="flex-1 flex items-center justify-center p-2 overflow-hidden">
              {getDisplayImageUrl(lightboxMsg) && (
                <img
                  src={getDisplayImageUrl(lightboxMsg)}
                  alt={lightboxMsg.attachment?.fileName || 'Photo'}
                  className="max-w-full max-h-full object-contain rounded-lg"
                />
              )}
            </div>
            <div className="px-4 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))] text-center text-xs text-white/70">
              {lightboxMsg.attachment?.hdDownloaded ? 'HD quality' : 'Light preview'}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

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
              <div className="flex items-center justify-around px-3 py-2.5 rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] shadow-xl">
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
              </div>

              <div className="rounded-2xl bg-[var(--shush-surface)] border border-[var(--shush-border)] overflow-hidden divide-y divide-[var(--shush-border)]">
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
                {contacts.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      setForwardingMsg(selectedMsg);
                      setSelectedMsg(null);
                    }}
                    className="w-full h-12 px-4 flex items-center gap-3 text-sm font-medium"
                  >
                    <Forward className="w-4 h-4 text-[var(--shush-muted)]" />
                    Forward
                  </button>
                )}
                {selectedMsg.sender === 'me' && (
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

      {/* Forward Picker */}
      <AnimatePresence>
        {forwardingMsg && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setForwardingMsg(null)}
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
              <div className="font-display font-semibold text-base mb-3">Forward to</div>
              <div className="space-y-1">
                {contacts
                  .filter((c) => c.id !== contact.id)
                  .map((target) => (
                    <button
                      key={target.id}
                      type="button"
                      onClick={() => {
                        onForwardMessage(target.id, forwardingMsg);
                        setForwardingMsg(null);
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
    </motion.div>
  );
};

export { putLocalMediaRecord };
