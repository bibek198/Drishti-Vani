import { afterEach, describe, expect, it } from 'vitest';
import {
  distanceToSteps,
  estimateBoxDistanceM,
  frameSpans,
  heightPriorM,
  horizontalFovDeg,
  setCameraFrameSize,
} from './cameraModel';

/** Box of normalized height h for an object `d` metres away, centred. */
const boxAt = (realH: number, d: number, vSpan: number, w = 0.2) => {
  const h = realH / (vSpan * d);
  return { x: 0.5 - w / 2, y: 0.5 - h / 2, width: w, height: h };
};

afterEach(() => {
  setCameraFrameSize(0, 0);
});

describe('camera model', () => {
  it('follows the frame shape: portrait phone vs 16:9 webcam vs default', () => {
    const def = frameSpans();
    setCameraFrameSize(480, 640); // portrait phone
    expect(frameSpans().v).toBeGreaterThan(def.v * 1.3);
    expect(horizontalFovDeg()).toBeLessThan(55);
    setCameraFrameSize(1280, 720); // 16:9 webcam
    expect(frameSpans().v).toBeLessThan(def.v * 0.8);
    expect(horizontalFovDeg()).toBeCloseTo(65, 0);
  });

  it('measures a 1.5 m away bottle as about 1.5 m in every frame shape', () => {
    for (const [w, h] of [
      [640, 480],
      [480, 640],
      [1280, 720],
    ] as const) {
      setCameraFrameSize(w, h);
      const d = estimateBoxDistanceM('bottle', boxAt(0.25, 1.5, frameSpans().v, 0.05));
      expect(d).toBeCloseTo(1.5, 5);
    }
  });

  it('knows everyday object sizes', () => {
    expect(heightPriorM('bottle')).toBe(0.25);
    expect(heightPriorM('cell phone')).toBe(0.15);
    expect(heightPriorM('person')).toBe(1.7);
    expect(heightPriorM('unknown_thing')).toBe(1.5);
  });

  it('uses the width when a close person is cut off by the frame', () => {
    setCameraFrameSize(1280, 720);
    const { h } = frameSpans();
    // Webcam, person 0.6 m away: head and shoulders fill the frame top to bottom.
    const width = 0.5 / (h * 0.6);
    const box = { x: 0.5 - width / 2, y: 0, width, height: 1 };
    expect(estimateBoxDistanceM('person', box)).toBeCloseTo(0.6, 5);
    // Without the width rule the height alone would say ~2.4 m.
    expect(1.7 / frameSpans().v).toBeGreaterThan(2);
  });

  it('converts metres to steps', () => {
    expect(distanceToSteps(0.3)).toBe(1);
    expect(distanceToSteps(2.1)).toBe(3);
    expect(distanceToSteps(Infinity)).toBeNull();
  });
});
