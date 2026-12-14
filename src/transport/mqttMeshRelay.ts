/**
 * Pure TypeScript, zero-dependency MQTT 3.1.1 over Secure WebSockets (WSS) mesh relay.
 *
 * Provides 101% standalone global connectivity for installed Android APKs and web clients
 * with zero backend deployment required:
 * - Parallel-races multiple high-availability public WSS brokers (EMQX + HiveMQ)
 * - Uses MQTT Last Will & Testament (LWT) for instant real-time online/offline presence
 * - Uses MQTT retained messages on per-packet drop-box topics for offline message queuing
 *   (receiver clears delivered drop-box slots by publishing empty retained payloads)
 * - All message payloads are already AES-256-GCM E2E encrypted before entering this layer;
 *   brokers only ever see opaque ciphertext and hashed rendezvous IDs.
 */

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export const MQTT_MESH_BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
] as const;

export type MqttMeshState = 'connected' | 'connecting' | 'offline';

export interface MqttMeshCallbacks {
  onStateChange: (state: MqttMeshState, brokerUrl?: string) => void;
  onPacket: (packet: Record<string, unknown>, topic: string, retained: boolean) => void;
  onPresence: (rendezvousId: string, online: boolean, publicKeyJwk?: JsonWebKey) => void;
  onSyncData?: (syncKeyHash: string, data: Record<string, unknown>) => void;
}

// ── Binary MQTT 3.1.1 Packet Helpers ──────────────────────────────────────────

function encodeRemainingLength(length: number): number[] {
  const bytes: number[] = [];
  let x = length;
  do {
    let encodedByte = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) encodedByte |= 128;
    bytes.push(encodedByte);
  } while (x > 0);
  return bytes;
}

function encodeUtf8String(str: string): Uint8Array<ArrayBuffer> {
  const utf8 = textEncoder.encode(str);
  const out = new Uint8Array(new ArrayBuffer(2 + utf8.length));
  out[0] = (utf8.length >> 8) & 0xff;
  out[1] = utf8.length & 0xff;
  out.set(utf8, 2);
  return out;
}

function concatBytes(chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

function buildConnectPacket(
  clientId: string,
  keepAliveSec: number,
  willTopic?: string,
  willPayload?: string
): Uint8Array<ArrayBuffer> {
  const protocolName = encodeUtf8String('MQTT');
  const protocolLevel = new Uint8Array([0x04]); // MQTT 3.1.1

  let flags = 0x02; // Clean session
  const payloadParts: Uint8Array[] = [encodeUtf8String(clientId)];

  if (willTopic && willPayload !== undefined) {
    flags |= 0x04; // Will Flag
    flags |= 0x20; // Will Retain (so offline presence persists)
    payloadParts.push(encodeUtf8String(willTopic));
    payloadParts.push(encodeUtf8String(willPayload));
  }

  const connectFlags = new Uint8Array([flags]);
  const keepAlive = new Uint8Array([(keepAliveSec >> 8) & 0xff, keepAliveSec & 0xff]);
  const body = concatBytes([protocolName, protocolLevel, connectFlags, keepAlive, ...payloadParts]);
  const header = new Uint8Array([0x10, ...encodeRemainingLength(body.length)]);
  return concatBytes([header, body]);
}

function buildSubscribePacket(packetId: number, topics: string[]): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [new Uint8Array([(packetId >> 8) & 0xff, packetId & 0xff])];
  for (const topic of topics) {
    parts.push(encodeUtf8String(topic));
    parts.push(new Uint8Array([0x00])); // QoS 0
  }
  const body = concatBytes(parts);
  const header = new Uint8Array([0x82, ...encodeRemainingLength(body.length)]);
  return concatBytes([header, body]);
}

function buildUnsubscribePacket(packetId: number, topics: string[]): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [new Uint8Array([(packetId >> 8) & 0xff, packetId & 0xff])];
  for (const topic of topics) {
    parts.push(encodeUtf8String(topic));
  }
  const body = concatBytes(parts);
  const header = new Uint8Array([0xa2, ...encodeRemainingLength(body.length)]);
  return concatBytes([header, body]);
}

