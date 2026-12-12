import { DRISHTI_CONFIG } from '../../config/constants';
import type {
  DetectedObjectRecord,
  EmergencyHazardState,
  HazardDirection,
  HazardKind,
  HazardTier,
  LoomingVector,
} from '../../contracts';
import type { EgoMotionProvider, WalkingState } from '../sensors/egoMotion';
import {
  DEPTH_HAZARD_KINDS,
  DEPTH_LABELS,
  DEPTH_TRACK_IDS,
  type DepthHazardCandidate,
  type DepthHazardKind,
  type DepthObservation,
  type DepthProvider,
} from '../vision/depth/types';

const CFG = DRISHTI_CONFIG.EMERGENCY;
const DEPTH = DRISHTI_CONFIG.DEPTH;

export const IDLE_HAZARD_STATE: EmergencyHazardState = {
  isHazardActive: false,
  hazardClass: null,
  loomingVector: null,
  alertTimestamp: null,
  isCooldownLocked: false,
  dispatchedWarning: null,
};

// ───────────────────────────── hazard classes ─────────────────────────────

export type HazardClassGroup = 'VEHICLE' | 'ANIMAL' | 'GROUND' | 'OBSTACLE';

const includes = (list: readonly string[], label: string): boolean => list.includes(label);

/** Which hazard group a detector label belongs to, or null if it is never a hazard. */
export function hazardClassGroup(label: string): HazardClassGroup | null {
  if (includes(CFG.VEHICLE_CLASSES, label)) return 'VEHICLE';
  if (includes(CFG.ANIMAL_CLASSES, label)) return 'ANIMAL';
  if (includes(CFG.GROUND_HAZARD_CLASSES, label)) return 'GROUND';
  if (includes(CFG.OBSTACLE_CLASSES, label)) return 'OBSTACLE';
  return null;
}

export function isHazardClass(label: string): boolean {
  return hazardClassGroup(label) !== null;
}

export function isDropOffClass(label: string): boolean {
  return includes(CFG.DROP_OFF_CLASSES, label);
}

const TIER_RANK: Readonly<Record<HazardTier, number>> = { CAUTION: 1, DANGER: 2 };

// ───────────────────────────── pure kinematics ─────────────────────────────

/** One per-frame observation of a track. */
export interface TrackSample {
  /** Epoch ms. */
  t: number;
  /** Normalized box. */
  x: number;
  y: number;
  width: number;
  height: number;
  xCenter: number;
  areaRatio: number;
  confidence: number;
}

/** Ordinary least squares v = a + b·τ. Returns the slope b and the fitted value at τ = 0. */
export function leastSquares(points: ReadonlyArray<{ tau: number; v: number }>): {
  slope: number;
  valueAtZero: number;
} {
  const n = points.length;
  if (n === 0) return { slope: 0, valueAtZero: 0 };
  let st = 0;
  let sv = 0;
  for (const p of points) {
    st += p.tau;
    sv += p.v;
  }
  const mt = st / n;
  const mv = sv / n;
  let num = 0;
  let den = 0;
  for (const p of points) {
    num += (p.tau - mt) * (p.v - mv);
    den += (p.tau - mt) ** 2;
  }
  const slope = den > 0 ? num / den : 0;
  return { slope, valueAtZero: mv - slope * mt };
}

/**
 * The samples a fit may use: newest first backwards, at most TTC_MAX_SAMPLES, no older than
 * TTC_MAX_WINDOW_MS, and stopping at an occlusion gap longer than TTC_MAX_GAP_MS.
 */
/** Median gap between consecutive samples of a track (0 with fewer than two). */
function medianGapMs(samples: readonly Pick<TrackSample, 't'>[]): number {
  const gaps: number[] = [];
  for (let i = Math.max(1, samples.length - 8); i < samples.length; i++) {
    const a = samples[i - 1];
    const b = samples[i];
    if (a && b) gaps.push(b.t - a.t);
  }
  gaps.sort((x, y) => x - y);
  return gaps[Math.floor(gaps.length / 2)] ?? 0;
}

export function fitWindow(samples: readonly TrackSample[]): TrackSample[] {
  const out: TrackSample[] = [];
  const newest = samples.at(-1);
  if (!newest) return out;
  // A gap means occlusion only if it is long for this track's frame rate: at ~1 FPS
  // (software WebGL, CPU fallback) every gap is ~1 s and must not restart the fit.
  const maxGapMs = Math.max(CFG.TTC_MAX_GAP_MS, 2 * medianGapMs(samples));
  for (let i = samples.length - 1; i >= 0 && out.length < CFG.TTC_MAX_SAMPLES; i--) {
    const s = samples[i];
    if (!s) break;
    if (newest.t - s.t > CFG.TTC_MAX_WINDOW_MS) break;
    const later = out[0];
    if (later && later.t - s.t > maxGapMs) break;
    out.unshift(s);
  }
  return out;
}

