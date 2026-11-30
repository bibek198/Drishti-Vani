import { DRISHTI_CONFIG, isThreatClass } from '../../config/constants';
import type {
  DetectedObjectRecord,
  DrishtiEventBus,
  EmergencyHazardState,
  LanguageTag,
} from '../../contracts';
import type { SpeakOutcome } from '../audio/acousticMutex';
import { countWords } from '../audio/brevity';
import { LoomingDetector, type LoomingDecision } from '../vision/looming';
import type { AreaSample } from '../vision/spatialBuffer';

/**
 * Urgent ≤ 6-word alerts (PRD FR-4.2). The PRD's Gujarati line ("Ubha raho! Saame thi gaadi
 * aave che!") is 7 words; "thi" is dropped to honour the hard 6-word cap without truncation.
 */
export const EMERGENCY_ALERT_TEXT: Readonly<Record<LanguageTag, string>> = {
  'hi-IN': 'Rukiye! Samne gaadi aa rahi hai!',
  'gu-IN': 'Ubha raho! Saame gaadi aave che!',
  'en-IN': 'Stop! Vehicle approaching directly ahead!',
};

/** The only audio capability the call-out system needs (satisfied by AudioMutexEngine). */
export interface EmergencyAudioSink {
  playEmergency(alertText: string, language: LanguageTag): Promise<SpeakOutcome>;
}

export interface EmergencyCalloutOptions {
  bus: DrishtiEventBus;
  audio: EmergencyAudioSink;
  /** Area history lookup (SpatialRingBuffer.getAreaHistory). */
  getAreaHistory: (trackId: string) => readonly AreaSample[];
  /** Language of the most recent user query; alerts follow the user's language. */
  getLanguage: () => LanguageTag;
  vibrate?: (pattern: readonly number[]) => void;
  detector?: LoomingDetector;
  now?: () => number;
}

function defaultVibrate(pattern: readonly number[]): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    navigator.vibrate([...pattern]);
  }
}

/**
 * Breaks silence only for verified looming vehicles. On each `vision:frame` it evaluates
 * the looming rule; on a hit it (in this order, all synchronous):
 *   1. hands the mutex the 880 Hz tone + ≤ 6-word alert (pre-empts any reply, mutes mic)
 *   2. fires the emergency vibration pattern
 *   3. emits `hazard:looming` (UI flips to STATE_EMERGENCY)
 * then engages the 3,000 ms cooldown latch and emits the cleared state when it expires.
 */
export class EmergencyCalloutSystem {
  private readonly opts: EmergencyCalloutOptions;
  private readonly detector: LoomingDetector;
  private readonly now: () => number;
  private readonly vibrate: (pattern: readonly number[]) => void;
  private unsubscribe: (() => void) | null = null;
  private clearTimer: number | null = null;
  private enabled = true;

  constructor(options: EmergencyCalloutOptions) {
    this.opts = options;
    this.detector = options.detector ?? new LoomingDetector();
    this.now = options.now ?? (() => Date.now());
    this.vibrate = options.vibrate ?? defaultVibrate;
  }

  start(): void {
    if (this.unsubscribe) return;
    this.unsubscribe = this.opts.bus.on('vision:frame', (frame) => {
      this.onFrame(frame.detections, frame.timestamp);
    });
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.clearCooldownTimer();
  }

  /** Privacy curtain: vision is blind, so stop evaluating and drop all kinematics. */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.reset();
  }

  getState(): EmergencyHazardState {
    return this.detector.getState(this.now());
  }

  /** Evaluates one frame of tracked detections. Returns true if an alert fired. */
  onFrame(detections: readonly DetectedObjectRecord[], timestamp: number): boolean {
    if (!this.enabled) return false;
    const decision = this.detector.evaluateFrame(detections, this.opts.getAreaHistory, timestamp);
    if (!decision) return false;
    this.dispatch(decision);
    return true;
  }

  /**
   * Evaluator "hazard check" button: only works on a REAL detected vehicle. Fires the alert
   * on that track (so the HUD highlights the actual box) using its measured area history.
   * Returns false, and does nothing, if the record is not a whitelisted vehicle, the system
   * is disabled (privacy curtain) or the cooldown latch is engaged.
   */
  checkDetectedVehicle(record: DetectedObjectRecord): boolean {
    const now = this.now();
    if (!this.enabled || !isThreatClass(record.label)) return false;
    if (this.detector.isCooldownActive(now)) return false;
    const history = this.opts.getAreaHistory(record.trackId);
    const previous = history.at(-2);
    const current = history.at(-1);
    const deltaMs = previous && current ? current.timestamp - previous.timestamp : 0;
    const rate =
      previous && current && deltaMs > 0
        ? (current.areaRatio - previous.areaRatio) / (deltaMs / 1000)
        : 0;
    this.dispatch({
      record,
      trigger: 'LOOMING',
      vector: {
        trackId: record.trackId,
        label: record.label,
        sector: record.spatial.sector,
        previousArea: previous?.areaRatio ?? record.bbox.areaRatio,
        currentArea: current?.areaRatio ?? record.bbox.areaRatio,
        deltaMs,
        expansionRatePerSec: rate,
        smoothedExpansionRate: rate,
      },
    });
    return true;
  }

  reset(): void {
    const wasActive = this.detector.getState(this.now()).isHazardActive;
    this.clearCooldownTimer();
    this.detector.reset();
    if (wasActive) this.opts.bus.emit('hazard:looming', this.detector.getState(this.now()));
  }

  // ───────────────────────────── internals ─────────────────────────────

  private dispatch(decision: LoomingDecision): void {
    const now = this.now();
    const language = this.opts.getLanguage();
    const warning = EMERGENCY_ALERT_TEXT[language];
    if (countWords(warning) > DRISHTI_CONFIG.EMERGENCY.MAX_ALERT_WORDS) {
      throw new Error(`Emergency alert exceeds word cap: "${warning}"`);
    }

    void this.opts.audio.playEmergency(warning, language);
    this.vibrate(DRISHTI_CONFIG.HAPTICS.EMERGENCY_ALARM);
    const state = this.detector.latch(decision, warning, now);
    this.opts.bus.emit('hazard:looming', state);

    this.clearCooldownTimer();
    this.clearTimer = globalThis.setTimeout(() => {
      this.clearTimer = null;
      this.opts.bus.emit('hazard:looming', this.detector.getState(this.now()));
    }, DRISHTI_CONFIG.EMERGENCY.COOLDOWN_MS);
  }

  private clearCooldownTimer(): void {
    if (this.clearTimer !== null) {
      globalThis.clearTimeout(this.clearTimer);
      this.clearTimer = null;
    }
  }
}
