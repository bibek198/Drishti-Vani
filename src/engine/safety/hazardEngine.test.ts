import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createEventBus,
  type DetectedObjectRecord,
  type HazardTier,
  type LanguageTag,
} from '../../contracts';
import type { EmergencyPlaybackOptions } from '../audio/acousticMutex';
import { StaticEgoMotion } from '../sensors/egoMotion';
import { SpatialRingBuffer, type RawDetection } from '../vision/spatialBuffer';
import { composeAlertText, EmergencyCalloutSystem } from './emergencyCallout';
import {
  corridorHalfWidth,
  estimateDistanceM,
  estimateTtc,
  fitWindow,
  HazardEngine,
  isLowFrameRate,
  hazardClassGroup,
  type HazardDecision,
  type TrackSample,
} from './hazardEngine';
import { project, seededRandom, type WorldObject } from './replayFixtures';

const W = 640;
const H = 480;
const FRAME_MS = 250;
const CAR = { label: 'car', widthM: 1.8, heightM: 1.5 } as const;

function sample(t: number, areaRatio: number): TrackSample {
  const s = Math.sqrt(areaRatio);
  return {
    t,
    x: 0.5 - s / 2,
    y: 0.5 - s / 2,
    width: s,
    height: s,
    xCenter: 0.5,
    areaRatio,
    confidence: 0.9,
  };
}

/** Runs world-object frames through the real tracker and the engine. */
function runEngine(
  frames: ReadonlyArray<{ t: number; objects: WorldObject[] }>,
  ego = new StaticEgoMotion(),
) {
  const engine = new HazardEngine({ ego });
  const buffer = new SpatialRingBuffer();
  const decisions: HazardDecision[] = [];
  const records: DetectedObjectRecord[][] = [];
  for (const f of frames) {
    const dets = f.objects.map(project).filter((d): d is RawDetection => d !== null);
    const recs = buffer.ingestFrame(dets, W, H, f.t);
    records.push(recs);
    const d = engine.evaluateFrame(recs, f.t);
    if (d) {
      engine.latch(d, '', f.t);
      decisions.push(d);
    }
  }
  return { engine, decisions, records };
}

describe('hazard kinematics', () => {
  it('fits TTC = s / (ds/dt) over the window for a constant-speed approach', () => {
    // u = 1/s ∝ distance; collision at t = 3.8 s, last sample at 2.0 s → TTC 1.8 s.
    const samples = [0, 250, 500, 750, 1000, 1250, 1500, 1750, 2000].map((t) => {
      const s = 0.05 / (3.8 - t / 1000);
      return sample(t, s * s);
    });
    expect(estimateTtc(samples.slice(-8)).ttcSec).toBeCloseTo(1.8, 5);
  });

  it('needs at least 4 samples and rejects growth inside the jitter band', () => {
    expect(estimateTtc([sample(0, 0.1), sample(250, 0.2), sample(500, 0.3)]).ttcSec).toBe(Infinity);
    const flat = [0.1, 0.104, 0.098, 0.102, 0.1].map((a, i) => sample(i * 250, a));
    expect(estimateTtc(flat).ttcSec).toBe(Infinity);
  });

  it('fits on 3 samples only when frames are slow (≤ 4 FPS)', () => {
    const at = (gapMs: number) =>
      [0, 1, 2].map((i) => {
        const s = 0.05 / (3 - (i * gapMs) / 1000);
        return sample(i * gapMs, s * s);
      });
    expect(isLowFrameRate(at(250))).toBe(false);
    expect(estimateTtc(at(250)).ttcSec).toBe(Infinity);
    expect(isLowFrameRate(at(400))).toBe(true);
    expect(estimateTtc(at(400)).ttcSec).toBeCloseTo(2.2, 5);
  });

  it('keeps ~1 s frame gaps in the fit at ~1 FPS, but still restarts after a real occlusion', () => {
    const slow = [0, 1100, 2150, 3250].map((t) => sample(t, 0.1));
    expect(fitWindow(slow)).toHaveLength(3); // 2.5 s window, no restart on 1.1 s gaps
    const occluded = [0, 250, 500, 750, 2000, 2250].map((t) => sample(t, 0.1));
    expect(fitWindow(occluded)).toHaveLength(2); // 1.25 s gap at 4 FPS = occlusion
  });

  it('classifies COCO and future Indian hazard classes from config', () => {
    expect(hazardClassGroup('truck')).toBe('VEHICLE');
    expect(hazardClassGroup('auto_rickshaw')).toBe('VEHICLE');
    expect(hazardClassGroup('cow_buffalo')).toBe('ANIMAL');
    expect(hazardClassGroup('horse')).toBe('ANIMAL');
    expect(hazardClassGroup('stairs_down')).toBe('GROUND');
    expect(hazardClassGroup('pothole')).toBe('GROUND');
    expect(hazardClassGroup('person')).toBeNull();
    expect(hazardClassGroup('bottle')).toBeNull();
  });

  it('estimates distance from height priors and widens the corridor when close', () => {
    const det = project({ ...CAR, distanceM: 5, offsetM: 0 });
    expect(det).not.toBeNull();
    if (!det) return;
    expect(estimateDistanceM('car', det.bbox[3] / H)).toBeCloseTo(5, 5);
    expect(corridorHalfWidth(1)).toBeGreaterThan(corridorHalfWidth(10));
  });
});

