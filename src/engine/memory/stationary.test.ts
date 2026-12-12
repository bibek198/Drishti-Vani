import { describe, expect, it } from 'vitest';
import { StationaryEstimator } from './stationary';

const at = (x: number) => new Map([['a', { x, y: 0.5 }]]);

describe('StationaryEstimator', () => {
  it('needs a full window of evidence', () => {
    const s = new StationaryEstimator(2000);
    s.push(0, 10, at(0.5));
    expect(s.isStationary(0)).toBeNull();
  });

  it('still: steady heading and objects', () => {
    const s = new StationaryEstimator(2000);
    for (let t = 0; t <= 2000; t += 250) s.push(t, 10 + (t % 500 === 0 ? 2 : -2), at(0.5));
    expect(s.isStationary(2000)).toBe(true);
  });

  it('moving: heading swings or objects drift', () => {
    const turn = new StationaryEstimator(2000);
    for (let t = 0; t <= 2000; t += 250) turn.push(t, t / 20, at(0.5));
    expect(turn.isStationary(2000)).toBe(false);

    const walk = new StationaryEstimator(2000);
    for (let t = 0; t <= 2000; t += 250) walk.push(t, null, at(0.2 + t / 4000));
    expect(walk.isStationary(2000)).toBe(false);
  });

  it('handles the 359°→1° wrap and no evidence', () => {
    const s = new StationaryEstimator(2000);
    for (let t = 0; t <= 2000; t += 500) s.push(t, t % 1000 === 0 ? 359 : 1, new Map());
    expect(s.isStationary(2000)).toBe(true);
    const none = new StationaryEstimator(2000);
    for (let t = 0; t <= 2000; t += 500) none.push(t, null, new Map());
    expect(none.isStationary(2000)).toBeNull();
    none.clear();
  });
});
