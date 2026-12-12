import { DRISHTI_CONFIG } from '../../config/constants';

export type WalkingState = 'WALKING' | 'STILL' | 'UNKNOWN';

/** What the hazard engine needs to know about the user's own motion. */
export interface EgoMotionProvider {
  getWalkingState(now?: number): WalkingState;
  /** Forward walking speed in m/s (0 unless WALKING). */
  getSpeedMps(now?: number): number;
}

/** One accelerometer reading (m/s², gravity included), as from DeviceMotionEvent. */
export interface MotionSample {
  timestamp: number;
  x: number;
  y: number;
  z: number;
}

/** The subset of DeviceMotionEvent this module reads (no DOM types needed in tests). */
export interface DeviceMotionLike {
  accelerationIncludingGravity?: {
    x: number | null;
    y: number | null;
    z: number | null;
  } | null;
}

type MotionListener = (event: DeviceMotionLike) => void;

/** Anything that dispatches `devicemotion` events (window in the browser, a fake in tests). */
export interface MotionEventTarget {
  addEventListener(type: 'devicemotion', listener: MotionListener): void;
  removeEventListener(type: 'devicemotion', listener: MotionListener): void;
}

export interface EgoMotionOptions {
  now?: () => number;
  stepLengthM?: number;
}

/** Slow gravity baseline (≈ 1 s time constant at 60 Hz). */
const BASELINE_ALPHA = 0.02;
/** Short smoothing of the dynamic signal to remove sensor noise. */
const SIGNAL_ALPHA = 0.35;

/**
 * Walking-state and speed estimator from the IMU (v2 spec §2.2 item 2).
 *
 * Step detection: |a| minus a slow gravity baseline, lightly smoothed; a step is a rising
 * crossing of +1.0 m/s² that was preceded by a fall below +0.2 m/s² (hysteresis), at most
 * 4 steps per second. Cadence is measured over the last 3 s; speed = cadence × 0.7 m.
 *
 *   WALKING  ≥ 3 steps in the last 3 s and the last step ≤ 1.5 s ago
 *   STILL    sensor alive (sample ≤ 1 s old) but not walking
 *   UNKNOWN  no sensor, no permission, or the stream stopped
 *
 * Pure and DOM-free: feed it with `ingest()` in tests, or `attach(window)` in the browser.
 */
export class EgoMotionEstimator implements EgoMotionProvider {
  private readonly now: () => number;
  private readonly stepLengthM: number;
  private baseline: number | null = null;
  private signal = 0;
  private armed = true;
  private steps: number[] = [];
  private lastSampleAt: number | null = null;
  private target: MotionEventTarget | null = null;
  private readonly onMotion: MotionListener = (event) => {
    this.handleDeviceMotion(event, this.now());
  };

  constructor(options: EgoMotionOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.stepLengthM = options.stepLengthM ?? DRISHTI_CONFIG.EMERGENCY.EGO_STEP_LENGTH_M;
  }

  /** Feeds one accelerometer sample. */
  ingest(sample: MotionSample): void {
    const cfg = DRISHTI_CONFIG.EMERGENCY;
    const magnitude = Math.hypot(sample.x, sample.y, sample.z);
    if (!Number.isFinite(magnitude)) return;
    if (
      this.lastSampleAt !== null &&
      sample.timestamp - this.lastSampleAt > cfg.EGO_SENSOR_STALE_MS
    ) {
      // Stream resumed after a pause: restart the filters so the stale baseline cannot
      // produce a phantom step.
      this.baseline = null;
    }
    this.lastSampleAt = sample.timestamp;
    if (this.baseline === null) {
      this.baseline = magnitude;
      this.signal = 0;
      this.armed = true;
      return;
    }
    this.baseline += BASELINE_ALPHA * (magnitude - this.baseline);
    this.signal += SIGNAL_ALPHA * (magnitude - this.baseline - this.signal);

    if (this.armed && this.signal >= cfg.EGO_STEP_THRESHOLD_MPS2) {
      const last = this.steps.at(-1);
      if (last === undefined || sample.timestamp - last >= cfg.EGO_STEP_MIN_INTERVAL_MS) {
        this.steps.push(sample.timestamp);
        this.armed = false;
      }
    } else if (!this.armed && this.signal <= cfg.EGO_STEP_REARM_MPS2) {
      this.armed = true;
    }
    const cutoff = sample.timestamp - cfg.EGO_WALK_WINDOW_MS;
    while (this.steps.length > 0 && (this.steps[0] ?? 0) < cutoff) this.steps.shift();
  }

