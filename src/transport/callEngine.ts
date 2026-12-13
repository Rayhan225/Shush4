import type {
  ActiveCallSession,
  CallEndReason,
  CallNetworkQuality,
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

const DEFAULT_CALL_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun3.l.google.com:19302' },
  { urls: 'stun:stun4.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.relay.metered.ca:80' },
  {
    urls: [
      'turn:openrelay.metered.ca:80',
      'turn:openrelay.metered.ca:80?transport=tcp',
      'turn:openrelay.metered.ca:443',
      'turn:openrelay.metered.ca:443?transport=tcp',
      'turns:openrelay.metered.ca:443?transport=tcp',
    ],
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
  {
    urls: [
      'turn:standard.relay.metered.ca:80',
      'turn:standard.relay.metered.ca:80?transport=tcp',
      'turn:standard.relay.metered.ca:443',
      'turns:standard.relay.metered.ca:443?transport=tcp',
    ],
    username: 'e8dd65b92f6dde43c1071e80',
    credential: 'uWdWNmkhvyqTEAcO',
  },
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
    const timer = setTimeout(() => controller.abort(), 2500);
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
    // Fall back to embedded STUN + OpenRelay multi-protocol TURN
  }

  const fallback = envTurnEntry
    ? [envTurnEntry, ...DEFAULT_CALL_ICE_SERVERS]
    : [...DEFAULT_CALL_ICE_SERVERS];
  cachedIceServers = { servers: fallback, fetchedAt: Date.now() };
  return fallback;
}

function preferOpusFecSdp(sdp?: string, lowBitrate = false): string | undefined {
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
  const targetBitrate = lowBitrate ? 18000 : 32000;
  const fmtpPrefix = `a=fmtp:${opusPt} `;
  let foundFmtp = false;
  const updated = lines.map((line) => {
    if (!line.startsWith(fmtpPrefix)) return line;
    foundFmtp = true;
    let out = line;
    if (!/useinbandfec=1/i.test(out)) out += ';useinbandfec=1';
    if (!/usedtx=1/i.test(out)) out += ';usedtx=1';
    if (!/minptime=/i.test(out)) out += ';minptime=10';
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
        `${fmtpPrefix}minptime=10;useinbandfec=1;usedtx=1;maxaveragebitrate=${targetBitrate}`
      );
    }
  }
  return updated.join('\r\n');
}

async function configureMediaSenders(
  pc: RTCPeerConnection,
  lowBitrate: boolean,
  targetVideoBitrate?: number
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
        params.encodings[0].maxBitrate = lowBitrate ? 18_000 : 32_000;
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
        params.encodings[0].maxBitrate = targetVideoBitrate ?? (lowBitrate ? 420_000 : 1_150_000);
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
  onNotify: (message: string) => void;
}

const RING_TIMEOUT_MS = 45_000;
const MAX_ICE_RESTART_ATTEMPTS = 6;
const HEARTBEAT_INTERVAL_MS = 5_000;
const PEER_DEAD_TIMEOUT_MS = 28_000;

/**
 * WhatsApp-grade, zero-drop WebRTC audio & video call engine.
 *
 * Key guarantees:
 * 1. Two-phase invite/ringing/accept handshake so ICE/TURN candidates never expire while ringing.
 * 2. Every signal is scoped by unique `callId` so stale packets never corrupt a new call.
 * 3. RFC 8829 Perfect Negotiation (deterministic polite/impolite role) eliminates glare on mid-call
 *    ICE restarts and voice -> video upgrades.
 * 4. Multi-attempt ICE restart + automatic recovery on Wi-Fi <-> 5G or relay reconnects.
 * 5. Smooth 4-tier adaptive video bitrate scaling (never kills camera on a single jitter spike).
 * 6. Native Android AudioManager routing + Screen Wake Lock during active calls.
 */
