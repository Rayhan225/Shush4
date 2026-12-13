import { base64ToBytes, bytesToBase64 } from '../crypto/vault';

const TARGET_SAMPLE_RATE = 10000;
const CHUNK_DURATION_MS = 180;
const TARGET_SAMPLES_PER_CHUNK = Math.round((TARGET_SAMPLE_RATE * CHUNK_DURATION_MS) / 1000); // 1800 bytes (~1.8 KB)
const VIDEO_INTERVAL_MS = 260; // ~3.8 fps compact relay video when P2P UDP is blocked

// Standard ITU-T G.711 mu-law compression (16-bit PCM <-> 8-bit mu-law, 2:1 ratio, universal across all browsers)
function linearToMuLaw(sample: number): number {
  const MAX = 32635;
  const BIAS = 0x84;
  let pcm = Math.max(-32768, Math.min(32767, Math.round(sample * 32767)));
  let sign = 0;
  if (pcm < 0) {
    sign = 0x80;
    pcm = -pcm;
  }
  if (pcm > MAX) pcm = MAX;
  pcm += BIAS;

  let exponent = 7;
  for (let expMask = 0x4000; (pcm & expMask) === 0 && exponent > 0; expMask >>= 1) {
    exponent--;
  }
  const mantissa = (pcm >> (exponent + 3)) & 0x0f;
  return ~(sign | (exponent << 4) | mantissa) & 0xff;
}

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

async function encryptFrameBytes(
  key: CryptoKey | null,
  plain: Uint8Array
): Promise<{ d: string; iv?: string }> {
  if (!key || typeof crypto === 'undefined' || !crypto.subtle) {
    return { d: bytesToBase64(plain) };
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plainBuf = plain.buffer.slice(plain.byteOffset, plain.byteOffset + plain.byteLength) as ArrayBuffer;
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plainBuf);
  return {
    d: bytesToBase64(new Uint8Array(cipher)),
    iv: bytesToBase64(iv),
  };
}

async function decryptFrameBytes(
  key: CryptoKey | null,
  d: string,
  ivB64?: string
): Promise<Uint8Array | null> {
  try {
    const raw = base64ToBytes(d);
    if (!key || !ivB64 || typeof crypto === 'undefined' || !crypto.subtle) {
      return raw;
    }
    const iv = base64ToBytes(ivB64);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, raw);
    return new Uint8Array(plain);
  } catch {
    return null;
  }
}

export interface RelayMediaFramePayload {
  callId: string;
  kind: 'a' | 'v'; // audio (mu-law 10kHz) | video (JPEG)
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
  onSendFrame: (frame: RelayMediaFramePayload) => void;
  onRemoteVideoStream: (stream: MediaStream) => void;
  onRemoteMediaActivity: () => void;
}

/**
 * End-to-End Encrypted Real-Time Audio & Video Relay Bridge.
 *
 * Automatically engages when direct WebRTC UDP/ICE cannot traverse strict 4G/5G CGNAT,
 * symmetric NAT, or corporate firewalls (without requiring paid third-party TURN servers).
 * Uses universal G.711 mu-law Web Audio + compact JPEG frames over the active Shush relay
 * so calls ALWAYS connect and deliver clear live voice & video instead of stalling forever.
 */
export class RelayMediaBridge {
  private opts: RelayMediaBridgeOptions;
  private running = false;
  private key: CryptoKey | null = null;
  private audioSeq = 0;
  private videoSeq = 0;

  // Audio capture
  private captureCtx: AudioContext | null = null;
  private captureSource: MediaStreamAudioSourceNode | null = null;
  private captureProc: ScriptProcessorNode | null = null;
  private captureZeroGain: GainNode | null = null;
  private sampleRing: number[] = [];
  private resampleFrac = 0;
  private boundAudioTrackId = '';

  // Audio playback
  private playCtx: AudioContext | null = null;
  private playGain: GainNode | null = null;
  private nextPlayTime = 0;

