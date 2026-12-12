import { describe, expect, it } from 'vitest';
import { computeMeanLuminance } from './luminance';
import { SpatialRingBuffer, type RawDetection } from './spatialBuffer';
import {
  calculateSectorWithHysteresis,
  classifyProximity,
  normalizeBoundingBox,
} from './spatialMath';

const W = 640;
const H = 480;

/** Detection centred at normalized (cx, cy) with normalized size (w, h). */
function det(label: string, cx: number, cy = 0.5, w = 0.1, h = 0.2, score = 0.9): RawDetection {
  return { class: label, score, bbox: [(cx - w / 2) * W, (cy - h / 2) * H, w * W, h * H] };
}

describe('spatial math', () => {
  it('normalizes pixel boxes and derives centroid and area', () => {
    const b = normalizeBoundingBox([64, 48, 320, 240], W, H);
    expect(b.x).toBeCloseTo(0.1);
    expect(b.width).toBeCloseTo(0.5);
    expect(b.xCenter).toBeCloseTo(0.35);
    expect(b.yCenter).toBeCloseTo(0.35);
    expect(b.areaRatio).toBeCloseTo(0.25);
  });

  it('clamps boxes that spill outside the frame', () => {
    const b = normalizeBoundingBox([600, -10, 200, 100], W, H);
    expect(b.x + b.width).toBeLessThanOrEqual(1);
    expect(b.y).toBe(0);
  });

  it('classifies sectors outside the deadband regardless of history', () => {
    expect(calculateSectorWithHysteresis(0.2)).toBe('LEFT');
    expect(calculateSectorWithHysteresis(0.5)).toBe('CENTER');
    expect(calculateSectorWithHysteresis(0.8)).toBe('RIGHT');
    expect(calculateSectorWithHysteresis(0.9, 'LEFT')).toBe('RIGHT');
    expect(calculateSectorWithHysteresis(0.1, 'RIGHT')).toBe('LEFT');
  });

  it('applies the 3% hysteresis deadband at both boundaries', () => {
    // New object in the deadband is conservatively CENTER.
    expect(calculateSectorWithHysteresis(0.34)).toBe('CENTER');
    expect(calculateSectorWithHysteresis(0.66)).toBe('CENTER');
    // Sticky while inside the deadband.
    expect(calculateSectorWithHysteresis(0.37, 'LEFT')).toBe('LEFT');
    expect(calculateSectorWithHysteresis(0.33, 'CENTER')).toBe('CENTER');
    expect(calculateSectorWithHysteresis(0.63, 'RIGHT')).toBe('RIGHT');
    // Leaves only once past the far edge.
    expect(calculateSectorWithHysteresis(0.39, 'LEFT')).toBe('CENTER');
    expect(calculateSectorWithHysteresis(0.61, 'RIGHT')).toBe('CENTER');
  });

  it('assigns proximity tiers at the 8% and 25% thresholds', () => {
    expect(classifyProximity(0.3)).toBe('CLOSE');
    expect(classifyProximity(0.25)).toBe('MID');
    expect(classifyProximity(0.08)).toBe('MID');
    expect(classifyProximity(0.079)).toBe('FAR');
  });
});