  /** Adapter for a DeviceMotionEvent (or any object of the same shape). */
  handleDeviceMotion(event: DeviceMotionLike, timestamp: number = this.now()): void {
    const a = event.accelerationIncludingGravity;
    if (!a || a.x === null || a.y === null || a.z === null) return;
    this.ingest({ timestamp, x: a.x, y: a.y, z: a.z });
  }

  /**
   * Starts listening to `devicemotion` on `target` (default: window). Returns false when
   * no target or no DeviceMotionEvent support exists; the state then stays UNKNOWN.
   */
  attach(target: MotionEventTarget | null = defaultTarget()): boolean {
    if (!target) return false;
    if (this.target === target) return true;
    this.detach();
    this.target = target;
    target.addEventListener('devicemotion', this.onMotion);
    return true;
  }

  detach(): void {
    this.target?.removeEventListener('devicemotion', this.onMotion);
    this.target = null;
  }

  /**
   * iOS 13+ needs an explicit permission prompt from a user gesture. Resolves true where no
   * prompt is needed (Android, desktop) or permission was granted.
   */
  async requestPermission(): Promise<boolean> {
    const ctor = (
      globalThis as { DeviceMotionEvent?: { requestPermission?: () => Promise<string> } }
    ).DeviceMotionEvent;
    if (!ctor) return false;
    if (typeof ctor.requestPermission !== 'function') return true;
    try {
      return (await ctor.requestPermission()) === 'granted';
    } catch {
      return false;
    }
  }

  getWalkingState(now: number = this.now()): WalkingState {
    const cfg = DRISHTI_CONFIG.EMERGENCY;
    if (this.lastSampleAt === null || now - this.lastSampleAt > cfg.EGO_SENSOR_STALE_MS) {
      return 'UNKNOWN';
    }
    const recent = this.recentSteps(now);
    const last = recent.at(-1);
    if (
      recent.length >= cfg.EGO_WALK_MIN_STEPS &&
      last !== undefined &&
      now - last <= cfg.EGO_LAST_STEP_MAX_AGE_MS
    ) {
      return 'WALKING';
    }
    return 'STILL';
  }

  /** Steps per second over the cadence window (0 when fewer than 2 steps). */
  getCadenceHz(now: number = this.now()): number {
    const recent = this.recentSteps(now);
    const first = recent[0];
    const last = recent.at(-1);
    if (recent.length < 2 || first === undefined || last === undefined || last <= first) return 0;
    return (recent.length - 1) / ((last - first) / 1000);
  }

  getSpeedMps(now: number = this.now()): number {
    if (this.getWalkingState(now) !== 'WALKING') return 0;
    return this.getCadenceHz(now) * this.stepLengthM;
  }

  reset(): void {
    this.baseline = null;
    this.signal = 0;
    this.armed = true;
    this.steps = [];
    this.lastSampleAt = null;
  }

  private recentSteps(now: number): number[] {
    const cutoff = now - DRISHTI_CONFIG.EMERGENCY.EGO_WALK_WINDOW_MS;
    return this.steps.filter((t) => t >= cutoff && t <= now);
  }
}

function defaultTarget(): MotionEventTarget | null {
  if (typeof window === 'undefined' || typeof DeviceMotionEvent === 'undefined') return null;
  return window;
}

/** Fixed ego-motion, for replay logs and tests. */
export class StaticEgoMotion implements EgoMotionProvider {
  constructor(
    public state: WalkingState = 'UNKNOWN',
    public speedMps = 0,
  ) {}

  getWalkingState(): WalkingState {
    return this.state;
  }

  getSpeedMps(): number {
    return this.state === 'WALKING' ? this.speedMps : 0;
  }
}

/** App-wide estimator (the runtime attaches it to window). */
export const egoMotion = new EgoMotionEstimator();

/** Current walking state of the app-wide estimator (consumed by adaptive FPS). */
export function getWalkingState(): WalkingState {
  return egoMotion.getWalkingState();
}