export class ShushCallEngine {
  private ctx: CallEngineContext | null = null;
  private session: ActiveCallSession | null = null;
  private pc: RTCPeerConnection | null = null;
  private localStream: MediaStream | null = null;
  private remoteStream: MediaStream | null = null;
  private remoteMediaStreamBacking: MediaStream | null = null;

  // Perfect Negotiation state
  private makingOffer = false;
  private ignoreOffer = false;
  private isSettingRemoteAnswerPending = false;
  private pendingIceCandidates: RTCIceCandidateInit[] = [];
  private legacyPendingOffer: { fromRendezvousId: string; sdp: RTCSessionDescriptionInit } | null = null;

  // Timers & watchdogs
  private inviteRetryTimer: ReturnType<typeof setInterval> | null = null;
  private acceptRetryTimer: ReturnType<typeof setInterval> | null = null;
  private ringTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
  private disconnectGraceTimer: ReturnType<typeof setTimeout> | null = null;
  private iceRestartRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private statsTimer: ReturnType<typeof setInterval> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private endDismissTimer: ReturnType<typeof setTimeout> | null = null;

  // Quality & liveness tracking
  private lastPacketStats: { lost: number; received: number; bytesReceived: number } | null = null;
  private consecutivePoorIntervals = 0;
  private consecutiveGoodIntervals = 0;
  private currentVideoBitrateCap = 1_150_000;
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

