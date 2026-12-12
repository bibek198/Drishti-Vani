import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { captureFrameForUpload } from '../cloud/frameCapture';
import {
  createFaceRedactor,
  expandFaceBox,
  mergeFaceBoxes,
  mosaicBlockSize,
  pixelateFaces,
  pixelateRgba,
} from './faceRedaction';
import type { FaceBox, FaceDetector } from './types';

describe('pixelateRgba', () => {
  it('replaces each block with its average colour and makes it opaque', () => {
    // 2×2 image, block 2: one cell averaging four pixels.
    const data = new Uint8ClampedArray([
      0, 0, 0, 0, 100, 100, 100, 255, 200, 0, 0, 255, 100, 40, 20, 255,
    ]);
    pixelateRgba(data, 2, 2, 2);
    for (let i = 0; i < 4; i++) {
      expect(Array.from(data.slice(i * 4, i * 4 + 4))).toEqual([100, 35, 30, 255]);
    }
  });

  it('handles partial blocks at the right and bottom edges', () => {
    const data = new Uint8ClampedArray(3 * 1 * 4).fill(0);
    data.set([90, 90, 90, 255], 8); // third pixel
    pixelateRgba(data, 3, 1, 2);
    expect(Array.from(data.slice(8, 12))).toEqual([90, 90, 90, 255]); // own 1-px block
    expect(Array.from(data.slice(0, 4))).toEqual([0, 0, 0, 255]);
  });
});

describe('expandFaceBox / mosaicBlockSize', () => {
  it('adds the margin (more on top for hair) and clamps to the canvas', () => {
    expect(expandFaceBox({ x: 100, y: 100, width: 100, height: 100 }, 640, 480)).toEqual({
      x: 65,
      y: 40,
      width: 170,
      height: 195,
    });
    expect(expandFaceBox({ x: 0, y: 0, width: 50, height: 50 }, 60, 60)).toEqual({
      x: 0,
      y: 0,
      width: 60,
      height: 60,
    });
  });

  it('keeps faces to about six blocks across, never below 6 px blocks', () => {
    expect(mosaicBlockSize({ x: 0, y: 0, width: 120, height: 180 })).toBe(30);
    expect(mosaicBlockSize({ x: 0, y: 0, width: 10, height: 10 })).toBe(6);
  });
});

describe('mergeFaceBoxes', () => {
  it('merges the same face found by the whole-frame and quadrant passes', () => {
    const merged = mergeFaceBoxes([
      { x: 100, y: 100, width: 50, height: 50 },
      { x: 105, y: 102, width: 50, height: 50 },
      { x: 400, y: 300, width: 40, height: 40 },
    ]);
    expect(merged).toHaveLength(2);
    expect(merged[0]).toEqual({ x: 100, y: 100, width: 55, height: 52 });
  });
});

// ───────────────────────────── canvas mock ─────────────────────────────

interface CallLog {
  calls: string[];
  putRegions: Array<{ x: number; y: number; w: number; h: number }>;
}

function makeCanvasMock(log: CallLog) {
  const ctx = {
    fillStyle: '',
    imageSmoothingQuality: 'low',
    fillRect: () => {
      log.calls.push('fillRect');
    },
    drawImage: () => {
      log.calls.push('drawImage');
    },
    getImageData: (_x: number, _y: number, w: number, h: number) => {
      log.calls.push('getImageData');
      return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h };
    },
    putImageData: (img: { width: number; height: number }, x: number, y: number) => {
      log.calls.push('putImageData');
      log.putRegions.push({ x, y, w: img.width, h: img.height });
    },
  };
  return {
    width: 0,
    height: 0,
    getContext: () => ctx,
    toDataURL: () => {
      log.calls.push('toDataURL');
      return 'data:image/jpeg;base64,UkVEQUNURUQ=';
    },
  };
}

const video = { readyState: 4, videoWidth: 640, videoHeight: 480 } as unknown as HTMLVideoElement;

