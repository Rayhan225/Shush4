import type {
  ContactCardData,
  DeliveryStatus,
  DisappearingTimerSec,
  LocationData,
  MessageType,
  MomentLifetime,
  MomentMediaKind,
  NotificationPrivacyMode,
  NotificationToneId,
  PingKind,
  PollData,
  QuietHoursConfig,
  SketchStroke,
  StickerPack,
  VibratePatternId,
  VideoNoteData,
  WatchTogetherEvent,
} from '../types/shush';
import { sha256Hex } from '../crypto/vault';
import {
  clearChunkCheckpoints,
  getChunkCheckpoint,
  putChunkCheckpoint,
} from '../storage/mediaStore';
import {
  apiUrl,
  getRelayWsUrl,
  getShushAndroidBridge,
  isNativeCapacitorRuntime,
} from '../config/relayEndpoint';
import { MqttMeshRelay, type MqttMeshState } from './mqttMeshRelay';
import { assembleSwarmDataChunks, encodeSwarmParityChunks } from './swarmParity';

export type TransportConnectionState = 'connected' | 'connecting' | 'offline';

export interface IncomingRelayEnvelope {
  messageId: string;
  senderRendezvousId: string;
  senderDisplayName: string;
  senderHandle: string;
  senderPublicKeyJwk?: JsonWebKey;
  ciphertext: string;
  iv: string;
  timestamp: number;
}

export interface IncomingProfileUpdate {
  senderRendezvousId: string;
  senderPublicKeyJwk?: JsonWebKey;
  ciphertext: string;
  iv: string;
  timestamp: number;
}

export interface IncomingContactAdd {
  addId: string;
  senderRendezvousId: string;
  senderDisplayName: string;
  senderHandle: string;
  senderPublicKeyJwk?: JsonWebKey;
  ciphertext?: string;
  iv?: string;
  isReply?: boolean;
  timestamp: number;
}

export interface IncomingMomentPacket {
  momentId: string;
  senderRendezvousId: string;
  senderPublicKeyJwk?: JsonWebKey;
  ciphertext: string;
  iv: string;
  timestamp: number;
}

export interface IncomingMomentSeen {
  momentId: string;
  viewerRendezvousId: string;
  seenAt: number;
}

export interface IncomingMomentReaction {
  momentId: string;
  reactorRendezvousId: string;
  emoji: string;
  reactedAt: number;
}

export interface IncomingReceipt {
  messageId: string;
  fromRendezvousId: string;
  status: DeliveryStatus;
  custodyHeld?: boolean;
}

export interface IncomingSignal {
  fromRendezvousId: string;
  signal: Record<string, unknown>;
  callMeta?: {
    mode: 'voice' | 'video';
    callerName?: string;
    callerHandle?: string;
  };
}

export interface IncomingPingTap {
  pingId: string;
  senderRendezvousId: string;
  senderDisplayName: string;
  kind: PingKind;
  timestamp: number;
}

export interface IncomingSketchEvent {
  fromRendezvousId: string;
  action: 'open' | 'joined' | 'close' | 'stroke' | 'undo' | 'clear';
  stroke?: SketchStroke;
  strokeId?: string;
  timestamp: number;
}

export interface IncomingWatchSync {
  fromRendezvousId: string;
  event: WatchTogetherEvent;
}

export interface DecryptedPeerWireMessage {
  messageId: string;
  type: MessageType;
  text: string;
  timestamp: number;
  replyTo?: { messageId: string; senderName: string; preview: string; momentId?: string };
  voiceDurationSec?: number;
  voiceWaveform?: number[];
  voiceAudioDataUrl?: string;
  fileName?: string;
  fileSizeBytes?: number;
  mimeType?: string;
  microPreviewDataUrl?: string;
  lightDataUrl?: string;
  lightBytes?: number;
  hdAvailable?: boolean;
  hdBytes?: number;
  hdBlobId?: string;
  hdKeyB64?: string;
  hdChunkCount?: number;
  gifUrl?: string;
  stickerDataUrl?: string;
  sharedPack?: StickerPack;
  // Zero-server P2P file transfer manifest fields
  transferId?: string;
  transferMode?: 'p2p' | 'blob';
  totalChunks?: number;
  sha256?: string;
  // Extended E2E in-chat messaging & sync actions
  wireAction?: 'message' | 'edit' | 'poll-vote' | 'view-once-opened' | 'disappearing-timer';
  targetMessageId?: string;
  editedText?: string;
  editedAt?: number;
  poll?: PollData;
  pollOptionIds?: string[];
  location?: LocationData;
  contactCard?: ContactCardData;
  videoNote?: VideoNoteData;
  voiceTranscript?: string;
  viewOnce?: boolean;
  albumGroupId?: string;
  silent?: boolean;
  expiresAt?: number;
  disappearingTimerSec?: DisappearingTimerSec;
}

export interface DecryptedProfilePayload {
  displayName: string;
  handle: string;
  avatarDataUrl?: string;
  bio?: string;
  statusEmoji?: string;
  updatedAt: number;
}

export interface DecryptedMomentPayload {
  momentId: string;
  mediaKind?: MomentMediaKind;
  imageDataUrl: string;
  videoDataUrl?: string;
  textBg?: string;
  textFont?: string;
  textContent?: string;
  caption?: string;
  createdAt: number;
  expiresAt: number;
  lifetime: MomentLifetime;
}

interface DtnDropBoxBundle {
  bundleId: string;
  targetRendezvousId: string;
  frame: Record<string, unknown>;
  hopsRemaining: number;
  expiresAt: number;
}

type TransportListenerMap = {
  connected: (onlinePeers: string[]) => void;
  disconnected: () => void;
  connectionState: (state: TransportConnectionState) => void;
  presence: (rendezvousId: string, online: boolean, publicKeyJwk?: JsonWebKey) => void;
  typing: (rendezvousId: string, isTyping: boolean) => void;
  directP2PState: (rendezvousId: string, open: boolean) => void;
  envelope: (env: IncomingRelayEnvelope) => void;
  profileUpdate: (upd: IncomingProfileUpdate) => void;
  contactAdd: (add: IncomingContactAdd) => void;
  contactRemove: (rem: { remId: string; senderRendezvousId: string; timestamp: number }) => void;
  chatClear: (clr: { clearId: string; senderRendezvousId: string; timestamp: number }) => void;
  callMissed: (missed: {
    callId: string;
    senderRendezvousId: string;
    senderDisplayName: string;
    mode: 'voice' | 'video';
    timestamp: number;
  }) => void;
  messageUnsend: (unsend: { messageId: string; senderRendezvousId: string; timestamp: number }) => void;
  momentReceive: (pkt: IncomingMomentPacket) => void;
  momentSeen: (seen: IncomingMomentSeen) => void;
  momentReact: (react: IncomingMomentReaction) => void;
  receipt: (rcpt: IncomingReceipt) => void;
  signal: (sig: IncomingSignal) => void;
  p2pFileSignal: (fromRendezvousId: string, signal: Record<string, unknown>) => void;
  callMedia: (msg: { fromRendezvousId: string; frame: Record<string, unknown> }) => void;
  callMediaBinary: (msg: { fromRendezvousId: string; packet: Uint8Array }) => void;
  pingTap: (ping: IncomingPingTap) => void;
  sketchEvent: (ev: IncomingSketchEvent) => void;
  watchSync: (sync: IncomingWatchSync) => void;
  contactsSyncResult: (blob: { ciphertext: string; iv: string; updatedAt: number } | null) => void;
};

let globalHapticsEnabled = true;

export function setHapticsEnabled(enabled: boolean) {
  globalHapticsEnabled = enabled;
}

export function hapticTick(pattern: number | number[] = 10) {
  if (!globalHapticsEnabled) return;
  try {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignore unsupported devices
  }
}

// Gentle Web Audio chime for incoming global Ping / Tap (no external audio file needed)
export function playGentlePingChime(kind: PingKind = 'ping') {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    const freqs =
      kind === 'thinking'
        ? [523.25, 659.25, 783.99]
        : kind === 'tap'
          ? [660, 880]
          : [587.33, 880];

    osc.frequency.setValueAtTime(freqs[0], now);
    if (freqs[1]) osc.frequency.exponentialRampToValueAtTime(freqs[1], now + 0.11);
    if (freqs[2]) osc.frequency.exponentialRampToValueAtTime(freqs[2], now + 0.22);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.11, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.38);
    osc.onended = () => {
      void ctx.close().catch(() => {});
    };
  } catch {
    // Audio playback blocked before user gesture
  }
}

