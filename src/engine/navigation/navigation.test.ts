import { describe, expect, it } from 'vitest';
import {
  createEventBus,
  type DetectedObjectRecord,
  type EmergencyToneConfig,
} from '../../contracts';
import { makeRecord } from '../memory/testHelpers';
import { FakeHeadingSource } from '../sensors/heading';
import { findFreePath, GUIDE, obstacleColumns } from './freePath';
import { cueFor, tickIntervalMs } from './guideCue';
import { ARRIVE_M, GuideController, SPEECH_GAP_MS, type GuideTimers } from './guideController';

/** A box with its bottom at `bottom` and the given height (bigger = closer). */
const box = (label: string, x: number, h: number, w = 0.25, bottom = 0.95): DetectedObjectRecord =>
  makeRecord(label, { id: `${label}-${x}`, x, y: bottom - h / 2, w, h, t: 0 });

describe('findFreePath', () => {
  it('is clear with nothing in view', () => {
    const p = findFreePath([]);
    expect(p.state).toBe('CLEAR');
    expect(p.aheadM).toBe(Infinity);
    expect(p.columns).toHaveLength(GUIDE.COLUMNS);
  });

  it('steers around an obstacle straight ahead toward the open side', () => {
    const p = findFreePath([box('chair', 0.45, 0.9, 0.3)]);
    expect(p.state).toBe('STEER');
    expect(p.aheadLabel).toBe('chair');
    expect(p.steer).toBeGreaterThan(0); // chair slightly left of centre → go right
    expect(p.steerDeg).toBeGreaterThan(0);
  });

  it('keeps going straight when the obstacle is off to the side', () => {
    expect(findFreePath([box('chair', 0.08, 0.9, 0.15)]).state).toBe('CLEAR');
  });

  it('says blocked when everything close is occupied', () => {
    const wall = [0.15, 0.5, 0.85].map((x) => box('person', x, 0.98, 0.34));
    const p = findFreePath(wall);
    expect(p.state).toBe('BLOCKED');
    expect(p.aheadM).toBeLessThan(GUIDE.BLOCKED_M);
  });

  it('ignores things high up and far away', () => {
    const sign = box('chair', 0.5, 0.2, 0.3, 0.25);
    const far = box('chair', 0.5, 0.05, 0.1);
    expect(obstacleColumns([sign, far]).every((c) => c.clearanceM === Infinity)).toBe(true);
  });

  it('uses metric depth per column when available', () => {
    const depth = [null, null, null, 0.8, null, null, null];
    expect(findFreePath([], depth).aheadM).toBe(0.8);
  });
});

describe('guide cue', () => {
  it('ticks faster as the obstacle gets closer, heartbeat when clear', () => {
    expect(tickIntervalMs(Infinity)).toBeGreaterThan(tickIntervalMs(2.5));
    expect(tickIntervalMs(2.5)).toBeGreaterThan(tickIntervalMs(1));
    expect(cueFor(findFreePath([])).tone.gain?.peak).toBeLessThan(0.2);
  });

  it('pans toward where to walk', () => {
    const p = findFreePath([box('chair', 0.45, 0.9, 0.3)]);
    expect(cueFor(p).tone.pan).toBeCloseTo(p.steer);
  });
});

class FakeTimers implements GuideTimers {
  private queue: Array<{ id: number; at: number; fn: () => void }> = [];
  private next = 1;
  constructor(private readonly clock: { now: number }) {}
  setTimeout(fn: () => void, ms: number): number {
    const id = this.next++;
    this.queue.push({ id, at: this.clock.now + ms, fn });
    return id;
  }
  clearTimeout(id: number): void {
    this.queue = this.queue.filter((t) => t.id !== id);
  }
  advance(ms: number): void {
    const end = this.clock.now + ms;
    for (;;) {
      this.queue.sort((a, b) => a.at - b.at);
      const t = this.queue[0];
      if (!t || t.at > end) break;
      this.queue.shift();
      this.clock.now = t.at;
      t.fn();
    }
    this.clock.now = end;
  }
}

function setup() {
  const clock = { now: 100_000 };
  const timers = new FakeTimers(clock);
  const bus = createEventBus();
  const heading = new FakeHeadingSource(0);
  const played: Array<Partial<EmergencyToneConfig>> = [];
  let stops = 0;
  const spoken: string[] = [];
  const guide = new GuideController({
    bus,
    heading,
    player: {
      play: (cfg) => {
        played.push(cfg ?? {});
        return Promise.resolve();
      },
      stop: () => {
        stops++;
      },
    },
    speak: (text) => spoken.push(text),
    now: () => clock.now,
    timers,
  });
  const frame = (detections: DetectedObjectRecord[]) => {
    bus.emit('vision:frame', { detections, frameProcessingMs: 1, timestamp: clock.now });
  };
  return { clock, timers, bus, heading, guide, played, spoken, frame, stops: () => stops };
}

