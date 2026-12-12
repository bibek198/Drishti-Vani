import { DRISHTI_CONFIG } from '../../config/constants';
import type { DetectedObjectRecord } from '../../contracts';
import type { HeadingSource } from '../sensors/heading';
import { isSpeakable, toWorldObservation, type WorldObservation } from './types';

export interface WorkingRecall {
  observation: WorldObservation;
  ageMs: number;
  /** Seen within L1_FRESH_MS: speak in the present tense. */
  fresh: boolean;
}

export interface WorkingMemoryOptions {
  heading: HeadingSource;
  ttlMs?: number;
}

/**
 * L1 working memory: every tracked object of the last 30 s with a world bearing, so
 * "bottle on your right" stays correct after the user turns. Fed from 'vision:frame'.
 */
export class WorkingMemory {
  private readonly tracks = new Map<string, WorldObservation>();
  private readonly heading: HeadingSource;
  private readonly ttlMs: number;

  constructor(options: WorkingMemoryOptions) {
    this.heading = options.heading;
    this.ttlMs = options.ttlMs ?? DRISHTI_CONFIG.MEMORY.L1_TTL_MS;
  }

  /** Current heading, or 0 (camera-relative fallback) without a sensor. */
  currentHeading(): number {
    return this.heading.getHeading() ?? 0;
  }

  ingest(records: readonly DetectedObjectRecord[], timestamp: number): WorldObservation[] {
    this.evict(timestamp);
    const heading = this.currentHeading();
    return records.map((record) => {
      const obs = toWorldObservation(record, heading, this.tracks.get(record.trackId));
      this.tracks.set(record.trackId, obs);
      return obs;
    });
  }

  /** Everything still inside the horizon, most recent first. */
  getAll(now: number): WorldObservation[] {
    return [...this.tracks.values()]
      .filter((o) => now - o.timestamp <= this.ttlMs)
      .sort((a, b) => b.timestamp - a.timestamp);
  }

  /** Only objects confident enough to be spoken. */
  getSpeakable(now: number): WorldObservation[] {
    return this.getAll(now).filter((o) => isSpeakable(o.confidence));
  }

  getByTrackId(trackId: string, now: number): WorldObservation | null {
    const o = this.tracks.get(trackId);
    return o && now - o.timestamp <= this.ttlMs ? o : null;
  }

  /**
   * Best speakable match for a label: the closest / most confident fresh sighting, else the
   * most recent older one.
   */
  find(label: string, now: number): WorkingRecall | null {
    const target = label.toLowerCase();
    const matches = this.getSpeakable(now).filter((o) => o.label === target);
    if (matches.length === 0) return null;
    const freshMs = DRISHTI_CONFIG.MEMORY.L1_FRESH_MS;
    const fresh = matches.filter((o) => now - o.timestamp <= freshMs);
    const best =
      fresh.length > 0
        ? fresh.reduce((a, b) => (b.areaRatio * b.confidence > a.areaRatio * a.confidence ? b : a))
        : matches.reduce((a, b) => (b.timestamp > a.timestamp ? b : a));
    const ageMs = Math.max(0, now - best.timestamp);
    return { observation: best, ageMs, fresh: ageMs <= freshMs };
  }

  /** Teach mode: the most central, closest object seen within `maxAgeMs`. */
  mostCentralClose(now: number, maxAgeMs: number): WorldObservation | null {
    const candidates = this.getAll(now).filter((o) => now - o.timestamp <= maxAgeMs);
    if (candidates.length === 0) return null;
    const score = (o: WorldObservation): number =>
      Math.sqrt(o.areaRatio) - Math.abs(o.xCenter - 0.5) - 0.5 * Math.abs(o.yCenter - 0.5);
    return candidates.reduce((a, b) => (score(b) > score(a) ? b : a));
  }

  clear(): void {
    this.tracks.clear();
  }

  get size(): number {
    return this.tracks.size;
  }

  private evict(now: number): void {
    for (const [id, o] of this.tracks) {
      if (now - o.timestamp > this.ttlMs) this.tracks.delete(id);
    }
  }
}