export function playNotificationTone(tone: NotificationToneId = 'chime') {
  if (tone === 'silent') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    if (tone === 'bamboo') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(440, now);
      osc.frequency.exponentialRampToValueAtTime(587.33, now + 0.09);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.14, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.24);
    } else if (tone === 'bell') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(987.77, now);
      osc.frequency.exponentialRampToValueAtTime(1318.51, now + 0.14);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.11, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.48);
    } else if (tone === 'pulse') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.setValueAtTime(659.25, now + 0.1);
      osc.frequency.setValueAtTime(783.99, now + 0.2);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.12, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.38);
    } else {
      // 'chime'
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, now);
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.12);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.11, now + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.35);
    }
    osc.onended = () => {
      void ctx.close().catch(() => {});
    };
  } catch {
    // Ignore autoplay errors
  }
}

export function playCustomVibrate(pattern: VibratePatternId = 'default') {
  if (pattern === 'off') return;
  if (pattern === 'short') hapticTick(18);
  else if (pattern === 'double') hapticTick([25, 65, 25]);
  else hapticTick([16, 40, 16]);
}

export function isQuietHoursActive(config?: QuietHoursConfig, now = new Date()): boolean {
  if (!config?.enabled) return false;
  const hour = now.getHours();
  const { startHour, endHour } = config;
  if (startHour === endHour) return true;
  if (startHour < endHour) {
    return hour >= startHour && hour < endHour;
  }
  return hour >= startHour || hour < endHour;
}

export function formatNotificationByPrivacy(
  senderName: string,
  messageBody: string,
  privacy: NotificationPrivacyMode = 'full'
): { title: string; body: string } {
  if (privacy === 'hidden') {
    return { title: 'Shush', body: 'New encrypted message' };
  }
  if (privacy === 'name-only') {
    return { title: senderName, body: 'New message' };
  }
  return { title: senderName, body: messageBody };
}

// Show OS/Browser notification with custom monochrome Shush notification icon (prefers ServiceWorkerRegistration for Android/PWA background reliability)
export function showShushNotification(
  title: string,
  body: string,
  tag?: string,
  opts?: { requireInteraction?: boolean; silent?: boolean }
) {
  try {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;
    const notifOptions: NotificationOptions = {
      body,
      tag: tag || 'shush-alert',
      icon: '/shush-notification-icon.svg',
      badge: '/shush-notification-icon.svg',
      silent: Boolean(opts?.silent),
      requireInteraction: Boolean(opts?.requireInteraction),
      data: { url: '/' },
    };

    if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
      void navigator.serviceWorker.ready
        .then((reg) => reg.showNotification(title, notifOptions))
        .catch(() => {
          try {
            new Notification(title, notifOptions);
          } catch {
            // Ignore
          }
        });
      return;
    }

    new Notification(title, notifOptions);
  } catch {
    // Ignore unsupported notification environments
  }
}

export function clearShushNotifications(tag?: string) {
  try {
    if (!tag || tag.startsWith('incoming-call-') || tag.startsWith('msg-')) {
      getShushAndroidBridge()?.clearNotifications?.();
    }
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      void navigator.serviceWorker.ready
        .then((reg) => reg.getNotifications(tag ? { tag } : undefined))
        .then((list) => list.forEach((n) => n.close()))
        .catch(() => undefined);
    }
  } catch {
    // Ignore
  }
}

// Check & claim unique identity on server (instant local pass inside standalone Android APK)
export async function checkIdentityAvailable(
  rendezvousId: string
): Promise<{ available: boolean; offline?: boolean }> {
  if (isNativeCapacitorRuntime()) {
    return { available: true };
  }
  try {
    const res = await fetch(apiUrl(`/api/identity/check/${encodeURIComponent(rendezvousId)}`));
    if (!res.ok) return { available: true, offline: true };
    const data = (await res.json()) as { available?: boolean };
    return { available: data.available !== false };
  } catch {
    return { available: true, offline: true };
  }
}

export async function claimUniqueIdentity(
  rendezvousId: string,
  publicKeyJwk: JsonWebKey
): Promise<{ ok: boolean; error?: string; offline?: boolean }> {
  if (isNativeCapacitorRuntime()) {
    return { ok: true };
  }
  try {
    const res = await fetch(apiUrl('/api/identity/claim'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rendezvousId, publicKeyJwk }),
    });
    if (res.status === 409) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      return {
        ok: false,
        error: err.error || 'That username & code is already taken. Try a different code.',
      };
    }
    return { ok: res.ok };
  } catch {
    return { ok: true, offline: true };
  }
}

const CHUNK_SIZE_CHARS = 240_000;
const MAX_DTN_DROPBOX_ITEMS = 24;
const MAX_DTN_PAYLOAD_BYTES = 32_768;

function detectDeviceOnline(): boolean {
  if (typeof window === 'undefined') return true;
  const bridge = getShushAndroidBridge();
  if (bridge?.isOnline) {
    try {
      return Boolean(bridge.isOnline());
    } catch {
      // Fallback to navigator.onLine
    }
  }
  if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
    return navigator.onLine;
  }
  return true;
}

export class ShushTransportClient {
  private ws: WebSocket | null = null;
  private mesh: MqttMeshRelay;
  private meshState: MqttMeshState = 'offline';
  private wsState: TransportConnectionState = 'offline';
  private lastEmittedState: TransportConnectionState = 'offline';
  private deviceHasNetwork = detectDeviceOnline();
  private useSameOriginWs = !isNativeCapacitorRuntime();

  private localBus: BroadcastChannel | null = null;
  private rendezvousId: string | null = null;
  private publicKeyJwk: JsonWebKey | undefined;
  private showActiveStatus = true;
  private powerSave = false;
  private backgrounded = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectDelay = 600;
  private destroyed = false;
  private listeners: Partial<TransportListenerMap> = {};
  private pendingWsSends: string[] = [];
  private pendingMeshPublishes: Array<{
    targetId: string;
    frame: Record<string, unknown>;
    queueForOffline: boolean;
    packetId?: string;
  }> = [];

  private seenFrameIds = new Set<string>();
  private dtnDropBox = new Map<string, DtnDropBoxBundle>();
  private knownContactIds = new Set<string>();
  private lastPrewarmAt = new Map<string, number>();

  private peerConnections = new Map<string, RTCPeerConnection>();
  private dataChannels = new Map<string, RTCDataChannel>();
  private callActive = false;

  public setCallActive(active: boolean) {
    this.callActive = active;
  }

  constructor() {
    this.mesh = new MqttMeshRelay({
      onStateChange: (state) => {
        const wasConnected = this.connected;
        this.meshState = state;
        if (state === 'connected') {
          this.flushPendingMeshPublishes();
          this.flushDtnDropBoxOverRelay();
        }
        this.reconcileConnectionState(wasConnected);
      },
      onPacket: (packet) => {
        this.dispatchIncomingFrame(packet);
      },
      onPresence: (peerId, online, pubKey) => {
        this.listeners.presence?.(peerId, online, pubKey);
        if (online && peerId && peerId !== this.rendezvousId && !this.powerSave && !this.backgrounded) {
          void this.ensureDirectDataChannel(peerId);
        }
      },
    });
  }

  private handleNetworkTransition = (online: boolean) => {
    const wasOnline = this.deviceHasNetwork;
    this.deviceHasNetwork = online;

    if (!online) {
      // Device genuinely lost connectivity (airplane mode / no cellular / no Wi-Fi)
      // Immediately pause reconnect loops so battery stays cool & UI calmly shows "Offline"
      if (this.reconnectTimer) {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }
      this.mesh.pauseForOffline();
      if (this.ws) {
        try {
          this.ws.onclose = null;
          this.ws.onerror = null;
          this.ws.close();
        } catch {
          // Ignore
        }
        this.ws = null;
      }
      const wasConnected = this.connected;
      this.wsState = 'offline';
      this.meshState = 'offline';
      this.reconcileConnectionState(wasConnected);
      return;
    }

    // Device has network again (or switched Wi-Fi <-> 5G) -> resume immediately!
    if (!this.destroyed && this.rendezvousId) {
      this.mesh.resumeFromOnline();
      if (this.useSameOriginWs && (!wasOnline || this.wsState !== 'connected')) {
        this.reconnectDelay = 450;
        this.connectSameOriginWs();
      }
    }
  };

  private onlineEventHandler = () => {
    this.handleNetworkTransition(true);
  };

  private offlineEventHandler = () => {
    this.handleNetworkTransition(false);
  };

  private nativeNetworkHandler = (ev: Event) => {
    const detail = (ev as CustomEvent<{ online?: boolean; transport?: string }>).detail;
    if (!detail || typeof detail.online !== 'boolean') return;
    this.handleNetworkTransition(detail.online);
  };

  private reconcileConnectionState(wasConnected: boolean) {
    const nowConnected = this.connected;
    let nextState: TransportConnectionState;

    if (!this.deviceHasNetwork) {
      nextState = 'offline';
    } else if (nowConnected) {
      nextState = 'connected';
    } else if (this.meshState === 'connecting' || (this.useSameOriginWs && this.wsState === 'connecting')) {
      nextState = 'connecting';
    } else {
      nextState = 'offline';
    }

    if (nextState !== this.lastEmittedState) {
      this.lastEmittedState = nextState;
      this.listeners.connectionState?.(nextState);
    }

    if (!wasConnected && nowConnected) {
      this.listeners.connected?.([]);
    } else if (wasConnected && !nowConnected) {
      this.listeners.disconnected?.();
    }
  }

