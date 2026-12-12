import * as tf from '@tensorflow/tfjs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  classwiseNms,
  computeLetterbox,
  decodeCandidates,
  defaultYoloModelUrls,
  detectBoxFormat,
  letterboxToSource,
  parseClassNames,
  resolveClassNames,
  resolveOutputLayout,
  YoloDetector,
  type GraphModelLike,
} from './yoloDetector';

const NAMES = ['person', 'car', 'auto_rickshaw'];
const S = 640;

beforeAll(async () => {
  await tf.setBackend('cpu');
  await tf.ready();
});

/**
 * Builds a synthetic ultralytics head output [1, 4 + nc, N] from anchor rows
 * (cx, cy, w, h in input pixels, then per-class scores).
 */
function headTensor(rows: number[][], nc = NAMES.length, anchorsFirst = false): tf.Tensor {
  const n = rows.length;
  const data = new Float32Array((4 + nc) * n);
  rows.forEach((r, a) => {
    r.forEach((v, c) => {
      if (anchorsFirst) data[a * (4 + nc) + c] = v;
      else data[c * n + a] = v;
    });
  });
  return tf.tensor3d(data, anchorsFirst ? [1, n, 4 + nc] : [1, 4 + nc, n]);
}

class FakeModel implements GraphModelLike {
  inputs: number[][] = [];
  disposed = false;
  constructor(
    private readonly rows: number[][],
    private readonly anchorsFirst = false,
  ) {}
  executeAsync(input: tf.Tensor): Promise<tf.Tensor> {
    this.inputs.push(input.shape);
    return Promise.resolve(headTensor(this.rows, NAMES.length, this.anchorsFirst));
  }
  dispose(): void {
    this.disposed = true;
  }
}

const video = {} as HTMLVideoElement;
/** A 1280×720 frame (16:9): letterbox scale 0.5, 640×360 content, padY 140. */
const frame720p = () => tf.zeros<tf.Rank.R3>([720, 1280, 3], 'int32');

describe('letterbox math', () => {
  it('fits a landscape frame and centres it vertically', () => {
    expect(computeLetterbox(1280, 720, S)).toEqual({
      inputSize: S,
      scale: 0.5,
      newWidth: 640,
      newHeight: 360,
      padX: 0,
      padY: 140,
    });
  });

  it('fits a portrait phone frame horizontally', () => {
    const lb = computeLetterbox(480, 640, S);
    expect(lb.scale).toBe(1);
    expect([lb.newWidth, lb.newHeight, lb.padX, lb.padY]).toEqual([480, 640, 80, 0]);
  });

  it('maps input-space boxes back to source pixels and clips them', () => {
    const lb = computeLetterbox(1280, 720, S);
    expect(letterboxToSource(100, 190, 300, 290, lb, 1280, 720)).toEqual([200, 100, 400, 200]);
    // Box spilling into the bottom padding is clipped to the frame.
    const [, y, , h] = letterboxToSource(0, 450, 100, 520, lb, 1280, 720);
    expect(y + h).toBe(720);
  });

  it('rejects empty frames', () => {
    expect(() => computeLetterbox(0, 10, S)).toThrow();
  });
});

describe('decode', () => {
  it('resolves both output layouts and rejects a class-count mismatch', () => {
    expect(resolveOutputLayout([1, 7, 8400], 3)).toEqual({ anchorsFirst: false, numAnchors: 8400 });
    expect(resolveOutputLayout([1, 8400, 7], 3)).toEqual({ anchorsFirst: true, numAnchors: 8400 });
    expect(() => resolveOutputLayout([1, 84, 8400], 3)).toThrow(/classes\.json/);
  });

  it('detects pixel vs normalised boxes', () => {
    expect(detectBoxFormat([320, 320, 10, 10, 600, 20, 5, 5])).toBe('pixels');
    expect(detectBoxFormat([0.5, 0.5, 0.1, 0.1, 0.9, 0.2, 0.1, 0.1])).toBe('normalized');
  });

  it('filters by score, sorts, converts to corners and caps at topK', () => {
    const boxes = [100, 100, 20, 40, 0.5, 0.5, 0.1, 0.1, 300, 300, 10, 10];
    const scores = [0.6, 0.2, 0.9];
    const ids = [1, 0, 2];
    const c = decodeCandidates(boxes, scores, ids, 0.25, S, 'pixels');
    expect(c.count).toBe(2);
    expect(Array.from(c.classIds)).toEqual([2, 1]);
    expect(Array.from(c.boxes.slice(4, 8))).toEqual([90, 80, 110, 120]);
    expect(decodeCandidates(boxes, scores, ids, 0.25, S, 'pixels', 1).count).toBe(1);
  });

  it('scales normalised boxes to input pixels', () => {
    const c = decodeCandidates([0.5, 0.5, 0.25, 0.25], [0.9], [0], 0.25, S, 'normalized');
    expect(Array.from(c.boxes)).toEqual([240, 240, 400, 400]);
  });
});