function buildPublishPacket(topic: string, payload: string, retain = false): Uint8Array<ArrayBuffer> {
  const topicBytes = encodeUtf8String(topic);
  const payloadBytes = textEncoder.encode(payload);
  const body = concatBytes([topicBytes, payloadBytes]);
  const firstByte = 0x30 | (retain ? 0x01 : 0x00); // QoS 0
  const header = new Uint8Array([firstByte, ...encodeRemainingLength(body.length)]);
  return concatBytes([header, body]);
}

function buildPingReqPacket(): Uint8Array<ArrayBuffer> {
  return new Uint8Array(new ArrayBuffer(2)).map((_, i) => (i === 0 ? 0xc0 : 0x00)) as Uint8Array<ArrayBuffer>;
}

function buildDisconnectPacket(): Uint8Array<ArrayBuffer> {
  return new Uint8Array(new ArrayBuffer(2)).map((_, i) => (i === 0 ? 0xe0 : 0x00)) as Uint8Array<ArrayBuffer>;
}

interface ParsedMqttPacket {
  type: number;
  flags: number;
  payload: Uint8Array;
}

class MqttFrameDecoder {
  private buffer: Uint8Array = new Uint8Array(0);

  push(chunk: Uint8Array): ParsedMqttPacket[] {
    if (this.buffer.length === 0) {
      this.buffer = chunk;
    } else {
      const merged = new Uint8Array(this.buffer.length + chunk.length);
      merged.set(this.buffer, 0);
      merged.set(chunk, this.buffer.length);
      this.buffer = merged;
    }

    const packets: ParsedMqttPacket[] = [];

    while (this.buffer.length >= 2) {
      let multiplier = 1;
      let remainingLength = 0;
      let idx = 1;
      let completeLengthHeader = false;

      while (idx < this.buffer.length && idx <= 4) {
        const byte = this.buffer[idx];
        remainingLength += (byte & 0x7f) * multiplier;
        idx++;
        if ((byte & 0x80) === 0) {
          completeLengthHeader = true;
          break;
        }
        multiplier *= 128;
      }

      if (!completeLengthHeader) break;

      const totalLength = idx + remainingLength;
      if (this.buffer.length < totalLength) break;

      const firstByte = this.buffer[0];
      const type = (firstByte >> 4) & 0x0f;
      const flags = firstByte & 0x0f;
      const payload = this.buffer.slice(idx, totalLength);
      packets.push({ type, flags, payload });

      this.buffer = this.buffer.slice(totalLength);
    }

    return packets;
  }

  reset(): void {
    this.buffer = new Uint8Array(0);
  }
}

function parsePublishPayload(
  flags: number,
  payload: Uint8Array
): { topic: string; body: string; retained: boolean } | null {
  if (payload.length < 2) return null;
  const topicLen = (payload[0] << 8) | payload[1];
  if (2 + topicLen > payload.length) return null;

  const topic = textDecoder.decode(payload.subarray(2, 2 + topicLen));
  const qos = (flags >> 1) & 0x03;
  const retained = (flags & 0x01) === 1;
  const offset = 2 + topicLen + (qos > 0 ? 2 : 0);
  if (offset > payload.length) return null;

  const body = textDecoder.decode(payload.subarray(offset));
  return { topic, body, retained };
}

// ── Topic Naming Convention ───────────────────────────────────────────────────

const TOPIC_PREFIX = 'shush/v2';

export function topicInbox(rendezvousId: string): string {
  return `${TOPIC_PREFIX}/in/${rendezvousId}`;
}

export function topicQueueWildcard(rendezvousId: string): string {
  return `${TOPIC_PREFIX}/q/${rendezvousId}/+`;
}

export function topicQueueSlot(rendezvousId: string, packetId: string): string {
  const safeId = packetId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || String(Date.now());
  return `${TOPIC_PREFIX}/q/${rendezvousId}/${safeId}`;
}

export function topicPresence(rendezvousId: string): string {
  return `${TOPIC_PREFIX}/pres/${rendezvousId}`;
}

export function topicSync(syncKeyHash: string): string {
  return `${TOPIC_PREFIX}/sync/${syncKeyHash}`;
}

export function topicBlobChunk(blobId: string, index: number): string {
  const safeId = blobId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  return `${TOPIC_PREFIX}/blob/${safeId}/${index}`;
}

// ── MqttMeshRelay Class ───────────────────────────────────────────────────────

