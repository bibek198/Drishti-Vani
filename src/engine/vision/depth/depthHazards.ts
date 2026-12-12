import { DRISHTI_CONFIG } from '../../../config/constants';
import {
  cameraGeometry,
  columnTangent,
  forwardPerDepth,
  groundPlanarDepth,
  rowTangent,
  toWorld,
  type CameraGeometry,
  type GeometryOptions,
} from './geometry';
import { median, quantile, regionDisparity } from './metricScale';
import type { DepthHazardCandidate, DepthMap, DepthObservation, DepthRegion } from './types';

const D = DRISHTI_CONFIG.DEPTH;

export interface DepthAnalysisOptions extends GeometryOptions {
  /** Metres = scale / disparity. */
  scale: number;
  /** Detector boxes (normalized) that must not be re-reported as unlabelled obstacles. */
  excludeBoxes?: readonly DepthRegion[];
}

const inBox = (b: DepthRegion, x: number, y: number): boolean =>
  x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height;

/** Median disparity of a column strip on one row (robust to single-pixel noise). */
function stripDisparity(map: DepthMap, row: number, c0: number, c1: number): number {
  const values: number[] = [];
  const base = row * map.width;
  for (let c = c0; c <= c1; c++) {
    const v = map.data[base + c] ?? 0;
    if (v > 0 && Number.isFinite(v)) values.push(v);
  }
  return median(values) ?? 0;
}

interface ColumnSample {
  v: number;
  disparity: number;
  /** Planar depth of flat ground on this row. */
  groundDepth: number;
}

/** Ground-row samples of one column strip, nearest (bottom) first, up to DROP_MAX_RANGE_M. */
function columnSamples(
  map: DepthMap,
  g: CameraGeometry,
  c0: number,
  c1: number,
  rowStep: number,
): ColumnSample[] {
  const out: ColumnSample[] = [];
  for (let r = map.height - 1; r >= 0; r -= rowStep) {
    const v = rowTangent(g, (r + 0.5) / map.height);
    const groundDepth = groundPlanarDepth(g, v);
    if (!Number.isFinite(groundDepth)) break; // horizon
    if (groundDepth * forwardPerDepth(g, v) > D.DROP_MAX_RANGE_M) break;
    out.push({ v, disparity: stripDisparity(map, r, c0, c1), groundDepth });
  }
  return out;
}

/**
 * Drop-off along one ground column, scale-free: walking up from the bottom, flat ground must
 * hold for DROP_MIN_GROUND_SAMPLES, then the observed distance must jump by DROP_JUMP_RATIO
 * more than flat ground would within DROP_EDGE_SPAN samples, and the surface beyond must lie
 * DROP_MIN_DEPTH_M below the near ground (heights from a local ground fit, so a wrong global
 * scale cannot fake it). A wall (distance stops growing) or a step up never qualifies.
 * Returns the index of the last near-ground sample, or null.
 */
export function findColumnDropEdge(
  samples: readonly ColumnSample[],
  g: CameraGeometry,
): number | null {
  const span = D.DROP_EDGE_SPAN;
  const ok = (s: ColumnSample | undefined): s is ColumnSample => !!s && s.disparity > 0;
  let groundRun = 0;
  for (let i = 0; i + 1 < samples.length; i++) {
    const near = samples[i];
    const next = samples[i + 1];
    if (!ok(near) || !ok(next)) {
      groundRun = 0;
      continue;
    }
    if (groundRun >= D.DROP_MIN_GROUND_SAMPLES) {
      const far = samples[Math.min(samples.length - 1, i + span)];
      if (ok(far)) {
        const observed = near.disparity / far.disparity; // = Z_far / Z_near
        const expected = far.groundDepth / near.groundDepth;
        if (observed / expected >= D.DROP_JUMP_RATIO && confirmBelowGround(samples, i, g)) {
          return i;
        }
      }
    }
    // Is the step i → i+1 consistent with flat ground (±6 %)?
    const ratio = near.disparity / next.disparity / (next.groundDepth / near.groundDepth);
    groundRun = Math.abs(Math.log(ratio)) < 0.06 ? groundRun + 1 : 0;
  }
  return null;
}