  public getConnectionState(): TransportConnectionState {
    return this.lastEmittedState;
  }

  public setListeners(listeners: Partial<TransportListenerMap>) {
    this.listeners = { ...this.listeners, ...listeners };
  }

  public setKnownContacts(contactRendezvousIds: string[]) {
    this.knownContactIds = new Set(contactRendezvousIds);
    this.mesh.watchPeers(contactRendezvousIds);
  }

  public setPresenceVisibility(showActiveStatus: boolean) {
    this.showActiveStatus = showActiveStatus;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.sendWsRaw({ type: 'presence:visibility', showActiveStatus });
    }
  }

  public setPowerProfile(opts: { powerSave: boolean; backgrounded: boolean }) {
    const changed = this.powerSave !== opts.powerSave || this.backgrounded !== opts.backgrounded;
    this.powerSave = opts.powerSave;
    this.backgrounded = opts.backgrounded;
    if (changed) {
      this.mesh.setLowPowerMode(this.powerSave || this.backgrounded);
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.sendWsRaw({ type: 'power:state', powerSave: this.powerSave || this.backgrounded });
      }
    }
  }

  public connect(rendezvousId: string, publicKeyJwk?: JsonWebKey, showActiveStatus = true) {
    const idChanged = this.rendezvousId !== rendezvousId;
    this.rendezvousId = rendezvousId;
    this.publicKeyJwk = publicKeyJwk;
    this.showActiveStatus = showActiveStatus;
    this.destroyed = false;
    this.deviceHasNetwork = detectDeviceOnline();
    this.useSameOriginWs = true;

    window.removeEventListener('online', this.onlineEventHandler);
    window.removeEventListener('offline', this.offlineEventHandler);
    window.removeEventListener('shush:network', this.nativeNetworkHandler as EventListener);
    window.addEventListener('online', this.onlineEventHandler);
    window.addEventListener('offline', this.offlineEventHandler);
    window.addEventListener('shush:network', this.nativeNetworkHandler as EventListener);

    if (!this.localBus && typeof BroadcastChannel !== 'undefined') {
      try {
        this.localBus = new BroadcastChannel('shush-local-link-v1');
        this.localBus.onmessage = (ev) => {
          const msg = ev.data as Record<string, unknown>;
          if (!msg) return;
          const type = String(msg.type || '');
          if (type === 'dtn:bundle') {
            this.handleIncomingDtnBundle(msg);
            return;
          }
          if (String(msg.targetRendezvousId || '') !== this.rendezvousId) return;
          this.dispatchIncomingFrame(msg);
        };
      } catch {
        this.localBus = null;
      }
    }

    if (!this.deviceHasNetwork) {
      this.mesh.pauseForOffline();
      this.wsState = 'offline';
      this.meshState = 'offline';
      this.reconcileConnectionState(false);
      return;
    }

    // 1. Always start the Serverless Global MQTT-WSS Mesh (works 101% standalone on ANY Wi-Fi / 4G / 5G!)
    if (this.mesh.getState() === 'offline' || idChanged) {
      this.mesh.start(rendezvousId, publicKeyJwk || null, Array.from(this.knownContactIds));
    } else {
      this.mesh.updateIdentity(rendezvousId, publicKeyJwk || null);
      this.mesh.watchPeers(Array.from(this.knownContactIds));
    }

    // 2. When running on Web (same-origin server.ts), ALSO maintain the local /ws relay
    if (this.useSameOriginWs) {
      this.connectSameOriginWs();
    }
  }

  private connectSameOriginWs() {
    if (!this.useSameOriginWs || this.destroyed || !this.deviceHasNetwork || !this.rendezvousId) {
      return;
    }

    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      if (this.ws.readyState === WebSocket.OPEN) {
        this.sendWsRaw({
          type: 'register',
          rendezvousId: this.rendezvousId,
          publicKeyJwk: this.publicKeyJwk,
          showActiveStatus: this.showActiveStatus,
          powerSave: this.powerSave || this.backgrounded,
        });
      }
      return;
    }

    const wsUrl = getRelayWsUrl();
    const wasConnected = this.connected;
    this.wsState = 'connecting';
    this.reconcileConnectionState(wasConnected);

    try {
      const ws = new WebSocket(wsUrl);
      ws.binaryType = 'arraybuffer';
      this.ws = ws;

      ws.onopen = () => {
        const prevConnected = this.connected;
        this.wsState = 'connected';
        this.reconnectDelay = 600;
        if (this.rendezvousId) {
          this.sendWsRaw({
            type: 'register',
            rendezvousId: this.rendezvousId,
            publicKeyJwk: this.publicKeyJwk,
            showActiveStatus: this.showActiveStatus,
            powerSave: this.powerSave || this.backgrounded,
          });
        }
        while (this.pendingWsSends.length > 0) {
          const queued = this.pendingWsSends.shift();
          if (queued && ws.readyState === WebSocket.OPEN) {
            ws.send(queued);
          }
        }
        this.flushDtnDropBoxOverRelay();
        this.reconcileConnectionState(prevConnected);
      };

      ws.onmessage = (event) => {
        if (event.data instanceof ArrayBuffer) {
          this.dispatchIncomingBinaryFrame(new Uint8Array(event.data));
          return;
        }
        if (event.data instanceof Blob) {
          void event.data.arrayBuffer().then((ab) => this.dispatchIncomingBinaryFrame(new Uint8Array(ab)));
          return;
        }
        try {
          const msg = JSON.parse(String(event.data)) as Record<string, unknown>;
          this.dispatchIncomingFrame(msg);
        } catch {
          // Ignore malformed JSON
        }
      };

      ws.onclose = (ev) => {
        if (this.ws === ws) this.ws = null;
        const prevConnected = this.connected;
        this.wsState = 'offline';
        this.reconcileConnectionState(prevConnected);

        if (!this.destroyed && this.deviceHasNetwork && ev.code !== 4001) {
          const cap = this.powerSave || this.backgrounded ? 15_000 : 6_000;
          const wait = this.powerSave || this.backgrounded
            ? Math.max(3000, this.reconnectDelay)
            : this.reconnectDelay;
          this.reconnectDelay = Math.min(cap, Math.round(this.reconnectDelay * 1.6));
          this.reconnectTimer = setTimeout(() => {
            this.connectSameOriginWs();
          }, wait);
        }
      };

      ws.onerror = () => {
        // Handled cleanly by onclose
      };
    } catch {
      this.wsState = 'offline';
    }
  }

  public reconnectNow() {
    if (!this.rendezvousId || this.destroyed) return;
    this.deviceHasNetwork = detectDeviceOnline();
    if (!this.deviceHasNetwork) {
      this.handleNetworkTransition(false);
      return;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnectDelay = 500;
    this.mesh.resumeFromOnline();
    if (this.useSameOriginWs) {
      this.connectSameOriginWs();
    }
  }

  private rememberFrameId(frameKey: string): boolean {
    if (!frameKey) return true;
    if (this.seenFrameIds.has(frameKey)) return false;
    this.seenFrameIds.add(frameKey);
    if (this.seenFrameIds.size > 600) {
      const first = this.seenFrameIds.values().next().value;
      if (first) this.seenFrameIds.delete(first);
    }
    return true;
  }

  private queueOrPublishMesh(
    targetId: string,
    frame: Record<string, unknown>,
    queueForOffline: boolean,
    packetId?: string
  ): boolean {
    if (!targetId) return false;
    if (this.mesh.isConnected()) {
      return this.mesh.publishToPeer(targetId, frame, { queueForOffline, packetId });
    }
    if (queueForOffline && this.pendingMeshPublishes.length < 180) {
      this.pendingMeshPublishes.push({ targetId, frame, queueForOffline, packetId });
    }
    return false;
  }

  private flushPendingMeshPublishes() {
    if (!this.mesh.isConnected() || this.pendingMeshPublishes.length === 0) return;
    const items = this.pendingMeshPublishes.splice(0, this.pendingMeshPublishes.length);
    for (const item of items) {
      this.mesh.publishToPeer(item.targetId, item.frame, {
        queueForOffline: item.queueForOffline,
        packetId: item.packetId,
      });
    }
  }

  private handleIncomingDtnBundle(msg: Record<string, unknown>) {
    const bundle = msg.bundle as DtnDropBoxBundle | undefined;
    if (!bundle || !bundle.bundleId || !bundle.targetRendezvousId || !bundle.frame) return;
    if (bundle.expiresAt <= Date.now()) return;

    if (bundle.targetRendezvousId === this.rendezvousId) {
      this.dispatchIncomingFrame(bundle.frame);
      return;
    }

    if (this.powerSave || bundle.hopsRemaining <= 0) return;
    if (!this.knownContactIds.has(bundle.targetRendezvousId)) return;
    if (this.dtnDropBox.has(bundle.bundleId)) return;

    const approxSize = JSON.stringify(bundle.frame).length;
    if (approxSize > MAX_DTN_PAYLOAD_BYTES) return;

    if (this.dtnDropBox.size >= MAX_DTN_DROPBOX_ITEMS) {
      const oldest = this.dtnDropBox.keys().next().value;
      if (oldest) this.dtnDropBox.delete(oldest);
    }
    this.dtnDropBox.set(bundle.bundleId, {
      ...bundle,
      hopsRemaining: bundle.hopsRemaining - 1,
    });

    if (this.connected) {
      this.flushDtnDropBoxOverRelay();
    }
  }

  private flushDtnDropBoxOverRelay() {
    const now = Date.now();
    for (const [id, b] of this.dtnDropBox.entries()) {
      if (b.expiresAt <= now) {
        this.dtnDropBox.delete(id);
        continue;
      }
      let flushed = false;
      if (this.mesh.isConnected()) {
        flushed = this.mesh.publishToPeer(b.targetRendezvousId, b.frame, {
          queueForOffline: true,
          packetId: b.bundleId,
        });
      }
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.sendWsRaw(b.frame);
        flushed = true;
      }
      if (flushed) {
        this.dtnDropBox.delete(id);
      }
    }
  }

  private dispatchIncomingFrame(msg: Record<string, unknown>) {
    const type = String(msg.type || '');

    if (type === 'ping') {
      this.sendWsRaw({ type: 'pong', ts: Date.now() });
      return;
    }

    if (type === 'registered') {
      const peers = Array.isArray(msg.onlinePeers) ? msg.onlinePeers.map(String) : [];
      this.listeners.connected?.(peers);
    } else if (type === 'presence:update') {
      const peerId = String(msg.rendezvousId || '');
      const online = Boolean(msg.online);
      this.listeners.presence?.(peerId, online, msg.publicKeyJwk as JsonWebKey | undefined);
      if (online && peerId && peerId !== this.rendezvousId && !this.powerSave && !this.backgrounded) {
        void this.ensureDirectDataChannel(peerId);
      }
    } else if (type === 'presence:result') {
      const statuses = (msg.statuses || {}) as Record<string, { online: boolean; publicKeyJwk?: JsonWebKey }>;
      for (const [id, st] of Object.entries(statuses)) {
        this.listeners.presence?.(id, st.online, st.publicKeyJwk);
        if (st.online && !this.powerSave && !this.backgrounded) {
          void this.ensureDirectDataChannel(id);
        }
      }
    } else if (type === 'typing:state') {
      this.listeners.typing?.(String(msg.fromRendezvousId || ''), Boolean(msg.isTyping));
    } else if (type === 'ping:tap') {
      const pid = String(msg.pingId || `${msg.senderRendezvousId}:${msg.timestamp}`);
      if (!this.rememberFrameId(`ping:${pid}`)) return;
      this.listeners.pingTap?.({
        pingId: pid,
        senderRendezvousId: String(msg.senderRendezvousId || ''),
        senderDisplayName: String(msg.senderDisplayName || 'Contact'),
        kind: (msg.kind as PingKind) || 'ping',
        timestamp: Number(msg.timestamp) || Date.now(),
      });
    } else if (type === 'sketch:event') {
      const sid = `${msg.fromRendezvousId}:${msg.action}:${msg.strokeId || msg.timestamp || ''}`;
      if (msg.action === 'stroke' && msg.strokeId && !this.rememberFrameId(`sketch:${sid}`)) return;
      this.listeners.sketchEvent?.({
        fromRendezvousId: String(msg.fromRendezvousId || ''),
        action: (msg.action as IncomingSketchEvent['action']) || 'stroke',
        stroke: msg.stroke as SketchStroke | undefined,
        strokeId: msg.strokeId ? String(msg.strokeId) : undefined,
        timestamp: Number(msg.timestamp) || Date.now(),
      });
    } else if (type === 'media:sync') {
      if (msg.event) {
        this.listeners.watchSync?.({
          fromRendezvousId: String(msg.fromRendezvousId || ''),
          event: msg.event as WatchTogetherEvent,
        });
      }
    } else if (type === 'relay:envelope') {
      const mid = String(msg.messageId || '');
      if (!this.rememberFrameId(`env:${mid}`)) return;
      this.listeners.envelope?.({
        messageId: mid,
        senderRendezvousId: String(msg.senderRendezvousId || ''),
        senderDisplayName: String(msg.senderDisplayName || 'Contact'),
        senderHandle: String(msg.senderHandle || ''),
        senderPublicKeyJwk: msg.senderPublicKeyJwk as JsonWebKey | undefined,
        ciphertext: String(msg.ciphertext || ''),
        iv: String(msg.iv || ''),
        timestamp: Number(msg.timestamp) || Date.now(),
      });
    } else if (type === 'contact:add') {
      const senderId = String(msg.senderRendezvousId || '');
      if (!senderId || senderId === this.rendezvousId) return;
      const aid = String(msg.addId || `cadd:${senderId}:${msg.isReply ? 'r' : 'i'}:${msg.timestamp}`);
      if (!this.rememberFrameId(`cadd:${aid}`)) return;
      this.listeners.contactAdd?.({
        addId: aid,
        senderRendezvousId: senderId,
        senderDisplayName: String(msg.senderDisplayName || 'Contact'),
        senderHandle: String(msg.senderHandle || ''),
        senderPublicKeyJwk: msg.senderPublicKeyJwk as JsonWebKey | undefined,
        ciphertext: msg.ciphertext ? String(msg.ciphertext) : undefined,
        iv: msg.iv ? String(msg.iv) : undefined,
        isReply: Boolean(msg.isReply),
        timestamp: Number(msg.timestamp) || Date.now(),
      });
    } else if (type === 'contact:remove') {
      const senderId = String(msg.senderRendezvousId || '');
      if (!senderId || senderId === this.rendezvousId) return;
      const remId = String(msg.remId || `crem:${senderId}:${msg.timestamp}`);
      if (!this.rememberFrameId(`crem:${remId}`)) return;
      this.listeners.contactRemove?.({
        remId,
        senderRendezvousId: senderId,
        timestamp: Number(msg.timestamp) || Date.now(),
      });
    } else if (type === 'chat:clear') {
      const senderId = String(msg.senderRendezvousId || '');
      if (!senderId || senderId === this.rendezvousId) return;
      const clearId = String(msg.clearId || `cclr:${senderId}:${msg.timestamp}`);
      if (!this.rememberFrameId(`cclr:${clearId}`)) return;
      this.listeners.chatClear?.({
        clearId,
        senderRendezvousId: senderId,
        timestamp: Number(msg.timestamp) || Date.now(),
      });
    } else if (type === 'call:missed') {
      const senderId = String(msg.senderRendezvousId || '');
      if (!senderId || senderId === this.rendezvousId) return;
      const callId = String(msg.callId || `cmiss:${senderId}:${msg.timestamp}`);
      if (!this.rememberFrameId(`cmiss:${callId}`)) return;
      this.listeners.callMissed?.({
        callId,
        senderRendezvousId: senderId,
        senderDisplayName: String(msg.senderDisplayName || 'Contact'),
        mode: msg.mode === 'video' ? 'video' : 'voice',
        timestamp: Number(msg.timestamp) || Date.now(),
      });
    } else if (type === 'msg:unsend') {
      const mid = String(msg.messageId || '');
      const senderId = String(msg.senderRendezvousId || '');
      if (!mid || !senderId) return;
      if (!this.rememberFrameId(`unsend:${mid}`)) return;
      this.listeners.messageUnsend?.({
        messageId: mid,
        senderRendezvousId: senderId,
        timestamp: Number(msg.timestamp) || Date.now(),
      });
    } else if (type === 'profile:update') {
      const uid = String(msg.updateId || `${msg.senderRendezvousId}:${msg.timestamp}`);
      if (!this.rememberFrameId(`prof:${uid}`)) return;
      this.listeners.profileUpdate?.({
        senderRendezvousId: String(msg.senderRendezvousId || ''),
        senderPublicKeyJwk: msg.senderPublicKeyJwk as JsonWebKey | undefined,
        ciphertext: String(msg.ciphertext || ''),
        iv: String(msg.iv || ''),
        timestamp: Number(msg.timestamp) || Date.now(),
      });
    } else if (type === 'moment:receive' || type === 'moment:send') {
      const mid = String(msg.momentId || '');
      if (!this.rememberFrameId(`mom:${mid}`)) return;
      this.listeners.momentReceive?.({
        momentId: mid,
        senderRendezvousId: String(msg.senderRendezvousId || ''),
        senderPublicKeyJwk: msg.senderPublicKeyJwk as JsonWebKey | undefined,
        ciphertext: String(msg.ciphertext || ''),
        iv: String(msg.iv || ''),
        timestamp: Number(msg.timestamp) || Date.now(),
      });
    } else if (type === 'moment:seen') {
      const viewer = String(msg.viewerRendezvousId || '');
      const mid = String(msg.momentId || '');
      if (!this.rememberFrameId(`mseen:${mid}:${viewer}`)) return;
      this.listeners.momentSeen?.({
        momentId: mid,
        viewerRendezvousId: viewer,
        seenAt: Number(msg.seenAt) || Date.now(),
      });
    } else if (type === 'moment:react') {
      const reactor = String(msg.reactorRendezvousId || '');
      const mid = String(msg.momentId || '');
      const emoji = String(msg.emoji || '');
      const ts = Number(msg.reactedAt) || Date.now();
      if (!this.rememberFrameId(`mreact:${mid}:${reactor}:${emoji}:${Math.floor(ts / 2000)}`)) return;
      this.listeners.momentReact?.({
        momentId: mid,
        reactorRendezvousId: reactor,
        emoji,
        reactedAt: ts,
      });
    } else if (type === 'relay:receipt') {
      const mid = String(msg.messageId || '');
      const status = (msg.status as DeliveryStatus) || 'sent';
      const from = String(msg.fromRendezvousId || '');
      if (!this.rememberFrameId(`rcpt:${mid}:${status}:${from}`)) return;
      this.listeners.receipt?.({
        messageId: mid,
        fromRendezvousId: from,
        status,
        custodyHeld: Boolean(msg.custodyHeld),
      });
    } else if (type === 'signal:receive' || type === 'signal:send') {
      const sig = (msg.signal || {}) as Record<string, unknown>;
      const from = String(msg.fromRendezvousId || '');
      if (!from || from === this.rendezvousId) return;
      const sigId = msg.signalId ? String(msg.signalId) : '';
      if (sigId && !this.rememberFrameId(`sig:${sigId}`)) return;
      if (sig.channelType === 'datachannel') {
        void this.handleDataChannelSignal(from, sig);
      } else if (sig.channelType === 'p2p-file') {
        this.listeners.p2pFileSignal?.(from, sig);
      } else {
        this.listeners.signal?.({
          fromRendezvousId: from,
          signal: sig,
          callMeta: msg.callMeta as IncomingSignal['callMeta'],
        });
      }
    } else if (type === 'call:media') {
      const from = String(msg.fromRendezvousId || '');
      if (!from || from === this.rendezvousId || !msg.frame) return;
      this.listeners.callMedia?.({
        fromRendezvousId: from,
        frame: msg.frame as Record<string, unknown>,
      });
    } else if (type === 'contacts:sync:result') {
      this.listeners.contactsSyncResult?.(
        (msg.blob as { ciphertext: string; iv: string; updatedAt: number } | null) || null
      );
    }
  }

  public disconnect() {
    this.destroyed = true;
    window.removeEventListener('online', this.onlineEventHandler);
    window.removeEventListener('offline', this.offlineEventHandler);
    window.removeEventListener('shush:network', this.nativeNetworkHandler as EventListener);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.mesh.destroy();
    if (this.ws) {
      try {
        this.ws.onclose = null;
        this.ws.close();
      } catch {
        // Ignore
      }
      this.ws = null;
    }
    this.localBus?.close();
    this.localBus = null;
    this.wsState = 'offline';
    this.meshState = 'offline';
    for (const pc of this.peerConnections.values()) pc.close();
    this.peerConnections.clear();
    this.dataChannels.clear();
  }

  public get connected(): boolean {
    return this.mesh.isConnected() || (this.ws !== null && this.ws.readyState === WebSocket.OPEN);
  }

  public isDirectOpen(peerRendezvousId: string): boolean {
    return this.dataChannels.get(peerRendezvousId)?.readyState === 'open';
  }

  private sendWsRaw(payload: Record<string, unknown>): boolean {
    if (!this.useSameOriginWs) return false;
    const serialized = JSON.stringify(payload);
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(serialized);
      return true;
    }
    if (this.pendingWsSends.length < 180) {
      this.pendingWsSends.push(serialized);
    }
    return false;
  }

  public sendRaw(payload: Record<string, unknown>): boolean {
    return this.sendWsRaw(payload);
  }

  public checkPresence(rendezvousIds: string[]) {
    if (rendezvousIds.length === 0) return;
    this.mesh.watchPeers(rendezvousIds);
    if (this.useSameOriginWs) {
      this.sendWsRaw({ type: 'presence:check', rendezvousIds });
    }
  }

  public prewarmPeer(peerRendezvousId: string) {
    if (!peerRendezvousId || this.powerSave || this.backgrounded) return;
    this.mesh.watchPeers([peerRendezvousId]);
    const now = Date.now();
    const last = this.lastPrewarmAt.get(peerRendezvousId) || 0;
    if (now - last < 8000) return;
    this.lastPrewarmAt.set(peerRendezvousId, now);

    if (!this.isDirectOpen(peerRendezvousId) && this.connected) {
      void this.ensureDirectDataChannel(peerRendezvousId);
    }
  }

  public sendTypingState(targetRendezvousId: string, isTyping: boolean) {
    if (!targetRendezvousId) return;
    const frame = {
      type: 'typing:state',
      targetRendezvousId,
      fromRendezvousId: this.rendezvousId,
      isTyping,
    };
    const dc = this.dataChannels.get(targetRendezvousId);
    if (dc && dc.readyState === 'open') {
      try {
        dc.send(JSON.stringify(frame));
        return;
      } catch {
        // Fallback
      }
    }
    if (this.mesh.isConnected()) {
      this.mesh.publishToPeer(targetRendezvousId, frame, { queueForOffline: false });
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.sendWsRaw({ type: 'typing:state', targetRendezvousId, isTyping });
    }
  }

  // Discord-style mutual contact handshake (auto-adds sender on recipient's phone, online or offline!)
  public sendContactAdd(params: {
    targetRendezvousId: string;
    senderRendezvousId: string;
    senderDisplayName: string;
    senderHandle: string;
    senderPublicKeyJwk?: JsonWebKey;
    ciphertext?: string;
    iv?: string;
    isReply?: boolean;
  }) {
    if (!params.targetRendezvousId || params.targetRendezvousId === params.senderRendezvousId) return;
    const addId = `cadd-${params.senderRendezvousId.slice(0, 10)}-${params.isReply ? 'r' : 'i'}-${Date.now().toString(36)}`;
    const frame: Record<string, unknown> = {
      type: 'contact:add',
      addId,
      ...params,
      timestamp: Date.now(),
    };
    this.mesh.watchPeers([params.targetRendezvousId]);

    const dc = this.dataChannels.get(params.targetRendezvousId);
    if (dc && dc.readyState === 'open') {
      try {
        dc.send(JSON.stringify(frame));
      } catch {
        // Mesh + relay backup below
      }
    }
    if (this.localBus) {
      try {
        this.localBus.postMessage(frame);
      } catch {
        // Ignore
      }
    }
    this.queueOrPublishMesh(params.targetRendezvousId, frame, true, addId);
    this.sendWsRaw(frame);
  }

  // Synced contact removal (removes contact & chat on peer's device as well, online or offline)
  public sendContactRemove(targetRendezvousId: string) {
    if (!targetRendezvousId || !this.rendezvousId || targetRendezvousId === this.rendezvousId) return;
    const remId = `crem-${this.rendezvousId.slice(0, 10)}-${Date.now().toString(36)}`;
    const frame: Record<string, unknown> = {
      type: 'contact:remove',
      remId,
      targetRendezvousId,
      senderRendezvousId: this.rendezvousId,
      timestamp: Date.now(),
    };
    const dc = this.dataChannels.get(targetRendezvousId);
    if (dc && dc.readyState === 'open') {
      try {
        dc.send(JSON.stringify(frame));
      } catch {
        // Mesh + relay backup below
      }
    }
    if (this.localBus) {
      try {
        this.localBus.postMessage(frame);
      } catch {
        // Ignore
      }
    }
    this.queueOrPublishMesh(targetRendezvousId, frame, true, remId);
    this.sendWsRaw(frame);
  }

  // Synced whole-conversation clear (clears chat history on both devices)
  public sendChatClear(targetRendezvousId: string) {
    if (!targetRendezvousId || !this.rendezvousId || targetRendezvousId === this.rendezvousId) return;
    const clearId = `cclr-${this.rendezvousId.slice(0, 10)}-${Date.now().toString(36)}`;
    const frame: Record<string, unknown> = {
      type: 'chat:clear',
      clearId,
      targetRendezvousId,
      senderRendezvousId: this.rendezvousId,
      timestamp: Date.now(),
    };
    const dc = this.dataChannels.get(targetRendezvousId);
    if (dc && dc.readyState === 'open') {
      try {
        dc.send(JSON.stringify(frame));
      } catch {
        // Mesh + relay backup below
      }
    }
    if (this.localBus) {
      try {
        this.localBus.postMessage(frame);
      } catch {
        // Ignore
      }
    }
    this.queueOrPublishMesh(targetRendezvousId, frame, true, clearId);
    this.sendWsRaw(frame);
  }

  // Offline-queued missed call message relay
  public sendMissedCallNotice(params: {
    targetRendezvousId: string;
    senderDisplayName: string;
    mode: 'voice' | 'video';
  }) {
    if (!params.targetRendezvousId || !this.rendezvousId) return;
    const callId = `cmiss-${this.rendezvousId.slice(0, 10)}-${Date.now().toString(36)}`;
    const frame: Record<string, unknown> = {
      type: 'call:missed',
      callId,
      targetRendezvousId: params.targetRendezvousId,
      senderRendezvousId: this.rendezvousId,
      senderDisplayName: params.senderDisplayName,
      mode: params.mode,
      timestamp: Date.now(),
    };
    const dc = this.dataChannels.get(params.targetRendezvousId);
    if (dc && dc.readyState === 'open') {
      try {
        dc.send(JSON.stringify(frame));
      } catch {
        // Mesh + relay backup below
      }
    }
    if (this.localBus) {
      try {
        this.localBus.postMessage(frame);
      } catch {
        // Ignore
      }
    }
    this.queueOrPublishMesh(params.targetRendezvousId, frame, true, callId);
    this.sendWsRaw(frame);
  }

  // Unsend a previously sent message for both users (live + retained offline drop-box)
  public sendMessageUnsend(targetRendezvousId: string, messageId: string) {
    if (!targetRendezvousId || !messageId || !this.rendezvousId) return;
    const frame: Record<string, unknown> = {
      type: 'msg:unsend',
      targetRendezvousId,
      senderRendezvousId: this.rendezvousId,
      messageId,
      timestamp: Date.now(),
    };
    const dc = this.dataChannels.get(targetRendezvousId);
    if (dc && dc.readyState === 'open') {
      try {
        dc.send(JSON.stringify(frame));
      } catch {
        // Mesh + relay backup below
      }
    }
    if (this.localBus) {
      try {
        this.localBus.postMessage(frame);
      } catch {
        // Ignore
      }
    }
    this.queueOrPublishMesh(targetRendezvousId, frame, true, `unsend-${messageId}`);
    this.sendWsRaw(frame);
  }

  // Ultra-lightweight global Ping / Tap packet
  public sendPingTap(params: {
    targetRendezvousId: string;
    senderDisplayName: string;
    kind: PingKind;
  }) {
    const pingId = `ping-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const frame = {
      type: 'ping:tap',
      pingId,
      targetRendezvousId: params.targetRendezvousId,
      senderRendezvousId: this.rendezvousId,
      senderDisplayName: params.senderDisplayName,
      kind: params.kind,
      timestamp: Date.now(),
    };
    const dc = this.dataChannels.get(params.targetRendezvousId);
    if (dc && dc.readyState === 'open') {
      try {
        dc.send(JSON.stringify(frame));
      } catch {
        // Relay backup
      }
    }
    if (this.localBus) {
      try {
        this.localBus.postMessage(frame);
      } catch {
        // Ignore
      }
    }
    this.queueOrPublishMesh(params.targetRendezvousId, frame, true, pingId);
    this.sendWsRaw(frame);
  }

  // Live Sketch & Co-Canvas 1-on-1 real-time handshake + strokes
  public sendSketchEvent(
    targetRendezvousId: string,
    payload: {
      action: 'open' | 'joined' | 'close' | 'stroke' | 'undo' | 'clear';
      stroke?: SketchStroke;
      strokeId?: string;
    }
  ) {
    const frame = {
      type: 'sketch:event',
      targetRendezvousId,
      fromRendezvousId: this.rendezvousId,
      ...payload,
      timestamp: Date.now(),
    };
    const dc = this.dataChannels.get(targetRendezvousId);
    if (dc && dc.readyState === 'open') {
      try {
        dc.send(JSON.stringify(frame));
        return;
      } catch {
        // Fallback to mesh/relay
      }
    }
    if (this.localBus) {
      try {
        this.localBus.postMessage(frame);
      } catch {
        // Ignore
      }
    }
    if (this.mesh.isConnected()) {
      this.mesh.publishToPeer(targetRendezvousId, frame, { queueForOffline: false });
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.sendWsRaw(frame);
    }
  }

  // Two-person Watch / Listen Together lockstep sync
  public sendWatchSync(targetRendezvousId: string, event: WatchTogetherEvent) {
    const frame = {
      type: 'media:sync',
      targetRendezvousId,
      fromRendezvousId: this.rendezvousId,
      event,
    };
    const dc = this.dataChannels.get(targetRendezvousId);
    if (dc && dc.readyState === 'open') {
      try {
        dc.send(JSON.stringify(frame));
        return;
      } catch {
        // Fallback
      }
    }
    if (this.localBus) {
      try {
        this.localBus.postMessage(frame);
      } catch {
        // Ignore
      }
    }
    if (this.mesh.isConnected()) {
      this.mesh.publishToPeer(targetRendezvousId, frame, { queueForOffline: false });
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.sendWsRaw(frame);
    }
  }

  public sendEncryptedEnvelope(params: {
    targetRendezvousId: string;
    senderRendezvousId: string;
    senderDisplayName: string;
    senderHandle: string;
    senderPublicKeyJwk?: JsonWebKey;
    messageId: string;
    ciphertext: string;
    iv: string;
  }): 'direct' | 'relay' | 'queued' {
    const frame = {
      type: 'relay:envelope',
      ...params,
      timestamp: Date.now(),
    };

    let deliveredDirect = false;
    const dc = this.dataChannels.get(params.targetRendezvousId);
    if (dc && dc.readyState === 'open') {
      try {
        dc.send(JSON.stringify(frame));
        deliveredDirect = true;
      } catch {
        deliveredDirect = false;
      }
    }

    if (this.localBus) {
      try {
        this.localBus.postMessage(frame);
      } catch {
        // Ignore
      }
    }

    if (deliveredDirect) {
      // Also push non-retained live packet over MQTT mesh so a half-open DataChannel never drops a message
      if (this.mesh.isConnected()) {
        this.mesh.publishToPeer(params.targetRendezvousId, frame, {
          queueForOffline: false,
          packetId: params.messageId,
        });
      }
      return 'direct';
    }

    const sentMesh = this.queueOrPublishMesh(
      params.targetRendezvousId,
      frame,
      true,
      params.messageId
    );
    const sentWs = this.sendWsRaw(frame);
    const sentRelay = sentMesh || sentWs;

    if (!sentRelay && this.localBus) {
      const serializedSize = JSON.stringify(frame).length;
      if (serializedSize <= MAX_DTN_PAYLOAD_BYTES) {
        try {
          const bundle: DtnDropBoxBundle = {
            bundleId: params.messageId,
            targetRendezvousId: params.targetRendezvousId,
            frame,
            hopsRemaining: 2,
            expiresAt: Date.now() + 24 * 60 * 60 * 1000,
          };
          this.localBus.postMessage({ type: 'dtn:bundle', bundle });
        } catch {
          // Ignore
        }
      }
    }

    return sentRelay ? 'relay' : 'queued';
  }

  public sendProfileUpdate(params: {
    targetRendezvousId: string;
    senderRendezvousId: string;
    senderPublicKeyJwk?: JsonWebKey;
    ciphertext: string;
    iv: string;
    updateId: string;
  }) {
    const frame = {
      type: 'profile:update',
      ...params,
      timestamp: Date.now(),
    };
    const dc = this.dataChannels.get(params.targetRendezvousId);
    if (dc && dc.readyState === 'open') {
      try {
        dc.send(JSON.stringify(frame));
      } catch {
        // Fallback
      }
    }
    if (this.localBus) {
      try {
        this.localBus.postMessage(frame);
      } catch {
        // Ignore
      }
    }
    this.queueOrPublishMesh(params.targetRendezvousId, frame, true, params.updateId);
    this.sendWsRaw(frame);
  }

  public sendMomentToContact(params: {
    targetRendezvousId: string;
    senderRendezvousId: string;
    senderPublicKeyJwk?: JsonWebKey;
    momentId: string;
    ciphertext: string;
    iv: string;
  }) {
    const receiveFrame = {
      type: 'moment:receive',
      ...params,
      timestamp: Date.now(),
    };
    const dc = this.dataChannels.get(params.targetRendezvousId);
    if (dc && dc.readyState === 'open') {
      try {
        dc.send(JSON.stringify(receiveFrame));
      } catch {
        // Mesh/relay holds copy
      }
    }
    this.queueOrPublishMesh(
      params.targetRendezvousId,
      receiveFrame,
      true,
      `mom-${params.momentId}`
    );
    this.sendWsRaw({ ...receiveFrame, type: 'moment:send' });
  }

  public sendMomentSeen(targetRendezvousId: string, momentId: string) {
    const frame = {
      type: 'moment:seen',
      targetRendezvousId,
      momentId,
      viewerRendezvousId: this.rendezvousId,
      seenAt: Date.now(),
    };
    this.queueOrPublishMesh(
      targetRendezvousId,
      frame,
      true,
      `mseen-${momentId}-${(this.rendezvousId || '').slice(0, 8)}`
    );
    this.sendWsRaw(frame);
  }

  public sendMomentReaction(targetRendezvousId: string, momentId: string, emoji: string) {
    const frame = {
      type: 'moment:react',
      targetRendezvousId,
      momentId,
      reactorRendezvousId: this.rendezvousId,
      emoji,
      reactedAt: Date.now(),
    };
    const dc = this.dataChannels.get(targetRendezvousId);
    if (dc && dc.readyState === 'open') {
      try {
        dc.send(JSON.stringify(frame));
      } catch {
        // Fallback
      }
    }
    this.queueOrPublishMesh(
      targetRendezvousId,
      frame,
      true,
      `mreact-${momentId}-${Date.now().toString(36)}`
    );
    this.sendWsRaw(frame);
  }

  public sendReceipt(targetRendezvousId: string, messageId: string, status: DeliveryStatus) {
    const frame = {
      type: 'relay:receipt',
      targetRendezvousId,
      messageId,
      fromRendezvousId: this.rendezvousId,
      status,
      custodyHeld: false,
    };
    const dc = this.dataChannels.get(targetRendezvousId);
    if (dc && dc.readyState === 'open') {
      try {
        dc.send(JSON.stringify(frame));
        return;
      } catch {
        // Fall through
      }
    }
    this.queueOrPublishMesh(
      targetRendezvousId,
      frame,
      true,
      `rcpt-${messageId}-${status}`
    );
    this.sendWsRaw(frame);
  }

  public sendCallSignal(
    targetRendezvousId: string,
    signal: Record<string, unknown>,
    callMeta?: IncomingSignal['callMeta'],
    opts?: { critical?: boolean }
  ) {
    if (!targetRendezvousId || !this.rendezvousId) return;
    const signalId = `sig-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const meshFrame: Record<string, unknown> = {
      type: 'signal:receive',
      signalId,
      targetRendezvousId,
      fromRendezvousId: this.rendezvousId,
      signal,
      callMeta,
      ts: Date.now(),
    };
    const dc = this.dataChannels.get(targetRendezvousId);
    if (dc && dc.readyState === 'open') {
      try {
        dc.send(JSON.stringify(meshFrame));
      } catch {
        // Mesh + WS backup below
      }
    }
    if (this.localBus) {
      try {
        this.localBus.postMessage(meshFrame);
      } catch {
        // Ignore
      }
    }
    if (this.mesh.isConnected()) {
      this.mesh.publishToPeer(targetRendezvousId, meshFrame, { queueForOffline: false });
    } else if (opts?.critical) {
      this.queueOrPublishMesh(targetRendezvousId, meshFrame, false, signalId);
    }
    this.sendWsRaw({
      type: 'signal:send',
      signalId,
      targetRendezvousId,
      fromRendezvousId: this.rendezvousId,
      signal,
      callMeta,
    });
  }

  private dispatchIncomingBinaryFrame(bytes: Uint8Array) {
    if (bytes.byteLength <= 12 || bytes[0] !== 0x53 || bytes[1] !== 0x01) return;
    const senderLen = bytes[2];
    const headerEnd = 11 + senderLen;
    if (senderLen === 0 || headerEnd > bytes.byteLength) return;
    const fromRendezvousId = new TextDecoder().decode(bytes.subarray(11, headerEnd));
    if (!fromRendezvousId || fromRendezvousId === this.rendezvousId) return;
    this.listeners.callMediaBinary?.({ fromRendezvousId, packet: bytes });
  }

  public getWsBufferedAmount(): number {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      return this.ws.bufferedAmount;
    }
    return 0;
  }

  public isWsRelayOpen(): boolean {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN);
  }

  /**
   * Sends a compact zero-Base64 binary call:media frame directly over the WebSocket relay.
   * Returns true if sent over binary WS, false if caller should fall back to JSON/MQTT framing.
   */
  public sendCallMediaBinaryFrame(targetRendezvousId: string, packet: Uint8Array): boolean {
    if (!targetRendezvousId || !this.rendezvousId) return false;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      if (this.ws.bufferedAmount > 384_000) {
        return true; // Drop video/excess frame cleanly under congestion rather than stalling audio
      }
      const copy = new Uint8Array(packet.byteLength);
      copy.set(packet);
      this.ws.send(copy.buffer);
      return true;
    }
    return false;
  }

  public sendCallMediaFrame(targetRendezvousId: string, frame: Record<string, unknown>) {
    if (!targetRendezvousId || !this.rendezvousId) return;
    const wireFrame: Record<string, unknown> = {
      type: 'call:media',
      targetRendezvousId,
      fromRendezvousId: this.rendezvousId,
      frame,
    };

    if (this.localBus) {
      try {
        this.localBus.postMessage(wireFrame);
      } catch {
        // Ignore
      }
    }

    // Prefer direct DataChannel or same-origin/cloud WebSocket first (zero MQTT burst limits)
    const dc = this.dataChannels.get(targetRendezvousId);
    if (dc && dc.readyState === 'open') {
      try {
        dc.send(JSON.stringify(wireFrame));
        return;
      } catch {
        // Fall through to WS / MQTT
      }
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(wireFrame));
      return;
    }
    if (this.mesh.isConnected()) {
      this.mesh.publishToPeer(targetRendezvousId, wireFrame, { queueForOffline: false });
    }
  }

  public putEncryptedContactsBlob(syncKeyHash: string, ciphertext: string, iv: string) {
    const updatedAt = Date.now();
    this.mesh.publishSyncBlob(syncKeyHash, { ciphertext, iv, updatedAt });
    this.sendWsRaw({ type: 'contacts:sync:put', syncKeyHash, ciphertext, iv });
  }

  public getEncryptedContactsBlob(syncKeyHash: string) {
    if (this.useSameOriginWs && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.sendWsRaw({ type: 'contacts:sync:get', syncKeyHash });
      return;
    }
    void this.mesh.fetchSyncBlob(syncKeyHash).then((blob) => {
      if (blob && typeof blob.ciphertext === 'string' && typeof blob.iv === 'string') {
        this.listeners.contactsSyncResult?.({
          ciphertext: blob.ciphertext,
          iv: blob.iv,
          updatedAt: Number(blob.updatedAt) || Date.now(),
        });
      } else {
        this.listeners.contactsSyncResult?.(null);
      }
    });
  }

  private async uploadBlobOverMesh(
    blobId: string,
    ciphertext: string,
    iv: string,
    mimeType: string
  ): Promise<{ ok: boolean; chunkCount: number }> {
    const MQTT_BLOB_CHUNK_CHARS = 96_000;
    const totalChunks = Math.max(1, Math.ceil(ciphertext.length / MQTT_BLOB_CHUNK_CHARS));
    if (!this.mesh.isConnected()) {
      return { ok: false, chunkCount: totalChunks };
    }
    try {
      for (let i = 0; i < totalChunks; i++) {
        const data = ciphertext.slice(i * MQTT_BLOB_CHUNK_CHARS, (i + 1) * MQTT_BLOB_CHUNK_CHARS);
        const sha256 = await sha256Hex(data);
        const sent = this.mesh.publishBlobChunk(blobId, i, {
          data,
          sha256,
          totalChunks,
          iv: i === 0 ? iv : undefined,
          mimeType,
        });
        if (!sent) return { ok: false, chunkCount: totalChunks };
        // Respect public MQTT broker burst limits (~8 msg/s) so chunks are never silently dropped
        if (i + 1 < totalChunks) {
          await new Promise((r) => setTimeout(r, 130));
        }
      }
      return { ok: true, chunkCount: totalChunks };
    } catch {
      return { ok: false, chunkCount: totalChunks };
    }
  }

  private async downloadBlobOverMesh(
    blobId: string,
    expectedChunks?: number,
    onProgress?: (ratio: number) => void
  ): Promise<{ ciphertext: string; iv: string; mimeType: string } | null> {
    if (!this.mesh.isConnected()) return null;
    try {
      let chunk0 = await this.mesh.fetchBlobChunk(blobId, 0, 9500);
      if (!chunk0 || typeof chunk0.data !== 'string') return null;

      const totalChunks = Math.max(1, Number(chunk0.totalChunks) || expectedChunks || 1);
      const iv = String(chunk0.iv || '');
      const mimeType = String(chunk0.mimeType || 'application/octet-stream');
      if (!iv) return null;

      const verify0 = chunk0.sha256 ? await sha256Hex(chunk0.data) : '';
      if (chunk0.sha256 && verify0 !== chunk0.sha256) return null;

      const parts: string[] = new Array(totalChunks);
      parts[0] = chunk0.data;
      await putChunkCheckpoint(blobId, 0, chunk0.data);
      onProgress?.(1 / totalChunks);

      for (let i = 1; i < totalChunks; i++) {
        const cached = await getChunkCheckpoint(blobId, i);
        if (cached) {
          parts[i] = cached;
          onProgress?.((i + 1) / totalChunks);
          continue;
        }
        const cJson = await this.mesh.fetchBlobChunk(blobId, i, 9500);
        if (!cJson || typeof cJson.data !== 'string') return null;
        if (typeof cJson.sha256 === 'string') {
          const verify = await sha256Hex(cJson.data);
          if (verify !== cJson.sha256) return null;
        }
        parts[i] = cJson.data;
        await putChunkCheckpoint(blobId, i, cJson.data);
        onProgress?.((i + 1) / totalChunks);
      }

      await clearChunkCheckpoints(blobId, totalChunks);
      return {
        ciphertext: parts.join(''),
        iv,
        mimeType,
      };
    } catch {
      return null;
    }
  }

  public async uploadEncryptedBlob(
    blobId: string,
    ciphertext: string,
    iv: string,
    mimeType: string
  ): Promise<{ ok: boolean; chunkCount: number }> {
    if (ciphertext.length <= CHUNK_SIZE_CHARS) {
      try {
        const res = await fetch(apiUrl(`/api/blob/${encodeURIComponent(blobId)}`), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ciphertext, iv, mimeType }),
        });
        if (res.ok) return { ok: true, chunkCount: 1 };
      } catch {
        // Fall through to serverless mesh chunk upload
      }
    } else {
      const encoded = encodeSwarmParityChunks(ciphertext, CHUNK_SIZE_CHARS);
      const totalChunks = encoded.chunks.length;
      try {
        let httpOk = true;
        const CONCURRENCY = 4;
        for (let start = 0; start < totalChunks && httpOk; start += CONCURRENCY) {
          const batch = Array.from(
            { length: Math.min(CONCURRENCY, totalChunks - start) },
            (_, offset) => start + offset
          );
          const results = await Promise.all(
            batch.map(async (i) => {
              const data = encoded.chunks[i];
              const sha256 = await sha256Hex(data);
              const res = await fetch(apiUrl(`/api/blob/${encodeURIComponent(blobId)}/chunk/${i}`), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  data,
                  sha256,
                  totalChunks,
                  iv: i === 0 ? iv : undefined,
                  mimeType,
                }),
              });
              return res.ok;
            })
          );
          if (results.some((ok) => !ok)) {
            httpOk = false;
          }
        }
        if (httpOk) return { ok: true, chunkCount: totalChunks };
      } catch {
        // Fall through to serverless mesh chunk upload
      }
    }

    return this.uploadBlobOverMesh(blobId, ciphertext, iv, mimeType);
  }

  public async downloadEncryptedBlob(
    blobId: string,
    expectedChunks?: number,
    onProgress?: (ratio: number) => void
  ): Promise<{ ciphertext: string; iv: string; mimeType: string } | null> {
    if (expectedChunks && expectedChunks > 1) {
      try {
        const metaRes = await fetch(apiUrl(`/api/blob/${encodeURIComponent(blobId)}/meta`));
        if (metaRes.ok) {
          const meta = (await metaRes.json()) as {
            iv: string;
            mimeType: string;
            totalChunks: number;
          };
          const parts: Array<string | null> = new Array(meta.totalChunks).fill(null);
          let completed = 0;
          const CONCURRENCY = 4;
          for (let start = 0; start < meta.totalChunks; start += CONCURRENCY) {
            const batch = Array.from(
              { length: Math.min(CONCURRENCY, meta.totalChunks - start) },
              (_, offset) => start + offset
            );
            await Promise.all(
              batch.map(async (i) => {
                const cached = await getChunkCheckpoint(blobId, i);
                if (cached) {
                  parts[i] = cached;
                  completed++;
                  onProgress?.(completed / meta.totalChunks);
                  return;
                }
                try {
                  const cRes = await fetch(apiUrl(`/api/blob/${encodeURIComponent(blobId)}/chunk/${i}`));
                  if (!cRes.ok) return;
                  const cJson = (await cRes.json()) as { data: string; sha256: string };
                  const verify = await sha256Hex(cJson.data);
                  if (verify !== cJson.sha256) return;
                  parts[i] = cJson.data;
                  await putChunkCheckpoint(blobId, i, cJson.data);
                  completed++;
                  onProgress?.(completed / meta.totalChunks);
                } catch {
                  // Parity recovery can reconstruct single missing chunk per group
                }
              })
            );
          }
          const assembled = assembleSwarmDataChunks(parts, meta.totalChunks);
          if (assembled !== null) {
            await clearChunkCheckpoints(blobId, meta.totalChunks);
            return {
              ciphertext: assembled,
              iv: meta.iv,
              mimeType: meta.mimeType,
            };
          }
        }
      } catch {
        // Fall through to mesh
      }
    } else {
      try {
        const res = await fetch(apiUrl(`/api/blob/${encodeURIComponent(blobId)}`));
        if (res.ok) {
          onProgress?.(1);
          return (await res.json()) as { ciphertext: string; iv: string; mimeType: string };
        }
      } catch {
        // Fall through to mesh
      }
    }

    return this.downloadBlobOverMesh(blobId, expectedChunks, onProgress);
  }

  public async ensureDirectDataChannel(targetRendezvousId: string) {
    if (!targetRendezvousId || targetRendezvousId === this.rendezvousId) return;
    if (this.powerSave || this.backgrounded || this.callActive) return;
    const existingDc = this.dataChannels.get(targetRendezvousId);
    if (existingDc && (existingDc.readyState === 'open' || existingDc.readyState === 'connecting')) return;

    if (this.rendezvousId && this.rendezvousId > targetRendezvousId) return;

    try {
      const prev = this.peerConnections.get(targetRendezvousId);
      prev?.close();
      const pc = new RTCPeerConnection({
        iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
      });
      this.peerConnections.set(targetRendezvousId, pc);
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          if (this.peerConnections.get(targetRendezvousId) === pc) {
            this.peerConnections.delete(targetRendezvousId);
            this.dataChannels.delete(targetRendezvousId);
            this.listeners.directP2PState?.(targetRendezvousId, false);
          }
        }
      };
      const dc = pc.createDataChannel('shush-direct', { ordered: true });
      this.wireDataChannel(targetRendezvousId, dc);

      pc.onicecandidate = (e) => {
        if (e.candidate) {
          this.sendCallSignal(targetRendezvousId, {
            channelType: 'datachannel',
            candidate: e.candidate.toJSON(),
          });
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      this.sendCallSignal(targetRendezvousId, {
        channelType: 'datachannel',
        sdp: pc.localDescription?.toJSON(),
      });
    } catch {
      // Relay handles traffic seamlessly
    }
  }

  private wireDataChannel(peerId: string, dc: RTCDataChannel) {
    this.dataChannels.set(peerId, dc);
    dc.onopen = () => {
      this.listeners.directP2PState?.(peerId, true);
    };
    dc.onclose = () => {
      this.listeners.directP2PState?.(peerId, false);
    };
    dc.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
        this.dispatchIncomingFrame(msg);
      } catch {
        // Ignore
      }
    };
  }

  private async handleDataChannelSignal(fromPeerId: string, sig: Record<string, unknown>) {
    try {
      let pc = this.peerConnections.get(fromPeerId);
      if (!pc) {
        const createdPc = new RTCPeerConnection({
          iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' },
            { urls: 'stun:stun.cloudflare.com:3478' },
          ],
        });
        pc = createdPc;
        this.peerConnections.set(fromPeerId, createdPc);
        createdPc.onconnectionstatechange = () => {
          if (createdPc.connectionState === 'failed' || createdPc.connectionState === 'closed') {
            if (this.peerConnections.get(fromPeerId) === createdPc) {
              this.peerConnections.delete(fromPeerId);
              this.dataChannels.delete(fromPeerId);
              this.listeners.directP2PState?.(fromPeerId, false);
            }
          }
        };
        pc.ondatachannel = (ev) => {
          this.wireDataChannel(fromPeerId, ev.channel);
        };
        pc.onicecandidate = (e) => {
          if (e.candidate) {
            this.sendCallSignal(fromPeerId, {
              channelType: 'datachannel',
              candidate: e.candidate.toJSON(),
            });
          }
        };
      }

      if (sig.sdp) {
        const desc = sig.sdp as RTCSessionDescriptionInit;
        await pc.setRemoteDescription(new RTCSessionDescription(desc));
        if (desc.type === 'offer') {
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          this.sendCallSignal(fromPeerId, {
            channelType: 'datachannel',
            sdp: pc.localDescription?.toJSON(),
          });
        }
      } else if (sig.candidate) {
        await pc.addIceCandidate(new RTCIceCandidate(sig.candidate as RTCIceCandidateInit));
      }
    } catch {
      // Relay remains active
    }
  }
}

export const transportClient = new ShushTransportClient();
