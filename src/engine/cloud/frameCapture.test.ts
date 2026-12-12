import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { captureFrameAsJpeg, computeLetterbox, computeLongEdgeFit } from './frameCapture';

describe('computeLetterbox', () => {
  it('fits 16:9 into 640×480 with black bars top and bottom, aspect preserved', () => {
    const r = computeLetterbox(1280, 720, 640, 480);
    expect(r).toEqual({ canvasWidth: 640, canvasHeight: 480, dx: 0, dy: 60, dw: 640, dh: 360 });
    expect(r.dw / r.dh).toBeCloseTo(1280 / 720, 2);
  });

  it('fits a portrait 9:16 frame with bars left and right', () => {
    const r = computeLetterbox(720, 1280, 640, 480);
    expect(r.dh).toBe(480);
    expect(r.dw).toBe(270);
    expect(r.dx).toBe(185);
    expect(r.dy).toBe(0);
  });

  it('fills the box exactly when aspects match', () => {
    expect(computeLetterbox(1280, 960, 640, 480)).toMatchObject({ dx: 0, dy: 0, dw: 640, dh: 480 });
  });
});

describe('computeLongEdgeFit', () => {
  it('scales the long edge to 1280 px without padding', () => {
    expect(computeLongEdgeFit(1920, 1080, 1280)).toMatchObject({
      canvasWidth: 1280,
      canvasHeight: 720,
      dw: 1280,
      dh: 720,
    });
    expect(computeLongEdgeFit(1080, 1920, 1280)).toMatchObject({ dw: 720, dh: 1280 });
  });

  it('never upscales', () => {
    expect(computeLongEdgeFit(640, 480, 1280)).toMatchObject({ dw: 640, dh: 480 });
  });
});

describe('captureFrameAsJpeg', () => {
  // The module caches one canvas, so a single fake serves every test.
  const draws: number[][] = [];
  const qualities: unknown[] = [];
  const fakeCanvas = {
    width: 0,
    height: 0,
    getContext: () => ({
      fillStyle: '',
      imageSmoothingQuality: 'low',
      fillRect: () => undefined,
      drawImage: (_src: unknown, ...rect: number[]) => draws.push(rect),
    }),
    toDataURL: (_type: string, q: unknown) => {
      qualities.push(q);
      return 'data:image/jpeg;base64,QUJD';
    },
  };
  const g = globalThis as unknown as { document?: unknown };
  const original = g.document;
  beforeAll(() => {
    g.document = { createElement: () => fakeCanvas };
  });
  afterAll(() => {
    g.document = original;
  });

  const video = (w: number, h: number) =>
    ({ readyState: 4, videoWidth: w, videoHeight: h }) as unknown as HTMLVideoElement;

  it('letterboxes the standard frame and keeps the legacy quality argument', () => {
    const frame = captureFrameAsJpeg(video(1280, 720), 0.5);
    expect(frame).toMatchObject({ base64: 'QUJD', width: 640, height: 480 });
    expect(fakeCanvas.width).toBe(640);
    expect(draws.at(-1)).toEqual([0, 60, 640, 360]);
    expect(qualities.at(-1)).toBe(0.5);
  });

  it('captures a 1280 px high-resolution frame for OCR queries', () => {
    const frame = captureFrameAsJpeg(video(1920, 1080), { resolution: 'high' });
    expect(frame).toMatchObject({ width: 1280, height: 720 });
    expect(fakeCanvas.width).toBe(1280);
    expect(draws.at(-1)).toEqual([0, 0, 1280, 720]);
  });

  it('returns null for an unready video', () => {
    expect(
      captureFrameAsJpeg({ readyState: 1, videoWidth: 0, videoHeight: 0 } as HTMLVideoElement),
    ).toBeNull();
  });
});
