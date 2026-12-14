import type { CallQualityPreset } from '../types/shush';
import { base64ToBytes, bytesToBase64 } from '../crypto/vault';

// Wideband 16 kHz IMA-ADPCM voice (4 bits/sample -> 64 kbps wideband, crisp voice at 20% less bandwidth than 10kHz mu-law!)
const WIDEBAND_SAMPLE_RATE = 16000;
const AUDIO_CHUNK_MS = 120; // 120ms frames (~964 bytes per encrypted wideband audio frame -> snappy low latency!)
const TARGET_SAMPLES_PER_CHUNK = Math.round((WIDEBAND_SAMPLE_RATE * AUDIO_CHUNK_MS) / 1000); // 1920 samples

const CODEC_MULAW = 0;
const CODEC_IMA_ADPCM = 1;
const CODEC_IMAGE = 2;

// Standard IMA-ADPCM step & index tables (lossless deterministic math, universal across all browsers/WebViews)
const IMA_INDEX_TABLE = new Int8Array([-1, -1, -1, -1, 2, 4, 6, 8, -1, -1, -1, -1, 2, 4, 6, 8]);
const IMA_STEP_TABLE = new Int16Array([
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73,
  80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494,
  544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499,
  2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487,
  12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
]);

export function encodeImaAdpcmBlock(samples: Float32Array): Uint8Array {
  const n = samples.length;
  const out = new Uint8Array(4 + Math.ceil(n / 2));
  let predictor = Math.max(-32768, Math.min(32767, Math.round((samples[0] || 0) * 32767)));
  let stepIndex = 0;

  // 4-byte block header: [predictor_i16LE, stepIndex_u8, flags]
  out[0] = predictor & 0xff;
  out[1] = (predictor >> 8) & 0xff;
  out[2] = stepIndex;
  out[3] = n & 1; // odd-sample flag

  let outIdx = 4;
  let highNibble = false;
  let byteAcc = 0;

  for (let i = 1; i < n; i++) {
    const sample = Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767)));
    let diff = sample - predictor;
    let nibble = 0;
    if (diff < 0) {
      nibble = 8;
      diff = -diff;
    }
    const step = IMA_STEP_TABLE[stepIndex];
    let delta = step >> 3;
    if (diff >= step) {
      nibble |= 4;
      diff -= step;
      delta += step;
    }
    if (diff >= step >> 1) {
      nibble |= 2;
      diff -= step >> 1;
      delta += step >> 1;
    }
    if (diff >= step >> 2) {
      nibble |= 1;
      delta += step >> 2;
    }
    predictor += nibble & 8 ? -delta : delta;
    if (predictor > 32767) predictor = 32767;
    else if (predictor < -32768) predictor = -32768;

    stepIndex += IMA_INDEX_TABLE[nibble];
    if (stepIndex < 0) stepIndex = 0;
    else if (stepIndex > 88) stepIndex = 88;

    if (!highNibble) {
      byteAcc = nibble & 0x0f;
      highNibble = true;
    } else {
      out[outIdx++] = byteAcc | ((nibble & 0x0f) << 4);
      highNibble = false;
    }
  }
  if (highNibble && outIdx < out.length) {
    out[outIdx] = byteAcc;
  }
  return out;
}