export class MqttMeshRelay {
  private ws: WebSocket | null = null;
  private raceSockets = new Set<WebSocket>();
  private decoder = new MqttFrameDecoder();
  private callbacks: MqttMeshCallbacks;

  private myRendezvousId = '';
  private myPublicKeyJwk: JsonWebKey | null = null;
  private watchedPeers = new Set<string>();
  private subscribedTopics = new Set<string>();
  private pendingSyncResolvers = new Map<string, Array<(data: Record<string, unknown> | null) => void>>();
  private pendingBlobResolvers = new Map<string, Array<(data: Record<string, unknown> | null) => void>>();
  private clearedQueueTopics = new Set<string>();

  private state: MqttMeshState = 'offline';
  private activeBrokerUrl: string | undefined;
  private packetIdCounter = 1;
  private destroyed = false;
  private pausedForOffline = false;
  private lowPowerMode = false;
  private retryAttempt = 0;

  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private pongDeadlineTimer: ReturnType<typeof setTimeout> | null = null;
  private connectTimeoutTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(callbacks: MqttMeshCallbacks) {
    this.callbacks = callbacks;
  }

  public getState(): MqttMeshState {
    return this.state;
  }

  public isConnected(): boolean {
    return this.state === 'connected' && this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  public getBrokerUrl(): string | undefined {
    return this.activeBrokerUrl;
  }

  public start(rendezvousId: string, publicKeyJwk: JsonWebKey | null, initialPeers: string[]): void {
    this.destroyed = false;
    this.myRendezvousId = rendezvousId;
    this.myPublicKeyJwk = publicKeyJwk;
    for (const peer of initialPeers) {
      if (peer && peer !== rendezvousId) this.watchedPeers.add(peer);
    }
    this.connect();
  }

  public updateIdentity(rendezvousId: string, publicKeyJwk: JsonWebKey | null): void {
    const changed = this.myRendezvousId !== rendezvousId;
    this.myRendezvousId = rendezvousId;
    this.myPublicKeyJwk = publicKeyJwk;

    if (changed && this.isConnected()) {
      this.reconnectNow();
      return;
    }
    if (this.isConnected() && rendezvousId) {
      this.publishOwnPresence(true);
    }
  }

  public setLowPowerMode(lowPower: boolean): void {
    if (this.lowPowerMode === lowPower) return;
    this.lowPowerMode = lowPower;
    if (this.isConnected()) {
      if (this.pingTimer) {
        clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
      const intervalMs = this.lowPowerMode ? 50_000 : 25_000;
      this.pingTimer = setInterval(() => {
        this.sendPingCheck();
      }, intervalMs);
    }
  }

  public watchPeers(peerIds: string[]): void {
    const newTopics: string[] = [];
    for (const id of peerIds) {
      if (!id || id === this.myRendezvousId) continue;
      this.watchedPeers.add(id);
      const presTopic = topicPresence(id);
      if (!this.subscribedTopics.has(presTopic)) {
        newTopics.push(presTopic);
      }
    }
    if (newTopics.length > 0 && this.isConnected()) {
      this.subscribeTopics(newTopics);
    }
  }

  public pauseForOffline(): void {
    this.pausedForOffline = true;
    this.clearTimers();
    this.closeRaceSockets();
    if (this.ws) {
      try {
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onerror = null;
        this.ws.onclose = null;
        this.ws.close();
      } catch {
        // Ignore
      }
      this.ws = null;
    }
    this.subscribedTopics.clear();
    this.setState('offline');
  }

  public resumeFromOnline(): void {
    if (this.destroyed) return;
    this.pausedForOffline = false;
    this.retryAttempt = 0;
    if (this.isConnected()) {
      // Send an immediate ping to verify the existing socket isn't stale after network switch
      this.sendPingCheck();
      return;
    }
    this.connect();
  }

  public reconnectNow(): void {
    if (this.destroyed || this.pausedForOffline) return;
    this.clearTimers();
    this.closeRaceSockets();
    if (this.ws) {
      try {
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onerror = null;
        this.ws.onclose = null;
        this.ws.close();
      } catch {
        // Ignore
      }
      this.ws = null;
    }
    this.subscribedTopics.clear();
    this.retryAttempt = 0;
    this.connect();
  }

  /**
   * Sends an encrypted packet to a target peer.
   * When `queueForOffline` is true (messages, contact adds, receipts, reactions),
   * it ALSO writes a retained drop-box entry so the target receives it even if offline right now.
   */
  public publishToPeer(
    targetRendezvousId: string,
    packet: Record<string, unknown>,
    options: { queueForOffline?: boolean; packetId?: string } = {}
  ): boolean {
    if (!this.isConnected() || !this.ws || !targetRendezvousId) return false;

    try {
      const json = JSON.stringify(packet);
      // 1. Live direct inbox (fast, non-retained)
      this.ws.send(buildPublishPacket(topicInbox(targetRendezvousId), json, false));

      // 2. Retained drop-box slot for offline delivery (cleared by receiver on receipt)
      if (options.queueForOffline) {
        const slotId =
          options.packetId ||
          (typeof packet.id === 'string' && packet.id) ||
          `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        this.ws.send(buildPublishPacket(topicQueueSlot(targetRendezvousId, slotId), json, true));
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Stores an encrypted 12-word contact backup blob as a retained MQTT message.
   */
  public publishSyncBlob(syncKeyHash: string, payload: Record<string, unknown>): boolean {
    if (!this.isConnected() || !this.ws || !syncKeyHash) return false;
    try {
      this.ws.send(buildPublishPacket(topicSync(syncKeyHash), JSON.stringify(payload), true));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Fetches an encrypted 12-word contact backup blob from the retained sync topic.
   */
  public fetchSyncBlob(syncKeyHash: string, timeoutMs = 4500): Promise<Record<string, unknown> | null> {
    if (!this.isConnected() || !this.ws || !syncKeyHash) {
      return Promise.resolve(null);
    }

    return new Promise((resolve) => {
      const syncTopic = topicSync(syncKeyHash);
      let settled = false;

      const finish = (data: Record<string, unknown> | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const list = this.pendingSyncResolvers.get(syncKeyHash);
        if (list) {
          const next = list.filter((fn) => fn !== finish);
          if (next.length === 0) this.pendingSyncResolvers.delete(syncKeyHash);
          else this.pendingSyncResolvers.set(syncKeyHash, next);
        }
        try {
          if (this.isConnected() && this.ws) {
            this.ws.send(buildUnsubscribePacket(this.nextPacketId(), [syncTopic]));
            this.subscribedTopics.delete(syncTopic);
          }
        } catch {
          // Ignore
        }
        resolve(data);
      };

      const timer = setTimeout(() => finish(null), timeoutMs);
      const existing = this.pendingSyncResolvers.get(syncKeyHash) || [];
      existing.push(finish);
      this.pendingSyncResolvers.set(syncKeyHash, existing);

      this.subscribeTopics([syncTopic]);
    });
  }

  /**
   * Publishes a single encrypted media chunk (~96KB) as a retained MQTT message for serverless APK/P2P transfers.
   */
  public publishBlobChunk(
    blobId: string,
    index: number,
    payload: Record<string, unknown>
  ): boolean {
    if (!this.isConnected() || !this.ws || !blobId) return false;
    try {
      this.ws.send(buildPublishPacket(topicBlobChunk(blobId, index), JSON.stringify(payload), true));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Explicitly erases a retained encrypted media chunk from the public MQTT broker (empty retained payload).
   */
  public clearBlobChunk(blobId: string, index: number): void {
    if (!this.isConnected() || !this.ws || !blobId) return;
    try {
      this.ws.send(buildPublishPacket(topicBlobChunk(blobId, index), '', true));
    } catch {
      // Ignore cleanup errors
    }
  }

  /**
   * Fetches an encrypted media chunk from the MQTT mesh and immediately erases the retained slot once received.
   */
  public fetchBlobChunk(
    blobId: string,
    index: number,
    timeoutMs = 9000
  ): Promise<Record<string, unknown> | null> {
    if (!this.isConnected() || !this.ws || !blobId) {
      return Promise.resolve(null);
    }

    return new Promise((resolve) => {
      const safeId = blobId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
      const key = `${safeId}:${index}`;
      const blobTopic = topicBlobChunk(blobId, index);
      let settled = false;

      const finish = (data: Record<string, unknown> | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const list = this.pendingBlobResolvers.get(key);
        if (list) {
          const next = list.filter((fn) => fn !== finish);
          if (next.length === 0) this.pendingBlobResolvers.delete(key);
          else this.pendingBlobResolvers.set(key, next);
        }
        try {
          if (this.isConnected() && this.ws) {
            this.ws.send(buildUnsubscribePacket(this.nextPacketId(), [blobTopic]));
            this.subscribedTopics.delete(blobTopic);
            // Zero-leak hygiene: erase retained encrypted chunk from public broker immediately after fetch
            if (data) {
              this.clearBlobChunk(blobId, index);
            }
          }
        } catch {
          // Ignore
        }
        resolve(data);
      };

      const timer = setTimeout(() => finish(null), timeoutMs);
      const existing = this.pendingBlobResolvers.get(key) || [];
      existing.push(finish);
      this.pendingBlobResolvers.set(key, existing);

      this.subscribeTopics([blobTopic]);
    });
  }

  public destroy(): void {
    this.destroyed = true;
    this.clearTimers();
    this.closeRaceSockets();
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.publishOwnPresence(false);
          this.ws.send(buildDisconnectPacket());
        }
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onerror = null;
        this.ws.onclose = null;
        this.ws.close();
      } catch {
        // Ignore
      }
      this.ws = null;
    }
    this.subscribedTopics.clear();
    this.setState('offline');
  }

  // ── Internal Connection & Parallel Broker Racing ────────────────────────────

  private setState(next: MqttMeshState, brokerUrl?: string): void {
    if (this.state === next && this.activeBrokerUrl === brokerUrl) return;
    this.state = next;
    this.activeBrokerUrl = next === 'connected' ? brokerUrl : undefined;
    this.callbacks.onStateChange(next, this.activeBrokerUrl);
  }

  private nextPacketId(): number {
    this.packetIdCounter = (this.packetIdCounter % 65534) + 1;
    return this.packetIdCounter;
  }

  private clearTimers(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.pongDeadlineTimer) {
      clearTimeout(this.pongDeadlineTimer);
      this.pongDeadlineTimer = null;
    }
    if (this.connectTimeoutTimer) {
      clearTimeout(this.connectTimeoutTimer);
      this.connectTimeoutTimer = null;
    }
  }

  private closeRaceSockets(except?: WebSocket): void {
    for (const sock of this.raceSockets) {
      if (sock === except) continue;
      try {
        sock.onopen = null;
        sock.onmessage = null;
        sock.onerror = () => {};
        sock.onclose = null;
        sock.close();
      } catch {
        // Ignore
      }
    }
    this.raceSockets.clear();
  }

  private connect(): void {
    if (this.destroyed || this.pausedForOffline || !this.myRendezvousId) return;
    if (typeof WebSocket === 'undefined') return;

    this.clearTimers();
    this.closeRaceSockets();
    if (this.ws) {
      try {
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onerror = null;
        this.ws.onclose = null;
        this.ws.close();
      } catch {
        // Ignore
      }
      this.ws = null;
    }
    this.subscribedTopics.clear();
    this.setState('connecting');

    let winnerPicked = false;
    let failedCount = 0;
    const totalBrokers = MQTT_MESH_BROKERS.length;

    const onAttemptFailed = () => {
      if (winnerPicked || this.destroyed || this.pausedForOffline) return;
      failedCount++;
      if (failedCount >= totalBrokers) {
        this.clearTimers();
        this.scheduleReconnect();
      }
    };

    // Guard against hanging half-open TCP connections on flaky mobile networks
    this.connectTimeoutTimer = setTimeout(() => {
      if (winnerPicked || this.destroyed || this.pausedForOffline) return;
      this.closeRaceSockets();
      this.scheduleReconnect();
    }, 4500);

    for (const brokerUrl of MQTT_MESH_BROKERS) {
      let sockFailed = false;
      const markSockFailed = () => {
        if (sockFailed) return;
        sockFailed = true;
        onAttemptFailed();
      };

      try {
        const sock = new WebSocket(brokerUrl, ['mqtt']);
        sock.binaryType = 'arraybuffer';
        this.raceSockets.add(sock);

        const localDecoder = new MqttFrameDecoder();

        sock.onopen = () => {
          if (winnerPicked || this.destroyed || this.pausedForOffline) {
            try {
              sock.close();
            } catch {
              // Ignore
            }
            return;
          }

          try {
            const clientId = `sh_${this.myRendezvousId.slice(0, 10)}_${Math.random().toString(36).slice(2, 8)}`;
            const willTopic = topicPresence(this.myRendezvousId);
            const willPayload = JSON.stringify({
              online: false,
              ts: Date.now(),
            });
            sock.send(buildConnectPacket(clientId, 75, willTopic, willPayload));
          } catch {
            markSockFailed();
          }
        };

        sock.onmessage = (event) => {
          if (this.destroyed || this.pausedForOffline) return;
          const bytes =
            event.data instanceof ArrayBuffer
              ? new Uint8Array(event.data)
              : null;
          if (!bytes) return;

          if (!winnerPicked) {
            const frames = localDecoder.push(bytes);
            for (const frame of frames) {
              // CONNACK = 2, return code 0 = accepted
              if (frame.type === 2 && frame.payload.length >= 2 && frame.payload[1] === 0) {
                winnerPicked = true;
                this.clearTimers();
                this.closeRaceSockets(sock);
                this.promoteWinner(sock, brokerUrl, localDecoder);
                return;
              }
            }
          }
        };

        sock.onerror = () => {
          markSockFailed();
        };

        sock.onclose = () => {
          this.raceSockets.delete(sock);
          markSockFailed();
        };
      } catch {
        markSockFailed();
      }
    }
  }

  private promoteWinner(sock: WebSocket, brokerUrl: string, decoder: MqttFrameDecoder): void {
    this.clearTimers();
    this.ws = sock;
    this.decoder = decoder;
    this.retryAttempt = 0;

    sock.onmessage = (event) => {
      if (this.ws !== sock || this.destroyed) return;
      if (!(event.data instanceof ArrayBuffer)) return;
      const frames = this.decoder.push(new Uint8Array(event.data));
      for (const frame of frames) {
        this.handleFrame(frame);
      }
    };

    sock.onerror = () => {
      // onclose will handle reconnect
    };

    sock.onclose = () => {
      if (this.ws !== sock) return;
      this.ws = null;
      this.subscribedTopics.clear();
      this.clearTimers();
      if (!this.destroyed && !this.pausedForOffline) {
        this.setState('connecting');
        this.scheduleReconnect();
      } else {
        this.setState('offline');
      }
    };

    // Subscribe to personal inbox, retained offline drop-box queue, and all watched peers' presence
    const topicsToSub = [
      topicInbox(this.myRendezvousId),
      topicQueueWildcard(this.myRendezvousId),
      ...Array.from(this.watchedPeers).map((peerId) => topicPresence(peerId)),
    ];
    this.subscribeTopics(topicsToSub);

    // Announce online presence (retained so peers checking later see us online, cleared by LWT on disconnect)
    this.publishOwnPresence(true);

    // Mark connected immediately after CONNACK + subscribe
    this.setState('connected', brokerUrl);

    // Start adaptive PINGREQ/PINGRESP watchdog (25s active, 50s in background/power-save)
    const intervalMs = this.lowPowerMode ? 50_000 : 25_000;
    this.pingTimer = setInterval(() => {
      this.sendPingCheck();
    }, intervalMs);
  }

  private sendPingCheck(): void {
    if (!this.isConnected() || !this.ws) return;
    try {
      this.ws.send(buildPingReqPacket());
      if (this.pongDeadlineTimer) clearTimeout(this.pongDeadlineTimer);
      this.pongDeadlineTimer = setTimeout(() => {
        // Broker failed to respond to PINGREQ within 7s -> socket is dead/half-open, reconnect immediately
        this.reconnectNow();
      }, 7000);
    } catch {
      this.reconnectNow();
    }
  }

  private subscribeTopics(topics: string[]): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const fresh = topics.filter((t) => t && !this.subscribedTopics.has(t));
    if (fresh.length === 0) return;

    // Chunk subscriptions into groups of 25 to stay well within broker limits
    for (let i = 0; i < fresh.length; i += 25) {
      const chunk = fresh.slice(i, i + 25);
      try {
        this.ws.send(buildSubscribePacket(this.nextPacketId(), chunk));
        for (const t of chunk) this.subscribedTopics.add(t);
      } catch {
        // Ignore; reconnect will resubscribe
      }
    }
  }

  private publishOwnPresence(online: boolean): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.myRendezvousId) return;
    try {
      const payload = JSON.stringify({
        online,
        publicKeyJwk: online ? this.myPublicKeyJwk || undefined : undefined,
        ts: Date.now(),
      });
      this.ws.send(buildPublishPacket(topicPresence(this.myRendezvousId), payload, true));
    } catch {
      // Ignore
    }
  }

  private clearQueueSlot(topic: string): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (this.clearedQueueTopics.has(topic)) return;
    this.clearedQueueTopics.add(topic);
    if (this.clearedQueueTopics.size > 500) {
      const oldest = this.clearedQueueTopics.values().next().value;
      if (oldest) this.clearedQueueTopics.delete(oldest);
    }
    try {
      // Publishing an empty retained payload deletes the retained message from the MQTT broker
      this.ws.send(buildPublishPacket(topic, '', true));
    } catch {
      // Ignore
    }
  }

  private handleFrame(frame: ParsedMqttPacket): void {
    // PINGRESP = 13
    if (frame.type === 13) {
      if (this.pongDeadlineTimer) {
        clearTimeout(this.pongDeadlineTimer);
        this.pongDeadlineTimer = null;
      }
      return;
    }

    // PUBLISH = 3
    if (frame.type !== 3) return;
    const parsed = parsePublishPayload(frame.flags, frame.payload);
    if (!parsed) return;

    const { topic, body, retained } = parsed;
    // Empty body means a cleared retained topic
    if (!body || body.trim().length === 0) return;

    let data: Record<string, unknown>;
    try {
      data = JSON.parse(body) as Record<string, unknown>;
    } catch {
      return;
    }

    // Presence update: shush/v2/pres/<rendezvousId>
    const presPrefix = `${TOPIC_PREFIX}/pres/`;
    if (topic.startsWith(presPrefix)) {
      const peerId = topic.slice(presPrefix.length);
      if (peerId && peerId !== this.myRendezvousId) {
        const online = Boolean(data.online);
        const publicKeyJwk = data.publicKeyJwk as JsonWebKey | undefined;
        this.callbacks.onPresence(peerId, online, publicKeyJwk);
      }
      return;
    }

    // Sync blob response: shush/v2/sync/<syncKeyHash>
    const syncPrefix = `${TOPIC_PREFIX}/sync/`;
    if (topic.startsWith(syncPrefix)) {
      const hash = topic.slice(syncPrefix.length);
      const resolvers = this.pendingSyncResolvers.get(hash);
      if (resolvers && resolvers.length > 0) {
        for (const fn of [...resolvers]) fn(data);
      }
      this.callbacks.onSyncData?.(hash, data);
      return;
    }

    // Chunked media blob: shush/v2/blob/<blobId>/<index>
    const blobPrefix = `${TOPIC_PREFIX}/blob/`;
    if (topic.startsWith(blobPrefix)) {
      const rest = topic.slice(blobPrefix.length);
      const slashIdx = rest.lastIndexOf('/');
      if (slashIdx > 0) {
        const blobKey = `${rest.slice(0, slashIdx)}:${rest.slice(slashIdx + 1)}`;
        const resolvers = this.pendingBlobResolvers.get(blobKey);
        if (resolvers && resolvers.length > 0) {
          this.clearQueueSlot(topic);
          for (const fn of [...resolvers]) fn(data);
        }
      }
      return;
    }

    // Retained drop-box queue item: shush/v2/q/<myId>/<packetId>
    const queuePrefix = `${TOPIC_PREFIX}/q/${this.myRendezvousId}/`;
    if (topic.startsWith(queuePrefix)) {
      // Clear the retained drop-box slot immediately so it's never re-delivered on next connect
      this.clearQueueSlot(topic);
      this.callbacks.onPacket(data, topic, retained);
      return;
    }

    // Direct inbox: shush/v2/in/<myId>
    if (topic === topicInbox(this.myRendezvousId)) {
      this.callbacks.onPacket(data, topic, retained);
    }
  }

  private scheduleReconnect(): void {
    if (this.destroyed || this.pausedForOffline) return;
    this.retryAttempt = Math.min(this.retryAttempt + 1, 6);
    const delayMs =
      this.retryAttempt === 1
        ? 60
        : Math.min(400 * Math.pow(1.8, this.retryAttempt - 2), 6000);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delayMs);
  }
}
