import type { DetectedObjectRecord, ProximityTier, SpatialSector } from '../../contracts';

export interface RecordSpec {
  id?: string;
  /** Box centre, normalized. */
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  confidence?: number;
  t: number;
}

/** Test-only: builds a tracked detection the way the spatial buffer would. */
export function makeRecord(label: string, spec: RecordSpec): DetectedObjectRecord {
  const x = spec.x ?? 0.5;
  const y = spec.y ?? 0.5;
  const w = spec.w ?? 0.2;
  const h = spec.h ?? 0.2;
  const area = w * h;
  const proximity: ProximityTier = area > 0.25 ? 'CLOSE' : area >= 0.08 ? 'MID' : 'FAR';
  const sector: SpatialSector = x < 0.35 ? 'LEFT' : x > 0.65 ? 'RIGHT' : 'CENTER';
  const confidence = spec.confidence ?? 0.9;
  return {
    trackId: spec.id ?? `${label}-1`,
    label,
    confidence,
    bbox: {
      x: x - w / 2,
      y: y - h / 2,
      width: w,
      height: h,
      xCenter: x,
      yCenter: y,
      areaRatio: area,
    },
    spatial: { sector, proximity, confidence },
    timestamp: spec.t,
  };
}