  private clearAllTimers() {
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

  private teardownPeerAndMedia() {
    this.clearAllTimers();
    callTones.stopLoop();
    this.releaseWakeLock();
    this.syncAndroidAudioMode(false, false);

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
    this.makingOffer = false;
    this.ignoreOffer = false;
    this.isSettingRemoteAnswerPending = false;
    this.pendingIceCandidates = [];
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
    const lowData = this.ctx?.isLowDataMode() || false;
    const audioConstraints: MediaTrackConstraints = {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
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
        // Retry with simpler video constraint before falling back to audio-only
        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            audio: audioConstraints,
            video: true,
          });
          return { stream, audioOnlyFallback: false };
        } catch {
          // Camera unavailable or denied -> gracefully fall back to audio-only!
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

    // Acquire local mic/camera right away so media flows the millisecond callee taps Accept
    try {
      const { stream, audioOnlyFallback } = await this.acquireLocalMedia(mode === 'video', 'user');
      // Guard against user hanging up while permission dialog was open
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

    // Ensure signaling transport is hot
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

    // 45-second WhatsApp-style ring timeout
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

    // Create fresh RTCPeerConnection right away so it's ready for the caller's SDP offer
    await this.setupPeerConnection(callId, peerId, false);

    // Legacy backwards-compatibility: if caller used old direct-offer flow, answer it immediately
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

    // If offer never arrives after 16s, fail gracefully instead of hanging on "Connecting..."
    this.ringTimeoutTimer = setTimeout(() => {
      if (
        this.session &&
        this.session.callId === callId &&
        this.session.state === 'connecting' &&
        !this.pc?.remoteDescription
      ) {
        this.finalizeCall('failed', { sendHangup: true });
      }
    }, 16_000);
  }

  public declineIncomingCall() {
    const current = this.session;
    if (!current) return;
    if (current.direction === 'incoming' && current.state === 'ringing') {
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
  }

  public togglePiP() {
    if (!this.session || this.session.state === 'ended') return;
    this.updateSession({ isPiP: !this.session.isPiP });
  }

  public async toggleVideo(): Promise<void> {
    if (!this.session || this.session.state === 'ended') return;
    const existingVideoTracks = this.localStream?.getVideoTracks() || [];

    // Case 1: Already have a camera track — toggle enabled cleanly without renegotiation glitches!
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

    // Case 2: Upgrade voice call to video mid-call seamlessly!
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

      if (this.pc) {
        const videoSender = this.pc.getSenders().find((s) => s.track?.kind === 'video');
        if (videoSender) {
          await videoSender.replaceTrack(vTrack);
        } else {
          this.pc.addTrack(vTrack, merged);
        }
        await configureMediaSenders(this.pc, lowData, this.currentVideoBitrateCap);
        // Trigger Perfect Negotiation offer immediately
        await this.negotiateNow(callId, peerId, false);
      }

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
    // On many Android devices, stopping the old camera track FIRST prevents NotReadableError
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
      this.updateSession({ facingMode: nextMode });
    } catch {
      // Restore previous camera if flip failed (e.g. single-camera laptop)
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

  /**
   * Called whenever device network or WebSocket/MQTT relay recovers so in-flight calls
   * seamlessly survive Wi-Fi <-> 5G handoffs without dropping.
   */
  public onNetworkOrTransportRecovered() {
    const current = this.session;
    if (!current || current.state === 'ended') return;

    // If still ringing/calling, immediately push another invite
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

  /**
   * Main signaling router for all incoming call events, SDP offers/answers, and ICE candidates.
   */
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

      // Duplicate invite retry for the same active call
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

      // Already on another call?
      if (this.session && this.session.state !== 'ended') {
        // Simultaneous call glare with the EXACT same peer -> deterministically merge into one call!
        if (
          this.session.peerRendezvousId === from &&
          this.session.direction === 'outgoing' &&
          (this.session.state === 'calling' || this.session.state === 'ringing')
        ) {
          const myId = this.ctx.getMyIdentity()?.rendezvousId || '';
          if (myId < from) {
            // Polite peer yields outgoing invite and auto-accepts peer's invite!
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
          // Impolite peer keeps its outgoing invite; polite peer will accept it!
          return;
        }

        // Busy on another call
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

      // Immediately acknowledge ringing so caller transitions "Calling..." -> "Ringing..."!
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

      // Auto-timeout incoming ring after 48s if caller vanished without hangup
      const activeCid = this.session.callId;
      this.ringTimeoutTimer = setTimeout(() => {
        if (this.session?.callId === activeCid && this.session.state === 'ringing') {
          this.finalizeCall('no-answer', { sendHangup: false, immediate: true });
        }
      }, RING_TIMEOUT_MS + 3000);
      return;
    }

    // All other call events must match our active callId (if provided) and peer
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
        } else if (current.direction === 'outgoing' && current.state === 'connecting' && this.pc?.localDescription) {
          // Callee retried accept (missed our first offer) -> resend our current offer!
          transportClient.sendCallSignal(
            from,
            { callId: current.callId, sdp: this.pc.localDescription.toJSON() },
            undefined,
            { critical: true }
          );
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
        if (this.pc && current.state !== 'ended') {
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

      // Legacy direct-offer fallback (for older clients that don't send callEvent: 'invite' first)
      if (desc.type === 'offer' && (!current || current.state === 'ended')) {
        const contact = this.ctx.resolveContactByRendezvousId(from, sig.callMeta);
        if (!contact) return;
        const mode: 'voice' | 'video' = sig.callMeta?.mode === 'video' ? 'video' : 'voice';
        this.teardownPeerAndMedia();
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
      if (this.ringTimeoutTimer && desc.type === 'offer') {
        clearTimeout(this.ringTimeoutTimer);
        this.ringTimeoutTimer = null;
      }

      await this.handleRemoteDescription(current.callId, from, desc);
      return;
    }

    // 3. Trickled ICE Candidate
    if (payload.candidate) {
      if (!current || current.peerRendezvousId !== from || current.state === 'ended') return;
      if (incomingCallId && incomingCallId !== current.callId) return;
      const cand = payload.candidate as RTCIceCandidateInit;

      if (this.pc && this.pc.remoteDescription && !this.ignoreOffer) {
        try {
          await this.pc.addIceCandidate(new RTCIceCandidate(cand));
        } catch {
          // Ignore stale/out-of-generation candidate
        }
      } else if (this.pendingIceCandidates.length < 120) {
        this.pendingIceCandidates.push(cand);
      }
    }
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
      iceCandidatePoolSize: 6,
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
    });
    this.pc = pc;
    this.remoteMediaStreamBacking = new MediaStream();
    this.lastPeerHeartbeatAt = Date.now();
    this.lastInboundBytesAt = Date.now();

    // Attach all local tracks
    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        pc.addTrack(track, this.localStream);
      }
    }

    const lowData = this.ctx?.isLowDataMode() || false;
    this.currentVideoBitrateCap = lowData ? 420_000 : 1_150_000;
    void configureMediaSenders(pc, lowData, this.currentVideoBitrateCap);

    // Receive remote audio/video tracks reliably without clobbering stream playback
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
      if (ev.candidate) {
        transportClient.sendCallSignal(peerId, {
          callId,
          candidate: ev.candidate.toJSON(),
        });
      }
    };

    const handleConnectionState = () => {
      if (this.pc !== pc || !this.session || this.session.callId !== callId) return;
      const ice = pc.iceConnectionState;
      const conn = pc.connectionState;

      if (ice === 'connected' || ice === 'completed' || conn === 'connected') {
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
        callTones.stopLoop();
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
        });
        // Share current mute/video state as soon as link connects
        this.sendMediaState();
        this.startQualityAndHeartbeatLoops(callId, peerId);
        return;
      }