export interface TtcEstimate {
  /** Seconds to collision; Infinity when not approaching (or growth is within jitter). */
  ttcSec: number;
  /** Fitted relative growth of s = sqrt(area) across the window (0.1 = +10 %). */
  relativeGrowth: number;
  /** (ds/dt) / s in 1/s (= 1 / TTC). */
  scaleRatePerSec: number;
  samples: number;
}

/**
 * True when a track's samples arrive slower than LOW_FPS_SAMPLE_INTERVAL_MS apart on average
 * (≲ 4 FPS). The engine then confirms with fewer frames so its latency in seconds stays close
 * to what it is at normal frame rates.
 */
export function isLowFrameRate(samples: readonly Pick<TrackSample, 't'>[]): boolean {
  const recent = samples.slice(-CFG.PERSISTENCE_WINDOW);
  const first = recent[0];
  const last = recent.at(-1);
  if (!first || !last || recent.length < 2) return false;
  return (last.t - first.t) / (recent.length - 1) > CFG.LOW_FPS_SAMPLE_INTERVAL_MS;
}

/**
 * Time-to-collision from box scale (v2 spec §2.2 item 1): s = sqrt(area), TTC = s / (ds/dt).
 *
 * The least-squares fit is done on u = 1/s, which is exactly linear in time for an object
 * closing at constant speed (u ∝ distance), so TTC = u / (−du/dt) is unbiased; it is the
 * same quantity as s / (ds/dt) because du/dt = −(ds/dt)/s². Growth below MIN_SCALE_GROWTH
 * over the window is treated as jitter (TTC = Infinity).
 */
export function estimateTtc(window: readonly TrackSample[]): TtcEstimate {
  const n = window.length;
  const newest = window.at(-1);
  const oldest = window[0];
  const none: TtcEstimate = { ttcSec: Infinity, relativeGrowth: 0, scaleRatePerSec: 0, samples: n };
  const minSamples = isLowFrameRate(window) ? CFG.TTC_MIN_SAMPLES_LOW_FPS : CFG.TTC_MIN_SAMPLES;
  if (n < minSamples || !newest || !oldest) return none;
  const points = window
    .filter((s) => s.areaRatio > 0)
    .map((s) => ({ tau: (s.t - newest.t) / 1000, v: 1 / Math.sqrt(s.areaRatio) }));
  if (points.length < minSamples) return none;
  const { slope, valueAtZero } = leastSquares(points);
  const spanSec = (newest.t - oldest.t) / 1000;
  if (slope >= 0 || spanSec <= 0) return none;
  if (valueAtZero <= 0) {
    // The fitted line already crossed zero: the object fills the view.
    return { ttcSec: 0, relativeGrowth: Infinity, scaleRatePerSec: Infinity, samples: n };
  }
  const relativeGrowth = (-slope * spanSec) / valueAtZero;
  if (relativeGrowth < CFG.MIN_SCALE_GROWTH) return { ...none, relativeGrowth };
  const ttcSec = valueAtZero / -slope;
  return { ttcSec, relativeGrowth, scaleRatePerSec: 1 / ttcSec, samples: n };
}

/** Horizontal image velocity of the box centre (normalized units / s), or 0 if too few. */
export function estimateLateralVelocity(window: readonly TrackSample[]): number {
  const newest = window.at(-1);
  if (!newest || window.length < CFG.LATERAL_MIN_SAMPLES) return 0;
  return leastSquares(window.map((s) => ({ tau: (s.t - newest.t) / 1000, v: s.xCenter }))).slope;
}

const deg = (d: number): number => (d * Math.PI) / 180;
/** Frame width in metres at 1 m distance: 2·tan(HFOV/2). */
const H_SPAN = 2 * Math.tan(deg(CFG.CAMERA_HFOV_DEG) / 2);
/** Frame height in metres at 1 m distance: 2·tan(VFOV/2). */
const V_SPAN = 2 * Math.tan(deg(CFG.CAMERA_VFOV_DEG) / 2);

/** Monocular distance from box height and a per-class real height prior. */
export function estimateDistanceM(label: string, heightRatio: number): number {
  if (heightRatio <= 0) return Infinity;
  const realHeight = CFG.OBJECT_HEIGHT_M[label] ?? CFG.DEFAULT_OBJECT_HEIGHT_M;
  return realHeight / (V_SPAN * heightRatio);
}

/** Normalized half-width of the walking corridor at distance d (wider when closer). */
export function corridorHalfWidth(distanceM: number): number {
  const raw =
    Number.isFinite(distanceM) && distanceM > 0
      ? CFG.CORRIDOR_HALF_WIDTH_M / (distanceM * H_SPAN)
      : 0;
  return Math.min(CFG.CORRIDOR_MAX_HALF_WIDTH, Math.max(CFG.CORRIDOR_MIN_HALF_WIDTH, raw));
}

// ───────────────────────────── assessment ─────────────────────────────

export type HazardReason = 'APPROACH' | 'LATERAL' | 'OBSTACLE' | 'DROP_OFF';

