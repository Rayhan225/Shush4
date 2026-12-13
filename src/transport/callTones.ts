import { hapticTick } from './transportClient';
import type { CallEndReason } from '../types/shush';

/**
 * Pure Web Audio synthesizer for WhatsApp-style calling tones.
 * Works offline, in browser, and inside Android WebView with zero external audio assets.
 */
class CallTonePlayer {
  private ctx: AudioContext | null = null;
  private loopTimer: ReturnType<typeof setInterval> | null = null;
  private activeKind: 'none' | 'calling' | 'ringback' | 'incoming' | 'reconnecting' = 'none';

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    try {
      if (!this.ctx || this.ctx.state === 'closed') {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  private playTone(
    freqs: number[],
    durationSec: number,
    volume = 0.08,
    delaySec = 0,
    type: OscillatorType = 'sine'
  ) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const start = ctx.currentTime + delaySec;
      const end = start + durationSec;
      const master = ctx.createGain();
      master.gain.setValueAtTime(0.0001, start);
      master.gain.exponentialRampToValueAtTime(Math.max(0.0005, volume), start + 0.025);
      master.gain.setValueAtTime(Math.max(0.0005, volume), Math.max(start + 0.03, end - 0.05));
      master.gain.exponentialRampToValueAtTime(0.0001, end);
      master.connect(ctx.destination);

      for (const f of freqs) {
        const osc = ctx.createOscillator();
        osc.type = type;
        osc.frequency.setValueAtTime(f, start);
        osc.connect(master);
        osc.start(start);
        osc.stop(end + 0.01);
      }
    } catch {
      // Ignore blocked audio before user gesture
    }
  }

  public stopLoop() {
    if (this.loopTimer) {
      clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
    this.activeKind = 'none';
    try {
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        navigator.vibrate(0);
      }
    } catch {
      // Ignore
    }
  }

  public startCallingPulse() {
    if (this.activeKind === 'calling') return;
    this.stopLoop();
    this.activeKind = 'calling';
    const burst = () => {
      if (this.activeKind !== 'calling') return;
      // Subtle low-volume single sonar ping while locating peer device
      this.playTone([440], 0.32, 0.035, 0, 'sine');
    };
    burst();
    this.loopTimer = setInterval(burst, 2400);
  }

  public startOutgoingRingback() {
    if (this.activeKind === 'ringback') return;
    this.stopLoop();
    this.activeKind = 'ringback';
    const burst = () => {
      if (this.activeKind !== 'ringback') return;
      // Classic warm dual-tone ringback (440Hz + 480Hz)
      this.playTone([440, 480], 1.15, 0.055, 0, 'sine');
    };
    burst();
    this.loopTimer = setInterval(burst, 3400);
  }

  public startIncomingRingtone() {
    if (this.activeKind === 'incoming') return;
    this.stopLoop();
    this.activeKind = 'incoming';
    const burst = () => {
      if (this.activeKind !== 'incoming') return;
      hapticTick([260, 140, 260]);
      // Pleasant melodic 4-note WhatsApp-inspired soft marimba chime
      this.playTone([587.33], 0.16, 0.1, 0.0, 'triangle'); // D5
      this.playTone([739.99], 0.16, 0.1, 0.17, 'triangle'); // F#5
      this.playTone([880.0], 0.22, 0.11, 0.34, 'triangle'); // A5
      this.playTone([1174.66], 0.34, 0.09, 0.56, 'sine'); // D6
      this.playTone([880.0], 0.2, 0.08, 0.96, 'triangle'); // A5
      this.playTone([1174.66], 0.38, 0.08, 1.16, 'sine'); // D6
    };
    burst();
    this.loopTimer = setInterval(burst, 2700);
  }

  public startReconnectingPulse() {
    if (this.activeKind === 'reconnecting') return;
    this.stopLoop();
    this.activeKind = 'reconnecting';
    const burst = () => {
      if (this.activeKind !== 'reconnecting') return;
      this.playTone([420], 0.11, 0.04, 0, 'sine');
      this.playTone([360], 0.11, 0.035, 0.16, 'sine');
    };
    burst();
    this.loopTimer = setInterval(burst, 3200);
  }

  public playConnectedChime() {
    this.stopLoop();
    this.playTone([523.25], 0.09, 0.06, 0, 'sine');
    this.playTone([783.99], 0.15, 0.065, 0.08, 'sine');
  }

  public playEndedTone(reason: CallEndReason = 'ended') {
    this.stopLoop();
    if (reason === 'busy') {
      this.playTone([480, 620], 0.18, 0.065, 0.0, 'sine');
      this.playTone([480, 620], 0.18, 0.065, 0.28, 'sine');
      this.playTone([480, 620], 0.18, 0.065, 0.56, 'sine');
      return;
    }
    if (reason === 'declined' || reason === 'no-answer' || reason === 'failed') {
      this.playTone([480], 0.16, 0.06, 0.0, 'sine');
      this.playTone([360], 0.24, 0.055, 0.18, 'sine');
      return;
    }
    this.playTone([523.25], 0.1, 0.055, 0.0, 'sine');
    this.playTone([392.0], 0.18, 0.05, 0.1, 'sine');
  }
}

export const callTones = new CallTonePlayer();