describe('GuideController', () => {
  it('confirms start and stop, and ticks only while active', () => {
    const s = setup();
    s.guide.start('en-IN');
    expect(s.spoken).toEqual(['Guide on. Walk toward the sound. Say stop guide to end.']);
    s.timers.advance(5000);
    expect(s.played.length).toBeGreaterThan(0);
    s.guide.stop();
    expect(s.spoken.at(-1)).toBe('Guide off.');
    const n = s.played.length;
    s.timers.advance(5000);
    expect(s.played).toHaveLength(n);
  });

  it('announces a steer once the obstacle is stable, rate-limited', () => {
    const s = setup();
    s.guide.start('hi-IN');
    s.timers.advance(SPEECH_GAP_MS);
    s.frame([box('chair', 0.45, 0.9, 0.3)]);
    expect(s.spoken).toHaveLength(1); // one frame is not enough
    s.frame([box('chair', 0.45, 0.9, 0.3)]);
    expect(s.spoken.at(-1)).toBe('Kursi aage, thoda daayein chaliye.');
    s.timers.advance(600);
    expect(s.played.at(-1)?.pan).toBeGreaterThan(0);
    // Clears again quickly: not repeated within the speech gap.
    s.frame([]);
    s.frame([]);
    expect(s.spoken).toHaveLength(2);
  });

  it('pauses ticks during a hazard alert', () => {
    const s = setup();
    s.guide.start('en-IN');
    s.bus.emit('hazard:looming', {
      isHazardActive: true,
      hazardClass: 'car',
      loomingVector: null,
      alertTimestamp: s.clock.now,
      isCooldownLocked: false,
      dispatchedWarning: 'Stop! Car ahead!',
    });
    expect(s.stops()).toBeGreaterThan(0);
    s.timers.advance(3000);
    expect(s.played).toHaveLength(0);
  });

  it('beacons toward a target, holds its bearing when the user turns, and stops on arrival', () => {
    const s = setup();
    s.guide.start('en-IN', 'chair');
    expect(s.spoken[0]).toBe('Okay, guiding you to the chair. Walk toward the sound.');
    s.frame([box('chair', 0.9, 0.3, 0.1)]); // far, to the right
    s.timers.advance(1500);
    expect(s.played.at(-1)?.pan).toBeGreaterThan(0);
    s.heading.set(30); // user turned right toward it
    s.timers.advance(1500);
    expect(Math.abs(s.played.at(-1)?.pan ?? 1)).toBeLessThan(0.3);
    expect(s.guide.getState().targetM).toBeGreaterThan(ARRIVE_M);
    s.frame([box('chair', 0.5, 0.99, 0.5)]); // right in front
    expect(s.guide.isActive()).toBe(false);
    expect(s.spoken.at(-1)).toBe('You have arrived. The chair is in front of you.');
  });

  it('uses measured depth for the target distance when ARCore depth is on', () => {
    const s = setup();
    s.guide.start('en-IN', 'chair');
    // A small box would be "far" by its height; measured depth says it is 1 m away.
    s.guide.setDepthSource({ columns: () => null, boxDistance: () => 1.0 });
    s.frame([box('chair', 0.5, 0.3, 0.2)]);
    expect(s.guide.isActive()).toBe(false);
    expect(s.spoken.at(-1)).toBe('You have arrived. The chair is in front of you.');
  });

  it('steers from depth columns alone (no detections)', () => {
    const s = setup();
    s.guide.start('en-IN');
    s.guide.setDepthSource({
      columns: () => [null, null, 1.2, 1.2, 1.2, null, null],
      boxDistance: () => null,
    });
    s.guide.onFrame([]);
    expect(s.guide.getState().pathState).toBe('STEER');
  });

  it('says once when the target is not found, and stops on the privacy curtain', () => {
    const s = setup();
    s.guide.start('hi-IN', 'chair');
    s.timers.advance(7000);
    s.frame([]);
    s.frame([]);
    expect(s.spoken.filter((t) => t.includes('nahi dikh raha'))).toHaveLength(1);
    s.bus.emit('curtain:toggled', { enabled: true });
    expect(s.guide.isActive()).toBe(false);
  });
});