export interface HazardAssessment {
  trackId: string;
  label: string;
  group: HazardClassGroup;
  /** OBSTACLE when the closing rate is explained by the user's own walking. */
  kind: HazardKind;
  tier: HazardTier | null;
  reason: HazardReason | null;
  /** Scale-based TTC (Infinity when not approaching). */
  ttcSec: number;
  /** TTC actually used for the tier (lateral entry time for crossings). */
  effectiveTtcSec: number;
  distanceM: number;
  closingSpeedMps: number;
  /** Closing speed minus the user's walking speed. */
  objectSpeedMps: number;
  egoSpeedMps: number;
  walkingState: WalkingState;
  inCorridor: boolean;
  /** Seconds until the box enters the corridor (0 = crossing it now), or null. */
  lateralEntrySec: number | null;
  /** World lateral speed with ego-flow removed, m/s (+ = moving right). */
  lateralSpeedMps: number;
  direction: HazardDirection;
  /** Earcon pan, -1 (left) … +1 (right). */
  pan: number;
  /** Distance in walking steps (≥ 1). */
  steps: number;
  meanConfidence: number;
  /** Where distanceM came from: box height + class prior (default) or the depth map. */
  distanceSource?: 'BOX' | 'DEPTH';
}

/** Depth-map distances of one track (metric, from the depth module). */
export interface TrackDepth {
  /** Latest depth distance, metres. */
  distanceM: number;
  /** Recent depth samples, oldest first (t = depth frame epoch ms). */
  samples: ReadonlyArray<{ t: number; distanceM: number }>;
}

/**
 * Closing speed (m/s, > 0 = approaching) from a least-squares fit of depth distance over the
 * TTC window, or null with fewer than DEPTH.TTC_MIN_SAMPLES samples.
 */
export function depthClosingSpeed(samples: TrackDepth['samples']): number | null {
  const newest = samples.at(-1);
  if (!newest) return null;
  const window = samples.filter((s) => newest.t - s.t <= CFG.TTC_MAX_WINDOW_MS);
  if (window.length < DEPTH.TTC_MIN_SAMPLES) return null;
  const { slope } = leastSquares(
    window.map((s) => ({ tau: (s.t - newest.t) / 1000, v: s.distanceM })),
  );
  return -slope;
}

export interface AssessContext {
  walkingState: WalkingState;
  egoSpeedMps: number;
}

