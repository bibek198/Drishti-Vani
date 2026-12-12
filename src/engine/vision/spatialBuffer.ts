import { DRISHTI_CONFIG } from '../../config/constants';
import type {
  DetectedObjectRecord,
  NormalizedBoundingBox,
  SpatialRingBufferState,
} from '../../contracts';
import { normalizeLabel } from './labels';
import {
  calculateSectorWithHysteresis,
  centroidDistance,
  classifyProximity,
  normalizeBoundingBox,
} from './spatialMath';

/** Detector-agnostic raw detection in pixel space (COCO-SSD `DetectedObject` shape). */
export interface RawDetection {
  bbox: [number, number, number, number];
  class: string;
  score: number;
}

/** One sample per frame, kept for time-to-collision and lateral-motion analysis. */
export interface AreaSample {
  areaRatio: number;
  timestamp: number;
  /** Box geometry at this sample (additive; present for samples from the tracker). */
  xCenter?: number;
  yCenter?: number;
  width?: number;
  height?: number;
  confidence?: number;
}

export type MemoryHorizon = 'ACTIVE' | 'DECAY';

export interface RecallResult {
  record: DetectedObjectRecord;
  horizon: MemoryHorizon;
  /** Milliseconds since the object was last seen. */
  ageMs: number;
}

interface LabelVote {
  label: string;
  score: number;
}

interface TrackState {
  record: DetectedObjectRecord;
  firstSeen: number;
  history: AreaSample[];
  labels: LabelVote[];
  /** Constant-velocity model: centroid velocity in normalized units per ms. */
  vx: number;
  vy: number;
}

const MAX_AREA_HISTORY = 8;
/** Majority vote over this many recent labels. */
const LABEL_VOTE_WINDOW = 10;
/** A detection whose IoU with the predicted box reaches this is a match candidate. */
const MIN_MATCH_IOU = 0.2;
/** Velocity EMA weight for the newest observation. */
const VELOCITY_ALPHA = 0.5;
/** Never extrapolate the motion model further than this (occlusion). */
const MAX_PREDICTION_MS = 1000;
/** Small cost penalty for a label change, so same-class pairs win ties. */
const LABEL_CHANGE_PENALTY = 0.1;

