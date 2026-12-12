import { describe, expect, it } from 'vitest';
import {
  EgoMotionEstimator,
  StaticEgoMotion,
  type DeviceMotionLike,
  type MotionEventTarget,
} from './egoMotion';

const G = 9.81;
const HZ = 60;

/** Feeds `seconds` of 60 Hz accelerometer data with vertical bounce at `cadenceHz`. */
function feed(ego: EgoMotionEstimator, seconds: number, cadenceHz: number, amplitude = 2.5) {
  let t = 0;
  for (let i = 0; i < seconds * HZ; i++) {
    t = (i * 1000) / HZ;
    const bounce = cadenceHz > 0 ? amplitude * Math.sin(2 * Math.PI * cadenceHz * (t / 1000)) : 0;
    const noise = 0.05 * Math.sin(i * 1.7);
    ego.ingest({ timestamp: t, x: 0.2, y: G + bounce + noise, z: 0.3 });
  }
  return t;
}

describe('EgoMotionEstimator', () => {
  it('is UNKNOWN without any sensor data', () => {
    const ego = new EgoMotionEstimator({ now: () => 0 });
    expect(ego.getWalkingState()).toBe('UNKNOWN');
    expect(ego.getSpeedMps()).toBe(0);
  });

  it('detects walking and estimates speed as cadence × 0.7 m', () => {
    const ego = new EgoMotionEstimator();
    const end = feed(ego, 6, 1.8);
    expect(ego.getWalkingState(end)).toBe('WALKING');
    expect(ego.getCadenceHz(end)).toBeCloseTo(1.8, 1);
    expect(ego.getSpeedMps(end)).toBeCloseTo(1.8 * 0.7, 1);
  });

  it('reports STILL for a phone that is not bouncing, and UNKNOWN once the stream stops', () => {
    const ego = new EgoMotionEstimator();
    const end = feed(ego, 4, 0);
    expect(ego.getWalkingState(end)).toBe('STILL');
    expect(ego.getSpeedMps(end)).toBe(0);
    expect(ego.getWalkingState(end + 5000)).toBe('UNKNOWN');
  });

  it('drops back to STILL shortly after the user stops walking', () => {
    const ego = new EgoMotionEstimator();
    feed(ego, 4, 2);
    // Continue with flat samples for 2 s.
    for (let i = 0; i < 2 * HZ; i++) {
      ego.ingest({ timestamp: 4000 + (i * 1000) / HZ, x: 0.2, y: G, z: 0.3 });
    }
    expect(ego.getWalkingState(6000)).toBe('STILL');
  });

  it('attaches to an injectable devicemotion target (no DOM needed)', () => {
    let clock = 0;
    const listeners = new Set<(e: DeviceMotionLike) => void>();
    const target: MotionEventTarget = {
      addEventListener: (_type, l) => listeners.add(l),
      removeEventListener: (_type, l) => listeners.delete(l),
    };
    const ego = new EgoMotionEstimator({ now: () => clock });
    expect(ego.attach(target)).toBe(true);
    expect(listeners.size).toBe(1);
    for (let i = 0; i < 5 * HZ; i++) {
      clock = (i * 1000) / HZ;
      const y = G + 2.5 * Math.sin(2 * Math.PI * 1.6 * (clock / 1000));
      for (const l of listeners) l({ accelerationIncludingGravity: { x: 0, y, z: 0 } });
    }
    expect(ego.getWalkingState()).toBe('WALKING');
    ego.detach();
    expect(listeners.size).toBe(0);
    expect(new EgoMotionEstimator().attach(null)).toBe(false);
  });

  it('StaticEgoMotion reports speed only while WALKING', () => {
    expect(new StaticEgoMotion('WALKING', 1.2).getSpeedMps()).toBe(1.2);
    expect(new StaticEgoMotion('STILL', 1.2).getSpeedMps()).toBe(0);
  });
});
