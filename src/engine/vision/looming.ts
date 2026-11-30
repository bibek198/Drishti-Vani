import { DRISHTI_CONFIG, isThreatClass } from '../../config/constants';
import type { DetectedObjectRecord, EmergencyHazardState, LoomingVector } from '../../contracts';
import type { AreaSample } from './spatialBuffer';

/**
 * Normalized area-expansion threat test (agent instructions §3.3, TRD §4.3).
 * R = ΔA / Δt, smoothed by a 3-frame EMA: R̄k = 0.6·Rk + 0.4·R̄k-1.
 */
export function evaluateLoomingThreat(
  previousArea: number,
  currentArea: number,
  deltaMs: number,
  previousSmoothedRate: number,
): { isThreat: boolean; smoothedRate: number; rawRate: number } {
  if (deltaMs <= 0) {
    return { isThreat: false, smoothedRate: previousSmoothedRate, rawRate: 0 };
  }
  const alpha = DRISHTI_CONFIG.EMERGENCY.EMA_ALPHA;
  const rawRate = (currentArea - previousArea) / (deltaMs / 1000);
  const smoothedRate = alpha * rawRate + (1 - alpha) * previousSmoothedRate;

  const isLooming = smoothedRate >= DRISHTI_CONFIG.EMERGENCY.LOOMING_EXPANSION_RATE_THRESHOLD;
  const isCriticalProximity = currentArea > DRISHTI_CONFIG.EMERGENCY.CRITICAL_PROXIMITY_AREA;
  return { isThreat: isLooming || isCriticalProximity, smoothedRate, rawRate };
}

export type LoomingTrigger = 'LOOMING' | 'CRITICAL_PROXIMITY';

export interface LoomingDecision {
  record: DetectedObjectRecord;
  vector: LoomingVector;
  trigger: LoomingTrigger;
}

interface TrackKinematics {
  smoothedRate: number;
  lastSampleTimestamp: number;
}

/** Velocity older than this is stale (track was occluded); restart the EMA from zero. */
const EMA_RESET_GAP_MS = 1000;

export const IDLE_HAZARD_STATE: EmergencyHazardState = {
  isHazardActive: false,
  hazardClass: null,
  loomingVector: null,
  alertTimestamp: null,
  isCooldownLocked: false,
  dispatchedWarning: null,
};

/**
 * Per-track looming evaluator with the emergency decision rule and cooldown latch:
 *
 *   class ∈ THREAT_CLASSES ∧ sector = CENTER ∧ confidence ≥ 0.70
 *   ∧ (R̄ ≥ 0.12 /s ∨ A > 0.40)
 *   ∧ (t − t_last_alert ≥ 3000 ms  ∨  a *different* hazard class on a *different* track)
 *
 * The cooldown exception lets a bus appearing right after a bicycle alert still be called
 * out, while tracker jitter on the same vehicle can never re-trigger the siren.
 */
export class LoomingDetector {
  private readonly kinematics = new Map<string, TrackKinematics>();
  private lastAlert: { timestamp: number; hazardClass: string; trackId: string } | null = null;
  private hazard: EmergencyHazardState = IDLE_HAZARD_STATE;

  /**
   * Updates per-track EMA state from this frame and returns a decision if an alert should
   * fire now. Records outside the vehicle whitelist are ignored entirely.
   */
  evaluateFrame(
    records: readonly DetectedObjectRecord[],
    getHistory: (trackId: string) => readonly AreaSample[],
    now: number,
  ): LoomingDecision | null {
    let best: LoomingDecision | null = null;

    for (const record of records) {
      if (!isThreatClass(record.label)) continue;
      const vector = this.updateKinematics(record, getHistory(record.trackId));

      if (record.spatial.sector !== 'CENTER') continue;
      if (record.confidence < DRISHTI_CONFIG.EMERGENCY.MIN_HAZARD_CONFIDENCE) continue;

      const isLooming =
        vector.smoothedExpansionRate >= DRISHTI_CONFIG.EMERGENCY.LOOMING_EXPANSION_RATE_THRESHOLD;
      const isCritical = vector.currentArea > DRISHTI_CONFIG.EMERGENCY.CRITICAL_PROXIMITY_AREA;
      if (!isLooming && !isCritical) continue;

      const candidate: LoomingDecision = {
        record,
        vector,
        trigger: isLooming ? 'LOOMING' : 'CRITICAL_PROXIMITY',
      };
      if (!best || severity(candidate) > severity(best)) best = candidate;
    }

    this.pruneKinematics(now);
    if (!best || this.isSuppressed(best, now)) return null;
    return best;
  }