/** Intersection-over-union of two normalized boxes. */
export function boxIoU(
  a: Pick<NormalizedBoundingBox, 'x' | 'y' | 'width' | 'height'>,
  b: Pick<NormalizedBoundingBox, 'x' | 'y' | 'width' | 'height'>,
): number {
  const ix = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  const inter = ix * iy;
  const union = a.width * a.height + b.width * b.height - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * Score-weighted majority label. Ties keep the incumbent (the track's current label) for
 * stability, otherwise the most recent label wins.
 */
export function majorityLabel(votes: readonly LabelVote[], incumbent?: string): string {
  const totals = new Map<string, number>();
  for (const v of votes) totals.set(v.label, (totals.get(v.label) ?? 0) + v.score);
  let best =
    incumbent !== undefined && totals.has(incumbent) ? incumbent : (votes.at(-1)?.label ?? '');
  let bestScore = totals.get(best) ?? 0;
  for (const [label, score] of totals) {
    if (score > bestScore + 1e-9) {
      best = label;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Dual-horizon spatial memory.
 *  - Active horizon: last seen ≤ 3,000 ms ago (what is in view now).
 *  - Decay horizon: 3,000–8,000 ms (temporal recall: "bottle was on your right 4 s ago").
 *  - Tracks older than 8,000 ms are evicted.
 *
 * Association is class-agnostic (ByteTrack-style): each active track's box is predicted
 * forward with a constant-velocity model, and a detection may continue a track if its IoU
 * with the prediction is ≥ 0.2 or its centroid is within 0.15 of the predicted centroid.
 * Pairs are matched greedily by cost (1 − IoU + normalized distance, plus a small penalty
 * for a label change). The track's label is a score-weighted majority vote over its recent
 * labels, so COCO-SSD's car ↔ truck ↔ bus flicker keeps one track ID and one stable label.
 */
export class SpatialRingBuffer {
  private readonly tracks = new Map<string, TrackState>();
  private trackCounter = 0;
  private lastFrameTimestamp = 0;
  private sceneLuminance = 255;
  private minScore: number = DRISHTI_CONFIG.VISION.MIN_DETECTION_CONFIDENCE;

  /** Ingest score floor; the runtime sets it per detector (VISION.DETECTOR_THRESHOLDS). */
  setMinDetectionConfidence(score: number): void {
    if (Number.isFinite(score)) this.minScore = Math.min(1, Math.max(0, score));
  }

  /** Integrates one frame of detections; returns this frame's tracked records. */
  ingestFrame(
    detections: readonly RawDetection[],
    frameWidth: number,
    frameHeight: number,
    timestamp: number,
  ): DetectedObjectRecord[] {
    this.lastFrameTimestamp = timestamp;
    this.evictExpired(timestamp);

    const minScore = this.minScore;
    // One label space for the whole app: COCO-SSD and YOLO names become canonical here
    // (vision/labels.ts), so tracking, hazards, memory and queries never see detector names.
    const candidates = detections
      .filter((d) => d.score >= minScore)
      .map((d) => ({
        raw: { ...d, class: normalizeLabel(d.class) },
        bbox: normalizeBoundingBox(d.bbox, frameWidth, frameHeight),
      }));

    // Only tracks still in the active horizon are eligible to be continued.
    const activeCutoff = timestamp - DRISHTI_CONFIG.VISION.ACTIVE_HORIZON_TTL_MS;
    const eligible = [...this.tracks.entries()].filter(
      ([, t]) => t.record.timestamp >= activeCutoff && t.record.timestamp < timestamp,
    );

    const maxDistance = DRISHTI_CONFIG.VISION.TRACK_MATCH_MAX_DISTANCE;
    const pairs: Array<{ di: number; trackId: string; cost: number }> = [];
    candidates.forEach((c, di) => {
      for (const [trackId, track] of eligible) {
        const predicted = predictBox(track, timestamp);
        const iou = boxIoU(c.bbox, predicted);
        const distance = centroidDistance(c.bbox, predicted);
        if (iou < MIN_MATCH_IOU && distance > maxDistance) continue;
        const penalty = track.record.label === c.raw.class ? 0 : LABEL_CHANGE_PENALTY;
        pairs.push({ di, trackId, cost: 1 - iou + distance / maxDistance + penalty });
      }
    });
    pairs.sort((a, b) => a.cost - b.cost);

    const assignedDetections = new Map<number, string>();
    const claimedTracks = new Set<string>();
    for (const { di, trackId } of pairs) {
      if (assignedDetections.has(di) || claimedTracks.has(trackId)) continue;
      assignedDetections.set(di, trackId);
      claimedTracks.add(trackId);
    }

    return candidates.map((c, di) => {
      const existingId = assignedDetections.get(di);
      const existing = existingId !== undefined ? this.tracks.get(existingId) : undefined;
      const trackId = existing ? existing.record.trackId : this.nextTrackId(c.raw.class);

      const labels = existing ? existing.labels : [];
      labels.push({ label: c.raw.class, score: c.raw.score });
      if (labels.length > LABEL_VOTE_WINDOW) labels.shift();

      let vx = 0;
      let vy = 0;
      if (existing) {
        const dt = timestamp - existing.record.timestamp;
        if (dt > 0) {
          const ox = (c.bbox.xCenter - existing.record.bbox.xCenter) / dt;
          const oy = (c.bbox.yCenter - existing.record.bbox.yCenter) / dt;
          vx = VELOCITY_ALPHA * ox + (1 - VELOCITY_ALPHA) * existing.vx;
          vy = VELOCITY_ALPHA * oy + (1 - VELOCITY_ALPHA) * existing.vy;
        }
      }

      const record: DetectedObjectRecord = {
        trackId,
        label: majorityLabel(labels, existing?.record.label),
        confidence: c.raw.score,
        bbox: c.bbox,
        spatial: {
          sector: calculateSectorWithHysteresis(c.bbox.xCenter, existing?.record.spatial.sector),
          proximity: classifyProximity(c.bbox.areaRatio),
          confidence: c.raw.score,
        },
        timestamp,
      };
      const history = existing ? existing.history : [];
      history.push({
        areaRatio: c.bbox.areaRatio,
        timestamp,
        xCenter: c.bbox.xCenter,
        yCenter: c.bbox.yCenter,
        width: c.bbox.width,
        height: c.bbox.height,
        confidence: c.raw.score,
      });
      if (history.length > MAX_AREA_HISTORY) history.shift();
      this.tracks.set(trackId, {
        record,
        firstSeen: existing?.firstSeen ?? timestamp,
        history,
        labels,
        vx,
        vy,
      });
      return record;
    });
  }

  getActive(now: number = this.lastFrameTimestamp): DetectedObjectRecord[] {
    return this.collect(now, 0, DRISHTI_CONFIG.VISION.ACTIVE_HORIZON_TTL_MS);
  }

  getDecay(now: number = this.lastFrameTimestamp): DetectedObjectRecord[] {
    return this.collect(
      now,
      DRISHTI_CONFIG.VISION.ACTIVE_HORIZON_TTL_MS,
      DRISHTI_CONFIG.VISION.DECAY_HORIZON_TTL_MS,
    );
  }

  /**
   * Finds the best match for a label: active horizon first (closest / most confident),
   * then the most recently seen instance in the decay horizon.
   */
  findByLabel(label: string, now: number = this.lastFrameTimestamp): RecallResult | null {
    const target = normalizeLabel(label);
    const active = this.getActive(now).filter((r) => r.label === target);
    if (active.length > 0) {
      const best = active.reduce((a, b) =>
        b.bbox.areaRatio * b.confidence > a.bbox.areaRatio * a.confidence ? b : a,
      );
      return { record: best, horizon: 'ACTIVE', ageMs: now - best.timestamp };
    }
    const decayed = this.getDecay(now).filter((r) => r.label === target);
    if (decayed.length > 0) {
      const latest = decayed.reduce((a, b) => (b.timestamp > a.timestamp ? b : a));
      return { record: latest, horizon: 'DECAY', ageMs: now - latest.timestamp };
    }
    return null;
  }

  /** Per-track samples (oldest first) for the hazard engine. */
  getAreaHistory(trackId: string): readonly AreaSample[] {
    return this.tracks.get(trackId)?.history ?? [];
  }

  setSceneLuminance(luminance: number): void {
    this.sceneLuminance = luminance;
  }

  isLowLight(): boolean {
    return this.sceneLuminance < DRISHTI_CONFIG.VISION.LUMINANCE_LOW_THRESHOLD;
  }

  snapshot(now: number = this.lastFrameTimestamp): SpatialRingBufferState {
    return {
      activeTracks: new Map(this.getActive(now).map((r) => [r.trackId, r])),
      decayTracks: new Map(this.getDecay(now).map((r) => [r.trackId, r])),
      lastFrameTimestamp: this.lastFrameTimestamp,
      sceneLuminance: this.sceneLuminance,
      isLowLight: this.isLowLight(),
    };
  }

  get size(): number {
    return this.tracks.size;
  }

  clear(): void {
    this.tracks.clear();
  }

  private collect(now: number, minAgeExclusive: number, maxAge: number): DetectedObjectRecord[] {
    const out: DetectedObjectRecord[] = [];
    for (const { record } of this.tracks.values()) {
      const age = now - record.timestamp;
      const inWindow =
        minAgeExclusive === 0 ? age <= maxAge : age > minAgeExclusive && age <= maxAge;
      if (inWindow) out.push(record);
    }
    return out;
  }

  private evictExpired(now: number): void {
    const cutoff = now - DRISHTI_CONFIG.VISION.DECAY_HORIZON_TTL_MS;
    for (const [id, track] of this.tracks) {
      if (track.record.timestamp < cutoff) this.tracks.delete(id);
    }
  }

  private nextTrackId(label: string): string {
    this.trackCounter += 1;
    return `${label.replace(/\s+/gu, '_')}-${this.trackCounter}`;
  }
}

/** Constant-velocity prediction of a track's box at `timestamp` (size held constant). */
function predictBox(track: TrackState, timestamp: number): NormalizedBoundingBox {
  const box = track.record.bbox;
  const dt = Math.min(Math.max(0, timestamp - track.record.timestamp), MAX_PREDICTION_MS);
  const dx = track.vx * dt;
  const dy = track.vy * dt;
  return {
    ...box,
    x: box.x + dx,
    y: box.y + dy,
    xCenter: box.xCenter + dx,
    yCenter: box.yCenter + dy,
  };
}
