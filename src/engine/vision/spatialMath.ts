import { DRISHTI_CONFIG } from '../../config/constants';
import type { NormalizedBoundingBox, ProximityTier, SpatialSector } from '../../contracts';

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/** Converts a pixel bbox [x, y, w, h] into frame-relative ratios (TRD §4.1.1). */
export function normalizeBoundingBox(
  [px, py, pw, ph]: readonly [number, number, number, number],
  frameWidth: number,
  frameHeight: number,
): NormalizedBoundingBox {
  if (frameWidth <= 0 || frameHeight <= 0) {
    return { x: 0, y: 0, width: 0, height: 0, xCenter: 0, yCenter: 0, areaRatio: 0 };
  }
  const x = clamp01(px / frameWidth);
  const y = clamp01(py / frameHeight);
  const width = clamp01(Math.min(pw / frameWidth, 1 - x));
  const height = clamp01(Math.min(ph / frameHeight, 1 - y));
  return {
    x,
    y,
    width,
    height,
    xCenter: x + width / 2,
    yCenter: y + height / 2,
    areaRatio: width * height,
  };
}

/**
 * Sector discretization with the 3% hysteresis deadband (TRD §4.1.2 formula).
 * Outer thresholds are checked first so a large jump (LEFT → far right) resolves to RIGHT.
 * A new object inside a deadband is conservatively CENTER (i.e. "in your path").
 */
export function calculateSectorWithHysteresis(
  xCenter: number,
  previousSector?: SpatialSector,
): SpatialSector {
  const delta = DRISHTI_CONFIG.VISION.SECTOR_HYSTERESIS_DEADBAND;
  const leftBound = DRISHTI_CONFIG.VISION.SECTOR_LEFT_BOUNDARY;
  const rightBound = DRISHTI_CONFIG.VISION.SECTOR_RIGHT_BOUNDARY;

  if (xCenter < leftBound - delta) return 'LEFT';
  if (xCenter > rightBound + delta) return 'RIGHT';
  if (previousSector === 'LEFT' && xCenter < leftBound + delta) return 'LEFT';
  if (previousSector === 'RIGHT' && xCenter > rightBound - delta) return 'RIGHT';
  return 'CENTER';
}

/** Proximity tiers by normalized area (TRD §4.1.3). */
export function classifyProximity(areaRatio: number): ProximityTier {
  if (areaRatio > DRISHTI_CONFIG.VISION.PROXIMITY_CLOSE_THRESHOLD) return 'CLOSE';
  if (areaRatio >= DRISHTI_CONFIG.VISION.PROXIMITY_MID_THRESHOLD) return 'MID';
  return 'FAR';
}

export function centroidDistance(
  a: Pick<NormalizedBoundingBox, 'xCenter' | 'yCenter'>,
  b: Pick<NormalizedBoundingBox, 'xCenter' | 'yCenter'>,
): number {
  return Math.hypot(a.xCenter - b.xCenter, a.yCenter - b.yCenter);
}