describe('captureFrameForUpload (redaction before encode)', () => {
  const g = globalThis as unknown as { document?: unknown };
  const original = g.document;
  let log: CallLog;
  beforeEach(() => {
    log = { calls: [], putRegions: [] };
    g.document = { createElement: () => makeCanvasMock(log) };
  });
  afterEach(() => {
    g.document = original;
  });

  const fakeDetector = (faces: FaceBox[]): FaceDetector & { seen: number } => {
    const d = {
      seen: 0,
      detect: () => {
        d.seen++;
        // At detection time nothing may have been encoded yet.
        expect(log.calls).not.toContain('toDataURL');
        return Promise.resolve(faces);
      },
    };
    return d;
  };

  it('pixelates every detected face on the canvas before the JPEG is encoded', async () => {
    const detector = fakeDetector([
      { x: 100, y: 100, width: 80, height: 80 },
      { x: 400, y: 200, width: 60, height: 60 },
    ]);
    const redact = createFaceRedactor({ loadDetector: () => Promise.resolve(detector) });
    const frame = await captureFrameForUpload(video, {}, redact);

    expect(detector.seen).toBe(1);
    expect(frame?.base64).toBe('UkVEQUNURUQ=');
    expect(frame?.redaction).toMatchObject({ status: 'redacted', faces: 2 });
    const encodeAt = log.calls.indexOf('toDataURL');
    const lastPut = log.calls.lastIndexOf('putImageData');
    expect(log.calls.indexOf('drawImage')).toBeLessThan(log.calls.indexOf('getImageData'));
    expect(lastPut).toBeGreaterThan(-1);
    expect(lastPut).toBeLessThan(encodeAt);
    // Margins applied: the first region is larger than the 80×80 detector box.
    expect(log.putRegions[0]).toEqual({ x: 72, y: 52, w: 136, h: 156 });
  });

  it('stamps zero faces as a checked, redacted frame', async () => {
    const redact = createFaceRedactor({ loadDetector: () => Promise.resolve(fakeDetector([])) });
    const frame = await captureFrameForUpload(video, {}, redact);
    expect(frame?.redaction).toMatchObject({ status: 'redacted', faces: 0 });
    expect(log.calls).not.toContain('putImageData');
  });

  it('fails closed when the detector cannot load: nothing is encoded', async () => {
    const redact = createFaceRedactor({
      loadDetector: () => Promise.reject(new Error('model fetch failed')),
    });
    const frame = await captureFrameForUpload(video, {}, redact);
    expect(frame).toMatchObject({
      base64: '',
      redaction: { status: 'unavailable', reason: 'model fetch failed' },
    });
    expect(log.calls).not.toContain('toDataURL');
  });

  it('fails closed when detection throws, and retries loading on the next frame', async () => {
    let loads = 0;
    const redact = createFaceRedactor({
      loadDetector: () => {
        loads++;
        return loads === 1
          ? Promise.reject(new Error('offline'))
          : Promise.resolve({ detect: () => Promise.reject(new Error('webgl lost')) });
      },
    });
    expect((await captureFrameForUpload(video, {}, redact))?.redaction?.status).toBe('unavailable');
    const second = await captureFrameForUpload(video, {}, redact);
    expect(loads).toBe(2);
    expect(second).toMatchObject({ base64: '', redaction: { reason: 'webgl lost' } });
    expect(log.calls).not.toContain('toDataURL');
  });

  it('returns null when the video has no frame yet', async () => {
    const redact = createFaceRedactor({ loadDetector: () => Promise.resolve(fakeDetector([])) });
    const notReady = {
      readyState: 1,
      videoWidth: 0,
      videoHeight: 0,
    } as unknown as HTMLVideoElement;
    expect(await captureFrameForUpload(notReady, {}, redact)).toBeNull();
  });
});

describe('pixelateFaces', () => {
  it('skips boxes that fall entirely outside the canvas', () => {
    const log: CallLog = { calls: [], putRegions: [] };
    const ctx = makeCanvasMock(log).getContext();
    const regions = pixelateFaces(
      ctx as unknown as CanvasRenderingContext2D,
      [{ x: 700, y: 500, width: 10, height: 10 }],
      640,
      480,
    );
    expect(regions).toHaveLength(0);
    expect(log.calls).toHaveLength(0);
  });
});
