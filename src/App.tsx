/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type {
  ActiveCallSession,
  AppIconDisguiseId,
  AppSettings,
  ChatFolder,
  ChatFontSize,
  ChatMessage,
  ChatThemeId,
  ChatWallpaperId,
  Contact,
  ContactCardData,
  ContactRequest,
  CustomSticker,
  DisappearingTimerSec,
  InstantMoment,
  LocationData,
  LockMode,
  PingKind,
  PollData,
  ReplyRef,
  ScheduledMessageItem,
  SketchStroke,
  StickerPack,
  TabId,
  VaultData,
  WatchTogetherEvent,
  WrappedVaultStorage,
} from './types/shush';

export const SAVED_MESSAGES_CONTACT_ID = 'saved-self';
import {
  ANDROID_KEYSTORE_CREDENTIAL_MARKER,
  authenticateNativeOrPlatformBiometric,
  clearDecoyVault,
  clearDeviceBiometricKey,
  clearEphemeralChatKeys,
  clearLocalVaultStorage,
  computeRendezvousId,
  decryptE2EPayload,
  decryptMediaBlob,
  encryptContactSyncBlob,
  encryptE2EPayload,
  encryptMediaBlob,
  formatHandle,
  formatSafetyFingerprint,
  generateLocalAutoUnlockSecret,
  generateSpecialCode,
  getDeviceSecurityCapabilities,
  isEnvelopeLockRequired,
  loadWrappedVaultEnvelope,
  parseHandle,
  saveDecoyVault,
  saveEncryptedVault,
  sha256Hex,
  syncNativeBiometricPin,
  unlockEncryptedVault,
  unlockVaultAutomatically,
  zeroizeBytes,
  type DeviceSecurityCapabilities,
} from './crypto/vault';
import {
  DEFAULT_SETTINGS,
  getContactDisplayName,
  normalizeSettings,
  pickToneForString,
} from './data/seedData';
import { resolveThemeOption } from './data/themes';
import {
  clearAllLocalMedia,
  dataUrlToBlob,
  deleteLocalMediaRecord,
  deleteLocalMediaRecords,
  getLocalMediaBlob,
  getLocalMediaRecord,
  pruneOrphanedMediaRecords,
  putLocalMediaBlob,
  putLocalMediaRecord,
  triggerDeviceDownload,
} from './storage/mediaStore';
import {
  claimUniqueIdentity,
  clearShushNotifications,
  formatNotificationByPrivacy,
  hapticTick,
  isQuietHoursActive,
  playCustomVibrate,
  playGentlePingChime,
  playNotificationTone,
  setHapticsEnabled,
  showShushNotification,
  transportClient,
  type DecryptedMomentPayload,
  type DecryptedPeerWireMessage,
  type DecryptedProfilePayload,
  type IncomingSignal,
  type TransportConnectionState,
} from './transport/transportClient';
import {
  generateP2PFileKeyBundle,
  P2P_CHUNK_BYTES,
  p2pFileEngine,
} from './transport/p2pFileEngine';
import { callEngine } from './transport/callEngine';
import {
  getPublicShareOrigin,
  getShushAndroidBridge,
} from './config/relayEndpoint';
import { initBackNavigationBridge, useBackHandler } from './utils/backNavigation';
import { getDefaultPreferredLanguage } from './utils/translator';
import { useDevicePowerNetwork } from './hooks/useDevicePowerNetwork';
import { OnboardingFlow } from './components/OnboardingFlow';
import { VaultLockScreen } from './components/VaultLockScreen';
import { ChatListTab } from './components/ChatListTab';
import { ChatDetailScreen } from './components/ChatDetailScreen';
import { CallsTab } from './components/CallsTab';
import { MomentsTab } from './components/MomentsTab';
import type { ComposedMomentPayload } from './components/MomentComposerOverlay';
import { VaultSettingsTab } from './components/VaultSettingsTab';
import { AddContactModal } from './components/AddContactModal';
import { CallOverlay } from './components/CallOverlay';
import { GlobalStarredModal } from './components/GlobalStarredModal';
import { ContactsDirectoryModal } from './components/ContactsDirectoryModal';
import { StorageManagerModal } from './components/StorageManagerModal';
import { Avatar } from './components/Avatar';
import { X, Send, Bookmark } from 'lucide-react';
import {
  ShushCallsIcon,
  ShushChatsIcon,
  ShushMomentsIcon,
  ShushSettingsIcon,
  type ShushIconProps,
} from './components/ShushIcons';

const DAY_MS = 24 * 60 * 60 * 1000;

const APP_DISGUISE_META: Record<
  AppIconDisguiseId,
  { title: string; symbol: string; bg: string; fg: string }
> = {
  shush: { title: 'Shush', symbol: 'S', bg: '#09121E', fg: '#38BDF8' },
  calculator: { title: 'Calculator', symbol: '±', bg: '#18181B', fg: '#F59E0B' },
  notes: { title: 'Quick Notes', symbol: '✎', bg: '#1E293B', fg: '#FDE047' },
  minimal: { title: 'Workspace', symbol: '●', bg: '#111827', fg: '#E5E7EB' },
};

function isBlockedPeer(vault: VaultData | null | undefined, rendezvousId: string): boolean {
  if (!vault || !rendezvousId) return false;
  return Boolean(vault.blockedContacts?.some((b) => b.rendezvousId === rendezvousId));
}

function collectMediaIds(messages: ChatMessage[] = []): string[] {
  const ids: string[] = [];
  for (const m of messages) {
    if (m.voiceNote?.mediaLocalId) ids.push(m.voiceNote.mediaLocalId);
    if (m.attachment?.localMediaId) ids.push(m.attachment.localMediaId);
  }
  return ids;
}

/**
 * Guarantees strict uniqueness across contacts, messages, moments, pinned IDs,
 * custom stickers, and installed sticker packs so zero duplicates ever exist.
 */
function dedupeVaultData(data: VaultData): VaultData {
  const selfRendezvous = data.identity.rendezvousId;
  const seenRendezvous = new Set<string>();
  const uniqueContacts: Contact[] = [];

  for (const c of data.contacts || []) {
    if (!c.rendezvousId || c.rendezvousId === selfRendezvous) continue;
    if (seenRendezvous.has(c.rendezvousId)) continue;
    seenRendezvous.add(c.rendezvousId);
    const uniquePins = c.pinnedMessageIds ? Array.from(new Set(c.pinnedMessageIds)) : undefined;
    uniqueContacts.push({ ...c, pinnedMessageIds: uniquePins });
  }

  const uniqueMessages: Record<string, ChatMessage[]> = {};
  for (const [chatId, list] of Object.entries(data.messages || {})) {
    const seenMsgIds = new Set<string>();
    const deduped: ChatMessage[] = [];
    for (const m of list || []) {
      if (!m?.id || seenMsgIds.has(m.id)) continue;
      seenMsgIds.add(m.id);
      deduped.push(m);
    }
    uniqueMessages[chatId] = deduped;
  }

  const seenMomentIds = new Set<string>();
  const uniqueMoments: InstantMoment[] = [];
  for (const m of data.moments || []) {
    if (!m?.id || seenMomentIds.has(m.id)) continue;
    seenMomentIds.add(m.id);
    uniqueMoments.push(m);
  }

  const seenStickerIds = new Set<string>();
  const uniqueStickers: CustomSticker[] = [];
  for (const s of data.customStickers || []) {
    if (!s?.id || seenStickerIds.has(s.id)) continue;
    seenStickerIds.add(s.id);
    uniqueStickers.push(s);
  }

  const seenPackIds = new Set<string>();
  const uniquePacks: StickerPack[] = [];
  for (const p of data.installedStickerPacks || []) {
    if (!p?.id || seenPackIds.has(p.id)) continue;
    seenPackIds.add(p.id);
    uniquePacks.push(p);
  }

  const uniqueRecentEmojis = Array.from(new Set(data.recentEmojis || [])).slice(0, 24);

  return {
    ...data,
    contacts: uniqueContacts,
    messages: uniqueMessages,
    moments: uniqueMoments,
    customStickers: uniqueStickers,
    installedStickerPacks: uniquePacks,
    recentEmojis: uniqueRecentEmojis,
    settings: normalizeSettings(data.settings),
  };
}