describe('HazardEngine (required v2 scenarios)', () => {
  it('parked car while the user walks toward it → OBSTACLE, never VEHICLE', () => {
    const frames = [];
    for (let t = 0; t <= 3500; t += FRAME_MS) {
      frames.push({ t, objects: [{ ...CAR, distanceM: 6 - (1.4 * t) / 1000, offsetM: 0 }] });
    }
    const walking = runEngine(frames, new StaticEgoMotion('WALKING', 1.4));
    expect(walking.decisions.length).toBeGreaterThan(0);
    for (const d of walking.decisions) {
      expect(d.assessment.kind).toBe('OBSTACLE');
      expect(d.assessment.tier).toBe('CAUTION');
    }
    const first = walking.decisions[0];
    if (!first) return;
    expect(first.assessment.distanceM).toBeLessThan(2);
    const text = composeAlertText(first.assessment, 'en-IN');
    expect(text).toMatch(/^Car ahead, \d steps?\.$/u);
    expect(text).not.toMatch(/approach/iu);
    expect(composeAlertText(first.assessment, 'hi-IN')).toMatch(/^Gaadi saamne, \w+ kadam\.$/u);

    // Without the IMU the same clip looks like an approaching vehicle: the gate matters.
    const unknown = runEngine(frames, new StaticEgoMotion('UNKNOWN'));
    expect(unknown.decisions.some((d) => d.assessment.kind === 'VEHICLE')).toBe(true);
  });

  it('±8 % box jitter on a parked car → no alert (standing, walking-unknown, adversarial)', () => {
    const rand = seededRandom(3);
    const randomJitter = [];
    const alternating = [];
    for (let i = 0; i < 160; i++) {
      const t = i * FRAME_MS;
      const k = Math.sqrt(1 + (rand() * 2 - 1) * 0.08);
      randomJitter.push({ t, objects: [{ ...CAR, distanceM: 3, offsetM: 0, scale: k }] });
      // Worst case: −8 %, −8 %, +8 %, +8 % … ramps inside the fit window.
      const a = Math.sqrt(i % 4 < 2 ? 0.92 : 1.08);
      alternating.push({ t, objects: [{ ...CAR, distanceM: 3, offsetM: 0, scale: a }] });
    }
    expect(runEngine(randomJitter, new StaticEgoMotion('STILL')).decisions).toHaveLength(0);
    expect(runEngine(randomJitter, new StaticEgoMotion('UNKNOWN')).decisions).toHaveLength(0);
    expect(runEngine(alternating, new StaticEgoMotion('UNKNOWN')).decisions).toHaveLength(0);
  });

  it('at 3 FPS, ±8 % jitter on a parked car still → no alert', () => {
    const rand = seededRandom(7);
    const randomJitter = [];
    const alternating = [];
    for (let i = 0; i < 120; i++) {
      const t = i * 333;
      const k = Math.sqrt(1 + (rand() * 2 - 1) * 0.08);
      randomJitter.push({ t, objects: [{ ...CAR, distanceM: 3, offsetM: 0, scale: k }] });
      const a = Math.sqrt(i % 4 < 2 ? 0.92 : 1.08);
      alternating.push({ t, objects: [{ ...CAR, distanceM: 3, offsetM: 0, scale: a }] });
    }
    expect(runEngine(randomJitter, new StaticEgoMotion('STILL')).decisions).toHaveLength(0);
    expect(runEngine(randomJitter, new StaticEgoMotion('UNKNOWN')).decisions).toHaveLength(0);
    expect(runEngine(alternating, new StaticEgoMotion('UNKNOWN')).decisions).toHaveLength(0);
  });

  it('at 3 FPS, a car closing from 8 m to 3 m in 1.2 s → DANGER within 1.4 s', () => {
    const frames = [];
    for (let t = 0; t <= 2000; t += 333) {
      const d = Math.max(3, 8 - (5 * t) / 1200);
      frames.push({ t, objects: [{ ...CAR, distanceM: d, offsetM: 0 }] });
    }
    const { decisions } = runEngine(frames, new StaticEgoMotion('UNKNOWN'));
    const first = decisions[0];
    expect(first?.assessment.tier).toBe('DANGER');
    expect(first?.assessment.kind).toBe('VEHICLE');
    expect(first?.record.timestamp ?? Infinity).toBeLessThanOrEqual(1400);
  });

  it('distant vehicle closing with TTC 1.8 s → DANGER', () => {
    // Car 30 m away at 10 m/s: true TTC at t is (30 − 10·t) / 10.
    const frames = [];
    for (let t = 0; t <= 1200; t += 200) {
      frames.push({ t, objects: [{ ...CAR, distanceM: 30 - (10 * t) / 1000, offsetM: 0 }] });
    }
    const { engine, decisions, records } = runEngine(frames);
    const trackId = records.at(-1)?.[0]?.trackId ?? '';
    const a = engine.getAssessment(trackId);
    expect(a?.ttcSec).toBeCloseTo(1.8, 3);
    expect(a?.tier).toBe('DANGER');
    expect(a?.kind).toBe('VEHICLE');
    expect(decisions.at(-1)?.assessment.tier).toBe('DANGER');
    // The car is still tiny (< 2 % of the frame): area-rate rules would have missed it.
    expect(records.at(-1)?.[0]?.bbox.areaRatio).toBeLessThan(0.02);
  });
});