/** Pure assessment of one track's recent samples (no persistence, no cooldown). */
export function assessTrack(
  record: DetectedObjectRecord,
  samples: readonly TrackSample[],
  ctx: AssessContext,
  depth: TrackDepth | null = null,
): HazardAssessment | null {
  const group = hazardClassGroup(record.label);
  if (!group) return null;
  const window = fitWindow(samples);
  const newest = window.at(-1);
  if (!newest) return null;

  const v = ctx.walkingState === 'WALKING' ? Math.max(0, ctx.egoSpeedMps) : 0;
  const scaleTtc = estimateTtc(window).ttcSec;
  const useDepth = depth !== null && Number.isFinite(depth.distanceM) && depth.distanceM > 0;
  const distanceM = useDepth ? depth.distanceM : estimateDistanceM(record.label, newest.height);
  let ttcSec = scaleTtc;
  let closingSpeedMps =
    scaleTtc === 0 ? Infinity : Number.isFinite(scaleTtc) ? distanceM / scaleTtc : 0;
  // Spec §2.2.1: where depth is available, TTC = distance / closing speed.
  const depthClosing = useDepth ? depthClosingSpeed(depth.samples) : null;
  if (depthClosing !== null) {
    const approaching = depthClosing >= CFG.MIN_APPROACH_SPEED_MPS;
    closingSpeedMps = approaching ? depthClosing : Math.max(0, depthClosing);
    ttcSec = approaching ? distanceM / depthClosing : Infinity;
  }
  const objectSpeedMps = closingSpeedMps - v;

  // Corridor (projected forward) and lateral motion with the user's own flow removed:
  // walking at v makes a static point drift outward at (x − 0.5)·v / d per second.
  const hw = corridorHalfWidth(distanceM);
  const corridorLeft = 0.5 - hw;
  const corridorRight = 0.5 + hw;
  const left = newest.x;
  const right = newest.x + newest.width;
  const inCorridor = left < corridorRight && right > corridorLeft;
  const d = Number.isFinite(distanceM) ? distanceM : 0;
  const egoFlow = d > 0 ? ((newest.xCenter - 0.5) * v) / d : 0;
  const vxWorldImg = estimateLateralVelocity(window) - egoFlow;
  const lateralSpeedMps = vxWorldImg * d * H_SPAN;

  const movingCapable = group === 'VEHICLE' || group === 'ANIMAL';
  let lateralEntrySec: number | null = null;
  if (
    movingCapable &&
    Math.abs(lateralSpeedMps) >= CFG.LATERAL_MIN_SPEED_MPS &&
    d > 0 &&
    d <= CFG.LATERAL_MAX_DISTANCE_M
  ) {
    let t: number | null = null;
    if (inCorridor) t = 0;
    else if (right <= corridorLeft && vxWorldImg > 0) t = (corridorLeft - right) / vxWorldImg;
    else if (left >= corridorRight && vxWorldImg < 0) t = (left - corridorRight) / -vxWorldImg;
    if (t !== null && t <= CFG.LATERAL_ENTRY_HORIZON_SEC) lateralEntrySec = t;
  }

  const isStatic =
    ctx.walkingState === 'WALKING' &&
    objectSpeedMps <= CFG.EGO_STATIC_MAX_OBJECT_SPEED_MPS &&
    lateralEntrySec === null;

  let kind: HazardKind;
  let tier: HazardTier | null = null;
  let reason: HazardReason | null = null;
  let effectiveTtcSec = ttcSec;

  if (group === 'GROUND' || group === 'OBSTACLE' || isStatic) {
    kind = group === 'GROUND' ? 'GROUND' : 'OBSTACLE';
    const approaching = closingSpeedMps >= CFG.MIN_APPROACH_SPEED_MPS;
    if (inCorridor && approaching) {
      if (isDropOffClass(record.label) && distanceM < CFG.DROP_OFF_DANGER_DISTANCE_M) {
        tier = 'DANGER';
        reason = 'DROP_OFF';
      } else if (distanceM < CFG.OBSTACLE_CAUTION_DISTANCE_M) {
        tier = 'CAUTION';
        reason = 'OBSTACLE';
      }
    }
  } else {
    kind = group === 'ANIMAL' ? 'ANIMAL' : 'VEHICLE';
    effectiveTtcSec = Infinity;
    if (inCorridor && Number.isFinite(ttcSec)) {
      effectiveTtcSec = ttcSec;
      reason = 'APPROACH';
    }
    if (lateralEntrySec !== null && lateralEntrySec < effectiveTtcSec) {
      effectiveTtcSec = lateralEntrySec;
      reason = 'LATERAL';
    }
    if (effectiveTtcSec < CFG.DANGER_TTC_SEC) tier = 'DANGER';
    else if (effectiveTtcSec < CFG.CAUTION_TTC_SEC) tier = 'CAUTION';
    else reason = null;
  }

  const meanConfidence = window.reduce((sum, s) => sum + s.confidence, 0) / window.length;
  if (meanConfidence < CFG.MIN_HAZARD_CONFIDENCE) {
    tier = null;
    reason = null;
  }

  const direction: HazardDirection =
    reason === 'LATERAL'
      ? lateralSpeedMps > 0
        ? 'LEFT'
        : 'RIGHT'
      : record.spatial.sector === 'LEFT'
        ? 'LEFT'
        : record.spatial.sector === 'RIGHT'
          ? 'RIGHT'
          : 'AHEAD';

  return {
    trackId: record.trackId,
    label: record.label,
    group,
    kind,
    tier,
    reason,
    ttcSec,
    effectiveTtcSec,
    distanceM,
    closingSpeedMps,
    objectSpeedMps,
    egoSpeedMps: v,
    walkingState: ctx.walkingState,
    inCorridor,
    lateralEntrySec,
    lateralSpeedMps,
    direction,
    pan: panFor(direction, newest.xCenter),
    steps: Number.isFinite(distanceM)
      ? Math.max(1, Math.round(distanceM / CFG.EGO_STEP_LENGTH_M))
      : 1,
    meanConfidence,
    distanceSource: useDepth ? 'DEPTH' : 'BOX',
  };
}

// ───────────────────────────── depth candidates ─────────────────────────────

const sectorOf = (xCenter: number): 'LEFT' | 'CENTER' | 'RIGHT' =>
  xCenter < DRISHTI_CONFIG.VISION.SECTOR_LEFT_BOUNDARY
    ? 'LEFT'
    : xCenter > DRISHTI_CONFIG.VISION.SECTOR_RIGHT_BOUNDARY
      ? 'RIGHT'
      : 'CENTER';

/** A depth-map hazard as a pseudo detection record (stable track ID per kind). */
export function depthCandidateRecord(
  candidate: DepthHazardCandidate,
  timestamp: number,
): DetectedObjectRecord {
  const r = candidate.region;
  const xCenter = r.x + r.width / 2;
  return {
    trackId: DEPTH_TRACK_IDS[candidate.kind],
    label: DEPTH_LABELS[candidate.kind],
    confidence: candidate.confidence,
    bbox: {
      x: r.x,
      y: r.y,
      width: r.width,
      height: r.height,
      xCenter,
      yCenter: r.y + r.height / 2,
      areaRatio: r.width * r.height,
    },
    spatial: { sector: sectorOf(xCenter), proximity: 'CLOSE', confidence: candidate.confidence },
    timestamp,
  };
}

