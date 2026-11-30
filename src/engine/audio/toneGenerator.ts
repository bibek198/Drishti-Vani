import { DRISHTI_CONFIG } from '../../config/constants';
import type { EmergencyToneConfig } from '../../contracts';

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

export interface ToneGeneratorLike {
  play(overrides?: Partial<EmergencyToneConfig>): Promise<void>;
  stop(): void;
}

interface ActiveTone {
  osc: OscillatorNode;
  gain: GainNode;
  resolve: () => void;
}

/**
 * Web Audio 880 Hz pre-alert tone. The AudioContext is created lazily and must be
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
    const duration = cfg.durationMs / 1000;
    const rampUp = Math.min(cfg.gain.rampUpMs / 1000, duration / 2);
    const rampDown = Math.min(cfg.gain.rampDownMs / 1000, duration / 2);

    const osc = ctx.createOscillator();
    osc.type = cfg.oscillatorType;
    osc.frequency.setValueAtTime(cfg.frequencyHz, t0);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(cfg.gain.initial, t0);
    gain.gain.linearRampToValueAtTime(cfg.gain.peak, t0 + rampUp);
    gain.gain.setValueAtTime(cfg.gain.peak, t0 + duration - rampDown);
    gain.gain.linearRampToValueAtTime(0, t0 + duration);

    osc.connect(gain).connect(ctx.destination);

    return new Promise<void>((resolve) => {
      const active: ActiveTone = { osc, gain, resolve };
      this.active = active;
      osc.onended = () => {
        this.teardown(active);
      };
      osc.start(t0);
      osc.stop(t0 + duration);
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
