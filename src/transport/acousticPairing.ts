// Real Web Audio API Proximity Acoustic Pairing (in-room zero-network invite token exchange)
// Uses gentle high-frequency 4-bit FSK nibbles (17.2 kHz - 19.6 kHz) with automatic mic & audio cleanup.

const BASE_FREQ = 17200;
const FREQ_STEP = 140; // 16 symbols (0..15) + start (16) + end (17)
const SYMBOL_START = 16;
const SYMBOL_END = 17;
const SYMBOL_MS = 90;

function symbolToFreq(sym: number): number {
  return BASE_FREQ + sym * FREQ_STEP;
}

function encodeStringToSymbols(text: string): number[] {
  const bytes = new TextEncoder().encode(text.slice(0, 36));
  const out: number[] = [SYMBOL_START, SYMBOL_START];
  let checksum = 0;
  for (const b of bytes) {
    checksum = (checksum ^ b) & 0xff;
    out.push((b >> 4) & 0x0f);
    out.push(b & 0x0f);
  }
  out.push((checksum >> 4) & 0x0f);
  out.push(checksum & 0x0f);
  out.push(SYMBOL_END);
  return out;
}

function decodeSymbolsToString(nibbles: number[]): string | null {
  if (nibbles.length < 4 || nibbles.length % 2 !== 0) return null;
  const bytes: number[] = [];
  for (let i = 0; i < nibbles.length; i += 2) {
    bytes.push(((nibbles[i] & 0x0f) << 4) | (nibbles[i + 1] & 0x0f));
  }
  const receivedChecksum = bytes.pop();
  let computed = 0;
  for (const b of bytes) computed = (computed ^ b) & 0xff;
  if (computed !== receivedChecksum) return null;
  try {
    return new TextDecoder().decode(new Uint8Array(bytes));
  } catch {
    return null;
  }
}

export async function emitAcousticInviteToken(handle: string): Promise<() => void> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  const symbols = encodeStringToSymbols(handle);

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  gain.gain.value = 0.0001;
  osc.connect(gain);
  gain.connect(ctx.destination);

  const start = ctx.currentTime + 0.05;
  symbols.forEach((sym, i) => {
    const t = start + (i * SYMBOL_MS) / 1000;
    osc.frequency.setValueAtTime(symbolToFreq(sym), t);
    gain.gain.setValueAtTime(0.08, t);
    gain.gain.setValueAtTime(0.001, t + (SYMBOL_MS - 12) / 1000);
  });

  const totalSec = (symbols.length * SYMBOL_MS) / 1000 + 0.15;
  osc.start(start);
  osc.stop(start + totalSec);

  const stopTimer = setTimeout(() => {
    ctx.close().catch(() => undefined);
  }, totalSec * 1000 + 100);

  return () => {
    clearTimeout(stopTimer);
    try {
      osc.stop();
    } catch {
      // Already stopped
    }
    ctx.close().catch(() => undefined);
  };
}

export async function startAcousticInviteListener(
  onDecoded: (handle: string) => void,
  onError: (msg: string) => void
): Promise<() => void> {
  let stream: MediaStream | null = null;
  let ctx: AudioContext | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let stopped = false;

  const cleanup = () => {
    stopped = true;
    if (timer) clearInterval(timer);
    timer = null;
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    ctx?.close().catch(() => undefined);
    ctx = null;
  };

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    if (stopped) {
      cleanup();
      return cleanup;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    ctx = new AudioCtx();
    const src = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 4096;
    analyser.smoothingTimeConstant = 0.1;
    src.connect(analyser);

    const bins = new Float32Array(analyser.frequencyBinCount);
    const hzPerBin = ctx.sampleRate / analyser.fftSize;

    let collecting = false;
    let lastSym = -1;
    let collected: number[] = [];

    timer = setInterval(() => {
      if (stopped) return;
      analyser.getFloatFrequencyData(bins);

      let bestSym = -1;
      let bestDb = -68;
      for (let sym = 0; sym <= SYMBOL_END; sym++) {
        const freq = symbolToFreq(sym);
        const binIdx = Math.round(freq / hzPerBin);
        if (binIdx > 0 && binIdx < bins.length - 1) {
          const db = Math.max(bins[binIdx - 1], bins[binIdx], bins[binIdx + 1]);
          if (db > bestDb) {
            bestDb = db;
            bestSym = sym;
          }
        }
      }

      if (bestSym === -1) {
        lastSym = -1;
        return;
      }

      if (bestSym === SYMBOL_START) {
        collecting = true;
        collected = [];
        lastSym = SYMBOL_START;
        return;
      }

      if (collecting && bestSym === SYMBOL_END) {
        const decoded = decodeSymbolsToString(collected);
        collecting = false;
        collected = [];
        if (decoded) {
          cleanup();
          onDecoded(decoded);
        }
        return;
      }

      if (collecting && bestSym >= 0 && bestSym <= 15 && bestSym !== lastSym) {
        collected.push(bestSym);
        lastSym = bestSym;
        if (collected.length > 80) {
          collecting = false;
          collected = [];
        }
      }
    }, Math.round(SYMBOL_MS / 2));

    return cleanup;
  } catch {
    cleanup();
    onError('Microphone permission is needed to listen for a nearby sound invite.');
    return cleanup;
  }
}