/**
 * Tier of a depth-map hazard (no kinematics: the depth module gives a distance, and the
 * hazard is static). Only alerts while the user is WALKING: a static hazard is no danger to
 * someone standing still, and without motion sensors (laptops, UNKNOWN) a seated user facing
 * the camera produced false "drop-off" alarms.
 *   DROP_OFF     DANGER < 1.5 m (spec), CAUTION < DROP_CAUTION_DISTANCE_M
 *   HEAD_HEIGHT  DANGER < HEAD_DANGER_DISTANCE_M, CAUTION < OBSTACLE_RANGE_M
 *   OBSTACLE     CAUTION < OBSTACLE_RANGE_M
 */
export function assessDepthCandidate(
  candidate: DepthHazardCandidate,
  timestamp: number,
  ctx: AssessContext,
): HazardAssessment {
  const record = depthCandidateRecord(candidate, timestamp);
  const d = candidate.distanceM;
  let tier: HazardTier | null = null;
  let reason: HazardReason | null;
  if (candidate.kind === 'DROP_OFF') {
    reason = 'DROP_OFF';
    if (d < CFG.DROP_OFF_DANGER_DISTANCE_M) tier = 'DANGER';
    else if (d < DEPTH.DROP_CAUTION_DISTANCE_M) tier = 'CAUTION';
  } else {
    reason = 'OBSTACLE';
    if (candidate.kind === 'HEAD_HEIGHT' && d < DEPTH.HEAD_DANGER_DISTANCE_M) tier = 'DANGER';
    else if (d < DEPTH.OBSTACLE_RANGE_M) tier = 'CAUTION';
  }
  if (
    ctx.walkingState !== 'WALKING' ||
    candidate.confidence < DEPTH.MIN_CANDIDATE_CONFIDENCE ||
    !(d > 0)
  ) {
    tier = null;
  }
  if (tier === null) reason = null;
  const direction: HazardDirection =
    record.spatial.sector === 'LEFT'
      ? 'LEFT'
      : record.spatial.sector === 'RIGHT'
        ? 'RIGHT'
        : 'AHEAD';
  const v = ctx.walkingState === 'WALKING' ? Math.max(0, ctx.egoSpeedMps) : 0;
  return {
    trackId: record.trackId,
    label: record.label,
    group: candidate.kind === 'DROP_OFF' ? 'GROUND' : 'OBSTACLE',
    kind: candidate.kind === 'DROP_OFF' ? 'GROUND' : 'OBSTACLE',
    tier,
    reason,
    ttcSec: v > 0 ? d / v : Infinity,
    effectiveTtcSec: v > 0 ? d / v : Infinity,
    distanceM: d,
    closingSpeedMps: v,
    objectSpeedMps: 0,
    egoSpeedMps: v,
    walkingState: ctx.walkingState,
    inCorridor: true,
    lateralEntrySec: null,
    lateralSpeedMps: 0,
    direction,
    pan: panFor(direction, record.bbox.xCenter),
    steps: Math.max(1, Math.round(d / CFG.EGO_STEP_LENGTH_M)),
    meanConfidence: candidate.confidence,
    distanceSource: 'DEPTH',
  };
}

export function panFor(direction: HazardDirection, xCenter: number): number {
  if (direction === 'LEFT') return -CFG.PAN_SIDE;
  if (direction === 'RIGHT') return CFG.PAN_SIDE;
  const p = (xCenter - 0.5) * 2;
  return Math.min(CFG.PAN_AHEAD_MAX, Math.max(-CFG.PAN_AHEAD_MAX, p));
}

// ───────────────────────────── engine ─────────────────────────────

export type FiringAssessment = HazardAssessment & { tier: HazardTier };

export interface HazardDecision {
  record: DetectedObjectRecord;
  assessment: FiringAssessment;
  /** Legacy looming vector (UI highlights the track via `trackId`). */
  vector: LoomingVector;
}

interface TrackMemory {
  samples: TrackSample[];
  /** Condition results for the last PERSISTENCE_WINDOW frames (newest last). */
  persistence: boolean[];
  lastEvaluatedAt: number;
  lastSeenAt: number;
  assessment: HazardAssessment | null;
  lastFiredAt: number | null;
  lastFiredTier: HazardTier | null;
  /** Depth distances of this track (one per depth frame). */
  depthSamples: Array<{ t: number; distanceM: number }>;
  depthSampledAt: number;
}

export interface HazardEngineOptions {
  ego?: EgoMotionProvider;
  /** Monocular depth (optional): metric distances + drop-off / obstacle candidates. */
  depth?: DepthProvider | null;
}

const UNKNOWN_EGO: EgoMotionProvider = {
  getWalkingState: () => 'UNKNOWN',
  getSpeedMps: () => 0,
};

/**
 * v2 hazard engine (spec §2.2, Phase 0). Per frame and per track:
 *   1. TTC from a least-squares fit of box scale over the last ≤ 8 samples
 *   2. ego-motion gate: closing explained by the user's walking → static OBSTACLE
 *   3. walking corridor + lateral entry (crossing from the left / right within 3 s)
 *   4. tiers: DANGER TTC < 2 s (or drop-off < 1.5 m); CAUTION TTC 2–4 s or obstacle < 2 m
 *   5. persistence: the condition must hold in ≥ 3 of the last 4 frames of the same track
 *   6. cooldown per track ID (3 s): a label change on the same track never re-fires; within
 *      3 s of any alert, a different track fires only with strictly higher severity
 */
