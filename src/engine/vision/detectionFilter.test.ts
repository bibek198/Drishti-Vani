import { describe, expect, it } from 'vitest';
import { filterImplausibleDetections } from './detectionFilter';
import type { RawDetection } from './spatialBuffer';

const W = 640;
const H = 480;
const det = (cls: string, score: number, bbox: RawDetection['bbox']): RawDetection => ({
  class: cls,
  score,
  bbox,
});
const person = det('person', 0.9, [150, 40, 340, 440]);

describe('filterImplausibleDetections', () => {
  it('drops a "hot dog" printed on a T-shirt', () => {
    const shirt = det('hot dog', 0.55, [250, 330, 150, 60]);
    expect(filterImplausibleDetections([person, shirt], W, H)).toEqual([person]);
  });

  it('keeps a phone held by the person and a car behind them', () => {
    const phone = det('cell phone', 0.5, [300, 200, 40, 70]);
    const car = det('car', 0.6, [0, 100, 640, 300]);
    expect(filterImplausibleDetections([person, phone, car], W, H)).toHaveLength(3);
  });

  it('needs high confidence for navigation-irrelevant classes anywhere', () => {
    expect(filterImplausibleDetections([det('kite', 0.6, [10, 10, 50, 50])], W, H)).toEqual([]);
    expect(filterImplausibleDetections([det('kite', 0.8, [10, 10, 50, 50])], W, H)).toHaveLength(1);
  });

  it('drops low-confidence frame-filling boxes except large real things', () => {
    const wallAsTv = det('suitcase', 0.5, [0, 0, 640, 480]);
    const closePerson = det('person', 0.5, [0, 0, 640, 480]);
    expect(filterImplausibleDetections([wallAsTv, closePerson], W, H)).toEqual([closePerson]);
  });
});
