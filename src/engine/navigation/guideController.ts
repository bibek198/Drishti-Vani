import type {
  DetectedObjectRecord,
  DrishtiEventBus,
  EmergencyToneConfig,
  LanguageTag,
} from '../../contracts';
import { estimateDistanceM } from '../safety/hazardEngine';
import { angleDelta, xCenterToBearing, type HeadingSource } from '../sensors/heading';
import { findFreePath, type ColumnDepth, type FreePath, type PathState } from './freePath';
import {
  composeArrived,
  composeGuideStarted,
  composeGuideStopped,
  composePathChange,
  composeTargetNotSeen,
  cueFor,
  type GuideCue,
} from './guideCue';

/**
 * Guide mode: opt-in, continuous walking guidance (the app is otherwise silent by default).
 *
 *  - Free walking: a soft tick panned toward the clearest way ahead, faster as an obstacle
 *    gets closer; a few words only when the situation changes ("Kursi aage, thoda daayein").
 *  - Target ("darwaza tak le chalo"): an audio beacon panned toward the target's compass
 *    bearing, kept as the user turns, until it is about two steps away ("Pahunch gaye").
 *    Obstacles in the way take over the cue until the path is clear again.
 *  - Hazard alerts (DANGER/CAUTION) always win: ticks pause while one is active.
 */

export interface CuePlayer {
  play(overrides?: Partial<EmergencyToneConfig>): Promise<void>;
  stop(): void;
}

export interface GuideTimers {
  setTimeout(fn: () => void, ms: number): number;
  clearTimeout(id: number): void;
}

export interface GuideControllerOptions {
  bus: DrishtiEventBus;
  player: CuePlayer;
  speak: (text: string, language: LanguageTag) => void;
  heading: HeadingSource;
  now?: () => number;
  timers?: GuideTimers;
}

/** Measured depth for guide mode (ARCore); absent = camera-only estimates. */
export interface GuideDepthSource {
  /** Per-column obstacle distance from the latest fresh depth frame, or null. */
  columns(now: number): ColumnDepth | null;
  /** Measured distance to a detection box, or null. */
  boxDistance(record: DetectedObjectRecord, now: number): number | null;
}

export interface GuideState {
  active: boolean;
  target: string | null;
  pathState: PathState | null;
  /** −1 … +1, where the cue points. */
  pan: number;
  /** Nearest obstacle ahead, metres (Infinity when clear). */
  aheadM: number;
  /** Target distance, metres, once seen. */
  targetM: number | null;
}

/** Within this distance the target counts as reached (about two steps). */
export const ARRIVE_M = 1.4;
/** A target box at least this tall (fraction of the frame) is within reach. */
export const ARRIVE_BOX_HEIGHT = 0.8;
/** Speak about the path at most this often. */
export const SPEECH_GAP_MS = 4000;
/** A new path state must hold for this many frames before it is announced. */
const STABLE_FRAMES = 2;
/** After this long without seeing the target, say so once. */
const TARGET_SEARCH_MS = 6000;
/** Ticks stay paused this long after a hazard alert ends. */
const HAZARD_HOLD_MS = 1500;
/** The beacon pans fully to one side at this angle off the target. */
const BEACON_FULL_PAN_DEG = 45;

interface Target {
  label: string;
  bearingDeg: number | null;
  distanceM: number | null;
  lastSeenAt: number | null;
}

const defaultTimers: GuideTimers = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (id) => {
    globalThis.clearTimeout(id);
  },
};

export class GuideController {
  private readonly opts: GuideControllerOptions;
  private readonly now: () => number;
  private readonly timers: GuideTimers;
  private readonly listeners = new Set<(state: GuideState) => void>();
  private unsubscribers: Array<() => void> = [];
  private active = false;
  private language: LanguageTag = 'hi-IN';
  private target: Target | null = null;
  private startedAt = 0;
  private path: FreePath | null = null;
  private announced: PathState | null = null;
  private pending: { state: PathState; frames: number } | null = null;
  private lastSpokenAt = -Infinity;
  private hazardUntil = 0;
  private hazardActive = false;
  private searchAnnounced = false;
  private timer: number | null = null;
  private depthSource: GuideDepthSource | null = null;
  private snapshot: GuideState = {
    active: false,
    target: null,
    pathState: null,
    pan: 0,
    aheadM: Infinity,
    targetM: null,
  };