export class HazardEngine {
  private ego: EgoMotionProvider;
  private depth: DepthProvider | null;
  private readonly tracks = new Map<string, TrackMemory>();
  /** Depth pseudo-tracks: persistence counts depth frames, not detector frames. */
  private readonly depthTracks = new Map<DepthHazardKind, TrackMemory>();
  private lastDepthAt = Number.NEGATIVE_INFINITY;
  private depthCandidates = new Map<DepthHazardKind, DetectedObjectRecord>();
  private lastAlert: { timestamp: number; trackId: string; tier: HazardTier } | null = null;
  private hazard: EmergencyHazardState = IDLE_HAZARD_STATE;

  constructor(options: HazardEngineOptions = {}) {
    this.ego = options.ego ?? UNKNOWN_EGO;
    this.depth = options.depth ?? null;
  }

  setEgoMotion(ego: EgoMotionProvider): void {
    this.ego = ego;
  }

  /** Attaches (or with null, detaches) the depth module. */
  setDepthProvider(depth: DepthProvider | null): void {
    this.depth = depth;
    if (!depth) this.clearDepth();
  }

  /**
   * Integrates one frame of tracked records and returns the alert to fire now, if any.
   * Idempotent per (track, timestamp): evaluating the same frame twice changes nothing.
   */
  evaluateFrame(records: readonly DetectedObjectRecord[], now: number): HazardDecision | null {
    const ctx: AssessContext = {
      walkingState: this.ego.getWalkingState(now),
      egoSpeedMps: this.ego.getSpeedMps(now),
    };
    let best: HazardDecision | null = null;
    const depth = this.freshDepth(now);

    for (const record of records) {
      if (!isHazardClass(record.label)) continue;
      const mem = this.observe(record);
      if (depth) this.sampleDepth(mem, record, depth);
      if (mem.lastEvaluatedAt === record.timestamp) {
        // Already evaluated this frame; reuse the result.
      } else {
        mem.lastEvaluatedAt = record.timestamp;
        mem.assessment = assessTrack(record, mem.samples, ctx, trackDepth(mem, now));
        mem.persistence.push(mem.assessment?.tier != null);
        if (mem.persistence.length > CFG.PERSISTENCE_WINDOW) mem.persistence.shift();
      }
      const a = mem.assessment;
      if (!a?.tier) continue;
      const lowFps = isLowFrameRate(mem.samples);
      const recent = lowFps
        ? mem.persistence.slice(-CFG.PERSISTENCE_WINDOW_LOW_FPS)
        : mem.persistence;
      const required = lowFps ? CFG.PERSISTENCE_REQUIRED_LOW_FPS : CFG.PERSISTENCE_REQUIRED;
      if (recent.filter(Boolean).length < required) continue;
      const candidate = this.toDecision(record, a as FiringAssessment, mem);
      if (!best || outranks(candidate.assessment, best.assessment)) best = candidate;
    }

    for (const candidate of this.evaluateDepth(depth, ctx)) {
      if (!best || outranks(candidate.assessment, best.assessment)) best = candidate;
    }

    this.prune(now);
    if (!best || this.isSuppressed(best, now)) return null;
    return best;
  }

  /** Latest assessment of a track (for the HUD / debugging). */
  getAssessment(trackId: string): HazardAssessment | null {
    const depthKind = DEPTH_HAZARD_KINDS.find((k) => DEPTH_TRACK_IDS[k] === trackId);
    if (depthKind) return this.depthTracks.get(depthKind)?.assessment ?? null;
    return this.tracks.get(trackId)?.assessment ?? null;
  }

  /**
   * Evaluator path: builds a firing decision for a real detected record regardless of its
   * kinematics (so the HUD highlights the actual box). Does not check cooldown.
   */
  forceDecision(record: DetectedObjectRecord, tier: HazardTier = 'DANGER'): HazardDecision {
    const mem = this.observe(record);
    const ctx: AssessContext = { walkingState: 'UNKNOWN', egoSpeedMps: 0 };
    const base = assessTrack(record, mem.samples, ctx);
    const direction: HazardDirection =
      record.spatial.sector === 'LEFT'
        ? 'LEFT'
        : record.spatial.sector === 'RIGHT'
          ? 'RIGHT'
          : 'AHEAD';
    const distanceM = estimateDistanceM(record.label, record.bbox.height);
    const assessment: FiringAssessment = {
      ...(base ?? {
        trackId: record.trackId,
        label: record.label,
        group: 'VEHICLE',
        reason: null,
        ttcSec: Infinity,
        effectiveTtcSec: Infinity,
        distanceM,
        closingSpeedMps: 0,
        objectSpeedMps: 0,
        egoSpeedMps: 0,
        walkingState: 'UNKNOWN',
        inCorridor: true,
        lateralEntrySec: null,
        lateralSpeedMps: 0,
        steps: Math.max(1, Math.round(distanceM / CFG.EGO_STEP_LENGTH_M)),
        meanConfidence: record.confidence,
      }),
      kind: 'VEHICLE',
      tier,
      direction,
      pan: panFor(direction, record.bbox.xCenter),
    };
    return this.toDecision(record, assessment, mem);
  }

