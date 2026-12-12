/* eslint-disable @typescript-eslint/no-non-null-assertion -- fixtures index elements the scenario guarantees */
import { describe, expect, it } from 'vitest';
import type { DetectedObjectRecord, LanguageTag } from '../../../contracts';
import { countWords } from '../../audio/brevity';
import {
  composeAlertText,
  composeDepthAlertText,
  DEPTH_ALERT_PHRASES,
} from '../../safety/emergencyCallout';
import { HazardEngine, type HazardDecision } from '../../safety/hazardEngine';
import { StaticEgoMotion } from '../../sensors/egoMotion';
import { analyzeDepthMap, createDepthObservation } from './depthHazards';
import { flatGround, renderDepthMap, stepDown, type SyntheticScene } from './syntheticDepth';
import {
  DEPTH_HAZARD_KINDS,
  DEPTH_LABELS,
  type DepthHazardCandidate,
  type DepthObservation,
  type DepthProvider,
} from './types';

const W = 182;
const H = 252;
const K = 10;

class FakeDepth implements DepthProvider {
  obs: DepthObservation | null = null;
  getObservation(): DepthObservation | null {
    return this.obs;
  }
}

function observe(scene: SyntheticScene, t: number): DepthObservation {
  const map = renderDepthMap(scene, {
    width: W,
    height: H,
    disparityScale: K,
    noise: 0.01,
    seed: t,
    timestamp: t,
  });
  return createDepthObservation(map, K, analyzeDepthMap(map, { scale: K }));
}

/** Depth at 2.5 FPS, detector at 10 FPS: returns every decision. */
function run(
  sceneAt: (t: number) => SyntheticScene,
  durationMs: number,
  ego = new StaticEgoMotion('WALKING', 1.0),
): { decisions: HazardDecision[]; engine: HazardEngine } {
  const depth = new FakeDepth();
  const engine = new HazardEngine({ ego, depth });
  const decisions: HazardDecision[] = [];
  for (let t = 0; t <= durationMs; t += 100) {
    if (t % 400 === 0) depth.obs = observe(sceneAt(t), t);
    const d = engine.evaluateFrame([], t);
    if (d) {
      engine.latch(d, '', t);
      decisions.push(d);
    }
  }
  return { decisions, engine };
}

describe('depth candidates in the hazard engine', () => {
  it('flat ground: no alert', () => {
    expect(run(() => ({ ground: flatGround() }), 3000).decisions).toEqual([]);
  });

  it('a step down at 1.2 m → DANGER drop-off after depth persistence', () => {
    const { decisions } = run(() => ({ ground: stepDown(1.2, 0.17) }), 2000);
    expect(decisions).toHaveLength(1);
    const a = decisions[0]!.assessment;
    expect(a).toMatchObject({
      tier: 'DANGER',
      kind: 'GROUND',
      reason: 'DROP_OFF',
      label: DEPTH_LABELS.DROP_OFF,
      direction: 'AHEAD',
      distanceSource: 'DEPTH',
    });
    expect(a.distanceM).toBeLessThan(1.5);
    // 2 of 3 depth frames: the second depth frame (t = 400 ms) fires.
    expect(decisions[0]!.record.timestamp).toBe(400);
  });

  it('a step down at 3 m → no DANGER (beyond the caution range: silent)', () => {
    const { decisions } = run(() => ({ ground: stepDown(3, 0.17) }), 3000);
    expect(decisions.some((d) => d.assessment.tier === 'DANGER')).toBe(false);
    expect(decisions).toEqual([]);
  });

  it('walking towards stairs: CAUTION first, then DANGER below 1.5 m', () => {
    // Edge starts 3 m away, user walks at 0.8 m/s.
    const { decisions } = run((t) => ({ ground: stepDown(3 - 0.8 * (t / 1000), 0.17) }), 2600);
    const tiers = decisions.map((d) => d.assessment.tier);
    expect(tiers[0]).toBe('CAUTION');
    expect(tiers).toContain('DANGER');
    const danger = decisions.find((d) => d.assessment.tier === 'DANGER')!;
    expect(danger.assessment.distanceM).toBeGreaterThan(1.0);
    expect(danger.assessment.distanceM).toBeLessThan(1.5);
  });

  it('standing still at a drop-off does not nag', () => {
    const still = new StaticEgoMotion('STILL', 0);
    expect(run(() => ({ ground: stepDown(1.2, 0.17) }), 2000, still).decisions).toEqual([]);
  });

  it('no motion sensors (laptop webcam, UNKNOWN) never raises a depth alarm', () => {
    const unknown = new StaticEgoMotion('UNKNOWN', 0);
    expect(run(() => ({ ground: stepDown(1.2, 0.17) }), 2000, unknown).decisions).toEqual([]);
  });

  it('a head-height signboard → OBSTACLE kind, head-height label', () => {
    const board: SyntheticScene = {
      boxes: [{ forward: [0.9, 0.95], lateral: [-0.6, 0.6], height: [1.3, 1.9] }],
    };
    const { decisions } = run(() => board, 1200);
    expect(decisions).toHaveLength(1);
    expect(decisions[0]!.assessment).toMatchObject({
      tier: 'DANGER',
      kind: 'OBSTACLE',
      label: DEPTH_LABELS.HEAD_HEIGHT,
    });
  });

  it('a lone depth frame never fires (persistence)', () => {
    const depth = new FakeDepth();
    const engine = new HazardEngine({ ego: new StaticEgoMotion('WALKING', 1), depth });
    depth.obs = observe({ ground: stepDown(1.2, 0.17) }, 0);
    // Many detector frames over the same depth frame count once.
    for (let t = 0; t < 400; t += 50) expect(engine.evaluateFrame([], t)).toBeNull();
    depth.obs = observe({ ground: flatGround() }, 400);
    expect(engine.evaluateFrame([], 400)).toBeNull();
  });

  it('stale depth is ignored and detaching the provider clears it', () => {
    const depth = new FakeDepth();
    const engine = new HazardEngine({ ego: new StaticEgoMotion('WALKING', 1), depth });
    depth.obs = observe({ ground: stepDown(1.2, 0.17) }, 0);
    engine.evaluateFrame([], 0);
    depth.obs = observe({ ground: stepDown(1.2, 0.17) }, 400);
    expect(engine.evaluateFrame([], 400)).not.toBeNull();
    expect(engine.evaluateFrame([], 400 + 5000)).toBeNull();
    engine.setDepthProvider(null);
    expect(engine.getAssessment('depth:drop_off')).toBeNull();
  });

  it('cooldown: the same drop-off does not re-fire within 3 s', () => {
    const { decisions } = run(() => ({ ground: stepDown(1.2, 0.17) }), 2900);
    expect(decisions).toHaveLength(1);
  });
});