describe('class-wise NMS', () => {
  it('suppresses overlapping boxes of one class but keeps other classes', async () => {
    const cand = decodeCandidates(
      [100, 100, 50, 50, 102, 101, 50, 50, 101, 100, 50, 50, 400, 400, 50, 50],
      [0.9, 0.8, 0.7, 0.6],
      [1, 1, 2, 1], // anchor 2 overlaps anchors 0/1 but is a different class
      0.1,
      S,
      'pixels',
    );
    const before = tf.memory().numTensors;
    const kept = await classwiseNms(tf, cand, 10, 0.45);
    expect(kept.map((i) => cand.scores[i])).toEqual([
      expect.closeTo(0.9),
      expect.closeTo(0.7),
      expect.closeTo(0.6),
    ]);
    expect(tf.memory().numTensors).toBe(before);
  });

  it('respects maxBoxes and handles no candidates', async () => {
    const cand = decodeCandidates(
      [10, 10, 5, 5, 300, 300, 5, 5],
      [0.9, 0.8],
      [0, 0],
      0.1,
      S,
      'pixels',
    );
    expect(await classwiseNms(tf, cand, 1, 0.45)).toEqual([0]);
    const empty = decodeCandidates([], [], [], 0.1, S, 'pixels');
    expect(await classwiseNms(tf, empty, 5, 0.45)).toEqual([]);
  });
});

describe('YoloDetector', () => {
  // Anchor 0: auto-rickshaw at input (200,240) 100×100 → source (300,100) 200×200.
  // Anchor 1: duplicate of anchor 0 with a lower score (NMS drops it).
  // Anchor 2: person, below the score threshold.
  const rows = [
    [200, 240, 100, 100, 0.05, 0.1, 0.92],
    [203, 242, 100, 100, 0.05, 0.1, 0.8],
    [500, 300, 40, 80, 0.2, 0.0, 0.0],
  ];

  it('returns detections in original pixel coordinates and disposes every tensor', async () => {
    const model = new FakeModel(rows);
    const det = new YoloDetector({ tf, model, classNames: NAMES, frameToTensor: frame720p });
    const before = tf.memory().numTensors;
    const out = await det.detect(video, 10, 0.3);
    expect(tf.memory().numTensors).toBe(before);
    expect(model.inputs).toEqual([[1, S, S, 3]]);
    expect(out).toHaveLength(1);
    const [d] = out;
    expect(d?.class).toBe('auto_rickshaw');
    expect(d?.score).toBeCloseTo(0.92);
    d?.bbox.forEach((v, i) => {
      expect(v).toBeCloseTo([300, 100, 200, 200][i] ?? NaN, 3);
    });
  });

  it('handles the anchors-first layout and normalised boxes', async () => {
    const norm = rows.map(([cx = 0, cy = 0, w = 0, h = 0, ...s]) => [
      cx / S,
      cy / S,
      w / S,
      h / S,
      ...s,
    ]);
    const det = new YoloDetector({
      tf,
      model: new FakeModel(norm, true),
      classNames: NAMES,
      frameToTensor: frame720p,
    });
    const out = await det.detect(video, 10, 0.3);
    expect(out.map((d) => d.class)).toEqual(['auto_rickshaw']);
    out[0]?.bbox.forEach((v, i) => {
      expect(v).toBeCloseTo([300, 100, 200, 200][i] ?? NaN, 2);
    });
  });

  it('letterboxes with grey padding scaled to [0, 1]', async () => {
    let seen: Float32Array | null = null;
    const model: GraphModelLike = {
      executeAsync: (input) => {
        seen = input.dataSync() as Float32Array;
        return Promise.resolve(headTensor(rows));
      },
      dispose: () => undefined,
    };
    const det = new YoloDetector({ tf, model, classNames: NAMES, frameToTensor: frame720p });
    await det.detect(video);
    const px = seen as Float32Array | null;
    expect(px?.[0]).toBeCloseTo(114 / 255); // top padding row
    expect(px?.[(320 * S + 320) * 3]).toBe(0); // centre: the black frame
  });

  it('warm-up fails fast when the class list does not match the model', async () => {
    const det = new YoloDetector({
      tf,
      model: new FakeModel(rows),
      classNames: ['person', 'car'],
      frameToTensor: frame720p,
    });
    const before = tf.memory().numTensors;
    await expect(det.warmup()).rejects.toThrow(/classes\.json/);
    expect(tf.memory().numTensors).toBe(before);
  });

  it('dispose releases the model and blocks further use', async () => {
    const model = new FakeModel(rows);
    const det = new YoloDetector({ tf, model, classNames: NAMES, frameToTensor: frame720p });
    det.dispose();
    expect(model.disposed).toBe(true);
    await expect(det.detect(video)).rejects.toThrow(/dispose/);
  });
});

describe('class names', () => {
  it('parses the export formats', () => {
    expect(parseClassNames(['a', 'b'])).toEqual(['a', 'b']);
    expect(parseClassNames({ names: { '1': 'b', '0': 'a' } })).toEqual(['a', 'b']);
    expect(() => parseClassNames({ names: { '0': 'a', '2': 'c' } })).toThrow(/contiguous/);
    expect(() => parseClassNames([1, 2])).toThrow();
  });

  it('fetches classes.json from a URL', async () => {
    const fetchFn = (() =>
      Promise.resolve(new Response(JSON.stringify(NAMES)))) as unknown as typeof fetch;
    await expect(resolveClassNames('/models/x/classes.json', fetchFn)).resolves.toEqual(NAMES);
  });

  it('builds default URLs under the app base path', () => {
    expect(defaultYoloModelUrls('/Drishti-Vani')).toEqual({
      modelUrl: '/Drishti-Vani/models/drishti-yolo/model.json',
      classNames: '/Drishti-Vani/models/drishti-yolo/classes.json',
    });
  });
});
