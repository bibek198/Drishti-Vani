import { DRISHTI_CONFIG } from '../../config/constants';
import { angleDelta } from '../sensors/heading';

interface MotionSample {
  timestamp: number;
  heading: number | null;
  centroids: ReadonlyMap<string, { x: number; y: number }>;
}

/**
 * Visual + compass stillness check (no IMU on the web build): the user is stationary when,
 * over the last ~2 s, the heading barely moved and tracked objects barely drifted.
 */
export class StationaryEstimator {
  private samples: MotionSample[] = [];
  private readonly windowMs: number;

  constructor(windowMs: number = DRISHTI_CONFIG.MEMORY.STATIONARY_WINDOW_MS) {
    this.windowMs = windowMs;
  }

  push(
    timestamp: number,
    heading: number | null,
    centroids: ReadonlyMap<string, { x: number; y: number }>,
  ): void {
    this.samples.push({ timestamp, heading, centroids });
    const cutoff = timestamp - this.windowMs * 1.5;
    this.samples = this.samples.filter((s) => s.timestamp >= cutoff);
  }

  /** null = not enough evidence either way. */
  isStationary(now: number): boolean | null {
    const window = this.samples.filter((s) => s.timestamp >= now - this.windowMs);
    const first = window[0];
    const last = window[window.length - 1];
    if (!first || !last || last.timestamp - first.timestamp < this.windowMs * 0.75) return null;

    const m = DRISHTI_CONFIG.MEMORY;
    const headings = window.map((s) => s.heading).filter((h): h is number => h !== null);
    let evidence = false;
    if (headings.length >= 2) {
      const ref = headings[0] ?? 0;
      const deltas = headings.map((h) => angleDelta(ref, h));
      if (Math.max(...deltas) - Math.min(...deltas) > m.STATIONARY_MAX_HEADING_RANGE_DEG) {
        return false;
      }
      evidence = true;
    }

    const drifts: number[] = [];
    for (const [id, a] of first.centroids) {
      const b = last.centroids.get(id);
      if (b) drifts.push(Math.hypot(b.x - a.x, b.y - a.y));
    }
    if (drifts.length > 0) {
      drifts.sort((x, y) => x - y);
      const median = drifts[Math.floor(drifts.length / 2)] ?? 0;
      if (median > m.STATIONARY_MAX_DRIFT) return false;
      evidence = true;
    }
    return evidence ? true : null;
  }

  clear(): void {
    this.samples = [];
  }
}