      if (ice === 'disconnected' || conn === 'disconnected') {
        if (this.session.state === 'connected' || this.session.state === 'reconnecting') {
          if (!this.disconnectGraceTimer) {
            // Brief 1.6s grace period for momentary cellular jitter before showing "Reconnecting..."
            this.disconnectGraceTimer = setTimeout(() => {
              this.disconnectGraceTimer = null;
              if (this.pc !== pc || !this.session || this.session.callId !== callId) return;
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
        this.enterReconnectingState(callId, peerId);
      }
    };

    pc.oniceconnectionstatechange = handleConnectionState;
    pc.onconnectionstatechange = handleConnectionState;

    // Initial offer from caller once callee accepted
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
      const tunedSdp = preferOpusFecSdp(offer.sdp, lowData);
      await pc.setLocalDescription({ type: offer.type, sdp: tunedSdp });
      if (pc.localDescription) {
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
      }
    } catch {
      // Next retry or recovery handles transient SDP errors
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

      // Flush buffered ICE candidates now that remoteDescription is set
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
        const tunedSdp = preferOpusFecSdp(answer.sdp, lowData);
        await pc.setLocalDescription({ type: answer.type, sdp: tunedSdp });
        if (pc.localDescription) {
          transportClient.sendCallSignal(
            peerId,
            {
              callId,
              sdp: pc.localDescription.toJSON(),
            },
            undefined,
            { critical: true }
          );
        }
      }

      const ice = pc.iceConnectionState;
      if (ice === 'connected' || ice === 'completed') {
        const connectedAt = this.session.connectedAt || Date.now();
        this.updateSession({
          state: 'connected',
          connectedAt,
          startedAt: connectedAt,
          reconnectAttempt: 0,
        });
      }
    } catch {
      this.isSettingRemoteAnswerPending = false;
    }
  }

