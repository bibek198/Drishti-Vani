import { DRISHTI_CONFIG } from '../../../config/constants';
import type { DetectedObjectRecord } from '../../../contracts';
import { estimateDistanceM } from '../../safety/hazardEngine';
import {
  cameraGeometry,
  columnTangent,
  groundPlanarDepth,
  rowTangent,
  type GeometryOptions,
} from './geometry';
import type { DepthMap, DepthRegion } from './types';

const D = DRISHTI_CONFIG.DEPTH;
const E = DRISHTI_CONFIG.EMERGENCY;

/**
 * Metric scale for the relative inverse depth of Depth-Anything-V2:
 *   planar depth (m) ≈ scale / disparity
 * The model is affine-invariant (disparity = a/Z + b); the shift b is ignored here, which is
 * accurate near the calibration distance and drifts far from it. Calibrating every frame
 * against objects in view keeps the scale where the hazards are.
 */

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1
    ? (sorted[mid] as number)
    : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

export function quantile(values: number[], q: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const i = Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))));
  return sorted[i] as number;
}

/**
 * Median disparity inside a normalized region, shrunk by `inset` on every side (box edges
 * usually hold background). Returns null when the region holds no positive disparity.
 */
export function regionDisparity(map: DepthMap, region: DepthRegion, inset = 0.25): number | null {
  const x0 = region.x + region.width * inset;
  const x1 = region.x + region.width * (1 - inset);
  const y0 = region.y + region.height * inset;
  const y1 = region.y + region.height * (1 - inset);
  const c0 = Math.max(0, Math.floor(x0 * map.width));
  const c1 = Math.min(map.width - 1, Math.ceil(x1 * map.width) - 1);
  const r0 = Math.max(0, Math.floor(y0 * map.height));
  const r1 = Math.min(map.height - 1, Math.ceil(y1 * map.height) - 1);
  if (c1 < c0 || r1 < r0) return null;
  // Subsample big regions to ≤ ~400 values.
  const step = Math.max(1, Math.floor(Math.sqrt(((c1 - c0 + 1) * (r1 - r0 + 1)) / 400)));
  const values: number[] = [];
  for (let r = r0; r <= r1; r += step) {
    for (let c = c0; c <= c1; c += step) {
      const v = map.data[r * map.width + c] ?? 0;
      if (v > 0 && Number.isFinite(v)) values.push(v);
    }
  }
  return median(values);
}

/** Scale implied by one detected object of known height, or null if it is unusable. */
export function objectScale(map: DepthMap, record: DetectedObjectRecord): number | null {
  const b = record.bbox;
  const knownHeight = E.OBJECT_HEIGHT_M[record.label];
  if (knownHeight === undefined) return null;
  if (record.confidence < D.CALIB_MIN_CONFIDENCE || b.height < D.CALIB_MIN_BOX_HEIGHT) return null;
  // A box cut by the frame edge under-reports height (and so over-reports distance).
  const m = D.CALIB_EDGE_MARGIN;
  if (b.y <= m || b.y + b.height >= 1 - m) return null;
  const distance = estimateDistanceM(record.label, b.height);
  if (!(distance >= D.CALIB_MIN_DISTANCE_M && distance <= D.CALIB_MAX_DISTANCE_M)) return null;
  const disparity = regionDisparity(map, b);
  return disparity === null ? null : distance * disparity;
}

/**
 * Fallback scale from the ground plane: assumes the lowest rows of the corridor are flat
 * ground at the camera's height and pitch. Returns null when no ground is visible.
 */
export function groundScale(map: DepthMap, geometry: GeometryOptions = {}): number | null {
  const g = cameraGeometry(map.width, map.height, geometry);
  const values: number[] = [];
  const r0 = Math.floor(map.height * 0.85);
  for (let r = r0; r < map.height; r++) {
    const v = rowTangent(g, (r + 0.5) / map.height);
    const zg = groundPlanarDepth(g, v);
    if (!Number.isFinite(zg)) continue;
    for (let c = 0; c < map.width; c++) {
      const u = columnTangent(g, (c + 0.5) / map.width);
      if (Math.abs(u * zg) > D.CORRIDOR_HALF_WIDTH_M) continue;
      const disparity = map.data[r * map.width + c] ?? 0;
      if (disparity > 0) values.push(zg * disparity);
    }
  }
  return median(values);
}

export type ScaleSource = 'OBJECTS' | 'GROUND';

export interface MetricScale {
  scale: number;
  source: ScaleSource;
  /** Objects that contributed to the latest object calibration. */
  objects: number;
}

/**
 * Per-frame robust calibration with temporal smoothing:
 *  1. each usable object (known class height, not cut off, confident) gives
 *     scale_i = box-height distance × median disparity inside its box
 *  2. the frame scale is the median of those (one bad box cannot move it)
 *  3. an EMA in log space smooths it over frames; a frame more than SCALE_MAX_JUMP× off the
 *     smoothed value counts as an outlier and is ignored (but a run of them re-seeds)
 *  4. with no object calibration for SCALE_MAX_AGE_MS, the ground-plane scale is used
 */
export class DepthScaleCalibrator {
  private logScale: number | null = null;
  private updatedAt = Number.NEGATIVE_INFINITY;
  private objects = 0;
  private outliers = 0;
  private readonly geometry: GeometryOptions;

  constructor(geometry: GeometryOptions = {}) {
    this.geometry = geometry;
  }

  /** Feeds one depth frame plus the tracked detections of (about) the same moment. */
  update(map: DepthMap, records: readonly DetectedObjectRecord[]): MetricScale | null {
    const samples: number[] = [];
    for (const record of records) {
      const s = objectScale(map, record);
      if (s !== null && s > 0 && Number.isFinite(s)) samples.push(s);
    }
    const frameScale = median(samples);
    if (frameScale !== null) this.integrate(frameScale, samples.length, map.timestamp);
    return this.getScale(map);
  }

  /** The scale to use for `map`: object calibration if fresh, otherwise the ground plane. */
  getScale(map: DepthMap): MetricScale | null {
    if (this.logScale !== null && map.timestamp - this.updatedAt <= D.SCALE_MAX_AGE_MS) {
      return { scale: Math.exp(this.logScale), source: 'OBJECTS', objects: this.objects };
    }
    const ground = groundScale(map, this.geometry);
    return ground === null ? null : { scale: ground, source: 'GROUND', objects: 0 };
  }

  reset(): void {
    this.logScale = null;
    this.updatedAt = Number.NEGATIVE_INFINITY;
    this.objects = 0;
    this.outliers = 0;
  }

  private integrate(frameScale: number, objects: number, t: number): void {
    const l = Math.log(frameScale);
    const stale = t - this.updatedAt > D.SCALE_MAX_AGE_MS;
    if (this.logScale === null || stale || this.outliers >= 2) {
      this.logScale = l;
    } else if (Math.abs(l - this.logScale) > Math.log(D.SCALE_MAX_JUMP)) {
      this.outliers += 1;
      return;
    } else {
      this.logScale += D.SCALE_SMOOTHING * (l - this.logScale);
    }
    this.outliers = 0;
    this.objects = objects;
    this.updatedAt = t;
  }
}