describe('SpatialRingBuffer', () => {
  it('keeps a stable track id as an object moves slightly', () => {
    const buf = new SpatialRingBuffer();
    const [a] = buf.ingestFrame([det('bottle', 0.5)], W, H, 0);
    const [b] = buf.ingestFrame([det('bottle', 0.55)], W, H, 250);
    expect(a?.trackId).toBeDefined();
    expect(b?.trackId).toBe(a?.trackId);
    expect(buf.getAreaHistory(a?.trackId ?? '')).toHaveLength(2);
  });

  it('keeps two same-class objects as distinct tracks', () => {
    const buf = new SpatialRingBuffer();
    const first = buf.ingestFrame([det('bottle', 0.2), det('bottle', 0.8)], W, H, 0);
    const second = buf.ingestFrame([det('bottle', 0.78), det('bottle', 0.22)], W, H, 250);
    const ids0 = first.map((r) => r.trackId);
    expect(new Set(ids0).size).toBe(2);
    expect(second[0]?.trackId).toBe(first[1]?.trackId);
    expect(second[1]?.trackId).toBe(first[0]?.trackId);
  });

  it('starts a new track when the jump exceeds the gate', () => {
    const buf = new SpatialRingBuffer();
    const [a] = buf.ingestFrame([det('bottle', 0.2)], W, H, 0);
    const [b] = buf.ingestFrame([det('bottle', 0.6)], W, H, 250);
    expect(b?.trackId).not.toBe(a?.trackId);
  });

  it('is class-agnostic: car ↔ truck flicker keeps one track with the majority label', () => {
    const buf = new SpatialRingBuffer();
    const labels = ['car', 'truck', 'car', 'bus', 'car', 'truck', 'car'];
    const ids = labels.map((label, i) => {
      const [r] = buf.ingestFrame([det(label, 0.5, 0.5, 0.3, 0.3)], W, H, i * 250);
      expect(r?.label).toBe('car');
      return r?.trackId;
    });
    expect(new Set(ids).size).toBe(1);
    expect(buf.findByLabel('car')?.record.trackId).toBe(ids[0]);
  });

  it('switches label only when the vote changes', () => {
    const buf = new SpatialRingBuffer();
    buf.ingestFrame([det('car', 0.5, 0.5, 0.3, 0.3)], W, H, 0);
    let last;
    for (let i = 1; i <= 3; i++) {
      [last] = buf.ingestFrame([det('truck', 0.5, 0.5, 0.3, 0.3)], W, H, i * 250);
    }
    expect(last?.label).toBe('truck');
  });

  it('prefers the same-class track when two objects overlap', () => {
    const buf = new SpatialRingBuffer();
    const first = buf.ingestFrame([det('bottle', 0.45), det('cup', 0.55)], W, H, 0);
    const second = buf.ingestFrame([det('cup', 0.55), det('bottle', 0.45)], W, H, 250);
    expect(second[0]?.trackId).toBe(first[1]?.trackId);
    expect(second[1]?.trackId).toBe(first[0]?.trackId);
  });

  it('follows a fast lateral mover with constant-velocity prediction', () => {
    const buf = new SpatialRingBuffer();
    // 0.13 per frame, accelerating to 0.2: beyond the raw 0.15 gate, inside the predicted one.
    const xs = [0.1, 0.23, 0.38, 0.56, 0.76];
    const ids = xs.map(
      (x, i) => buf.ingestFrame([det('motorcycle', x)], W, H, i * 250)[0]?.trackId,
    );
    expect(new Set(ids).size).toBe(1);
  });

  it('stores box geometry with each history sample', () => {
    const buf = new SpatialRingBuffer();
    const [a] = buf.ingestFrame([det('car', 0.3, 0.5, 0.2, 0.2)], W, H, 0);
    const sample = buf.getAreaHistory(a?.trackId ?? '')[0];
    expect(sample?.xCenter).toBeCloseTo(0.3);
    expect(sample?.height).toBeCloseTo(0.2);
  });

  it('carries sector hysteresis across frames for the same track', () => {
    const buf = new SpatialRingBuffer();
    buf.ingestFrame([det('chair', 0.2)], W, H, 0);
    buf.ingestFrame([det('chair', 0.3)], W, H, 250);
    const [r] = buf.ingestFrame([det('chair', 0.37)], W, H, 500);
    expect(r?.spatial.sector).toBe('LEFT');
  });

  it('drops detections below the 0.35 confidence floor', () => {
    const buf = new SpatialRingBuffer();
    expect(buf.ingestFrame([det('cup', 0.5, 0.5, 0.1, 0.1, 0.3)], W, H, 0)).toHaveLength(0);
  });

  it('moves tracks from active to decay horizon and evicts after 8 s', () => {
    const buf = new SpatialRingBuffer();
    buf.ingestFrame([det('bottle', 0.8)], W, H, 0);

    expect(buf.findByLabel('bottle', 2_000)?.horizon).toBe('ACTIVE');
    expect(buf.getActive(3_000)).toHaveLength(1);

    const recall = buf.findByLabel('bottle', 4_000);
    expect(recall?.horizon).toBe('DECAY');
    expect(recall?.ageMs).toBe(4_000);
    expect(recall?.record.spatial.sector).toBe('RIGHT');
    expect(buf.getActive(4_000)).toHaveLength(0);

    expect(buf.findByLabel('bottle', 8_001)).toBeNull();
    buf.ingestFrame([], W, H, 8_001);
    expect(buf.size).toBe(0);
  });

  it('prefers the closest, most confident active instance', () => {
    const buf = new SpatialRingBuffer();
    buf.ingestFrame(
      [det('person', 0.2, 0.5, 0.1, 0.2), det('person', 0.8, 0.5, 0.4, 0.8)],
      W,
      H,
      0,
    );
    expect(buf.findByLabel('person', 100)?.record.spatial.proximity).toBe('CLOSE');
  });

  it('does not resurrect a decayed track with a new detection', () => {
    const buf = new SpatialRingBuffer();
    const [a] = buf.ingestFrame([det('bottle', 0.5)], W, H, 0);
    const [b] = buf.ingestFrame([det('bottle', 0.5)], W, H, 5_000);
    expect(b?.trackId).not.toBe(a?.trackId);
  });

  it('flags low light from luminance', () => {
    const buf = new SpatialRingBuffer();
    buf.setSceneLuminance(30);
    expect(buf.snapshot(0).isLowLight).toBe(true);
    buf.setSceneLuminance(120);
    expect(buf.isLowLight()).toBe(false);
  });
});

describe('luminance', () => {
  it('computes BT.601 mean luma', () => {
    const white = new Uint8ClampedArray([255, 255, 255, 255, 255, 255, 255, 255]);
    const black = new Uint8ClampedArray([0, 0, 0, 255]);
    expect(computeMeanLuminance(white)).toBeCloseTo(255);
    expect(computeMeanLuminance(black)).toBe(0);
    expect(computeMeanLuminance(new Uint8ClampedArray([255, 0, 0, 255]))).toBeCloseTo(76.245);
  });
});