  constructor(options: GuideControllerOptions) {
    this.opts = options;
    this.now = options.now ?? (() => Date.now());
    this.timers = options.timers ?? defaultTimers;
  }

  isActive(): boolean {
    return this.active;
  }

  /** ARCore depth on (source) or off (null). */
  setDepthSource(source: GuideDepthSource | null): void {
    this.depthSource = source;
  }

  /** Cached for React's useSyncExternalStore (same object until something changes). */
  getSnapshot(): GuideState {
    return this.snapshot;
  }

  getState(): GuideState {
    const cue = this.active ? this.currentCue() : null;
    return {
      active: this.active,
      target: this.target?.label ?? null,
      pathState: this.path?.state ?? null,
      pan: cue?.tone.pan ?? 0,
      aheadM: this.path?.aheadM ?? Infinity,
      targetM: this.target?.distanceM ?? null,
    };
  }

  subscribe(listener: (state: GuideState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Starts guiding (optionally toward a target label). Confirms by voice unless `announce`
   * is false (the query engine speaks its own reply for voice commands).
   */
  start(language: LanguageTag, target: string | null = null, announce = true): void {
    this.language = language;
    this.target = target
      ? { label: target, bearingDeg: null, distanceM: null, lastSeenAt: null }
      : null;
    this.startedAt = this.now();
    this.searchAnnounced = false;
    this.announced = null;
    this.pending = null;
    this.path = null;
    this.lastSpokenAt = this.now(); // the start phrase counts as speech
    if (!this.active) {
      this.active = true;
      const { bus } = this.opts;
      this.unsubscribers = [
        bus.on('vision:frame', (frame) => {
          this.onFrame(frame.detections);
        }),
        bus.on('hazard:looming', (h) => {
          this.hazardActive = h.isHazardActive;
          if (h.isHazardActive) this.opts.player.stop();
          else this.hazardUntil = this.now() + HAZARD_HOLD_MS;
        }),
        bus.on('curtain:toggled', ({ enabled }) => {
          if (enabled) this.stop(false);
        }),
      ];
      this.schedule(600);
    }
    if (announce) this.opts.speak(composeGuideStarted(language, target), language);
    this.emit();
  }

  /** Stops guiding; says so unless `announce` is false. */
  stop(announce = true): void {
    if (!this.active) return;
    this.active = false;
    this.unsubscribers.splice(0).forEach((u) => {
      u();
    });
    if (this.timer !== null) this.timers.clearTimeout(this.timer);
    this.timer = null;
    this.opts.player.stop();
    this.target = null;
    this.path = null;
    if (announce) this.opts.speak(composeGuideStopped(this.language), this.language);
    this.emit();
  }

  /** One vision frame: update the free path, the target, and announce real changes. */
  onFrame(detections: readonly DetectedObjectRecord[]): void {
    if (!this.active) return;
    const now = this.now();
    if (this.updateTarget(detections, now)) return; // arrived
    const depth = this.depthSource;
    const path = depth
      ? findFreePath(detections, depth.columns(now), (d) => depth.boxDistance(d, now))
      : findFreePath(detections);
    const changed = this.path?.state !== path.state;
    this.path = path;
    // A new situation should be heard now, not after the rest of a slow heartbeat.
    if (changed && !this.hazardActive) this.schedule(50);

    if (this.pending?.state === path.state) this.pending.frames++;
    else this.pending = { state: path.state, frames: 1 };
    if (this.pending.frames >= STABLE_FRAMES && path.state !== this.announced) {
      const previous = this.announced;
      this.announced = path.state;
      // "Go straight" only makes sense after a steer or a stop.
      const worthSaying = path.state !== 'CLEAR' || previous !== null;
      if (worthSaying && now - this.lastSpokenAt >= SPEECH_GAP_MS && !this.hazardActive) {
        const text = composePathChange(path.state, path, this.language);
        if (text) {
          this.lastSpokenAt = now;
          this.opts.speak(text, this.language);
        }
      }
    }

    if (
      this.target &&
      this.target.lastSeenAt === null &&
      !this.searchAnnounced &&
      now - this.startedAt >= TARGET_SEARCH_MS
    ) {
      this.searchAnnounced = true;
      this.lastSpokenAt = now;
      this.opts.speak(composeTargetNotSeen(this.target.label, this.language), this.language);
    }
    this.emit();
  }

  dispose(): void {
    this.stop(false);
    this.listeners.clear();
  }

  // ───────────────────────────── internals ─────────────────────────────

  /** Tracks the target; returns true when it was reached (guiding has then stopped). */
  private updateTarget(detections: readonly DetectedObjectRecord[], now: number): boolean {
    const target = this.target;
    if (!target) return false;
    let best: DetectedObjectRecord | null = null;
    for (const d of detections) {
      if (d.label !== target.label) continue;
      if (!best || d.bbox.areaRatio > best.bbox.areaRatio) best = d;
    }
    if (!best) return false;
    const heading = this.opts.heading.getHeading() ?? 0;
    target.bearingDeg = xCenterToBearing(best.bbox.xCenter, heading);
    target.distanceM =
      this.depthSource?.boxDistance(best, now) ?? estimateDistanceM(best.label, best.bbox.height);
    target.lastSeenAt = now;
    // Monocular distance bottoms out near 1.6 m, so a target filling most of the frame also
    // counts as reached.
    if (target.distanceM <= ARRIVE_M || best.bbox.height >= ARRIVE_BOX_HEIGHT) {
      const label = target.label;
      this.stop(false);
      this.opts.speak(composeArrived(label, this.language), this.language);
      return true;
    }
    return false;
  }

  /** The cue to play now: obstacles first, then the target beacon, then the path tick. */
  private currentCue(): GuideCue {
    const path = this.path;
    const pathCue = path ? cueFor(path) : null;
    if (path && path.state !== 'CLEAR' && pathCue) return pathCue;
    const target = this.target;
    if (target?.bearingDeg != null) {
      const heading = this.opts.heading.getHeading() ?? 0;
      const off = angleDelta(heading, target.bearingDeg);
      const pan = Math.max(-1, Math.min(1, off / BEACON_FULL_PAN_DEG));
      const distance = target.distanceM ?? 5;
      const intervalMs = Math.round(Math.max(300, Math.min(1200, distance * 220)));
      return {
        intervalMs,
        tone: {
          oscillatorType: 'sine',
          frequencyHz: Math.abs(off) < 10 ? 990 : 784,
          durationMs: 60,
          pulses: 2,
          pulseGapMs: 40,
          pan,
          gain: { initial: 0, peak: 0.35, rampUpMs: 5, rampDownMs: 20 },
        },
      };
    }
    return (
      pathCue ?? {
        intervalMs: 2200,
        tone: {
          frequencyHz: 520,
          durationMs: 45,
          pan: 0,
          gain: { initial: 0, peak: 0.12, rampUpMs: 5, rampDownMs: 20 },
        },
      }
    );
  }

  private schedule(ms: number): void {
    if (this.timer !== null) this.timers.clearTimeout(this.timer);
    this.timer = this.timers.setTimeout(() => {
      this.timer = null;
      this.tick();
    }, ms);
  }

  private tick(): void {
    if (!this.active) return;
    if (this.hazardActive || this.now() < this.hazardUntil) {
      this.schedule(300);
      return;
    }
    const cue = this.currentCue();
    void this.opts.player.play(cue.tone);
    this.schedule(cue.intervalMs);
  }

  private emit(): void {
    const state = this.getState();
    const prev = this.snapshot;
    const same =
      prev.active === state.active &&
      prev.target === state.target &&
      prev.pathState === state.pathState &&
      Math.abs(prev.pan - state.pan) < 0.05 &&
      Math.abs(
        (Number.isFinite(prev.aheadM) ? prev.aheadM : 99) -
          (Number.isFinite(state.aheadM) ? state.aheadM : 99),
      ) < 0.2 &&
      Math.abs((prev.targetM ?? -1) - (state.targetM ?? -1)) < 0.2;
    if (same) return;
    this.snapshot = state;
    for (const l of this.listeners) l(state);
  }
}
