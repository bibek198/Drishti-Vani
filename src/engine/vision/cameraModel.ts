import { DRISHTI_CONFIG } from '../../config/constants';
import type { NormalizedBoundingBox } from '../../contracts';
import { normalizeLabel } from './labels';

/**
 * The camera as distance estimates see it: field of view per frame axis and typical object
 * sizes. Monocular distance is d ≈ realHeight / (verticalSpan · boxHeight), so both matter:
 *
 *  - Field of view follows the actual frame shape. The configured HFOV is the long edge of a
 *    4:3 frame; a portrait phone frame (long edge vertical) or a 16:9 webcam frame has a very
 *    different vertical span, which used to put distances off by 30–40 %.
 *  - Size priors cover everyday indoor objects too (a bottle is 0.25 m, not the 1.5 m default).
 *  - A box cut by the top or bottom of the frame is shorter than the object; then the width
 *    prior gives the (nearer, correct) distance, e.g. a person close to a webcam.
 *
 * Until the vision loop reports a frame size, the configured landscape spans are used, so
 * replays and unit tests see the same geometry as before.
 */

const E = DRISHTI_CONFIG.EMERGENCY;
const tanHalf = (deg: number): number => Math.tan((deg * Math.PI) / 360);
/** Frame extent at 1 m along the long edge. */
const LONG_SPAN = 2 * tanHalf(E.CAMERA_HFOV_DEG);
const DEFAULT_SPANS = { h: LONG_SPAN, v: 2 * tanHalf(E.CAMERA_VFOV_DEG) };

let frame: { width: number; height: number } | null = null;

/** Called by the vision loop with the camera frame size (pixels). */
export function setCameraFrameSize(width: number, height: number): void {
  frame = width > 0 && height > 0 ? { width, height } : null;
}

/** Frame width / height at 1 m distance (metres), for the current frame shape. */
export function frameSpans(): { h: number; v: number } {
  if (!frame) return DEFAULT_SPANS;
  const long = Math.max(frame.width, frame.height);
  return { h: (LONG_SPAN * frame.width) / long, v: (LONG_SPAN * frame.height) / long };
}

/** Horizontal field of view of the current frame, degrees. */
export function horizontalFovDeg(): number {
  return (2 * Math.atan(frameSpans().h / 2) * 180) / Math.PI;
}

/** Typical upright heights (m) of everyday classes the hazard table does not list. */
const EVERYDAY_HEIGHT_M: Readonly<Record<string, number>> = {
  cat: 0.3,
  bird: 0.2,
  sheep: 0.8,
  bear: 1.2,
  backpack: 0.45,
  umbrella: 0.9,
  handbag: 0.3,
  suitcase: 0.65,
  sports_ball: 0.22,
  bottle: 0.25,
  wine_glass: 0.2,
  cup: 0.1,
  bowl: 0.08,
  banana: 0.2,
  apple: 0.08,
  orange: 0.08,
  cake: 0.12,
  chair: 0.9,
  couch: 0.85,
  potted_plant: 0.5,
  bed: 0.6,
  dining_table: 0.75,
  toilet: 0.75,
  tv: 0.6,
  laptop: 0.25,
  mouse: 0.04,
  remote: 0.18,
  cell_phone: 0.15,
  microwave: 0.3,
  oven: 0.9,
  toaster: 0.2,
  sink: 0.25,
  refrigerator: 1.75,
  book: 0.23,
  clock: 0.3,
  vase: 0.3,
  scissors: 0.18,
  teddy_bear: 0.35,
  hair_drier: 0.25,
  toothbrush: 0.19,
  traffic_light: 1.0,
};

/** Typical widths (m), used when the box height is cut by the frame edge. */
const WIDTH_M: Readonly<Record<string, number>> = {
  person: 0.5,
  chair: 0.5,
  couch: 1.9,
  bed: 1.5,
  dining_table: 1.2,
  bench: 1.4,
  toilet: 0.4,
  refrigerator: 0.75,
  tv: 1.0,
  laptop: 0.33,
  oven: 0.6,
  microwave: 0.5,
  sink: 0.5,
  suitcase: 0.45,
  backpack: 0.3,
  potted_plant: 0.4,
  bottle: 0.08,
  cup: 0.09,
  cell_phone: 0.075,
  car: 1.8,
  bus: 2.5,
  truck: 2.5,
  auto_rickshaw: 1.4,
  motorcycle_scooter: 0.8,
};

const normalizedTable = (table: Readonly<Record<string, number>>): Map<string, number> =>
  new Map(Object.entries(table).map(([k, v]) => [normalizeLabel(k), v]));
const EVERYDAY_HEIGHTS = normalizedTable(EVERYDAY_HEIGHT_M);
const WIDTHS = normalizedTable(WIDTH_M);

/** Real-world height prior for a label (hazard table first, then everyday objects). */
export function heightPriorM(label: string): number {
  return (
    E.OBJECT_HEIGHT_M[label] ??
    EVERYDAY_HEIGHTS.get(normalizeLabel(label)) ??
    E.DEFAULT_OBJECT_HEIGHT_M
  );
}

/** Monocular distance from the box height alone. */
export function distanceFromHeightM(label: string, heightRatio: number): number {
  if (heightRatio <= 0) return Infinity;
  return heightPriorM(label) / (frameSpans().v * heightRatio);
}

/** A box edge this close to the frame edge counts as cut off. */
const EDGE = 0.02;

/**
 * Best monocular distance for a box: from its height, or, when the frame cuts the box top or
 * bottom (so the visible height is too small), from its width if that is fully visible.
 */
export function estimateBoxDistanceM(
  label: string,
  bbox: Pick<NormalizedBoundingBox, 'x' | 'y' | 'width' | 'height'>,
): number {
  const fromHeight = distanceFromHeightM(label, bbox.height);
  const cutVertically = bbox.y <= EDGE || bbox.y + bbox.height >= 1 - EDGE;
  if (!cutVertically) return fromHeight;
  const width = WIDTHS.get(normalizeLabel(label));
  const cutHorizontally = bbox.x <= EDGE || bbox.x + bbox.width >= 1 - EDGE;
  if (width === undefined || cutHorizontally || bbox.width <= 0) return fromHeight;
  return Math.min(fromHeight, width / (frameSpans().h * bbox.width));
}

/** Distance in walking steps (at least 1). */
export function distanceToSteps(distanceM: number): number | null {
  if (!Number.isFinite(distanceM) || distanceM <= 0) return null;
  return Math.max(1, Math.round(distanceM / E.EGO_STEP_LENGTH_M));
}
