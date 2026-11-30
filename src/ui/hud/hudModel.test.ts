import { describe, expect, it } from 'vitest';
import type { DetectedObjectRecord, ProximityTier, SpatialSector } from '../../contracts';
import { computeHudState, formatTag, isThreatRecord } from './hudModel';

function rec(
  trackId: string,
  label: string,
  sector: SpatialSector,
  proximity: ProximityTier = 'MID',
): DetectedObjectRecord {
  return {
    trackId,
    label,
    confidence: 0.9,
    bbox: {
      x: 0.25,
      y: 0.5,
      width: 0.5,
      height: 0.25,
      xCenter: 0.5,
      yCenter: 0.625,
      areaRatio: 0.125,
    },
    spatial: { sector, proximity, confidence: 0.9 },
    timestamp: 0,
  };
}

const base = {
  canvasWidth: 1280,
  canvasHeight: 960,
  isCurtainActive: false,
  isEmergencyAlertActive: false,
  hazardTrackId: null,
};

describe('computeHudState', () => {
  it('places sector dividers at 0.35W and 0.65W', () => {
    const hud = computeHudState({ ...base, active: [] });
    expect(hud.sectorDividers).toEqual({ leftX: 448, rightX: 832 });
  });

  it('projects normalized boxes to canvas pixels', () => {
    const hud = computeHudState({ ...base, active: [rec('a', 'bottle', 'CENTER')] });
    expect(hud.renderedBoxes[0]?.boxPixels).toEqual([320, 480, 640, 240]);
  });

  it('colours yellow by default, orange when close, red for threats', () => {
    const hud = computeHudState({
      ...base,
      isEmergencyAlertActive: true,
      hazardTrackId: 'car-9',
      active: [
        rec('b', 'bottle', 'LEFT'),
        rec('c', 'chair', 'RIGHT', 'CLOSE'),
        rec('car-9', 'car', 'CENTER'),
      ],
    });
    expect(hud.renderedBoxes.map((b) => b.color)).toEqual(['#FACC15', '#F97316', '#EF4444']);
    expect(hud.renderedBoxes.map((b) => b.isThreat)).toEqual([false, false, true]);
  });

  it('draws nothing under the privacy curtain', () => {
    const hud = computeHudState({
      ...base,
      isCurtainActive: true,
      active: [rec('a', 'person', 'CENTER')],
    });
    expect(hud.renderedBoxes).toHaveLength(0);
    expect(hud.isCurtainActive).toBe(true);
  });
});

describe('isThreatRecord', () => {
  it('flags the hazard track, or centred vehicles during an emergency only', () => {
    expect(isThreatRecord(rec('x', 'bus', 'CENTER'), false, null)).toBe(false);
    expect(isThreatRecord(rec('x', 'bus', 'CENTER'), true, null)).toBe(true);
    expect(isThreatRecord(rec('x', 'bus', 'LEFT'), true, null)).toBe(false);
    expect(isThreatRecord(rec('x', 'person', 'CENTER'), true, null)).toBe(false);
    expect(isThreatRecord(rec('t', 'bicycle', 'LEFT'), true, 't')).toBe(true);
  });
});

it('formats tags as label [SECTOR | PROXIMITY]', () => {
  expect(formatTag({ label: 'bottle', sector: 'RIGHT', proximity: 'CLOSE' })).toBe(
    'bottle [RIGHT | CLOSE]',
  );
});
