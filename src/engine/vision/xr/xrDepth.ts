import { DRISHTI_CONFIG } from '../../../config/constants';
import type { ColumnDepth } from '../../navigation/freePath';
import { GUIDE } from '../../navigation/freePath';
import { analyzeDepthMap, createDepthObservation } from '../depth/depthHazards';
import {
  cameraGeometry,
  columnTangent,
  rowTangent,
  toWorld,
  type GeometryOptions,
} from '../depth/geometry';
import { quantile } from '../depth/metricScale';
import type { DepthMap, DepthObservation, DepthProvider, DepthRegion } from '../depth/types';

/**
 * ARCore depth (WebXR Depth Sensing, CPU path) → the depth formats the rest of the app uses.
 *
 * ARCore gives metric depth directly, so the monocular pipeline's disparity map is filled with
 * 1 / metres and analysed with scale 1: drop-offs, unlabelled obstacles and head-height hazards
 * reuse `analyzeDepthMap` unchanged, and the hazard engine's `distanceInBox` becomes a measured
 * distance instead of a box-height guess. Guide mode gets a per-column obstacle distance with
 * the floor removed.
 *
 * Pure functions + a small provider: the WebXR session glue lives in xrSession.ts.
 */

const D = DRISHTI_CONFIG.DEPTH;

/** The part of XRCPUDepthInformation we read (normalized view coordinates, metres). */
export interface CpuDepthSample {
  readonly width: number;
  readonly height: number;
  getDepthInMeters(x: number, y: number): number;
}

export const XR_DEPTH = {
  /** Grid sampled from the depth buffer (long edge × short edge); ARCore's is ~160 × 90. */
  GRID_LONG: 64,
  GRID_SHORT: 48,
  /** ARCore reports 0 for "no estimate"; beyond this the estimate is too noisy to use. */
  MAX_VALID_M: 8,
  /** Rows used for guide-mode columns (normalized; below the horizon, above the feet). */
  BAND_TOP: 0.25,
  BAND_BOTTOM: 0.92,
  /** A surface this high above the ground or more is an obstacle (kerbs, boxes, legs)… */
  MIN_OBSTACLE_HEIGHT_M: 0.25,
  /** …up to head height (lower than this the body can hit it). */
  MAX_OBSTACLE_HEIGHT_M: 2.0,
  /** Nearest-surface quantile per column (robust to a few noisy samples). */
  NEAR_QUANTILE: 0.1,
  /** Minimum obstacle samples in a column before it counts. */
  MIN_SAMPLES: 3,
  /** Plausible chest-camera height range for the measured floor (metres). */
  MIN_HEIGHT_M: 0.7,
  MAX_HEIGHT_M: 1.9,
} as const;

/** Depth at a normalized view point; 0 outside the buffer's valid region. */
function readDepth(info: CpuDepthSample, x: number, y: number): number {
  try {
    return info.getDepthInMeters(x, y);
  } catch {
    return 0;
  }
}

/**
 * Samples a CPU depth buffer onto a grid as a disparity map (1 / metres; 0 = no estimate).
 * Portrait views get a portrait grid, so the analysis geometry matches the camera image.
 */
export function sampleDisparityMap(
  info: CpuDepthSample,
  portrait: boolean,
  timestamp: number,
): DepthMap {
  const width = portrait ? XR_DEPTH.GRID_SHORT : XR_DEPTH.GRID_LONG;
  const height = portrait ? XR_DEPTH.GRID_LONG : XR_DEPTH.GRID_SHORT;
  const data = new Float32Array(width * height);
  for (let r = 0; r < height; r++) {
    const y = (r + 0.5) / height;
    for (let c = 0; c < width; c++) {
      const x = (c + 0.5) / width;
      const m = readDepth(info, x, y);
      data[r * width + c] = m > 0 && m <= XR_DEPTH.MAX_VALID_M && Number.isFinite(m) ? 1 / m : 0;
    }
  }
  return { width, height, data, timestamp };
}

/** Unit quaternion (x, y, z, w) of the viewer in a gravity-aligned space (y up). */
export interface Quaternion {
  x: number;
  y: number;
  z: number;
  w: number;
}

/**
 * Downward tilt of the camera in degrees (positive = looking down), from the viewer pose.
 * The view looks along its local −Z axis; this rotates it into the reference space.
 */
export function pitchDegFromOrientation(q: Quaternion): number {
  // y component of R·(0, 0, −1) for a unit quaternion.
  const forwardY = -2 * (q.y * q.z - q.w * q.x);
  const clamped = Math.max(-1, Math.min(1, forwardY));
  return (-Math.asin(clamped) * 180) / Math.PI;
}