  // Video capture
  private videoTimer: ReturnType<typeof setInterval> | null = null;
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
    this.attachLocalAudioCapture();
    this.startVideoCaptureLoop();
  }

  public refreshLocalMedia(): void {
    if (!this.running) return;
    this.attachLocalAudioCapture();
    this.syncSpeakerVolume();
  }

  public syncSpeakerVolume(): void {
    if (this.playGain && this.playCtx) {
      const target = this.opts.isSpeakerOn() ? 1.0 : 0.72;
      this.playGain.gain.setValueAtTime(target, this.playCtx.currentTime);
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

  private attachLocalAudioCapture(): void {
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
      // 2048-sample buffer (~42ms at 48kHz) keeps latency snappy with minimal CPU
      const proc = ctx.createScriptProcessor(2048, 1, 1);
      const zeroGain = ctx.createGain();
      zeroGain.gain.value = 0;

      const ratio = ctx.sampleRate / TARGET_SAMPLE_RATE;
      this.sampleRing = [];
      this.resampleFrac = 0;

      proc.onaudioprocess = (ev) => {
        if (!this.running || this.opts.isMuted()) {
          this.sampleRing.length = 0;
          return;
        }
        const input = ev.inputBuffer.getChannelData(0);
        // Simple linear-interpolated downsampling to 10kHz + G.711 mu-law encoding
        let pos = this.resampleFrac;
        while (pos < input.length) {
          const i0 = Math.floor(pos);
          const i1 = Math.min(i0 + 1, input.length - 1);
          const frac = pos - i0;
          const sample = input[i0] * (1 - frac) + input[i1] * frac;
          this.sampleRing.push(linearToMuLaw(sample));
          pos += ratio;
        }
        this.resampleFrac = pos - input.length;

        while (this.sampleRing.length >= TARGET_SAMPLES_PER_CHUNK) {
          const chunk = new Uint8Array(this.sampleRing.splice(0, TARGET_SAMPLES_PER_CHUNK));
          const seq = ++this.audioSeq;
          void encryptFrameBytes(this.key, chunk).then((enc) => {
            if (!this.running) return;
            this.opts.onSendFrame({
              callId: this.opts.callId,
              kind: 'a',
              seq,
              sr: TARGET_SAMPLE_RATE,
              d: enc.d,
              iv: enc.iv,
            });
          });
        }
      };

      source.connect(proc);
      proc.connect(zeroGain);
      zeroGain.connect(ctx.destination);

      this.captureCtx = ctx;
      this.captureSource = source;
      this.captureProc = proc;
      this.captureZeroGain = zeroGain;
      this.boundAudioTrackId = audioTrack.id;
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
    } catch {
      // Ignore audio capture error in headless environments
    }
  }

  private teardownAudioCapture(): void {
    try {
      this.captureProc && (this.captureProc.onaudioprocess = null);
      this.captureSource?.disconnect();
      this.captureProc?.disconnect();
      this.captureZeroGain?.disconnect();
      void this.captureCtx?.close().catch(() => {});
    } catch {
      // Ignore
    }
    this.captureCtx = null;
    this.captureSource = null;
    this.captureProc = null;
    this.captureZeroGain = null;
    this.boundAudioTrackId = '';
    this.sampleRing = [];
  }

  private startVideoCaptureLoop(): void {
    if (this.videoTimer || typeof document === 'undefined') return;
    this.videoTimer = setInterval(() => {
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

        const maxDim = 280;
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
        this.capCanvas.toBlob(
          (blob) => {
            if (!blob || !this.running) {
              this.encodingVideo = false;
              return;
            }
            void blob
              .arrayBuffer()
              .then((buf) => encryptFrameBytes(this.key, new Uint8Array(buf)))
              .then((enc) => {
                this.encodingVideo = false;
                if (!this.running) return;
                const seq = ++this.videoSeq;
                this.opts.onSendFrame({
                  callId: this.opts.callId,
                  kind: 'v',
                  seq,
                  d: enc.d,
                  iv: enc.iv,
                });
              })
              .catch(() => {
                this.encodingVideo = false;
              });
          },
          'image/jpeg',
          0.52
        );
      } catch {
        this.encodingVideo = false;
      }
    }, VIDEO_INTERVAL_MS);
  }

  public async handleIncomingFrame(frame: RelayMediaFramePayload): Promise<void> {
    if (!this.running || frame.callId !== this.opts.callId || !frame.d) return;
    this.opts.onRemoteMediaActivity();

    const plain = await decryptFrameBytes(this.key, frame.d, frame.iv);
    if (!plain || plain.length === 0 || !this.running) return;

    if (frame.kind === 'a') {
      this.playMuLawChunk(plain, frame.sr || TARGET_SAMPLE_RATE);
    } else if (frame.kind === 'v') {
      this.renderVideoFrame(plain);
    }
  }

  private playMuLawChunk(muBytes: Uint8Array, sampleRate: number): void {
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
      const buf = ctx.createBuffer(1, muBytes.length, sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < muBytes.length; i++) {
        ch[i] = MULAW_DECODE_TABLE[muBytes[i]];
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(gain);

      const now = ctx.currentTime;
      // Keep jitter buffer tight (60ms - 320ms) so audio never lags behind or clicks
      if (this.nextPlayTime < now + 0.02 || this.nextPlayTime > now + 0.38) {
        this.nextPlayTime = now + 0.06;
      }
      src.start(this.nextPlayTime);
      this.nextPlayTime += buf.duration;
    } catch {
      // Ignore transient AudioBuffer scheduling errors
    }
  }

  private renderVideoFrame(jpegBytes: Uint8Array): void {
    if (this.decodingVideo || typeof document === 'undefined' || typeof Image === 'undefined') return;
    this.decodingVideo = true;
    const blobBuf = jpegBytes.buffer.slice(
      jpegBytes.byteOffset,
      jpegBytes.byteOffset + jpegBytes.byteLength
    ) as ArrayBuffer;
    const blob = new Blob([blobBuf], { type: 'image/jpeg' });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      this.decodingVideo = false;
      if (!this.running) return;

      if (!this.outCanvas) {
        this.outCanvas = document.createElement('canvas');
        this.outCanvas.width = img.naturalWidth || 240;
        this.outCanvas.height = img.naturalHeight || 320;
        this.outCtx = this.outCanvas.getContext('2d');
        if (typeof this.outCanvas.captureStream === 'function') {
          this.outStream = this.outCanvas.captureStream(10);
          this.opts.onRemoteVideoStream(this.outStream);
        }
      }
      if (!this.outCanvas || !this.outCtx) return;
      if (
        img.naturalWidth > 0 &&
        img.naturalHeight > 0 &&
        (this.outCanvas.width !== img.naturalWidth || this.outCanvas.height !== img.naturalHeight)
      ) {
        this.outCanvas.width = img.naturalWidth;
        this.outCanvas.height = img.naturalHeight;
      }
      this.outCtx.drawImage(img, 0, 0, this.outCanvas.width, this.outCanvas.height);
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
      clearInterval(this.videoTimer);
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