describe('depth distance refinement of tracked detections', () => {
  const record = (t: number, height: number): DetectedObjectRecord => ({
    trackId: 'car-1',
    label: 'car',
    confidence: 0.9,
    bbox: {
      x: 0.4,
      y: 0.4,
      width: 0.2,
      height,
      xCenter: 0.5,
      yCenter: 0.4 + height / 2,
      areaRatio: 0.2 * height,
    },
    spatial: { sector: 'CENTER', proximity: 'MID', confidence: 0.9 },
    timestamp: t,
  });

  it('uses the depth distance and TTC = distance / closing speed', () => {
    let depthDistance = 10;
    const depth: DepthProvider = {
      getObservation: (now) => ({
        timestamp: now - (now % 400),
        candidates: [],
        distanceInBox: () => depthDistance,
      }),
    };
    const engine = new HazardEngine({ ego: new StaticEgoMotion('STILL', 0), depth });
    // Box height stays constant (scale TTC = ∞) but depth says the car closes at 4 m/s.
    for (let t = 0; t <= 1200; t += 100) {
      depthDistance = 10 - 4 * ((t - (t % 400)) / 1000);
      engine.evaluateFrame([record(t, 0.2)], t);
    }
    const a = engine.getAssessment('car-1')!;
    expect(a.distanceSource).toBe('DEPTH');
    expect(a.distanceM).toBeCloseTo(10 - 4 * 1.2, 5);
    expect(a.closingSpeedMps).toBeCloseTo(4, 5);
    expect(a.ttcSec).toBeCloseTo((10 - 4.8) / 4, 5);
    expect(a.tier).toBe('DANGER');
  });

  it('without depth, distance comes from the box (existing behaviour)', () => {
    const engine = new HazardEngine({ ego: new StaticEgoMotion('STILL', 0) });
    engine.evaluateFrame([record(0, 0.2)], 0);
    expect(engine.getAssessment('car-1')?.distanceSource).toBe('BOX');
  });
});

describe('depth alert phrases', () => {
  const languages: LanguageTag[] = ['hi-IN', 'gu-IN', 'en-IN'];

  it('every phrase is ≤ 5 words in every written language', () => {
    for (const kind of DEPTH_HAZARD_KINDS) {
      for (const tier of ['DANGER', 'CAUTION'] as const) {
        for (const language of languages) {
          for (const steps of [1, 3, 9, 14]) {
            const text = composeDepthAlertText(kind, tier, steps, language);
            expect(countWords(text), text).toBeLessThanOrEqual(5);
            expect(text).not.toContain('{');
          }
        }
        expect(DEPTH_ALERT_PHRASES[kind][tier]['en-IN']).toBeTruthy();
      }
    }
  });

  it('speaks the spec phrases', () => {
    expect(composeDepthAlertText('DROP_OFF', 'DANGER', 2, 'hi-IN')).toBe(
      'Ruko! Aage seedhi neeche!',
    );
    expect(composeDepthAlertText('HEAD_HEIGHT', 'DANGER', 1, 'hi-IN')).toBe(
      'Sir neeche karo, saamne daal!',
    );
    expect(composeDepthAlertText('OBSTACLE', 'CAUTION', 3, 'hi-IN')).toBe(
      'Saamne rukaavat, teen kadam.',
    );
    expect(composeDepthAlertText('OBSTACLE', 'CAUTION', 2, 'en-IN')).toBe(
      'Obstacle ahead, 2 steps.',
    );
  });

  it('falls back to en-IN for languages without a phrase', () => {
    const other = 'ta-IN' as LanguageTag;
    expect(composeDepthAlertText('DROP_OFF', 'DANGER', 2, other)).toBe('Stop! Step down ahead!');
    expect(composeDepthAlertText('OBSTACLE', 'CAUTION', 2, other)).toBe('Obstacle ahead, 2 steps.');
  });

  it('composeAlertText routes depth labels to the phrase table', () => {
    const candidate: DepthHazardCandidate = {
      kind: 'DROP_OFF',
      distanceM: 1.2,
      region: { x: 0.3, y: 0.8, width: 0.4, height: 0.1 },
      confidence: 1,
    };
    expect(
      composeAlertText(
        {
          tier: 'DANGER',
          kind: 'GROUND',
          label: DEPTH_LABELS[candidate.kind],
          direction: 'AHEAD',
          steps: 2,
          reason: 'DROP_OFF',
        },
        'gu-IN',
      ),
    ).toBe('Ubha raho! Aagal pagathiya neeche!');
  });
});