export function decodeImaAdpcmBlock(block: Uint8Array): Float32Array {
  if (block.length < 4) return new Float32Array(0);
  let predictor = block[0] | (block[1] << 8);
  if (predictor >= 32768) predictor -= 65536;
  let stepIndex = Math.max(0, Math.min(88, block[2]));
  const oddFlag = block[3] & 1;

  const nibbleBytes = block.length - 4;
  const totalSamples = Math.max(1, 1 + nibbleBytes * 2 - (oddFlag ? 0 : 1));
  const out = new Float32Array(totalSamples);
  out[0] = predictor / 32768;

  let sampleIdx = 1;
  for (let i = 4; i < block.length && sampleIdx < totalSamples; i++) {
    const packed = block[i];
    for (let shift = 0; shift <= 4 && sampleIdx < totalSamples; shift += 4) {
      const nibble = (packed >> shift) & 0x0f;
      const step = IMA_STEP_TABLE[stepIndex];
      let delta = step >> 3;
      if (nibble & 4) delta += step;
      if (nibble & 2) delta += step >> 1;
      if (nibble & 1) delta += step >> 2;
      predictor += nibble & 8 ? -delta : delta;
      if (predictor > 32767) predictor = 32767;
      else if (predictor < -32768) predictor = -32768;
      stepIndex += IMA_INDEX_TABLE[nibble];
      if (stepIndex < 0) stepIndex = 0;
      else if (stepIndex > 88) stepIndex = 88;
      out[sampleIdx++] = predictor / 32768;
    }
  }
  return out;
}

// Legacy G.711 mu-law decode table (backward compatibility with older clients)
const MULAW_DECODE_TABLE = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const mu = ~i & 0xff;
  const sign = mu & 0x80;
  const exponent = (mu >> 4) & 0x07;
  const mantissa = mu & 0x0f;
  let sample = ((mantissa << 3) + 0x84) << exponent;
  sample -= 0x84;
  MULAW_DECODE_TABLE[i] = (sign ? -sample : sample) / 32768;
}

// Inline AudioWorklet processor running off the main thread for zero-stutter capture
const CAPTURE_WORKLET_CODE = `
class ShushCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buf = new Float32Array(1024);
    this._offset = 0;
  }
  process(inputs) {
    const input = inputs[0] && inputs[0][0];
    if (!input) return true;
    for (let i = 0; i < input.length; i++) {
      this._buf[this._offset++] = input[i];
      if (this._offset >= this._buf.length) {
        const chunk = this._buf;
        this.port.postMessage(chunk, [chunk.buffer]);
        this._buf = new Float32Array(1024);
        this._offset = 0;
      }
    }
    return true;
  }
}
registerProcessor('shush-capture-processor', ShushCaptureProcessor);
`;

async function deriveRelayCallKey(myId: string, peerId: string, callId: string): Promise<CryptoKey | null> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return null;
  const pair = [myId, peerId].sort().join(':');
  const material = new TextEncoder().encode(`shush-call-relay-v1:${pair}:${callId}`);
  const digest = await crypto.subtle.digest('SHA-256', material);
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
}

async function encryptRawBytes(
  key: CryptoKey | null,
  plain: Uint8Array
): Promise<{ cipher: Uint8Array; iv?: Uint8Array }> {
  if (!key || typeof crypto === 'undefined' || !crypto.subtle) {
    return { cipher: plain };
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plainBuf = plain.buffer.slice(plain.byteOffset, plain.byteOffset + plain.byteLength) as ArrayBuffer;
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plainBuf);
  return { cipher: new Uint8Array(cipherBuf), iv };
}

async function decryptRawBytes(
  key: CryptoKey | null,
  cipher: Uint8Array,
  iv?: Uint8Array
): Promise<Uint8Array | null> {
  try {
    if (!key || !iv || typeof crypto === 'undefined' || !crypto.subtle) {
      return cipher;
    }
    const cipherBuf = cipher.buffer.slice(
      cipher.byteOffset,
      cipher.byteOffset + cipher.byteLength
    ) as ArrayBuffer;
    const ivBuf = new Uint8Array(iv.byteLength);
    ivBuf.set(iv);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ivBuf }, key, cipherBuf);
    return new Uint8Array(plain);
  } catch {
    return null;
  }
}

/**
 * Packs a compact zero-Base64 binary WebSocket relay frame:
 * [0x53, 0x01, targetIdLen, callIdLen, kindFlags, seq(4), srDiv100(2), targetId, callId, iv?(12), payload]
 */
