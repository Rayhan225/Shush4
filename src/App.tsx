/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type {
  ActiveCallSession,
  AppSettings,
  ChatMessage,
  ChatThemeId,
  Contact,
  CustomSticker,
  InstantMoment,
  MomentLifetime,
  PingKind,
  ReplyRef,
  SketchStroke,
  StickerPack,
  TabId,
  VaultData,
  WatchTogetherEvent,
  WrappedVaultStorage,
} from './types/shush';
import {
  ANDROID_KEYSTORE_CREDENTIAL_MARKER,
  authenticateNativeOrPlatformBiometric,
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
  getDeviceSecurityCapabilities,
  loadWrappedVaultEnvelope,
  parseHandle,
  saveEncryptedVault,
  sha256Hex,
  syncNativeBiometricPin,
  unlockEncryptedVault,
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
  deleteLocalMediaRecords,
  getLocalMediaRecord,
  pruneOrphanedMediaRecords,
  putLocalMediaRecord,
  triggerDeviceDownload,
} from './storage/mediaStore';
import {
  clearShushNotifications,
  hapticTick,
  playGentlePingChime,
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
  apiUrl,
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
import { VaultSettingsTab } from './components/VaultSettingsTab';
import { AddContactModal } from './components/AddContactModal';
import { CallOverlay } from './components/CallOverlay';
import { Avatar } from './components/Avatar';
import { X, Send } from 'lucide-react';
import {
  ShushCallsIcon,
  ShushChatsIcon,
  ShushMomentsIcon,
  ShushSettingsIcon,
  type ShushIconProps,
} from './components/ShushIcons';

const DAY_MS = 24 * 60 * 60 * 1000;

function isBlockedPeer(vault: VaultData | null | undefined, rendezvousId: string): boolean {
  if (!vault || !rendezvousId) return false;
  return Boolean(vault.blockedContacts?.some((b) => b.rendezvousId === rendezvousId));
}

const CALL_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

let cachedIceServers: { servers: RTCIceServer[]; fetchedAt: number } | null = null;

async function getCallIceServers(): Promise<RTCIceServer[]> {
  if (cachedIceServers && Date.now() - cachedIceServers.fetchedAt < 5 * 60_000) {
    return cachedIceServers.servers;
  }
  const servers: RTCIceServer[] = [...CALL_ICE_SERVERS];
  const envTurnUrl = (import.meta.env.VITE_TURN_URL as string | undefined)?.trim();
  if (envTurnUrl) {
    servers.push({
      urls: envTurnUrl.split(',').map((s) => s.trim()).filter(Boolean),
      username: (import.meta.env.VITE_TURN_USERNAME as string | undefined)?.trim() || undefined,
      credential: (import.meta.env.VITE_TURN_CREDENTIAL as string | undefined)?.trim() || undefined,
    });
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const res = await fetch(apiUrl('/api/ice-servers'), { signal: controller.signal });
    clearTimeout(timer);
    if (res.ok) {
      const json = (await res.json()) as { iceServers?: RTCIceServer[] };
      if (Array.isArray(json.iceServers) && json.iceServers.length > 0) {
        const merged = [...json.iceServers];
        if (envTurnUrl) {
          merged.push(servers[servers.length - 1]);
        }
        cachedIceServers = { servers: merged, fetchedAt: Date.now() };
        return merged;
      }
    }
  } catch {
    // Fall back to default STUN + env TURN
  }
  cachedIceServers = { servers, fetchedAt: Date.now() };
  return servers;
}

function preferOpusFecSdp(sdp?: string): string | undefined {
  if (!sdp) return sdp;
  const lines = sdp.split('\r\n');
  let opusPt: string | null = null;
  for (const line of lines) {
    const m = /^a=rtpmap:(\d+)\s+opus\/48000/i.exec(line);
    if (m) {
      opusPt = m[1];
      break;
    }
  }
  if (!opusPt) return sdp;
  const fmtpPrefix = `a=fmtp:${opusPt} `;
  let foundFmtp = false;
  const updated = lines.map((line) => {
    if (!line.startsWith(fmtpPrefix)) return line;
    foundFmtp = true;
    let out = line;
    if (!/useinbandfec=1/i.test(out)) out += ';useinbandfec=1';
    if (!/usedtx=1/i.test(out)) out += ';usedtx=1';
    if (!/maxaveragebitrate=/i.test(out)) out += ';maxaveragebitrate=24000';
    return out;
  });
  if (!foundFmtp) {
    const rtpmapIdx = updated.findIndex((l) => l.startsWith(`a=rtpmap:${opusPt} `));
    if (rtpmapIdx >= 0) {
      updated.splice(rtpmapIdx + 1, 0, `${fmtpPrefix}minptime=10;useinbandfec=1;usedtx=1;maxaveragebitrate=24000`);
    }
  }
  return updated.join('\r\n');
}

async function applyOpusSpeechPriority(pc: RTCPeerConnection, lowBitrate: boolean): Promise<void> {
  const audioSender = pc.getSenders().find((s) => s.track?.kind === 'audio');
  if (!audioSender) return;
  try {
    if (audioSender.track && 'contentHint' in audioSender.track) {
      audioSender.track.contentHint = 'speech';
    }
    const params = audioSender.getParameters();
    if (params.encodings && params.encodings.length > 0) {
      params.encodings[0].maxBitrate = lowBitrate ? 12_000 : 24_000;
      (params.encodings[0] as RTCRtpEncodingParameters & { networkPriority?: string }).networkPriority = 'high';
      await audioSender.setParameters(params);
    }
  } catch {
    // Ignore unsupported sender parameter controls
  }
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
  const [isLocked, setIsLocked] = useState<boolean>(() => Boolean(loadWrappedVaultEnvelope()));
  const [privacyBlurred, setPrivacyBlurred] = useState(false);
  const [deviceSecurityCaps, setDeviceSecurityCaps] = useState<DeviceSecurityCapabilities | null>(
    null
  );

  const dekRef = useRef<Uint8Array | null>(null);
  const sessionPinRef = useRef<string>('');
  const fingerprintPinCacheRef = useRef<string>('');
  const leftAppAtRef = useRef<number | null>(null);
  const typingClearTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const [activeTab, setActiveTab] = useState<TabId>('chats');
  const [openChatId, setOpenChatId] = useState<string | null>(null);
  const openChatIdRef = useRef<string | null>(null);
  openChatIdRef.current = openChatId;
  const [addContactOpen, setAddContactOpen] = useState(false);
  const [pendingInviteFromUrl, setPendingInviteFromUrl] = useState<string>('');
  const [pendingExternalShare, setPendingExternalShare] = useState<string>('');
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
  const activeCallRef = useRef<ActiveCallSession | null>(null);
  activeCallRef.current = activeCall;
  const callIceRestartedRef = useRef(false);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const callPcRef = useRef<RTCPeerConnection | null>(null);
  const callStatsTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastPacketStatsRef = useRef<{ lost: number; received: number } | null>(null);
  const pendingOfferRef = useRef<{ fromRendezvousId: string; sdp: RTCSessionDescriptionInit } | null>(null);
  const pendingIceCandidatesRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const callFacingModeRef = useRef<'user' | 'environment'>('user');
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
  useBackHandler(Boolean(pendingExternalShare), 86, () => setPendingExternalShare(''));
  useBackHandler(
    !isLocked && !openChatId && !addContactOpen && !pendingExternalShare && activeTab !== 'chats',
    20,
    () => setActiveTab('chats')
  );

  const notify = useCallback((message: string, durationMs = 2800) => {
    setToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), durationMs);
  }, []);

  // Sync theme CSS custom properties, dark variant class, Android browser theme-color, and native Android system bars
  useEffect(() => {
    const resolved = resolveThemeOption(activeSettings.theme);
    document.documentElement.setAttribute('data-theme', resolved.id);
    document.documentElement.classList.toggle('dark', resolved.isDark);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', resolved.themeColor);
    }
    getShushAndroidBridge()?.setSystemBarTheme?.(resolved.themeColor, resolved.isDark);
  }, [activeSettings.theme]);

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

  // Sweep orphaned IndexedDB media blobs once shortly after unlock (zero startup overhead, zero storage bloat)
  useEffect(() => {
    if (!vaultData || isLocked) return;
    const timer = setTimeout(() => {
      const current = vaultDataRef.current;
      if (!current) return;
      const activeIds = new Set<string>();
      for (const list of Object.values(current.messages)) {
        for (const id of collectMediaIds(list)) activeIds.add(id);
      }
      void pruneOrphanedMediaRecords(activeIds);
    }, 4500);
    return () => clearTimeout(timer);
  }, [Boolean(vaultData), isLocked]);

  // Detect shared ?invite=name#CODE link OR Web Share Target (?share_title / ?share_text / ?share_url)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const inv = params.get('invite');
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
    if (shareParts.length > 0) {
      setPendingExternalShare(shareParts.join('\n'));
      cleaned = true;
    }
    if (cleaned) {
      window.history.replaceState({}, '', window.location.pathname);
    }

    // Consume any native Android ACTION_SEND share intent on launch & listen for live shares
    const bridge = getShushAndroidBridge();
    const initialNativeShare = bridge?.consumePendingShare?.();
    if (initialNativeShare && initialNativeShare.trim()) {
      setPendingExternalShare(initialNativeShare.trim());
    }
    const onNativeShare = (ev: Event) => {
      const detail = (ev as CustomEvent<{ text?: string }>).detail;
      if (detail?.text?.trim()) {
        setPendingExternalShare(detail.text.trim());
      }
    };
    window.addEventListener('shush:external-share', onNativeShare);
    return () => {
      window.removeEventListener('shush:external-share', onNativeShare);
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

  // Persist encrypted vault mutations immediately
  const mutateVault = useCallback((updater: (prev: VaultData) => VaultData) => {
    setVaultData((prev) => {
      if (!prev) return prev;
      const next = updater(prev);
      vaultDataRef.current = next;
      const rawDek = dekRef.current;
      const pin = sessionPinRef.current;
      if (rawDek && pin) {
        const existing = loadWrappedVaultEnvelope();
        void saveEncryptedVault(
          pin,
          rawDek,
          next,
          existing?.saltB64,
          existing
            ? { ivB64: existing.wrappedDekIvB64, cipherB64: existing.wrappedDekCipherB64 }
            : undefined
        ).then(setVaultEnvelope);
      }
      return next;
    });
  }, []);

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
      const wirePayload: DecryptedMomentPayload = {
        momentId: moment.id,
        imageDataUrl: moment.imageDataUrl,
        caption: moment.caption,
        createdAt: moment.createdAt,
        expiresAt: moment.expiresAt,
        lifetime: moment.lifetime,
      };
      await Promise.all(
        targets.map(async (contact) => {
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

  // Broadcast self display name + profile picture to EVERY added contact
  const broadcastProfileToContacts = useCallback(
    async (identity: VaultData['identity'], targetContacts: Contact[]) => {
      if (targetContacts.length === 0) return;
      const payload: DecryptedProfilePayload = {
        displayName: identity.displayName,
        handle: identity.handle,
        avatarDataUrl: identity.avatarDataUrl,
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

  // Discord-style mutual contact add packet (delivers our name, handle, avatar & key directly to peer)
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
    if (callStatsTimerRef.current) {
      clearInterval(callStatsTimerRef.current);
      callStatsTimerRef.current = null;
    }
    lastPacketStatsRef.current = null;
    callIceRestartedRef.current = false;
    callPcRef.current?.close();
    callPcRef.current = null;
    pendingOfferRef.current = null;
    pendingIceCandidatesRef.current.clear();
    remoteStreamRef.current = null;
    callFacingModeRef.current = 'user';
    setLocalStream((prev) => {
      prev?.getTracks().forEach((t) => t.stop());
      return null;
    });
    setRemoteStream((prev) => {
      prev?.getTracks().forEach((t) => t.stop());
      return null;
    });
  }, []);

  // Lock vault cleanly, zeroize RAM DEK & ephemeral per-chat session keys
  const lockVault = useCallback(() => {
    zeroizeBytes(dekRef.current);
    dekRef.current = null;
    clearEphemeralChatKeys();
    sessionPinRef.current = '';
    setIsLocked(true);
    setPrivacyBlurred(false);
    setAddContactOpen(false);
  }, []);

  // Privacy Screen blur on app switch + LOCK ONLY WHEN LEAVING THE APP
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
          Date.now() < suppressNextLeaveLockUntilRef.current || Boolean(callPcRef.current);
        if (current.settings.lockOnLeave && !suppressLock) {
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
          current.settings.lockOnLeave &&
          leftAt &&
          current.settings.leaveLockDelaySeconds > 0 &&
          Date.now() >= suppressNextLeaveLockUntilRef.current &&
          !callPcRef.current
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

  // Zero-delay encrypted message dispatch helper (races Direct P2P + Local Bus + Relay)
  const transmitMessage = useCallback(
    async (contact: Contact, msg: ChatMessage, extraWire?: Partial<DecryptedPeerWireMessage>) => {
      const currentVault = vaultDataRef.current;
      if (!currentVault) return;

      const wirePayload: DecryptedPeerWireMessage = {
        messageId: msg.id,
        type: msg.type,
        text: msg.text,
        timestamp: msg.timestamp,
        replyTo: msg.replyTo,
        voiceDurationSec: msg.voiceNote?.durationSec,
        voiceWaveform: msg.voiceNote?.waveform,
        voiceAudioDataUrl: extraWire?.voiceAudioDataUrl,
        fileName: msg.attachment?.fileName,
        fileSizeBytes: msg.attachment?.fileSizeBytes,
        mimeType: msg.attachment?.mimeType,
        microPreviewDataUrl: msg.attachment?.microPreviewDataUrl,
        lightDataUrl: msg.attachment?.lightDataUrl,
        lightBytes: msg.attachment?.lightBytes,
        hdAvailable: msg.attachment?.hdAvailable,
        hdBytes: msg.attachment?.hdBytes,
        hdBlobId: extraWire?.hdBlobId ?? msg.attachment?.hdBlobId,
        hdKeyB64: extraWire?.hdKeyB64 ?? msg.attachment?.hdKeyB64,
        hdChunkCount: extraWire?.hdChunkCount ?? msg.attachment?.hdChunkCount,
        gifUrl: msg.attachment?.gifUrl,
        stickerDataUrl: msg.attachment?.stickerDataUrl,
        sharedPack: msg.attachment?.sharedPack,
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

      if (result === 'direct') {
        mutateVault((prev) => ({
          ...prev,
          messages: {
            ...prev.messages,
            [contact.id]: (prev.messages[contact.id] || []).map((m) =>
              m.id === msg.id ? { ...m, status: 'delivered' } : m
            ),
          },
        }));
      } else if (result === 'relay') {
        mutateVault((prev) => ({
          ...prev,
          messages: {
            ...prev.messages,
            [contact.id]: (prev.messages[contact.id] || []).map((m) =>
              m.id === msg.id && m.status === 'queued' ? { ...m, status: 'sent' } : m
            ),
          },
        }));
      }
    },
    [mutateVault]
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
        if (msg.type === 'voice' && msg.voiceNote?.mediaLocalId) {
          voiceAudioDataUrl = (await getLocalMediaRecord(msg.voiceNote.mediaLocalId)) || undefined;
        }
        await transmitMessage(contact, msg, { voiceAudioDataUrl });
      }
    }
  }, [transmitMessage]);

  const handleEndCall = useCallback(() => {
    setActiveCall((current) => {
      if (!current) return null;
      const elapsed =
        current.state === 'connected'
          ? Math.max(1, Math.floor((Date.now() - current.startedAt) / 1000))
          : 0;
      const contact = vaultDataRef.current?.contacts.find((c) => c.id === current.contactId);
      const myName = vaultDataRef.current?.identity.displayName || 'Contact';
      if (contact) {
        transportClient.sendCallSignal(contact.rendezvousId, { callEvent: 'hangup' });
        if (elapsed === 0 && current.direction === 'outgoing') {
          transportClient.sendMissedCallNotice({
            targetRendezvousId: contact.rendezvousId,
            senderDisplayName: myName,
            mode: current.mode,
          });
        }
      }
      mutateVault((prev) => ({
        ...prev,
        calls: [
          {
            id: `call-${Date.now()}`,
            contactId: current.contactId,
            direction: elapsed === 0 && current.direction === 'incoming' ? 'missed' : current.direction,
            mode: current.mode,
            durationSec: elapsed,
            timestamp: Date.now(),
          },
          ...prev.calls,
        ],
      }));
      return null;
    });
    teardownCallMedia();
  }, [mutateVault, teardownCallMedia]);

  // Concept 4: Real RTCPeerConnection.getStats() voice-first adaptive protection during video calls
  useEffect(() => {
    if (activeCall?.state !== 'connected' || activeCall.mode !== 'video') {
      if (callStatsTimerRef.current) {
        clearInterval(callStatsTimerRef.current);
        callStatsTimerRef.current = null;
      }
      return;
    }

    const timer = setInterval(async () => {
      const pc = callPcRef.current;
      if (!pc) return;
      try {
        const stats = await pc.getStats();
        let packetsLost = 0;
        let packetsReceived = 0;
        let rttMs = 0;

        stats.forEach((report) => {
          if (report.type === 'inbound-rtp' && report.kind === 'audio') {
            packetsLost += Number(report.packetsLost || 0);
            packetsReceived += Number(report.packetsReceived || 0);
          }
          if (report.type === 'candidate-pair' && report.state === 'succeeded') {
            rttMs = Math.max(rttMs, Number(report.currentRoundTripTime || 0) * 1000);
          }
        });

        let lossRatio = 0;
        if (lastPacketStatsRef.current) {
          const dLost = Math.max(0, packetsLost - lastPacketStatsRef.current.lost);
          const dRecv = Math.max(0, packetsReceived - lastPacketStatsRef.current.received);
          const total = dLost + dRecv;
          if (total > 8) lossRatio = dLost / total;
        }
        lastPacketStatsRef.current = { lost: packetsLost, received: packetsReceived };

        const weakLink = lossRatio > 0.06 || rttMs > 450;
        const videoSender = pc.getSenders().find((s) => s.track?.kind === 'video');

        if (weakLink) {
          if (videoSender) {
            try {
              const params = videoSender.getParameters();
              if (params.encodings && params.encodings[0]) {
                params.encodings[0].maxBitrate = 140_000;
                await videoSender.setParameters(params);
              }
            } catch {
              // Ignore unsupported bitrate control
            }
          }
          localStream?.getVideoTracks().forEach((t) => {
            t.enabled = false;
          });
          setActiveCall((c) => (c ? { ...c, voiceFirstFallback: true, isVideoEnabled: false } : null));
        } else if (lossRatio < 0.02 && rttMs < 240) {
          setActiveCall((c) => {
            if (!c || !c.voiceFirstFallback) return c;
            localStream?.getVideoTracks().forEach((t) => {
              t.enabled = true;
            });
            return { ...c, voiceFirstFallback: false, isVideoEnabled: true };
          });
        }
      } catch {
        // Ignore transient stats errors
      }
    }, 3000);

    callStatsTimerRef.current = timer;
    return () => {
      clearInterval(timer);
      callStatsTimerRef.current = null;
    };
  }, [activeCall?.state, activeCall?.mode, localStream]);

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
        notify(`${att.fileName} saved privately in Shush.`);
      }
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

        if (onlinePeers.length > 0) {
          const onlineSet = new Set(onlinePeers);
          const onlineContacts = current.contacts.filter((c) => onlineSet.has(c.rendezvousId));
          onlineContacts.forEach((c) => void transportClient.ensureDirectDataChannel(c.rendezvousId));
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
                    publicKeyJwk: add.senderPublicKeyJwk || c.publicKeyJwk,
                    isOnline: true,
                    lastSeenAt: Date.now(),
                  }
                : c
            ),
          }));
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
            fingerprint: fp,
            publicKeyJwk: add.senderPublicKeyJwk,
            favorite: false,
            isOnline: true,
            lastSeenAt: Date.now(),
            unreadCount: 0,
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
          imageDataUrl: decoded.imageDataUrl,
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

        let voiceLocalId: string | undefined;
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
                const audioUrl = await decryptMediaBlob(
                  encryptedVoice.ciphertext,
                  encryptedVoice.iv,
                  decrypted.hdKeyB64
                );
                voiceLocalId = `voice_${decrypted.messageId}`;
                await putLocalMediaRecord(voiceLocalId, audioUrl);
              } catch {
                // Ignore corrupt voice blob
              }
            }
          }
        }
        let fileLocalId: string | undefined;
        if (decrypted.type === 'file' && decrypted.lightDataUrl) {
          fileLocalId = `file_${decrypted.messageId || env.messageId}`;
          await putLocalMediaRecord(fileLocalId, decrypted.lightDataUrl);
        }

        const incomingMsg: ChatMessage = {
          id: decrypted.messageId || env.messageId,
          chatId: contact.id,
          sender: 'peer',
          type: decrypted.type || 'text',
          text: decrypted.text || '',
          timestamp: decrypted.timestamp || env.timestamp || Date.now(),
          status: 'delivered',
          replyTo: decrypted.replyTo,
          reactions: {},
          voiceNote:
            decrypted.type === 'voice'
              ? {
                  durationSec: decrypted.voiceDurationSec || 1,
                  waveform: decrypted.voiceWaveform || [0.3, 0.5, 0.7, 0.4, 0.6, 0.3],
                  mediaLocalId: voiceLocalId,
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
                }
              : undefined,
        };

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

          return {
            ...prev,
            contacts: updatedContacts,
            messages: {
              ...prev.messages,
              [ensuredContact.id]: [...existingList, incomingMsg],
            },
          };
        });

        hapticTick(10);
        if (document.visibilityState === 'hidden') {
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
                    ? 'Sent a photo'
                    : incomingMsg.type === 'voice'
                      ? 'Sent a voice message'
                      : incomingMsg.text || 'New private message';
          showShushNotification(
            getContactDisplayName(ensuredContact),
            preview,
            `msg-${ensuredContact.id}`
          );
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

        // Auto-upgrade Light -> HD silently only if enabled AND bandwidth saver is NOT active
        if (
          incomingMsg.type === 'image' &&
          incomingMsg.attachment?.hdAvailable &&
          currentVault.settings.autoDownloadHd &&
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
                    }
                  : m
              );
            }
          }
          return { ...prev, messages: nextMessages };
        });
      },
      signal: async (sig: IncomingSignal) => {
        const currentVault = vaultDataRef.current;
        if (!currentVault || isBlockedPeer(currentVault, sig.fromRendezvousId)) return;
        const contact = currentVault.contacts.find((c) => c.rendezvousId === sig.fromRendezvousId);

        if (sig.signal.callEvent === 'ice-restart-request') {
          const pc = callPcRef.current;
          if (pc && pc.signalingState === 'stable') {
            try {
              const restartOffer = await pc.createOffer({ iceRestart: true });
              const tunedSdp = preferOpusFecSdp(restartOffer.sdp);
              await pc.setLocalDescription({ type: restartOffer.type, sdp: tunedSdp });
              transportClient.sendCallSignal(sig.fromRendezvousId, {
                sdp: pc.localDescription?.toJSON(),
              });
            } catch {
              // Ignore transient restart error
            }
          }
          return;
        }

        if (sig.signal.callEvent === 'hangup') {
          pendingIceCandidatesRef.current.delete(sig.fromRendezvousId);
          setActiveCall((curr) => {
            if (curr && curr.direction === 'incoming' && curr.state === 'ringing') {
              mutateVault((prev) => ({
                ...prev,
                calls: [
                  {
                    id: `call-${Date.now()}`,
                    contactId: curr.contactId,
                    direction: 'missed',
                    mode: curr.mode,
                    durationSec: 0,
                    timestamp: Date.now(),
                  },
                  ...prev.calls,
                ],
              }));
            }
            return null;
          });
          teardownCallMedia();
          return;
        }

        if (sig.signal.sdp) {
          const desc = sig.signal.sdp as RTCSessionDescriptionInit;
          if (desc.type === 'offer' && contact) {
            // Mid-call renegotiation (e.g. peer turned on video or restarted ICE during a call)
            if (callPcRef.current && callPcRef.current.signalingState !== 'closed') {
              try {
                await callPcRef.current.setRemoteDescription(new RTCSessionDescription(desc));
                const answer = await callPcRef.current.createAnswer();
                await callPcRef.current.setLocalDescription(answer);
                transportClient.sendCallSignal(sig.fromRendezvousId, {
                  sdp: callPcRef.current.localDescription?.toJSON(),
                });
                const hasVideoLine = Boolean(desc.sdp && /\r?\nm=video\s/i.test(desc.sdp));
                if (hasVideoLine) {
                  setActiveCall((c) => (c ? { ...c, isVideoEnabled: true, mode: 'video', voiceFirstFallback: false } : null));
                }
              } catch {
                // Ignore stale renegotiation offer
              }
              return;
            }
            pendingOfferRef.current = { fromRendezvousId: sig.fromRendezvousId, sdp: desc };
            const mode = sig.callMeta?.mode || 'voice';
            setActiveCall({
              contactId: contact.id,
              mode,
              direction: 'incoming',
              state: 'ringing',
              startedAt: Date.now(),
              isMuted: false,
              isSpeakerOn: true,
              isVideoEnabled: mode === 'video',
              isPiP: false,
            });
            hapticTick([40, 80, 40]);
            if (document.visibilityState === 'hidden') {
              showShushNotification(
                getContactDisplayName(contact),
                mode === 'video' ? 'Incoming video call…' : 'Incoming voice call…',
                `incoming-call-${contact.id}`,
                { requireInteraction: true }
              );
            }
          } else if (desc.type === 'answer' && callPcRef.current) {
            if (callPcRef.current.signalingState !== 'have-local-offer') {
              return;
            }
            try {
              await callPcRef.current.setRemoteDescription(new RTCSessionDescription(desc));
            } catch {
              return;
            }
            const queuedIce = pendingIceCandidatesRef.current.get(sig.fromRendezvousId) || [];
            pendingIceCandidatesRef.current.delete(sig.fromRendezvousId);
            for (const cand of queuedIce) {
              try {
                await callPcRef.current.addIceCandidate(new RTCIceCandidate(cand));
              } catch {
                // Ignore stale ICE
              }
            }
            const pcState = callPcRef.current.iceConnectionState;
            const isConnectedNow = pcState === 'connected' || pcState === 'completed';
            setActiveCall((c) =>
              c
                ? {
                    ...c,
                    state: isConnectedNow ? 'connected' : c.state === 'ringing' ? 'connecting' : c.state,
                    startedAt: isConnectedNow && c.state !== 'connected' ? Date.now() : c.startedAt,
                  }
                : null
            );
          }
        } else if (sig.signal.candidate) {
          const cand = sig.signal.candidate as RTCIceCandidateInit;
          if (callPcRef.current && callPcRef.current.remoteDescription) {
            try {
              await callPcRef.current.addIceCandidate(new RTCIceCandidate(cand));
            } catch {
              // Ignore late ICE candidates
            }
          } else {
            const list = pendingIceCandidatesRef.current.get(sig.fromRendezvousId) || [];
            if (list.length < 40) {
              list.push(cand);
              pendingIceCandidatesRef.current.set(sig.fromRendezvousId, list);
            }
          }
        }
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
    (contactId: string) => {
      setOpenChatId(contactId);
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
        contacts: prev.contacts.map((c) => (c.id === contactId ? { ...c, unreadCount: 0 } : c)),
      }));
    },
    [mutateVault]
  );

  // Send Text Message
  const handleSendText = useCallback(
    (contactId: string, text: string, replyTo?: ReplyRef) => {
      const currentVault = vaultDataRef.current;
      if (!currentVault) return;
      const contact = currentVault.contacts.find((c) => c.id === contactId);
      if (!contact) return;

      const msg: ChatMessage = {
        id: `msg-${crypto.randomUUID()}`,
        chatId: contactId,
        sender: 'me',
        type: 'text',
        text,
        timestamp: Date.now(),
        status: 'queued',
        replyTo,
        reactions: {},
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
    [mutateVault, transmitMessage]
  );

  // Send Real Voice Message
  const handleSendVoice = useCallback(
    async (contactId: string, durationSec: number, waveform: number[], audioDataUrl: string) => {
      const currentVault = vaultDataRef.current;
      if (!currentVault) return;
      const contact = currentVault.contacts.find((c) => c.id === contactId);
      if (!contact) return;

      const id = `voice-${crypto.randomUUID()}`;
      const localId = `voice_${id}`;
      await putLocalMediaRecord(localId, audioDataUrl);

      const isLargeVoice = audioDataUrl.length > 420_000;
      const msg: ChatMessage = {
        id,
        chatId: contactId,
        sender: 'me',
        type: 'voice',
        text: '',
        timestamp: Date.now(),
        status: 'queued',
        reactions: {},
        voiceNote: {
          durationSec,
          waveform,
          mediaLocalId: localId,
        },
      };

      mutateVault((prev) => ({
        ...prev,
        messages: {
          ...prev.messages,
          [contactId]: [...(prev.messages[contactId] || []), msg],
        },
      }));

      if (!isLargeVoice) {
        void transmitMessage(contact, msg, { voiceAudioDataUrl: audioDataUrl });
      } else {
        const blobId = crypto.randomUUID();
        const enc = await encryptMediaBlob(audioDataUrl);
        const uploadRes = await transportClient.uploadEncryptedBlob(
          blobId,
          enc.ciphertextB64,
          enc.ivB64,
          'audio/webm'
        );
        void transmitMessage(contact, msg, {
          hdBlobId: blobId,
          hdKeyB64: enc.keyB64,
          hdChunkCount: uploadRes.chunkCount,
        });
      }
    },
    [mutateVault, transmitMessage]
  );

  // Send 3-Stage Progressive Photo (Micro + Light fly immediately + Resumable Chunked HD uploaded)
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
      }
    ) => {
      const currentVault = vaultDataRef.current;
      if (!currentVault) return;
      const contact = currentVault.contacts.find((c) => c.id === contactId);
      if (!contact) return;

      const msgId = `img-${crypto.randomUUID()}`;
      const localHdId = `hd_${msgId}`;
      const hdBlobId = crypto.randomUUID();

      await putLocalMediaRecord(localHdId, payload.hdDataUrl);
      const encryptedHd = await encryptMediaBlob(payload.hdDataUrl);

      const initialMsg: ChatMessage = {
        id: msgId,
        chatId: contactId,
        sender: 'me',
        type: 'image',
        text: payload.caption,
        timestamp: Date.now(),
        status: 'queued',
        reactions: {},
        attachment: {
          fileName: payload.fileName,
          mimeType: 'image/jpeg',
          fileSizeBytes: payload.hdBytes,
          microPreviewDataUrl: payload.microPreviewDataUrl,
          lightBytes: payload.lightBytes,
          lightDataUrl: payload.lightDataUrl,
          hdAvailable: true,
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
    [mutateVault, transmitMessage]
  );

  // Send File (resumable chunked encrypted blob upload)
  const handleSendFile = useCallback(
    async (
      contactId: string,
      payload: {
        fileName: string;
        fileSizeBytes: number;
        mimeType: string;
        dataUrl: string;
      }
    ) => {
      const currentVault = vaultDataRef.current;
      if (!currentVault) return;
      const contact = currentVault.contacts.find((c) => c.id === contactId);
      if (!contact) return;

      const msgId = `file-${crypto.randomUUID()}`;
      const localId = `file_${msgId}`;
      const blobId = crypto.randomUUID();

      await putLocalMediaRecord(localId, payload.dataUrl);
      const enc = await encryptMediaBlob(payload.dataUrl);
      const inlineDataUrl = payload.dataUrl.length <= 420_000 ? payload.dataUrl : undefined;

      const initialMsg: ChatMessage = {
        id: msgId,
        chatId: contactId,
        sender: 'me',
        type: 'file',
        text: '',
        timestamp: Date.now(),
        status: 'queued',
        reactions: {},
        attachment: {
          fileName: payload.fileName,
          mimeType: payload.mimeType,
          fileSizeBytes: payload.fileSizeBytes,
          lightBytes: payload.fileSizeBytes,
          lightDataUrl: inlineDataUrl,
          hdAvailable: true,
          hdDownloaded: true,
          hdBytes: payload.fileSizeBytes,
          hdBlobId: blobId,
          hdKeyB64: enc.keyB64,
          hdChunkCount: 1,
          localMediaId: localId,
        },
      };

      mutateVault((prev) => ({
        ...prev,
        messages: {
          ...prev.messages,
          [contactId]: [...(prev.messages[contactId] || []), initialMsg],
        },
      }));

      const uploadRes = await transportClient.uploadEncryptedBlob(
        blobId,
        enc.ciphertextB64,
        enc.ivB64,
        payload.mimeType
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
    [mutateVault, transmitMessage]
  );

  // Publish Instant Moment strictly to ADDED contacts
  const handlePublishMoment = useCallback(
    async (imageDataUrl: string, caption: string, lifetime: MomentLifetime) => {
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
        imageDataUrl,
        caption,
        createdAt: now,
        expiresAt,
        lifetime,
        seenByIds: [],
        seenByEntries: [],
        reactions: [],
        seenByMe: true,
      };

      mutateVault((prev) => ({
        ...prev,
        moments: [myMoment, ...prev.moments],
      }));

      const wirePayload: DecryptedMomentPayload = {
        momentId,
        imageDataUrl,
        caption,
        createdAt: now,
        expiresAt,
        lifetime,
      };

      await Promise.all(
        currentVault.contacts.map(async (contact) => {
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
        currentVault.contacts.length > 0
          ? `Shared with ${currentVault.contacts.length} contact${currentVault.contacts.length === 1 ? '' : 's'}.`
          : 'Moment posted (add contacts so they can see it).'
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

      if (!contact.isOnline) {
        // Offline missed call message relay: log locally & queue missed call notice for when peer reconnects
        const now = Date.now();
        mutateVault((prev) => ({
          ...prev,
          calls: [
            {
              id: `call-${now}`,
              contactId,
              direction: 'outgoing',
              mode,
              durationSec: 0,
              timestamp: now,
            },
            ...prev.calls,
          ],
        }));
        transportClient.sendMissedCallNotice({
          targetRendezvousId: contact.rendezvousId,
          senderDisplayName: currentVault.identity.displayName,
          mode,
        });
        hapticTick(10);
        notify(`${getContactDisplayName(contact)} is offline — sent a missed call notice.`);
        return;
      }

      hapticTick(14);
      setActiveCall({
        contactId,
        mode,
        direction: 'outgoing',
        state: 'ringing',
        startedAt: Date.now(),
        isMuted: false,
        isSpeakerOn: true,
        isVideoEnabled: mode === 'video',
        isPiP: false,
      });

      const useLowVideo =
        currentVault.settings.dataSaverCalls || powerNet.effectiveBandwidthSaver;
      let stream: MediaStream | null = null;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video:
            mode === 'video'
              ? useLowVideo
                ? { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 20 } }
                : { width: { ideal: 1280 }, height: { ideal: 720 } }
              : false,
        });
        if (!activeCallRef.current || activeCallRef.current.contactId !== contactId) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        setLocalStream(stream);
      } catch {
        notify('Allow microphone/camera access to place calls.');
        setActiveCall(null);
        return;
      }

      try {
        const iceServers = await getCallIceServers();
        if (!activeCallRef.current || activeCallRef.current.contactId !== contactId) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const pc = new RTCPeerConnection({
          iceServers,
          iceCandidatePoolSize: 4,
          bundlePolicy: 'max-bundle',
          rtcpMuxPolicy: 'require',
        });
        callPcRef.current = pc;
        callIceRestartedRef.current = false;
        stream.getTracks().forEach((track) => pc.addTrack(track, stream!));
        void applyOpusSpeechPriority(pc, useLowVideo);
        pc.ontrack = (ev) => {
          const rStream = remoteStreamRef.current || new MediaStream();
          if (!rStream.getTracks().some((t) => t.id === ev.track.id)) {
            rStream.addTrack(ev.track);
          }
          remoteStreamRef.current = rStream;
          setRemoteStream(new MediaStream(rStream.getTracks()));
          ev.track.onunmute = () => {
            if (remoteStreamRef.current) {
              setRemoteStream(new MediaStream(remoteStreamRef.current.getTracks()));
            }
          };
        };
        pc.onicecandidate = (ev) => {
          if (ev.candidate) {
            transportClient.sendCallSignal(contact.rendezvousId, {
              candidate: ev.candidate.toJSON(),
            });
          }
        };
        let iceRestartTimer: ReturnType<typeof setTimeout> | null = null;
        const triggerIceRestart = async () => {
          if (pc.signalingState !== 'stable') return;
          try {
            const restartOffer = await pc.createOffer({ iceRestart: true });
            const tunedSdp = preferOpusFecSdp(restartOffer.sdp);
            await pc.setLocalDescription({ type: restartOffer.type, sdp: tunedSdp });
            transportClient.sendCallSignal(contact.rendezvousId, {
              sdp: pc.localDescription?.toJSON(),
            });
          } catch {
            // Keep call alive for next network recovery event
          }
        };
        const handleStateUpdate = () => {
          const ice = pc.iceConnectionState;
          const conn = pc.connectionState;
          if (ice === 'connected' || ice === 'completed' || conn === 'connected') {
            if (iceRestartTimer) {
              clearTimeout(iceRestartTimer);
              iceRestartTimer = null;
            }
            callIceRestartedRef.current = false;
            setActiveCall((c) =>
              c && c.state !== 'connected' ? { ...c, state: 'connected', startedAt: Date.now() } : c
            );
          } else if (ice === 'disconnected') {
            if (!iceRestartTimer) {
              iceRestartTimer = setTimeout(() => {
                iceRestartTimer = null;
                void triggerIceRestart();
              }, 2200);
            }
          } else if (ice === 'failed' || conn === 'failed') {
            if (iceRestartTimer) {
              clearTimeout(iceRestartTimer);
              iceRestartTimer = null;
            }
            if (!callIceRestartedRef.current) {
              callIceRestartedRef.current = true;
              void triggerIceRestart();
            } else {
              notify('Waiting for network path (strict NAT/firewall may need a TURN relay).');
            }
          }
        };
        pc.oniceconnectionstatechange = handleStateUpdate;
        pc.onconnectionstatechange = handleStateUpdate;
        const offer = await pc.createOffer();
        const tunedOfferSdp = preferOpusFecSdp(offer.sdp);
        await pc.setLocalDescription({ type: offer.type, sdp: tunedOfferSdp });
        transportClient.sendCallSignal(
          contact.rendezvousId,
          { sdp: pc.localDescription?.toJSON() },
          {
            mode,
            callerName: currentVault.identity.displayName,
            callerHandle: currentVault.identity.handle,
          }
        );
      } catch {
        handleEndCall();
      }
    },
    [handleEndCall, notify, powerNet.effectiveBandwidthSaver]
  );

  const handleAcceptIncomingCall = useCallback(async () => {
    const offerInfo = pendingOfferRef.current;
    if (!offerInfo || !activeCall) return;

    const currentVault = vaultDataRef.current;
    const useLowVideo =
      currentVault?.settings.dataSaverCalls || powerNet.effectiveBandwidthSaver;

    setActiveCall((c) => (c ? { ...c, state: 'connecting' } : null));
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video:
          activeCall.mode === 'video'
            ? useLowVideo
              ? { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 20 } }
              : { width: { ideal: 1280 }, height: { ideal: 720 } }
            : false,
      });
      setLocalStream(stream);
    } catch {
      notify('Microphone access is required to answer.');
      handleEndCall();
      return;
    }

    try {
      const iceServers = await getCallIceServers();
      if (!activeCallRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const pc = new RTCPeerConnection({
        iceServers,
        iceCandidatePoolSize: 4,
        bundlePolicy: 'max-bundle',
        rtcpMuxPolicy: 'require',
      });
      callPcRef.current = pc;
      pc.ontrack = (ev) => {
        const rStream = remoteStreamRef.current || new MediaStream();
        if (!rStream.getTracks().some((t) => t.id === ev.track.id)) {
          rStream.addTrack(ev.track);
        }
        remoteStreamRef.current = rStream;
        setRemoteStream(new MediaStream(rStream.getTracks()));
        ev.track.onunmute = () => {
          if (remoteStreamRef.current) {
            setRemoteStream(new MediaStream(remoteStreamRef.current.getTracks()));
          }
        };
      };
      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          transportClient.sendCallSignal(offerInfo.fromRendezvousId, {
            candidate: ev.candidate.toJSON(),
          });
        }
      };
      let iceRestartTimer: ReturnType<typeof setTimeout> | null = null;
      const handleStateUpdate = () => {
        const ice = pc.iceConnectionState;
        const conn = pc.connectionState;
        if (ice === 'connected' || ice === 'completed' || conn === 'connected') {
          if (iceRestartTimer) {
            clearTimeout(iceRestartTimer);
            iceRestartTimer = null;
          }
          callIceRestartedRef.current = false;
          setActiveCall((c) =>
            c && c.state !== 'connected' ? { ...c, state: 'connected', startedAt: Date.now() } : c
          );
        } else if (ice === 'disconnected') {
          if (!iceRestartTimer) {
            iceRestartTimer = setTimeout(() => {
              iceRestartTimer = null;
              transportClient.sendCallSignal(offerInfo.fromRendezvousId, {
                callEvent: 'ice-restart-request',
              });
            }, 2200);
          }
        } else if (ice === 'failed' || conn === 'failed') {
          if (iceRestartTimer) {
            clearTimeout(iceRestartTimer);
            iceRestartTimer = null;
          }
          if (!callIceRestartedRef.current) {
            callIceRestartedRef.current = true;
            transportClient.sendCallSignal(offerInfo.fromRendezvousId, {
              callEvent: 'ice-restart-request',
            });
          } else {
            notify('Waiting for network path (strict NAT/firewall may need a TURN relay).');
          }
        }
      };
      pc.oniceconnectionstatechange = handleStateUpdate;
      pc.onconnectionstatechange = handleStateUpdate;

      await pc.setRemoteDescription(new RTCSessionDescription(offerInfo.sdp));
      stream.getTracks().forEach((track) => pc.addTrack(track, stream!));
      void applyOpusSpeechPriority(pc, useLowVideo);
      const queuedIce = pendingIceCandidatesRef.current.get(offerInfo.fromRendezvousId) || [];
      pendingIceCandidatesRef.current.delete(offerInfo.fromRendezvousId);
      for (const cand of queuedIce) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(cand));
        } catch {
          // Ignore stale ICE
        }
      }
      const answer = await pc.createAnswer();
      const tunedAnswerSdp = preferOpusFecSdp(answer.sdp);
      await pc.setLocalDescription({ type: answer.type, sdp: tunedAnswerSdp });
      transportClient.sendCallSignal(offerInfo.fromRendezvousId, {
        sdp: pc.localDescription?.toJSON(),
      });
      const isConnectedNow = pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed';
      if (isConnectedNow) {
        setActiveCall((c) => (c ? { ...c, state: 'connected', startedAt: Date.now() } : null));
      }
    } catch {
      handleEndCall();
    }
  }, [activeCall, handleEndCall, notify, powerNet.effectiveBandwidthSaver]);

  // Update self profile name/photo and immediately broadcast to EVERY added contact
  const handleUpdateProfile = useCallback(
    async (patch: { displayName?: string; avatarDataUrl?: string }) => {
      const current = vaultDataRef.current;
      if (!current) return;
      const nextIdentity = {
        ...current.identity,
        displayName: patch.displayName ?? current.identity.displayName,
        avatarDataUrl: patch.avatarDataUrl ?? current.identity.avatarDataUrl,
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
      const contact = current.contacts.find((c) => c.id === contactId);
      if (!contact) return;

      const msg: ChatMessage = {
        id: `sketch-${crypto.randomUUID()}`,
        chatId: contactId,
        sender: 'me',
        type: 'sketch',
        text: 'Sketch',
        timestamp: Date.now(),
        status: 'queued',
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
    [mutateVault, notify, transmitMessage]
  );

  const handleSendSticker = useCallback(
    (contactId: string, dataUrl: string, label?: string) => {
      const current = vaultDataRef.current;
      if (!current) return;
      const contact = current.contacts.find((c) => c.id === contactId);
      if (!contact) return;

      const msg: ChatMessage = {
        id: `stk-${crypto.randomUUID()}`,
        chatId: contactId,
        sender: 'me',
        type: 'sticker',
        text: label || 'Sticker',
        timestamp: Date.now(),
        status: 'queued',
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
    [mutateVault, transmitMessage]
  );

  const handleSendGif = useCallback(
    (contactId: string, gifUrl: string, title: string) => {
      const current = vaultDataRef.current;
      if (!current) return;
      const contact = current.contacts.find((c) => c.id === contactId);
      if (!contact) return;

      const msg: ChatMessage = {
        id: `gif-${crypto.randomUUID()}`,
        chatId: contactId,
        sender: 'me',
        type: 'gif',
        text: title || 'GIF',
        timestamp: Date.now(),
        status: 'queued',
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
    [mutateVault, transmitMessage]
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

  // Unlock Handlers (Real Hardware BiometricPrompt + Android Keystore / Strict WebAuthn + 6-digit PIN)
  const handleUnlockWithPin = async (pin: string) => {
    if (!vaultEnvelope) throw new Error('No account found');
    const { rawDek, vaultData: unlocked } = await unlockEncryptedVault(pin, vaultEnvelope);
    dekRef.current = rawDek;
    sessionPinRef.current = pin;
    fingerprintPinCacheRef.current = pin;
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
    () => (vaultData?.contacts || []).reduce((sum, c) => sum + c.unreadCount, 0),
    [vaultData?.contacts]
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

  const activeContact = useMemo(
    () => (openChatId && vaultData ? vaultData.contacts.find((c) => c.id === openChatId) || null : null),
    [openChatId, vaultData]
  );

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
                        onSendVoice={(cid, dur, wf, url) => void handleSendVoice(cid, dur, wf, url)}
                        onSendPhoto={(cid, payload) => void handleSendPhoto(cid, payload)}
                        onSendFile={(cid, payload) => void handleSendFile(cid, payload)}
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
                            handleSendGif(targetId, {
                              url: message.attachment.gifUrl,
                              title: message.text || 'GIF',
                            });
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
                            void (localId ? getLocalMediaRecord(localId) : Promise.resolve(null)).then(
                              (data) => {
                                const url = data || message.attachment?.lightDataUrl || '';
                                if (url) {
                                  void handleSendFile(targetId, {
                                    fileName: message.attachment?.fileName || 'file',
                                    fileSizeBytes: message.attachment?.fileSizeBytes || url.length,
                                    mimeType:
                                      message.attachment?.mimeType || 'application/octet-stream',
                                    dataUrl: url,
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
                      />
                    ) : activeTab === 'chats' ? (
                      <ChatListTab
                        key="tab-chats"
                        identity={vaultData.identity}
                        contacts={vaultData.contacts}
                        messagesByChat={vaultData.messages}
                        unseenMomentOwnerIds={unseenMomentOwnerIds}
                        isOnline={isOnline}
                        connectionState={connectionState}
                        showActiveStatus={vaultData.settings.showActiveStatus}
                        onSelectChat={handleSelectChat}
                        onOpenAddContact={() => setAddContactOpen(true)}
                        onOpenMoments={() => setActiveTab('moments')}
                        onRetryConnect={() => {
                          transportClient.reconnectNow();
                          notify('Reconnecting…');
                        }}
                        onLockNow={lockVault}
                        onShareInvite={handleShareInvite}
                        onSecureCopy={handleSecureCopy}
                        onSaveNickname={handleSaveNickname}
                        onClearConversation={handleClearConversation}
                        onBlockContact={handleBlockContact}
                        onRemoveContact={handleRemoveContact}
                      />
                    ) : activeTab === 'calls' ? (
                      <CallsTab
                        key="tab-calls"
                        calls={vaultData.calls}
                        contacts={vaultData.contacts}
                        showActiveStatus={vaultData.settings.showActiveStatus}
                        onStartCall={handleStartCall}
                        onDeleteCall={handleDeleteCall}
                        onClearCalls={handleClearCalls}
                        onOpenAddContact={() => setAddContactOpen(true)}
                      />
                    ) : activeTab === 'moments' ? (
                      <MomentsTab
                        key="tab-moments"
                        identity={vaultData.identity}
                        contacts={vaultData.contacts}
                        moments={vaultData.moments}
                        batterySaver={powerNet.effectiveBatterySaver}
                        bandwidthSaver={powerNet.effectiveBandwidthSaver}
                        onPublishMoment={(img, cap, life) => void handlePublishMoment(img, cap, life)}
                        onMarkMomentSeen={handleMarkMomentSeen}
                        onReactToMoment={handleReactToMoment}
                        onReplyToMoment={handleReplyToMoment}
                        onDismissSeenMoment={handleDismissSeenMoment}
                        onDeleteOwnMoment={handleDeleteOwnMoment}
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
                        onChangePin={async (newPin) => {
                          if (!dekRef.current || !vaultDataRef.current) return;
                          sessionPinRef.current = newPin;
                          fingerprintPinCacheRef.current = newPin;
                          if (vaultDataRef.current.settings.fingerprintEnabled) {
                            syncNativeBiometricPin(newPin);
                          }
                          const env = await saveEncryptedVault(
                            newPin,
                            dekRef.current,
                            vaultDataRef.current
                          );
                          setVaultEnvelope(env);
                          void refreshSecurityCapabilities();
                          notify('PIN updated.');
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
                          const env = await saveEncryptedVault(
                            sessionPinRef.current,
                            dekRef.current,
                            normalized
                          );
                          setVaultEnvelope(env);
                          setVaultData(normalized);
                        }}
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
                    className="shrink-0 min-h-[78px] pt-2.5 pb-[calc(1.2rem+env(safe-area-inset-bottom))] px-3 bg-[var(--shush-bg)]/98 backdrop-blur-md border-t border-[var(--shush-border)]/80 grid grid-cols-4 items-center z-30"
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
                            setActiveTab(item.id);
                          }}
                          className="relative min-h-[54px] flex flex-col items-center justify-center gap-1.5 transition-colors active:scale-95"
                        >
                          <div
                            className={`relative w-16 h-9 rounded-full flex items-center justify-center transition-colors ${
                              active
                                ? 'bg-[var(--shush-accent-soft)] text-[var(--shush-accent)]'
                                : 'text-[var(--shush-muted)] hover:text-[var(--shush-fg)]'
                            }`}
                          >
                            <Icon className="w-[25px] h-[25px]" active={active} />
                            {item.id === 'chats' && totalUnread > 0 && (
                              <span className="absolute -top-0.5 right-1.5 min-w-[19px] h-[19px] px-1 rounded-full shush-brand-gradient text-[var(--shush-accent-fg)] text-[10.5px] font-mono font-bold tabular-nums flex items-center justify-center">
                                {totalUnread}
                              </span>
                            )}
                            {item.id === 'moments' && unseenMomentOwnerIds.size > 0 && (
                              <span className="absolute top-1 right-2.5 w-2.5 h-2.5 rounded-full bg-[var(--shush-accent)]" />
                            )}
                          </div>
                          <span
                            className={`text-[11.5px] leading-none tracking-tight ${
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
              {pendingExternalShare && vaultData && !isLocked && (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="absolute inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end justify-center p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
                  onClick={() => setPendingExternalShare('')}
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
                          Share to Shush Contact
                        </h3>
                        <p className="text-[11px] text-[var(--shush-muted)]">
                          Choose who should receive this shared content
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPendingExternalShare('')}
                        className="w-8 h-8 rounded-full bg-[var(--shush-elevated)] flex items-center justify-center text-[var(--shush-muted)]"
                        aria-label="Cancel share"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="p-3 rounded-2xl bg-[var(--shush-bg)] border border-[var(--shush-border)] text-xs text-[var(--shush-fg)] whitespace-pre-wrap break-words max-h-24 overflow-y-auto">
                      {pendingExternalShare}
                    </div>

                    {vaultData.contacts.length === 0 ? (
                      <div className="py-4 text-center space-y-2">
                        <p className="text-xs text-[var(--shush-muted)]">
                          Add a contact first to forward shared items.
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setPendingExternalShare('');
                            setAddContactOpen(true);
                          }}
                          className="h-9 px-4 rounded-xl shush-brand-gradient text-[var(--shush-accent-fg)] text-xs font-semibold"
                        >
                          Add Contact
                        </button>
                      </div>
                    ) : (
                      <div className="max-h-56 overflow-y-auto space-y-1.5">
                        {vaultData.contacts.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => {
                              handleSendText(c.id, pendingExternalShare);
                              setPendingExternalShare('');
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
                    )}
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
                  onSecureCopy={handleSecureCopy}
                  onShareInvite={handleShareInvite}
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
                  onToggleMute={() => {
                    setActiveCall((c) => {
                      if (!c) return null;
                      const nextMuted = !c.isMuted;
                      localStream?.getAudioTracks().forEach((t) => {
                        t.enabled = !nextMuted;
                      });
                      return { ...c, isMuted: nextMuted };
                    });
                  }}
                  onToggleSpeaker={() =>
                    setActiveCall((c) => (c ? { ...c, isSpeakerOn: !c.isSpeakerOn } : null))
                  }
                  onToggleVideo={() => {
                    const pc = callPcRef.current;
                    const existingTracks = localStream?.getVideoTracks() || [];
                    if (existingTracks.length > 0) {
                      setActiveCall((c) => {
                        if (!c) return null;
                        const nextVid = !c.isVideoEnabled;
                        existingTracks.forEach((t) => {
                          t.enabled = nextVid;
                        });
                        return { ...c, isVideoEnabled: nextVid, voiceFirstFallback: false };
                      });
                    } else if (pc && activeCallContact) {
                      // Upgrade voice call to video mid-call
                      void navigator.mediaDevices
                        .getUserMedia({ video: { facingMode: callFacingModeRef.current } })
                        .then(async (vidStream) => {
                          const vTrack = vidStream.getVideoTracks()[0];
                          if (!vTrack) return;
                          const merged = new MediaStream([
                            ...(localStream?.getTracks() || []),
                            vTrack,
                          ]);
                          setLocalStream(merged);
                          pc.addTrack(vTrack, merged);
                          const offer = await pc.createOffer();
                          await pc.setLocalDescription(offer);
                          transportClient.sendCallSignal(activeCallContact.rendezvousId, {
                            sdp: pc.localDescription?.toJSON(),
                          });
                          setActiveCall((c) =>
                            c ? { ...c, isVideoEnabled: true, mode: 'video', voiceFirstFallback: false } : null
                          );
                        })
                        .catch(() => notify('Allow camera access to switch to video.'));
                    }
                  }}
                  onFlipCamera={() => {
                    const pc = callPcRef.current;
                    const nextMode = callFacingModeRef.current === 'user' ? 'environment' : 'user';
                    callFacingModeRef.current = nextMode;
                    void navigator.mediaDevices
                      .getUserMedia({ video: { facingMode: { ideal: nextMode } } })
                      .then(async (newStream) => {
                        const newTrack = newStream.getVideoTracks()[0];
                        if (!newTrack) return;
                        localStream?.getVideoTracks().forEach((t) => t.stop());
                        const audioTracks = localStream?.getAudioTracks() || [];
                        setLocalStream(new MediaStream([...audioTracks, newTrack]));
                        const sender = pc?.getSenders().find((s) => s.track?.kind === 'video');
                        if (sender) {
                          await sender.replaceTrack(newTrack);
                        }
                      })
                      .catch(() => notify('Could not switch camera on this device.'));
                  }}
                  onTogglePiP={() => setActiveCall((c) => (c ? { ...c, isPiP: !c.isPiP } : null))}
                  onAcceptIncoming={
                    activeCall.direction === 'incoming' && activeCall.state === 'ringing'
                      ? () => void handleAcceptIncomingCall()
                      : undefined
                  }
                  onEndCall={handleEndCall}
                />
              )}
            </AnimatePresence>

            <AnimatePresence>
              {isLocked && (
                <VaultLockScreen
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
