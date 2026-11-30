import { describe, expect, it } from 'vitest';
import type { DetectedObjectRecord, SpatialSector } from '../../contracts';
import { LoomingDetector, evaluateLoomingThreat } from './looming';
import type { AreaSample } from './spatialBuffer';

function rec(
  trackId: string,
  label: string,
  area: number,
  timestamp: number,
  sector: SpatialSector = 'CENTER',
  confidence = 0.9,
): DetectedObjectRecord {
  const side = Math.sqrt(area);
  return {
    trackId,
    label,
    confidence,
    bbox: { x: 0, y: 0, width: side, height: side, xCenter: 0.5, yCenter: 0.5, areaRatio: area },
    spatial: { sector, proximity: 'MID', confidence },
    timestamp,
  };
}

/** Feeds a sequence of (area, t) samples for one track; returns the decision per frame. */
function feed(
  detector: LoomingDetector,
  samples: Array<[number, number]>,
  opts: { trackId?: string; label?: string; sector?: SpatialSector; confidence?: number } = {},
) {
  const trackId = opts.trackId ?? 'car-1';
  const history: AreaSample[] = [];
  return samples.map(([area, t]) => {
    history.push({ areaRatio: area, timestamp: t });
    const r = rec(trackId, opts.label ?? 'car', area, t, opts.sector, opts.confidence);
    return detector.evaluateFrame([r], () => history, t);
  });
}

describe('evaluateLoomingThreat', () => {
  it('computes raw rate and 0.6/0.4 EMA', () => {
    const r = evaluateLoomingThreat(0.09, 0.24, 500, 0);
    expect(r.rawRate).toBeCloseTo(0.3);
    expect(r.smoothedRate).toBeCloseTo(0.18);
    expect(r.isThreat).toBe(true);
    expect(evaluateLoomingThreat(0.1, 0.12, 500, 0.1).smoothedRate).toBeCloseTo(0.064);
  });

  it('flags critical proximity regardless of rate and ignores non-positive dt', () => {
    expect(evaluateLoomingThreat(0.41, 0.41, 250, 0).isThreat).toBe(true);
    expect(evaluateLoomingThreat(0.1, 0.5, 0, 0.05)).toEqual({
      isThreat: false,
      smoothedRate: 0.05,
      rawRate: 0,
    });
  });
});