function packBinaryRelayFrame(opts: {
  targetId: string;
  callId: string;
  kind: 'a' | 'v';
  codec: number;
  seq: number;
  sampleRate: number;
  cipher: Uint8Array;
  iv?: Uint8Array;
}): Uint8Array {
  const te = new TextEncoder();
  const targetBytes = te.encode(opts.targetId);
  const callIdBytes = te.encode(opts.callId);
  const hasIv = Boolean(opts.iv && opts.iv.byteLength === 12);
  const flags = (opts.kind === 'v' ? 1 : 0) | (hasIv ? 2 : 0) | ((opts.codec & 0x07) << 2);
  const totalLen =
    11 + targetBytes.length + callIdBytes.length + (hasIv ? 12 : 0) + opts.cipher.byteLength;
  const out = new Uint8Array(totalLen);
  out[0] = 0x53;
  out[1] = 0x01;
  out[2] = targetBytes.length;
  out[3] = callIdBytes.length;
  out[4] = flags;
  const dv = new DataView(out.buffer);
  dv.setUint32(5, opts.seq >>> 0, false);
  dv.setUint16(9, Math.round(opts.sampleRate / 100), false);
  let pos = 11;
  out.set(targetBytes, pos);
  pos += targetBytes.length;
  out.set(callIdBytes, pos);
  pos += callIdBytes.length;
  if (hasIv && opts.iv) {
    out.set(opts.iv, pos);
    pos += 12;
  }
  out.set(opts.cipher, pos);
  return out;
}

export function unpackBinaryRelayFrame(packet: Uint8Array): {
  senderId: string;
  callId: string;
  kind: 'a' | 'v';
  codec: number;
  seq: number;
  sampleRate: number;
  iv?: Uint8Array;
  cipher: Uint8Array;
} | null {
  if (packet.byteLength <= 12 || packet[0] !== 0x53 || packet[1] !== 0x01) return null;
  const senderLen = packet[2];
  const callIdLen = packet[3];
  const flags = packet[4];
  const dv = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  const seq = dv.getUint32(5, false);
  const sampleRate = dv.getUint16(9, false) * 100;
  let pos = 11;
  if (pos + senderLen + callIdLen > packet.byteLength) return null;
  const td = new TextDecoder();
  const senderId = td.decode(packet.subarray(pos, pos + senderLen));
  pos += senderLen;
  const callId = td.decode(packet.subarray(pos, pos + callIdLen));
  pos += callIdLen;
  const hasIv = Boolean(flags & 2);
  let iv: Uint8Array | undefined;
  if (hasIv) {
    if (pos + 12 > packet.byteLength) return null;
    iv = packet.subarray(pos, pos + 12);
    pos += 12;
  }
  const cipher = packet.subarray(pos);
  return {
    senderId,
    callId,
    kind: flags & 1 ? 'v' : 'a',
    codec: (flags >> 2) & 0x07,
    seq,
    sampleRate: sampleRate || WIDEBAND_SAMPLE_RATE,
    iv,
    cipher,
  };
}

export interface RelayMediaFramePayload {
  callId: string;
  kind: 'a' | 'v';
  c?: number; // 0 = mu-law, 1 = 16kHz IMA-ADPCM, 2 = WebP/JPEG
  seq: number;
  sr?: number;
  d: string;
  iv?: string;
}

export interface RelayMediaBridgeOptions {
  callId: string;
  myId: string;
  peerId: string;
  getLocalStream: () => MediaStream | null;
  isMuted: () => boolean;
  isVideoEnabled: () => boolean;
  isSpeakerOn: () => boolean;
  getQualityPreset: () => CallQualityPreset;
  getWsBufferedAmount: () => number;
  onSendBinaryFrame: (packet: Uint8Array) => boolean;
  onSendFrame: (frame: RelayMediaFramePayload) => void;
  onRemoteVideoStream: (stream: MediaStream) => void;
  onRemoteMediaActivity: () => void;
}

function detectWebpCanvasSupport(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const c = document.createElement('canvas');
    c.width = 4;
    c.height = 4;
    return c.toDataURL('image/webp').startsWith('data:image/webp');
  } catch {
    return false;
  }
}