/** Camera height above the floor from a `local-floor` pose, or null when implausible. */
export function plausibleHeightM(y: number | null): number | null {
  if (y === null || !Number.isFinite(y)) return null;
  return y >= XR_DEPTH.MIN_HEIGHT_M && y <= XR_DEPTH.MAX_HEIGHT_M ? y : null;
}

/**
 * Guide-mode columns: per column, the forward distance (m) of the nearest surface that stands
 * between knee and head height, i.e. something the body would hit. Floor samples (and drops)
 * are ignored here; drop-offs are the hazard engine's job. null = nothing seen in range.
 */
export function columnDepthsFromMap(
  map: DepthMap,
  geometry: GeometryOptions = {},
  columns: number = GUIDE.COLUMNS,
): ColumnDepth {
  const g = cameraGeometry(map.width, map.height, geometry);
  const perColumn: number[][] = Array.from({ length: columns }, () => []);
  const r0 = Math.floor(XR_DEPTH.BAND_TOP * map.height);
  const r1 = Math.ceil(XR_DEPTH.BAND_BOTTOM * map.height);
  for (let r = r0; r < r1; r++) {
    const v = rowTangent(g, (r + 0.5) / map.height);
    for (let c = 0; c < map.width; c++) {
      const disparity = map.data[r * map.width + c] ?? 0;
      if (!(disparity > 0)) continue;
      const x = (c + 0.5) / map.width;
      const p = toWorld(g, columnTangent(g, x), v, 1 / disparity);
      if (p.heightM < XR_DEPTH.MIN_OBSTACLE_HEIGHT_M || p.heightM > XR_DEPTH.MAX_OBSTACLE_HEIGHT_M)
        continue;
      if (!(p.forwardM > 0) || p.forwardM > GUIDE.MAX_RANGE_M) continue;
      const col = Math.min(columns - 1, Math.floor(x * columns));
      perColumn[col]?.push(p.forwardM);
    }
  }
  return perColumn.map((values) =>
    values.length >= XR_DEPTH.MIN_SAMPLES ? quantile(values, XR_DEPTH.NEAR_QUANTILE) : null,
  );
}

/** Where the latest XR depth frame came from (for the depth source chip). */
export interface XrDepthStats {
  frames: number;
  lastFrameAt: number | null;
  pitchDeg: number | null;
  heightM: number | null;
}

/**
 * Holds the latest ARCore depth frame: the hazard engine's DepthProvider and guide mode's
 * column source. Frames older than the depth module's max age are ignored, so a stalled
 * session falls back to the camera-only estimate on its own.
 */
export class XrDepthProvider implements DepthProvider {
  private map: DepthMap | null = null;
  private observation: DepthObservation | null = null;
  private columns: ColumnDepth | null = null;
  private geometry: GeometryOptions = {};
  private excluded: readonly DepthRegion[] = [];
  private suspended = false;
  private frames = 0;

  /** One depth frame. `geometry` carries the measured pitch / height when known. */
  update(map: DepthMap, geometry: GeometryOptions): void {
    if (this.suspended) return;
    this.map = map;
    this.geometry = geometry;
    this.frames++;
    const candidates = analyzeDepthMap(map, {
      scale: 1,
      ...geometry,
      excludeBoxes: this.excluded,
    });
    this.observation = createDepthObservation(map, 1, candidates);
    this.columns = columnDepthsFromMap(map, geometry);
  }

  /** Detector boxes (normalized) not to re-report as unlabelled obstacles. */
  setExcludedBoxes(boxes: readonly DepthRegion[]): void {
    this.excluded = boxes;
  }

  /** Privacy curtain: forget everything and ignore frames until lifted. */
  setSuspended(suspended: boolean): void {
    this.suspended = suspended;
    if (suspended) this.clear();
  }

  clear(): void {
    this.map = null;
    this.observation = null;
    this.columns = null;
  }

  getObservation(now: number): DepthObservation | null {
    const obs = this.observation;
    if (!obs || this.suspended || now - obs.timestamp > D.OBSERVATION_MAX_AGE_MS) return null;
    return obs;
  }

  /** Guide-mode columns from the latest fresh frame, or null. */
  getColumnDepth(now: number): ColumnDepth | null {
    const map = this.map;
    if (!map || this.suspended || now - map.timestamp > D.OBSERVATION_MAX_AGE_MS) return null;
    return this.columns;
  }

  getStats(): XrDepthStats {
    return {
      frames: this.frames,
      lastFrameAt: this.map?.timestamp ?? null,
      pitchDeg: this.geometry.pitchDeg ?? null,
      heightM: this.geometry.heightM ?? null,
    };
  }
}