export default function App() {
  const [vaultEnvelope, setVaultEnvelope] = useState<WrappedVaultStorage | null>(() =>
    loadWrappedVaultEnvelope()
  );
  const [vaultData, setVaultData] = useState<VaultData | null>(null);
  const [isLocked, setIsLocked] = useState<boolean>(() =>
    isEnvelopeLockRequired(loadWrappedVaultEnvelope())
  );
  const [privacyBlurred, setPrivacyBlurred] = useState(false);
  const [deviceSecurityCaps, setDeviceSecurityCaps] = useState<DeviceSecurityCapabilities | null>(
    null
  );

  const dekRef = useRef<Uint8Array | null>(null);
  const sessionPinRef = useRef<string>('');
  const fingerprintPinCacheRef = useRef<string>('');
  const isDecoySessionRef = useRef<boolean>(false);
  const leftAppAtRef = useRef<number | null>(null);
  const typingClearTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const [activeTab, setActiveTab] = useState<TabId>('chats');
  const [openChatId, setOpenChatId] = useState<string | null>(null);
  const [focusMessageId, setFocusMessageId] = useState<string | null>(null);
  const openChatIdRef = useRef<string | null>(null);
  openChatIdRef.current = openChatId;
  const [addContactOpen, setAddContactOpen] = useState(false);
  const [starredHubOpen, setStarredHubOpen] = useState(false);
  const [storageManagerOpen, setStorageManagerOpen] = useState(false);
  const [contactsDirectoryOpen, setContactsDirectoryOpen] = useState(false);
  const [chatsScrollSignal, setChatsScrollSignal] = useState(0);
  const [pendingInviteFromUrl, setPendingInviteFromUrl] = useState<string>('');
  const [pendingCallFromUrl, setPendingCallFromUrl] = useState<{
    handle: string;
    mode: 'voice' | 'video';
  } | null>(null);
  const [pendingExternalShare, setPendingExternalShare] = useState<string>('');
  const [pendingExternalMediaShare, setPendingExternalMediaShare] = useState<{
    fileName: string;
    mimeType: string;
    dataUrl: string;
    sizeBytes?: number;
  } | null>(null);
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : true
  );
  const [pingRippleByChat, setPingRippleByChat] = useState<
    Record<string, { tick: number; label: string }>
  >({});
  const [sketchStrokesByChat, setSketchStrokesByChat] = useState<Record<string, SketchStroke[]>>({});
  const [autoOpenSketchTickByChat, setAutoOpenSketchTickByChat] = useState<Record<string, number>>(
    {}
  );
  const [peerInSketchByChat, setPeerInSketchByChat] = useState<Record<string, boolean>>({});
  const [watchEventByChat, setWatchEventByChat] = useState<
    Record<string, WatchTogetherEvent | null>
  >({});
  const [toast, setToast] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [connectionState, setConnectionState] = useState<TransportConnectionState>(() =>
    typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'connected'
  );
  const connectingDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pingClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [activeCall, setActiveCall] = useState<ActiveCallSession | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const suppressNextLeaveLockUntilRef = useRef<number>(0);

  const phoneStageRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clipboardTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const vaultDataRef = useRef<VaultData | null>(null);
  vaultDataRef.current = vaultData;
  const isLockedRef = useRef(isLocked);
  isLockedRef.current = isLocked;
  const syncedMomentsRef = useRef<Set<string>>(new Set());
  const [entryUnreadByChat, setEntryUnreadByChat] = useState<Record<string, number>>({});

  const activeSettings = vaultData?.settings || DEFAULT_SETTINGS;
  const powerNet = useDevicePowerNetwork(
    activeSettings.batterySaverMode,
    activeSettings.bandwidthSaverMode
  );

  // Initialize native Android back button / edge-swipe bridge once
  useEffect(() => {
    initBackNavigationBridge();
  }, []);

  // Root-level Android back navigation (strictly ONE state back at a time)
  useBackHandler(
    Boolean(activeCall && !activeCall.isPiP && activeCall.state !== 'ended'),
    95,
    () => callEngine.togglePiP()
  );
  useBackHandler(
    Boolean(pendingExternalShare || pendingExternalMediaShare),
    86,
    () => {
      setPendingExternalShare('');
      setPendingExternalMediaShare(null);
    }
  );
  useBackHandler(
    !isLocked &&
      !openChatId &&
      !addContactOpen &&
      !starredHubOpen &&
      !storageManagerOpen &&
      !contactsDirectoryOpen &&
      !pendingExternalShare &&
      !pendingExternalMediaShare &&
      activeTab !== 'chats',
    20,
    () => setActiveTab('chats')
  );

  const notify = useCallback((message: string, durationMs = 2800) => {
    setToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), durationMs);
  }, []);

  // Auto-unlock vault seamlessly on launch when Optional App Lock is disabled
  useEffect(() => {
    if (!vaultEnvelope || vaultData || isEnvelopeLockRequired(vaultEnvelope)) return;
    let cancelled = false;
    void unlockVaultAutomatically(vaultEnvelope)
      .then((res) => {
        if (cancelled) return;
        if (!res) {
          setIsLocked(true);
          return;
        }
        dekRef.current = res.rawDek;
        sessionPinRef.current = res.secret;
        isDecoySessionRef.current = false;
        setVaultData(dedupeVaultData(res.vaultData));
        setIsLocked(false);
      })
      .catch(() => {
        if (!cancelled) setIsLocked(true);
      });
    return () => {
      cancelled = true;
    };
  }, [vaultEnvelope, Boolean(vaultData)]);

  // Track OS dark/light theme preference for System Auto Theme
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    setSystemPrefersDark(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  // Sync theme CSS custom properties, dark variant class, Android browser theme-color, and native Android system bars
  useEffect(() => {
    const baseTheme = activeSettings.themeFollowSystem
      ? systemPrefersDark
        ? activeSettings.theme === 'pure-black'
          ? 'pure-black'
          : 'shush-dusk'
        : 'shush-daylight'
      : activeSettings.theme;
    const resolved = resolveThemeOption(baseTheme);
    document.documentElement.setAttribute('data-theme', resolved.id);
    document.documentElement.classList.toggle('dark', resolved.isDark);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', resolved.themeColor);
    }
    getShushAndroidBridge()?.setSystemBarTheme?.(resolved.themeColor, resolved.isDark);
  }, [activeSettings.theme, activeSettings.themeFollowSystem, systemPrefersDark]);

  // Apply App Icon & Title Disguise to tab title & favicon
  useEffect(() => {
    const disguise = APP_DISGUISE_META[activeSettings.appIconDisguise || 'shush'] || APP_DISGUISE_META.shush;
    document.title = disguise.title;
    try {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="${disguise.bg}"/><text x="32" y="42" text-anchor="middle" font-size="32" font-family="sans-serif" font-weight="700" fill="${disguise.fg}">${disguise.symbol}</text></svg>`;
      const href = `data:image/svg+xml,${encodeURIComponent(svg)}`;
      let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
      if (!link) {
        link = document.createElement('link');
        link.rel = 'icon';
        document.head.appendChild(link);
      }
      link.href = href;
    } catch {
      // Ignore DOM favicon restrictions
    }
  }, [activeSettings.appIconDisguise]);

  // Sync notification privacy, quiet hours, and muted senders to Android background keep-alive service
  const mutedSendersKey = useMemo(() => {
    const now = Date.now();
    return (vaultData?.contacts || [])
      .filter((c) => c.mutedUntil && (c.mutedUntil === -1 || c.mutedUntil > now))
      .map((c) => c.rendezvousId)
      .sort()
      .join(',');
  }, [vaultData?.contacts]);

  useEffect(() => {
    if (!vaultData) return;
    try {
      const payload = JSON.stringify({
        notificationPrivacy: vaultData.settings.notificationPrivacy || 'full',
        quietHours: vaultData.settings.quietHours || { enabled: false, startHour: 23, endHour: 7 },
        mutedRendezvousIds: mutedSendersKey ? mutedSendersKey.split(',') : [],
      });
      getShushAndroidBridge()?.syncNotificationPrefs?.(payload);
    } catch {
      // Non-blocking
    }
  }, [
    vaultData?.settings.notificationPrivacy,
    vaultData?.settings.quietHours?.enabled,
    vaultData?.settings.quietHours?.startHour,
    vaultData?.settings.quietHours?.endHour,
    mutedSendersKey,
    Boolean(vaultData),
  ]);

  // Sync native Android FLAG_SECURE (blocks screenshots & recent-apps preview at OS level)
  useEffect(() => {
    const shouldSecureWindow = isLocked || activeSettings.privacyScreenOnSwitch;
    getShushAndroidBridge()?.setPrivacyScreenEnabled?.(shouldSecureWindow);
  }, [isLocked, activeSettings.privacyScreenOnSwitch]);

  // Keep native Android / platform biometric capabilities fresh across locks & app resumes
  const refreshSecurityCapabilities = useCallback(async () => {
    const caps = await getDeviceSecurityCapabilities();
    setDeviceSecurityCaps(caps);
  }, []);

  useEffect(() => {
    void refreshSecurityCapabilities();
    const onResume = () => {
      if (document.visibilityState === 'visible') {
        void refreshSecurityCapabilities();
      }
    };
    window.addEventListener('focus', onResume);
    document.addEventListener('visibilitychange', onResume);
    return () => {
      window.removeEventListener('focus', onResume);
      document.removeEventListener('visibilitychange', onResume);
    };
  }, [isLocked, vaultEnvelope?.updatedAt, refreshSecurityCapabilities]);

  // Sync haptics, active-status visibility, known contacts, and adaptive power profile
  useEffect(() => {
    setHapticsEnabled(activeSettings.hapticsEnabled);
  }, [activeSettings.hapticsEnabled]);

  useEffect(() => {
    transportClient.setPowerProfile({
      powerSave: powerNet.effectiveBatterySaver,
      backgrounded: powerNet.isBackgrounded,
    });
  }, [powerNet.effectiveBatterySaver, powerNet.isBackgrounded]);

  useEffect(() => {
    if (!vaultData || isLocked) return;
    transportClient.setPresenceVisibility(vaultData.settings.showActiveStatus);
  }, [vaultData?.settings.showActiveStatus, Boolean(vaultData), isLocked]);

  const contactRendezvousKey =
    vaultData?.contacts.map((c) => c.rendezvousId).sort().join(',') || '';

  useEffect(() => {
    if (!vaultData) return;
    transportClient.setKnownContacts(vaultData.contacts.map((c) => c.rendezvousId));
  }, [contactRendezvousKey]);

  // Sweep orphaned IndexedDB media blobs once shortly after unlock while preserving active resumable checkpoints & P2P transfers
  useEffect(() => {
    if (!vaultData || isLocked) return;
    const timer = setTimeout(() => {
      const current = vaultDataRef.current;
      if (!current) return;
      const activeIds = new Set<string>();
      const activeTransferOrBlobIds = p2pFileEngine.getActiveTransferIds();
      for (const list of Object.values(current.messages)) {
        for (const id of collectMediaIds(list)) activeIds.add(id);
        for (const m of list) {
          if (m.attachment?.hdBlobId) activeTransferOrBlobIds.add(m.attachment.hdBlobId);
          if (m.attachment?.transferId) activeTransferOrBlobIds.add(m.attachment.transferId);
          if (m.voiceNote?.blobId) activeTransferOrBlobIds.add(m.voiceNote.blobId);
        }
      }
      void pruneOrphanedMediaRecords(activeIds, activeTransferOrBlobIds);
    }, 4500);
    return () => clearTimeout(timer);
  }, [Boolean(vaultData), isLocked]);

  // Detect shared ?invite=name#CODE link, ?call=name#CODE&mode=voice|video link, OR Web/Android Share Target
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const inv = params.get('invite');
    const callHandle = params.get('call');
    const callModeParam = params.get('mode') === 'video' ? 'video' : 'voice';
    const shareParts = [
      params.get('share_title'),
      params.get('share_text'),
      params.get('share_url'),
    ]
      .map((s) => (s || '').trim())
      .filter(Boolean);

    let cleaned = false;
    if (inv && parseHandle(inv)) {
      setPendingInviteFromUrl(inv);
      cleaned = true;
    }
    if (callHandle && parseHandle(callHandle)) {
      setPendingCallFromUrl({ handle: callHandle, mode: callModeParam });
      cleaned = true;
    }
    if (shareParts.length > 0) {
      setPendingExternalShare(shareParts.join('\n'));
      cleaned = true;
    }
    if (cleaned) {
      window.history.replaceState({}, '', window.location.pathname);
    }

    // Consume any native Android ACTION_SEND share intent (text OR media/file URI) on launch & listen for live shares
    const bridge = getShushAndroidBridge();
    const initialNativeShare = bridge?.consumePendingShare?.();
    if (initialNativeShare && initialNativeShare.trim()) {
      setPendingExternalShare(initialNativeShare.trim());
    }
    const initialMediaRaw = bridge?.consumePendingSharePayload?.();
    if (initialMediaRaw && initialMediaRaw.trim()) {
      try {
        const parsed = JSON.parse(initialMediaRaw) as {
          kind?: string;
          text?: string;
          fileName?: string;
          mimeType?: string;
          dataUrl?: string;
          sizeBytes?: number;
        };
        if (parsed.kind === 'media' && parsed.dataUrl) {
          setPendingExternalMediaShare({
            fileName: parsed.fileName || 'shared-file',
            mimeType: parsed.mimeType || 'application/octet-stream',
            dataUrl: parsed.dataUrl,
            sizeBytes: parsed.sizeBytes,
          });
        } else if (parsed.text?.trim()) {
          setPendingExternalShare(parsed.text.trim());
        }
      } catch {
        // Ignore malformed share payload
      }
    }
    const onNativeShare = (ev: Event) => {
      const detail = (ev as CustomEvent<{ text?: string }>).detail;
      if (detail?.text?.trim()) {
        setPendingExternalShare(detail.text.trim());
      }
    };
    const onNativeMediaShare = (ev: Event) => {
      const detail = (ev as CustomEvent<{
        fileName?: string;
        mimeType?: string;
        dataUrl?: string;
        sizeBytes?: number;
      }>).detail;
      if (detail?.dataUrl) {
        setPendingExternalMediaShare({
          fileName: detail.fileName || 'shared-file',
          mimeType: detail.mimeType || 'application/octet-stream',
          dataUrl: detail.dataUrl,
          sizeBytes: detail.sizeBytes,
        });
      }
    };
    window.addEventListener('shush:external-share', onNativeShare);
    window.addEventListener('shush:external-share-media', onNativeMediaShare);
    return () => {
      window.removeEventListener('shush:external-share', onNativeShare);
      window.removeEventListener('shush:external-share-media', onNativeMediaShare);
    };
  }, []);

  useEffect(() => {
    if (vaultData && !isLocked && pendingInviteFromUrl) {
      setAddContactOpen(true);
    }
  }, [vaultData, isLocked, pendingInviteFromUrl]);

  const handleSecureCopy = useCallback(
    (text: string, label: string) => {
      if (!text) return;
      navigator.clipboard?.writeText(text).catch(() => undefined);
      hapticTick(8);
      notify(`${label} copied`);
      if (clipboardTimerRef.current) clearTimeout(clipboardTimerRef.current);
      clipboardTimerRef.current = setTimeout(() => {
        navigator.clipboard?.writeText('').catch(() => undefined);
      }, 30000);
    },
    [notify]
  );

  const handleShareInvite = useCallback(
    (handle: string, label?: string) => {
      const link = `${getPublicShareOrigin()}/?invite=${encodeURIComponent(handle)}`;
      const shareText = label
        ? `Join ${label} on Shush: ${handle}\n${link}`
        : `Add on Shush: ${handle}\n${link}`;
      if (typeof navigator !== 'undefined' && 'share' in navigator) {
        navigator
          .share({ title: 'Shush Invite', text: shareText, url: link })
          .catch(() => {
            handleSecureCopy(link, 'Invite link');
          });
      } else {
        handleSecureCopy(link, 'Invite link');
      }
    },
    [handleSecureCopy]
  );

  // Persist encrypted vault mutations immediately (never overwrites real vault during Decoy session)
  const mutateVault = useCallback((updater: (prev: VaultData) => VaultData) => {
    setVaultData((prev) => {
      if (!prev) return prev;
      const next = updater(prev);
      vaultDataRef.current = next;
      if (isDecoySessionRef.current) {
        return next;
      }
      const rawDek = dekRef.current;
      const pin = sessionPinRef.current;
      if (rawDek && pin) {
        const existing = loadWrappedVaultEnvelope();
        const lockEnabled = Boolean(next.settings.appLockEnabled);
        void saveEncryptedVault(
          pin,
          rawDek,
          next,
          existing?.saltB64,
          existing
            ? { ivB64: existing.wrappedDekIvB64, cipherB64: existing.wrappedDekCipherB64 }
            : undefined,
          {
            lockEnabled,
            lockMode: next.settings.lockMode || 'pin',
            autoUnlockSecretB64: lockEnabled ? undefined : pin,
            maxFailedAttempts: next.settings.maxFailedUnlockAttempts || 0,
          }
        ).then(setVaultEnvelope);
      }
      return next;
    });
  }, []);

  // Configure Zero-Server Binary WebRTC P2P File Engine & auto-hydrate waiting/paused transfers
  useEffect(() => {
    if (!vaultData || isLocked) return;
    p2pFileEngine.configure({
      myRendezvousId: vaultData.identity.rendezvousId,
      onNotify: notify,
      onUpdate: (upd) => {
        if (upd.state === 'completed' || upd.state === 'paused' || upd.state === 'canceled' || upd.state === 'waiting-peer' || upd.state === 'failed') {
          mutateVault((prev) => {
            let completedP2PBytes = 0;
            const updatedList = (prev.messages[upd.contactId] || []).map((m) => {
              if (m.id === upd.messageId && m.attachment) {
                if (upd.state === 'completed' && m.attachment.transferState !== 'completed') {
                  completedP2PBytes = m.attachment.fileSizeBytes || m.attachment.hdBytes || 0;
                }
                return {
                  ...m,
                  attachment: {
                    ...m.attachment,
                    transferState: upd.state,
                    transferProgress: upd.progress,
                    receivedChunks: upd.receivedChunks,
                    totalChunks: upd.totalChunks,
                    transferSpeedBps: upd.speedBps,
                    transferEtaSec: upd.etaSec,
                    localMediaId: upd.localMediaId ?? m.attachment.localMediaId,
                    hdDownloaded: upd.state === 'completed' ? true : m.attachment.hdDownloaded,
                  },
                };
              }
              return m;
            });
            const prevUsage = prev.dataUsage || {
              messagesBytes: 0,
              mediaBytes: 0,
              p2pBytes: 0,
              callsBytes: 0,
              resetAt: Date.now(),
            };
            return {
              ...prev,
              messages: {
                ...prev.messages,
                [upd.contactId]: updatedList,
              },
              dataUsage:
                completedP2PBytes > 0
                  ? { ...prevUsage, p2pBytes: prevUsage.p2pBytes + completedP2PBytes }
                  : prev.dataUsage,
            };
          });
        } else {
          // High-frequency live speed/progress updates stay in React state (zero disk re-encryption churn)
          setVaultData((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              messages: {
                ...prev.messages,
                [upd.contactId]: (prev.messages[upd.contactId] || []).map((m) =>
                  m.id === upd.messageId && m.attachment
                    ? {
                        ...m,
                        attachment: {
                          ...m.attachment,
                          transferState: upd.state,
                          transferProgress: upd.progress,
                          receivedChunks: upd.receivedChunks,
                          totalChunks: upd.totalChunks,
                          transferSpeedBps: upd.speedBps,
                          transferEtaSec: upd.etaSec,
                        },
                      }
                    : m
                ),
              },
            };
          });
        }
      },
    });

    // Restore any pending/waiting P2P transfers from encrypted vault so they auto-resume when peer comes online
    const current = vaultDataRef.current;
    if (current) {
      for (const contact of current.contacts) {
        if (contact.isOnline) {
          p2pFileEngine.markPeerPresence(contact.rendezvousId, true);
        }
        const list = current.messages[contact.id] || [];
        for (const m of list) {
          const att = m.attachment;
          if (
            m.type === 'file' &&
            att?.transferMode === 'p2p' &&
            att.transferId &&
            att.hdKeyB64 &&
            att.transferState !== 'completed' &&
            att.transferState !== 'canceled'
          ) {
            if (m.sender === 'me' && att.localMediaId) {
              p2pFileEngine.registerOutboundJob({
                transferId: att.transferId,
                contactId: contact.id,
                peerRendezvousId: contact.rendezvousId,
                messageId: m.id,
                localMediaId: att.localMediaId,
                fileName: att.fileName,
                mimeType: att.mimeType,
                fileSizeBytes: att.fileSizeBytes,
                keyB64: att.hdKeyB64,
                initialState: att.transferState === 'paused' ? 'paused' : 'waiting-peer',
              });
            } else if (m.sender === 'peer' && !att.localMediaId) {
              void p2pFileEngine.registerInboundJob({
                transferId: att.transferId,
                contactId: contact.id,
                peerRendezvousId: contact.rendezvousId,
                messageId: m.id,
                fileName: att.fileName,
                mimeType: att.mimeType,
                fileSizeBytes: att.fileSizeBytes,
                totalChunks: att.totalChunks || Math.max(1, Math.ceil(att.fileSizeBytes / P2P_CHUNK_BYTES)),
                keyB64: att.hdKeyB64,
                initialState: att.transferState === 'paused' ? 'paused' : 'waiting-peer',
              });
            }
          }
        }
      }
    }
  }, [vaultData?.identity.rendezvousId, isLocked, mutateVault, notify]);

  // Sync encrypted contacts snapshot silently for 12-word recovery
  const syncContactsSilently = useCallback(async (data: VaultData) => {
    try {
      const { syncKeyHash, ciphertext, iv } = await encryptContactSyncBlob(
        data.identity.mnemonic,
        data.contacts
      );
      transportClient.putEncryptedContactsBlob(syncKeyHash, ciphertext, iv);
    } catch {
      // Non-blocking
    }
  }, []);

  const syncMomentsToContacts = useCallback(async (vault: VaultData, targets: Contact[]) => {
    const now = Date.now();
    const myActiveMoments = vault.moments.filter((m) => m.ownerId === 'me' && m.expiresAt > now);
    if (myActiveMoments.length === 0 || targets.length === 0) return;
    for (const moment of myActiveMoments) {
      const allowedTargets = targets.filter((c) => {
        if (moment.audience === 'except') {
          return !(moment.audienceContactIds || []).includes(c.id);
        }
        if (moment.audience === 'only') {
          return (moment.audienceContactIds || []).includes(c.id);
        }
        return true;
      });
      if (allowedTargets.length === 0) continue;
      const wirePayload: DecryptedMomentPayload = {
        momentId: moment.id,
        mediaKind: moment.mediaKind || 'image',
        imageDataUrl: moment.imageDataUrl,
        videoDataUrl: moment.videoDataUrl,
        textBg: moment.textBg,
        textFont: moment.textFont,
        textContent: moment.textContent,
        caption: moment.caption,
        createdAt: moment.createdAt,
        expiresAt: moment.expiresAt,
        lifetime: moment.lifetime,
      };
      await Promise.all(
        allowedTargets.map(async (contact) => {
          const syncKey = `${moment.id}:${contact.rendezvousId}`;
          if (syncedMomentsRef.current.has(syncKey)) return;
          syncedMomentsRef.current.add(syncKey);
          try {
            const { ciphertext, iv } = await encryptE2EPayload(
              vault.identity.rendezvousId,
              contact.rendezvousId,
              wirePayload as unknown as Record<string, unknown>,
              vault.identity.privateKeyJwk,
              contact.publicKeyJwk
            );
            transportClient.sendMomentToContact({
              targetRendezvousId: contact.rendezvousId,
              senderRendezvousId: vault.identity.rendezvousId,
              senderPublicKeyJwk: vault.identity.publicKeyJwk,
              momentId: moment.id,
              ciphertext,
              iv,
            });
          } catch {
            syncedMomentsRef.current.delete(syncKey);
          }
        })
      );
    }
  }, []);

  // Broadcast self display name + profile picture + bio/status to EVERY added contact
  const broadcastProfileToContacts = useCallback(
    async (identity: VaultData['identity'], targetContacts: Contact[]) => {
      if (targetContacts.length === 0) return;
      const payload: DecryptedProfilePayload = {
        displayName: identity.displayName,
        handle: identity.handle,
        avatarDataUrl: identity.avatarDataUrl,
        bio: identity.bio,
        statusEmoji: identity.statusEmoji,
        updatedAt: Date.now(),
      };
      const updateId = `prof-${identity.rendezvousId.slice(0, 8)}-${payload.updatedAt}`;
      await Promise.all(
        targetContacts.map(async (contact) => {
          const { ciphertext, iv } = await encryptE2EPayload(
            identity.rendezvousId,
            contact.rendezvousId,
            payload as unknown as Record<string, unknown>,
            identity.privateKeyJwk,
            contact.publicKeyJwk
          );
          transportClient.sendProfileUpdate({
            targetRendezvousId: contact.rendezvousId,
            senderRendezvousId: identity.rendezvousId,
            senderPublicKeyJwk: identity.publicKeyJwk,
            ciphertext,
            iv,
            updateId: `${updateId}-${contact.id}`,
          });
        })
      );
    },
    []
  );

  // Discord-style mutual contact add packet (delivers our name, handle, avatar, bio & key directly to peer)
  const sendMutualContactAdd = useCallback(
    async (
      identity: VaultData['identity'],
      targetRendezvousId: string,
      targetPublicKeyJwk?: JsonWebKey,
      isReply = false
    ) => {
      if (!targetRendezvousId || targetRendezvousId === identity.rendezvousId) return;
      const profilePayload: DecryptedProfilePayload = {
        displayName: identity.displayName,
        handle: identity.handle,
        avatarDataUrl: identity.avatarDataUrl,
        bio: identity.bio,
        statusEmoji: identity.statusEmoji,
        updatedAt: Date.now(),
      };
      let ciphertext: string | undefined;
      let iv: string | undefined;
      try {
        const enc = await encryptE2EPayload(
          identity.rendezvousId,
          targetRendezvousId,
          profilePayload as unknown as Record<string, unknown>,
          identity.privateKeyJwk,
          targetPublicKeyJwk
        );
        ciphertext = enc.ciphertext;
        iv = enc.iv;
      } catch {
        // Basic unencrypted metadata (displayName + handle + publicKeyJwk) still delivers cleanly
      }
      transportClient.sendContactAdd({
        targetRendezvousId,
        senderRendezvousId: identity.rendezvousId,
        senderDisplayName: identity.displayName,
        senderHandle: identity.handle,
        senderPublicKeyJwk: identity.publicKeyJwk,
        ciphertext,
        iv,
        isReply,
      });
    },
    []
  );

  const teardownCallMedia = useCallback(() => {
    callEngine.endCall();
  }, []);

  // Lock vault cleanly, zeroize RAM DEK & ephemeral per-chat session keys
  const lockVault = useCallback(() => {
    const current = vaultDataRef.current;
    if (current && !current.settings.appLockEnabled) {
      notify('Set up App Lock in Settings first.');
      setActiveTab('settings');
      setOpenChatId(null);
      return;
    }
    zeroizeBytes(dekRef.current);
    dekRef.current = null;
    clearEphemeralChatKeys();
    sessionPinRef.current = '';
    isDecoySessionRef.current = false;
    setIsLocked(true);
    setPrivacyBlurred(false);
    setAddContactOpen(false);
    setStarredHubOpen(false);
    setStorageManagerOpen(false);
    setContactsDirectoryOpen(false);
  }, [notify]);

  // Privacy Screen blur on app switch + LOCK ONLY WHEN LEAVING THE APP (only when appLockEnabled)
  useEffect(() => {
    if (!vaultData || isLocked) return;

    const onBlur = () => {
      if (vaultDataRef.current?.settings.privacyScreenOnSwitch) {
        setPrivacyBlurred(true);
      }
    };
    const onFocus = () => {
      setPrivacyBlurred(false);
    };

    const onVisibilityChange = () => {
      const current = vaultDataRef.current;
      if (!current) return;

      if (document.visibilityState === 'hidden') {
        if (current.settings.privacyScreenOnSwitch) {
          setPrivacyBlurred(true);
        }
        const suppressLock =
          Date.now() < suppressNextLeaveLockUntilRef.current || callEngine.hasActiveCall();
        if (current.settings.appLockEnabled && current.settings.lockOnLeave && !suppressLock) {
          leftAppAtRef.current = Date.now();
          if (current.settings.leaveLockDelaySeconds === 0) {
            lockVault();
          }
        }
      } else if (document.visibilityState === 'visible') {
        setPrivacyBlurred(false);
        const leftAt = leftAppAtRef.current;
        leftAppAtRef.current = null;
        if (
          current.settings.appLockEnabled &&
          current.settings.lockOnLeave &&
          leftAt &&
          current.settings.leaveLockDelaySeconds > 0 &&
          Date.now() >= suppressNextLeaveLockUntilRef.current &&
          !callEngine.hasActiveCall()
        ) {
          const awaySec = (Date.now() - leftAt) / 1000;
          if (awaySec >= current.settings.leaveLockDelaySeconds) {
            lockVault();
          }
        }
      }
    };

    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [
    vaultData?.settings.appLockEnabled,
    vaultData?.settings.lockOnLeave,
    vaultData?.settings.leaveLockDelaySeconds,
    vaultData?.settings.privacyScreenOnSwitch,
    isLocked,
    lockVault,
  ]);

  // Periodically prune expired 24-hour Moments
  useEffect(() => {
    if (!vaultData || isLocked) return;
    const prune = () => {
      const now = Date.now();
      mutateVault((prev) => {
        const kept = prev.moments.filter((m) => m.expiresAt > now);
        if (kept.length === prev.moments.length) return prev;
        return { ...prev, moments: kept };
      });
    };
    prune();
    const timer = setInterval(prune, 60_000);
    return () => clearInterval(timer);
  }, [Boolean(vaultData), isLocked, mutateVault]);

  // Track browser + native Android Wi-Fi / 4G / 5G connectivity & reconnect relay immediately
  useEffect(() => {
    const syncNetworkState = (onlineHint?: boolean) => {
      const bridgeOnline = getShushAndroidBridge()?.isOnline?.();
      const onlineNow =
        typeof onlineHint === 'boolean'
          ? onlineHint
          : typeof bridgeOnline === 'boolean'
            ? bridgeOnline
            : navigator.onLine;
      setIsOnline(onlineNow);
      if (!onlineNow) {
        if (connectingDebounceRef.current) {
          clearTimeout(connectingDebounceRef.current);
          connectingDebounceRef.current = null;
        }
        setConnectionState('offline');
      } else {
        transportClient.reconnectNow();
        callEngine.onNetworkOrTransportRecovered();
      }
    };

    const onUp = () => syncNetworkState(true);
    const onDown = () => syncNetworkState(false);
    const onNativeNet = (ev: Event) => {
      const detail = (ev as CustomEvent<{ online?: boolean }>).detail;
      syncNetworkState(typeof detail?.online === 'boolean' ? detail.online : undefined);
    };
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        syncNetworkState();
      }
    };

    syncNetworkState();
    window.addEventListener('online', onUp);
    window.addEventListener('offline', onDown);
    window.addEventListener('shush:network', onNativeNet);
    document.addEventListener('visibilitychange', onVis);
    const navConn = (
      navigator as unknown as {
        connection?: { addEventListener?: (e: string, cb: () => void) => void; removeEventListener?: (e: string, cb: () => void) => void };
      }
    ).connection;
    const onConnChange = () => syncNetworkState();
    navConn?.addEventListener?.('change', onConnChange);

    return () => {
      window.removeEventListener('online', onUp);
      window.removeEventListener('offline', onDown);
      window.removeEventListener('shush:network', onNativeNet);
      document.removeEventListener('visibilitychange', onVis);
      navConn?.removeEventListener?.('change', onConnChange);
    };
  }, []);

  const resolveContactById = useCallback((vault: VaultData, contactId: string): Contact | null => {
    if (contactId === SAVED_MESSAGES_CONTACT_ID) {
      return {
        id: SAVED_MESSAGES_CONTACT_ID,
        displayName: 'Saved Messages',
        handle: vault.identity.handle,
        rendezvousId: vault.identity.rendezvousId,
        avatarUrl: vault.identity.avatarDataUrl,
        initials: 'ME',
        accentTone: 'from-cyan-500 to-teal-500',
        fingerprint: vault.identity.fingerprint,
        publicKeyJwk: vault.identity.publicKeyJwk,
        favorite: true,
        isOnline: true,
        unreadCount: 0,
        isSelfNotes: true,
      };
    }
    return vault.contacts.find((c) => c.id === contactId) || null;
  }, []);

  // Zero-delay encrypted message dispatch helper (races Direct P2P + Local Bus + Relay)
  const transmitMessage = useCallback(
    async (contact: Contact, msg: ChatMessage, extraWire?: Partial<DecryptedPeerWireMessage>) => {
      const currentVault = vaultDataRef.current;
      if (!currentVault) return;
      if (contact.isSelfNotes || contact.id === SAVED_MESSAGES_CONTACT_ID) {
        mutateVault((prev) => ({
          ...prev,
          messages: {
            ...prev.messages,
            [contact.id]: (prev.messages[contact.id] || []).map((m) =>
              m.id === msg.id ? { ...m, status: 'read', deliveredAt: Date.now(), readAt: Date.now() } : m
            ),
          },
        }));
        return;
      }

      const wirePayload: DecryptedPeerWireMessage = {
        wireAction: extraWire?.wireAction || 'message',
        messageId: msg.id,
        type: msg.type,
        text: msg.text,
        timestamp: msg.timestamp,
        replyTo: msg.replyTo,
        voiceDurationSec: msg.voiceNote?.durationSec,
        voiceWaveform: msg.voiceNote?.waveform,
        voiceAudioDataUrl: extraWire?.voiceAudioDataUrl,
        voiceTranscript: extraWire?.voiceTranscript ?? msg.voiceNote?.transcript,
        fileName: msg.attachment?.fileName,
        fileSizeBytes: msg.attachment?.fileSizeBytes,
        mimeType: msg.attachment?.mimeType,
        microPreviewDataUrl: msg.attachment?.microPreviewDataUrl,
        lightDataUrl: msg.attachment?.lightDataUrl,
        lightBytes: msg.attachment?.lightBytes,
        hdAvailable: msg.attachment?.hdAvailable,
        hdBytes: msg.attachment?.hdBytes,
        hdBlobId: extraWire?.hdBlobId ?? msg.attachment?.hdBlobId ?? msg.voiceNote?.blobId,
        hdKeyB64: extraWire?.hdKeyB64 ?? msg.attachment?.hdKeyB64 ?? msg.voiceNote?.keyB64,
        hdChunkCount: extraWire?.hdChunkCount ?? msg.attachment?.hdChunkCount ?? msg.voiceNote?.chunkCount,
        gifUrl: msg.attachment?.gifUrl,
        stickerDataUrl: msg.attachment?.stickerDataUrl,
        sharedPack: msg.attachment?.sharedPack,
        transferId: extraWire?.transferId ?? msg.attachment?.transferId,
        transferMode: extraWire?.transferMode ?? msg.attachment?.transferMode,
        totalChunks: extraWire?.totalChunks ?? msg.attachment?.totalChunks,
        sha256: extraWire?.sha256 ?? msg.attachment?.sha256,
        poll: msg.poll,
        location: msg.location,
        contactCard: msg.contactCard,
        videoNote: extraWire?.videoNote ?? msg.videoNote,
        viewOnce: msg.viewOnce,
        albumGroupId: msg.albumGroupId,
        silent: msg.silent,
        expiresAt: msg.expiresAt,
      };

      const { ciphertext, iv } = await encryptE2EPayload(
        currentVault.identity.rendezvousId,
        contact.rendezvousId,
        wirePayload as unknown as Record<string, unknown>,
        currentVault.identity.privateKeyJwk,
        contact.publicKeyJwk
      );

      const result = transportClient.sendEncryptedEnvelope({
        targetRendezvousId: contact.rendezvousId,
        senderRendezvousId: currentVault.identity.rendezvousId,
        senderDisplayName: currentVault.identity.displayName,
        senderHandle: currentVault.identity.handle,
        senderPublicKeyJwk: currentVault.identity.publicKeyJwk,
        messageId: msg.id,
        ciphertext,
        iv,
      });

      const wireBytes = Math.round(ciphertext.length * 0.75);
      const isMediaPayload =
        msg.type === 'image' ||
        msg.type === 'voice' ||
        msg.type === 'video-note' ||
        msg.type === 'file' ||
        msg.type === 'sketch';

      if (result === 'direct') {
        const now = Date.now();
        mutateVault((prev) => {
          const prevUsage = prev.dataUsage || {
            messagesBytes: 0,
            mediaBytes: 0,
            p2pBytes: 0,
            callsBytes: 0,
            resetAt: now,
          };
          return {
            ...prev,
            messages: {
              ...prev.messages,
              [contact.id]: (prev.messages[contact.id] || []).map((m) =>
                m.id === msg.id ? { ...m, status: 'delivered', deliveredAt: m.deliveredAt || now } : m
              ),
            },
            dataUsage: {
              ...prevUsage,
              messagesBytes: prevUsage.messagesBytes + (isMediaPayload ? 0 : wireBytes),
              mediaBytes: prevUsage.mediaBytes + (isMediaPayload ? wireBytes : 0),
            },
          };
        });
      } else if (result === 'relay') {
        mutateVault((prev) => {
          const prevUsage = prev.dataUsage || {
            messagesBytes: 0,
            mediaBytes: 0,
            p2pBytes: 0,
            callsBytes: 0,
            resetAt: Date.now(),
          };
          return {
            ...prev,
            messages: {
              ...prev.messages,
              [contact.id]: (prev.messages[contact.id] || []).map((m) =>
                m.id === msg.id && m.status === 'queued' ? { ...m, status: 'sent' } : m
              ),
            },
            dataUsage: {
              ...prevUsage,
              messagesBytes: prevUsage.messagesBytes + (isMediaPayload ? 0 : wireBytes),
              mediaBytes: prevUsage.mediaBytes + (isMediaPayload ? wireBytes : 0),
            },
          };
        });
      }
    },
    [mutateVault]
  );

  // Send E2E encrypted control sync packet (message edit, poll vote, view-once burn, disappearing timer)
  const sendWireControl = useCallback(
    async (contact: Contact, control: Partial<DecryptedPeerWireMessage>) => {
      const currentVault = vaultDataRef.current;
      if (!currentVault || contact.isSelfNotes || contact.id === SAVED_MESSAGES_CONTACT_ID) return;
      const ctrlId = `ctrl-${crypto.randomUUID()}`;
      const wirePayload: DecryptedPeerWireMessage = {
        messageId: ctrlId,
        type: 'text',
        text: '',
        timestamp: Date.now(),
        ...control,
      };
      const { ciphertext, iv } = await encryptE2EPayload(
        currentVault.identity.rendezvousId,
        contact.rendezvousId,
        wirePayload as unknown as Record<string, unknown>,
        currentVault.identity.privateKeyJwk,
        contact.publicKeyJwk
      );
      transportClient.sendEncryptedEnvelope({
        targetRendezvousId: contact.rendezvousId,
        senderRendezvousId: currentVault.identity.rendezvousId,
        senderDisplayName: currentVault.identity.displayName,
        senderHandle: currentVault.identity.handle,
        senderPublicKeyJwk: currentVault.identity.publicKeyJwk,
        messageId: ctrlId,
        ciphertext,
        iv,
      });
    },
    []
  );

  // Flush any offline-queued messages immediately when connection returns
  const flushQueuedOutbox = useCallback(async () => {
    const currentVault = vaultDataRef.current;
    if (!currentVault) return;
    for (const contact of currentVault.contacts) {
      const queued = (currentVault.messages[contact.id] || []).filter(
        (m) => m.sender === 'me' && m.status === 'queued'
      );
      for (const msg of queued) {
        let voiceAudioDataUrl: string | undefined;
        if (msg.type === 'voice' && msg.voiceNote?.mediaLocalId && !msg.voiceNote.blobId) {
          const rec = await getLocalMediaRecord(msg.voiceNote.mediaLocalId);
          if (rec && rec.startsWith('data:') && rec.length <= 420_000) {
            voiceAudioDataUrl = rec;
          }
        }
        await transmitMessage(contact, msg, { voiceAudioDataUrl });
      }
    }
  }, [transmitMessage]);

  const handleEndCall = useCallback(() => {
    callEngine.endCall();
  }, []);

  // Configure the zero-drop WebRTC Call Engine once & keep callbacks fresh
  useEffect(() => {
    callEngine.configure({
      getMyIdentity: () => {
        const id = vaultDataRef.current?.identity;
        if (!id) return null;
        return {
          rendezvousId: id.rendezvousId,
          displayName: id.displayName,
          handle: id.handle,
        };
      },
      resolveContactByRendezvousId: (rendezvousId, meta) => {
        const current = vaultDataRef.current;
        if (!current) return null;
        const existing = current.contacts.find((c) => c.rendezvousId === rendezvousId);
        if (existing) {
          return {
            id: existing.id,
            displayName: getContactDisplayName(existing),
            rendezvousId: existing.rendezvousId,
          };
        }
        // Auto-create contact on incoming call so a caller who just added us is never silently ignored
        const name = (meta?.callerName || 'Contact').trim().slice(0, 48);
        const handle = (meta?.callerHandle || `${name.toLowerCase().replace(/[^a-z0-9]/g, '') || 'peer'}#0000`).trim();
        const initials = name
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
          .map((w) => w[0]?.toUpperCase() || '')
          .join('') || 'S';
        const newContact: Contact = {
          id: `c-${rendezvousId.slice(0, 12)}`,
          displayName: name,
          handle,
          rendezvousId,
          initials,
          accentTone: pickToneForString(rendezvousId),
          fingerprint: formatSafetyFingerprint(rendezvousId),
          favorite: false,
          isOnline: true,
          unreadCount: 0,
        };
        mutateVault((prev) => {
          if (prev.contacts.some((c) => c.rendezvousId === rendezvousId)) return prev;
          return {
            ...prev,
            contacts: [newContact, ...prev.contacts],
          };
        });
        return {
          id: newContact.id,
          displayName: newContact.displayName,
          rendezvousId: newContact.rendezvousId,
        };
      },
      isBlocked: (rendezvousId) => isBlockedPeer(vaultDataRef.current, rendezvousId),
      onCallBytesDelta: (deltaBytes) => {
        if (deltaBytes <= 0) return;
        mutateVault((prev) => {
          const prevUsage = prev.dataUsage || {
            messagesBytes: 0,
            mediaBytes: 0,
            p2pBytes: 0,
            callsBytes: 0,
            resetAt: Date.now(),
          };
          return {
            ...prev,
            dataUsage: {
              ...prevUsage,
              callsBytes: prevUsage.callsBytes + deltaBytes,
            },
          };
        });
      },
      isLowDataMode: () =>
        Boolean(
          vaultDataRef.current?.settings.dataSaverCalls || powerNet.effectiveBandwidthSaver
        ),
      onSnapshot: ({ session, localStream: ls, remoteStream: rs }) => {
        setActiveCall(session);
        setLocalStream(ls);
        setRemoteStream(rs);
      },
      onCallRecord: (rec) => {
        const callMsgId = `callev-${rec.timestamp}-${rec.mode}-${rec.direction}`;
        const label =
          rec.direction === 'missed'
            ? `Missed ${rec.mode} call`
            : `${rec.direction === 'outgoing' ? 'Outgoing' : 'Incoming'} ${rec.mode} call`;
        mutateVault((prev) => {
          const existingMsgs = prev.messages[rec.contactId] || [];
          const hasEvent = existingMsgs.some((m) => m.id === callMsgId);
          return {
            ...prev,
            calls: [
              {
                id: `call-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                ...rec,
              },
              ...prev.calls,
            ],
            messages: hasEvent
              ? prev.messages
              : {
                  ...prev.messages,
                  [rec.contactId]: [
                    ...existingMsgs,
                    {
                      id: callMsgId,
                      chatId: rec.contactId,
                      sender: rec.direction === 'outgoing' ? 'me' : 'peer',
                      type: 'call-event',
                      text: label,
                      timestamp: rec.timestamp || Date.now(),
                      status: 'read',
                      reactions: {},
                      callEvent: {
                        mode: rec.mode,
                        direction: rec.direction,
                        durationSec: rec.durationSec,
                      },
                    },
                  ],
                },
          };
        });
      },
      onNotify: (msg) => notify(msg),
    });
  }, [mutateVault, notify, powerNet.effectiveBandwidthSaver]);

  // Upgrade a photo from Light -> Resumable Chunked HD, replacing Light in place
  const handleUpgradePhotoToHd = useCallback(
    async (contactId: string, messageId: string, saveToDevice: boolean) => {
      const currentVault = vaultDataRef.current;
      if (!currentVault) return;
      const msg = (currentVault.messages[contactId] || []).find((m) => m.id === messageId);
      const att = msg?.attachment;
      if (!msg || !att) return;

      if (att.localMediaId) {
        const local = await getLocalMediaRecord(att.localMediaId);
        if (local) {
          if (saveToDevice) triggerDeviceDownload(local, att.fileName);
          mutateVault((prev) => ({
            ...prev,
            messages: {
              ...prev.messages,
              [contactId]: (prev.messages[contactId] || []).map((m) =>
                m.id === messageId && m.attachment
                  ? {
                      ...m,
                      attachment: {
                        ...m.attachment,
                        hdDownloaded: true,
                        hdProgress: undefined,
                        lightDataUrl: undefined,
                        microPreviewDataUrl: undefined,
                        savedToDevice: saveToDevice || m.attachment.savedToDevice,
                      },
                    }
                  : m
              ),
            },
          }));
          notify(saveToDevice ? 'HD photo saved to device.' : 'HD photo loaded in Shush.');
          return;
        }
      }

      if (!att.hdBlobId || !att.hdKeyB64) {
        notify('HD version is no longer available.');
        return;
      }

      const encrypted = await transportClient.downloadEncryptedBlob(
        att.hdBlobId,
        att.hdChunkCount,
        (ratio) => {
          setVaultData((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              messages: {
                ...prev.messages,
                [contactId]: (prev.messages[contactId] || []).map((m) =>
                  m.id === messageId && m.attachment
                    ? { ...m, attachment: { ...m.attachment, hdProgress: ratio } }
                    : m
                ),
              },
            };
          });
        }
      );

      if (!encrypted) {
        notify('Paused — tap HD again to resume where it left off.');
        return;
      }

      try {
        const hdDataUrl = await decryptMediaBlob(att.hdKeyB64, encrypted.iv, encrypted.ciphertext);
        const localMediaId = `hd_${msg.id}`;
        await putLocalMediaRecord(localMediaId, hdDataUrl);
        if (saveToDevice) {
          triggerDeviceDownload(hdDataUrl, att.fileName);
        }

        mutateVault((prev) => ({
          ...prev,
          messages: {
            ...prev.messages,
            [contactId]: (prev.messages[contactId] || []).map((m) =>
              m.id === messageId && m.attachment
                ? {
                    ...m,
                    attachment: {
                      ...m.attachment,
                      localMediaId,
                      hdDownloaded: true,
                      hdProgress: undefined,
                      lightDataUrl: undefined,
                      microPreviewDataUrl: undefined,
                      savedToDevice: saveToDevice || m.attachment.savedToDevice,
                    },
                  }
                : m
            ),
          },
        }));
        notify(saveToDevice ? 'HD photo saved to your phone.' : 'HD photo kept in Shush.');
      } catch {
        notify('Could not open HD photo.');
      }
    },
    [mutateVault, notify]
  );

  // Download file attachment (resumable chunks + app-only vs device storage)
  const handleDownloadFileAttachment = useCallback(
    async (contactId: string, messageId: string, saveToDevice: boolean) => {
      const currentVault = vaultDataRef.current;
      if (!currentVault) return;
      const msg = (currentVault.messages[contactId] || []).find((m) => m.id === messageId);
      const att = msg?.attachment;
      if (!msg || !att) return;

      let dataUrl: string | null = null;
      if (att.localMediaId) {
        dataUrl = await getLocalMediaRecord(att.localMediaId);
      }
      if (!dataUrl && att.hdBlobId && att.hdKeyB64) {
        const enc = await transportClient.downloadEncryptedBlob(
          att.hdBlobId,
          att.hdChunkCount,
          (ratio) => {
            setVaultData((prev) => {
              if (!prev) return prev;
              return {
                ...prev,
                messages: {
                  ...prev.messages,
                  [contactId]: (prev.messages[contactId] || []).map((m) =>
                    m.id === messageId && m.attachment
                      ? { ...m, attachment: { ...m.attachment, hdProgress: ratio } }
                      : m
                  ),
                },
              };
            });
          }
        );
        if (enc) {
          dataUrl = await decryptMediaBlob(att.hdKeyB64, enc.iv, enc.ciphertext);
          const localId = `file_${msg.id}`;
          await putLocalMediaRecord(localId, dataUrl);
          mutateVault((prev) => ({
            ...prev,
            messages: {
              ...prev.messages,
              [contactId]: (prev.messages[contactId] || []).map((m) =>
                m.id === messageId && m.attachment
                  ? {
                      ...m,
                      attachment: {
                        ...m.attachment,
                        localMediaId: localId,
                        hdProgress: undefined,
                        savedToDevice: saveToDevice || m.attachment.savedToDevice,
                      },
                    }
                  : m
              ),
            },
          }));
        }
      }

      if (!dataUrl) {
        notify('Paused — tap again to resume download.');
        return;
      }
      if (saveToDevice) {
        triggerDeviceDownload(dataUrl, att.fileName);
        notify(`Saved ${att.fileName} to your device.`);
      } else {
        notify(`${att.fileName} ready in Shush.`);
      }
    },
    [mutateVault, notify]
  );

  const handleRetryVoiceDownload = useCallback(
    async (contactId: string, messageId: string): Promise<string | null> => {
      const currentVault = vaultDataRef.current;
      if (!currentVault) return null;
      const msg = (currentVault.messages[contactId] || []).find((m) => m.id === messageId);
      const vn = msg?.voiceNote;
      if (!msg || !vn) return null;

      if (vn.mediaLocalId) {
        const existing = await getLocalMediaRecord(vn.mediaLocalId);
        if (existing) return existing;
      }
      if (!vn.blobId || !vn.keyB64) {
        notify('Voice audio is no longer available.');
        return null;
      }

      setVaultData((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          messages: {
            ...prev.messages,
            [contactId]: (prev.messages[contactId] || []).map((m) =>
              m.id === messageId && m.voiceNote
                ? { ...m, voiceNote: { ...m.voiceNote, downloadState: 'downloading' } }
                : m
            ),
          },
        };
      });

      const encryptedVoice = await transportClient.downloadEncryptedBlob(vn.blobId, vn.chunkCount);
      if (encryptedVoice) {
        try {
          const audioUrl = await decryptMediaBlob(
            vn.keyB64,
            encryptedVoice.iv,
            encryptedVoice.ciphertext
          );
          const localId = `voice_${msg.id}`;
          await putLocalMediaRecord(localId, audioUrl);
          mutateVault((prev) => ({
            ...prev,
            messages: {
              ...prev.messages,
              [contactId]: (prev.messages[contactId] || []).map((m) =>
                m.id === messageId && m.voiceNote
                  ? {
                      ...m,
                      voiceNote: {
                        ...m.voiceNote,
                        mediaLocalId: localId,
                        downloadState: 'ready',
                      },
                    }
                  : m
              ),
            },
          }));
          return audioUrl;
        } catch {
          // Fall through to failed state
        }
      }

      mutateVault((prev) => ({
        ...prev,
        messages: {
          ...prev.messages,
          [contactId]: (prev.messages[contactId] || []).map((m) =>
            m.id === messageId && m.voiceNote
              ? { ...m, voiceNote: { ...m.voiceNote, downloadState: 'failed' } }
              : m
          ),
        },
      }));
      notify('Could not download voice message yet — tap to retry.');
      return null;
    },
    [mutateVault, notify]
  );

  const handleMarkAttachmentSaved = useCallback(
    (contactId: string, messageId: string) => {
      mutateVault((prev) => ({
        ...prev,
        messages: {
          ...prev.messages,
          [contactId]: (prev.messages[contactId] || []).map((m) =>
            m.id === messageId && m.attachment
              ? { ...m, attachment: { ...m.attachment, savedToDevice: true } }
              : m
          ),
        },
      }));
    },
    [mutateVault]
  );

  const handleRemoveLocalAttachmentCopy = useCallback(
    async (contactId: string, messageId: string) => {
      const current = vaultDataRef.current;
      const msg = (current?.messages[contactId] || []).find((m) => m.id === messageId);
      if (msg?.attachment?.localMediaId) {
        await deleteLocalMediaRecord(msg.attachment.localMediaId);
      }
      mutateVault((prev) => ({
        ...prev,
        messages: {
          ...prev.messages,
          [contactId]: (prev.messages[contactId] || []).map((m) =>
            m.id === messageId && m.attachment
              ? {
                  ...m,
                  attachment: {
                    ...m.attachment,
                    localMediaId: undefined,
                    hdDownloaded: false,
                  },
                }
              : m
          ),
        },
      }));
      notify('Removed local copy from Shush.');
    },
    [mutateVault, notify]
  );

  // Always-On Real-Time Transport Engine
  useEffect(() => {
    if (!vaultData || isLocked) return;
    const identity = vaultData.identity;

    transportClient.setListeners({
      connected: (onlinePeers) => {
        if (connectingDebounceRef.current) {
          clearTimeout(connectingDebounceRef.current);
          connectingDebounceRef.current = null;
        }
        setIsOnline(true);
        setConnectionState('connected');
        const current = vaultDataRef.current;
        if (!current) return;
        const contactIds = current.contacts.map((c) => c.rendezvousId);
        transportClient.setKnownContacts(contactIds);
        transportClient.checkPresence(contactIds);
        void flushQueuedOutbox();
        void syncMomentsToContacts(current, current.contacts);
        callEngine.onNetworkOrTransportRecovered();

        if (onlinePeers.length > 0) {
          const onlineSet = new Set(onlinePeers);
          const onlineContacts = current.contacts.filter((c) => onlineSet.has(c.rendezvousId));
          onlineContacts.forEach((c) => {
            void transportClient.ensureDirectDataChannel(c.rendezvousId);
            p2pFileEngine.markPeerPresence(c.rendezvousId, true);
          });
          if (onlineContacts.length > 0) {
            void broadcastProfileToContacts(current.identity, onlineContacts);
          }
          mutateVault((prev) => ({
            ...prev,
            contacts: prev.contacts.map((c) =>
              onlineSet.has(c.rendezvousId) ? { ...c, isOnline: true } : c
            ),
          }));
        }
      },
      disconnected: () => {
        setIsOnline(false);
      },
      connectionState: (nextState) => {
        if (nextState === 'connected') {
          if (connectingDebounceRef.current) {
            clearTimeout(connectingDebounceRef.current);
            connectingDebounceRef.current = null;
          }
          setIsOnline(true);
          setConnectionState('connected');
        } else if (nextState === 'offline') {
          if (connectingDebounceRef.current) {
            clearTimeout(connectingDebounceRef.current);
            connectingDebounceRef.current = null;
          }
          setIsOnline(false);
          setConnectionState('offline');
        } else {
          // Debounce brief reconnects for 2.8s so fast Wi-Fi/4G handshakes never flicker "Connecting…"
          if (!connectingDebounceRef.current) {
            connectingDebounceRef.current = setTimeout(() => {
              connectingDebounceRef.current = null;
              setConnectionState((curr) => (curr === 'connected' ? 'connecting' : curr));
            }, 2800);
          }
        }
      },
      presence: (rendezvousId, online, publicKeyJwk) => {
        const current = vaultDataRef.current;
        if (!current) return;
        const matched = current.contacts.find((c) => c.rendezvousId === rendezvousId);
        if (!matched) return;

        mutateVault((prev) => ({
          ...prev,
          contacts: prev.contacts.map((c) =>
            c.rendezvousId === rendezvousId
              ? {
                  ...c,
                  isOnline: online,
                  isTyping: online ? c.isTyping : false,
                  publicKeyJwk: publicKeyJwk || c.publicKeyJwk,
                  lastSeenAt: Date.now(),
                }
              : c
          ),
        }));

        p2pFileEngine.markPeerPresence(rendezvousId, online);

        if (online) {
          void transportClient.ensureDirectDataChannel(rendezvousId);
          const targetContact = { ...matched, publicKeyJwk: publicKeyJwk || matched.publicKeyJwk };
          void broadcastProfileToContacts(current.identity, [targetContact]);
          void syncMomentsToContacts(current, [targetContact]);
        }
      },
      typing: (rendezvousId, isTyping) => {
        setVaultData((prev) => {
          if (!prev) return prev;
          const exists = prev.contacts.some((c) => c.rendezvousId === rendezvousId);
          if (!exists) return prev;
          return {
            ...prev,
            contacts: prev.contacts.map((c) =>
              c.rendezvousId === rendezvousId ? { ...c, isTyping } : c
            ),
          };
        });
        if (typingClearTimersRef.current[rendezvousId]) {
          clearTimeout(typingClearTimersRef.current[rendezvousId]);
        }
        if (isTyping) {
          typingClearTimersRef.current[rendezvousId] = setTimeout(() => {
            setVaultData((prev) =>
              prev
                ? {
                    ...prev,
                    contacts: prev.contacts.map((c) =>
                      c.rendezvousId === rendezvousId ? { ...c, isTyping: false } : c
                    ),
                  }
                : prev
            );
          }, 4200);
        }
      },
      directP2PState: (rendezvousId, open) => {
        mutateVault((prev) => ({
          ...prev,
          contacts: prev.contacts.map((c) =>
            c.rendezvousId === rendezvousId ? { ...c, directP2PActive: open } : c
          ),
        }));
      },
      profileUpdate: async (upd) => {
        const current = vaultDataRef.current;
        if (!current) return;
        const contact = current.contacts.find((c) => c.rendezvousId === upd.senderRendezvousId);
        if (!contact) return;

        let decoded: DecryptedProfilePayload | null = null;
        try {
          decoded = (await decryptE2EPayload(
            current.identity.rendezvousId,
            upd.senderRendezvousId,
            upd.ciphertext,
            upd.iv,
            current.identity.privateKeyJwk,
            upd.senderPublicKeyJwk || contact.publicKeyJwk
          )) as unknown as DecryptedProfilePayload;
        } catch {
          try {
            decoded = (await decryptE2EPayload(
              current.identity.rendezvousId,
              upd.senderRendezvousId,
              upd.ciphertext,
              upd.iv
            )) as unknown as DecryptedProfilePayload;
          } catch {
            return;
          }
        }
        if (!decoded?.displayName) return;
        const nextName = decoded.displayName.trim();
        const nextInitials = nextName
          .split(/\s+/)
          .map((w) => w[0])
          .join('')
          .slice(0, 2)
          .toUpperCase();

        mutateVault((prev) => ({
          ...prev,
          contacts: prev.contacts.map((c) =>
            c.id === contact.id
              ? {
                  ...c,
                  displayName: nextName || c.displayName,
                  initials: nextInitials || c.initials,
                  avatarUrl: decoded?.avatarDataUrl ?? c.avatarUrl,
                  bio: decoded?.bio !== undefined ? decoded.bio : c.bio,
                  statusEmoji: decoded?.statusEmoji !== undefined ? decoded.statusEmoji : c.statusEmoji,
                  publicKeyJwk: upd.senderPublicKeyJwk || c.publicKeyJwk,
                }
              : c
          ),
        }));
      },
      // Discord-style mutual contact auto-add: when someone adds you, they appear in your circle automatically
      contactAdd: async (add) => {
        const current = vaultDataRef.current;
        if (!current) return;
        if (!add.senderRendezvousId || add.senderRendezvousId === current.identity.rendezvousId) {
          return;
        }
        if (isBlockedPeer(current, add.senderRendezvousId)) return;

        let decoded: DecryptedProfilePayload | null = null;
        if (add.ciphertext && add.iv) {
          try {
            decoded = (await decryptE2EPayload(
              current.identity.rendezvousId,
              add.senderRendezvousId,
              add.ciphertext,
              add.iv,
              current.identity.privateKeyJwk,
              add.senderPublicKeyJwk
            )) as unknown as DecryptedProfilePayload;
          } catch {
            try {
              decoded = (await decryptE2EPayload(
                current.identity.rendezvousId,
                add.senderRendezvousId,
                add.ciphertext,
                add.iv
              )) as unknown as DecryptedProfilePayload;
            } catch {
              decoded = null;
            }
          }
        }

        const displayName = (decoded?.displayName || add.senderDisplayName || 'New Contact').trim();
        const handle = decoded?.handle || add.senderHandle || 'member#0000';
        const avatarUrl = decoded?.avatarDataUrl;
        const initials =
          displayName
            .split(/\s+/)
            .map((w) => w[0])
            .join('')
            .slice(0, 2)
            .toUpperCase() || 'SH';

        const existing = current.contacts.find((c) => c.rendezvousId === add.senderRendezvousId);
        if (existing) {
          mutateVault((prev) => ({
            ...prev,
            contacts: prev.contacts.map((c) =>
              c.rendezvousId === add.senderRendezvousId
                ? {
                    ...c,
                    displayName: displayName || c.displayName,
                    handle: handle || c.handle,
                    initials: initials || c.initials,
                    avatarUrl: avatarUrl ?? c.avatarUrl,
                    bio: decoded?.bio !== undefined ? decoded.bio : c.bio,
                    statusEmoji: decoded?.statusEmoji !== undefined ? decoded.statusEmoji : c.statusEmoji,
                    publicKeyJwk: add.senderPublicKeyJwk || c.publicKeyJwk,
                    isOnline: true,
                    lastSeenAt: Date.now(),
                  }
                : c
            ),
          }));
        } else if (current.settings.requireContactApproval !== false && !add.isReply) {
          // Gate unknown incoming contact requests until user taps Accept / Delete / Block
          const reqItem: ContactRequest = {
            id: `req-${add.senderRendezvousId.slice(0, 10)}`,
            rendezvousId: add.senderRendezvousId,
            displayName,
            handle,
            avatarUrl,
            initials,
            accentTone: pickToneForString(add.senderRendezvousId),
            publicKeyJwk: add.senderPublicKeyJwk,
            receivedAt: Date.now(),
          };
          mutateVault((prev) => {
            const list = prev.contactRequests || [];
            if (list.some((r) => r.rendezvousId === add.senderRendezvousId)) return prev;
            return {
              ...prev,
              contactRequests: [reqItem, ...list],
            };
          });
          hapticTick(10);
          notify(`New contact request from ${displayName}`);
          return;
        } else {
          const fp = formatSafetyFingerprint(await sha256Hex(`fp:${add.senderRendezvousId}`));
          const newContact: Contact = {
            id: `contact-${add.senderRendezvousId.slice(0, 10)}`,
            displayName,
            handle,
            rendezvousId: add.senderRendezvousId,
            initials,
            accentTone: pickToneForString(add.senderRendezvousId),
            avatarUrl,
            bio: decoded?.bio,
            statusEmoji: decoded?.statusEmoji,
            fingerprint: fp,
            publicKeyJwk: add.senderPublicKeyJwk,
            favorite: false,
            isOnline: true,
            lastSeenAt: Date.now(),
            unreadCount: 0,
            disappearingTimerSec: current.settings.defaultDisappearingTimerSec || 0,
          };

          const nextContacts = [newContact, ...current.contacts];
          const nextVaultSnap: VaultData = {
            ...current,
            contacts: nextContacts,
            messages: {
              ...current.messages,
              [newContact.id]: current.messages[newContact.id] || [],
            },
          };

          mutateVault((prev) => {
            if (prev.contacts.some((c) => c.rendezvousId === add.senderRendezvousId)) return prev;
            return {
              ...prev,
              contacts: [newContact, ...prev.contacts],
              messages: {
                ...prev.messages,
                [newContact.id]: prev.messages[newContact.id] || [],
              },
            };
          });

          transportClient.setKnownContacts(nextContacts.map((c) => c.rendezvousId));
          transportClient.checkPresence([add.senderRendezvousId]);
          void syncContactsSilently(nextVaultSnap);
          void syncMomentsToContacts(nextVaultSnap, [newContact]);
          hapticTick(10);
          notify(`${displayName} added you`);
        }

        // Reply once with our own profile & key so both sides stay seamlessly synced
        if (!add.isReply) {
          void sendMutualContactAdd(
            current.identity,
            add.senderRendezvousId,
            add.senderPublicKeyJwk,
            true
          );
        }
      },
      // Synced contact removal: when a friend removes you, clean up contact & chat on this device too
      contactRemove: (rem) => {
        const current = vaultDataRef.current;
        if (!current) return;
        const contact = current.contacts.find((c) => c.rendezvousId === rem.senderRendezvousId);
        if (!contact) return;

        const nextContacts = current.contacts.filter((c) => c.id !== contact.id);
        const nextMessages = { ...current.messages };
        delete nextMessages[contact.id];
        const nextVaultSnap: VaultData = {
          ...current,
          contacts: nextContacts,
          messages: nextMessages,
          moments: current.moments.filter((m) => m.ownerId !== contact.id),
        };

        mutateVault((prev) => {
          const target = prev.contacts.find((c) => c.rendezvousId === rem.senderRendezvousId);
          if (!target) return prev;
          const msgs = { ...prev.messages };
          delete msgs[target.id];
          return {
            ...prev,
            contacts: prev.contacts.filter((c) => c.id !== target.id),
            messages: msgs,
            moments: prev.moments.filter((m) => m.ownerId !== target.id),
          };
        });

        if (openChatIdRef.current === contact.id) {
          setOpenChatId(null);
        }
        transportClient.setKnownContacts(nextContacts.map((c) => c.rendezvousId));
        void syncContactsSilently(nextVaultSnap);
        notify(`${getContactDisplayName(contact)} removed you from their contacts.`);
      },
      // Synced whole-conversation clear from peer
      chatClear: (clr) => {
        const current = vaultDataRef.current;
        if (!current || isBlockedPeer(current, clr.senderRendezvousId)) return;
        const contact = current.contacts.find((c) => c.rendezvousId === clr.senderRendezvousId);
        if (!contact) return;

        mutateVault((prev) => ({
          ...prev,
          contacts: prev.contacts.map((c) =>
            c.id === contact.id ? { ...c, pinnedMessageIds: [], unreadCount: 0 } : c
          ),
          messages: {
            ...prev.messages,
            [contact.id]: [],
          },
        }));
        notify(`Conversation with ${getContactDisplayName(contact)} cleared.`);
      },
      // Offline-queued or live missed call message relay
      callMissed: (missed) => {
        const current = vaultDataRef.current;
        if (!current || isBlockedPeer(current, missed.senderRendezvousId)) return;
        const contact = current.contacts.find((c) => c.rendezvousId === missed.senderRendezvousId);
        if (!contact) return;

        const callRecordId = `call-${missed.callId}`;
        const msgId = `cmiss-${missed.callId}`;
        const labelText =
          missed.mode === 'video' ? '📹 Missed video call' : '📞 Missed voice call';

        mutateVault((prev) => {
          const alreadyLogged = prev.calls.some((c) => c.id === callRecordId);
          const existingMsgs = prev.messages[contact.id] || [];
          const alreadyMsg = existingMsgs.some((m) => m.id === msgId);
          if (alreadyLogged && alreadyMsg) return prev;

          const isViewing =
            openChatIdRef.current === contact.id &&
            !isLockedRef.current &&
            document.visibilityState === 'visible';
          return {
            ...prev,
            contacts: prev.contacts.map((c) =>
              c.id === contact.id && !alreadyMsg
                ? { ...c, unreadCount: isViewing ? 0 : c.unreadCount + 1 }
                : c
            ),
            calls: alreadyLogged
              ? prev.calls
              : [
                  {
                    id: callRecordId,
                    contactId: contact.id,
                    direction: 'missed',
                    mode: missed.mode,
                    durationSec: 0,
                    timestamp: missed.timestamp,
                  },
                  ...prev.calls,
                ],
            messages: alreadyMsg
              ? prev.messages
              : {
                  ...prev.messages,
                  [contact.id]: [
                    ...existingMsgs,
                    {
                      id: msgId,
                      chatId: contact.id,
                      sender: 'peer',
                      type: 'text',
                      text: labelText,
                      timestamp: missed.timestamp,
                      status: 'delivered',
                      reactions: {},
                    },
                  ],
                },
          };
        });

        hapticTick([18, 40, 18]);
        const note = `Missed ${missed.mode} call from ${getContactDisplayName(contact)}`;
        if (document.visibilityState === 'hidden') {
          showShushNotification(getContactDisplayName(contact), note, `call-${contact.id}`);
        } else {
          notify(note, 3400);
        }
      },
      // Remote message unsend: immediately remove message from our view when peer unsends
      messageUnsend: (unsend) => {
        const current = vaultDataRef.current;
        if (!current) return;
        const contact = current.contacts.find((c) => c.rendezvousId === unsend.senderRendezvousId);
        if (!contact) return;

        mutateVault((prev) => {
          const list = prev.messages[contact.id] || [];
          if (!list.some((m) => m.id === unsend.messageId)) return prev;
          return {
            ...prev,
            contacts: prev.contacts.map((c) =>
              c.id === contact.id && c.pinnedMessageIds?.includes(unsend.messageId)
                ? {
                    ...c,
                    pinnedMessageIds: c.pinnedMessageIds.filter((id) => id !== unsend.messageId),
                  }
                : c
            ),
            messages: {
              ...prev.messages,
              [contact.id]: list.filter((m) => m.id !== unsend.messageId),
            },
          };
        });
      },
      momentReceive: async (pkt) => {
        const current = vaultDataRef.current;
        if (!current) return;
        const contact = current.contacts.find((c) => c.rendezvousId === pkt.senderRendezvousId);
        if (!contact) return;

        let decoded: DecryptedMomentPayload | null = null;
        try {
          decoded = (await decryptE2EPayload(
            current.identity.rendezvousId,
            pkt.senderRendezvousId,
            pkt.ciphertext,
            pkt.iv,
            current.identity.privateKeyJwk,
            pkt.senderPublicKeyJwk || contact.publicKeyJwk
          )) as unknown as DecryptedMomentPayload;
        } catch {
          try {
            decoded = (await decryptE2EPayload(
              current.identity.rendezvousId,
              pkt.senderRendezvousId,
              pkt.ciphertext,
              pkt.iv
            )) as unknown as DecryptedMomentPayload;
          } catch {
            return;
          }
        }
        if (!decoded || decoded.expiresAt <= Date.now()) return;

        const newMoment: InstantMoment = {
          id: decoded.momentId,
          ownerId: contact.id,
          ownerName: contact.displayName,
          ownerAvatarUrl: contact.avatarUrl,
          mediaKind: decoded.mediaKind || (decoded.videoDataUrl ? 'video' : decoded.textContent ? 'text' : 'image'),
          imageDataUrl: decoded.imageDataUrl,
          videoDataUrl: decoded.videoDataUrl,
          textBg: decoded.textBg,
          textFont: decoded.textFont,
          textContent: decoded.textContent,
          caption: decoded.caption,
          createdAt: decoded.createdAt,
          expiresAt: decoded.expiresAt,
          lifetime: decoded.lifetime || '24h',
          seenByIds: [],
          seenByEntries: [],
          reactions: [],
          seenByMe: false,
        };

        mutateVault((prev) => {
          if (prev.moments.some((m) => m.id === newMoment.id)) return prev;
          return { ...prev, moments: [newMoment, ...prev.moments] };
        });
        hapticTick(10);
      },
      momentSeen: (seen) => {
        const current = vaultDataRef.current;
        if (!current) return;
        const viewer = current.contacts.find((c) => c.rendezvousId === seen.viewerRendezvousId);
        if (!viewer) return;

        mutateVault((prev) => ({
          ...prev,
          moments: prev.moments.map((m) => {
            if (m.id !== seen.momentId || m.ownerId !== 'me') return m;
            const nextSeenIds = m.seenByIds.includes(viewer.id)
              ? m.seenByIds
              : [...m.seenByIds, viewer.id];
            const prevEntries = m.seenByEntries || [];
            const hasEntry = prevEntries.some((e) => e.contactId === viewer.id);
            const nextEntries = hasEntry
              ? prevEntries
              : [...prevEntries, { contactId: viewer.id, seenAt: seen.seenAt || Date.now() }];
            return { ...m, seenByIds: nextSeenIds, seenByEntries: nextEntries };
          }),
        }));
      },
      momentReact: (react) => {
        const current = vaultDataRef.current;
        if (!current) return;
        const reactor = current.contacts.find((c) => c.rendezvousId === react.reactorRendezvousId);
        if (!reactor) return;

        mutateVault((prev) => ({
          ...prev,
          moments: prev.moments.map((m) => {
            if (m.id !== react.momentId || m.ownerId !== 'me') return m;
            const existingReactions = (m.reactions || []).filter(
              (r) => r.contactId !== reactor.id
            );
            const nextSeenIds = m.seenByIds.includes(reactor.id)
              ? m.seenByIds
              : [...m.seenByIds, reactor.id];
            const prevEntries = m.seenByEntries || [];
            const nextEntries = prevEntries.some((e) => e.contactId === reactor.id)
              ? prevEntries
              : [...prevEntries, { contactId: reactor.id, seenAt: react.reactedAt || Date.now() }];
            return {
              ...m,
              seenByIds: nextSeenIds,
              seenByEntries: nextEntries,
              reactions: [
                ...existingReactions,
                {
                  contactId: reactor.id,
                  emoji: react.emoji,
                  reactedAt: react.reactedAt || Date.now(),
                },
              ],
            };
          }),
        }));
        hapticTick(8);
        notify(`${reactor.displayName} reacted ${react.emoji} to your Moment`);
      },
      envelope: async (env) => {
        const currentVault = vaultDataRef.current;
        if (!currentVault) return;
        if (isBlockedPeer(currentVault, env.senderRendezvousId)) return;

        let contact = currentVault.contacts.find((c) => c.rendezvousId === env.senderRendezvousId);
        let decrypted: DecryptedPeerWireMessage;
        try {
          const obj = await decryptE2EPayload(
            currentVault.identity.rendezvousId,
            env.senderRendezvousId,
            env.ciphertext,
            env.iv,
            currentVault.identity.privateKeyJwk,
            env.senderPublicKeyJwk || contact?.publicKeyJwk
          );
          decrypted = obj as unknown as DecryptedPeerWireMessage;
        } catch {
          try {
            const obj = await decryptE2EPayload(
              currentVault.identity.rendezvousId,
              env.senderRendezvousId,
              env.ciphertext,
              env.iv
            );
            decrypted = obj as unknown as DecryptedPeerWireMessage;
          } catch {
            return;
          }
        }

        const newContactId = contact ? contact.id : `peer-${env.senderRendezvousId.slice(0, 10)}`;
        if (!contact) {
          const fp = formatSafetyFingerprint(await sha256Hex(`fp:${env.senderRendezvousId}`));
          const name = env.senderDisplayName || 'New Contact';
          contact = {
            id: newContactId,
            displayName: name,
            handle: env.senderHandle || 'member#0000',
            rendezvousId: env.senderRendezvousId,
            initials: name.slice(0, 2).toUpperCase(),
            accentTone: pickToneForString(env.senderRendezvousId),
            fingerprint: fp,
            publicKeyJwk: env.senderPublicKeyJwk,
            favorite: false,
            isOnline: true,
            unreadCount: 0,
          };
        }

        // Handle E2E control wire events (edits, poll votes, view-once burns, disappearing timer changes)
        if (decrypted.wireAction && decrypted.wireAction !== 'message') {
          if (decrypted.wireAction === 'edit' && decrypted.targetMessageId && typeof decrypted.editedText === 'string') {
            mutateVault((prev) => ({
              ...prev,
              messages: {
                ...prev.messages,
                [contact!.id]: (prev.messages[contact!.id] || []).map((m) =>
                  m.id === decrypted.targetMessageId
                    ? { ...m, text: decrypted.editedText!, editedAt: decrypted.editedAt || Date.now() }
                    : m
                ),
              },
            }));
          } else if (decrypted.wireAction === 'poll-vote' && decrypted.targetMessageId && Array.isArray(decrypted.pollOptionIds)) {
            const chosen = new Set(decrypted.pollOptionIds);
            mutateVault((prev) => ({
              ...prev,
              messages: {
                ...prev.messages,
                [contact!.id]: (prev.messages[contact!.id] || []).map((m) => {
                  if (m.id !== decrypted.targetMessageId || !m.poll) return m;
                  return {
                    ...m,
                    poll: {
                      ...m.poll,
                      options: m.poll.options.map((opt) => {
                        const withoutPeer = opt.voterIds.filter((v) => v !== 'peer');
                        return chosen.has(opt.id)
                          ? { ...opt, voterIds: [...withoutPeer, 'peer'] }
                          : { ...opt, voterIds: withoutPeer };
                      }),
                    },
                  };
                }),
              },
            }));
          } else if (decrypted.wireAction === 'view-once-opened' && decrypted.targetMessageId) {
            mutateVault((prev) => ({
              ...prev,
              messages: {
                ...prev.messages,
                [contact!.id]: (prev.messages[contact!.id] || []).map((m) =>
                  m.id === decrypted.targetMessageId
                    ? {
                        ...m,
                        viewOnceOpened: true,
                        attachment: m.attachment
                          ? {
                              ...m.attachment,
                              lightDataUrl: undefined,
                              microPreviewDataUrl: undefined,
                              localMediaId: undefined,
                            }
                          : undefined,
                      }
                    : m
                ),
              },
            }));
          } else if (decrypted.wireAction === 'disappearing-timer' && typeof decrypted.disappearingTimerSec === 'number') {
            const timerSec = decrypted.disappearingTimerSec as DisappearingTimerSec;
            mutateVault((prev) => ({
              ...prev,
              contacts: prev.contacts.map((c) =>
                c.id === contact!.id ? { ...c, disappearingTimerSec: timerSec } : c
              ),
            }));
            notify(
              timerSec > 0
                ? `${getContactDisplayName(contact)} set disappearing messages.`
                : `${getContactDisplayName(contact)} turned off disappearing messages.`
            );
          }
          return;
        }

        let voiceLocalId: string | undefined;
        let voiceDownloadState: 'ready' | 'downloading' | 'failed' = 'ready';
        if (decrypted.type === 'voice') {
          if (decrypted.voiceAudioDataUrl) {
            voiceLocalId = `voice_${decrypted.messageId}`;
            await putLocalMediaRecord(voiceLocalId, decrypted.voiceAudioDataUrl);
          } else if (decrypted.hdBlobId && decrypted.hdKeyB64) {
            const encryptedVoice = await transportClient.downloadEncryptedBlob(
              decrypted.hdBlobId,
              decrypted.hdChunkCount
            );
            if (encryptedVoice) {
              try {
                // Fixed parameter order: decryptMediaBlob(keyB64, ivB64, ciphertextB64)
                const audioUrl = await decryptMediaBlob(
                  decrypted.hdKeyB64,
                  encryptedVoice.iv,
                  encryptedVoice.ciphertext
                );
                voiceLocalId = `voice_${decrypted.messageId}`;
                await putLocalMediaRecord(voiceLocalId, audioUrl);
              } catch {
                voiceDownloadState = 'failed';
              }
            } else {
              voiceDownloadState = 'failed';
            }
          }
        }
        let videoNoteLocalId: string | undefined;
        if (decrypted.type === 'video-note' && decrypted.videoNote?.videoDataUrl) {
          videoNoteLocalId = `vnote_${decrypted.messageId || env.messageId}`;
          await putLocalMediaRecord(videoNoteLocalId, decrypted.videoNote.videoDataUrl);
        }
        let fileLocalId: string | undefined;
        if (decrypted.type === 'file' && decrypted.lightDataUrl) {
          fileLocalId = `file_${decrypted.messageId || env.messageId}`;
          await putLocalMediaRecord(fileLocalId, decrypted.lightDataUrl);
        }

        const isIncomingP2PFile =
          decrypted.type === 'file' &&
          decrypted.transferMode === 'p2p' &&
          Boolean(decrypted.transferId && decrypted.hdKeyB64);

        const incomingMsg: ChatMessage = {
          id: decrypted.messageId || env.messageId,
          chatId: contact.id,
          sender: 'peer',
          type: decrypted.type || 'text',
          text: decrypted.text || '',
          timestamp: decrypted.timestamp || env.timestamp || Date.now(),
          status: 'delivered',
          deliveredAt: Date.now(),
          replyTo: decrypted.replyTo,
          reactions: {},
          silent: decrypted.silent,
          viewOnce: decrypted.viewOnce,
          albumGroupId: decrypted.albumGroupId,
          expiresAt:
            decrypted.expiresAt ||
            (contact.disappearingTimerSec
              ? Date.now() + contact.disappearingTimerSec * 1000
              : undefined),
          poll: decrypted.poll,
          location: decrypted.location,
          contactCard: decrypted.contactCard,
          videoNote:
            decrypted.type === 'video-note' && decrypted.videoNote
              ? {
                  durationSec: decrypted.videoNote.durationSec || 1,
                  localMediaId: videoNoteLocalId,
                  mimeType: decrypted.videoNote.mimeType,
                  posterDataUrl: decrypted.videoNote.posterDataUrl,
                }
              : undefined,
          voiceNote:
            decrypted.type === 'voice'
              ? {
                  durationSec: decrypted.voiceDurationSec || 1,
                  waveform: decrypted.voiceWaveform || [0.3, 0.5, 0.7, 0.4, 0.6, 0.3],
                  mediaLocalId: voiceLocalId,
                  blobId: decrypted.hdBlobId,
                  keyB64: decrypted.hdKeyB64,
                  chunkCount: decrypted.hdChunkCount,
                  downloadState: voiceDownloadState,
                  transcript: decrypted.voiceTranscript,
                }
              : undefined,
          attachment:
            decrypted.type === 'image' ||
            decrypted.type === 'file' ||
            decrypted.type === 'sticker' ||
            decrypted.type === 'gif' ||
            decrypted.type === 'sketch'
              ? {
                  fileName: decrypted.fileName || 'media',
                  mimeType: decrypted.mimeType || 'application/octet-stream',
                  fileSizeBytes: decrypted.fileSizeBytes || decrypted.lightBytes || 0,
                  microPreviewDataUrl: decrypted.microPreviewDataUrl,
                  lightBytes: decrypted.lightBytes || 0,
                  lightDataUrl: decrypted.lightDataUrl,
                  hdAvailable: decrypted.hdAvailable,
                  hdDownloaded: Boolean(fileLocalId),
                  hdBytes: decrypted.hdBytes,
                  hdBlobId: decrypted.hdBlobId,
                  hdKeyB64: decrypted.hdKeyB64,
                  hdChunkCount: decrypted.hdChunkCount,
                  localMediaId: fileLocalId,
                  gifUrl: decrypted.gifUrl,
                  stickerDataUrl: decrypted.stickerDataUrl,
                  sharedPack: decrypted.sharedPack,
                  transferId: decrypted.transferId,
                  transferMode: isIncomingP2PFile ? 'p2p' : 'blob',
                  transferState: isIncomingP2PFile ? 'waiting-peer' : undefined,
                  transferProgress: isIncomingP2PFile ? 0 : undefined,
                  totalChunks: decrypted.totalChunks,
                  receivedChunks: isIncomingP2PFile ? 0 : undefined,
                  sha256: decrypted.sha256,
                }
              : undefined,
        };

        if (isIncomingP2PFile && decrypted.transferId && decrypted.hdKeyB64) {
          void p2pFileEngine.registerInboundJob({
            transferId: decrypted.transferId,
            contactId: contact.id,
            peerRendezvousId: env.senderRendezvousId,
            messageId: incomingMsg.id,
            fileName: decrypted.fileName || 'file',
            mimeType: decrypted.mimeType || 'application/octet-stream',
            fileSizeBytes: decrypted.fileSizeBytes || 0,
            totalChunks:
              decrypted.totalChunks ||
              Math.max(1, Math.ceil(Math.max(1, decrypted.fileSizeBytes || 1) / P2P_CHUNK_BYTES)),
            keyB64: decrypted.hdKeyB64,
          });
        }

        const ensuredContact = contact;
        mutateVault((prev) => {
          const exists = prev.contacts.some((c) => c.id === ensuredContact.id);
          const existingList = prev.messages[ensuredContact.id] || [];
          if (existingList.some((m) => m.id === incomingMsg.id)) return prev;

          const isViewing =
            openChatIdRef.current === ensuredContact.id &&
            !isLockedRef.current &&
            document.visibilityState === 'visible';
          const updatedContacts = exists
            ? prev.contacts.map((c) =>
                c.id === ensuredContact.id
                  ? {
                      ...c,
                      displayName: env.senderDisplayName || c.displayName,
                      isOnline: true,
                      isTyping: false,
                      lastSeenAt: Date.now(),
                      publicKeyJwk: env.senderPublicKeyJwk || c.publicKeyJwk,
                      unreadCount: isViewing ? 0 : c.unreadCount + 1,
                    }
                  : c
              )
            : [{ ...ensuredContact, unreadCount: isViewing ? 0 : 1 }, ...prev.contacts];

          const prevUsage = prev.dataUsage || {
            messagesBytes: 0,
            mediaBytes: 0,
            p2pBytes: 0,
            callsBytes: 0,
            resetAt: Date.now(),
          };
          const rxBytes = incomingMsg.attachment?.lightBytes || incomingMsg.attachment?.fileSizeBytes || 0;
          const textBytes = incomingMsg.text ? incomingMsg.text.length : 64;

          return {
            ...prev,
            contacts: updatedContacts,
            messages: {
              ...prev.messages,
              [ensuredContact.id]: [...existingList, incomingMsg],
            },
            dataUsage: {
              ...prevUsage,
              messagesBytes: prevUsage.messagesBytes + textBytes,
              mediaBytes: prevUsage.mediaBytes + rxBytes,
            },
          };
        });

        const isMutedChat = Boolean(
          ensuredContact.mutedUntil &&
            (ensuredContact.mutedUntil === -1 || ensuredContact.mutedUntil > Date.now())
        );
        const inQuietHours = isQuietHoursActive(currentVault.settings.quietHours);
        const shouldSilence = Boolean(incomingMsg.silent || isMutedChat || inQuietHours);

        if (!shouldSilence) {
          playCustomVibrate(ensuredContact.vibratePattern || 'default');
          if (
            document.visibilityState === 'visible' &&
            currentVault.settings.inAppSoundsEnabled !== false &&
            openChatIdRef.current !== ensuredContact.id
          ) {
            playNotificationTone(
              ensuredContact.notificationTone || currentVault.settings.notificationTone || 'chime'
            );
          }
        }
        if (document.visibilityState === 'hidden' && !isMutedChat && !inQuietHours) {
          const preview =
            incomingMsg.type === 'sticker'
              ? incomingMsg.attachment?.sharedPack
                ? 'Shared a sticker pack'
                : 'Sent a sticker'
              : incomingMsg.type === 'gif'
                ? 'Sent a GIF'
                : incomingMsg.type === 'sketch'
                  ? 'Sent a sketch'
                  : incomingMsg.type === 'image'
                    ? incomingMsg.viewOnce
                      ? 'Sent a view-once photo'
                      : 'Sent a photo'
                    : incomingMsg.type === 'voice'
                      ? 'Sent a voice message'
                      : incomingMsg.type === 'video-note'
                        ? 'Sent a video note'
                        : incomingMsg.type === 'poll'
                          ? `Poll: ${incomingMsg.poll?.question || ''}`
                          : incomingMsg.type === 'location'
                            ? 'Shared a location'
                            : incomingMsg.type === 'contact-card'
                              ? `Shared contact · ${incomingMsg.contactCard?.displayName || ''}`
                              : incomingMsg.text || 'New private message';
          const formatted = formatNotificationByPrivacy(
            getContactDisplayName(ensuredContact),
            preview,
            currentVault.settings.notificationPrivacy || 'full'
          );
          showShushNotification(formatted.title, formatted.body, `msg-${ensuredContact.id}`, {
            silent: Boolean(incomingMsg.silent),
          });
        }
        const sendReadReceipt =
          openChatIdRef.current === ensuredContact.id && currentVault.settings.readReceipts;
        if (openChatIdRef.current === ensuredContact.id) {
          clearShushNotifications(`msg-${ensuredContact.id}`);
        }
        transportClient.sendReceipt(
          env.senderRendezvousId,
          incomingMsg.id,
          sendReadReceipt ? 'read' : 'delivered'
        );

        // Auto-upgrade Light -> HD silently respecting Wi-Fi vs Mobile Data auto-download rules
        const connType = (navigator as { connection?: { type?: string } }).connection?.type;
        const isCellular =
          connType === 'cellular' ||
          powerNet.networkEffectiveType === '2g' ||
          powerNet.networkEffectiveType === '3g' ||
          powerNet.networkEffectiveType === 'slow-2g';
        const activeRules = isCellular
          ? currentVault.settings.autoDownloadRules?.cellular
          : currentVault.settings.autoDownloadRules?.wifi;
        const allowAutoPhoto = activeRules ? activeRules.photos : true;
        if (
          incomingMsg.type === 'image' &&
          incomingMsg.attachment?.hdAvailable &&
          currentVault.settings.autoDownloadHd &&
          allowAutoPhoto &&
          !powerNet.effectiveBandwidthSaver
        ) {
          const saveDev = currentVault.settings.mediaDownloadPreference === 'device';
          void handleUpgradePhotoToHd(ensuredContact.id, incomingMsg.id, saveDev);
        }
      },
      pingTap: (ping) => {
        const current = vaultDataRef.current;
        if (!current || isBlockedPeer(current, ping.senderRendezvousId)) return;
        const contact = current.contacts.find((c) => c.rendezvousId === ping.senderRendezvousId);
        if (!contact) return;

        const label =
          ping.kind === 'thinking'
            ? `${getContactDisplayName(contact)} is thinking of you ✨`
            : ping.kind === 'tap'
              ? `${getContactDisplayName(contact)} tapped you 👋`
              : `${getContactDisplayName(contact)} pinged you ⚡`;

        hapticTick(ping.kind === 'thinking' ? [20, 60, 20, 60, 30] : [18, 45, 18]);
        if (current.settings.pingSoundEnabled !== false) {
          playGentlePingChime(ping.kind);
        }

        // Brief visual ripple in active chat that auto-clears cleanly
        setPingRippleByChat({
          [contact.id]: {
            tick: Date.now(),
            label,
          },
        });
        if (pingClearTimerRef.current) clearTimeout(pingClearTimerRef.current);
        pingClearTimerRef.current = setTimeout(() => {
          setPingRippleByChat({});
        }, 1400);

        // Strictly ONE ping notification at a time (coalesced tag in background, single auto-dismissing banner in foreground)
        if (document.visibilityState === 'hidden') {
          showShushNotification(getContactDisplayName(contact), label, 'shush-ping-single');
        } else {
          notify(label, 3400);
        }
      },
      sketchEvent: (ev) => {
        const current = vaultDataRef.current;
        if (!current) return;
        const contact = current.contacts.find((c) => c.rendezvousId === ev.fromRendezvousId);
        if (!contact) return;

        if (ev.action === 'open') {
          if (openChatIdRef.current === contact.id) {
            setPeerInSketchByChat((prev) => ({ ...prev, [contact.id]: true }));
            setAutoOpenSketchTickByChat((prev) => ({
              ...prev,
              [contact.id]: (prev[contact.id] || 0) + 1,
            }));
            transportClient.sendSketchEvent(contact.rendezvousId, { action: 'joined' });
            hapticTick(12);
            notify(`${getContactDisplayName(contact)} opened Live Sketch`);
          }
          return;
        }

        if (ev.action === 'joined') {
          setPeerInSketchByChat((prev) => ({ ...prev, [contact.id]: true }));
          hapticTick(10);
          notify(`${getContactDisplayName(contact)} joined Live Sketch`);
          return;
        }

        if (ev.action === 'close') {
          setPeerInSketchByChat((prev) => ({ ...prev, [contact.id]: false }));
          return;
        }

        setSketchStrokesByChat((prev) => {
          const list = prev[contact.id] || [];
          if (ev.action === 'clear') {
            return { ...prev, [contact.id]: [] };
          }
          if (ev.action === 'undo') {
            if (ev.strokeId) {
              return { ...prev, [contact.id]: list.filter((s) => s.id !== ev.strokeId) };
            }
            return { ...prev, [contact.id]: list.slice(0, -1) };
          }
          if (ev.action === 'stroke' && ev.stroke) {
            const incoming = ev.stroke;
            const idx = list.findIndex((s) => s.id === incoming.id);
            if (idx >= 0) {
              const updated = [...list];
              updated[idx] = incoming;
              return { ...prev, [contact.id]: updated };
            }
            return { ...prev, [contact.id]: [...list, incoming] };
          }
          return prev;
        });
      },
      watchSync: (sync) => {
        const current = vaultDataRef.current;
        if (!current) return;
        const contact = current.contacts.find((c) => c.rendezvousId === sync.fromRendezvousId);
        if (!contact) return;
        setWatchEventByChat((prev) => ({ ...prev, [contact.id]: sync.event }));
      },
      receipt: (rcpt) => {
        const now = Date.now();
        mutateVault((prev) => {
          const nextMessages: Record<string, ChatMessage[]> = { ...prev.messages };
          for (const [chatId, list] of Object.entries(nextMessages)) {
            if (list.some((m) => m.id === rcpt.messageId)) {
              nextMessages[chatId] = list.map((m) =>
                m.id === rcpt.messageId
                  ? {
                      ...m,
                      status: rcpt.status,
                      custodyHeld: rcpt.custodyHeld ?? m.custodyHeld,
                      deliveredAt:
                        rcpt.status === 'delivered' || rcpt.status === 'read'
                          ? m.deliveredAt || now
                          : m.deliveredAt,
                      readAt: rcpt.status === 'read' ? m.readAt || now : m.readAt,
                    }
                  : m
              );
            }
          }
          return { ...prev, messages: nextMessages };
        });
      },
      signal: (sig: IncomingSignal) => {
        void callEngine.handleIncomingSignal(sig);
      },
      p2pFileSignal: (fromRendezvousId, signal) => {
        p2pFileEngine.handleSignal(fromRendezvousId, signal);
      },
      callMedia: ({ fromRendezvousId, frame }) => {
        callEngine.handleIncomingMediaFrame(fromRendezvousId, frame);
      },
      callMediaBinary: ({ fromRendezvousId, packet }) => {
        callEngine.handleIncomingBinaryMediaPacket(fromRendezvousId, packet);
      },
    });

    transportClient.connect(
      identity.rendezvousId,
      identity.publicKeyJwk,
      vaultData.settings.showActiveStatus
    );
    getShushAndroidBridge()?.startKeepAliveService?.(identity.rendezvousId);
  }, [
    vaultData?.identity.rendezvousId,
    isLocked,
    powerNet.effectiveBandwidthSaver,
    mutateVault,
    flushQueuedOutbox,
    broadcastProfileToContacts,
    sendMutualContactAdd,
    syncContactsSilently,
    handleUpgradePhotoToHd,
    teardownCallMedia,
    notify,
  ]);

  const handlePrewarmPeer = useCallback((contactId: string) => {
    const contact = vaultDataRef.current?.contacts.find((c) => c.id === contactId);
    if (contact) {
      transportClient.prewarmPeer(contact.rendezvousId);
    }
  }, []);

  const handleTypingChange = useCallback((contactId: string, isTyping: boolean) => {
    const current = vaultDataRef.current;
    if (!current || !current.settings.typingIndicators) return;
    const contact = current.contacts.find((c) => c.id === contactId);
    if (contact) {
      transportClient.sendTypingState(contact.rendezvousId, isTyping);
    }
  }, []);

  const handleSelectChat = useCallback(
    (contactId: string, jumpMsgId?: string) => {
      setOpenChatId(contactId);
      setFocusMessageId(jumpMsgId || null);
      clearShushNotifications(`msg-${contactId}`);
      const current = vaultDataRef.current;
      const contact = current?.contacts.find((c) => c.id === contactId);
      const msgs = current?.messages[contactId] || [];
      setEntryUnreadByChat((prev) => ({ ...prev, [contactId]: contact?.unreadCount || 0 }));
      if (contact) {
        transportClient.prewarmPeer(contact.rendezvousId);
        if (current?.settings.readReceipts) {
          msgs
            .filter((m) => m.sender === 'peer' && m.status !== 'read')
            .forEach((m) => transportClient.sendReceipt(contact.rendezvousId, m.id, 'read'));
        }
      }
      mutateVault((prev) => ({
        ...prev,
        contacts: prev.contacts.map((c) =>
          c.id === contactId ? { ...c, unreadCount: 0, markedUnread: false } : c
        ),
      }));
    },
    [mutateVault]
  );

  // Send Text Message (supports Silent Send & Disappearing Timer & Saved Messages)
  const handleSendText = useCallback(
    (contactId: string, text: string, replyTo?: ReplyRef, opts?: { silent?: boolean }) => {
      const currentVault = vaultDataRef.current;
      if (!currentVault) return;
      const contact = resolveContactById(currentVault, contactId);
      if (!contact) return;

      const now = Date.now();
      const msg: ChatMessage = {
        id: `msg-${crypto.randomUUID()}`,
        chatId: contactId,
        sender: 'me',
        type: 'text',
        text,
        timestamp: now,
        status: contact.isSelfNotes ? 'read' : 'queued',
        replyTo,
        reactions: {},
        silent: opts?.silent,
        expiresAt: contact.disappearingTimerSec
          ? now + contact.disappearingTimerSec * 1000
          : undefined,
      };

      mutateVault((prev) => ({
        ...prev,
        messages: {
          ...prev.messages,
          [contactId]: [...(prev.messages[contactId] || []), msg],
        },
      }));

      void transmitMessage(contact, msg);
    },
    [mutateVault, resolveContactById, transmitMessage]
  );

  // Send Real Voice Message (with optional live speech transcript)
  const handleSendVoice = useCallback(
    async (
      contactId: string,
      durationSec: number,
      waveform: number[],
      audioDataUrl: string,
      transcript?: string
    ) => {
      const currentVault = vaultDataRef.current;
      if (!currentVault) return;
      const contact = resolveContactById(currentVault, contactId);
      if (!contact) return;

      const id = `voice-${crypto.randomUUID()}`;
      const localId = `voice_${id}`;
      await putLocalMediaRecord(localId, audioDataUrl);

      const now = Date.now();
      const isLargeVoice = audioDataUrl.length > 420_000;
      const msg: ChatMessage = {
        id,
        chatId: contactId,
        sender: 'me',
        type: 'voice',
        text: '',
        timestamp: now,
        status: contact.isSelfNotes ? 'read' : 'queued',
        reactions: {},
        expiresAt: contact.disappearingTimerSec
          ? now + contact.disappearingTimerSec * 1000
          : undefined,
        voiceNote: {
          durationSec,
          waveform,
          mediaLocalId: localId,
          transcript: transcript?.trim() || undefined,
        },
      };

      mutateVault((prev) => ({
        ...prev,
        messages: {
          ...prev.messages,
          [contactId]: [...(prev.messages[contactId] || []), msg],
        },
      }));

      if (contact.isSelfNotes) return;

      if (!isLargeVoice) {
        void transmitMessage(contact, msg, {
          voiceAudioDataUrl: audioDataUrl,
          voiceTranscript: msg.voiceNote?.transcript,
        });
      } else {
        const blobId = crypto.randomUUID();
        const enc = await encryptMediaBlob(audioDataUrl);
        const uploadRes = await transportClient.uploadEncryptedBlob(
          blobId,
          enc.ciphertextB64,
          enc.ivB64,
          'audio/webm'
        );
        mutateVault((prev) => ({
          ...prev,
          messages: {
            ...prev.messages,
            [contactId]: (prev.messages[contactId] || []).map((m) =>
              m.id === id && m.voiceNote
                ? {
                    ...m,
                    voiceNote: {
                      ...m.voiceNote,
                      blobId,
                      keyB64: enc.keyB64,
                      chunkCount: uploadRes.chunkCount,
                      downloadState: 'ready',
                    },
                  }
                : m
            ),
          },
        }));
        void transmitMessage(contact, msg, {
          hdBlobId: blobId,
          hdKeyB64: enc.keyB64,
          hdChunkCount: uploadRes.chunkCount,
          voiceTranscript: msg.voiceNote?.transcript,
        });
      }
    },
    [mutateVault, resolveContactById, transmitMessage]
  );

  // Send 3-Stage Progressive Photo (supports Captions, View-Once, Multi-Photo Album, Disappearing Timer)
  const handleSendPhoto = useCallback(
    async (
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
    ) => {
      const currentVault = vaultDataRef.current;
      if (!currentVault) return;
      const contact = resolveContactById(currentVault, contactId);
      if (!contact) return;

      const msgId = `img-${crypto.randomUUID()}`;
      const localHdId = `hd_${msgId}`;
      const hdBlobId = crypto.randomUUID();

      await putLocalMediaRecord(localHdId, payload.hdDataUrl);
      const encryptedHd = await encryptMediaBlob(payload.hdDataUrl);

      const now = Date.now();
      const initialMsg: ChatMessage = {
        id: msgId,
        chatId: contactId,
        sender: 'me',
        type: 'image',
        text: payload.caption,
        timestamp: now,
        status: contact.isSelfNotes ? 'read' : 'queued',
        reactions: {},
        viewOnce: payload.viewOnce,
        albumGroupId: payload.albumGroupId,
        expiresAt: contact.disappearingTimerSec
          ? now + contact.disappearingTimerSec * 1000
          : undefined,
        attachment: {
          fileName: payload.fileName,
          mimeType: 'image/jpeg',
          fileSizeBytes: payload.hdBytes,
          microPreviewDataUrl: payload.microPreviewDataUrl,
          lightBytes: payload.lightBytes,
          lightDataUrl: payload.lightDataUrl,
          hdAvailable: !payload.viewOnce,
          hdDownloaded: true,
          hdBytes: payload.hdBytes,
          hdBlobId,
          hdKeyB64: encryptedHd.keyB64,
          hdChunkCount: 1,
          localMediaId: localHdId,
        },
      };

      mutateVault((prev) => ({
        ...prev,
        messages: {
          ...prev.messages,
          [contactId]: [...(prev.messages[contactId] || []), initialMsg],
        },
      }));

      if (contact.isSelfNotes) return;

      const uploadRes = await transportClient.uploadEncryptedBlob(
        hdBlobId,
        encryptedHd.ciphertextB64,
        encryptedHd.ivB64,
        'image/jpeg'
      );

      const finalMsg: ChatMessage = {
        ...initialMsg,
        attachment: {
          ...initialMsg.attachment!,
          hdChunkCount: uploadRes.chunkCount,
        },
      };

      void transmitMessage(contact, finalMsg);
    },
    [mutateVault, resolveContactById, transmitMessage]
  );

  // Send File (Zero-Server, Zero-Leak Binary WebRTC P2P Streaming — unlimited size, flat RAM, auto-queues if peer offline)
  const handleSendFile = useCallback(
    async (
      contactId: string,
      payload: {
        fileName: string;
        fileSizeBytes: number;
        mimeType: string;
        file?: Blob;
        dataUrl?: string;
      }
    ) => {
      const currentVault = vaultDataRef.current;
      if (!currentVault) return;
      const contact = resolveContactById(currentVault, contactId);
      if (!contact) return;

      const fileBlob =
        payload.file ||
        (payload.dataUrl ? dataUrlToBlob(payload.dataUrl) : null);
      if (!fileBlob) return;

      const msgId = `file-${crypto.randomUUID()}`;
      const localId = `file_${msgId}`;
      const transferId = crypto.randomUUID();
      const keyB64 = generateP2PFileKeyBundle();
      const actualSize = fileBlob.size || payload.fileSizeBytes;
      const totalChunks = Math.max(1, Math.ceil(Math.max(1, actualSize) / P2P_CHUNK_BYTES));

      // Store raw binary Blob directly in IndexedDB (zero Base64 bloat, zero server upload!)
      await putLocalMediaBlob(localId, fileBlob);

      const isSelf = Boolean(contact.isSelfNotes);
      const initialState = isSelf ? 'completed' : contact.isOnline ? 'connecting' : 'waiting-peer';
      const initialMsg: ChatMessage = {
        id: msgId,
        chatId: contactId,
        sender: 'me',
        type: 'file',
        text: '',
        timestamp: Date.now(),
        status: isSelf ? 'read' : 'queued',
        reactions: {},
        attachment: {
          fileName: payload.fileName,
          mimeType: payload.mimeType || fileBlob.type || 'application/octet-stream',
          fileSizeBytes: actualSize,
          lightBytes: actualSize,
          hdAvailable: true,
          hdDownloaded: true,
          hdBytes: actualSize,
          hdKeyB64: keyB64,
          localMediaId: localId,
          transferId,
          transferMode: 'p2p',
          transferState: initialState,
          transferProgress: isSelf ? 100 : 0,
          totalChunks,
          receivedChunks: isSelf ? totalChunks : 0,
        },
      };

      mutateVault((prev) => ({
        ...prev,
        messages: {
          ...prev.messages,
          [contactId]: [...(prev.messages[contactId] || []), initialMsg],
        },
      }));

      if (isSelf) return;

      p2pFileEngine.registerOutboundJob({
        transferId,
        contactId,
        peerRendezvousId: contact.rendezvousId,
        messageId: msgId,
        localMediaId: localId,
        fileName: payload.fileName,
        mimeType: payload.mimeType || fileBlob.type || 'application/octet-stream',
        fileSizeBytes: actualSize,
        keyB64,
        initialState,
      });

      // Send ONLY the tiny E2E-encrypted file manifest (zero file bytes ever touch any server!)
      void transmitMessage(contact, initialMsg, {
        hdKeyB64: keyB64,
        transferId,
        transferMode: 'p2p',
        totalChunks,
      });
    },
    [mutateVault, transmitMessage]
  );

  // Publish Instant Moment (Photo / 30s Video / Text Card) strictly to audience-filtered ADDED contacts + Memories archive
  const handlePublishMoment = useCallback(
    async (payload: ComposedMomentPayload) => {
      const currentVault = vaultDataRef.current;
      if (!currentVault) return;

      const now = Date.now();
      const momentId = `mom-${crypto.randomUUID()}`;
      const expiresAt = now + DAY_MS;

      const myMoment: InstantMoment = {
        id: momentId,
        ownerId: 'me',
        ownerName: currentVault.identity.displayName,
        ownerAvatarUrl: currentVault.identity.avatarDataUrl,
        mediaKind: payload.mediaKind,
        imageDataUrl: payload.imageDataUrl,
        videoDataUrl: payload.videoDataUrl,
        textBg: payload.textBg,
        textFont: payload.textFont,
        textContent: payload.textContent,
        caption: payload.caption,
        createdAt: now,
        expiresAt,
        lifetime: payload.lifetime,
        audience: payload.audience,
        audienceContactIds: payload.audienceContactIds,
        seenByIds: [],
        seenByEntries: [],
        reactions: [],
        seenByMe: true,
      };

      mutateVault((prev) => ({
        ...prev,
        moments: [myMoment, ...prev.moments],
        momentMemories:
          prev.settings.saveMomentsToMemories !== false
            ? [myMoment, ...(prev.momentMemories || [])].slice(0, 60)
            : prev.momentMemories || [],
      }));

      const targetContacts = currentVault.contacts.filter((c) => {
        if (payload.audience === 'except') {
          return !(payload.audienceContactIds || []).includes(c.id);
        }
        if (payload.audience === 'only') {
          return (payload.audienceContactIds || []).includes(c.id);
        }
        return true;
      });

      const wirePayload: DecryptedMomentPayload = {
        momentId,
        mediaKind: payload.mediaKind,
        imageDataUrl: payload.imageDataUrl,
        videoDataUrl: payload.videoDataUrl,
        textBg: payload.textBg,
        textFont: payload.textFont,
        textContent: payload.textContent,
        caption: payload.caption,
        createdAt: now,
        expiresAt,
        lifetime: payload.lifetime,
      };

      await Promise.all(
        targetContacts.map(async (contact) => {
          syncedMomentsRef.current.add(`${momentId}:${contact.rendezvousId}`);
          const { ciphertext, iv } = await encryptE2EPayload(
            currentVault.identity.rendezvousId,
            contact.rendezvousId,
            wirePayload as unknown as Record<string, unknown>,
            currentVault.identity.privateKeyJwk,
            contact.publicKeyJwk
          );
          transportClient.sendMomentToContact({
            targetRendezvousId: contact.rendezvousId,
            senderRendezvousId: currentVault.identity.rendezvousId,
            senderPublicKeyJwk: currentVault.identity.publicKeyJwk,
            momentId,
            ciphertext,
            iv,
          });
        })
      );

      notify(
        targetContacts.length > 0
          ? `Shared with ${targetContacts.length} contact${targetContacts.length === 1 ? '' : 's'}.`
          : 'Moment posted.'
      );
    },
    [mutateVault, notify]
  );

  const handleMarkMomentSeen = useCallback(
    (momentId: string) => {
      const current = vaultDataRef.current;
      if (!current) return;
      const target = current.moments.find((m) => m.id === momentId);
      if (!target || target.ownerId === 'me') return;
      const ownerContact = current.contacts.find((c) => c.id === target.ownerId);
      if (ownerContact && current.settings.momentSeenReceipts) {
        transportClient.sendMomentSeen(ownerContact.rendezvousId, momentId);
      }
      mutateVault((prev) => ({
        ...prev,
        moments: prev.moments.map((m) => (m.id === momentId ? { ...m, seenByMe: true } : m)),
      }));
    },
    [mutateVault]
  );

  const handleReactToMoment = useCallback(
    (momentId: string, emoji: string) => {
      const current = vaultDataRef.current;
      if (!current) return;
      const target = current.moments.find((m) => m.id === momentId);
      if (!target || target.ownerId === 'me') return;
      const ownerContact = current.contacts.find((c) => c.id === target.ownerId);
      if (ownerContact) {
        transportClient.sendMomentReaction(ownerContact.rendezvousId, momentId, emoji);
      }
      mutateVault((prev) => ({
        ...prev,
        moments: prev.moments.map((m) =>
          m.id === momentId ? { ...m, myReaction: emoji } : m
        ),
      }));
      notify(`Reacted ${emoji}`);
    },
    [mutateVault, notify]
  );

  const handleReplyToMoment = useCallback(
    (contactId: string, moment: InstantMoment, text: string) => {
      if (moment.ownerId === 'me') return;
      const replyRef: ReplyRef = {
        messageId: moment.id,
        senderName: moment.ownerName,
        preview: moment.caption ? `Moment: ${moment.caption}` : 'Replied to Moment',
        momentId: moment.id,
      };
      handleSendText(contactId || moment.ownerId, text, replyRef);
      notify(`Reply sent to ${moment.ownerName}`);
    },
    [handleSendText, notify]
  );

  const handleDismissSeenMoment = useCallback(
    (momentId: string) => {
      mutateVault((prev) => ({
        ...prev,
        moments: prev.moments.filter((m) => m.id !== momentId),
      }));
    },
    [mutateVault]
  );

  const handleDeleteOwnMoment = useCallback(
    (momentId: string) => {
      mutateVault((prev) => ({
        ...prev,
        moments: prev.moments.filter((m) => m.id !== momentId),
      }));
      notify('Moment removed.');
    },
    [mutateVault, notify]
  );

  // Add Contact + Immediately connect & broadcast our profile
  const handleAddContactByHandle = useCallback(
    async (displayName: string, username: string, specialCode: string) => {
      const handle = formatHandle(username, specialCode);
      const [cleanU, cleanC] = handle.split('#');
      const rendezvousId = await computeRendezvousId(cleanU, cleanC);

      if (rendezvousId === vaultDataRef.current?.identity.rendezvousId) {
        notify("That's your own invite — share it with someone else.");
        return;
      }

      const existing = vaultDataRef.current?.contacts.find((c) => c.rendezvousId === rendezvousId);
      if (existing) {
        setOpenChatId(existing.id);
        notify(`${getContactDisplayName(existing)} is already in your contacts.`);
        return;
      }

      const fp = formatSafetyFingerprint(await sha256Hex(`fp:${rendezvousId}`));
      const initials = displayName
        .split(/\s+/)
        .map((w) => w[0])
        .join('')
        .slice(0, 2)
        .toUpperCase();

      const newContact: Contact = {
        id: `contact-${rendezvousId.slice(0, 10)}`,
        displayName,
        handle,
        rendezvousId,
        initials: initials || 'SH',
        accentTone: pickToneForString(rendezvousId),
        fingerprint: fp,
        favorite: false,
        isOnline: false,
        unreadCount: 0,
        disappearingTimerSec: vaultDataRef.current?.settings.defaultDisappearingTimerSec || 0,
      };

      const currentVault = vaultDataRef.current;
      if (!currentVault) return;

      const nextVaultSnapshot: VaultData = {
        ...currentVault,
        contacts: [newContact, ...currentVault.contacts],
        messages: { ...currentVault.messages, [newContact.id]: [] },
      };

      mutateVault((prev) => {
        if (prev.contacts.some((c) => c.rendezvousId === rendezvousId)) return prev;
        return {
          ...prev,
          contacts: [newContact, ...prev.contacts],
          messages: { ...prev.messages, [newContact.id]: [] },
        };
      });

      transportClient.setKnownContacts(nextVaultSnapshot.contacts.map((c) => c.rendezvousId));
      transportClient.checkPresence([rendezvousId]);
      void transportClient.ensureDirectDataChannel(rendezvousId);
      void syncContactsSilently(nextVaultSnapshot);
      void sendMutualContactAdd(currentVault.identity, rendezvousId, undefined, false);
      void broadcastProfileToContacts(currentVault.identity, [newContact]);
      void syncMomentsToContacts(currentVault, [newContact]);

      setPendingInviteFromUrl('');
      setActiveTab('chats');
      setOpenChatId(newContact.id);
      notify(`Added ${displayName}.`);
    },
    [broadcastProfileToContacts, mutateVault, notify, sendMutualContactAdd, syncContactsSilently]
  );

  // Remove Friend / Contact + Sync removal to peer's device & 12-word backup
  const handleRemoveContact = useCallback(
    (contactId: string) => {
      const current = vaultDataRef.current;
      if (!current) return;
      const contact = current.contacts.find((c) => c.id === contactId);
      if (!contact) return;

      const label = getContactDisplayName(contact);
      const removedMediaIds = collectMediaIds(current.messages[contactId]);
      const nextContacts = current.contacts.filter((c) => c.id !== contactId);
      const nextMessages = { ...current.messages };
      delete nextMessages[contactId];
      const nextVaultSnap: VaultData = {
        ...current,
        contacts: nextContacts,
        messages: nextMessages,
        moments: current.moments.filter((m) => m.ownerId !== contactId),
      };

      mutateVault((prev) => {
        const msgs = { ...prev.messages };
        delete msgs[contactId];
        return {
          ...prev,
          contacts: prev.contacts.filter((c) => c.id !== contactId),
          messages: msgs,
          moments: prev.moments.filter((m) => m.ownerId !== contactId),
        };
      });

      if (openChatIdRef.current === contactId) {
        setOpenChatId(null);
      }
      transportClient.setKnownContacts(nextContacts.map((c) => c.rendezvousId));
      transportClient.sendContactRemove(contact.rendezvousId);
      if (removedMediaIds.length > 0) void deleteLocalMediaRecords(removedMediaIds);
      void syncContactsSilently(nextVaultSnap);
      hapticTick(12);
      notify(`Removed ${label}.`);
    },
    [mutateVault, notify, syncContactsSilently]
  );

  // Delete / Clear Whole Conversation (local only or synced to peer)
  const handleClearConversation = useCallback(
    (contactId: string, forEveryone: boolean) => {
      const current = vaultDataRef.current;
      if (!current) return;
      const contact = current.contacts.find((c) => c.id === contactId);
      if (!contact) return;

      const clearedMediaIds = collectMediaIds(current.messages[contactId]);
      mutateVault((prev) => ({
        ...prev,
        contacts: prev.contacts.map((c) =>
          c.id === contactId ? { ...c, pinnedMessageIds: [], unreadCount: 0 } : c
        ),
        messages: {
          ...prev.messages,
          [contactId]: [],
        },
      }));

      if (forEveryone) {
        transportClient.sendChatClear(contact.rendezvousId);
      }
      if (clearedMediaIds.length > 0) void deleteLocalMediaRecords(clearedMediaIds);
      hapticTick(10);
      notify(forEveryone ? 'Conversation cleared for both.' : 'Conversation cleared.');
    },
    [mutateVault, notify]
  );

  // Block Friend + Move to Blocked List
  const handleBlockContact = useCallback(
    (contactId: string) => {
      const current = vaultDataRef.current;
      if (!current) return;
      const contact = current.contacts.find((c) => c.id === contactId);
      if (!contact) return;

      const label = getContactDisplayName(contact);
      const blockedMediaIds = collectMediaIds(current.messages[contactId]);
      const blockedEntry = {
        rendezvousId: contact.rendezvousId,
        displayName: label,
        handle: contact.handle,
        avatarUrl: contact.avatarUrl,
        initials: contact.initials,
        accentTone: contact.accentTone,
        blockedAt: Date.now(),
      };

      const nextContacts = current.contacts.filter((c) => c.id !== contactId);
      const nextMessages = { ...current.messages };
      delete nextMessages[contactId];
      const nextVaultSnap: VaultData = {
        ...current,
        contacts: nextContacts,
        blockedContacts: [
          blockedEntry,
          ...(current.blockedContacts || []).filter((b) => b.rendezvousId !== contact.rendezvousId),
        ],
        messages: nextMessages,
        moments: current.moments.filter((m) => m.ownerId !== contactId),
      };

      mutateVault((prev) => {
        const msgs = { ...prev.messages };
        delete msgs[contactId];
        return {
          ...prev,
          contacts: prev.contacts.filter((c) => c.id !== contactId),
          blockedContacts: [
            blockedEntry,
            ...(prev.blockedContacts || []).filter((b) => b.rendezvousId !== contact.rendezvousId),
          ],
          messages: msgs,
          moments: prev.moments.filter((m) => m.ownerId !== contactId),
        };
      });

      if (openChatIdRef.current === contactId) {
        setOpenChatId(null);
      }
      transportClient.setKnownContacts(nextContacts.map((c) => c.rendezvousId));
      if (blockedMediaIds.length > 0) void deleteLocalMediaRecords(blockedMediaIds);
      void syncContactsSilently(nextVaultSnap);
      hapticTick(14);
      notify(`Blocked ${label}.`);
    },
    [mutateVault, notify, syncContactsSilently]
  );

  // Unblock Contact from Settings Blocked List
  const handleUnblockContact = useCallback(
    (rendezvousId: string) => {
      const current = vaultDataRef.current;
      const entry = current?.blockedContacts?.find((b) => b.rendezvousId === rendezvousId);
      mutateVault((prev) => ({
        ...prev,
        blockedContacts: (prev.blockedContacts || []).filter((b) => b.rendezvousId !== rendezvousId),
      }));
      hapticTick(8);
      notify(entry ? `Unblocked ${entry.displayName}.` : 'Contact unblocked.');
    },
    [mutateVault, notify]
  );

  const handleDeleteCall = useCallback(
    (callId: string) => {
      mutateVault((prev) => ({
        ...prev,
        calls: prev.calls.filter((c) => c.id !== callId),
      }));
      hapticTick(8);
    },
    [mutateVault]
  );

  const handleClearCalls = useCallback(() => {
    mutateVault((prev) => ({
      ...prev,
      calls: [],
    }));
    hapticTick(10);
    notify('Call history cleared.');
  }, [mutateVault, notify]);

  // Real WebRTC HD Voice/Video Call Launcher
  const handleStartCall = useCallback(
    async (contactId: string, mode: 'voice' | 'video') => {
      const currentVault = vaultDataRef.current;
      if (!currentVault) return;
      const contact = currentVault.contacts.find((c) => c.id === contactId);
      if (!contact) return;

      // Never refuse to place a call based on stale/hidden presence (just like WhatsApp):
      // always attempt to reach the peer ("Calling..." -> "Ringing..."), and if they don't answer
      // within 45s or caller cancels, log & send a missed-call notice automatically.
      await callEngine.startOutgoingCall(
        {
          id: contact.id,
          displayName: getContactDisplayName(contact),
          rendezvousId: contact.rendezvousId,
        },
        mode
      );
    },
    []
  );

  const handleAcceptIncomingCall = useCallback(async (opts?: { withVideo?: boolean }) => {
    await callEngine.acceptIncomingCall(opts);
  }, []);

  // Update self profile name/photo/bio/status and immediately broadcast to EVERY added contact
  const handleUpdateProfile = useCallback(
    async (patch: {
      displayName?: string;
      avatarDataUrl?: string;
      bio?: string;
      statusEmoji?: string;
    }) => {
      const current = vaultDataRef.current;
      if (!current) return;
      const nextIdentity = {
        ...current.identity,
        displayName: patch.displayName ?? current.identity.displayName,
        avatarDataUrl: patch.avatarDataUrl ?? current.identity.avatarDataUrl,
        bio: patch.bio !== undefined ? patch.bio : current.identity.bio,
        statusEmoji: patch.statusEmoji !== undefined ? patch.statusEmoji : current.identity.statusEmoji,
      };
      mutateVault((prev) => ({
        ...prev,
        identity: nextIdentity,
      }));
      await broadcastProfileToContacts(nextIdentity, current.contacts);
      notify('Profile updated for all contacts.');
    },
    [broadcastProfileToContacts, mutateVault, notify]
  );

  // Rotate / Reset Invite Code & Re-bind Transport
  const handleRotateInviteCode = useCallback(async () => {
    const current = vaultDataRef.current;
    if (!current) return;
    const username = current.identity.handle.split('#')[0] || 'member';
    const nextCode = generateSpecialCode();
    const nextHandle = formatHandle(username, nextCode);
    const [cleanU, cleanC] = nextHandle.split('#');
    const nextRendezvousId = await computeRendezvousId(cleanU, cleanC);
    const claim = await claimUniqueIdentity(nextHandle, current.identity.publicKeyJwk);
    if (!claim.ok) {
      notify(claim.error || 'Could not rotate invite code right now.');
      return;
    }
    const nextIdentity = {
      ...current.identity,
      specialCode: cleanC,
      handle: nextHandle,
      rendezvousId: nextRendezvousId,
    };
    mutateVault((prev) => ({
      ...prev,
      identity: nextIdentity,
    }));
    transportClient.connect(
      nextIdentity.rendezvousId,
      nextIdentity.publicKeyJwk,
      current.settings.showActiveStatus
    );
    getShushAndroidBridge()?.startKeepAliveService?.(nextIdentity.rendezvousId);
    await broadcastProfileToContacts(nextIdentity, current.contacts);
    notify(`New invite handle: ${nextHandle}`);
  }, [broadcastProfileToContacts, mutateVault, notify]);

  // Configure Optional App Lock (enable with PIN/Passphrase OR disable back to seamless local unlock)
  const handleConfigureAppLock = useCallback(
    async (config: {
      enabled: boolean;
      lockMode?: LockMode;
      newSecret?: string;
      currentSecret?: string;
    }): Promise<{ ok: boolean; error?: string }> => {
      const current = vaultDataRef.current;
      const rawDek = dekRef.current;
      if (!current || !rawDek) return { ok: false, error: 'Vault not ready.' };

      if (config.enabled) {
        const mode: LockMode = config.lockMode || 'pin';
        const secret = (config.newSecret || '').trim();
        if (mode === 'pin' && !/^\d{6}$/.test(secret)) {
          return { ok: false, error: 'PIN must be exactly 6 digits.' };
        }
        if (mode === 'passphrase' && secret.length < 6) {
          return { ok: false, error: 'Passphrase must be at least 6 characters.' };
        }
        const nextVault: VaultData = {
          ...current,
          settings: {
            ...current.settings,
            appLockEnabled: true,
            lockMode: mode,
          },
        };
        const env = await saveEncryptedVault(secret, rawDek, nextVault, undefined, undefined, {
          lockEnabled: true,
          lockMode: mode,
          autoUnlockSecretB64: undefined,
          maxFailedAttempts: nextVault.settings.maxFailedUnlockAttempts || 0,
        });
        sessionPinRef.current = secret;
        fingerprintPinCacheRef.current = secret;
        vaultDataRef.current = nextVault;
        setVaultData(nextVault);
        setVaultEnvelope(env);
        void refreshSecurityCapabilities();
        return { ok: true };
      }

      // Disabling App Lock — verify current PIN/Passphrase first
      if ((config.currentSecret || '') !== sessionPinRef.current) {
        return { ok: false, error: 'Current PIN / Passphrase does not match.' };
      }
      const autoSecret = generateLocalAutoUnlockSecret();
      clearDeviceBiometricKey();
      clearDecoyVault();
      const nextVault: VaultData = {
        ...current,
        settings: {
          ...current.settings,
          appLockEnabled: false,
          fingerprintEnabled: false,
          biometricPreference: 'pin-only',
          hasDecoyPin: false,
        },
      };
      const env = await saveEncryptedVault(autoSecret, rawDek, nextVault, undefined, undefined, {
        lockEnabled: false,
        lockMode: nextVault.settings.lockMode || 'pin',
        autoUnlockSecretB64: autoSecret,
        maxFailedAttempts: 0,
      });
      sessionPinRef.current = autoSecret;
      fingerprintPinCacheRef.current = '';
      vaultDataRef.current = nextVault;
      setVaultData(nextVault);
      setVaultEnvelope(env);
      void refreshSecurityCapabilities();
      return { ok: true };
    },
    [refreshSecurityCapabilities]
  );

  // Configure Decoy / Duress PIN (opens an isolated empty decoy vault without erasing real chats)
  const handleConfigureDecoyPin = useCallback(
    async (decoySecret: string | null): Promise<{ ok: boolean; error?: string }> => {
      const current = vaultDataRef.current;
      if (!current) return { ok: false, error: 'Vault not ready.' };
      if (!decoySecret) {
        const updated = clearDecoyVault();
        if (updated) setVaultEnvelope(updated);
        mutateVault((prev) => ({
          ...prev,
          settings: { ...prev.settings, hasDecoyPin: false },
        }));
        return { ok: true };
      }
      if (decoySecret === sessionPinRef.current) {
        return { ok: false, error: 'Decoy PIN must be different from your real PIN.' };
      }
      const decoyVault: VaultData = {
        identity: {
          ...current.identity,
          displayName: current.identity.displayName,
        },
        contacts: [],
        blockedContacts: [],
        messages: {},
        calls: [],
        moments: [],
        momentMemories: [],
        folders: [],
        contactRequests: [],
        customStickers: [],
        installedStickerPacks: [],
        recentEmojis: [],
        settings: {
          ...current.settings,
          hasDecoyPin: false,
        },
      };
      const updated = await saveDecoyVault(decoySecret, decoyVault);
      if (!updated) return { ok: false, error: 'Could not save Decoy PIN.' };
      setVaultEnvelope(updated);
      mutateVault((prev) => ({
        ...prev,
        settings: { ...prev.settings, hasDecoyPin: true },
      }));
      return { ok: true };
    },
    [mutateVault]
  );

  // Inbox organization, folders, lock/archive/mute/pin, contact requests, calls, moments & storage handlers
  const handleTogglePinContact = useCallback(
    (contactId: string) => {
      const current = vaultDataRef.current;
      if (!current) return;
      const target = current.contacts.find((c) => c.id === contactId);
      if (!target) return;
      if (!target.pinned) {
        const pinnedCount = current.contacts.filter((c) => c.pinned).length;
        if (pinnedCount >= 5) {
          notify('You can pin up to 5 chats.');
          return;
        }
      }
      mutateVault((prev) => ({
        ...prev,
        contacts: prev.contacts.map((c) =>
          c.id === contactId
            ? { ...c, pinned: !c.pinned, pinnedAt: !c.pinned ? Date.now() : undefined }
            : c
        ),
      }));
      hapticTick(8);
    },
    [mutateVault, notify]
  );

  const handleToggleArchiveContact = useCallback(
    (contactId: string) => {
      const target = vaultDataRef.current?.contacts.find((c) => c.id === contactId);
      const nextArchived = !target?.archived;
      mutateVault((prev) => ({
        ...prev,
        contacts: prev.contacts.map((c) =>
          c.id === contactId ? { ...c, archived: nextArchived, pinned: nextArchived ? false : c.pinned } : c
        ),
      }));
      hapticTick(8);
      notify(nextArchived ? 'Chat archived.' : 'Chat unarchived.');
    },
    [mutateVault, notify]
  );

  const handleToggleLockContact = useCallback(
    (contactId: string) => {
      const current = vaultDataRef.current;
      if (!current) return;
      if (!current.settings.appLockEnabled) {
        notify('Enable App Lock in Settings to lock individual chats.');
        setActiveTab('settings');
        return;
      }
      const target = current.contacts.find((c) => c.id === contactId);
      const nextLocked = !target?.locked;
      mutateVault((prev) => ({
        ...prev,
        contacts: prev.contacts.map((c) =>
          c.id === contactId ? { ...c, locked: nextLocked, pinned: nextLocked ? false : c.pinned } : c
        ),
      }));
      hapticTick(10);
      notify(nextLocked ? 'Moved to Locked Chats.' : 'Removed from Locked Chats.');
    },
    [mutateVault, notify]
  );

  const handleVerifyLockedChatsAccess = useCallback(async (): Promise<boolean> => {
    const current = vaultDataRef.current;
    if (!current?.settings.appLockEnabled) return true;
    if (vaultEnvelope?.fingerprintEnabled && vaultEnvelope.biometricPreference !== 'pin-only') {
      const res = await authenticateNativeOrPlatformBiometric({
        credentialIdB64: vaultEnvelope.webAuthnCredentialId,
        preferredType: vaultEnvelope.biometricPreference || 'auto',
        allowDeviceFallback: true,
      });
      if (res.ok) return true;
      if (res.userCanceled) return false;
    }
    return true;
  }, [vaultEnvelope]);

  const handleMuteContact = useCallback(
    (contactId: string, durationMs: number | null) => {
      const mutedUntil =
        durationMs === null ? undefined : durationMs === -1 ? -1 : Date.now() + durationMs;
      mutateVault((prev) => ({
        ...prev,
        contacts: prev.contacts.map((c) => (c.id === contactId ? { ...c, mutedUntil } : c)),
      }));
      hapticTick(8);
      notify(durationMs === null ? 'Notifications unmuted.' : 'Chat muted.');
    },
    [mutateVault, notify]
  );

  const handleSetContactUnread = useCallback(
    (contactId: string, unread: boolean) => {
      mutateVault((prev) => ({
        ...prev,
        contacts: prev.contacts.map((c) =>
          c.id === contactId
            ? { ...c, markedUnread: unread, unreadCount: unread ? Math.max(1, c.unreadCount) : 0 }
            : c
        ),
      }));
      hapticTick(6);
    },
    [mutateVault]
  );

  const handleMarkAllRead = useCallback(() => {
    mutateVault((prev) => ({
      ...prev,
      contacts: prev.contacts.map((c) => ({ ...c, unreadCount: 0, markedUnread: false })),
    }));
    clearShushNotifications();
    hapticTick(8);
    notify('All chats marked as read.');
  }, [mutateVault, notify]);

  const handleDeleteContactChat = useCallback(
    (contactId: string) => {
      handleClearConversation(contactId, false);
    },
    [handleClearConversation]
  );

  const handleCreateFolder = useCallback(
    (name: string) => {
      const clean = name.trim().slice(0, 20);
      if (!clean) return;
      const folder: ChatFolder = {
        id: `fld-${crypto.randomUUID().slice(0, 8)}`,
        name: clean,
        createdAt: Date.now(),
      };
      mutateVault((prev) => ({
        ...prev,
        folders: [...(prev.folders || []), folder],
      }));
      notify(`Created folder "${clean}".`);
    },
    [mutateVault, notify]
  );

  const handleDeleteFolder = useCallback(
    (folderId: string) => {
      mutateVault((prev) => ({
        ...prev,
        folders: (prev.folders || []).filter((f) => f.id !== folderId),
        contacts: prev.contacts.map((c) =>
          c.folderIds?.includes(folderId)
            ? { ...c, folderIds: c.folderIds.filter((id) => id !== folderId) }
            : c
        ),
      }));
      notify('Folder deleted.');
    },
    [mutateVault, notify]
  );

  const handleAssignContactFolders = useCallback(
    (contactId: string, folderIds: string[]) => {
      mutateVault((prev) => ({
        ...prev,
        contacts: prev.contacts.map((c) => (c.id === contactId ? { ...c, folderIds } : c)),
      }));
    },
    [mutateVault]
  );

  const handleAcceptContactRequest = useCallback(
    async (requestId: string) => {
      const current = vaultDataRef.current;
      if (!current) return;
      const req = (current.contactRequests || []).find((r) => r.id === requestId);
      if (!req) return;
      const fp = formatSafetyFingerprint(await sha256Hex(`fp:${req.rendezvousId}`));
      const newContact: Contact = {
        id: `contact-${req.rendezvousId.slice(0, 10)}`,
        displayName: req.displayName,
        handle: req.handle,
        rendezvousId: req.rendezvousId,
        initials: req.initials,
        accentTone: req.accentTone,
        avatarUrl: req.avatarUrl,
        fingerprint: fp,
        publicKeyJwk: req.publicKeyJwk,
        favorite: false,
        isOnline: true,
        lastSeenAt: Date.now(),
        unreadCount: 0,
        disappearingTimerSec: current.settings.defaultDisappearingTimerSec || 0,
      };
      mutateVault((prev) => ({
        ...prev,
        contactRequests: (prev.contactRequests || []).filter((r) => r.id !== requestId),
        contacts: prev.contacts.some((c) => c.rendezvousId === req.rendezvousId)
          ? prev.contacts
          : [newContact, ...prev.contacts],
        messages: {
          ...prev.messages,
          [newContact.id]: prev.messages[newContact.id] || [],
        },
      }));
      transportClient.setKnownContacts([
        newContact.rendezvousId,
        ...current.contacts.map((c) => c.rendezvousId),
      ]);
      void sendMutualContactAdd(current.identity, req.rendezvousId, req.publicKeyJwk, true);
      void broadcastProfileToContacts(current.identity, [newContact]);
      hapticTick(10);
      notify(`Accepted ${req.displayName}.`);
    },
    [broadcastProfileToContacts, mutateVault, notify, sendMutualContactAdd]
  );

  const handleDeleteContactRequest = useCallback(
    (requestId: string) => {
      mutateVault((prev) => ({
        ...prev,
        contactRequests: (prev.contactRequests || []).filter((r) => r.id !== requestId),
      }));
      notify('Request deleted.');
    },
    [mutateVault, notify]
  );

  const handleBlockContactRequest = useCallback(
    (requestId: string) => {
      const current = vaultDataRef.current;
      const req = current?.contactRequests?.find((r) => r.id === requestId);
      if (!req) return;
      mutateVault((prev) => ({
        ...prev,
        contactRequests: (prev.contactRequests || []).filter((r) => r.id !== requestId),
        blockedContacts: [
          {
            rendezvousId: req.rendezvousId,
            displayName: req.displayName,
            handle: req.handle,
            avatarUrl: req.avatarUrl,
            initials: req.initials,
            accentTone: req.accentTone,
            blockedAt: Date.now(),
          },
          ...(prev.blockedContacts || []).filter((b) => b.rendezvousId !== req.rendezvousId),
        ],
      }));
      notify(`Blocked ${req.displayName}.`);
    },
    [mutateVault, notify]
  );

  const handleDeleteCallIds = useCallback(
    (ids: string[]) => {
      const set = new Set(ids);
      mutateVault((prev) => ({
        ...prev,
        calls: prev.calls.filter((c) => !set.has(c.id)),
      }));
      hapticTick(8);
    },
    [mutateVault]
  );

  const handleToggleMuteContactMoments = useCallback(
    (contactId: string) => {
      const target = vaultDataRef.current?.contacts.find((c) => c.id === contactId);
      const nextMuted = !target?.momentsMuted;
      mutateVault((prev) => ({
        ...prev,
        contacts: prev.contacts.map((c) =>
          c.id === contactId ? { ...c, momentsMuted: nextMuted } : c
        ),
      }));
      notify(nextMuted ? 'Muted updates from this contact.' : 'Unmuted updates.');
    },
    [mutateVault, notify]
  );

  const handleClearMemory = useCallback(
    (momentId: string) => {
      mutateVault((prev) => ({
        ...prev,
        momentMemories: (prev.momentMemories || []).filter((m) => m.id !== momentId),
      }));
      notify('Removed from Memories.');
    },
    [mutateVault, notify]
  );

  const handlePinHomeScreenShortcut = useCallback(
    (contact: Contact) => {
      const ok = getShushAndroidBridge()?.pinContactShortcut?.(
        contact.id,
        getContactDisplayName(contact),
        contact.handle,
        contact.avatarUrl || ''
      );
      if (ok) {
        notify(`Pinning ${getContactDisplayName(contact)} to Home Screen…`);
      } else {
        handleSecureCopy(
          `${getPublicShareOrigin()}/?invite=${encodeURIComponent(contact.handle)}`,
          `${getContactDisplayName(contact)} shortcut link`
        );
      }
    },
    [handleSecureCopy, notify]
  );

  const handleClearChatMedia = useCallback(
    (contactId: string) => {
      const current = vaultDataRef.current;
      if (!current) return;
      const msgs = current.messages[contactId] || [];
      const ids = collectMediaIds(msgs);
      if (ids.length > 0) void deleteLocalMediaRecords(ids);
      mutateVault((prev) => ({
        ...prev,
        messages: {
          ...prev.messages,
          [contactId]: (prev.messages[contactId] || []).map((m) => ({
            ...m,
            attachment: m.attachment
              ? { ...m.attachment, localMediaId: undefined, hdDownloaded: false }
              : undefined,
            voiceNote: m.voiceNote ? { ...m.voiceNote, mediaLocalId: undefined } : undefined,
          })),
        },
      }));
      notify('Cleared cached media for this chat.');
    },
    [mutateVault, notify]
  );

  const handleClearAllCachedMedia = useCallback(() => {
    void clearAllLocalMedia();
    mutateVault((prev) => {
      const nextMsgs: Record<string, ChatMessage[]> = {};
      for (const [cid, list] of Object.entries(prev.messages)) {
        nextMsgs[cid] = list.map((m) => ({
          ...m,
          attachment: m.attachment
            ? { ...m.attachment, localMediaId: undefined, hdDownloaded: false }
            : undefined,
          voiceNote: m.voiceNote ? { ...m.voiceNote, mediaLocalId: undefined } : undefined,
        }));
      }
      return { ...prev, messages: nextMsgs };
    });
    notify('Cleared all cached media.');
  }, [mutateVault, notify]);

  const handleResetDataUsage = useCallback(() => {
    mutateVault((prev) => ({
      ...prev,
      dataUsage: {
        messagesBytes: 0,
        mediaBytes: 0,
        p2pBytes: 0,
        callsBytes: 0,
        resetAt: Date.now(),
      },
    }));
    notify('Network usage counters reset.');
  }, [mutateVault, notify]);

  const handleUpdateRetentionDays = useCallback(
    (days: 0 | 7 | 30) => {
      mutateVault((prev) => ({
        ...prev,
        settings: { ...prev.settings, mediaRetentionDays: days },
      }));
      notify(days === 0 ? 'Auto-cleanup turned off.' : `Cached media older than ${days}d will auto-clean.`);
    },
    [mutateVault, notify]
  );

  // Handle shareable call link (?call=handle&mode=voice|video) once unlocked
  useEffect(() => {
    if (!vaultData || isLocked || !pendingCallFromUrl) return;
    const { handle, mode } = pendingCallFromUrl;
    setPendingCallFromUrl(null);
    const parsed = parseHandle(handle);
    if (!parsed) return;
    void (async () => {
      const rid = await computeRendezvousId(parsed.username, parsed.specialCode);
      const existing = vaultDataRef.current?.contacts.find((c) => c.rendezvousId === rid);
      if (existing) {
        setActiveTab('calls');
        void handleStartCall(existing.id, mode);
      } else {
        await handleAddContactByHandle(parsed.username, parsed.username, parsed.specialCode);
        const added = vaultDataRef.current?.contacts.find((c) => c.rendezvousId === rid);
        if (added) void handleStartCall(added.id, mode);
      }
    })();
  }, [vaultData, isLocked, pendingCallFromUrl, handleStartCall, handleAddContactByHandle]);

  // Handle Android Notification RemoteInput Quick Reply & Mark-as-Read actions
  useEffect(() => {
    if (!vaultData || isLocked) return;
    const processNotifAction = (raw?: string | { action?: string; senderRendezvousId?: string; replyText?: string }) => {
      if (!raw) return;
      try {
        const data = typeof raw === 'string' ? (JSON.parse(raw) as { action?: string; senderRendezvousId?: string; replyText?: string }) : raw;
        const current = vaultDataRef.current;
        if (!current || !data.senderRendezvousId) return;
        const contact = current.contacts.find((c) => c.rendezvousId === data.senderRendezvousId);
        if (!contact) return;
        if (data.action === 'quick-reply' && data.replyText?.trim()) {
          handleSendText(contact.id, data.replyText.trim());
          handleSetContactUnread(contact.id, false);
          notify(`Replied to ${getContactDisplayName(contact)}`);
        } else if (data.action === 'mark-read') {
          handleSetContactUnread(contact.id, false);
        }
      } catch {
        // Ignore malformed payload
      }
    };

    const initialAction = getShushAndroidBridge()?.consumePendingNotificationAction?.();
    if (initialAction) processNotifAction(initialAction);

    const onNotifAction = (ev: Event) => {
      processNotifAction((ev as CustomEvent).detail);
    };
    window.addEventListener('shush:notification-action', onNotifAction);
    return () => window.removeEventListener('shush:notification-action', onNotifAction);
  }, [Boolean(vaultData), isLocked, handleSendText, handleSetContactUnread, notify]);

  // Apply Auto-Cleanup Media Retention Policy on unlock
  useEffect(() => {
    if (!vaultData || isLocked) return;
    const days = vaultData.settings.mediaRetentionDays || 0;
    if (days <= 0) return;
    const cutoff = Date.now() - days * DAY_MS;
    const staleIds: string[] = [];
    for (const list of Object.values(vaultData.messages)) {
      for (const m of list) {
        if (m.timestamp < cutoff) {
          if (m.attachment?.localMediaId) staleIds.push(m.attachment.localMediaId);
          if (m.voiceNote?.mediaLocalId) staleIds.push(m.voiceNote.mediaLocalId);
        }
      }
    }
    if (staleIds.length > 0) {
      void deleteLocalMediaRecords(staleIds);
    }
  }, [Boolean(vaultData), isLocked, vaultData?.settings.mediaRetentionDays]);

  // --- New 1-on-1 Personalization, Stickers, GIFs, Ping/Tap, Mood Pulse, Sketch & Watch Sync Handlers ---

  const handleSaveNickname = useCallback(
    (contactId: string, nickname: string) => {
      const cleaned = nickname.trim();
      mutateVault((prev) => ({
        ...prev,
        contacts: prev.contacts.map((c) =>
          c.id === contactId ? { ...c, nickname: cleaned || undefined } : c
        ),
      }));
      notify(cleaned ? `Nickname saved as "${cleaned}".` : 'Nickname cleared.');
    },
    [mutateVault, notify]
  );

  const handleSetChatTheme = useCallback(
    (contactId: string, theme: ChatThemeId) => {
      mutateVault((prev) => ({
        ...prev,
        contacts: prev.contacts.map((c) =>
          c.id === contactId ? { ...c, chatTheme: theme === 'default' ? undefined : theme } : c
        ),
      }));
    },
    [mutateVault]
  );

  const handleTogglePinMessage = useCallback(
    (contactId: string, messageId: string) => {
      let pinnedNow = false;
      mutateVault((prev) => ({
        ...prev,
        contacts: prev.contacts.map((c) => {
          if (c.id !== contactId) return c;
          const existing = c.pinnedMessageIds || [];
          const has = existing.includes(messageId);
          pinnedNow = !has;
          const next = has
            ? existing.filter((id) => id !== messageId)
            : [messageId, ...existing.filter((id) => id !== messageId)];
          return { ...c, pinnedMessageIds: next };
        }),
      }));
      notify(pinnedNow ? 'Message pinned.' : 'Message unpinned.');
    },
    [mutateVault, notify]
  );

  // Edit own text message (synced E2E to peer)
  const handleEditMessage = useCallback(
    (contactId: string, messageId: string, newText: string) => {
      const cleaned = newText.trim();
      if (!cleaned) return;
      const currentVault = vaultDataRef.current;
      if (!currentVault) return;
      const contact = resolveContactById(currentVault, contactId);
      const editedAt = Date.now();
      mutateVault((prev) => ({
        ...prev,
        messages: {
          ...prev.messages,
          [contactId]: (prev.messages[contactId] || []).map((m) =>
            m.id === messageId ? { ...m, text: cleaned, editedAt } : m
          ),
        },
      }));
      if (contact) {
        void sendWireControl(contact, {
          wireAction: 'edit',
          targetMessageId: messageId,
          editedText: cleaned,
          editedAt,
        });
      }
      notify('Message edited.');
    },
    [mutateVault, notify, resolveContactById, sendWireControl]
  );

  // Star / Bookmark message
  const handleToggleStarMessage = useCallback(
    (contactId: string, messageId: string) => {
      let starredNow = false;
      mutateVault((prev) => ({
        ...prev,
        messages: {
          ...prev.messages,
          [contactId]: (prev.messages[contactId] || []).map((m) => {
            if (m.id !== messageId) return m;
            starredNow = !m.starred;
            return { ...m, starred: starredNow };
          }),
        },
      }));
      notify(starredNow ? 'Message starred.' : 'Removed from starred.');
    },
    [mutateVault, notify]
  );

  // Send In-Chat Poll
  const handleSendPoll = useCallback(
    (contactId: string, poll: PollData) => {
      const currentVault = vaultDataRef.current;
      if (!currentVault) return;
      const contact = resolveContactById(currentVault, contactId);
      if (!contact) return;
      const now = Date.now();
      const msg: ChatMessage = {
        id: `poll-${crypto.randomUUID()}`,
        chatId: contactId,
        sender: 'me',
        type: 'poll',
        text: poll.question,
        timestamp: now,
        status: contact.isSelfNotes ? 'read' : 'queued',
        reactions: {},
        poll,
        expiresAt: contact.disappearingTimerSec
          ? now + contact.disappearingTimerSec * 1000
          : undefined,
      };
      mutateVault((prev) => ({
        ...prev,
        messages: {
          ...prev.messages,
          [contactId]: [...(prev.messages[contactId] || []), msg],
        },
      }));
      void transmitMessage(contact, msg);
    },
    [mutateVault, resolveContactById, transmitMessage]
  );

  // Vote on a Poll (synced E2E)
  const handleVotePoll = useCallback(
    (contactId: string, messageId: string, optionId: string) => {
      const currentVault = vaultDataRef.current;
      if (!currentVault) return;
      const contact = resolveContactById(currentVault, contactId);
      let nextSelectedIds: string[] = [];
      mutateVault((prev) => ({
        ...prev,
        messages: {
          ...prev.messages,
          [contactId]: (prev.messages[contactId] || []).map((m) => {
            if (m.id !== messageId || !m.poll) return m;
            const allowMultiple = m.poll.allowMultiple;
            const options = m.poll.options.map((opt) => {
              const hasMe = opt.voterIds.includes('me');
              if (opt.id === optionId) {
                return {
                  ...opt,
                  voterIds: hasMe ? opt.voterIds.filter((v) => v !== 'me') : [...opt.voterIds, 'me'],
                };
              }
              if (!allowMultiple && hasMe) {
                return { ...opt, voterIds: opt.voterIds.filter((v) => v !== 'me') };
              }
              return opt;
            });
            nextSelectedIds = options.filter((o) => o.voterIds.includes('me')).map((o) => o.id);
            return { ...m, poll: { ...m.poll, options } };
          }),
        },
      }));
      if (contact) {
        void sendWireControl(contact, {
          wireAction: 'poll-vote',
          targetMessageId: messageId,
          pollOptionIds: nextSelectedIds,
        });
      }
    },
    [mutateVault, resolveContactById, sendWireControl]
  );

  // Send Encrypted Location Card
  const handleSendLocation = useCallback(
    (contactId: string, location: LocationData) => {
      const currentVault = vaultDataRef.current;
      if (!currentVault) return;
      const contact = resolveContactById(currentVault, contactId);
      if (!contact) return;
      const now = Date.now();
      const msg: ChatMessage = {
        id: `loc-${crypto.randomUUID()}`,
        chatId: contactId,
        sender: 'me',
        type: 'location',
        text: location.label || `${location.latitude.toFixed(5)}, ${location.longitude.toFixed(5)}`,
        timestamp: now,
        status: contact.isSelfNotes ? 'read' : 'queued',
        reactions: {},
        location,
        expiresAt: contact.disappearingTimerSec
          ? now + contact.disappearingTimerSec * 1000
          : undefined,
      };
      mutateVault((prev) => ({
        ...prev,
        messages: {
          ...prev.messages,
          [contactId]: [...(prev.messages[contactId] || []), msg],
        },
      }));
      void transmitMessage(contact, msg);
    },
    [mutateVault, resolveContactById, transmitMessage]
  );

  // Send Contact Card
  const handleSendContactCard = useCallback(
    (contactId: string, shared: Contact) => {
      const currentVault = vaultDataRef.current;
      if (!currentVault) return;
      const contact = resolveContactById(currentVault, contactId);
      if (!contact) return;
      const card: ContactCardData = {
        displayName: shared.displayName,
        handle: shared.handle,
        rendezvousId: shared.rendezvousId,
        fingerprint: shared.fingerprint,
        avatarUrl: shared.avatarUrl,
        initials: shared.initials,
        accentTone: shared.accentTone,
      };
      const now = Date.now();
      const msg: ChatMessage = {
        id: `ccard-${crypto.randomUUID()}`,
        chatId: contactId,
        sender: 'me',
        type: 'contact-card',
        text: shared.displayName,
        timestamp: now,
        status: contact.isSelfNotes ? 'read' : 'queued',
        reactions: {},
        contactCard: card,
        expiresAt: contact.disappearingTimerSec
          ? now + contact.disappearingTimerSec * 1000
          : undefined,
      };
      mutateVault((prev) => ({
        ...prev,
        messages: {
          ...prev.messages,
          [contactId]: [...(prev.messages[contactId] || []), msg],
        },
      }));
      void transmitMessage(contact, msg);
    },
    [mutateVault, resolveContactById, transmitMessage]
  );

  // Send Circular Round Video Note
  const handleSendVideoNote = useCallback(
    async (contactId: string, blob: Blob, durationSec: number, posterDataUrl?: string) => {
      const currentVault = vaultDataRef.current;
      if (!currentVault) return;
      const contact = resolveContactById(currentVault, contactId);
      if (!contact) return;
      const msgId = `vnote-${crypto.randomUUID()}`;
      const localId = `vnote_${msgId}`;
      const dataUrl = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.readAsDataURL(blob);
      });
      await putLocalMediaRecord(localId, dataUrl);
      const now = Date.now();
      const msg: ChatMessage = {
        id: msgId,
        chatId: contactId,
        sender: 'me',
        type: 'video-note',
        text: '',
        timestamp: now,
        status: contact.isSelfNotes ? 'read' : 'queued',
        reactions: {},
        expiresAt: contact.disappearingTimerSec
          ? now + contact.disappearingTimerSec * 1000
          : undefined,
        videoNote: {
          durationSec,
          localMediaId: localId,
          mimeType: blob.type || 'video/webm',
          posterDataUrl,
        },
      };
      mutateVault((prev) => ({
        ...prev,
        messages: {
          ...prev.messages,
          [contactId]: [...(prev.messages[contactId] || []), msg],
        },
      }));
      if (!contact.isSelfNotes) {
        void transmitMessage(contact, msg, {
          videoNote: {
            durationSec,
            videoDataUrl: dataUrl,
            mimeType: blob.type || 'video/webm',
            posterDataUrl,
          },
        });
      }
    },
    [mutateVault, resolveContactById, transmitMessage]
  );

  // Mark View-Once media as opened & burn media locally + notify sender
  const handleMarkViewOnceOpened = useCallback(
    (contactId: string, messageId: string) => {
      const currentVault = vaultDataRef.current;
      if (!currentVault) return;
      const contact = resolveContactById(currentVault, contactId);
      mutateVault((prev) => ({
        ...prev,
        messages: {
          ...prev.messages,
          [contactId]: (prev.messages[contactId] || []).map((m) =>
            m.id === messageId
              ? {
                  ...m,
                  viewOnceOpened: true,
                  attachment: m.attachment
                    ? {
                        ...m.attachment,
                        lightDataUrl: undefined,
                        microPreviewDataUrl: undefined,
                        localMediaId: undefined,
                      }
                    : undefined,
                }
              : m
          ),
        },
      }));
      if (contact && !contact.isSelfNotes) {
        void sendWireControl(contact, {
          wireAction: 'view-once-opened',
          targetMessageId: messageId,
        });
      }
    },
    [mutateVault, resolveContactById, sendWireControl]
  );

  // Per-Chat Disappearing Messages Timer (synced E2E)
  const handleSetDisappearingTimer = useCallback(
    (contactId: string, timerSec: DisappearingTimerSec) => {
      const currentVault = vaultDataRef.current;
      if (!currentVault) return;
      const contact = resolveContactById(currentVault, contactId);
      mutateVault((prev) => ({
        ...prev,
        contacts: prev.contacts.map((c) =>
          c.id === contactId ? { ...c, disappearingTimerSec: timerSec } : c
        ),
      }));
      if (contact && !contact.isSelfNotes) {
        void sendWireControl(contact, {
          wireAction: 'disappearing-timer',
          disappearingTimerSec: timerSec,
        });
      }
      notify(timerSec > 0 ? 'Disappearing messages enabled.' : 'Disappearing messages turned off.');
    },
    [mutateVault, notify, resolveContactById, sendWireControl]
  );

  // Per-Chat Wallpaper & Global Chat Font Size
  const handleSetChatWallpaper = useCallback(
    (contactId: string, wallpaper: ChatWallpaperId, customUrl?: string) => {
      mutateVault((prev) => {
        if (contactId === SAVED_MESSAGES_CONTACT_ID) {
          return {
            ...prev,
            settings: { ...prev.settings, defaultChatWallpaper: wallpaper },
          };
        }
        return {
          ...prev,
          contacts: prev.contacts.map((c) =>
            c.id === contactId
              ? {
                  ...c,
                  chatWallpaper: wallpaper,
                  customWallpaperUrl: wallpaper === 'custom' ? customUrl || c.customWallpaperUrl : undefined,
                }
              : c
          ),
        };
      });
    },
    [mutateVault]
  );

  const handleSetChatFontSize = useCallback(
    (size: ChatFontSize) => {
      mutateVault((prev) => ({
        ...prev,
        settings: { ...prev.settings, chatFontSize: size },
      }));
    },
    [mutateVault]
  );

  // Save Voice Note Transcript locally
  const handleSaveVoiceTranscript = useCallback(
    (contactId: string, messageId: string, transcript: string) => {
      mutateVault((prev) => ({
        ...prev,
        messages: {
          ...prev.messages,
          [contactId]: (prev.messages[contactId] || []).map((m) =>
            m.id === messageId && m.voiceNote
              ? { ...m, voiceNote: { ...m.voiceNote, transcript } }
              : m
          ),
        },
      }));
    },
    [mutateVault]
  );

  // Schedule Message & Cancel Scheduled Message
  const handleScheduleMessage = useCallback(
    (contactId: string, text: string, scheduledFor: number, replyTo?: ReplyRef, silent?: boolean) => {
      const cleaned = text.trim();
      if (!cleaned) return;
      const item: ScheduledMessageItem = {
        id: `sched-${crypto.randomUUID()}`,
        contactId,
        text: cleaned,
        scheduledFor,
        replyTo,
        silent,
        createdAt: Date.now(),
      };
      mutateVault((prev) => ({
        ...prev,
        scheduledMessages: [...(prev.scheduledMessages || []), item],
      }));
      notify(
        `Scheduled for ${new Date(scheduledFor).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
        })}.`
      );
    },
    [mutateVault, notify]
  );

  const handleCancelScheduledMessage = useCallback(
    (scheduledId: string) => {
      mutateVault((prev) => ({
        ...prev,
        scheduledMessages: (prev.scheduledMessages || []).filter((s) => s.id !== scheduledId),
      }));
      notify('Scheduled message canceled.');
    },
    [mutateVault, notify]
  );

  // Add Contact directly from a shared Contact Card
  const handleAddContactFromCard = useCallback(
    (card: ContactCardData) => {
      const current = vaultDataRef.current;
      if (!current) return;
      const existing = current.contacts.find((c) => c.rendezvousId === card.rendezvousId);
      if (existing) {
        setOpenChatId(existing.id);
        return;
      }
      const newContact: Contact = {
        id: `peer-${card.rendezvousId.slice(0, 10)}`,
        displayName: card.displayName,
        handle: card.handle,
        rendezvousId: card.rendezvousId,
        avatarUrl: card.avatarUrl,
        initials: card.initials || card.displayName.slice(0, 2).toUpperCase(),
        accentTone: card.accentTone || 'from-cyan-500 to-indigo-500',
        fingerprint: card.fingerprint || '',
        favorite: false,
        isOnline: false,
        unreadCount: 0,
      };
      mutateVault((prev) => ({
        ...prev,
        contacts: [newContact, ...prev.contacts],
        messages: { ...prev.messages, [newContact.id]: prev.messages[newContact.id] || [] },
      }));
      void sendMutualContactAdd(current.identity, card.rendezvousId, undefined, false);
      setOpenChatId(newContact.id);
      notify(`Added ${card.displayName}.`);
    },
    [mutateVault, notify, sendMutualContactAdd]
  );

  // Background sweeper: expire Disappearing Messages + dispatch due Scheduled Messages
  useEffect(() => {
    if (!vaultData || isLocked) return;
    const timer = window.setInterval(() => {
      const current = vaultDataRef.current;
      if (!current) return;
      const now = Date.now();

      // 1. Expire disappearing messages
      let hasExpired = false;
      for (const list of Object.values(current.messages)) {
        if (list.some((m) => m.expiresAt && m.expiresAt <= now)) {
          hasExpired = true;
          break;
        }
      }
      if (hasExpired) {
        mutateVault((prev) => {
          const nextMsgs: Record<string, ChatMessage[]> = {};
          for (const [cid, list] of Object.entries(prev.messages)) {
            nextMsgs[cid] = list.filter((m) => !m.expiresAt || m.expiresAt > now);
          }
          return { ...prev, messages: nextMsgs };
        });
      }

      // 2. Dispatch due scheduled messages
      const due = (current.scheduledMessages || []).filter((s) => s.scheduledFor <= now);
      if (due.length > 0) {
        const dueIds = new Set(due.map((d) => d.id));
        mutateVault((prev) => ({
          ...prev,
          scheduledMessages: (prev.scheduledMessages || []).filter((s) => !dueIds.has(s.id)),
        }));
        due.forEach((item) => {
          handleSendText(item.contactId, item.text, item.replyTo, { silent: item.silent });
        });
      }
    }, 5000);
    return () => window.clearInterval(timer);
  }, [vaultData?.identity.rendezvousId, isLocked, mutateVault, handleSendText]);

  const handleSendPingTap = useCallback(
    (contactId: string, kind: PingKind) => {
      const current = vaultDataRef.current;
      if (!current) return;
      const contact = current.contacts.find((c) => c.id === contactId);
      if (!contact) return;

      transportClient.sendPingTap({
        targetRendezvousId: contact.rendezvousId,
        senderDisplayName: current.identity.displayName,
        kind,
      });
      hapticTick([14, 30, 14]);
      const label =
        kind === 'thinking'
          ? `Sent Thinking of You ✨`
          : kind === 'tap'
            ? `Tapped ${getContactDisplayName(contact)} 👋`
            : `Pinged ${getContactDisplayName(contact)} ⚡`;
      setPingRippleByChat({
        [contactId]: {
          tick: Date.now(),
          label,
        },
      });
      if (pingClearTimerRef.current) clearTimeout(pingClearTimerRef.current);
      pingClearTimerRef.current = setTimeout(() => {
        setPingRippleByChat({});
      }, 1400);
      notify(label, 3000);
    },
    [notify]
  );

  // Unsend own message for everyone (dispatched after ChatDetailScreen's undo grace window)
  const handleUnsendMessage = useCallback(
    (contactId: string, messageId: string) => {
      const current = vaultDataRef.current;
      const contact = current?.contacts.find((c) => c.id === contactId);
      if (contact) {
        transportClient.sendMessageUnsend(contact.rendezvousId, messageId);
      }
      mutateVault((prev) => ({
        ...prev,
        contacts: prev.contacts.map((c) =>
          c.id === contactId && c.pinnedMessageIds?.includes(messageId)
            ? { ...c, pinnedMessageIds: c.pinnedMessageIds.filter((id) => id !== messageId) }
            : c
        ),
        messages: {
          ...prev.messages,
          [contactId]: (prev.messages[contactId] || []).filter((m) => m.id !== messageId),
        },
      }));
    },
    [mutateVault]
  );

  // Restore a locally deleted or pending-unsend message when user taps Undo
  const handleRestoreMessage = useCallback(
    (contactId: string, message: ChatMessage) => {
      mutateVault((prev) => {
        const list = prev.messages[contactId] || [];
        if (list.some((m) => m.id === message.id)) return prev;
        const next = [...list, message].sort((a, b) => a.timestamp - b.timestamp);
        return {
          ...prev,
          messages: {
            ...prev.messages,
            [contactId]: next,
          },
        };
      });
    },
    [mutateVault]
  );

  const handleSketchOpen = useCallback((contactId: string) => {
    const contact = vaultDataRef.current?.contacts.find((c) => c.id === contactId);
    if (contact && contact.isOnline) {
      transportClient.sendSketchEvent(contact.rendezvousId, { action: 'open' });
    }
  }, []);

  const handleSketchClose = useCallback((contactId: string) => {
    setPeerInSketchByChat((prev) => ({ ...prev, [contactId]: false }));
    const contact = vaultDataRef.current?.contacts.find((c) => c.id === contactId);
    if (contact) {
      transportClient.sendSketchEvent(contact.rendezvousId, { action: 'close' });
    }
  }, []);

  const handleSketchAddStroke = useCallback((contactId: string, stroke: SketchStroke) => {
    setSketchStrokesByChat((prev) => {
      const list = prev[contactId] || [];
      const idx = list.findIndex((s) => s.id === stroke.id);
      if (idx >= 0) {
        const updated = [...list];
        updated[idx] = stroke;
        return { ...prev, [contactId]: updated };
      }
      return { ...prev, [contactId]: [...list, stroke] };
    });
    const contact = vaultDataRef.current?.contacts.find((c) => c.id === contactId);
    if (contact) {
      transportClient.sendSketchEvent(contact.rendezvousId, { action: 'stroke', stroke });
    }
  }, []);

  const handleSketchUndo = useCallback((contactId: string) => {
    let removedId: string | undefined;
    setSketchStrokesByChat((prev) => {
      const list = prev[contactId] || [];
      if (list.length === 0) return prev;
      removedId = list[list.length - 1]?.id;
      return { ...prev, [contactId]: list.slice(0, -1) };
    });
    const contact = vaultDataRef.current?.contacts.find((c) => c.id === contactId);
    if (contact) {
      transportClient.sendSketchEvent(contact.rendezvousId, { action: 'undo', strokeId: removedId });
    }
  }, []);

  const handleSketchClear = useCallback((contactId: string) => {
    setSketchStrokesByChat((prev) => ({ ...prev, [contactId]: [] }));
    const contact = vaultDataRef.current?.contacts.find((c) => c.id === contactId);
    if (contact) {
      transportClient.sendSketchEvent(contact.rendezvousId, { action: 'clear' });
    }
  }, []);

  const handleSendSketchSnapshot = useCallback(
    (contactId: string, dataUrl: string) => {
      const current = vaultDataRef.current;
      if (!current) return;
      const contact = resolveContactById(current, contactId);
      if (!contact) return;

      const msg: ChatMessage = {
        id: `sketch-${crypto.randomUUID()}`,
        chatId: contactId,
        sender: 'me',
        type: 'sketch',
        text: 'Sketch',
        timestamp: Date.now(),
        status: contact.isSelfNotes ? 'read' : 'queued',
        reactions: {},
        attachment: {
          fileName: 'sketch.png',
          mimeType: 'image/png',
          fileSizeBytes: Math.round((dataUrl.length * 3) / 4),
          lightDataUrl: dataUrl,
          lightBytes: Math.round((dataUrl.length * 3) / 4),
        },
      };

      mutateVault((prev) => ({
        ...prev,
        messages: {
          ...prev.messages,
          [contactId]: [...(prev.messages[contactId] || []), msg],
        },
      }));
      void transmitMessage(contact, msg);
      notify('Sketch sent.');
    },
    [mutateVault, notify, resolveContactById, transmitMessage]
  );

  const handleSendSticker = useCallback(
    (contactId: string, dataUrl: string, label?: string) => {
      const current = vaultDataRef.current;
      if (!current) return;
      const contact = resolveContactById(current, contactId);
      if (!contact) return;

      const msg: ChatMessage = {
        id: `stk-${crypto.randomUUID()}`,
        chatId: contactId,
        sender: 'me',
        type: 'sticker',
        text: label || 'Sticker',
        timestamp: Date.now(),
        status: contact.isSelfNotes ? 'read' : 'queued',
        reactions: {},
        attachment: {
          fileName: `${label || 'sticker'}.png`,
          mimeType: 'image/png',
          fileSizeBytes: Math.round((dataUrl.length * 3) / 4),
          stickerDataUrl: dataUrl,
          lightBytes: Math.round((dataUrl.length * 3) / 4),
        },
      };

      mutateVault((prev) => ({
        ...prev,
        messages: {
          ...prev.messages,
          [contactId]: [...(prev.messages[contactId] || []), msg],
        },
      }));
      void transmitMessage(contact, msg);
    },
    [mutateVault, resolveContactById, transmitMessage]
  );

  const handleSendGif = useCallback(
    (contactId: string, gifUrl: string, title: string) => {
      const current = vaultDataRef.current;
      if (!current) return;
      const contact = resolveContactById(current, contactId);
      if (!contact) return;

      const msg: ChatMessage = {
        id: `gif-${crypto.randomUUID()}`,
        chatId: contactId,
        sender: 'me',
        type: 'gif',
        text: title || 'GIF',
        timestamp: Date.now(),
        status: contact.isSelfNotes ? 'read' : 'queued',
        reactions: {},
        attachment: {
          fileName: 'animation.gif',
          mimeType: 'image/gif',
          fileSizeBytes: 0,
          lightBytes: 0,
          gifUrl,
        },
      };

      mutateVault((prev) => ({
        ...prev,
        messages: {
          ...prev.messages,
          [contactId]: [...(prev.messages[contactId] || []), msg],
        },
      }));
      void transmitMessage(contact, msg);
    },
    [mutateVault, resolveContactById, transmitMessage]
  );

  const handleShareCustomPack = useCallback(
    (contactId: string) => {
      const current = vaultDataRef.current;
      if (!current) return;
      const contact = current.contacts.find((c) => c.id === contactId);
      if (!contact) return;
      const custom = current.customStickers || [];
      if (custom.length === 0) {
        notify('Create at least one custom sticker first.');
        return;
      }

      const sharedPack: StickerPack = {
        id: `custom-pack-${current.identity.rendezvousId.slice(0, 8)}-${Date.now()}`,
        name: `${current.identity.displayName}'s Stickers`,
        author: current.identity.displayName,
        stickers: custom.slice(0, 12).map((s) => ({
          id: s.id,
          label: s.label || 'Sticker',
          dataUrl: s.dataUrl,
        })),
        installedAt: Date.now(),
      };

      const msg: ChatMessage = {
        id: `pack-${crypto.randomUUID()}`,
        chatId: contactId,
        sender: 'me',
        type: 'sticker',
        text: `Shared sticker pack: ${sharedPack.name}`,
        timestamp: Date.now(),
        status: 'queued',
        reactions: {},
        attachment: {
          fileName: `${sharedPack.name}.pack`,
          mimeType: 'application/json',
          fileSizeBytes: 0,
          lightBytes: 0,
          sharedPack,
        },
      };

      mutateVault((prev) => ({
        ...prev,
        messages: {
          ...prev.messages,
          [contactId]: [...(prev.messages[contactId] || []), msg],
        },
      }));
      void transmitMessage(contact, msg);
      notify(`Shared "${sharedPack.name}" with ${getContactDisplayName(contact)}.`);
    },
    [mutateVault, notify, transmitMessage]
  );

  const handleSaveCustomSticker = useCallback(
    (dataUrl: string, label?: string) => {
      const sticker: CustomSticker = {
        id: `cstk-${crypto.randomUUID()}`,
        dataUrl,
        label: label || 'Sticker',
        createdAt: Date.now(),
      };
      mutateVault((prev) => ({
        ...prev,
        customStickers: [sticker, ...(prev.customStickers || [])].slice(0, 48),
      }));
      notify('Saved to My Stickers.');
    },
    [mutateVault, notify]
  );

  const handleDeleteCustomSticker = useCallback(
    (id: string) => {
      mutateVault((prev) => ({
        ...prev,
        customStickers: (prev.customStickers || []).filter((s) => s.id !== id),
      }));
      notify('Sticker removed.');
    },
    [mutateVault, notify]
  );

  const handleInstallStickerPack = useCallback(
    (pack: StickerPack) => {
      mutateVault((prev) => {
        const existing = prev.installedStickerPacks || [];
        if (existing.some((p) => p.id === pack.id)) return prev;
        return {
          ...prev,
          installedStickerPacks: [{ ...pack, installedAt: Date.now() }, ...existing],
        };
      });
      notify(`Installed "${pack.name}" for offline use.`);
    },
    [mutateVault, notify]
  );

  const handleRemoveStickerPack = useCallback(
    (packId: string) => {
      mutateVault((prev) => ({
        ...prev,
        installedStickerPacks: (prev.installedStickerPacks || []).filter((p) => p.id !== packId),
      }));
      notify('Sticker pack removed.');
    },
    [mutateVault, notify]
  );

  const handleRecordRecentEmoji = useCallback(
    (emoji: string) => {
      mutateVault((prev) => ({
        ...prev,
        recentEmojis: [emoji, ...(prev.recentEmojis || []).filter((e) => e !== emoji)].slice(0, 24),
      }));
    },
    [mutateVault]
  );

  const handleEmitWatchSync = useCallback((contactId: string, event: WatchTogetherEvent) => {
    const contact = vaultDataRef.current?.contacts.find((c) => c.id === contactId);
    if (contact) {
      transportClient.sendWatchSync(contact.rendezvousId, event);
    }
  }, []);

  // Unlock Handlers (Real Hardware BiometricPrompt + Android Keystore / Strict WebAuthn + PIN/Passphrase + Decoy Vault)
  const handleUnlockWithPin = async (pin: string) => {
    if (!vaultEnvelope) throw new Error('No account found');
    const { rawDek, vaultData: unlocked, isDecoy } = await unlockEncryptedVault(pin, vaultEnvelope);
    dekRef.current = rawDek;
    sessionPinRef.current = pin;
    isDecoySessionRef.current = Boolean(isDecoy);
    if (!isDecoy) {
      fingerprintPinCacheRef.current = pin;
    }
    setVaultData(dedupeVaultData(unlocked));
    setIsLocked(false);
    void refreshSecurityCapabilities();
    hapticTick(12);
  };

  const handleFingerprintUnlock = async (): Promise<{
    ok: boolean;
    userCanceled?: boolean;
    error?: string;
  }> => {
    if (!vaultEnvelope) {
      return { ok: false, error: 'No account found.' };
    }

    const preferredType = vaultEnvelope.biometricPreference || 'auto';
    const res = await authenticateNativeOrPlatformBiometric({
      credentialIdB64: vaultEnvelope.webAuthnCredentialId,
      preferredType,
      allowDeviceFallback: true,
    });

    if (!res.ok) {
      return {
        ok: false,
        userCanceled: res.userCanceled,
        error: res.error,
      };
    }

    // Native Android path: Android Keystore unsealed the vault PIN ONLY after real hardware auth passed
    const pinToUse = res.unsealedPin || fingerprintPinCacheRef.current;
    if (!pinToUse) {
      return {
        ok: false,
        error: 'Enter your 6-digit Shush PIN once to re-link device security.',
      };
    }

    try {
      await handleUnlockWithPin(pinToUse);
      return { ok: true };
    } catch {
      // Stored Keystore secret no longer matches vault PIN — clear stale key cleanly
      clearDeviceBiometricKey();
      void refreshSecurityCapabilities();
      return {
        ok: false,
        error: 'PIN changed. Unlock with your 6-digit PIN once to refresh biometrics.',
      };
    }
  };

  const handleWipeVault = async () => {
    zeroizeBytes(dekRef.current);
    dekRef.current = null;
    clearEphemeralChatKeys();
    clearDeviceBiometricKey();
    sessionPinRef.current = '';
    fingerprintPinCacheRef.current = '';
    teardownCallMedia();
    setActiveCall(null);
    transportClient.disconnect();
    getShushAndroidBridge()?.stopKeepAliveService?.();
    await clearLocalVaultStorage();
    setVaultEnvelope(null);
    setVaultData(null);
    setOpenChatId(null);
    setIsLocked(false);
    void refreshSecurityCapabilities();
    notify('Shush reset.');
  };

  const totalUnread = useMemo(
    () =>
      (vaultData?.contacts || [])
        .filter((c) => !c.archived && !c.locked)
        .reduce((sum, c) => sum + (c.unreadCount || (c.markedUnread ? 1 : 0)), 0),
    [vaultData?.contacts]
  );

  const missedCallsCount = useMemo(
    () =>
      (vaultData?.calls || []).filter(
        (c) => c.direction === 'missed' && Date.now() - c.timestamp < 24 * 60 * 60 * 1000
      ).length,
    [vaultData?.calls]
  );

  const unseenMomentOwnerIds = useMemo(() => {
    const now = Date.now();
    const set = new Set<string>();
    for (const m of vaultData?.moments || []) {
      if (m.ownerId !== 'me' && !m.seenByMe && m.expiresAt > now) {
        set.add(m.ownerId);
      }
    }
    return set;
  }, [vaultData?.moments]);

  const savedMessagesContact = useMemo<Contact | null>(() => {
    if (!vaultData) return null;
    return resolveContactById(vaultData, SAVED_MESSAGES_CONTACT_ID);
  }, [resolveContactById, vaultData]);

  const activeContact = useMemo(() => {
    if (!openChatId || !vaultData) return null;
    if (openChatId === SAVED_MESSAGES_CONTACT_ID) return savedMessagesContact;
    return vaultData.contacts.find((c) => c.id === openChatId) || null;
  }, [openChatId, savedMessagesContact, vaultData]);

  const activeCallContact = useMemo(
    () =>
      activeCall && vaultData
        ? vaultData.contacts.find((c) => c.id === activeCall.contactId) || null
        : null,
    [activeCall, vaultData]
  );

  const navItems: { id: TabId; label: string; icon: React.FC<ShushIconProps> }[] = [
    { id: 'chats', label: 'Chats', icon: ShushChatsIcon },
    { id: 'calls', label: 'Calls', icon: ShushCallsIcon },
    { id: 'moments', label: 'Moments', icon: ShushMomentsIcon },
    { id: 'settings', label: 'Settings', icon: ShushSettingsIcon },
  ];

  useEffect(() => {
    const syncViewportHeight = () => {
      const vv = window.visualViewport;
      const h = vv ? vv.height : window.innerHeight;
      document.documentElement.style.setProperty('--shush-app-height', `${Math.round(h)}px`);
    };
    syncViewportHeight();
    window.visualViewport?.addEventListener('resize', syncViewportHeight);
    window.visualViewport?.addEventListener('scroll', syncViewportHeight);
    window.addEventListener('resize', syncViewportHeight);
    return () => {
      window.visualViewport?.removeEventListener('resize', syncViewportHeight);
      window.visualViewport?.removeEventListener('scroll', syncViewportHeight);
      window.removeEventListener('resize', syncViewportHeight);
    };
  }, []);

  return (
    <div
      style={{ height: 'var(--shush-app-height, 100dvh)' }}
      className="w-full bg-[var(--shush-outer)] flex items-center justify-center sm:p-4 overflow-hidden"
    >
      <div
        ref={phoneStageRef}
        className="relative w-full h-full sm:w-[412px] sm:h-[min(864px,95dvh)] sm:rounded-[34px] sm:border sm:border-white/10 sm:shadow-[0_28px_80px_rgba(0,0,0,0.6)] bg-[var(--shush-bg)] text-[var(--shush-fg)] flex flex-col overflow-hidden"
      >
        {!vaultEnvelope ? (
          <OnboardingFlow
            onComplete={({ vaultData: created, rawDek, pin }) => {
              dekRef.current = rawDek;
              sessionPinRef.current = pin;
              fingerprintPinCacheRef.current = pin;
              setVaultEnvelope(loadWrappedVaultEnvelope());
              setVaultData(dedupeVaultData(created));
              setIsLocked(false);
              void refreshSecurityCapabilities();
              notify('Welcome to Shush.');
            }}
            onNotify={notify}
            onSecureCopy={handleSecureCopy}
          />
        ) : (
          <>
            {vaultData && (
              <div
                className={`flex flex-col h-full ${
                  isLocked || privacyBlurred
                    ? 'blur-xl scale-[0.98] pointer-events-none select-none'
                    : ''
                } transition-all duration-200`}
              >
                <main className="flex-1 min-h-0 relative overflow-hidden">
                  <AnimatePresence mode="wait">
                    {openChatId && activeContact ? (
                      <ChatDetailScreen
                        key={`chat-${activeContact.id}`}
                        contact={activeContact}
                        contacts={vaultData.contacts}
                        messages={vaultData.messages[activeContact.id] || []}
                        initialUnreadCount={entryUnreadByChat[activeContact.id] || 0}
                        isOnline={isOnline}
                        mediaDownloadPreference={vaultData.settings.mediaDownloadPreference}
                        showActiveStatus={vaultData.settings.showActiveStatus}
                        showLastSeen={vaultData.settings.showLastSeen}
                        bandwidthSaver={powerNet.effectiveBandwidthSaver}
                        recentEmojis={vaultData.recentEmojis || []}
                        customStickers={vaultData.customStickers || []}
                        installedStickerPacks={vaultData.installedStickerPacks || []}
                        pingRippleTick={pingRippleByChat[activeContact.id]?.tick || 0}
                        pingRippleLabel={pingRippleByChat[activeContact.id]?.label || ''}
                        sketchStrokes={sketchStrokesByChat[activeContact.id] || []}
                        autoOpenSketchTick={autoOpenSketchTickByChat[activeContact.id] || 0}
                        isPeerInSketch={Boolean(peerInSketchByChat[activeContact.id])}
                        remoteWatchEvent={watchEventByChat[activeContact.id] || null}
                        onUpdateMediaPreference={(pref) =>
                          mutateVault((prev) => ({
                            ...prev,
                            settings: { ...prev.settings, mediaDownloadPreference: pref },
                          }))
                        }
                        onBack={() => {
                          if (peerInSketchByChat[activeContact.id]) {
                            handleSketchClose(activeContact.id);
                          }
                          setOpenChatId(null);
                        }}
                        onPrewarmPeer={handlePrewarmPeer}
                        onTypingChange={handleTypingChange}
                        onSendText={handleSendText}
                        onSendVoice={(cid, dur, wf, url, transcript) =>
                          void handleSendVoice(cid, dur, wf, url, transcript)
                        }
                        onSendPhoto={(cid, payload) => void handleSendPhoto(cid, payload)}
                        onSendFile={(cid, payload) => void handleSendFile(cid, payload)}
                        onEditMessage={handleEditMessage}
                        onToggleStarMessage={handleToggleStarMessage}
                        onSendPoll={handleSendPoll}
                        onVotePoll={handleVotePoll}
                        onSendLocation={handleSendLocation}
                        onSendContactCard={handleSendContactCard}
                        onSendVideoNote={(cid, blob, dur, poster) =>
                          void handleSendVideoNote(cid, blob, dur, poster)
                        }
                        onMarkViewOnceOpened={handleMarkViewOnceOpened}
                        onSetDisappearingTimer={handleSetDisappearingTimer}
                        onSetChatWallpaper={handleSetChatWallpaper}
                        chatFontSize={vaultData.settings.chatFontSize || 'md'}
                        defaultChatWallpaper={vaultData.settings.defaultChatWallpaper || 'none'}
                        onSetChatFontSize={handleSetChatFontSize}
                        scheduledMessages={(vaultData.scheduledMessages || []).filter(
                          (s) => s.contactId === activeContact.id
                        )}
                        onScheduleMessage={handleScheduleMessage}
                        onCancelScheduledMessage={handleCancelScheduledMessage}
                        onSaveVoiceTranscript={handleSaveVoiceTranscript}
                        onAddContactFromCard={handleAddContactFromCard}
                        onSendSticker={handleSendSticker}
                        onSendGif={handleSendGif}
                        onSendSketchSnapshot={handleSendSketchSnapshot}
                        onShareCustomPack={handleShareCustomPack}
                        onSaveCustomSticker={handleSaveCustomSticker}
                        onDeleteCustomSticker={handleDeleteCustomSticker}
                        onInstallStickerPack={handleInstallStickerPack}
                        onRemoveStickerPack={handleRemoveStickerPack}
                        onRecordRecentEmoji={handleRecordRecentEmoji}
                        onSendPingTap={handleSendPingTap}
                        onSketchOpen={handleSketchOpen}
                        onSketchClose={handleSketchClose}
                        onSketchAddStroke={handleSketchAddStroke}
                        onSketchUndo={handleSketchUndo}
                        onSketchClear={handleSketchClear}
                        onEmitWatchSync={handleEmitWatchSync}
                        onTogglePinMessage={handleTogglePinMessage}
                        onSetChatTheme={handleSetChatTheme}
                        onSaveNickname={handleSaveNickname}
                        onUpgradePhotoToHd={handleUpgradePhotoToHd}
                        onDownloadFileAttachment={handleDownloadFileAttachment}
                        onRetryVoiceDownload={handleRetryVoiceDownload}
                        onPauseP2PTransfer={(tid) => p2pFileEngine.pauseTransfer(tid)}
                        onResumeP2PTransfer={(tid) => p2pFileEngine.resumeTransfer(tid)}
                        onCancelP2PTransfer={(tid) => p2pFileEngine.cancelTransfer(tid)}
                        onMarkAttachmentSaved={handleMarkAttachmentSaved}
                        onRemoveLocalAttachmentCopy={(cid, mid) =>
                          void handleRemoveLocalAttachmentCopy(cid, mid)
                        }
                        onToggleReaction={(cid, mid, emoji) =>
                          mutateVault((prev) => ({
                            ...prev,
                            messages: {
                              ...prev.messages,
                              [cid]: (prev.messages[cid] || []).map((m) => {
                                if (m.id !== mid) return m;
                                const curr = m.reactions[emoji] || [];
                                const next = curr.includes('me')
                                  ? curr.filter((u) => u !== 'me')
                                  : [...curr, 'me'];
                                return { ...m, reactions: { ...m.reactions, [emoji]: next } };
                              }),
                            },
                          }))
                        }
                        onDeleteMessage={(cid, mid) => {
                          mutateVault((prev) => ({
                            ...prev,
                            contacts: prev.contacts.map((c) =>
                              c.id === cid && c.pinnedMessageIds?.includes(mid)
                                ? {
                                    ...c,
                                    pinnedMessageIds: c.pinnedMessageIds.filter((id) => id !== mid),
                                  }
                                : c
                            ),
                            messages: {
                              ...prev.messages,
                              [cid]: (prev.messages[cid] || []).filter((m) => m.id !== mid),
                            },
                          }));
                        }}
                        onUnsendMessage={handleUnsendMessage}
                        onRestoreMessage={handleRestoreMessage}
                        onClearConversation={handleClearConversation}
                        onBlockContact={handleBlockContact}
                        onRemoveContact={handleRemoveContact}
                        preferredLanguage={
                          vaultData.settings.preferredLanguage || getDefaultPreferredLanguage()
                        }
                        onChangePreferredLanguage={(lang) =>
                          mutateVault((prev) => ({
                            ...prev,
                            settings: { ...prev.settings, preferredLanguage: lang },
                          }))
                        }
                        onForwardMessage={(targetId, message) => {
                          if (message.type === 'gif' && message.attachment?.gifUrl) {
                            handleSendGif(
                              targetId,
                              message.attachment.gifUrl,
                              message.text || 'GIF'
                            );
                          } else if (message.type === 'sticker' && message.attachment?.stickerDataUrl) {
                            handleSendSticker(
                              targetId,
                              message.attachment.stickerDataUrl,
                              message.text || 'Sticker'
                            );
                          } else if (message.type === 'image' && message.attachment) {
                            const localId = message.attachment.localMediaId;
                            void (localId ? getLocalMediaRecord(localId) : Promise.resolve(null)).then(
                              (hd) => {
                                const light = message.attachment?.lightDataUrl || hd || '';
                                if (light) {
                                  void handleSendPhoto(targetId, {
                                    fileName: message.attachment?.fileName || 'photo.jpg',
                                    microPreviewDataUrl:
                                      message.attachment?.microPreviewDataUrl || light,
                                    lightDataUrl: light,
                                    lightBytes: message.attachment?.lightBytes || light.length,
                                    hdDataUrl: hd || light,
                                    hdBytes: message.attachment?.hdBytes || light.length,
                                    caption: message.text || '',
                                  });
                                } else {
                                  handleSendText(targetId, message.text || 'Photo');
                                }
                              }
                            );
                          } else if (message.type === 'file' && message.attachment) {
                            const localId = message.attachment.localMediaId;
                            void (localId ? getLocalMediaBlob(localId) : Promise.resolve(null)).then(
                              (blob) => {
                                if (blob) {
                                  void handleSendFile(targetId, {
                                    fileName: message.attachment?.fileName || 'file',
                                    fileSizeBytes: blob.size || message.attachment?.fileSizeBytes || 0,
                                    mimeType:
                                      message.attachment?.mimeType || blob.type || 'application/octet-stream',
                                    file: blob,
                                  });
                                } else if (message.attachment?.lightDataUrl) {
                                  void handleSendFile(targetId, {
                                    fileName: message.attachment.fileName || 'file',
                                    fileSizeBytes:
                                      message.attachment.fileSizeBytes ||
                                      message.attachment.lightDataUrl.length,
                                    mimeType:
                                      message.attachment.mimeType || 'application/octet-stream',
                                    dataUrl: message.attachment.lightDataUrl,
                                  });
                                } else {
                                  handleSendText(
                                    targetId,
                                    message.attachment?.fileName || 'Forwarded file'
                                  );
                                }
                              }
                            );
                          } else {
                            handleSendText(
                              targetId,
                              message.text || message.attachment?.fileName || 'Forwarded'
                            );
                          }
                          notify('Forwarded.');
                        }}
                        onToggleFavorite={(cid) =>
                          mutateVault((prev) => ({
                            ...prev,
                            contacts: prev.contacts.map((c) =>
                              c.id === cid ? { ...c, favorite: !c.favorite } : c
                            ),
                          }))
                        }
                        onStartCall={handleStartCall}
                        onSecureCopy={handleSecureCopy}
                        onShareInvite={handleShareInvite}
                        onNotify={notify}
                        onBeforeExternalPicker={() => {
                          suppressNextLeaveLockUntilRef.current = Date.now() + 90_000;
                        }}
                        focusMessageId={focusMessageId}
                      />
                    ) : activeTab === 'chats' ? (
                      <ChatListTab
                        key="tab-chats"
                        identity={vaultData.identity}
                        contacts={vaultData.contacts}
                        messages={vaultData.messages}
                        moments={vaultData.moments}
                        folders={vaultData.folders || []}
                        contactRequests={vaultData.contactRequests || []}
                        appLockEnabled={Boolean(vaultData.settings.appLockEnabled)}
                        showActiveNowRail={vaultData.settings.showActiveNowRail !== false}
                        connectionState={connectionState}
                        savedMessagesContactId={SAVED_MESSAGES_CONTACT_ID}
                        scrollSignal={chatsScrollSignal}
                        onOpenChat={handleSelectChat}
                        onOpenAddContact={() => setAddContactOpen(true)}
                        onOpenStarredHub={() => setStarredHubOpen(true)}
                        onOpenContactsDirectory={() => setContactsDirectoryOpen(true)}
                        onLockVault={lockVault}
                        onPromptSetupLock={() => {
                          setActiveTab('settings');
                          notify('Enable App Lock anytime in Settings.');
                        }}
                        onRefreshConnection={() => {
                          transportClient.reconnectNow();
                          notify('Refreshing encrypted relay…');
                        }}
                        onVerifyLockedChatsAccess={handleVerifyLockedChatsAccess}
                        onTogglePinContact={handleTogglePinContact}
                        onToggleArchiveContact={handleToggleArchiveContact}
                        onToggleLockContact={handleToggleLockContact}
                        onMuteContact={handleMuteContact}
                        onSetContactUnread={handleSetContactUnread}
                        onMarkAllRead={handleMarkAllRead}
                        onDeleteContactChat={handleDeleteContactChat}
                        onCreateFolder={handleCreateFolder}
                        onDeleteFolder={handleDeleteFolder}
                        onAssignContactFolders={handleAssignContactFolders}
                        onAcceptContactRequest={(reqId) => void handleAcceptContactRequest(reqId)}
                        onDeleteContactRequest={handleDeleteContactRequest}
                        onBlockContactRequest={handleBlockContactRequest}
                        onPinHomeScreenShortcut={handlePinHomeScreenShortcut}
                      />
                    ) : activeTab === 'calls' ? (
                      <CallsTab
                        key="tab-calls"
                        identity={vaultData.identity}
                        calls={vaultData.calls}
                        contacts={vaultData.contacts}
                        onStartCall={(cid, mode) => void handleStartCall(cid, mode)}
                        onClearCalls={handleClearCalls}
                        onDeleteCallIds={handleDeleteCallIds}
                        onSendQuickReply={(cid, text) => handleSendText(cid, text)}
                        onOpenChat={(cid) => handleSelectChat(cid)}
                        onNotify={notify}
                      />
                    ) : activeTab === 'moments' ? (
                      <MomentsTab
                        key="tab-moments"
                        identity={vaultData.identity}
                        contacts={vaultData.contacts}
                        moments={vaultData.moments}
                        momentMemories={vaultData.momentMemories || []}
                        onPublishMoment={(payload) => void handlePublishMoment(payload)}
                        onMarkMomentSeen={handleMarkMomentSeen}
                        onReactToMoment={handleReactToMoment}
                        onReplyToMoment={(moment, replyText) =>
                          handleReplyToMoment(moment.ownerId, moment, replyText)
                        }
                        onDeleteMoment={handleDeleteOwnMoment}
                        onToggleMuteContactMoments={handleToggleMuteContactMoments}
                        onClearMemory={handleClearMemory}
                        onNotify={notify}
                      />
                    ) : (
                      <VaultSettingsTab
                        key="tab-settings"
                        identity={vaultData.identity}
                        settings={vaultData.settings}
                        vaultData={vaultData}
                        currentPin={sessionPinRef.current}
                        powerNet={powerNet}
                        onUpdateProfile={handleUpdateProfile}
                        onUpdateSettings={(patch: Partial<AppSettings>) =>
                          mutateVault((prev) => ({
                            ...prev,
                            settings: { ...prev.settings, ...patch },
                          }))
                        }
                        onConfigureAppLock={handleConfigureAppLock}
                        onConfigureDecoyPin={handleConfigureDecoyPin}
                        onChangePin={async (newPin, newLockMode) => {
                          if (!dekRef.current || !vaultDataRef.current) return;
                          const mode = newLockMode || vaultDataRef.current.settings.lockMode || 'pin';
                          sessionPinRef.current = newPin;
                          fingerprintPinCacheRef.current = newPin;
                          if (vaultDataRef.current.settings.fingerprintEnabled) {
                            syncNativeBiometricPin(newPin);
                          }
                          const nextVault: VaultData = {
                            ...vaultDataRef.current,
                            settings: {
                              ...vaultDataRef.current.settings,
                              appLockEnabled: true,
                              lockMode: mode,
                            },
                          };
                          const env = await saveEncryptedVault(
                            newPin,
                            dekRef.current,
                            nextVault,
                            undefined,
                            undefined,
                            {
                              lockEnabled: true,
                              lockMode: mode,
                              maxFailedAttempts: nextVault.settings.maxFailedUnlockAttempts || 0,
                            }
                          );
                          setVaultData(nextVault);
                          setVaultEnvelope(env);
                          void refreshSecurityCapabilities();
                          notify(mode === 'passphrase' ? 'Passphrase updated.' : 'PIN updated.');
                        }}
                        onMarkBackedUp={() =>
                          mutateVault((prev) => ({
                            ...prev,
                            identity: { ...prev.identity, hasBackedUp: true },
                          }))
                        }
                        onRestoreBackupData={async (restored) => {
                          if (!dekRef.current || !sessionPinRef.current) return;
                          const normalized = dedupeVaultData(restored);
                          const lockEnabled = Boolean(normalized.settings.appLockEnabled);
                          const env = await saveEncryptedVault(
                            sessionPinRef.current,
                            dekRef.current,
                            normalized,
                            undefined,
                            undefined,
                            {
                              lockEnabled,
                              lockMode: normalized.settings.lockMode || 'pin',
                              autoUnlockSecretB64: lockEnabled ? undefined : sessionPinRef.current,
                              maxFailedAttempts: normalized.settings.maxFailedUnlockAttempts || 0,
                            }
                          );
                          setVaultEnvelope(env);
                          setVaultData(normalized);
                        }}
                        onOpenStarredHub={() => setStarredHubOpen(true)}
                        onOpenStorageManager={() => setStorageManagerOpen(true)}
                        onLockNow={lockVault}
                        onWipeVault={() => void handleWipeVault()}
                        onUnblockContact={handleUnblockContact}
                        onSecureCopy={handleSecureCopy}
                        onShareInvite={handleShareInvite}
                        onNotify={notify}
                      />
                    )}
                  </AnimatePresence>
                </main>

                {!openChatId && (
                  <nav
                    aria-label="Primary navigation"
                    className="shrink-0 min-h-[64px] pt-1.5 pb-[calc(0.55rem+env(safe-area-inset-bottom))] px-2.5 bg-[var(--shush-bg)]/96 backdrop-blur-md border-t border-[var(--shush-border)]/75 grid grid-cols-4 items-center z-30"
                  >
                    {navItems.map((item) => {
                      const Icon = item.icon;
                      const active = activeTab === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            hapticTick(6);
                            if (item.id === 'chats' && activeTab === 'chats') {
                              setChatsScrollSignal((s) => s + 1);
                            } else {
                              setActiveTab(item.id);
                            }
                          }}
                          className="relative min-h-[48px] flex flex-col items-center justify-center gap-1 transition-colors active:scale-95"
                        >
                          <div
                            className={`relative w-14 h-8 rounded-full flex items-center justify-center transition-colors ${
                              active
                                ? 'bg-[var(--shush-accent-soft)] text-[var(--shush-accent)]'
                                : 'text-[var(--shush-muted)] hover:text-[var(--shush-fg)]'
                            }`}
                          >
                            <Icon className="w-[22px] h-[22px]" active={active} />
                            {item.id === 'chats' && totalUnread > 0 && (
                              <span className="absolute -top-0.5 right-1 min-w-[18px] h-[18px] px-1 rounded-full shush-brand-gradient text-[var(--shush-accent-fg)] text-[10px] font-mono font-bold tabular-nums flex items-center justify-center">
                                {totalUnread > 99 ? '99+' : totalUnread}
                              </span>
                            )}
                            {item.id === 'calls' && missedCallsCount > 0 && (
                              <span className="absolute -top-0.5 right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-mono font-bold tabular-nums flex items-center justify-center">
                                {missedCallsCount > 99 ? '99+' : missedCallsCount}
                              </span>
                            )}
                            {item.id === 'moments' && unseenMomentOwnerIds.size > 0 && (
                              <span className="absolute top-1 right-2.5 w-2 h-2 rounded-full bg-[var(--shush-accent)]" />
                            )}
                          </div>
                          <span
                            className={`text-[11px] leading-none tracking-tight ${
                              active
                                ? 'font-semibold text-[var(--shush-fg)]'
                                : 'font-medium text-[var(--shush-muted)]'
                            }`}
                          >
                            {item.label}
                          </span>
                        </button>
                      );
                    })}
                  </nav>
                )}
              </div>
            )}

            <AnimatePresence>
              {(pendingExternalShare || pendingExternalMediaShare) && vaultData && !isLocked && (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="absolute inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end justify-center p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
                  onClick={() => {
                    setPendingExternalShare('');
                    setPendingExternalMediaShare(null);
                  }}
                >
                  <motion.div
                    initial={{ y: 36, opacity: 0 }}
                    animate={{ y: 0, opacity: 1 }}
                    exit={{ y: 36, opacity: 0 }}
                    onClick={(e) => e.stopPropagation()}
                    className="w-full rounded-3xl bg-[var(--shush-surface)] border border-[var(--shush-border)] p-4 shadow-2xl space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <h3 className="text-sm font-semibold text-[var(--shush-fg)]">
                          Share to Shush
                        </h3>
                        <p className="text-[11px] text-[var(--shush-muted)]">
                          Choose Saved Messages or any contact
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setPendingExternalShare('');
                          setPendingExternalMediaShare(null);
                        }}
                        className="w-8 h-8 rounded-full bg-[var(--shush-elevated)] flex items-center justify-center text-[var(--shush-muted)]"
                        aria-label="Cancel share"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    {pendingExternalMediaShare ? (
                      <div className="p-3 rounded-2xl bg-[var(--shush-bg)] border border-[var(--shush-border)] flex items-center gap-3">
                        {pendingExternalMediaShare.mimeType.startsWith('image/') && (
                          <img
                            src={pendingExternalMediaShare.dataUrl}
                            alt={pendingExternalMediaShare.fileName}
                            className="w-12 h-12 rounded-xl object-cover shrink-0"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold truncate">
                            {pendingExternalMediaShare.fileName}
                          </div>
                          <div className="text-[11px] text-[var(--shush-muted)]">
                            {pendingExternalMediaShare.mimeType}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="p-3 rounded-2xl bg-[var(--shush-bg)] border border-[var(--shush-border)] text-xs text-[var(--shush-fg)] whitespace-pre-wrap break-words max-h-24 overflow-y-auto">
                        {pendingExternalShare}
                      </div>
                    )}

                    <div className="max-h-60 overflow-y-auto space-y-1.5">
                      {/* Saved Messages target */}
                      <button
                        type="button"
                        onClick={() => {
                          if (pendingExternalMediaShare) {
                            void handleSendFile(SAVED_MESSAGES_CONTACT_ID, {
                              fileName: pendingExternalMediaShare.fileName,
                              fileSizeBytes:
                                pendingExternalMediaShare.sizeBytes ||
                                pendingExternalMediaShare.dataUrl.length,
                              mimeType: pendingExternalMediaShare.mimeType,
                              dataUrl: pendingExternalMediaShare.dataUrl,
                            });
                            setPendingExternalMediaShare(null);
                          } else if (pendingExternalShare) {
                            handleSendText(SAVED_MESSAGES_CONTACT_ID, pendingExternalShare);
                            setPendingExternalShare('');
                          }
                          setActiveTab('chats');
                          setOpenChatId(SAVED_MESSAGES_CONTACT_ID);
                          notify('Saved to Saved Messages.');
                        }}
                        className="w-full flex items-center gap-3 p-2.5 rounded-2xl bg-[var(--shush-accent-soft)]/50 border border-[var(--shush-accent)]/30 text-left transition-colors"
                      >
                        <div className="w-9 h-9 rounded-full shush-brand-gradient text-[var(--shush-accent-fg)] flex items-center justify-center shrink-0">
                          <Bookmark className="w-4 h-4" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-semibold text-[var(--shush-fg)] truncate">
                            Saved Messages
                          </div>
                          <div className="text-[11px] text-[var(--shush-muted)] truncate">
                            Private notes on this device
                          </div>
                        </div>
                        <Send className="w-4 h-4 text-[var(--shush-accent)] shrink-0" />
                      </button>

                      {vaultData.contacts.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            if (pendingExternalMediaShare) {
                              void handleSendFile(c.id, {
                                fileName: pendingExternalMediaShare.fileName,
                                fileSizeBytes:
                                  pendingExternalMediaShare.sizeBytes ||
                                  pendingExternalMediaShare.dataUrl.length,
                                mimeType: pendingExternalMediaShare.mimeType,
                                dataUrl: pendingExternalMediaShare.dataUrl,
                              });
                              setPendingExternalMediaShare(null);
                            } else if (pendingExternalShare) {
                              handleSendText(c.id, pendingExternalShare);
                              setPendingExternalShare('');
                            }
                            setActiveTab('chats');
                            setOpenChatId(c.id);
                            notify(`Shared with ${getContactDisplayName(c)}.`);
                          }}
                          className="w-full flex items-center gap-3 p-2.5 rounded-2xl bg-[var(--shush-bg)] hover:bg-[var(--shush-elevated)] border border-[var(--shush-border)] text-left transition-colors"
                        >
                          <Avatar
                            name={getContactDisplayName(c)}
                            initials={c.initials}
                            accentTone={c.accentTone}
                            avatarUrl={c.avatarUrl}
                            size="sm"
                          />
                          <div className="flex-1 min-w-0">
                            <div className="text-sm font-medium text-[var(--shush-fg)] truncate">
                              {getContactDisplayName(c)}
                            </div>
                            <div className="text-[11px] font-mono text-[var(--shush-muted)] truncate">
                              {c.handle}
                            </div>
                          </div>
                          <Send className="w-4 h-4 text-[var(--shush-accent)] shrink-0" />
                        </button>
                      ))}
                    </div>
                  </motion.div>
                </motion.div>
              )}
            </AnimatePresence>

            <AnimatePresence>
              {addContactOpen && vaultData && !isLocked && (
                <AddContactModal
                  identity={vaultData.identity}
                  initialInviteCode={pendingInviteFromUrl}
                  batterySaver={powerNet.effectiveBatterySaver}
                  onClose={() => {
                    setAddContactOpen(false);
                    setPendingInviteFromUrl('');
                  }}
                  onAddContactByHandle={handleAddContactByHandle}
                  onRotateInviteCode={handleRotateInviteCode}
                  onSecureCopy={handleSecureCopy}
                  onShareInvite={handleShareInvite}
                />
              )}
            </AnimatePresence>

            <AnimatePresence>
              {starredHubOpen && vaultData && !isLocked && (
                <GlobalStarredModal
                  contacts={vaultData.contacts}
                  messages={vaultData.messages}
                  onOpenChat={(cid, mid) => {
                    setStarredHubOpen(false);
                    handleSelectChat(cid, mid);
                  }}
                  onUnstarMessage={handleToggleStarMessage}
                  onClose={() => setStarredHubOpen(false)}
                />
              )}
            </AnimatePresence>

            <AnimatePresence>
              {contactsDirectoryOpen && vaultData && !isLocked && (
                <ContactsDirectoryModal
                  contacts={vaultData.contacts}
                  onOpenChat={(cid) => {
                    setContactsDirectoryOpen(false);
                    handleSelectChat(cid);
                  }}
                  onStartCall={(cid, mode) => {
                    setContactsDirectoryOpen(false);
                    void handleStartCall(cid, mode);
                  }}
                  onAddContact={() => {
                    setContactsDirectoryOpen(false);
                    setAddContactOpen(true);
                  }}
                  onPinShortcut={handlePinHomeScreenShortcut}
                  onClose={() => setContactsDirectoryOpen(false)}
                />
              )}
            </AnimatePresence>

            <AnimatePresence>
              {storageManagerOpen && vaultData && !isLocked && (
                <StorageManagerModal
                  contacts={vaultData.contacts}
                  messages={vaultData.messages}
                  mediaRetentionDays={vaultData.settings.mediaRetentionDays || 0}
                  dataUsage={vaultData.dataUsage}
                  onUpdateRetentionDays={handleUpdateRetentionDays}
                  onClearChatMedia={handleClearChatMedia}
                  onClearAllCachedMedia={handleClearAllCachedMedia}
                  onResetDataUsage={handleResetDataUsage}
                  onOpenChat={(cid) => {
                    setStorageManagerOpen(false);
                    handleSelectChat(cid);
                  }}
                  onClose={() => setStorageManagerOpen(false)}
                />
              )}
            </AnimatePresence>

            <AnimatePresence>
              {activeCall && activeCallContact && !isLocked && (
                <CallOverlay
                  call={activeCall}
                  contact={activeCallContact}
                  localStream={localStream}
                  remoteStream={remoteStream}
                  dragContainerRef={phoneStageRef}
                  onToggleMute={() => callEngine.toggleMute()}
                  onToggleSpeaker={() => callEngine.toggleSpeaker()}
                  onToggleVideo={() => void callEngine.toggleVideo()}
                  onFlipCamera={() => void callEngine.flipCamera()}
                  onTogglePiP={() => callEngine.togglePiP()}
                  onChangeQualityPreset={(preset) => callEngine.setQualityPreset(preset)}
                  onAcceptIncoming={
                    activeCall.direction === 'incoming' && activeCall.state === 'ringing'
                      ? () => void handleAcceptIncomingCall({ withVideo: activeCall.mode === 'video' })
                      : undefined
                  }
                  onAcceptIncomingAudioOnly={
                    activeCall.direction === 'incoming' &&
                    activeCall.state === 'ringing' &&
                    activeCall.mode === 'video'
                      ? () => void handleAcceptIncomingCall({ withVideo: false })
                      : undefined
                  }
                  onDeclineIncoming={
                    activeCall.direction === 'incoming' && activeCall.state === 'ringing'
                      ? () => callEngine.declineIncomingCall()
                      : undefined
                  }
                  onAcceptVideoUpgrade={() => void callEngine.acceptVideoUpgrade()}
                  onDismissVideoUpgrade={() => callEngine.dismissVideoUpgrade()}
                  onEndCall={handleEndCall}
                />
              )}
            </AnimatePresence>

            <AnimatePresence>
              {isLocked && (
                <VaultLockScreen
                  lockMode={vaultEnvelope.lockMode || 'pin'}
                  fingerprintEnabled={Boolean(vaultEnvelope.fingerprintEnabled)}
                  biometricPreference={vaultEnvelope.biometricPreference || 'auto'}
                  canFingerprintQuickUnlock={Boolean(
                    vaultEnvelope.fingerprintEnabled &&
                      vaultEnvelope.biometricPreference !== 'pin-only' &&
                      (deviceSecurityCaps?.nativeAndroid
                        ? deviceSecurityCaps.available && deviceSecurityCaps.hasSealedKey
                        : Boolean(fingerprintPinCacheRef.current) &&
                          Boolean(vaultEnvelope.webAuthnCredentialId) &&
                          vaultEnvelope.webAuthnCredentialId !== ANDROID_KEYSTORE_CREDENTIAL_MARKER)
                  )}
                  deviceSecurityCaps={deviceSecurityCaps}
                  onUnlockWithPin={handleUnlockWithPin}
                  onFingerprintUnlock={handleFingerprintUnlock}
                  onResetVault={() => void handleWipeVault()}
                />
              )}
            </AnimatePresence>
          </>
        )}

        <AnimatePresence>
          {toast && (
            <motion.div
              initial={{ opacity: 0, y: -14 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -14 }}
              transition={{ duration: 0.16 }}
              className="absolute top-[calc(0.75rem+env(safe-area-inset-top))] left-4 right-4 z-50 pointer-events-none flex justify-center"
            >
              <div className="px-3.5 py-2 rounded-2xl bg-[var(--shush-elevated)]/95 text-[var(--shush-fg)] border border-[var(--shush-border)] shadow-xl text-xs font-medium text-center backdrop-blur-md">
                {toast}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