  /** Engages the per-track cooldown for a dispatched alert and returns the hazard state. */
  latch(decision: HazardDecision, warning: string, now: number): EmergencyHazardState {
    const { assessment: a, record } = decision;
    const mem = this.tracks.get(record.trackId) ?? this.depthTrackById(record.trackId) ?? undefined;
    if (mem) {
      mem.lastFiredAt = now;
      mem.lastFiredTier = a.tier;
    }
    this.lastAlert = { timestamp: now, trackId: record.trackId, tier: a.tier };
    this.hazard = {
      isHazardActive: true,
      hazardClass: record.label,
      loomingVector: decision.vector,
      alertTimestamp: now,
      isCooldownLocked: true,
      dispatchedWarning: warning,
      tier: a.tier,
      kind: a.kind,
      direction: a.direction,
      pan: a.pan,
      ttcSec: Number.isFinite(a.effectiveTtcSec) ? a.effectiveTtcSec : null,
      distanceM: Number.isFinite(a.distanceM) ? a.distanceM : null,
    };
    return this.hazard;
  }

  /** Hazard state as of `now`: active and cooldown-locked for 3,000 ms after an alert. */
  getState(now: number): EmergencyHazardState {
    const ts = this.hazard.alertTimestamp;
    if (ts === null) return this.hazard;
    const locked = now - ts < CFG.COOLDOWN_MS;
    if (locked === this.hazard.isCooldownLocked) return this.hazard;
    this.hazard = { ...this.hazard, isCooldownLocked: locked, isHazardActive: locked };
    return this.hazard;
  }

  /** True within 3 s of any alert. */
  isCooldownActive(now: number): boolean {
    return this.lastAlert !== null && now - this.lastAlert.timestamp < CFG.COOLDOWN_MS;
  }

  /** Forget all tracks and latches (privacy curtain, camera restart). */
  reset(): void {
    this.tracks.clear();
    this.clearDepth();
    this.lastAlert = null;
    this.hazard = IDLE_HAZARD_STATE;
  }

  // ───────────────────────────── internals ─────────────────────────────

  private observe(record: DetectedObjectRecord): TrackMemory {
    let mem = this.tracks.get(record.trackId);
    if (!mem) {
      mem = newTrackMemory(record.timestamp);
      this.tracks.set(record.trackId, mem);
    }
    const last = mem.samples.at(-1);
    if (!last || last.t < record.timestamp) {
      const b = record.bbox;
      mem.samples.push({
        t: record.timestamp,
        x: b.x,
        y: b.y,
        width: b.width,
        height: b.height,
        xCenter: b.xCenter,
        areaRatio: b.areaRatio,
        confidence: record.confidence,
      });
      if (mem.samples.length > CFG.TTC_MAX_SAMPLES * 2) mem.samples.shift();
      mem.lastSeenAt = record.timestamp;
    }
    return mem;
  }

  private toDecision(
    record: DetectedObjectRecord,
    assessment: FiringAssessment,
    mem: TrackMemory,
  ): HazardDecision {
    const current = mem.samples.at(-1);
    const previous = mem.samples.at(-2);
    const currentArea = current?.areaRatio ?? record.bbox.areaRatio;
    const previousArea = previous?.areaRatio ?? currentArea;
    const deltaMs = current && previous ? current.t - previous.t : 0;
    const rate = deltaMs > 0 ? (currentArea - previousArea) / (deltaMs / 1000) : 0;
    const smoothed =
      Number.isFinite(assessment.ttcSec) && assessment.ttcSec > 0
        ? (2 * currentArea) / assessment.ttcSec
        : 0;
    return {
      record,
      assessment,
      vector: {
        trackId: record.trackId,
        label: record.label,
        sector: record.spatial.sector,
        previousArea,
        currentArea,
        deltaMs,
        expansionRatePerSec: rate,
        smoothedExpansionRate: smoothed,
      },
    };
  }

  /** The depth observation to use now, or null if there is none or it is stale. */
  private freshDepth(now: number): DepthObservation | null {
    const obs = this.depth?.getObservation(now) ?? null;
    if (!obs || now - obs.timestamp > DEPTH.OBSERVATION_MAX_AGE_MS) return null;
    return obs;
  }

  /** One depth distance per track per depth frame (refines distance and TTC). */
  private sampleDepth(mem: TrackMemory, record: DetectedObjectRecord, obs: DepthObservation): void {
    if (mem.depthSampledAt === obs.timestamp) return;
    mem.depthSampledAt = obs.timestamp;
    const d = obs.distanceInBox(record.bbox);
    if (d === null || !Number.isFinite(d) || d <= 0) return;
    mem.depthSamples.push({ t: obs.timestamp, distanceM: d });
    if (mem.depthSamples.length > CFG.TTC_MAX_SAMPLES) mem.depthSamples.shift();
  }

