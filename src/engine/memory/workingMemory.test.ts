import { describe, expect, it } from 'vitest';
import { FakeHeadingSource, relativeDirection } from '../sensors/heading';
import { makeRecord } from './testHelpers';
import { WorkingMemory } from './workingMemory';

describe('WorkingMemory (L1)', () => {
  it('stores world bearings and step distances', () => {
    const heading = new FakeHeadingSource(100);
    const wm = new WorkingMemory({ heading });
    const [obs] = wm.ingest([makeRecord('bottle', { x: 0.9, w: 0.6, h: 0.6, t: 1000 })], 1000);
    expect(obs?.bearingDeg).toBeCloseTo(126);
    expect(obs?.distanceSteps).toBe(1);
    expect(obs?.proximity).toBe('CLOSE');
  });

  it('keeps objects for 30 s, then forgets', () => {
    const wm = new WorkingMemory({ heading: new FakeHeadingSource(0) });
    wm.ingest([makeRecord('bottle', { t: 0 })], 0);
    expect(wm.find('bottle', 29_000)?.fresh).toBe(false);
    expect(wm.find('bottle', 1000)?.fresh).toBe(true);
    wm.ingest([], 31_000);
    expect(wm.find('bottle', 31_000)).toBeNull();
    expect(wm.size).toBe(0);
  });

  it('direction survives a turn', () => {
    const heading = new FakeHeadingSource(0);
    const wm = new WorkingMemory({ heading });
    wm.ingest([makeRecord('bottle', { x: 0.9, t: 0 })], 0);
    heading.set(180);
    const r = wm.find('bottle', 2000);
    expect(r && relativeDirection(r.observation.bearingDeg, wm.currentHeading())).toBe('behind');
  });

  it('falls back to camera-relative without a heading sensor', () => {
    const wm = new WorkingMemory({ heading: new FakeHeadingSource(null) });
    wm.ingest([makeRecord('cup', { x: 0.1, t: 0 })], 0);
    const r = wm.find('cup', 0);
    expect(r && relativeDirection(r.observation.bearingDeg, wm.currentHeading())).toBe('left');
  });

  it('does not return objects below the speaking floor, but keeps peak confidence', () => {
    const wm = new WorkingMemory({ heading: new FakeHeadingSource(0) });
    wm.ingest([makeRecord('cup', { confidence: 0.4, t: 0 })], 0);
    expect(wm.find('cup', 0)).toBeNull();
    expect(wm.getAll(0)).toHaveLength(1);
    wm.ingest([makeRecord('cup', { confidence: 0.7, t: 100 })], 100);
    wm.ingest([makeRecord('cup', { confidence: 0.45, t: 200 })], 200);
    expect(wm.find('cup', 200)?.observation.confidence).toBe(0.7);
  });

  it('prefers the closest fresh match', () => {
    const wm = new WorkingMemory({ heading: new FakeHeadingSource(0) });
    wm.ingest(
      [
        makeRecord('chair', { id: 'a', w: 0.1, h: 0.1, t: 0 }),
        makeRecord('chair', { id: 'b', w: 0.4, h: 0.4, t: 0 }),
      ],
      0,
    );
    expect(wm.find('chair', 500)?.observation.trackId).toBe('b');
  });

  it('picks the most central close object for teach mode', () => {
    const wm = new WorkingMemory({ heading: new FakeHeadingSource(0) });
    wm.ingest(
      [
        makeRecord('cup', { id: 'side', x: 0.1, w: 0.3, h: 0.3, t: 0 }),
        makeRecord('book', { id: 'mid', x: 0.5, w: 0.3, h: 0.3, t: 0 }),
      ],
      0,
    );
    expect(wm.mostCentralClose(500, 1500)?.trackId).toBe('mid');
    expect(wm.mostCentralClose(5000, 1500)).toBeNull();
    expect(wm.getByTrackId('mid', 100)?.label).toBe('book');
    wm.clear();
    expect(wm.getAll(0)).toEqual([]);
  });
});
