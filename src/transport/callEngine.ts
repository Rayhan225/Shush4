import type {
  ActiveCallSession,
  CallEndReason,
  CallNetworkQuality,
  CallQualityPreset,
} from '../types/shush';
import { apiUrl, getShushAndroidBridge } from '../config/relayEndpoint';
import {
  clearShushNotifications,
  hapticTick,
  showShushNotification,
  transportClient,
  type IncomingSignal,
} from './transportClient';
import { callTones } from './callTones';
import {
  RelayMediaBridge,
  unpackBinaryRelayFrame,
  type RelayMediaFramePayload,
} from './relayMediaBridge';

const DEFAULT_CALL_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.relay.metered.ca:80' },
];

let cachedIceServers: { servers: RTCIceServer[]; fetchedAt: number } | null = null;

export async function getCallIceServers(forceRefresh = false): Promise<RTCIceServer[]> {
  if (!forceRefresh && cachedIceServers && Date.now() - cachedIceServers.fetchedAt < 4 * 60_000) {
    return cachedIceServers.servers;
  }

  const envTurnUrl = (import.meta.env.VITE_TURN_URL as string | undefined)?.trim();
  const envTurnEntry: RTCIceServer | null = envTurnUrl
    ? {
        urls: envTurnUrl
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        username: (import.meta.env.VITE_TURN_USERNAME as string | undefined)?.trim() || undefined,
        credential: (import.meta.env.VITE_TURN_CREDENTIAL as string | undefined)?.trim() || undefined,
      }
    : null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    const res = await fetch(apiUrl('/api/ice-servers'), { signal: controller.signal });
    clearTimeout(timer);
    if (res.ok) {
      const json = (await res.json()) as { iceServers?: RTCIceServer[] };
      if (Array.isArray(json.iceServers) && json.iceServers.length > 0) {
        const merged = envTurnEntry ? [envTurnEntry, ...json.iceServers] : [...json.iceServers];
        cachedIceServers = { servers: merged, fetchedAt: Date.now() };
        return merged;
      }
    }
  } catch {
    // Fall back to fast embedded STUN servers
  }

  const fallback = envTurnEntry
    ? [envTurnEntry, ...DEFAULT_CALL_ICE_SERVERS]
    : [...DEFAULT_CALL_ICE_SERVERS];
  cachedIceServers = { servers: fallback, fetchedAt: Date.now() };
  return fallback;
}

function preferOpusFecSdp(sdp?: string, lowBitrate = false, hdBoost = false): string | undefined {
  if (!sdp) return sdp;
  const lineSep = sdp.includes('\r\n') ? '\r\n' : '\n';
  const lines = sdp.split(lineSep);
  let opusPt: string | null = null;
  for (const line of lines) {
    const m = /^a=rtpmap:(\d+)\s+opus\/48000/i.exec(line);
    if (m) {
      opusPt = m[1];
      break;
    }
  }
  if (!opusPt) return sdp;
  const targetBitrate = lowBitrate ? 20000 : hdBoost ? 64000 : 48000;
  const fmtpPrefix = `a=fmtp:${opusPt} `;
  let foundFmtp = false;
  const updated = lines.map((line) => {
    if (!line.startsWith(fmtpPrefix)) return line;
    foundFmtp = true;
    let out = line;
    if (!/useinbandfec=1/i.test(out)) out += ';useinbandfec=1';
    if (!/usedtx=1/i.test(out)) out += ';usedtx=1';
    if (!/minptime=/i.test(out)) out += ';minptime=10';
    if (!/cbr=/i.test(out)) out += ';cbr=0';
    if (/maxaveragebitrate=\d+/i.test(out)) {
      out = out.replace(/maxaveragebitrate=\d+/i, `maxaveragebitrate=${targetBitrate}`);
    } else {
      out += `;maxaveragebitrate=${targetBitrate}`;
    }
    return out;
  });
  if (!foundFmtp) {
    const rtpmapIdx = updated.findIndex((l) => l.startsWith(`a=rtpmap:${opusPt} `));
    if (rtpmapIdx >= 0) {
      updated.splice(
        rtpmapIdx + 1,
        0,
        `${fmtpPrefix}minptime=10;useinbandfec=1;usedtx=1;cbr=0;maxaveragebitrate=${targetBitrate}`
      );
    }
  }
  return updated.join(lineSep);
}

function applyPreferredCodecs(pc: RTCPeerConnection): void {
  try {
    if (typeof RTCRtpSender === 'undefined' || typeof RTCRtpSender.getCapabilities !== 'function') {
      return;
    }
    const videoCaps = RTCRtpSender.getCapabilities('video');
    const audioCaps = RTCRtpSender.getCapabilities('audio');

    for (const transceiver of pc.getTransceivers()) {
      if (typeof transceiver.setCodecPreferences !== 'function') continue;
      const kind = transceiver.sender.track?.kind || transceiver.receiver.track?.kind;
      if (kind === 'video' && videoCaps?.codecs?.length) {
        // Prioritize hardware-accelerated H.264 & crisp VP9 ahead of VP8
        const ranked = [...videoCaps.codecs].sort((a, b) => {
          const score = (mime: string) => {
            const m = mime.toLowerCase();
            if (m === 'video/h264') return 0;
            if (m === 'video/vp9') return 1;
            if (m === 'video/vp8') return 2;
            if (m === 'video/av1') return 3;
            return 10;
          };
          return score(a.mimeType) - score(b.mimeType);
        });
        transceiver.setCodecPreferences(ranked);
      } else if (kind === 'audio' && audioCaps?.codecs?.length) {
        // Prefer RED (redundant audio) + Opus 48kHz for packet-loss resilience
        const ranked = [...audioCaps.codecs].sort((a, b) => {
          const score = (mime: string) => {
            const m = mime.toLowerCase();
            if (m === 'audio/red') return 0;
            if (m === 'audio/opus') return 1;
            return 10;
          };
          return score(a.mimeType) - score(b.mimeType);
        });
        transceiver.setCodecPreferences(ranked);
      }
    }
  } catch {
    // Ignore browsers that restrict setCodecPreferences
  }
}

async function setLocalDescriptionSafe(
  pc: RTCPeerConnection,
  desc: RTCSessionDescriptionInit,
  lowData: boolean,
  hdBoost = false
): Promise<void> {
  const tuned = preferOpusFecSdp(desc.sdp, lowData, hdBoost);
  try {
    await pc.setLocalDescription({ type: desc.type, sdp: tuned });
  } catch {
    // Fallback cleanly to unmodified SDP on strict WebViews / Safari
    await pc.setLocalDescription(desc);
  }
}

async function configureMediaSenders(
  pc: RTCPeerConnection,
  lowBitrate: boolean,
  targetVideoBitrate?: number,
  opts?: { scaleDownBy?: number; maxFramerate?: number; hdBoost?: boolean }
): Promise<void> {
  for (const sender of pc.getSenders()) {
    if (!sender.track) continue;
    try {
      if (sender.track.kind === 'audio') {
        if ('contentHint' in sender.track) {
          sender.track.contentHint = 'speech';
        }
        const params = sender.getParameters();
        if (!params.encodings || params.encodings.length === 0) {
          params.encodings = [{}];
        }
        params.encodings[0].maxBitrate = lowBitrate ? 20_000 : opts?.hdBoost ? 64_000 : 48_000;
        (params.encodings[0] as RTCRtpEncodingParameters & { networkPriority?: string }).networkPriority =
          'high';
        await sender.setParameters(params);
      } else if (sender.track.kind === 'video') {
        if ('contentHint' in sender.track) {
          sender.track.contentHint = 'motion';
        }
        const params = sender.getParameters();
        if (!params.encodings || params.encodings.length === 0) {
          params.encodings = [{}];
        }
        params.encodings[0].maxBitrate =
          targetVideoBitrate ?? (lowBitrate ? 420_000 : opts?.hdBoost ? 1_850_000 : 1_250_000);
        if (typeof opts?.scaleDownBy === 'number') {
          params.encodings[0].scaleResolutionDownBy = Math.max(1, opts.scaleDownBy);
        }
        if (typeof opts?.maxFramerate === 'number') {
          params.encodings[0].maxFramerate = opts.maxFramerate;
        }
        (params as RTCRtpSendParameters & { degradationPreference?: string }).degradationPreference =
          'maintain-framerate';
        await sender.setParameters(params);
      }
    } catch {
      // Ignore unsupported browser sender parameters
    }
  }
}

export interface CallEngineSnapshot {
  session: ActiveCallSession | null;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
}

export interface CallEngineContext {
  getMyIdentity: () => { rendezvousId: string; displayName: string; handle: string } | null;
  resolveContactByRendezvousId: (
    rendezvousId: string,
    meta?: IncomingSignal['callMeta']
  ) => { id: string; displayName: string; rendezvousId: string } | null;
  isBlocked: (rendezvousId: string) => boolean;
  isLowDataMode: () => boolean;
  onSnapshot: (snapshot: CallEngineSnapshot) => void;
  onCallRecord: (record: {
    contactId: string;
    direction: 'incoming' | 'outgoing' | 'missed';
    mode: 'voice' | 'video';
    durationSec: number;
    timestamp: number;
  }) => void;
  onCallBytesDelta?: (deltaBytes: number) => void;
  onNotify: (message: string) => void;
}