  /** Engages the cooldown latch for a dispatched alert and returns the new hazard state. */
  latch(decision: LoomingDecision, warning: string, now: number): EmergencyHazardState {
    this.lastAlert = {
      timestamp: now,
      hazardClass: decision.record.label,
      trackId: decision.record.trackId,
    };
    this.hazard = {
      isHazardActive: true,
      hazardClass: decision.record.label,
      loomingVector: decision.vector,
      alertTimestamp: now,
      isCooldownLocked: true,
      dispatchedWarning: warning,
    };
    return this.hazard;
  }

  /** Hazard state as of `now`: active and cooldown-locked for 3,000 ms after an alert. */
  getState(now: number): EmergencyHazardState {
    const ts = this.hazard.alertTimestamp;
    if (ts === null) return this.hazard;
    const locked = now - ts < DRISHTI_CONFIG.EMERGENCY.COOLDOWN_MS;
    if (locked === this.hazard.isCooldownLocked) return this.hazard;
    this.hazard = { ...this.hazard, isCooldownLocked: locked, isHazardActive: locked };
    return this.hazard;
  }

  isCooldownActive(now: number): boolean {
    return (
      this.lastAlert !== null &&
      now - this.lastAlert.timestamp < DRISHTI_CONFIG.EMERGENCY.COOLDOWN_MS
    );
  }

  /** Forget all kinematics and latches (privacy curtain, camera restart). */
  reset(): void {
    this.kinematics.clear();
    this.lastAlert = null;
    this.hazard = IDLE_HAZARD_STATE;
  }

  // ───────────────────────────── internals ─────────────────────────────

  private updateKinematics(
    record: DetectedObjectRecord,
    history: readonly AreaSample[],
  ): LoomingVector {
    const current = history.at(-1);
    const previous = history.at(-2);
    const prior = this.kinematics.get(record.trackId);

    const base: LoomingVector = {
      trackId: record.trackId,
      label: record.label,
      sector: record.spatial.sector,
      previousArea: previous?.areaRatio ?? record.bbox.areaRatio,
      currentArea: current?.areaRatio ?? record.bbox.areaRatio,
      deltaMs: 0,
      expansionRatePerSec: 0,
      smoothedExpansionRate: prior?.smoothedRate ?? 0,
    };
    if (!current || !previous) {
      this.kinematics.set(record.trackId, {
        smoothedRate: 0,
        lastSampleTimestamp: current?.timestamp ?? record.timestamp,
      });
      return { ...base, smoothedExpansionRate: 0 };
    }
    // Already integrated this sample (evaluateFrame called twice for one frame).
    if (prior && prior.lastSampleTimestamp === current.timestamp) return base;

    const deltaMs = current.timestamp - previous.timestamp;
    const priorRate = deltaMs > EMA_RESET_GAP_MS ? 0 : (prior?.smoothedRate ?? 0);
    const { smoothedRate, rawRate } = evaluateLoomingThreat(
      previous.areaRatio,
      current.areaRatio,
      deltaMs,
      priorRate,
    );
    this.kinematics.set(record.trackId, { smoothedRate, lastSampleTimestamp: current.timestamp });
    return { ...base, deltaMs, expansionRatePerSec: rawRate, smoothedExpansionRate: smoothedRate };
  }

  private isSuppressed(decision: LoomingDecision, now: number): boolean {
    const last = this.lastAlert;
    if (!last || now - last.timestamp >= DRISHTI_CONFIG.EMERGENCY.COOLDOWN_MS) return false;
    const freshHazard =
      decision.record.label !== last.hazardClass && decision.record.trackId !== last.trackId;
    return !freshHazard;
  }

  private pruneKinematics(now: number): void {
    const cutoff = now - DRISHTI_CONFIG.VISION.ACTIVE_HORIZON_TTL_MS;
    for (const [id, k] of this.kinematics) {
      if (k.lastSampleTimestamp < cutoff) this.kinematics.delete(id);
    }
  }
}

function severity(d: LoomingDecision): number {
  // Critical proximity outranks any rate; otherwise faster approach wins.
  const critical = d.vector.currentArea > DRISHTI_CONFIG.EMERGENCY.CRITICAL_PROXIMITY_AREA;
  return (critical ? 10 : 0) + d.vector.smoothedExpansionRate;
}
