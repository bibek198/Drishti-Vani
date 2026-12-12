import { DRISHTI_CONFIG } from '../../config/constants';
import type { RawDetection } from '../vision/spatialBuffer';
import type { ReplayFrame, ReplayLog } from './replay';

/**
 * Synthetic replay logs built from simple pinhole geometry, so the harness and the engine
 * can be tested without recorded street footage. Each scenario is deterministic (seeded
 * jitter). Real recorded logs use the same JSON format (see replay.ts).
 */

const W = 640;
const H = 480;
const E = DRISHTI_CONFIG.EMERGENCY;
const H_SPAN = 2 * Math.tan((E.CAMERA_HFOV_DEG * Math.PI) / 360);
const V_SPAN = 2 * Math.tan((E.CAMERA_VFOV_DEG * Math.PI) / 360);
/** Chest-mounted camera height above the ground. */
const CAMERA_HEIGHT_M = 1.2;
const FRAME_MS = 250;

/** Deterministic PRNG (mulberry32). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface WorldObject {
  label: string;
  /** Forward distance from the camera, metres. */
  distanceM: number;
  /** Lateral offset, metres (+ = right). */
  offsetM: number;
  widthM: number;
  heightM: number;
  score?: number;
  /** Multiplies the box size (e.g. 1.04 for +8 % area jitter). */
  scale?: number;
}

/** Projects a world object to a COCO-SSD style pixel box (bottom on the ground plane). */
export function project(obj: WorldObject): RawDetection | null {
  if (obj.distanceM <= 0.3) return null;
  const k = obj.scale ?? 1;
  const w = (obj.widthM / (obj.distanceM * H_SPAN)) * k;
  const h = (obj.heightM / (obj.distanceM * V_SPAN)) * k;
  const xc = 0.5 + obj.offsetM / (obj.distanceM * H_SPAN);
  const bottom = Math.min(1, 0.5 + CAMERA_HEIGHT_M / (obj.distanceM * V_SPAN));
  const x = xc - w / 2;
  const y = bottom - h;
  if (x + w <= 0 || x >= 1) return null; // out of view
  return { class: obj.label, score: obj.score ?? 0.85, bbox: [x * W, y * H, w * W, h * H] };
}

/** ±`pct` uniform area jitter → scale factor on each box side. */
function jitter(rand: () => number, pct: number): number {
  return Math.sqrt(1 + (rand() * 2 - 1) * pct);
}

/** Distant car closing at 8 m/s (≈ 29 km/h) straight at a standing user. */
export function approachingCarLog(): ReplayLog {
  const frames: ReplayFrame[] = [];
  const startD = 30;
  const speed = 8;
  for (let t = 0; t <= 3500; t += FRAME_MS) {
    const d = startD - (speed * t) / 1000;
    const det = project({ label: 'car', distanceM: d, offsetM: 0, widthM: 1.8, heightM: 1.5 });
    frames.push({ t, detections: det ? [det] : [], egoSpeedMps: 0 });
  }
  // TTC drops below 4 s at t = 2.5 s... and below 2 s at t = 2.75 s; it should be caught.
  return {
    name: 'approaching-car',
    frameWidth: W,
    frameHeight: H,
    frames,
    events: [{ id: 'car', startMs: 0, endMs: 3500, tier: 'DANGER', kind: 'VEHICLE' }],
  };
}

/** Motorcycle crossing the user's path from the left, 5 m ahead, at 3 m/s. */
export function lateralCrossingLog(): ReplayLog {
  const frames: ReplayFrame[] = [];
  for (let t = 0; t <= 3000; t += FRAME_MS) {
    const offset = -3.2 + (3 * t) / 1000;
    const det = project({
      label: 'motorcycle',
      distanceM: 5,
      offsetM: offset,
      widthM: 1.9,
      heightM: 1.2,
    });
    frames.push({ t, detections: det ? [det] : [], egoSpeedMps: 0 });
  }
  return {
    name: 'lateral-crossing-left',
    frameWidth: W,
    frameHeight: H,
    frames,
    events: [{ id: 'bike', startMs: 0, endMs: 3000, tier: 'DANGER', kind: 'VEHICLE' }],
  };
}

/**
 * User walks at 1.4 m/s along a pavement past a row of parked cars 2.2 m to the right.
 * Boxes jitter ±8 % in area and COCO-SSD flickers car ↔ truck. No alert is expected.
 */
export function walkPastParkedCarsLog(durationMs = 60_000): ReplayLog {
  const rand = seededRandom(7);
  const frames: ReplayFrame[] = [];
  const speed = 1.4;
  const spacing = 6;
  for (let t = 0; t <= durationMs; t += FRAME_MS) {
    const walked = (speed * t) / 1000;
    const detections: RawDetection[] = [];
    for (let i = 0; i < 200; i++) {
      const d = 4 + i * spacing - walked;
      if (d < 0.5 || d > 25) continue;
      const det = project({
        label: rand() < 0.25 ? 'truck' : 'car',
        distanceM: d,
        offsetM: 2.2,
        widthM: 1.8,
        heightM: 1.5,
        scale: jitter(rand, 0.08),
      });
      if (det) detections.push(det);
    }
    frames.push({ t, detections, egoSpeedMps: speed });
  }
  return { name: 'walk-past-parked-cars', frameWidth: W, frameHeight: H, frames, events: [] };
}

/** Standing user, parked car 4 m ahead filling the centre, ±8 % box jitter. No alert. */
export function parkedCarJitterLog(durationMs = 60_000): ReplayLog {
  const rand = seededRandom(11);
  const frames: ReplayFrame[] = [];
  for (let t = 0; t <= durationMs; t += FRAME_MS) {
    const det = project({
      label: rand() < 0.2 ? 'truck' : 'car',
      distanceM: 4,
      offsetM: 0.3,
      widthM: 1.8,
      heightM: 1.5,
      scale: jitter(rand, 0.08),
    });
    frames.push({ t, detections: det ? [det] : [], egoSpeedMps: 0 });
  }
  return { name: 'parked-car-jitter', frameWidth: W, frameHeight: H, frames, events: [] };
}

/** User walks at 1.4 m/s straight toward a fire hydrant: expect an OBSTACLE caution. */
export function walkTowardHydrantLog(): ReplayLog {
  const frames: ReplayFrame[] = [];
  const speed = 1.4;
  let eventStart = -1;
  for (let t = 0; t <= 4000; t += FRAME_MS) {
    const d = 6 - (speed * t) / 1000;
    if (eventStart < 0 && d < E.OBSTACLE_CAUTION_DISTANCE_M) eventStart = t;
    const det = project({
      label: 'fire hydrant',
      distanceM: d,
      offsetM: 0.1,
      widthM: 0.4,
      heightM: 0.8,
    });
    frames.push({ t, detections: det ? [det] : [], egoSpeedMps: speed });
  }
  return {
    name: 'walk-toward-hydrant',
    frameWidth: W,
    frameHeight: H,
    frames,
    events: [{ id: 'hydrant', startMs: eventStart, endMs: 4000, kind: 'OBSTACLE' }],
  };
}

export function syntheticReplayLogs(): ReplayLog[] {
  return [
    approachingCarLog(),
    lateralCrossingLog(),
    walkPastParkedCarsLog(),
    parkedCarJitterLog(),
    walkTowardHydrantLog(),
  ];
}