const RING_TIMEOUT_MS = 45_000;
const CONNECT_RELAY_FALLBACK_MS = 5_500;
const CONNECT_HARD_TIMEOUT_MS = 18_000;
const MAX_ICE_RESTART_ATTEMPTS = 6;
const HEARTBEAT_INTERVAL_MS = 4_500;
const PEER_DEAD_TIMEOUT_MS = 26_000;

/**
 * WhatsApp-grade, zero-drop WebRTC + Encrypted Relay Fallback Call Engine.
 *
 * Guarantees:
 * 1. Two-phase invite -> ringing -> accept handshake so ICE candidates never expire while ringing.
 * 2. Batched ICE candidate delivery (1-2 packets instead of 20+) so public MQTT brokers never
 *    rate-limit or drop STUN/TURN candidates, plus automatic SDP offer/answer retries & ACKs.
 * 3. RFC 8829 Perfect Negotiation (deterministic polite/impolite role) eliminates glare on mid-call
 *    ICE restarts and voice -> video upgrades.
 * 4. Automatic E2E Encrypted Real-Time Relay Media Bridge fallback if direct WebRTC ICE is blocked
 *    by strict 4G/5G CGNAT, symmetric NAT, or corporate firewalls — so calls NEVER stay stuck on
 *    "Connecting..." forever.
 * 5. Seamless promotion back to direct WebRTC HD if P2P ICE completes later, plus hard timeout guard.
 */
export class ShushCallEngine {
  private ctx: CallEngineContext | null = null;
  private session: ActiveCallSession | null = null;
  private pc: RTCPeerConnection | null = null;
  private localStream: MediaStream | null = null;
  private remoteStream: MediaStream | null = null;
  private remoteMediaStreamBacking: MediaStream | null = null;

  // Encrypted real-time relay fallback bridge (when strict CGNAT/firewall blocks WebRTC UDP)
  private relayBridge: RelayMediaBridge | null = null;
  private relayModeActive = false;
  private webrtcConnected = false;

  // Perfect Negotiation & Batched ICE state
  private makingOffer = false;
  private ignoreOffer = false;
  private isSettingRemoteAnswerPending = false;
  private answerAcked = false;
  private pendingIceCandidates: RTCIceCandidateInit[] = [];
  private outgoingIceBuffer: RTCIceCandidateInit[] = [];
  private outgoingIceFlushTimer: ReturnType<typeof setTimeout> | null = null;
  private legacyPendingOffer: { fromRendezvousId: string; sdp: RTCSessionDescriptionInit } | null = null;

  // Timers & watchdogs
  private inviteRetryTimer: ReturnType<typeof setInterval> | null = null;
  private acceptRetryTimer: ReturnType<typeof setInterval> | null = null;
  private offerRetryTimer: ReturnType<typeof setInterval> | null = null;
  private answerRetryTimer: ReturnType<typeof setInterval> | null = null;
  private ringTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
  private connectFallbackTimer: ReturnType<typeof setTimeout> | null = null;
  private connectHardTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
  private disconnectGraceTimer: ReturnType<typeof setTimeout> | null = null;
  private iceRestartRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private statsTimer: ReturnType<typeof setInterval> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private endDismissTimer: ReturnType<typeof setTimeout> | null = null;

  // Quality & liveness tracking
  private lastPacketStats: { lost: number; received: number; bytesReceived: number; totalBytes: number } | null = null;
  private consecutivePoorIntervals = 0;
  private consecutiveGoodIntervals = 0;
  private currentVideoBitrateCap = 1_250_000;
  private currentScaleDownBy = 1.0;
  private qualityPreset: CallQualityPreset = 'auto';
  private lastPeerHeartbeatAt = 0;
  private lastInboundBytesAt = 0;
  private hasPlayedConnectedChime = false;
  private recordedCallIds = new Set<string>();
  private wakeLock: { release?: () => Promise<void> } | null = null;

  public configure(ctx: CallEngineContext) {
    this.ctx = ctx;
  }

  public getSession(): ActiveCallSession | null {
    return this.session;
  }

  public hasActiveCall(): boolean {
    return Boolean(this.session && this.session.state !== 'ended');
  }

  public isRelayFallbackActive(): boolean {
    return this.relayModeActive;
  }

  private emitSnapshot() {
    this.ctx?.onSnapshot({
      session: this.session ? { ...this.session } : null,
      localStream: this.localStream,
      remoteStream: this.remoteStream,
    });
  }

  private updateSession(patch: Partial<ActiveCallSession>) {
    if (!this.session) return;
    this.session = { ...this.session, ...patch };
    this.emitSnapshot();
  }

  private isPolitePeer(): boolean {
    const myId = this.ctx?.getMyIdentity()?.rendezvousId || '';
    const peerId = this.session?.peerRendezvousId || '';
    return myId < peerId;
  }