function confirmBelowGround(
  samples: readonly ColumnSample[],
  edge: number,
  g: CameraGeometry,
): boolean {
  // Local scale that puts the near ground run exactly on the ground plane.
  const local: number[] = [];
  for (let j = Math.max(0, edge - D.DROP_MIN_GROUND_SAMPLES); j <= edge; j++) {
    const s = samples[j];
    if (s && s.disparity > 0) local.push(s.groundDepth * s.disparity);
  }
  const k = median(local);
  if (k === null) return false;
  const heights: number[] = [];
  for (let j = edge + 1; j < samples.length && heights.length < D.DROP_MIN_FAR_SAMPLES + 2; j++) {
    const s = samples[j];
    if (!s || s.disparity <= 0) continue;
    const z = k / s.disparity;
    heights.push(toWorld(g, 0, s.v, z).heightM);
  }
  if (heights.length < D.DROP_MIN_FAR_SAMPLES) return false;
  // The first samples past the edge may still straddle it (blur): judge the farther ones.
  const judged = heights.slice(-D.DROP_MIN_FAR_SAMPLES);
  const h = median(judged);
  return h !== null && h < -D.DROP_MIN_DEPTH_M;
}

function findDropOff(map: DepthMap, g: CameraGeometry, scale: number): DepthHazardCandidate | null {
  const cols = D.GRID_COLUMNS;
  const rowStep = Math.max(1, Math.round(map.height / D.GRID_ROWS));
  const stripW = map.width / cols;
  let corridorColumns = 0;
  const hits: Array<{ x: number; y: number; distanceM: number }> = [];
  for (let k = 0; k < cols; k++) {
    const c0 = Math.floor(k * stripW);
    const c1 = Math.max(c0, Math.floor((k + 1) * stripW) - 1);
    const x = (c0 + c1 + 1) / 2 / map.width;
    const u = columnTangent(g, x);
    const samples = columnSamples(map, g, c0, c1, rowStep);
    const first = samples[0];
    // Corridor test at the nearest visible ground of the column.
    if (!first || Math.abs(u * first.groundDepth) > D.CORRIDOR_HALF_WIDTH_M) continue;
    corridorColumns += 1;
    const edge = findColumnDropEdge(samples, g);
    if (edge === null) continue;
    const s = samples[edge] as ColumnSample;
    const planar = scale / s.disparity;
    hits.push({
      x,
      y: 0.5 + s.v / g.vSpan,
      distanceM: planar * forwardPerDepth(g, s.v),
    });
  }
  if (corridorColumns === 0) return null;
  const fraction = hits.length / corridorColumns;
  if (fraction < D.DROP_MIN_COLUMN_FRACTION) return null;
  const distanceM = median(hits.map((h) => h.distanceM)) as number;
  const xs = hits.map((h) => h.x);
  const ys = hits.map((h) => h.y);
  const x0 = Math.min(...xs) - 0.5 / cols;
  const x1 = Math.max(...xs) + 0.5 / cols;
  const yEdge = median(ys) as number;
  return {
    kind: 'DROP_OFF',
    distanceM,
    region: {
      x: Math.max(0, x0),
      y: Math.max(0, yEdge - 0.05),
      width: Math.min(1, x1) - Math.max(0, x0),
      height: 0.1,
    },
    confidence: Math.min(1, fraction),
  };
}

/**
 * Apparent height of the ground right in front of the user (the bottom corridor rows). On
 * flat ground it is only the error of the metric scale (height·(1 − scale error)), so it is
 * subtracted from obstacle heights; clamped so a real obstacle at the bottom is not erased.
 */
function nearGroundOffset(map: DepthMap, g: CameraGeometry, scale: number): number {
  const heights: number[] = [];
  const r0 = Math.floor(map.height * 0.9);
  for (let r = r0; r < map.height; r++) {
    const v = rowTangent(g, (r + 0.5) / map.height);
    if (!Number.isFinite(groundPlanarDepth(g, v))) continue;
    for (let c = 0; c < map.width; c += 2) {
      const disparity = map.data[r * map.width + c] ?? 0;
      if (!(disparity > 0)) continue;
      const p = toWorld(g, columnTangent(g, (c + 0.5) / map.width), v, scale / disparity);
      if (Math.abs(p.lateralM) <= D.CORRIDOR_HALF_WIDTH_M) heights.push(p.heightM);
    }
  }
  const h = median(heights) ?? 0;
  return Math.max(-0.25, Math.min(0.25, h));
}

