import { DRISHTI_CONFIG } from '../../config/constants';
import type { DetectedObjectRecord } from '../../contracts';
import { corridorHalfWidth, estimateDistanceM } from '../safety/hazardEngine';

/**
 * Clear-path finder for guide mode. Splits the camera view into vertical columns, marks each
 * with the distance to the nearest obstacle in it, and picks the walkable heading closest to
 * straight ahead. Research basis (docs/NAVIGATION.md): blind users want obstacle-aware,
 * spatially grounded guidance, and a continuous panned cue toward the free direction
 * (Harvard's Mobilio) cut obstacle contacts by 41% versus speech-only prompts.
 *
 * Input is the detector's tracked boxes (and, later, a depth grid); output is a direction to
 * steer toward, which guideCue.ts turns into a panned tick.
 */

export const GUIDE = {
  /** Columns across the frame. Odd, so one column is straight ahead. */
  COLUMNS: 7,
  /** Ahead counts as clear when nothing is closer than this in the body corridor. */
  CLEAR_M: 3,
  /** A side direction must be at least this clear to steer toward it. */
  MIN_STEER_M: 1.5,
  /** …and this much clearer than straight ahead. */
  STEER_GAIN_M: 0.75,
  /**
   * Closer than this straight ahead with no way around: stop. Monocular distance cannot go
   * much below ~1.6 m (an object filling the frame), so this is set just above that.
   */
  BLOCKED_M: 2,
  /** Objects farther than this are ignored. */
  MAX_RANGE_M: 6,
  /** Boxes whose bottom edge is above this line are high up (signs, sky): ignored. */
  MIN_BOTTOM: 0.35,
  /** Narrowest gap (fraction of the frame width) worth walking through at ~2 m. */
  MIN_GAP: 0.18,
  /** Space kept on either side of an obstacle box. */
  MARGIN: 0.03,
  /** Obstacles this much farther than the nearest one ahead do not close a gap yet. */
  GAP_DEPTH_M: 1,
} as const;

/** What can block a walking person. People count too: they are walked around, not into. */
const IGNORED: ReadonlySet<string> = new Set(['traffic_light', 'traffic light', 'clock', 'kite']);

export type PathState = 'CLEAR' | 'STEER' | 'BLOCKED';

export interface ObstacleColumn {
  /** Column centre, normalized x (0 = left edge, 1 = right edge). */
  x: number;
  /** Distance to the nearest obstacle in this column, metres (Infinity when none). */
  clearanceM: number;
  /** Label of that obstacle, or null. */
  label: string | null;
}

export interface FreePath {
  state: PathState;
  /** Where to head: −1 (hard left) … 0 (straight) … +1 (hard right). */
  steer: number;
  /** Degrees from straight ahead (negative = left). */
  steerDeg: number;
  /** Nearest obstacle straight ahead (body corridor), metres; Infinity when clear. */
  aheadM: number;
  /** What is straight ahead, if anything. */
  aheadLabel: string | null;
  columns: ObstacleColumn[];
}

/** Optional metric depth per column (Part D: ARCore depth), metres; null = unknown. */
export type ColumnDepth = ReadonlyArray<number | null>;

function columnBounds(i: number, n: number): [number, number] {
  return [i / n, (i + 1) / n];
}

/** Measured distance to a detection box (ARCore depth), or null to use the estimate. */
export type BoxDistance = (record: DetectedObjectRecord) => number | null;

/** Distance to an obstacle box, from depth when available, else box height + class prior. */
function obstacleDistance(record: DetectedObjectRecord, measured?: BoxDistance | null): number {
  const m = measured?.(record) ?? null;
  return m !== null && Number.isFinite(m) && m > 0
    ? m
    : estimateDistanceM(record.label, record.bbox.height);
}

/**
 * Per-column clearance. A column's clearance is the nearest obstacle overlapping it; the
 * body needs about three columns at walking distance, so the corridor for a heading is the
 * minimum over that column and its neighbours.
 */
export function obstacleColumns(
  detections: readonly DetectedObjectRecord[],
  depth: ColumnDepth | null = null,
  n: number = GUIDE.COLUMNS,
  measured: BoxDistance | null = null,
): ObstacleColumn[] {
  const columns: ObstacleColumn[] = Array.from({ length: n }, (_, i) => ({
    x: (i + 0.5) / n,
    clearanceM: Infinity,
    label: null,
  }));
  for (const d of detections) {
    if (IGNORED.has(d.label)) continue;
    const { bbox } = d;
    if (bbox.y + bbox.height < GUIDE.MIN_BOTTOM) continue;
    const distanceM = obstacleDistance(d, measured);
    if (!Number.isFinite(distanceM) || distanceM > GUIDE.MAX_RANGE_M) continue;
    for (let i = 0; i < n; i++) {
      const [left, right] = columnBounds(i, n);
      if (bbox.x < right && bbox.x + bbox.width > left) {
        const col = columns[i];
        if (col && distanceM < col.clearanceM) {
          col.clearanceM = distanceM;
          col.label = d.label;
        }
      }
    }
  }
  if (depth) {
    depth.forEach((m, i) => {
      const col = columns[i];
      if (col && m !== null && Number.isFinite(m) && m < col.clearanceM && m <= GUIDE.MAX_RANGE_M) {
        col.clearanceM = m;
        col.label = col.label ?? 'obstacle';
      }
    });
  }
  return columns;
}

