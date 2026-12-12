/**
 * Shared types of the monocular depth module (Depth-Anything-V2-Small). Kept free of runtime
 * dependencies so the hazard engine and the phrase table can import them cheaply.
 */

/** A relative inverse-depth map ("disparity"): larger = nearer, 0 = sky / infinitely far. */
export interface DepthMap {
  width: number;
  height: number;
  /** Row-major, width × height values. */
  data: Float32Array;
  /** Epoch ms of the camera frame the map was computed from. */
  timestamp: number;
}

/** Hazards found in the depth map that the detector could not name. */
export type DepthHazardKind = 'DROP_OFF' | 'OBSTACLE' | 'HEAD_HEIGHT';

export const DEPTH_HAZARD_KINDS: readonly DepthHazardKind[] = [
  'DROP_OFF',
  'OBSTACLE',
  'HEAD_HEIGHT',
];

/** Synthetic detector labels the hazard engine uses for depth candidates. */
export const DEPTH_LABELS: Readonly<Record<DepthHazardKind, string>> = {
  DROP_OFF: 'depth_drop_off',
  OBSTACLE: 'depth_obstacle',
  HEAD_HEIGHT: 'depth_head_height',
};

/** Stable pseudo track IDs, so persistence and cooldown work per depth hazard kind. */
export const DEPTH_TRACK_IDS: Readonly<Record<DepthHazardKind, string>> = {
  DROP_OFF: 'depth:drop_off',
  OBSTACLE: 'depth:obstacle',
  HEAD_HEIGHT: 'depth:head_height',
};

export function depthKindForLabel(label: string): DepthHazardKind | null {
  for (const kind of DEPTH_HAZARD_KINDS) if (DEPTH_LABELS[kind] === label) return kind;
  return null;
}

/** Normalized image region (0..1). */
export interface DepthRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DepthHazardCandidate {
  kind: DepthHazardKind;
  /** Horizontal forward distance from the user, metres. */
  distanceM: number;
  /** Image region of the hazard (normalized). */
  region: DepthRegion;
  /** 0..1: share of the corridor evidence that supports it. */
  confidence: number;
}

/** One analysed depth frame, as the hazard engine sees it. */
export interface DepthObservation {
  /** Epoch ms of the camera frame (persistence counts distinct observation timestamps). */
  timestamp: number;
  candidates: readonly DepthHazardCandidate[];
  /** Metric distance (m) of the surface inside a normalized box, or null if unknown. */
  distanceInBox(box: DepthRegion): number | null;
}

/** Anything that can hand the hazard engine the latest depth observation. */
export interface DepthProvider {
  getObservation(now: number): DepthObservation | null;
}