  /**
   * Depth candidates are evaluated once per depth frame (persistence: DEPTH.PERSISTENCE_*
   * depth frames); between depth frames the last result stands while it is fresh.
   */
  private evaluateDepth(obs: DepthObservation | null, ctx: AssessContext): HazardDecision[] {
    if (!obs) {
      this.depthCandidates.clear();
      return [];
    }
    if (obs.timestamp !== this.lastDepthAt) {
      this.lastDepthAt = obs.timestamp;
      this.depthCandidates.clear();
      for (const kind of DEPTH_HAZARD_KINDS) {
        const candidate = obs.candidates.find((c) => c.kind === kind);
        let mem = this.depthTracks.get(kind);
        if (!candidate) {
          if (mem) {
            mem.assessment = null;
            pushPersistence(mem, false, DEPTH.PERSISTENCE_WINDOW);
          }
          continue;
        }
        if (!mem) {
          mem = newTrackMemory(obs.timestamp);
          this.depthTracks.set(kind, mem);
        }
        mem.lastSeenAt = obs.timestamp;
        mem.lastEvaluatedAt = obs.timestamp;
        mem.assessment = assessDepthCandidate(candidate, obs.timestamp, ctx);
        pushPersistence(mem, mem.assessment.tier !== null, DEPTH.PERSISTENCE_WINDOW);
        this.depthCandidates.set(kind, depthCandidateRecord(candidate, obs.timestamp));
      }
    }
    const out: HazardDecision[] = [];
    for (const [kind, record] of this.depthCandidates) {
      const mem = this.depthTracks.get(kind);
      const a = mem?.assessment;
      if (!mem || !a?.tier) continue;
      if (mem.persistence.filter(Boolean).length < DEPTH.PERSISTENCE_REQUIRED) continue;
      out.push(this.toDecision(record, a as FiringAssessment, mem));
    }
    return out;
  }

  private depthTrackById(trackId: string): TrackMemory | null {
    const kind = DEPTH_HAZARD_KINDS.find((k) => DEPTH_TRACK_IDS[k] === trackId);
    return kind ? (this.depthTracks.get(kind) ?? null) : null;
  }

  private clearDepth(): void {
    this.depthTracks.clear();
    this.depthCandidates.clear();
    this.lastDepthAt = Number.NEGATIVE_INFINITY;
  }

  private isSuppressed(decision: HazardDecision, now: number): boolean {
    const { trackId } = decision.record;
    const rank = TIER_RANK[decision.assessment.tier];
    const mem = this.tracks.get(trackId) ?? this.depthTrackById(trackId);
    if (
      mem?.lastFiredAt != null &&
      mem.lastFiredTier !== null &&
      now - mem.lastFiredAt < CFG.COOLDOWN_MS &&
      rank <= TIER_RANK[mem.lastFiredTier]
    ) {
      return true; // same track (whatever its label now): only an escalation may re-fire
    }
    const last = this.lastAlert;
    return (
      last !== null &&
      last.trackId !== trackId &&
      now - last.timestamp < CFG.COOLDOWN_MS &&
      rank <= TIER_RANK[last.tier]
    );
  }

  private prune(now: number): void {
    const cutoff = now - DRISHTI_CONFIG.VISION.DECAY_HORIZON_TTL_MS;
    for (const [id, mem] of this.tracks) {
      if (mem.lastSeenAt < cutoff) this.tracks.delete(id);
    }
  }
}

function newTrackMemory(t: number): TrackMemory {
  return {
    samples: [],
    persistence: [],
    lastEvaluatedAt: -Infinity,
    lastSeenAt: t,
    assessment: null,
    lastFiredAt: null,
    lastFiredTier: null,
    depthSamples: [],
    depthSampledAt: Number.NEGATIVE_INFINITY,
  };
}

function pushPersistence(mem: TrackMemory, held: boolean, window: number): void {
  mem.persistence.push(held);
  if (mem.persistence.length > window) mem.persistence.shift();
}

/** The track's depth distances, if its latest depth sample is still fresh. */
function trackDepth(mem: TrackMemory, now: number): TrackDepth | null {
  const last = mem.depthSamples.at(-1);
  if (!last || now - last.t > DEPTH.OBSERVATION_MAX_AGE_MS) return null;
  return { distanceM: last.distanceM, samples: mem.depthSamples };
}

function outranks(a: FiringAssessment, b: FiringAssessment): boolean {
  if (TIER_RANK[a.tier] !== TIER_RANK[b.tier]) return TIER_RANK[a.tier] > TIER_RANK[b.tier];
  return (
    a.effectiveTtcSec < b.effectiveTtcSec ||
    (a.effectiveTtcSec === b.effectiveTtcSec && a.distanceM < b.distanceM)
  );
}