function findObstacle(
  map: DepthMap,
  g: CameraGeometry,
  scale: number,
  exclude: readonly DepthRegion[],
): DepthHazardCandidate | null {
  const cols = D.GRID_COLUMNS * 2;
  const rows = Math.min(map.height, D.GRID_ROWS);
  const groundOffset = nearGroundOffset(map, g, scale);
  let total = 0;
  const pts: Array<{ x: number; y: number; forwardM: number; heightM: number }> = [];
  for (let j = 0; j < rows; j++) {
    const y = (j + 0.5) / rows;
    const r = Math.min(map.height - 1, Math.floor(y * map.height));
    const v = rowTangent(g, y);
    for (let i = 0; i < cols; i++) {
      const x = (i + 0.5) / cols;
      total += 1;
      const disparity =
        map.data[r * map.width + Math.min(map.width - 1, Math.floor(x * map.width))] ?? 0;
      if (!(disparity > 0)) continue;
      const p = toWorld(g, columnTangent(g, x), v, scale / disparity);
      const heightM = p.heightM - groundOffset;
      if (Math.abs(p.lateralM) > D.CORRIDOR_HALF_WIDTH_M) continue;
      if (p.forwardM <= 0.15 || p.forwardM > D.OBSTACLE_RANGE_M) continue;
      if (heightM < D.OBSTACLE_MIN_HEIGHT_M || heightM > D.OBSTACLE_MAX_HEIGHT_M) continue;
      if (exclude.some((b) => inBox(b, x, y))) continue;
      pts.push({ x, y, forwardM: p.forwardM, heightM });
    }
  }
  if (total === 0 || pts.length / total < D.OBSTACLE_MIN_FRACTION) return null;
  const nearest = quantile(
    pts.map((p) => p.forwardM),
    0.1,
  ) as number;
  const members = pts.filter((p) => p.forwardM <= nearest + D.OBSTACLE_CLUSTER_DEPTH_M);
  if (members.length / total < D.OBSTACLE_MIN_FRACTION) return null;
  const lowest = quantile(
    members.map((p) => p.heightM),
    0.05,
  ) as number;
  const xs = members.map((p) => p.x);
  const ys = members.map((p) => p.y);
  const x0 = Math.min(...xs) - 0.5 / cols;
  const y0 = Math.min(...ys) - 0.5 / rows;
  return {
    kind: lowest >= D.HEAD_MIN_CLEARANCE_M ? 'HEAD_HEIGHT' : 'OBSTACLE',
    distanceM: nearest,
    region: {
      x: Math.max(0, x0),
      y: Math.max(0, y0),
      width: Math.min(1, Math.max(...xs) + 0.5 / cols) - Math.max(0, x0),
      height: Math.min(1, Math.max(...ys) + 0.5 / rows) - Math.max(0, y0),
    },
    confidence: Math.min(1, members.length / total / (D.OBSTACLE_MIN_FRACTION * 4)),
  };
}

/**
 * Hazard candidates from one metric depth map, inside the walking corridor:
 *  - DROP_OFF: ground-plane discontinuity (stairs down, kerb, open drain, pit) in the lower
 *    corridor, seen by at least DROP_MIN_COLUMN_FRACTION of the corridor columns
 *  - OBSTACLE / HEAD_HEIGHT: a surface 0.3–2.1 m above ground within OBSTACLE_RANGE_M that no
 *    detector box covers; HEAD_HEIGHT when it has ≥ HEAD_MIN_CLEARANCE_M of free space below
 *    it (branches, signboards, truck tailboards: the cane passes under them)
 * Persistence across frames is the hazard engine's job.
 */
export function analyzeDepthMap(
  map: DepthMap,
  options: DepthAnalysisOptions,
): DepthHazardCandidate[] {
  if (!(options.scale > 0) || map.width < 2 || map.height < 2) return [];
  const g = cameraGeometry(map.width, map.height, options);
  const out: DepthHazardCandidate[] = [];
  const drop = findDropOff(map, g, options.scale);
  if (drop) out.push(drop);
  const obstacle = findObstacle(map, g, options.scale, options.excludeBoxes ?? []);
  if (obstacle) out.push(obstacle);
  return out;
}

/** Wraps an analysed map as the hazard engine's observation (with box distance lookup). */
export function createDepthObservation(
  map: DepthMap,
  scale: number,
  candidates: readonly DepthHazardCandidate[],
): DepthObservation {
  return {
    timestamp: map.timestamp,
    candidates,
    distanceInBox: (box) => {
      const disparity = regionDisparity(map, box);
      return disparity !== null && disparity > 0 ? scale / disparity : null;
    },
  };
}