describe('LoomingDetector', () => {
  it('fires on the PRD Journey C motorcycle (0.09 → 0.24 in 500 ms, CENTER)', () => {
    const d = new LoomingDetector();
    const [first, second] = feed(
      d,
      [
        [0.09, 0],
        [0.24, 500],
      ],
      { label: 'motorcycle' },
    );
    expect(first).toBeNull();
    expect(second?.trigger).toBe('LOOMING');
    expect(second?.vector.expansionRatePerSec).toBeCloseTo(0.3);
    expect(second?.vector.smoothedExpansionRate).toBeCloseTo(0.18);
  });

  it('smooths out single-frame jitter below threshold', () => {
    const d = new LoomingDetector();
    // One noisy jump of +0.04 in 250 ms → raw 0.16, smoothed 0.096 < 0.12
    const out = feed(d, [
      [0.1, 0],
      [0.14, 250],
      [0.13, 500],
    ]);
    expect(out.every((x) => x === null)).toBe(true);
  });

  it('builds up over sustained approach', () => {
    const d = new LoomingDetector();
    const out = feed(d, [
      [0.05, 0],
      [0.08, 250],
      [0.11, 500],
      [0.14, 750],
    ]);
    // raw 0.12/s each frame: EMA 0.072 → 0.1008 → 0.1123... stays below; faster approach fires
    expect(out.every((x) => x === null)).toBe(true);
    const fast = feed(new LoomingDetector(), [
      [0.05, 0],
      [0.1, 250],
      [0.15, 500],
    ]);
    expect(fast[2]).not.toBeNull();
  });

  it('ignores non-vehicle classes, side sectors and low confidence', () => {
    const samples: Array<[number, number]> = [
      [0.05, 0],
      [0.3, 250],
    ];
    expect(feed(new LoomingDetector(), samples, { label: 'person' })[1]).toBeNull();
    expect(feed(new LoomingDetector(), samples, { sector: 'LEFT' })[1]).toBeNull();
    expect(feed(new LoomingDetector(), samples, { confidence: 0.65 })[1]).toBeNull();
    expect(feed(new LoomingDetector(), samples, { label: 'bus' })[1]).not.toBeNull();
  });

  it('fires critical proximity on first sight of a huge centred vehicle', () => {
    const [decision] = feed(new LoomingDetector(), [[0.45, 0]], { label: 'truck' });
    expect(decision?.trigger).toBe('CRITICAL_PROXIMITY');
  });

  it('does not fire for a receding vehicle', () => {
    const out = feed(new LoomingDetector(), [
      [0.3, 0],
      [0.2, 250],
      [0.1, 500],
    ]);
    expect(out.every((x) => x === null)).toBe(true);
  });

  it('resets stale velocity after a tracking gap', () => {
    const d = new LoomingDetector();
    // Fast approach: raw 0.8/s → smoothed 0.48/s (decision returned but not latched).
    const history: AreaSample[] = [
      { areaRatio: 0.05, timestamp: 0 },
      { areaRatio: 0.25, timestamp: 250 },
    ];
    expect(d.evaluateFrame([rec('car-1', 'car', 0.25, 250)], () => history, 250)).not.toBeNull();
    // Reappears 2 s later almost unchanged. Carrying the old EMA would give
    // 0.6·0.005 + 0.4·0.48 ≈ 0.195 (> 0.12, false alarm); reset gives ≈ 0.003.
    history.push({ areaRatio: 0.26, timestamp: 2250 });
    const out = d.evaluateFrame([rec('car-1', 'car', 0.26, 2250)], () => history, 2250);
    expect(out).toBeNull();
  });

  it('latches a 3,000 ms cooldown for the same vehicle', () => {
    const d = new LoomingDetector();
    const history: AreaSample[] = [];
    const step = (area: number, t: number, trackId = 'car-1', label = 'car') => {
      history.push({ areaRatio: area, timestamp: t });
      return d.evaluateFrame([rec(trackId, label, area, t)], () => history, t);
    };
    step(0.05, 0);
    const fired = step(0.15, 250);
    expect(fired).not.toBeNull();
    if (fired) d.latch(fired, 'Rukiye!', 250);
    expect(d.getState(250).isCooldownLocked).toBe(true);

    expect(step(0.25, 500)).toBeNull();
    expect(step(0.35, 3000)).toBeNull();
    expect(d.getState(3249).isHazardActive).toBe(true);
    expect(d.getState(3250).isHazardActive).toBe(false);
    expect(step(0.45, 3250)).not.toBeNull();
  });

  it('allows a different vehicle class on a new track during cooldown', () => {
    const d = new LoomingDetector();
    const [, fired] = feed(
      d,
      [
        [0.05, 0],
        [0.15, 250],
      ],
      { trackId: 'bicycle-1', label: 'bicycle' },
    );
    expect(fired).not.toBeNull();
    if (fired) d.latch(fired, 'Rukiye!', 250);
    // Same class, new track id (tracker jitter): suppressed
    expect(
      feed(
        d,
        [
          [0.3, 500],
          [0.45, 750],
        ],
        { trackId: 'bicycle-2', label: 'bicycle' },
      )[1],
    ).toBeNull();
    // Different class, new track: fresh hazard
    expect(
      feed(
        d,
        [
          [0.1, 500],
          [0.3, 750],
        ],
        { trackId: 'bus-3', label: 'bus' },
      )[1],
    ).not.toBeNull();
  });

  it('picks the most severe of several centred threats', () => {
    const d = new LoomingDetector();
    const h: Record<string, AreaSample[]> = {
      a: [
        { areaRatio: 0.05, timestamp: 0 },
        { areaRatio: 0.12, timestamp: 250 },
      ],
      b: [
        { areaRatio: 0.05, timestamp: 0 },
        { areaRatio: 0.2, timestamp: 250 },
      ],
    };
    const out = d.evaluateFrame(
      [rec('a', 'car', 0.12, 250), rec('b', 'truck', 0.2, 250)],
      (id) => h[id] ?? [],
      250,
    );
    expect(out?.record.trackId).toBe('b');
  });
});