  private acquireWakeLock() {
    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<{ release?: () => Promise<void> }> };
      };
      if (nav.wakeLock && !this.wakeLock) {
        void nav.wakeLock
          .request('screen')
          .then((sentinel) => {
            this.wakeLock = sentinel;
          })
          .catch(() => {});
      }
    } catch {
      // Unsupported browser
    }
  }

  private releaseWakeLock() {
    if (this.wakeLock) {
      void this.wakeLock.release?.().catch(() => {});
      this.wakeLock = null;
    }
  }

  private syncAndroidAudioMode(inCall: boolean, speakerOn: boolean) {
    try {
      getShushAndroidBridge()?.setCallAudioMode?.(inCall, speakerOn);
    } catch {
      // Ignore on web
    }
  }

  private clearConnectingTimers() {
    if (this.offerRetryTimer) {
      clearInterval(this.offerRetryTimer);
      this.offerRetryTimer = null;
    }
    if (this.answerRetryTimer) {
      clearInterval(this.answerRetryTimer);
      this.answerRetryTimer = null;
    }
    if (this.connectFallbackTimer) {
      clearTimeout(this.connectFallbackTimer);
      this.connectFallbackTimer = null;
    }
    if (this.connectHardTimeoutTimer) {
      clearTimeout(this.connectHardTimeoutTimer);
      this.connectHardTimeoutTimer = null;
    }
  }

  private clearAllTimers() {
    this.clearConnectingTimers();
    if (this.inviteRetryTimer) {
      clearInterval(this.inviteRetryTimer);
      this.inviteRetryTimer = null;
    }
    if (this.acceptRetryTimer) {
      clearInterval(this.acceptRetryTimer);
      this.acceptRetryTimer = null;
    }
    if (this.ringTimeoutTimer) {
      clearTimeout(this.ringTimeoutTimer);
      this.ringTimeoutTimer = null;
    }
    if (this.outgoingIceFlushTimer) {
      clearTimeout(this.outgoingIceFlushTimer);
      this.outgoingIceFlushTimer = null;
    }
    if (this.disconnectGraceTimer) {
      clearTimeout(this.disconnectGraceTimer);
      this.disconnectGraceTimer = null;
    }
    if (this.iceRestartRetryTimer) {
      clearTimeout(this.iceRestartRetryTimer);
      this.iceRestartRetryTimer = null;
    }
    if (this.statsTimer) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.endDismissTimer) {
      clearTimeout(this.endDismissTimer);
      this.endDismissTimer = null;
    }
  }

  private stopRelayBridge() {
    if (this.relayBridge) {
      this.relayBridge.stop();
      this.relayBridge = null;
    }
    this.relayModeActive = false;
  }

  private teardownPeerAndMedia() {
    this.clearAllTimers();
    this.stopRelayBridge();
    callTones.stopLoop();
    this.releaseWakeLock();
    this.syncAndroidAudioMode(false, false);
    transportClient.setCallActive(false);

    if (this.pc) {
      try {
        this.pc.onicecandidate = null;
        this.pc.ontrack = null;
        this.pc.onnegotiationneeded = null;
        this.pc.oniceconnectionstatechange = null;
        this.pc.onconnectionstatechange = null;
        this.pc.onsignalingstatechange = null;
        this.pc.close();
      } catch {
        // Ignore
      }
      this.pc = null;
    }

    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // Ignore
        }
      });
      this.localStream = null;
    }

    if (this.remoteMediaStreamBacking) {
      this.remoteMediaStreamBacking.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // Ignore
        }
      });
      this.remoteMediaStreamBacking = null;
    }
    this.remoteStream = null;
    this.webrtcConnected = false;
    this.makingOffer = false;
    this.ignoreOffer = false;
    this.isSettingRemoteAnswerPending = false;
    this.answerAcked = false;
    this.pendingIceCandidates = [];
    this.outgoingIceBuffer = [];
    this.legacyPendingOffer = null;
    this.lastPacketStats = null;
    this.consecutivePoorIntervals = 0;
    this.consecutiveGoodIntervals = 0;
    this.hasPlayedConnectedChime = false;
  }

  private async acquireLocalMedia(
    wantVideo: boolean,
    facingMode: 'user' | 'environment' = 'user'
  ): Promise<{ stream: MediaStream; audioOnlyFallback: boolean }> {
    const lowData = this.qualityPreset === 'saver' || (this.qualityPreset === 'auto' && Boolean(this.ctx?.isLowDataMode()));
    const audioConstraints: MediaTrackConstraints = {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: { ideal: 1 },
      sampleRate: { ideal: 48000 },
    };
    const videoConstraints: MediaTrackConstraints = lowData
      ? {
          facingMode: { ideal: facingMode },
          width: { ideal: 640, max: 960 },
          height: { ideal: 360, max: 540 },
          frameRate: { ideal: 24, max: 24 },
        }
      : {
          facingMode: { ideal: facingMode },
          width: { ideal: 1280, max: 1280 },
          height: { ideal: 720, max: 720 },
          frameRate: { ideal: 30, max: 30 },
        };

    if (wantVideo) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: audioConstraints,
          video: videoConstraints,
        });
        return { stream, audioOnlyFallback: false };
      } catch {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            audio: audioConstraints,
            video: true,
          });
          return { stream, audioOnlyFallback: false };
        } catch {
          const audioStream = await navigator.mediaDevices.getUserMedia({
            audio: audioConstraints,
            video: false,
          });
          return { stream: audioStream, audioOnlyFallback: true };
        }
      }
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: audioConstraints,
      video: false,
    });
    return { stream, audioOnlyFallback: false };
  }

  private recordCallOnce(session: ActiveCallSession, durationSec: number, reason: CallEndReason) {
    if (this.recordedCallIds.has(session.callId)) return;
    this.recordedCallIds.add(session.callId);
    if (this.recordedCallIds.size > 60) {
      const oldest = this.recordedCallIds.values().next().value;
      if (oldest) this.recordedCallIds.delete(oldest);
    }
    const direction: 'incoming' | 'outgoing' | 'missed' =
      durationSec === 0 && session.direction === 'incoming' && reason !== 'declined'
        ? 'missed'
        : session.direction;
    this.ctx?.onCallRecord({
      contactId: session.contactId,
      direction,
      mode: session.mode,
      durationSec,
      timestamp: Date.now(),
    });
  }

  private finalizeCall(reason: CallEndReason, opts?: { sendHangup?: boolean; immediate?: boolean }) {
    const current = this.session;
    if (!current) {
      this.teardownPeerAndMedia();
      this.emitSnapshot();
      return;
    }

    const callId = current.callId;
    const elapsed =
      current.connectedAt && (current.state === 'connected' || current.state === 'reconnecting')
        ? Math.max(1, Math.floor((Date.now() - current.connectedAt) / 1000))
        : 0;

    if (opts?.sendHangup && current.state !== 'ended') {
      const myName = this.ctx?.getMyIdentity()?.displayName || 'Contact';
      transportClient.sendCallSignal(
        current.peerRendezvousId,
        { callEvent: 'hangup', callId, reason },
        undefined,
        { critical: true }
      );
      if (elapsed === 0 && current.direction === 'outgoing') {
        transportClient.sendMissedCallNotice({
          targetRendezvousId: current.peerRendezvousId,
          senderDisplayName: myName,
          mode: current.mode,
        });
      }
    }

    clearShushNotifications(`incoming-call-${current.contactId}`);
    this.recordCallOnce(current, elapsed, reason);
    this.teardownPeerAndMedia();

    if (opts?.immediate) {
      this.session = null;
      this.emitSnapshot();
      return;
    }

    callTones.playEndedTone(reason);
    this.session = {
      ...current,
      state: 'ended',
      endReason: reason,
      isPiP: false,
      videoUpgradePending: null,
    };
    this.emitSnapshot();

    this.endDismissTimer = setTimeout(() => {
      if (this.session?.callId === callId && this.session.state === 'ended') {
        this.session = null;
        this.emitSnapshot();
      }
    }, 1500);
  }

  private markCallConnected(callId: string, peerId: string, viaRelay: boolean) {
    if (!this.session || this.session.callId !== callId || this.session.state === 'ended') return;

    if (this.disconnectGraceTimer) {
      clearTimeout(this.disconnectGraceTimer);
      this.disconnectGraceTimer = null;
    }
    if (this.iceRestartRetryTimer) {
      clearTimeout(this.iceRestartRetryTimer);
      this.iceRestartRetryTimer = null;
    }
    if (this.ringTimeoutTimer) {
      clearTimeout(this.ringTimeoutTimer);
      this.ringTimeoutTimer = null;
    }
    this.clearConnectingTimers();
    callTones.stopLoop();

    if (!viaRelay) {
      // Direct WebRTC connected -> stop relay fallback so zero duplicate audio ever plays
      this.webrtcConnected = true;
      if (this.relayModeActive) {
        this.stopRelayBridge();
        if (this.remoteMediaStreamBacking) {
          const live = this.remoteMediaStreamBacking
            .getTracks()
            .filter((t) => t.readyState !== 'ended');
          this.remoteStream = new MediaStream(live);
        }
      }
    }

    if (!this.hasPlayedConnectedChime) {
      this.hasPlayedConnectedChime = true;
      callTones.playConnectedChime();
      hapticTick(18);
    }

    const connectedAt = this.session.connectedAt || Date.now();
    this.updateSession({
      state: 'connected',
      connectedAt,
      startedAt: connectedAt,
      reconnectAttempt: 0,
      transportMode: viaRelay ? 'relay' : 'webrtc',
      qualityPreset: this.qualityPreset,
      networkQuality: viaRelay ? 'good' : this.session.networkQuality || 'good',
    });
    this.sendMediaState();
    this.startQualityAndHeartbeatLoops(callId, peerId);
  }

  public setQualityPreset(preset: CallQualityPreset): void {
    this.qualityPreset = preset;
    if (this.session) {
      this.updateSession({ qualityPreset: preset });
    }
    const lowData = preset === 'saver' || (preset === 'auto' && Boolean(this.ctx?.isLowDataMode()));
    const hdBoost = preset === 'hd';
    this.currentVideoBitrateCap = lowData ? 420_000 : hdBoost ? 1_850_000 : 1_250_000;
    this.currentScaleDownBy = lowData ? 1.5 : 1.0;
    if (this.pc) {
      void configureMediaSenders(this.pc, lowData, this.currentVideoBitrateCap, {
        scaleDownBy: this.currentScaleDownBy,
        maxFramerate: lowData ? 20 : 30,
        hdBoost,
      });
    }
  }

  private async engageRelayFallback(
    callId: string,
    peerId: string,
    notifyPeer: boolean
  ): Promise<void> {
    if (!this.session || this.session.callId !== callId || this.session.state === 'ended') return;
    if (this.webrtcConnected) return;

    const myId = this.ctx?.getMyIdentity()?.rendezvousId || '';
    if (!myId) return;

    if (!this.relayBridge) {
      this.relayModeActive = true;
      this.relayBridge = new RelayMediaBridge({
        callId,
        myId,
        peerId,
        getLocalStream: () => this.localStream,
        isMuted: () => Boolean(this.session?.isMuted),
        isVideoEnabled: () =>
          Boolean(this.session?.isVideoEnabled && !this.session?.voiceFirstFallback),
        isSpeakerOn: () => Boolean(this.session?.isSpeakerOn),
        getQualityPreset: () => this.qualityPreset,
        getWsBufferedAmount: () => transportClient.getWsBufferedAmount(),
        onSendBinaryFrame: (packet) => transportClient.sendCallMediaBinaryFrame(peerId, packet),
        onSendFrame: (frame) => {
          transportClient.sendCallMediaFrame(
            peerId,
            frame as unknown as Record<string, unknown>
          );
        },
        onRemoteVideoStream: (stream) => {
          if (!this.webrtcConnected && this.session?.callId === callId) {
            this.remoteStream = stream;
            this.updateSession({ isRemoteVideoEnabled: true });
          }
        },
        onRemoteMediaActivity: () => {
          this.lastInboundBytesAt = Date.now();
          this.lastPeerHeartbeatAt = Date.now();
          if (
            this.session &&
            this.session.callId === callId &&
            (this.session.state === 'connecting' || this.session.state === 'reconnecting')
          ) {
            this.markCallConnected(callId, peerId, true);
          }
        },
      });
      await this.relayBridge.start();
    }

    if (notifyPeer) {
      transportClient.sendCallSignal(
        peerId,
        { callEvent: 'relay-fallback', callId },
        undefined,
        { critical: true }
      );
    }
  }

  /**
   * Handles incoming compact binary encrypted real-time media packets over WebSocket.
   */
  public handleIncomingBinaryMediaPacket(fromRendezvousId: string, packet: Uint8Array): void {
    const current = this.session;
    if (!current || current.state === 'ended' || current.peerRendezvousId !== fromRendezvousId) {
      return;
    }
    const parsed = unpackBinaryRelayFrame(packet);
    if (!parsed || parsed.callId !== current.callId) return;
    if (this.webrtcConnected) return;

    if (!this.relayBridge) {
      void this.engageRelayFallback(current.callId, fromRendezvousId, false).then(() => {
        void this.relayBridge?.handleIncomingBinaryPacket(packet);
      });
      return;
    }
    void this.relayBridge.handleIncomingBinaryPacket(packet);
  }

  /**
   * Handles incoming JSON encrypted real-time media frames (MQTT / legacy fallback).
   */
  public handleIncomingMediaFrame(
    fromRendezvousId: string,
    rawFrame: Record<string, unknown>
  ): void {
    const current = this.session;
    if (!current || current.state === 'ended' || current.peerRendezvousId !== fromRendezvousId) {
      return;
    }
    const callId = typeof rawFrame.callId === 'string' ? rawFrame.callId : '';
    if (callId !== current.callId) return;
    if (this.webrtcConnected) return;

    const frame = rawFrame as unknown as RelayMediaFramePayload;
    if (!this.relayBridge) {
      void this.engageRelayFallback(current.callId, fromRendezvousId, false).then(() => {
        void this.relayBridge?.handleIncomingFrame(frame);
      });
      return;
    }
    void this.relayBridge.handleIncomingFrame(frame);
  }

  /**
   * Starts an outgoing voice or video call with two-phase WhatsApp handshake.
   */
  public async startOutgoingCall(
    contact: { id: string; displayName: string; rendezvousId: string },
    mode: 'voice' | 'video'
  ): Promise<void> {
    const myIdentity = this.ctx?.getMyIdentity();
    if (!myIdentity) return;
    if (this.session && this.session.state !== 'ended') {
      this.ctx?.onNotify('You are already on a call.');
      return;
    }

    this.teardownPeerAndMedia();
    transportClient.setCallActive(true);
    hapticTick(14);
    const callId = `call-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const defaultSpeaker = mode === 'video';

    this.session = {
      callId,
      contactId: contact.id,
      peerRendezvousId: contact.rendezvousId,
      mode,
      direction: 'outgoing',
      state: 'calling',
      startedAt: Date.now(),
      isMuted: false,
      isSpeakerOn: defaultSpeaker,
      isVideoEnabled: mode === 'video',
      isRemoteMuted: false,
      isRemoteVideoEnabled: mode === 'video',
      facingMode: 'user',
      networkQuality: 'good',
      reconnectAttempt: 0,
      videoUpgradePending: null,
      isPiP: false,
    };
    this.acquireWakeLock();
    this.syncAndroidAudioMode(true, defaultSpeaker);
    this.emitSnapshot();

    try {
      const { stream, audioOnlyFallback } = await this.acquireLocalMedia(mode === 'video', 'user');
      if (!this.session || this.session.callId !== callId || this.session.state === 'ended') {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      this.localStream = stream;
      if (audioOnlyFallback && mode === 'video') {
        this.updateSession({ isVideoEnabled: false, audioOnlyFallback: true });
        this.ctx?.onNotify('Camera unavailable — continuing with voice.');
      } else {
        this.emitSnapshot();
      }
    } catch {
      this.ctx?.onNotify('Allow microphone access to place calls.');
      this.finalizeCall('failed', { sendHangup: false, immediate: true });
      return;
    }

    if (!transportClient.connected) {
      transportClient.reconnectNow();
    }

    callTones.startCallingPulse();

    const sendInvite = () => {
      if (
        !this.session ||
        this.session.callId !== callId ||
        (this.session.state !== 'calling' && this.session.state !== 'ringing')
      ) {
        if (this.inviteRetryTimer) {
          clearInterval(this.inviteRetryTimer);
          this.inviteRetryTimer = null;
        }
        return;
      }
      transportClient.sendCallSignal(
        contact.rendezvousId,
        {
          callEvent: 'invite',
          callId,
          mode: this.session.mode,
          videoEnabled: this.session.isVideoEnabled,
          sentAt: Date.now(),
        },
        {
          mode: this.session.mode,
          callerName: myIdentity.displayName,
          callerHandle: myIdentity.handle,
        },
        { critical: true }
      );
    };

    sendInvite();
    this.inviteRetryTimer = setInterval(sendInvite, 2000);

    this.ringTimeoutTimer = setTimeout(() => {
      if (
        this.session &&
        this.session.callId === callId &&
        (this.session.state === 'calling' || this.session.state === 'ringing')
      ) {
        this.finalizeCall('no-answer', { sendHangup: true });
      }
    }, RING_TIMEOUT_MS);
  }

  /**
   * Accepts an incoming ringing call (optionally with camera off for video calls).
   */
  public async acceptIncomingCall(opts?: { withVideo?: boolean }): Promise<void> {
    const current = this.session;
    if (!current || current.direction !== 'incoming' || current.state !== 'ringing') return;
    const callId = current.callId;
    const peerId = current.peerRendezvousId;
    const wantVideo = current.mode === 'video' && opts?.withVideo !== false;

    transportClient.setCallActive(true);
    callTones.stopLoop();
    clearShushNotifications(`incoming-call-${current.contactId}`);
    if (this.ringTimeoutTimer) {
      clearTimeout(this.ringTimeoutTimer);
      this.ringTimeoutTimer = null;
    }

    this.updateSession({
      state: 'connecting',
      isVideoEnabled: wantVideo,
      isSpeakerOn: current.mode === 'video',
    });
    this.acquireWakeLock();
    this.syncAndroidAudioMode(true, current.mode === 'video');

    try {
      const { stream, audioOnlyFallback } = await this.acquireLocalMedia(wantVideo, 'user');
      if (!this.session || this.session.callId !== callId || this.session.state === 'ended') {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      this.localStream = stream;
      if (audioOnlyFallback && wantVideo) {
        this.updateSession({ isVideoEnabled: false, audioOnlyFallback: true });
        this.ctx?.onNotify('Camera unavailable — answering with voice.');
      } else {
        this.emitSnapshot();
      }
    } catch {
      this.ctx?.onNotify('Microphone access is required to answer.');
      this.declineIncomingCall();
      return;
    }

    await this.setupPeerConnection(callId, peerId, false);

    if (this.legacyPendingOffer && this.legacyPendingOffer.fromRendezvousId === peerId) {
      const legacy = this.legacyPendingOffer;
      this.legacyPendingOffer = null;
      await this.handleRemoteDescription(callId, peerId, legacy.sdp);
      return;
    }

    const sendAccept = () => {
      if (!this.session || this.session.callId !== callId || this.session.state !== 'connecting') {
        if (this.acceptRetryTimer) {
          clearInterval(this.acceptRetryTimer);
          this.acceptRetryTimer = null;
        }
        return;
      }
      if (this.pc?.remoteDescription) {
        if (this.acceptRetryTimer) {
          clearInterval(this.acceptRetryTimer);
          this.acceptRetryTimer = null;
        }
        return;
      }
      transportClient.sendCallSignal(
        peerId,
        {
          callEvent: 'accept',
          callId,
          videoEnabled: this.session.isVideoEnabled,
        },
        undefined,
        { critical: true }
      );
    };

    sendAccept();
    this.acceptRetryTimer = setInterval(sendAccept, 1600);
  }

  public declineIncomingCall() {
    const current = this.session;
    if (!current) return;
    if (current.direction === 'incoming' && current.state === 'ringing') {
      clearShushNotifications(`incoming-call-${current.contactId}`);
      transportClient.sendCallSignal(
        current.peerRendezvousId,
        { callEvent: 'decline', callId: current.callId },
        undefined,
        { critical: true }
      );
      this.finalizeCall('declined', { sendHangup: false, immediate: true });
      return;
    }
    this.endCall();
  }

  public endCall() {
    this.finalizeCall('ended', { sendHangup: true });
  }

  public toggleMute() {
    if (!this.session || this.session.state === 'ended') return;
    const nextMuted = !this.session.isMuted;
    this.localStream?.getAudioTracks().forEach((t) => {
      t.enabled = !nextMuted;
    });
    this.updateSession({ isMuted: nextMuted });
    this.sendMediaState();
  }

  public toggleSpeaker() {
    if (!this.session || this.session.state === 'ended') return;
    const nextSpeaker = !this.session.isSpeakerOn;
    this.updateSession({ isSpeakerOn: nextSpeaker });
    this.syncAndroidAudioMode(true, nextSpeaker);
    this.relayBridge?.syncSpeakerVolume();
    this.relayBridge?.resumeAudioPlayback();
  }

  public togglePiP() {
    if (!this.session || this.session.state === 'ended') return;
    this.updateSession({ isPiP: !this.session.isPiP });
  }

  public async toggleVideo(): Promise<void> {
    if (!this.session || this.session.state === 'ended') return;
    const existingVideoTracks = this.localStream?.getVideoTracks() || [];

    if (existingVideoTracks.length > 0) {
      const nextEnabled = !this.session.isVideoEnabled;
      existingVideoTracks.forEach((t) => {
        t.enabled = nextEnabled;
      });
      this.updateSession({
        isVideoEnabled: nextEnabled,
        voiceFirstFallback: false,
        videoUpgradePending: null,
      });
      this.sendMediaState();
      return;
    }

    const callId = this.session.callId;
    const peerId = this.session.peerRendezvousId;
    const facing = this.session.facingMode || 'user';
    const lowData = this.ctx?.isLowDataMode() || false;

    try {
      const vidStream = await navigator.mediaDevices.getUserMedia({
        video: lowData
          ? { facingMode: { ideal: facing }, width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24 } }
          : { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      });
      const vTrack = vidStream.getVideoTracks()[0];
      if (!vTrack) return;

      const latest = this.getSession();
      if (!latest || latest.callId !== callId || latest.state === 'ended') {
        vTrack.stop();
        return;
      }

      const audioTracks = this.localStream?.getAudioTracks() || [];
      const merged = new MediaStream([...audioTracks, vTrack]);
      this.localStream = merged;

      if (this.pc && !this.relayModeActive) {
        const videoSender = this.pc.getSenders().find((s) => s.track?.kind === 'video');
        if (videoSender) {
          await videoSender.replaceTrack(vTrack);
        } else {
          this.pc.addTrack(vTrack, merged);
        }
        await configureMediaSenders(this.pc, lowData, this.currentVideoBitrateCap);
        await this.negotiateNow(callId, peerId, false);
      }
      this.relayBridge?.refreshLocalMedia();

      this.updateSession({
        mode: 'video',
        isVideoEnabled: true,
        isSpeakerOn: true,
        voiceFirstFallback: false,
        audioOnlyFallback: false,
        videoUpgradePending: null,
      });
      this.syncAndroidAudioMode(true, true);
      this.sendMediaState();
    } catch {
      this.ctx?.onNotify('Allow camera access to turn on video.');
    }
  }

  public async acceptVideoUpgrade(): Promise<void> {
    if (!this.session || this.session.state === 'ended') return;
    this.updateSession({ videoUpgradePending: null });
    if (!this.session.isVideoEnabled) {
      await this.toggleVideo();
    }
  }

  public dismissVideoUpgrade(): void {
    if (!this.session) return;
    this.updateSession({ videoUpgradePending: null });
  }

  public async flipCamera(): Promise<void> {
    if (!this.session || this.session.state === 'ended' || !this.session.isVideoEnabled) return;
    const callId = this.session.callId;
    const prevMode = this.session.facingMode || 'user';
    const nextMode: 'user' | 'environment' = prevMode === 'user' ? 'environment' : 'user';
    const lowData = this.ctx?.isLowDataMode() || false;

    const oldVideoTracks = this.localStream?.getVideoTracks() || [];
    oldVideoTracks.forEach((t) => {
      try {
        t.stop();
      } catch {
        // Ignore
      }
    });

    try {
      const newStream = await navigator.mediaDevices.getUserMedia({
        video: lowData
          ? { facingMode: { ideal: nextMode }, width: { ideal: 640 }, height: { ideal: 360 } }
          : { facingMode: { ideal: nextMode }, width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      const newTrack = newStream.getVideoTracks()[0];
      if (!newTrack) return;

      const latest = this.getSession();
      if (!latest || latest.callId !== callId || latest.state === 'ended') {
        newTrack.stop();
        return;
      }

      const audioTracks = this.localStream?.getAudioTracks() || [];
      this.localStream = new MediaStream([...audioTracks, newTrack]);
      const videoTransceiver = this.pc
        ?.getTransceivers()
        .find(
          (tr) =>
            tr.sender.track?.kind === 'video' ||
            tr.receiver.track?.kind === 'video'
        );
      const sender =
        videoTransceiver?.sender ||
        this.pc?.getSenders().find((s) => s.track?.kind === 'video');
      if (sender) {
        await sender.replaceTrack(newTrack);
      } else if (this.pc) {
        this.pc.addTrack(newTrack, this.localStream);
      }
      this.relayBridge?.refreshLocalMedia();
      this.updateSession({ facingMode: nextMode });
    } catch {
      try {
        const fallback = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: prevMode } },
        });
        const t = fallback.getVideoTracks()[0];
        if (t && this.session?.callId === callId) {
          const audioTracks = this.localStream?.getAudioTracks() || [];
          this.localStream = new MediaStream([...audioTracks, t]);
          const videoTransceiver = this.pc
            ?.getTransceivers()
            .find(
              (tr) =>
                tr.sender.track?.kind === 'video' ||
                tr.receiver.track?.kind === 'video'
            );
          const sender =
            videoTransceiver?.sender ||
            this.pc?.getSenders().find((s) => s.track?.kind === 'video');
          if (sender) await sender.replaceTrack(t);
          this.relayBridge?.refreshLocalMedia();
          this.emitSnapshot();
        }
      } catch {
        // Ignore
      }
      this.ctx?.onNotify('Could not switch camera on this device.');
    }
  }

  private sendMediaState() {
    if (!this.session || this.session.state === 'ended') return;
    transportClient.sendCallSignal(this.session.peerRendezvousId, {
      callEvent: 'media-state',
      callId: this.session.callId,
      audioMuted: this.session.isMuted,
      videoEnabled: this.session.isVideoEnabled,
      mode: this.session.mode,
    });
  }

  public onNetworkOrTransportRecovered() {
    const current = this.session;
    if (!current || current.state === 'ended') return;

    if (current.direction === 'outgoing' && (current.state === 'calling' || current.state === 'ringing')) {
      const myIdentity = this.ctx?.getMyIdentity();
      if (myIdentity) {
        transportClient.sendCallSignal(
          current.peerRendezvousId,
          {
            callEvent: 'invite',
            callId: current.callId,
            mode: current.mode,
            videoEnabled: current.isVideoEnabled,
          },
          {
            mode: current.mode,
            callerName: myIdentity.displayName,
            callerHandle: myIdentity.handle,
          },
          { critical: true }
        );
      }
      return;
    }

    if (this.relayModeActive) {
      transportClient.sendCallSignal(
        current.peerRendezvousId,
        { callEvent: 'ping', callId: current.callId },
        undefined,
        { critical: true }
      );
      return;
    }

    if (
      this.pc &&
      (current.state === 'reconnecting' ||
        current.state === 'connecting' ||
        this.pc.iceConnectionState === 'disconnected' ||
        this.pc.iceConnectionState === 'failed')
    ) {
      void this.triggerIceRestart(current.callId, current.peerRendezvousId, true);
    }
  }

  public async handleIncomingSignal(sig: IncomingSignal): Promise<void> {
    if (!this.ctx) return;
    const from = sig.fromRendezvousId;
    if (!from || this.ctx.isBlocked(from)) return;

    const payload = sig.signal || {};
    const callEvent = typeof payload.callEvent === 'string' ? payload.callEvent : '';
    const incomingCallId = typeof payload.callId === 'string' ? payload.callId : '';

    // 1. Incoming Call Invite
    if (callEvent === 'invite') {
      const mode: 'voice' | 'video' =
        payload.mode === 'video' || sig.callMeta?.mode === 'video' ? 'video' : 'voice';

      if (this.session && this.session.callId === incomingCallId && this.session.state !== 'ended') {
        if (this.session.state === 'ringing') {
          transportClient.sendCallSignal(
            from,
            { callEvent: 'ringing', callId: incomingCallId },
            undefined,
            { critical: true }
          );
        } else if (this.session.state === 'connecting' && !this.pc?.remoteDescription) {
          transportClient.sendCallSignal(
            from,
            { callEvent: 'accept', callId: incomingCallId, videoEnabled: this.session.isVideoEnabled },
            undefined,
            { critical: true }
          );
        }
        return;
      }

      if (this.session && this.session.state !== 'ended') {
        if (
          this.session.peerRendezvousId === from &&
          this.session.direction === 'outgoing' &&
          (this.session.state === 'calling' || this.session.state === 'ringing')
        ) {
          const myId = this.ctx.getMyIdentity()?.rendezvousId || '';
          if (myId < from) {
            if (this.inviteRetryTimer) {
              clearInterval(this.inviteRetryTimer);
              this.inviteRetryTimer = null;
            }
            if (this.ringTimeoutTimer) {
              clearTimeout(this.ringTimeoutTimer);
              this.ringTimeoutTimer = null;
            }
            this.session = {
              ...this.session,
              callId: incomingCallId,
              direction: 'incoming',
              state: 'ringing',
              mode: this.session.mode === 'video' || mode === 'video' ? 'video' : 'voice',
            };
            this.emitSnapshot();
            await this.acceptIncomingCall({ withVideo: this.session.mode === 'video' });
          }
          return;
        }

        transportClient.sendCallSignal(
          from,
          { callEvent: 'busy', callId: incomingCallId },
          undefined,
          { critical: true }
        );
        return;
      }

      const contact = this.ctx.resolveContactByRendezvousId(from, sig.callMeta);
      if (!contact) return;

      this.teardownPeerAndMedia();
      transportClient.setCallActive(true);
      this.session = {
        callId: incomingCallId || `call-${Date.now().toString(36)}`,
        contactId: contact.id,
        peerRendezvousId: from,
        mode,
        direction: 'incoming',
        state: 'ringing',
        startedAt: Date.now(),
        isMuted: false,
        isSpeakerOn: mode === 'video',
        isVideoEnabled: mode === 'video',
        isRemoteMuted: false,
        isRemoteVideoEnabled: payload.videoEnabled !== false && mode === 'video',
        facingMode: 'user',
        networkQuality: 'good',
        reconnectAttempt: 0,
        videoUpgradePending: null,
        isPiP: false,
      };
      this.emitSnapshot();

      transportClient.sendCallSignal(
        from,
        { callEvent: 'ringing', callId: this.session.callId },
        undefined,
        { critical: true }
      );

      callTones.startIncomingRingtone();
      if (document.visibilityState === 'hidden') {
        showShushNotification(
          contact.displayName,
          mode === 'video' ? 'Incoming video call' : 'Incoming voice call',
          `incoming-call-${contact.id}`,
          { requireInteraction: true }
        );
      }

      const activeCid = this.session.callId;
      this.ringTimeoutTimer = setTimeout(() => {
        if (this.session?.callId === activeCid && this.session.state === 'ringing') {
          this.finalizeCall('no-answer', { sendHangup: false, immediate: true });
        }
      }, RING_TIMEOUT_MS + 3000);
      return;
    }

    const current = this.session;
    if (callEvent) {
      if (!current || current.peerRendezvousId !== from) return;
      if (incomingCallId && incomingCallId !== current.callId) return;

      if (callEvent === 'ringing') {
        if (current.direction === 'outgoing' && current.state === 'calling') {
          this.updateSession({ state: 'ringing' });
          callTones.startOutgoingRingback();
        }
        return;
      }

      if (callEvent === 'accept') {
        if (current.direction === 'outgoing' && (current.state === 'calling' || current.state === 'ringing')) {
          if (this.inviteRetryTimer) {
            clearInterval(this.inviteRetryTimer);
            this.inviteRetryTimer = null;
          }
          if (this.ringTimeoutTimer) {
            clearTimeout(this.ringTimeoutTimer);
            this.ringTimeoutTimer = null;
          }
          callTones.stopLoop();
          this.updateSession({
            state: 'connecting',
            isRemoteVideoEnabled:
              typeof payload.videoEnabled === 'boolean' ? payload.videoEnabled : current.mode === 'video',
          });
          await this.setupPeerConnection(current.callId, from, true);
        } else if (current.direction === 'outgoing' && current.state === 'connecting') {
          if (this.pc?.localDescription) {
            transportClient.sendCallSignal(
              from,
              { callId: current.callId, sdp: this.pc.localDescription.toJSON() },
              undefined,
              { critical: true }
            );
          } else if (this.pc && !this.makingOffer) {
            await this.negotiateNow(current.callId, from, false);
          }
        }
        return;
      }

      if (callEvent === 'answer-ack') {
        this.answerAcked = true;
        if (this.answerRetryTimer) {
          clearInterval(this.answerRetryTimer);
          this.answerRetryTimer = null;
        }
        return;
      }

      if (callEvent === 'relay-fallback') {
        if (!this.webrtcConnected && current.state !== 'ended') {
          await this.engageRelayFallback(current.callId, from, false);
          transportClient.sendCallSignal(
            from,
            { callEvent: 'relay-fallback-ack', callId: current.callId },
            undefined,
            { critical: true }
          );
          this.markCallConnected(current.callId, from, true);
        }
        return;
      }

      if (callEvent === 'relay-fallback-ack') {
        if (!this.webrtcConnected && current.state !== 'ended') {
          await this.engageRelayFallback(current.callId, from, false);
          this.markCallConnected(current.callId, from, true);
        }
        return;
      }

      if (callEvent === 'decline') {
        this.finalizeCall('declined', { sendHangup: false });
        return;
      }

      if (callEvent === 'busy') {
        this.finalizeCall('busy', { sendHangup: false });
        return;
      }

      if (callEvent === 'hangup') {
        const remoteReason = (payload.reason as CallEndReason) || 'ended';
        this.finalizeCall(remoteReason === 'no-answer' ? 'no-answer' : 'ended', {
          sendHangup: false,
        });
        return;
      }

      if (callEvent === 'media-state') {
        const nextRemoteMuted =
          typeof payload.audioMuted === 'boolean' ? payload.audioMuted : current.isRemoteMuted;
        const nextRemoteVideo =
          typeof payload.videoEnabled === 'boolean'
            ? payload.videoEnabled
            : current.isRemoteVideoEnabled;
        const upgradedToVideo =
          nextRemoteVideo === true && current.mode === 'voice' && !current.isVideoEnabled;

        this.updateSession({
          isRemoteMuted: nextRemoteMuted,
          isRemoteVideoEnabled: nextRemoteVideo,
          mode: nextRemoteVideo ? 'video' : current.mode,
          videoUpgradePending: upgradedToVideo ? 'incoming' : current.videoUpgradePending,
        });
        return;
      }

      if (callEvent === 'ice-restart-request') {
        if (this.pc && current.state !== 'ended' && !this.relayModeActive) {
          void this.triggerIceRestart(current.callId, from, false);
        }
        return;
      }

      if (callEvent === 'ping') {
        this.lastPeerHeartbeatAt = Date.now();
        transportClient.sendCallSignal(from, { callEvent: 'pong', callId: current.callId });
        return;
      }

      if (callEvent === 'pong') {
        this.lastPeerHeartbeatAt = Date.now();
        return;
      }
    }

    // 2. SDP Offer / Answer
    if (payload.sdp) {
      const desc = payload.sdp as RTCSessionDescriptionInit;

      if (desc.type === 'offer' && (!current || current.state === 'ended')) {
        const contact = this.ctx.resolveContactByRendezvousId(from, sig.callMeta);
        if (!contact) return;
        const mode: 'voice' | 'video' = sig.callMeta?.mode === 'video' ? 'video' : 'voice';
        this.teardownPeerAndMedia();
        transportClient.setCallActive(true);
        this.legacyPendingOffer = { fromRendezvousId: from, sdp: desc };
        this.session = {
          callId: incomingCallId || `call-${Date.now().toString(36)}`,
          contactId: contact.id,
          peerRendezvousId: from,
          mode,
          direction: 'incoming',
          state: 'ringing',
          startedAt: Date.now(),
          isMuted: false,
          isSpeakerOn: mode === 'video',
          isVideoEnabled: mode === 'video',
          isRemoteMuted: false,
          isRemoteVideoEnabled: mode === 'video',
          facingMode: 'user',
          networkQuality: 'good',
          reconnectAttempt: 0,
          videoUpgradePending: null,
          isPiP: false,
        };
        this.emitSnapshot();
        callTones.startIncomingRingtone();
        return;
      }

      if (!current || current.peerRendezvousId !== from) return;
      if (incomingCallId && incomingCallId !== current.callId) return;

      if (this.acceptRetryTimer) {
        clearInterval(this.acceptRetryTimer);
        this.acceptRetryTimer = null;
      }
      if (desc.type === 'answer') {
        if (this.offerRetryTimer) {
          clearInterval(this.offerRetryTimer);
          this.offerRetryTimer = null;
        }
        // Acknowledge receipt of answer so callee stops resending
        transportClient.sendCallSignal(
          from,
          { callEvent: 'answer-ack', callId: current.callId },
          undefined,
          { critical: true }
        );
      }

      await this.handleRemoteDescription(current.callId, from, desc);
      return;
    }

    // 3. Batched or Single Trickled ICE Candidates
    const incomingList: RTCIceCandidateInit[] = [];
    if (Array.isArray(payload.candidates)) {
      for (const item of payload.candidates) {
        if (item && typeof item === 'object') {
          incomingList.push(item as RTCIceCandidateInit);
        }
      }
    } else if (payload.candidate && typeof payload.candidate === 'object') {
      incomingList.push(payload.candidate as RTCIceCandidateInit);
    }

    if (incomingList.length > 0) {
      if (!current || current.peerRendezvousId !== from || current.state === 'ended') return;
      if (incomingCallId && incomingCallId !== current.callId) return;

      for (const cand of incomingList) {
        if (this.pc && this.pc.remoteDescription && !this.ignoreOffer) {
          try {
            await this.pc.addIceCandidate(new RTCIceCandidate(cand));
          } catch {
            // Ignore stale candidate
          }
        } else if (this.pendingIceCandidates.length < 160) {
          this.pendingIceCandidates.push(cand);
        }
      }
    }
  }

  private flushOutgoingIceCandidates(callId: string, peerId: string) {
    if (this.outgoingIceFlushTimer) {
      clearTimeout(this.outgoingIceFlushTimer);
      this.outgoingIceFlushTimer = null;
    }
    if (this.outgoingIceBuffer.length === 0) return;
    if (!this.session || this.session.callId !== callId || this.session.state === 'ended') {
      this.outgoingIceBuffer = [];
      return;
    }
    const batch = this.outgoingIceBuffer.splice(0, this.outgoingIceBuffer.length);
    transportClient.sendCallSignal(peerId, {
      callId,
      candidates: batch,
    });
  }

  private queueOutgoingIceCandidate(
    callId: string,
    peerId: string,
    candidate: RTCIceCandidateInit | null
  ) {
    if (candidate) {
      this.outgoingIceBuffer.push(candidate);
      if (this.outgoingIceBuffer.length >= 12) {
        this.flushOutgoingIceCandidates(callId, peerId);
        return;
      }
      if (!this.outgoingIceFlushTimer) {
        this.outgoingIceFlushTimer = setTimeout(() => {
          this.flushOutgoingIceCandidates(callId, peerId);
        }, 140);
      }
    } else {
      // Null candidate means ICE gathering finished -> flush immediately
      this.flushOutgoingIceCandidates(callId, peerId);
    }
  }

  private armConnectingWatchdogs(callId: string, peerId: string) {
    if (this.connectFallbackTimer) clearTimeout(this.connectFallbackTimer);
    if (this.connectHardTimeoutTimer) clearTimeout(this.connectHardTimeoutTimer);

    // After 5.5s, if direct WebRTC ICE still hasn't connected (e.g., strict 4G/5G CGNAT or firewall),
    // automatically engage E2E Encrypted Real-Time Relay Fallback so the call connects cleanly!
    this.connectFallbackTimer = setTimeout(() => {
      this.connectFallbackTimer = null;
      if (
        !this.session ||
        this.session.callId !== callId ||
        this.session.state !== 'connecting' ||
        this.webrtcConnected
      ) {
        return;
      }
      void this.engageRelayFallback(callId, peerId, true);
    }, CONNECT_RELAY_FALLBACK_MS);

    // Absolute hard cap (18s): a call can NEVER hang on "Connecting..." forever
    this.connectHardTimeoutTimer = setTimeout(() => {
      this.connectHardTimeoutTimer = null;
      if (this.session && this.session.callId === callId && this.session.state === 'connecting') {
        this.ctx?.onNotify('Could not connect call.');
        this.finalizeCall('failed', { sendHangup: true });
      }
    }, CONNECT_HARD_TIMEOUT_MS);
  }

  private async setupPeerConnection(
    callId: string,
    peerId: string,
    initiateOffer: boolean
  ): Promise<void> {
    const iceServers = await getCallIceServers(false);
    if (!this.session || this.session.callId !== callId || this.session.state === 'ended') {
      return;
    }

    if (this.pc) {
      try {
        this.pc.close();
      } catch {
        // Ignore
      }
    }

    const pc = new RTCPeerConnection({
      iceServers,
      iceCandidatePoolSize: 4,
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
    });
    this.pc = pc;
    this.remoteMediaStreamBacking = new MediaStream();
    this.lastPeerHeartbeatAt = Date.now();
    this.lastInboundBytesAt = Date.now();
    this.answerAcked = false;
    this.outgoingIceBuffer = [];

    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        pc.addTrack(track, this.localStream);
      }
    }

    const lowData =
      this.qualityPreset === 'saver' ||
      (this.qualityPreset === 'auto' && Boolean(this.ctx?.isLowDataMode()));
    const hdBoost = this.qualityPreset === 'hd';
    applyPreferredCodecs(pc);
    this.currentVideoBitrateCap = lowData ? 420_000 : hdBoost ? 1_850_000 : 1_250_000;
    this.currentScaleDownBy = lowData ? 1.5 : 1.0;
    void configureMediaSenders(pc, lowData, this.currentVideoBitrateCap, {
      scaleDownBy: this.currentScaleDownBy,
      maxFramerate: lowData ? 20 : 30,
      hdBoost,
    });

    pc.ontrack = (ev) => {
      if (this.pc !== pc) return;
      const backing = this.remoteMediaStreamBacking || new MediaStream();
      if (!backing.getTracks().some((t) => t.id === ev.track.id)) {
        backing.addTrack(ev.track);
      }
      this.remoteMediaStreamBacking = backing;

      const publishRemote = () => {
        if (this.pc !== pc || !this.remoteMediaStreamBacking) return;
        const liveTracks = this.remoteMediaStreamBacking
          .getTracks()
          .filter((t) => t.readyState !== 'ended');
        this.remoteStream = new MediaStream(liveTracks);
        if (ev.track.kind === 'video' && !ev.track.muted && this.session) {
          this.session = { ...this.session, isRemoteVideoEnabled: true };
        }
        this.emitSnapshot();
      };

      publishRemote();
      ev.track.onunmute = publishRemote;
      ev.track.onended = publishRemote;
    };

    pc.onicecandidate = (ev) => {
      if (this.pc !== pc) return;
      this.queueOutgoingIceCandidate(
        callId,
        peerId,
        ev.candidate ? ev.candidate.toJSON() : null
      );
    };

    const handleConnectionState = () => {
      if (this.pc !== pc || !this.session || this.session.callId !== callId) return;
      const ice = pc.iceConnectionState;
      const conn = pc.connectionState;

      if (ice === 'connected' || ice === 'completed' || conn === 'connected') {
        this.markCallConnected(callId, peerId, false);
        return;
      }

      if (this.relayModeActive) {
        // Relay bridge is actively keeping audio/video flowing; ignore WebRTC ICE failures
        return;
      }

      if (ice === 'disconnected' || conn === 'disconnected') {
        if (this.session.state === 'connected' || this.session.state === 'reconnecting') {
          if (!this.disconnectGraceTimer) {
            this.disconnectGraceTimer = setTimeout(() => {
              this.disconnectGraceTimer = null;
              if (this.pc !== pc || !this.session || this.session.callId !== callId) return;
              if (this.relayModeActive) return;
              if (
                pc.iceConnectionState === 'disconnected' ||
                pc.iceConnectionState === 'failed' ||
                pc.connectionState === 'disconnected' ||
                pc.connectionState === 'failed'
              ) {
                this.enterReconnectingState(callId, peerId);
              }
            }, 1600);
          }
        }
        return;
      }

      if (ice === 'failed' || conn === 'failed') {
        if (this.disconnectGraceTimer) {
          clearTimeout(this.disconnectGraceTimer);
          this.disconnectGraceTimer = null;
        }
        if (this.session.state === 'connecting') {
          // Direct ICE failed while connecting -> engage encrypted relay bridge immediately!
          void this.engageRelayFallback(callId, peerId, true);
          return;
        }
        this.enterReconnectingState(callId, peerId);
      }
    };

    pc.oniceconnectionstatechange = handleConnectionState;
    pc.onconnectionstatechange = handleConnectionState;

    this.armConnectingWatchdogs(callId, peerId);

    if (initiateOffer) {
      await this.negotiateNow(callId, peerId, false);
    }
  }

  private async negotiateNow(callId: string, peerId: string, iceRestart: boolean): Promise<void> {
    const pc = this.pc;
    if (!pc || !this.session || this.session.callId !== callId || this.session.state === 'ended') {
      return;
    }
    if (this.makingOffer || pc.signalingState !== 'stable') return;

    try {
      this.makingOffer = true;
      const offer = await pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
      if (this.pc !== pc || pc.signalingState !== 'stable') return;
      const lowData = this.ctx?.isLowDataMode() || false;
      await setLocalDescriptionSafe(pc, offer, lowData);
      if (this.pc !== pc || !pc.localDescription) return;

      const sendOfferPacket = () => {
        if (
          this.pc !== pc ||
          !this.session ||
          this.session.callId !== callId ||
          this.session.state === 'ended' ||
          pc.signalingState !== 'have-local-offer' ||
          !pc.localDescription
        ) {
          if (this.offerRetryTimer) {
            clearInterval(this.offerRetryTimer);
            this.offerRetryTimer = null;
          }
          return;
        }
        transportClient.sendCallSignal(
          peerId,
          {
            callId,
            sdp: pc.localDescription.toJSON(),
            iceRestart,
          },
          undefined,
          { critical: true }
        );
      };

      sendOfferPacket();
      if (this.offerRetryTimer) clearInterval(this.offerRetryTimer);
      let offerRetries = 0;
      this.offerRetryTimer = setInterval(() => {
        offerRetries++;
        if (offerRetries > 5) {
          if (this.offerRetryTimer) {
            clearInterval(this.offerRetryTimer);
            this.offerRetryTimer = null;
          }
          return;
        }
        sendOfferPacket();
      }, 2200);
    } catch {
      // Relay fallback or retry handles transient SDP errors cleanly
    } finally {
      this.makingOffer = false;
    }
  }

  private async handleRemoteDescription(
    callId: string,
    peerId: string,
    desc: RTCSessionDescriptionInit
  ): Promise<void> {
    if (!this.pc) {
      await this.setupPeerConnection(callId, peerId, false);
    }
    const pc = this.pc;
    if (!pc || !this.session || this.session.callId !== callId) return;

    // Duplicate offer resend after we already answered -> resend our current answer immediately!
    if (
      desc.type === 'offer' &&
      pc.signalingState === 'stable' &&
      pc.localDescription?.type === 'answer' &&
      pc.remoteDescription?.sdp === desc.sdp
    ) {
      transportClient.sendCallSignal(
        peerId,
        { callId, sdp: pc.localDescription.toJSON() },
        undefined,
        { critical: true }
      );
      return;
    }

    // Duplicate answer resend after we already applied it -> ignore cleanly
    if (desc.type === 'answer' && pc.signalingState === 'stable') {
      return;
    }

    const polite = this.isPolitePeer();
    const readyForOffer =
      !this.makingOffer &&
      (pc.signalingState === 'stable' || this.isSettingRemoteAnswerPending);
    const offerCollision = desc.type === 'offer' && !readyForOffer;

    this.ignoreOffer = !polite && offerCollision;
    if (this.ignoreOffer) {
      return;
    }

    try {
      this.isSettingRemoteAnswerPending = desc.type === 'answer';
      if (offerCollision && pc.signalingState !== 'stable') {
        await Promise.all([
          pc.setLocalDescription({ type: 'rollback' }),
          pc.setRemoteDescription(new RTCSessionDescription(desc)),
        ]);
      } else {
        await pc.setRemoteDescription(new RTCSessionDescription(desc));
      }
      this.isSettingRemoteAnswerPending = false;

      const queued = this.pendingIceCandidates.splice(0, this.pendingIceCandidates.length);
      for (const cand of queued) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(cand));
        } catch {
          // Ignore stale ICE candidate
        }
      }

      if (desc.type === 'offer') {
        const answer = await pc.createAnswer();
        const lowData = this.ctx?.isLowDataMode() || false;
        await setLocalDescriptionSafe(pc, answer, lowData);
        if (this.pc !== pc || !pc.localDescription) return;

        this.answerAcked = false;
        const transmitAnswer = () => {
          if (this.pc !== pc || !pc.localDescription) return;
          transportClient.sendCallSignal(
            peerId,
            {
              callId,
              sdp: pc.localDescription.toJSON(),
            },
            undefined,
            { critical: true }
          );
        };

        // Always send initial answer immediately
        transmitAnswer();

        if (this.answerRetryTimer) clearInterval(this.answerRetryTimer);
        let ansRetries = 0;
        this.answerRetryTimer = setInterval(() => {
          ansRetries++;
          if (
            ansRetries > 5 ||
            this.pc !== pc ||
            !this.session ||
            this.session.callId !== callId ||
            this.session.state === 'ended' ||
            this.answerAcked
          ) {
            if (this.answerRetryTimer) {
              clearInterval(this.answerRetryTimer);
              this.answerRetryTimer = null;
            }
            return;
          }
          transmitAnswer();
        }, 2200);
      }

      const ice = pc.iceConnectionState;
      if (ice === 'connected' || ice === 'completed') {
        this.markCallConnected(callId, peerId, false);
      }
    } catch {
      this.isSettingRemoteAnswerPending = false;
    }
  }

  private enterReconnectingState(callId: string, peerId: string) {
    if (!this.session || this.session.callId !== callId || this.session.state === 'ended') return;
    if (this.relayModeActive) return;

    const attempt = (this.session.reconnectAttempt || 0) + 1;

    // After 2 failed ICE restart attempts on a strict firewall/CGNAT switch, engage encrypted relay fallback!
    if (attempt >= 3 && !this.relayModeActive) {
      void this.engageRelayFallback(callId, peerId, true);
    }

    if (attempt > MAX_ICE_RESTART_ATTEMPTS) {
      this.ctx?.onNotify('Call disconnected due to poor network.');
      this.finalizeCall('failed', { sendHangup: true });
      return;
    }

    if (this.session.state !== 'reconnecting') {
      callTones.startReconnectingPulse();
    }
    this.updateSession({
      state: 'reconnecting',
      reconnectAttempt: attempt,
      networkQuality: 'poor',
    });

    void this.triggerIceRestart(callId, peerId, true);

    if (this.iceRestartRetryTimer) clearTimeout(this.iceRestartRetryTimer);
    const delayMs = Math.min(7000, 2200 + attempt * 1000);
    this.iceRestartRetryTimer = setTimeout(() => {
      this.iceRestartRetryTimer = null;
      if (
        this.session &&
        this.session.callId === callId &&
        this.session.state === 'reconnecting' &&
        !this.relayModeActive
      ) {
        this.enterReconnectingState(callId, peerId);
      }
    }, delayMs);
  }

  private async triggerIceRestart(
    callId: string,
    peerId: string,
    refreshIceConfig: boolean
  ): Promise<void> {
    const pc = this.pc;
    if (!pc || !this.session || this.session.callId !== callId || this.session.state === 'ended') {
      return;
    }

    if (refreshIceConfig) {
      try {
        const freshServers = await getCallIceServers(true);
        if (this.pc === pc && typeof pc.setConfiguration === 'function') {
          pc.setConfiguration({
            iceServers: freshServers,
            iceCandidatePoolSize: 4,
            bundlePolicy: 'max-bundle',
            rtcpMuxPolicy: 'require',
          });
        }
      } catch {
        // Continue with existing ICE configuration
      }
    }

    const attempt = this.session.reconnectAttempt || 1;
    if (this.isPolitePeer() && attempt === 1) {
      transportClient.sendCallSignal(
        peerId,
        { callEvent: 'ice-restart-request', callId },
        undefined,
        { critical: true }
      );
      return;
    }

    await this.negotiateNow(callId, peerId, true);
  }

  private startQualityAndHeartbeatLoops(callId: string, peerId: string) {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.statsTimer) clearInterval(this.statsTimer);

    this.lastPeerHeartbeatAt = Date.now();
    this.lastInboundBytesAt = Date.now();

    this.heartbeatTimer = setInterval(() => {
      if (!this.session || this.session.callId !== callId || this.session.state === 'ended') {
        return;
      }
      transportClient.sendCallSignal(peerId, { callEvent: 'ping', callId });

      const now = Date.now();
      const silenceMs = Math.min(now - this.lastPeerHeartbeatAt, now - this.lastInboundBytesAt);
      if (
        silenceMs > PEER_DEAD_TIMEOUT_MS &&
        (this.session.state === 'reconnecting' || this.relayModeActive)
      ) {
        this.finalizeCall('failed', { sendHangup: true });
      }
    }, HEARTBEAT_INTERVAL_MS);

    this.statsTimer = setInterval(async () => {
      if (this.relayModeActive) return;
      const pc = this.pc;
      const current = this.session;
      if (!pc || !current || current.callId !== callId || current.state === 'ended') return;
      try {
        const stats = await pc.getStats();
        let packetsLost = 0;
        let packetsReceived = 0;
        let bytesReceived = 0;
        let totalCallBytes = 0;
        let rttMs = 0;

        stats.forEach((report) => {
          if (report.type === 'inbound-rtp') {
            const rx = Number(report.bytesReceived || 0);
            totalCallBytes += rx;
            if (report.kind === 'audio') {
              packetsLost += Number(report.packetsLost || 0);
              packetsReceived += Number(report.packetsReceived || 0);
              bytesReceived += rx;
            }
          } else if (report.type === 'outbound-rtp') {
            totalCallBytes += Number(report.bytesSent || 0);
          }
          if (report.type === 'candidate-pair' && report.state === 'succeeded') {
            const candidateRtt = Number(report.currentRoundTripTime || 0) * 1000;
            if (candidateRtt > 0) rttMs = candidateRtt;
          }
        });

        let lossRatio = 0;
        if (this.lastPacketStats) {
          if (bytesReceived > this.lastPacketStats.bytesReceived) {
            this.lastInboundBytesAt = Date.now();
          }
          const deltaBytes = Math.max(0, totalCallBytes - this.lastPacketStats.totalBytes);
          if (deltaBytes > 0) {
            this.ctx?.onCallBytesDelta?.(deltaBytes);
          }
          const dLost = Math.max(0, packetsLost - this.lastPacketStats.lost);
          const dRecv = Math.max(0, packetsReceived - this.lastPacketStats.received);
          const total = dLost + dRecv;
          if (total > 6) lossRatio = dLost / total;
        }
        this.lastPacketStats = {
          lost: packetsLost,
          received: packetsReceived,
          bytesReceived,
          totalBytes: totalCallBytes,
        };

        let quality: CallNetworkQuality = 'excellent';
        if (current.state === 'reconnecting' || lossRatio > 0.12 || rttMs > 550) {
          quality = 'poor';
        } else if (lossRatio > 0.05 || rttMs > 300) {
          quality = 'fair';
        } else if (lossRatio > 0.02 || rttMs > 160) {
          quality = 'good';
        }

        if (current.networkQuality !== quality) {
          this.updateSession({ networkQuality: quality });
        }

        if (current.mode === 'video' && current.state === 'connected') {
          const lowData =
            this.qualityPreset === 'saver' ||
            (this.qualityPreset === 'auto' && Boolean(this.ctx?.isLowDataMode()));
          const hdBoost = this.qualityPreset === 'hd';
          const maxCap = lowData ? 420_000 : hdBoost ? 1_850_000 : 1_250_000;

          if (quality === 'poor') {
            this.consecutivePoorIntervals++;
            this.consecutiveGoodIntervals = 0;
            this.currentVideoBitrateCap = Math.max(150_000, Math.round(this.currentVideoBitrateCap * 0.58));
            this.currentScaleDownBy = Math.min(2.2, this.currentScaleDownBy + 0.45);
            await configureMediaSenders(pc, true, this.currentVideoBitrateCap, {
              scaleDownBy: this.currentScaleDownBy,
              maxFramerate: 15,
            });

            if (this.consecutivePoorIntervals >= 3 && current.isVideoEnabled && !current.voiceFirstFallback) {
              this.localStream?.getVideoTracks().forEach((t) => {
                t.enabled = false;
              });
              this.updateSession({ voiceFirstFallback: true });
            }
          } else if (quality === 'fair') {
            this.consecutivePoorIntervals = 0;
            this.consecutiveGoodIntervals = 0;
            this.currentVideoBitrateCap = Math.min(maxCap, Math.max(360_000, Math.round(this.currentVideoBitrateCap * 0.82)));
            this.currentScaleDownBy = Math.min(1.75, Math.max(1.25, this.currentScaleDownBy));
            await configureMediaSenders(pc, lowData, this.currentVideoBitrateCap, {
              scaleDownBy: this.currentScaleDownBy,
              maxFramerate: 24,
              hdBoost,
            });
          } else {
            this.consecutivePoorIntervals = 0;
            this.consecutiveGoodIntervals++;
            const targetScale = lowData ? 1.35 : 1.0;
            if (this.currentVideoBitrateCap < maxCap || this.currentScaleDownBy > targetScale) {
              this.currentVideoBitrateCap = Math.min(maxCap, Math.round(this.currentVideoBitrateCap * 1.35));
              this.currentScaleDownBy = Math.max(targetScale, this.currentScaleDownBy - 0.3);
              await configureMediaSenders(pc, lowData, this.currentVideoBitrateCap, {
                scaleDownBy: this.currentScaleDownBy,
                maxFramerate: lowData ? 24 : 30,
                hdBoost,
              });
            }
            if (this.consecutiveGoodIntervals >= 2 && current.voiceFirstFallback) {
              this.localStream?.getVideoTracks().forEach((t) => {
                t.enabled = current.isVideoEnabled;
              });
              this.updateSession({ voiceFirstFallback: false });
            }
          }
        }
      } catch {
        // Ignore transient getStats errors
      }
    }, 3000);
  }
}

export const callEngine = new ShushCallEngine();