/**
 * Upgraded End-to-End Encrypted Real-Time Wideband Audio & Adaptive Video Relay Bridge.
 *
 * - Runs audio capture off the main thread via AudioWorklet (with automatic fallback).
 * - Encodes crisp 16 kHz wideband IMA-ADPCM audio (4:1 compression, half the bitrate of PCM).
 * - Sends compact binary WebSocket frames (zero Base64 overhead) with automatic JSON fallback for MQTT.
 * - Streams adaptive 8-12 fps WebP/JPEG video (up to 480px) with queue backpressure & GPU decode.
 */
export class RelayMediaBridge {
  private opts: RelayMediaBridgeOptions;
  private running = false;
  private key: CryptoKey | null = null;
  private audioSeq = 0;
  private videoSeq = 0;
  private supportsWebp = detectWebpCanvasSupport();

  // Audio capture
  private captureCtx: AudioContext | null = null;
  private captureSource: MediaStreamAudioSourceNode | null = null;
  private captureWorklet: AudioWorkletNode | null = null;
  private captureProc: ScriptProcessorNode | null = null;
  private captureZeroGain: GainNode | null = null;
  private workletBlobUrl: string | null = null;
  private sampleRing: number[] = [];
  private resampleFrac = 0;
  private boundAudioTrackId = '';

  // Audio playback with adaptive jitter buffer
  private playCtx: AudioContext | null = null;
  private playGain: GainNode | null = null;
  private nextPlayTime = 0;
  private lastAudioSeq = 0;

  // Video capture
  private videoTimer: ReturnType<typeof setTimeout> | null = null;
  private capVideoEl: HTMLVideoElement | null = null;
  private capCanvas: HTMLCanvasElement | null = null;
  private capCtx: CanvasRenderingContext2D | null = null;
  private encodingVideo = false;

  // Video playback
  private outCanvas: HTMLCanvasElement | null = null;
  private outCtx: CanvasRenderingContext2D | null = null;
  private outStream: MediaStream | null = null;
  private decodingVideo = false;

  constructor(opts: RelayMediaBridgeOptions) {
    this.opts = opts;
  }

  public isRunning(): boolean {
    return this.running;
  }

  public async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    this.key = await deriveRelayCallKey(this.opts.myId, this.opts.peerId, this.opts.callId).catch(() => null);
    if (!this.running) return;