describe('EmergencyCalloutSystem with the hazard engine', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function setup(language: LanguageTag = 'en-IN') {
    let clock = 0;
    const bus = createEventBus();
    const buffer = new SpatialRingBuffer();
    const calls: Array<{ text: string; tier?: HazardTier; pan?: number }> = [];
    const system = new EmergencyCalloutSystem({
      bus,
      audio: {
        playEmergency: (text: string, _lang: LanguageTag, opts?: EmergencyPlaybackOptions) => {
          calls.push({ text, tier: opts?.tier, pan: opts?.pan });
          return Promise.resolve('COMPLETED');
        },
      },
      getLanguage: () => language,
      vibrate: () => undefined,
      now: () => clock,
    });
    system.start();
    const frame = (dets: RawDetection[], t: number) => {
      clock = t;
      const records = buffer.ingestFrame(dets, W, H, t);
      bus.emit('vision:frame', { detections: records, frameProcessingMs: 30, timestamp: t });
      return records;
    };
    return { frame, calls };
  }

  it('label flip on the same track → one track ID, no re-fire', () => {
    const { frame, calls } = setup();
    const ids = new Set<string>();
    for (let i = 0, t = 0; t <= 2400; i++, t += 200) {
      const det = project({ ...CAR, distanceM: 25 - (9 * t) / 1000, offsetM: 0 });
      if (!det) continue;
      det.class = i % 2 === 0 ? 'car' : 'truck'; // COCO-SSD flicker every frame
      for (const r of frame([det], t)) ids.add(r.trackId);
    }
    expect(ids.size).toBe(1);
    expect(calls.filter((c) => c.tier === 'DANGER')).toHaveLength(1);
    expect(calls.length).toBeLessThanOrEqual(2); // at most CAUTION → DANGER escalation
  });

  it('lateral crossing from the left → DANGER, panned left', () => {
    const { frame, calls } = setup('en-IN');
    for (let t = 0; t <= 2000; t += FRAME_MS) {
      const det = project({
        label: 'motorcycle',
        distanceM: 5,
        offsetM: -3.2 + (3 * t) / 1000,
        widthM: 1.9,
        heightM: 1.2,
      });
      frame(det ? [det] : [], t);
    }
    expect(calls).toHaveLength(1);
    expect(calls[0]?.tier).toBe('DANGER');
    expect(calls[0]?.pan).toBeLessThan(0);
    expect(calls[0]?.text).toBe('Stop! Bike from left!');
  });

  it('a higher-severity different track may pre-empt a CAUTION cooldown', () => {
    const { frame, calls } = setup('hi-IN');
    for (let t = 0; t <= 2600; t += 200) {
      const slow = project({ ...CAR, distanceM: 12 - (2.5 * t) / 1000, offsetM: 0.2 });
      const crossing =
        t >= 1400
          ? project({
              label: 'motorcycle',
              distanceM: 4,
              offsetM: 3 - (4 * (t - 1400)) / 1000,
              widthM: 1.9,
              heightM: 1.2,
            })
          : null;
      frame(
        [slow, crossing].filter((d): d is RawDetection => d !== null),
        t,
      );
    }
    expect(calls[0]?.tier).toBe('CAUTION');
    const danger = calls.find((c) => c.tier === 'DANGER');
    expect(danger?.text).toBe('Ruko! Daayein se bike!');
    expect(danger?.pan).toBeGreaterThan(0);
    expect(calls.filter((c) => c.text.includes('gaadi'))).toHaveLength(1); // car never re-fires
  });
});