  private enterReconnectingState(callId: string, peerId: string) {
    if (!this.session || this.session.callId !== callId || this.session.state === 'ended') return;
    const attempt = (this.session.reconnectAttempt || 0) + 1;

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

    // Schedule next retry with backoff if connection hasn't recovered
    if (this.iceRestartRetryTimer) clearTimeout(this.iceRestartRetryTimer);
    const delayMs = Math.min(7000, 2200 + attempt * 1000);
    this.iceRestartRetryTimer = setTimeout(() => {
      this.iceRestartRetryTimer = null;
      if (
        this.session &&
        this.session.callId === callId &&
        this.session.state === 'reconnecting'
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
            iceCandidatePoolSize: 6,
            bundlePolicy: 'max-bundle',
            rtcpMuxPolicy: 'require',
          });
        }
      } catch {
        // Continue with existing ICE configuration
      }
    }

    // Impolite peer (or either peer on attempt >= 2) creates the ICE-restart offer;
    // polite peer asks impolite peer first to minimize glare.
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

    // 1. Signaling heartbeat to detect sudden remote crash/power-loss
    this.heartbeatTimer = setInterval(() => {
      if (!this.session || this.session.callId !== callId || this.session.state === 'ended') {
        return;
      }
      transportClient.sendCallSignal(peerId, { callEvent: 'ping', callId });

      const now = Date.now();
      const silenceMs = Math.min(now - this.lastPeerHeartbeatAt, now - this.lastInboundBytesAt);
      if (silenceMs > PEER_DEAD_TIMEOUT_MS && this.session.state === 'reconnecting') {
        this.finalizeCall('failed', { sendHangup: true });
      }
    }, HEARTBEAT_INTERVAL_MS);

    // 2. Smooth RTCPeerConnection.getStats() adaptive quality & bitrate scaling
    this.statsTimer = setInterval(async () => {
      const pc = this.pc;
      const current = this.session;
      if (!pc || !current || current.callId !== callId || current.state === 'ended') return;
      try {
        const stats = await pc.getStats();
        let packetsLost = 0;
        let packetsReceived = 0;
        let bytesReceived = 0;
        let rttMs = 0;

        stats.forEach((report) => {
          if (report.type === 'inbound-rtp' && report.kind === 'audio') {
            packetsLost += Number(report.packetsLost || 0);
            packetsReceived += Number(report.packetsReceived || 0);
            bytesReceived += Number(report.bytesReceived || 0);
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
          const dLost = Math.max(0, packetsLost - this.lastPacketStats.lost);
          const dRecv = Math.max(0, packetsReceived - this.lastPacketStats.received);
          const total = dLost + dRecv;
          if (total > 6) lossRatio = dLost / total;
        }
        this.lastPacketStats = { lost: packetsLost, received: packetsReceived, bytesReceived };

        // Classify real network quality cleanly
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

        // Smooth 4-tier video bitrate ladder (never kills camera abruptly on transient jitter!)
        if (current.mode === 'video' && current.state === 'connected') {
          const lowData = this.ctx?.isLowDataMode() || false;
          const maxCap = lowData ? 420_000 : 1_150_000;

          if (quality === 'poor') {
            this.consecutivePoorIntervals++;
            this.consecutiveGoodIntervals = 0;
            this.currentVideoBitrateCap = Math.max(140_000, Math.round(this.currentVideoBitrateCap * 0.55));
            await configureMediaSenders(pc, true, this.currentVideoBitrateCap);

            // Only pause video for voice-first protection after 3 consecutive poor intervals (~9s)
            if (this.consecutivePoorIntervals >= 3 && current.isVideoEnabled && !current.voiceFirstFallback) {
              this.localStream?.getVideoTracks().forEach((t) => {
                t.enabled = false;
              });
              this.updateSession({ voiceFirstFallback: true });
            }
          } else if (quality === 'fair') {
            this.consecutivePoorIntervals = 0;
            this.consecutiveGoodIntervals = 0;
            this.currentVideoBitrateCap = Math.min(maxCap, Math.max(320_000, Math.round(this.currentVideoBitrateCap * 0.8)));
            await configureMediaSenders(pc, lowData, this.currentVideoBitrateCap);
          } else {
            this.consecutivePoorIntervals = 0;
            this.consecutiveGoodIntervals++;
            if (this.currentVideoBitrateCap < maxCap) {
              this.currentVideoBitrateCap = Math.min(maxCap, Math.round(this.currentVideoBitrateCap * 1.35));
              await configureMediaSenders(pc, lowData, this.currentVideoBitrateCap);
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
