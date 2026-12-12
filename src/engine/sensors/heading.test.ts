import { describe, expect, it } from 'vitest';
import {
  angleDelta,
  DeviceHeadingSource,
  FakeHeadingSource,
  normalizeDeg,
  relativeDirection,
  xCenterToBearing,
  type OrientationEventTarget,
} from './heading';

class StubTarget implements OrientationEventTarget {
  readonly listeners = new Map<string, Set<(e: Event) => void>>();
  addEventListener(type: string, l: (e: Event) => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(l);
    this.listeners.set(type, set);
  }
  removeEventListener(type: string, l: (e: Event) => void): void {
    this.listeners.get(type)?.delete(l);
  }
  fire(type: string, payload: Record<string, unknown>): void {
    for (const l of this.listeners.get(type) ?? []) l(payload as unknown as Event);
  }
}

describe('heading math', () => {
  it('normalizes and diffs angles', () => {
    expect(normalizeDeg(-10)).toBe(350);
    expect(normalizeDeg(725)).toBe(5);
    expect(angleDelta(350, 10)).toBe(20);
    expect(angleDelta(10, 350)).toBe(-20);
  });

  it('maps xCenter to a world bearing over a 65° FOV', () => {
    expect(xCenterToBearing(0.5, 90)).toBe(90);
    expect(xCenterToBearing(1, 90)).toBeCloseTo(122.5);
    expect(xCenterToBearing(0, 10)).toBeCloseTo(337.5);
  });

  it('converts a bearing back to left / ahead / right / behind', () => {
    expect(relativeDirection(95, 90)).toBe('ahead');
    expect(relativeDirection(120, 90)).toBe('right');
    expect(relativeDirection(40, 90)).toBe('left');
    expect(relativeDirection(270, 90)).toBe('behind');
  });

  it('stays correct after the user turns', () => {
    const bearing = xCenterToBearing(0.9, 0); // object on the right
    expect(relativeDirection(bearing, 0)).toBe('right');
    expect(relativeDirection(bearing, 26)).toBe('ahead'); // turned to face it
    expect(relativeDirection(bearing, 200)).toBe('behind');
  });
});

describe('DeviceHeadingSource', () => {
  it('prefers deviceorientationabsolute (heading = 360 − alpha)', () => {
    const target = new StubTarget();
    const src = new DeviceHeadingSource(target);
    src.start();
    expect(src.getHeading()).toBeNull();
    target.fire('deviceorientationabsolute', { alpha: 90 });
    expect(src.getHeading()).toBe(270);
    expect(src.getQuality()).toBe('compass');
    target.fire('deviceorientation', { alpha: 10, absolute: false });
    expect(src.getHeading()).toBe(270); // relative never overrides a compass
  });

  it('uses webkitCompassHeading on iOS', () => {
    const target = new StubTarget();
    const src = new DeviceHeadingSource(target);
    src.start();
    target.fire('deviceorientation', { alpha: 0, webkitCompassHeading: 45 });
    expect(src.getHeading()).toBe(45);
    expect(src.getQuality()).toBe('compass');
  });

  it('falls back to relative alpha, and to null without sensors', () => {
    const target = new StubTarget();
    const src = new DeviceHeadingSource(target);
    src.start();
    target.fire('deviceorientation', { alpha: 30, absolute: false });
    expect(src.getHeading()).toBe(330);
    expect(src.getQuality()).toBe('relative');
    src.stop();
    expect(target.listeners.get('deviceorientation')?.size).toBe(0);

    const none = new DeviceHeadingSource(null);
    none.start();
    expect(none.getHeading()).toBeNull();
    expect(none.getQuality()).toBe('none');
  });

  it('permission resolves true where no prompt exists', async () => {
    await expect(new DeviceHeadingSource(null).requestPermission()).resolves.toBe(true);
  });
});

describe('FakeHeadingSource', () => {
  it('is settable', () => {
    const f = new FakeHeadingSource(10);
    f.set(-90);
    expect(f.getHeading()).toBe(270);
    f.set(null);
    expect(f.getQuality()).toBe('none');
  });
});
