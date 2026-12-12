import { DRISHTI_CONFIG } from '../../config/constants';
import type { EmergencyToneConfig, HazardTier } from '../../contracts';

export const DEFAULT_TONE_CONFIG: EmergencyToneConfig = {
  oscillatorType: 'sine',
  frequencyHz: DRISHTI_CONFIG.EMERGENCY.TONE_FREQUENCY_HZ,
  durationMs: DRISHTI_CONFIG.EMERGENCY.TONE_DURATION_MS,
  gain: {
    initial: 0,
    peak: DRISHTI_CONFIG.EMERGENCY.TONE_GAIN_PEAK,
    rampUpMs: DRISHTI_CONFIG.EMERGENCY.TONE_RAMP_UP_MS,
    rampDownMs: DRISHTI_CONFIG.EMERGENCY.TONE_RAMP_DOWN_MS,
  },
};

/**
 * Earcon for a hazard tier (v2 spec §2.2 item 5), panned to the hazard side:
 *  - DANGER: double ~1 kHz tone at full gain
 *  - CAUTION: single soft tone
 */
export function earconFor(tier: HazardTier, pan = 0): Partial<EmergencyToneConfig> {
  const E = DRISHTI_CONFIG.EMERGENCY;
  const clampedPan = Math.max(-1, Math.min(1, Number.isFinite(pan) ? pan : 0));
  if (tier === 'DANGER') {
    return {
      frequencyHz: E.TONE_FREQUENCY_HZ,
      durationMs: E.DANGER_TONE_PULSE_MS,
      pulses: 2,
      pulseGapMs: E.DANGER_TONE_GAP_MS,
      pan: clampedPan,
    };
  }
  return {
    frequencyHz: E.CAUTION_TONE_FREQUENCY_HZ,
    durationMs: E.TONE_DURATION_MS,
    pulses: 1,
    pan: clampedPan,
    gain: { ...DEFAULT_TONE_CONFIG.gain, peak: E.CAUTION_TONE_GAIN_PEAK },
  };
}

export interface ToneGeneratorLike {
  play(overrides?: Partial<EmergencyToneConfig>): Promise<void>;
  stop(): void;
}

interface ActiveTone {
  osc: OscillatorNode;
  gain: GainNode;
  panner: StereoPannerNode | null;
  resolve: () => void;
}

/**
 * Web Audio hazard earcon (~1 kHz; one or more pulses; stereo-panned with a
 * StereoPannerNode where the browser supports it). The AudioContext is created lazily and must be
 * unlocked from a user gesture (`unlock()`) before mobile browsers will emit sound.
 */
export class EmergencyToneGenerator implements ToneGeneratorLike {
  private ctx: AudioContext | null = null;
  private active: ActiveTone | null = null;

  constructor(private readonly config: EmergencyToneConfig = DEFAULT_TONE_CONFIG) {}

  static isSupported(): boolean {
    return typeof AudioContext !== 'undefined';
  }

  /** Call from a user gesture (tap / keypress) to satisfy autoplay policies. Silent. */
  async unlock(): Promise<void> {
    const ctx = this.ensureContext();
    if (ctx?.state === 'suspended') {
      await ctx.resume().catch(() => undefined);
    }
  }

  async play(overrides: Partial<EmergencyToneConfig> = {}): Promise<void> {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => undefined);
    }
    this.stop();

    const cfg: EmergencyToneConfig = {
      ...this.config,
      ...overrides,
      gain: { ...this.config.gain, ...overrides.gain },
    };
    const t0 = ctx.currentTime;
    const pulse = cfg.durationMs / 1000;
    const pulses = Math.max(1, Math.round(cfg.pulses ?? 1));
    const gap = Math.max(0, (cfg.pulseGapMs ?? 0) / 1000);
    const total = pulses * pulse + (pulses - 1) * gap;
    const rampUp = Math.min(cfg.gain.rampUpMs / 1000, pulse / 2);
    const rampDown = Math.min(cfg.gain.rampDownMs / 1000, pulse / 2);

    const osc = ctx.createOscillator();
    osc.type = cfg.oscillatorType;
    osc.frequency.setValueAtTime(cfg.frequencyHz, t0);

    // One oscillator, gated into pulses by the gain envelope.
    const gain = ctx.createGain();
    for (let i = 0; i < pulses; i++) {
      const start = t0 + i * (pulse + gap);
      gain.gain.setValueAtTime(i === 0 ? cfg.gain.initial : 0, start);
      gain.gain.linearRampToValueAtTime(cfg.gain.peak, start + rampUp);
      gain.gain.setValueAtTime(cfg.gain.peak, start + pulse - rampDown);
      gain.gain.linearRampToValueAtTime(0, start + pulse);
    }

    const panner = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;
    if (panner) {
      panner.pan.setValueAtTime(Math.max(-1, Math.min(1, cfg.pan ?? 0)), t0);
      osc.connect(gain).connect(panner).connect(ctx.destination);
    } else {
      osc.connect(gain).connect(ctx.destination);
    }

    return new Promise<void>((resolve) => {
      const active: ActiveTone = { osc, gain, panner, resolve };
      this.active = active;
      osc.onended = () => {
        this.teardown(active);
      };
      osc.start(t0);
      osc.stop(t0 + total);
    });
  }

  /** Hard-stops any sounding tone and resolves its pending promise. */
  stop(): void {
    const active = this.active;
    if (!active) return;
    try {
      active.osc.stop();
    } catch {
      // Already stopped
    }
    this.teardown(active);
  }

  async dispose(): Promise<void> {
    this.stop();
    const ctx = this.ctx;
    this.ctx = null;
    if (ctx) await ctx.close().catch(() => undefined);
  }

  private teardown(active: ActiveTone): void {
    active.osc.onended = null;
    active.osc.disconnect();
    active.gain.disconnect();
    active.panner?.disconnect();
    if (this.active === active) this.active = null;
    active.resolve();
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    if (!EmergencyToneGenerator.isSupported()) return null;
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    return this.ctx;
  }
}