interface Obstacle {
  left: number;
  right: number;
  distanceM: number;
  label: string;
}

function obstaclesOf(
  detections: readonly DetectedObjectRecord[],
  depth: ColumnDepth | null,
  measured: BoxDistance | null,
): Obstacle[] {
  const out: Obstacle[] = [];
  for (const d of detections) {
    if (IGNORED.has(d.label)) continue;
    const { bbox } = d;
    if (bbox.y + bbox.height < GUIDE.MIN_BOTTOM) continue;
    const distanceM = obstacleDistance(d, measured);
    if (!Number.isFinite(distanceM) || distanceM > GUIDE.MAX_RANGE_M) continue;
    out.push({ left: bbox.x, right: bbox.x + bbox.width, distanceM, label: d.label });
  }
  depth?.forEach((m, i) => {
    if (m === null || !Number.isFinite(m) || m > GUIDE.MAX_RANGE_M) return;
    const [left, right] = columnBounds(i, depth.length);
    out.push({ left, right, distanceM: m, label: 'obstacle' });
  });
  return out;
}

/** Free x-intervals of the frame between the given obstacles (with a safety margin). */
function freeGaps(obstacles: readonly Obstacle[]): Array<[number, number]> {
  const spans = obstacles
    .map((o): [number, number] => [o.left - GUIDE.MARGIN, o.right + GUIDE.MARGIN])
    .sort((a, b) => a[0] - b[0]);
  const gaps: Array<[number, number]> = [];
  let cursor = 0;
  for (const [l, r] of spans) {
    if (l > cursor) gaps.push([cursor, Math.min(l, 1)]);
    cursor = Math.max(cursor, r);
  }
  if (cursor < 1) gaps.push([cursor, 1]);
  return gaps.filter(([l, r]) => r - l >= GUIDE.MIN_GAP);
}

/**
 * Where to walk. Straight ahead is the body corridor (as wide as the hazard engine's, at the
 * obstacle's distance). When something is in it, the nearest gap between the close obstacles
 * that is wide enough to walk through wins; heading for its point closest to straight ahead.
 */
export function findFreePath(
  detections: readonly DetectedObjectRecord[],
  depth: ColumnDepth | null = null,
  measured: BoxDistance | null = null,
): FreePath {
  const columns = obstacleColumns(detections, depth, GUIDE.COLUMNS, measured);
  const obstacles = obstaclesOf(detections, depth, measured);
  let aheadM = Infinity;
  let aheadLabel: string | null = null;
  for (const o of obstacles) {
    const hw = corridorHalfWidth(o.distanceM);
    if (o.left < 0.5 + hw && o.right > 0.5 - hw && o.distanceM < aheadM) {
      aheadM = o.distanceM;
      aheadLabel = o.label;
    }
  }
  const fovDeg = DRISHTI_CONFIG.EMERGENCY.CAMERA_HFOV_DEG;
  const result = (state: PathState, x: number): FreePath => {
    const steer = Math.max(-1, Math.min(1, (x - 0.5) * 2));
    return { state, steer, steerDeg: (x - 0.5) * fovDeg, aheadM, aheadLabel, columns };
  };

  if (aheadM >= GUIDE.CLEAR_M) return result('CLEAR', 0.5);

  const close = obstacles.filter((o) => o.distanceM <= aheadM + GUIDE.GAP_DEPTH_M);
  let best: { x: number; off: number; width: number } | null = null;
  for (const [l, r] of freeGaps(close)) {
    const half = GUIDE.MIN_GAP / 2;
    const x = Math.max(l + half, Math.min(r - half, 0.5));
    const off = Math.abs(x - 0.5);
    const width = r - l;
    if (!best || off < best.off - 1e-9 || (Math.abs(off - best.off) < 1e-9 && width > best.width)) {
      best = { x, off, width };
    }
  }
  if (best && best.off > 0.02) return result('STEER', best.x);
  if (best) return result('CLEAR', 0.5);
  return result(aheadM < GUIDE.BLOCKED_M ? 'BLOCKED' : 'CLEAR', 0.5);
}
