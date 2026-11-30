import { DRISHTI_CONFIG } from '../../config/constants';
import type { DetectedObjectRecord, SpatialRingBufferState } from '../../contracts';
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

/** One area sample per frame, kept for looming (expansion-rate) analysis. */
export interface AreaSample {
  areaRatio: number;
  timestamp: number;
}

export type MemoryHorizon = 'ACTIVE' | 'DECAY';

export interface RecallResult {
  record: DetectedObjectRecord;
  horizon: MemoryHorizon;
  /** Milliseconds since the object was last seen. */
  ageMs: number;
}

interface TrackState {
  record: DetectedObjectRecord;
  firstSeen: number;
  history: AreaSample[];
}

const MAX_AREA_HISTORY = 8;

/**
 * Dual-horizon spatial memory.
 *  - Active horizon: last seen ≤ 3,000 ms ago (what is in view now).
 *  - Decay horizon: 3,000–8,000 ms (temporal recall: "bottle was on your right 4 s ago").
 *  - Tracks older than 8,000 ms are evicted.
 * Detections are associated to tracks by greedy Euclidean centroid matching (d ≤ 0.15,
 * same label), which keeps two bottles on a table as two stable tracks.
 */
export class SpatialRingBuffer {
  private readonly tracks = new Map<string, TrackState>();
  private trackCounter = 0;
  private lastFrameTimestamp = 0;
  private sceneLuminance = 255;

  /** Integrates one frame of detections; returns this frame's tracked records. */
  ingestFrame(
    detections: readonly RawDetection[],
    frameWidth: number,
    frameHeight: number,
    timestamp: number,
  ): DetectedObjectRecord[] {
    this.lastFrameTimestamp = timestamp;
    this.evictExpired(timestamp);

    const minScore = DRISHTI_CONFIG.VISION.MIN_DETECTION_CONFIDENCE;
    const candidates = detections
      .filter((d) => d.score >= minScore)
      .map((d) => ({ raw: d, bbox: normalizeBoundingBox(d.bbox, frameWidth, frameHeight) }));

    // Only tracks still in the active horizon are eligible to be continued.
    const activeCutoff = timestamp - DRISHTI_CONFIG.VISION.ACTIVE_HORIZON_TTL_MS;
    const eligible = [...this.tracks.entries()].filter(
      ([, t]) => t.record.timestamp >= activeCutoff && t.record.timestamp < timestamp,
    );

    // Greedy global matching: shortest same-label distances first.
    const pairs: Array<{ di: number; trackId: string; distance: number }> = [];
    candidates.forEach((c, di) => {
      for (const [trackId, track] of eligible) {
        if (track.record.label !== c.raw.class) continue;
        const distance = centroidDistance(c.bbox, track.record.bbox);
        if (distance <= DRISHTI_CONFIG.VISION.TRACK_MATCH_MAX_DISTANCE) {
          pairs.push({ di, trackId, distance });
        }
      }
    });
    pairs.sort((a, b) => a.distance - b.distance);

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
      const record: DetectedObjectRecord = {
        trackId,
        label: c.raw.class,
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
      history.push({ areaRatio: c.bbox.areaRatio, timestamp });
      if (history.length > MAX_AREA_HISTORY) history.shift();
      this.tracks.set(trackId, { record, firstSeen: existing?.firstSeen ?? timestamp, history });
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
    const target = label.toLowerCase();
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

  /** Per-track area samples (oldest first) for the looming engine. */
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