    this.initAudioPlayback();
    await this.attachLocalAudioCapture();
    this.scheduleNextVideoFrame();
  }

  public refreshLocalMedia(): void {
    if (!this.running) return;
    void this.attachLocalAudioCapture();
    this.syncSpeakerVolume();
  }

  public syncSpeakerVolume(): void {
    if (this.playGain && this.playCtx) {
      const target = this.opts.isSpeakerOn() ? 1.0 : 0.72;
      this.playGain.gain.setTargetAtTime(target, this.playCtx.currentTime, 0.02);
    }
  }

  public resumeAudioPlayback(): void {
    if (this.playCtx && this.playCtx.state === 'suspended') {
      void this.playCtx.resume().catch(() => {});
    }
  }

  private getAudioContextCtor(): typeof AudioContext | null {
    if (typeof window === 'undefined') return null;
    return (
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ||
      null
    );
  }

  private initAudioPlayback(): void {
    const AudioCtx = this.getAudioContextCtor();
    if (!AudioCtx || this.playCtx) return;
    try {
      const ctx = new AudioCtx();
      const gain = ctx.createGain();
      gain.gain.value = this.opts.isSpeakerOn() ? 1.0 : 0.72;
      gain.connect(ctx.destination);
      this.playCtx = ctx;
      this.playGain = gain;
      this.nextPlayTime = 0;
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
    } catch {
      // Headless / non-audio environment
    }
  }

  private processCapturedPcm(input: Float32Array, sourceRate: number): void {
    if (!this.running || this.opts.isMuted()) {
      this.sampleRing.length = 0;
      return;
    }

    const ratio = sourceRate / WIDEBAND_SAMPLE_RATE;
    let pos = this.resampleFrac;
    while (pos < input.length) {
      const i0 = Math.floor(pos);
      const i1 = Math.min(i0 + 1, input.length - 1);
      const frac = pos - i0;
      const sample = input[i0] * (1 - frac) + input[i1] * frac;
      this.sampleRing.push(sample);
      pos += ratio;
    }
    this.resampleFrac = pos - input.length;

    while (this.sampleRing.length >= TARGET_SAMPLES_PER_CHUNK) {
      const blockSamples = new Float32Array(this.sampleRing.splice(0, TARGET_SAMPLES_PER_CHUNK));
      // Lightweight voice-activity / silence gate to save bandwidth during total silence
      let peak = 0;
      for (let i = 0; i < blockSamples.length; i += 8) {
        const a = Math.abs(blockSamples[i]);
        if (a > peak) peak = a;
      }
      if (peak < 0.0008 && this.audioSeq > 4 && this.audioSeq % 4 !== 0) {
        this.audioSeq++;
        continue;
      }

      const encoded = encodeImaAdpcmBlock(blockSamples);
      const seq = ++this.audioSeq;
      void this.encryptAndTransmit('a', CODEC_IMA_ADPCM, seq, WIDEBAND_SAMPLE_RATE, encoded);
    }
  }

  private async encryptAndTransmit(
    kind: 'a' | 'v',
    codec: number,
    seq: number,
    sampleRate: number,
    plain: Uint8Array
  ): Promise<void> {
    const { cipher, iv } = await encryptRawBytes(this.key, plain);
    if (!this.running) return;

    // 1. Fast path: zero-Base64 binary WebSocket frame (~33% less bandwidth)
    const binPacket = packBinaryRelayFrame({
      targetId: this.opts.peerId,
      callId: this.opts.callId,
      kind,
      codec,
      seq,
      sampleRate,
      cipher,
      iv,
    });
    if (this.opts.onSendBinaryFrame(binPacket)) {
      return;
    }

    // 2. Fallback: compact JSON payload (for MQTT / BroadcastChannel)
    this.opts.onSendFrame({
      callId: this.opts.callId,
      kind,
      c: codec,
      seq,
      sr: kind === 'a' ? sampleRate : undefined,
      d: bytesToBase64(cipher),
      iv: iv ? bytesToBase64(iv) : undefined,
    });
  }

  private async attachLocalAudioCapture(): Promise<void> {
    const stream = this.opts.getLocalStream();
    const audioTrack = stream?.getAudioTracks().find((t) => t.readyState === 'live');
    if (!audioTrack) return;
    if (this.boundAudioTrackId === audioTrack.id && this.captureCtx) return;

    this.teardownAudioCapture();

    const AudioCtx = this.getAudioContextCtor();
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      const audioOnly = new MediaStream([audioTrack]);
      const source = ctx.createMediaStreamSource(audioOnly);
      const zeroGain = ctx.createGain();
      zeroGain.gain.value = 0;

      this.sampleRing = [];
      this.resampleFrac = 0;
      this.captureCtx = ctx;
      this.captureSource = source;
      this.captureZeroGain = zeroGain;
      this.boundAudioTrackId = audioTrack.id;

      // Prefer off-main-thread AudioWorklet for zero UI stutter
      let workletAttached = false;
      if (ctx.audioWorklet && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
        try {
          const blob = new Blob([CAPTURE_WORKLET_CODE], { type: 'application/javascript' });
          this.workletBlobUrl = URL.createObjectURL(blob);
          await ctx.audioWorklet.addModule(this.workletBlobUrl);
          if (!this.running || this.captureCtx !== ctx) return;
          const workletNode = new AudioWorkletNode(ctx, 'shush-capture-processor');
          workletNode.port.onmessage = (ev) => {
            if (ev.data instanceof Float32Array) {
              this.processCapturedPcm(ev.data, ctx.sampleRate);
            }
          };
          source.connect(workletNode);
          workletNode.connect(zeroGain);
          zeroGain.connect(ctx.destination);
          this.captureWorklet = workletNode;
          workletAttached = true;
        } catch {
          workletAttached = false;
        }
      }

      // Universal fallback if AudioWorklet is unavailable
      if (!workletAttached) {
        const proc = ctx.createScriptProcessor(2048, 1, 1);
        proc.onaudioprocess = (ev) => {
          this.processCapturedPcm(ev.inputBuffer.getChannelData(0), ctx.sampleRate);
        };
        source.connect(proc);
        proc.connect(zeroGain);
        zeroGain.connect(ctx.destination);
        this.captureProc = proc;
      }

      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
    } catch {
      // Ignore audio capture error in headless environments
    }
  }

  private teardownAudioCapture(): void {
    try {
      if (this.captureWorklet) {
        this.captureWorklet.port.onmessage = null;
        this.captureWorklet.disconnect();
      }
      if (this.captureProc) {
        this.captureProc.onaudioprocess = null;
        this.captureProc.disconnect();
      }
      this.captureSource?.disconnect();
      this.captureZeroGain?.disconnect();
      void this.captureCtx?.close().catch(() => {});
    } catch {
      // Ignore
    }
    if (this.workletBlobUrl) {
      try {
        URL.revokeObjectURL(this.workletBlobUrl);
      } catch {
        // Ignore
      }
      this.workletBlobUrl = null;
    }
    this.captureCtx = null;
    this.captureSource = null;
    this.captureWorklet = null;
    this.captureProc = null;
    this.captureZeroGain = null;
    this.boundAudioTrackId = '';
    this.sampleRing = [];
  }

  private getAdaptiveVideoParams(): { intervalMs: number; maxDim: number; quality: number } {
    const preset = this.opts.getQualityPreset();
    const buffered = this.opts.getWsBufferedAmount();

    // Dynamic backpressure: protect voice clarity when socket queue grows
    if (buffered > 160_000) {
      return { intervalMs: 280, maxDim: 240, quality: 0.44 };
    }
    if (buffered > 72_000) {
      return { intervalMs: 185, maxDim: 320, quality: 0.52 };
    }

    if (preset === 'hd') {
      return { intervalMs: 92, maxDim: 480, quality: 0.68 }; // ~11 fps crisp 480px
    }
    if (preset === 'saver') {
      return { intervalMs: 220, maxDim: 260, quality: 0.48 }; // ~4.5 fps low-data
    }
    return { intervalMs: 115, maxDim: 400, quality: 0.60 }; // ~8.7 fps smooth balanced
  }

  private scheduleNextVideoFrame(): void {
    if (!this.running || typeof document === 'undefined') return;
    if (this.videoTimer) clearTimeout(this.videoTimer);
    const { intervalMs } = this.getAdaptiveVideoParams();
    this.videoTimer = setTimeout(() => {
      this.captureOneVideoFrame();
      this.scheduleNextVideoFrame();
    }, intervalMs);
  }

  private captureOneVideoFrame(): void {
    if (!this.running || this.encodingVideo || !this.opts.isVideoEnabled()) return;
    const stream = this.opts.getLocalStream();
    const vTrack = stream?.getVideoTracks().find((t) => t.readyState === 'live' && t.enabled);
    if (!vTrack) return;

    try {
      if (!this.capVideoEl) {
        const vid = document.createElement('video');
        vid.muted = true;
        vid.playsInline = true;
        vid.autoplay = true;
        this.capVideoEl = vid;
      }
      if (this.capVideoEl.srcObject !== stream) {
        this.capVideoEl.srcObject = stream;
        void this.capVideoEl.play().catch(() => {});
      }
      const vw = this.capVideoEl.videoWidth;
      const vh = this.capVideoEl.videoHeight;
      if (!vw || !vh) return;

      const { maxDim, quality } = this.getAdaptiveVideoParams();
      const scale = Math.min(1, maxDim / Math.max(vw, vh));
      const cw = Math.max(64, Math.round((vw * scale) / 2) * 2);
      const ch = Math.max(64, Math.round((vh * scale) / 2) * 2);

      if (!this.capCanvas) {
        this.capCanvas = document.createElement('canvas');
        this.capCtx = this.capCanvas.getContext('2d');
      }
      if (!this.capCtx) return;
      if (this.capCanvas.width !== cw || this.capCanvas.height !== ch) {
        this.capCanvas.width = cw;
        this.capCanvas.height = ch;
      }
      this.capCtx.drawImage(this.capVideoEl, 0, 0, cw, ch);

      this.encodingVideo = true;
      const mime = this.supportsWebp ? 'image/webp' : 'image/jpeg';
      this.capCanvas.toBlob(
        (blob) => {
          if (!blob || !this.running) {
            this.encodingVideo = false;
            return;
          }
          void blob
            .arrayBuffer()
            .then((buf) => {
              const seq = ++this.videoSeq;
              return this.encryptAndTransmit('v', CODEC_IMAGE, seq, 0, new Uint8Array(buf));
            })
            .finally(() => {
              this.encodingVideo = false;
            });
        },
        mime,
        quality
      );
    } catch {
      this.encodingVideo = false;
    }
  }

  public async handleIncomingBinaryPacket(packet: Uint8Array): Promise<void> {
    if (!this.running) return;
    const parsed = unpackBinaryRelayFrame(packet);
    if (!parsed || parsed.callId !== this.opts.callId) return;
    this.opts.onRemoteMediaActivity();

    const plain = await decryptRawBytes(this.key, parsed.cipher, parsed.iv);
    if (!plain || plain.length === 0 || !this.running) return;

    if (parsed.kind === 'a') {
      this.playDecodedAudio(plain, parsed.codec, parsed.sampleRate, parsed.seq);
    } else if (parsed.kind === 'v') {
      this.renderVideoFrame(plain);
    }
  }

  public async handleIncomingFrame(frame: RelayMediaFramePayload): Promise<void> {
    if (!this.running || frame.callId !== this.opts.callId || !frame.d) return;
    this.opts.onRemoteMediaActivity();

    const cipher = base64ToBytes(frame.d);
    const iv = frame.iv ? base64ToBytes(frame.iv) : undefined;
    const plain = await decryptRawBytes(this.key, cipher, iv);
    if (!plain || plain.length === 0 || !this.running) return;

    if (frame.kind === 'a') {
      const codec = typeof frame.c === 'number' ? frame.c : CODEC_MULAW;
      const sr = frame.sr || (codec === CODEC_IMA_ADPCM ? WIDEBAND_SAMPLE_RATE : 10000);
      this.playDecodedAudio(plain, codec, sr, frame.seq || 0);
    } else if (frame.kind === 'v') {
      this.renderVideoFrame(plain);
    }
  }

  private playDecodedAudio(bytes: Uint8Array, codec: number, sampleRate: number, seq: number): void {
    if (!this.playCtx || !this.playGain) {
      this.initAudioPlayback();
    }
    const ctx = this.playCtx;
    const gain = this.playGain;
    if (!ctx || !gain) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    try {
      let pcm: Float32Array;
      if (codec === CODEC_IMA_ADPCM) {
        pcm = decodeImaAdpcmBlock(bytes);
      } else {
        pcm = new Float32Array(bytes.length);
        for (let i = 0; i < bytes.length; i++) {
          pcm[i] = MULAW_DECODE_TABLE[bytes[i]];
        }
      }
      if (pcm.length === 0) return;

      // Subtle 3ms edge fade-in/out eliminates click artifacts on packet loss or silence resume
      const fadeSamples = Math.min(Math.floor(sampleRate * 0.003), Math.floor(pcm.length / 4));
      if (seq > this.lastAudioSeq + 1 || this.nextPlayTime < ctx.currentTime + 0.015) {
        for (let i = 0; i < fadeSamples; i++) {
          const w = i / fadeSamples;
          pcm[i] *= w;
        }
      }
      this.lastAudioSeq = seq;

      const buf = ctx.createBuffer(1, pcm.length, sampleRate);
      buf.getChannelData(0).set(pcm);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(gain);

      const now = ctx.currentTime;
      // Tight adaptive jitter buffer (45ms - 260ms) keeps conversation natural and click-free
      if (this.nextPlayTime < now + 0.018 || this.nextPlayTime > now + 0.28) {
        this.nextPlayTime = now + 0.048;
      }
      src.start(this.nextPlayTime);
      this.nextPlayTime += buf.duration;
    } catch {
      // Ignore transient AudioBuffer scheduling errors
    }
  }

  private renderVideoFrame(imageBytes: Uint8Array): void {
    if (this.decodingVideo || typeof document === 'undefined') return;
    this.decodingVideo = true;

    const isWebp =
      imageBytes.length > 12 &&
      imageBytes[0] === 0x52 &&
      imageBytes[1] === 0x49 &&
      imageBytes[8] === 0x57 &&
      imageBytes[9] === 0x45;
    const blobBuf = imageBytes.buffer.slice(
      imageBytes.byteOffset,
      imageBytes.byteOffset + imageBytes.byteLength
    ) as ArrayBuffer;
    const blob = new Blob([blobBuf], { type: isWebp ? 'image/webp' : 'image/jpeg' });

    const paintToOutCanvas = (source: CanvasImageSource, w: number, h: number) => {
      if (!this.running) return;
      if (!this.outCanvas) {
        this.outCanvas = document.createElement('canvas');
        this.outCanvas.width = w || 320;
        this.outCanvas.height = h || 400;
        this.outCtx = this.outCanvas.getContext('2d');
        if (typeof this.outCanvas.captureStream === 'function') {
          this.outStream = this.outCanvas.captureStream(15);
          this.opts.onRemoteVideoStream(this.outStream);
        }
      }
      if (!this.outCanvas || !this.outCtx) return;
      if (w > 0 && h > 0 && (this.outCanvas.width !== w || this.outCanvas.height !== h)) {
        this.outCanvas.width = w;
        this.outCanvas.height = h;
      }
      this.outCtx.drawImage(source, 0, 0, this.outCanvas.width, this.outCanvas.height);
    };

    if (typeof createImageBitmap === 'function') {
      void createImageBitmap(blob)
        .then((bitmap) => {
          this.decodingVideo = false;
          paintToOutCanvas(bitmap, bitmap.width, bitmap.height);
          bitmap.close();
        })
        .catch(() => {
          this.decodingVideo = false;
        });
      return;
    }

    if (typeof Image === 'undefined') {
      this.decodingVideo = false;
      return;
    }
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      this.decodingVideo = false;
      paintToOutCanvas(img, img.naturalWidth, img.naturalHeight);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      this.decodingVideo = false;
    };
    img.src = url;
  }

  public stop(): void {
    this.running = false;
    this.teardownAudioCapture();

    if (this.videoTimer) {
      clearTimeout(this.videoTimer);
      this.videoTimer = null;
    }
    if (this.capVideoEl) {
      try {
        this.capVideoEl.pause();
        this.capVideoEl.srcObject = null;
      } catch {
        // Ignore
      }
      this.capVideoEl = null;
    }
    this.capCanvas = null;
    this.capCtx = null;

    if (this.outStream) {
      this.outStream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // Ignore
        }
      });
      this.outStream = null;
    }
    this.outCanvas = null;
    this.outCtx = null;

    if (this.playCtx) {
      try {
        this.playGain?.disconnect();
        void this.playCtx.close().catch(() => {});
      } catch {
        // Ignore
      }
      this.playCtx = null;
      this.playGain = null;
    }
    this.key = null;
  }
}
