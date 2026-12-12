import type * as tfjs from '@tensorflow/tfjs';
import type { LoadedDetector, ObjectDetectorModel } from './detector';
import type { RawDetection } from './spatialBuffer';

/**
 * YOLO (YOLO11n / YOLOv8n) TF.js graph-model detector for the India-trained model produced by
 * `training/export.py`. Implements the same `ObjectDetectorModel` contract as COCO-SSD, so it
 * can be swapped in without touching `VisionSentinel`.
 *
 * Pipeline per frame:
 *   1. Letterbox: aspect-preserving resize to `inputSize`² with grey (114) padding, scaled to
 *      [0, 1], NHWC. This matches ultralytics' training preprocessing.
 *   2. Inference: raw head output `[1, 4 + nc, N]` (or `[1, N, 4 + nc]`), boxes as cx, cy, w, h.
 *   3. Decode: per-anchor max class score and argmax on the GPU; only N×6 numbers are read back.
 *   4. Class-wise NMS: one `tf.image.nonMaxSuppressionAsync` call with per-class coordinate
 *      offsets, so boxes of different classes never suppress each other.
 *   5. Un-letterbox to original pixel coordinates `[x, y, w, h]`, clipped to the frame.
 * Every tensor allocated here is disposed.
 */

type Tf = typeof tfjs;

/** Minimal slice of `tf.GraphModel` used here (injectable for tests). */
export interface GraphModelLike {
  executeAsync(inputs: tfjs.Tensor): Promise<tfjs.Tensor | tfjs.Tensor[]>;
  dispose(): void;
}

/** Converts a frame to an int32/float `[H, W, 3]` tensor. Default: `tf.browser.fromPixels`. */
export type FrameToTensor = (input: HTMLVideoElement) => tfjs.Tensor3D;

/**
 * `pixels`: boxes are in model-input pixels (ultralytics TF.js export).
 * `normalized`: boxes are in [0, 1] (ultralytics TFLite export).
 * `auto`: decided from the first frame's anchor centres.
 */
export type BoxFormat = 'auto' | 'pixels' | 'normalized';

export const YOLO_DEFAULTS = {
  INPUT_SIZE: 640,
  IOU_THRESHOLD: 0.45,
  MAX_BOXES: 20,
  MIN_SCORE: 0.25,
  /** Candidates kept (by score) before NMS; bounds NMS cost on cluttered streets. */
  PRE_NMS_TOP_K: 1000,
  PAD_VALUE: 114,
} as const;

// ───────────────────────────── letterbox math ─────────────────────────────

export interface Letterbox {
  inputSize: number;
  scale: number;
  newWidth: number;
  newHeight: number;
  padX: number;
  padY: number;
}

export function computeLetterbox(
  srcWidth: number,
  srcHeight: number,
  inputSize: number,
): Letterbox {
  if (srcWidth <= 0 || srcHeight <= 0) throw new Error('frame size must be positive');
  const scale = Math.min(inputSize / srcWidth, inputSize / srcHeight);
  const newWidth = Math.min(inputSize, Math.round(srcWidth * scale));
  const newHeight = Math.min(inputSize, Math.round(srcHeight * scale));
  return {
    inputSize,
    scale,
    newWidth,
    newHeight,
    padX: Math.floor((inputSize - newWidth) / 2),
    padY: Math.floor((inputSize - newHeight) / 2),
  };
}

/** Model-input corner box → original-frame `[x, y, w, h]`, clipped to the frame. */
export function letterboxToSource(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  lb: Letterbox,
  srcWidth: number,
  srcHeight: number,
): [number, number, number, number] {
  const clamp = (v: number, max: number) => Math.min(max, Math.max(0, v));
  const sx1 = clamp((x1 - lb.padX) / lb.scale, srcWidth);
  const sy1 = clamp((y1 - lb.padY) / lb.scale, srcHeight);
  const sx2 = clamp((x2 - lb.padX) / lb.scale, srcWidth);
  const sy2 = clamp((y2 - lb.padY) / lb.scale, srcHeight);
  return [sx1, sy1, sx2 - sx1, sy2 - sy1];
}

// ───────────────────────────── decoding ─────────────────────────────

export interface OutputLayout {
  /** true when the tensor is `[1, N, 4 + nc]` instead of ultralytics' `[1, 4 + nc, N]`. */
  anchorsFirst: boolean;
  numAnchors: number;
}

export function resolveOutputLayout(shape: readonly number[], numClasses: number): OutputLayout {
  const channels = 4 + numClasses;
  const dims = shape.length === 3 && shape[0] === 1 ? shape.slice(1) : shape;
  if (dims.length !== 2) throw new Error(`unexpected YOLO output shape [${shape.join(', ')}]`);
  const [a, b] = dims as [number, number];
  if (a === channels) return { anchorsFirst: false, numAnchors: b };
  if (b === channels) return { anchorsFirst: true, numAnchors: a };
  throw new Error(
    `YOLO output [${shape.join(', ')}] does not match ${numClasses} classes (expected a ` +
      `dimension of ${channels}); is classes.json from the same export?`,
  );
}

/** Pixels vs normalised: anchor centres span the whole input in pixel models. */
export function detectBoxFormat(boxesXywh: ArrayLike<number>): 'pixels' | 'normalized' {
  let max = 0;
  for (let i = 0; i < boxesXywh.length; i += 4) {
    max = Math.max(max, boxesXywh[i] ?? 0, boxesXywh[i + 1] ?? 0);
  }
  return max > 2 ? 'pixels' : 'normalized';
}

export interface Candidates {
  /** x1, y1, x2, y2 per candidate, in model-input pixels. */
  boxes: Float32Array;
  scores: Float32Array;
  classIds: Int32Array;
  count: number;
}

/**
 * Filters anchors by score and converts cx, cy, w, h to corners in input pixels. Keeps at
 * most `topK` highest-scoring candidates.
 */
export function decodeCandidates(
  boxesXywh: ArrayLike<number>,
  maxScores: ArrayLike<number>,
  classIds: ArrayLike<number>,
  minScore: number,
  inputSize: number,
  format: 'pixels' | 'normalized',
  topK: number = YOLO_DEFAULTS.PRE_NMS_TOP_K,
): Candidates {
  const keep: number[] = [];
  for (let i = 0; i < maxScores.length; i++) {
    if ((maxScores[i] ?? 0) >= minScore) keep.push(i);
  }
  keep.sort((a, b) => (maxScores[b] ?? 0) - (maxScores[a] ?? 0));
  if (keep.length > topK) keep.length = topK;

  const k = format === 'normalized' ? inputSize : 1;
  const boxes = new Float32Array(keep.length * 4);
  const scores = new Float32Array(keep.length);
  const ids = new Int32Array(keep.length);
  keep.forEach((anchor, j) => {
    const cx = (boxesXywh[anchor * 4] ?? 0) * k;
    const cy = (boxesXywh[anchor * 4 + 1] ?? 0) * k;
    const w = (boxesXywh[anchor * 4 + 2] ?? 0) * k;
    const h = (boxesXywh[anchor * 4 + 3] ?? 0) * k;
    boxes[j * 4] = cx - w / 2;
    boxes[j * 4 + 1] = cy - h / 2;
    boxes[j * 4 + 2] = cx + w / 2;
    boxes[j * 4 + 3] = cy + h / 2;
    scores[j] = maxScores[anchor] ?? 0;
    ids[j] = classIds[anchor] ?? 0;
  });
  return { boxes, scores, classIds: ids, count: keep.length };
}

/**
 * Class-wise NMS in a single `nonMaxSuppressionAsync` call: each class's boxes are shifted by
 * `classId × offset` so boxes of different classes can never overlap. Returns kept candidate
 * indices, highest score first.
 */
export async function classwiseNms(
  tf: Tf,
  cand: Candidates,
  maxBoxes: number,
  iouThreshold: number,
): Promise<number[]> {
  if (cand.count === 0 || maxBoxes <= 0) return [];
  let maxCoord = 0;
  for (const v of cand.boxes) maxCoord = Math.max(maxCoord, Math.abs(v));
  const offset = maxCoord * 2 + 1;
  const shifted = new Float32Array(cand.count * 4);
  for (let i = 0; i < cand.count; i++) {
    const o = (cand.classIds[i] ?? 0) * offset;
    // tf.image NMS expects [y1, x1, y2, x2].
    shifted[i * 4] = (cand.boxes[i * 4 + 1] ?? 0) + o;
    shifted[i * 4 + 1] = (cand.boxes[i * 4] ?? 0) + o;
    shifted[i * 4 + 2] = (cand.boxes[i * 4 + 3] ?? 0) + o;
    shifted[i * 4 + 3] = (cand.boxes[i * 4 + 2] ?? 0) + o;
  }
  const boxesT = tf.tensor2d(shifted, [cand.count, 4]);
  const scoresT = tf.tensor1d(cand.scores);
  let keptT: tfjs.Tensor1D | null = null;
  try {
    keptT = await tf.image.nonMaxSuppressionAsync(boxesT, scoresT, maxBoxes, iouThreshold);
    return Array.from(await keptT.data());
  } finally {
    boxesT.dispose();
    scoresT.dispose();
    keptT?.dispose();
  }
}

// ───────────────────────────── class names ─────────────────────────────

/** Accepts `["person", …]`, `{ names: [...] }` or `{ names: { "0": "person", … } }`. */
export function parseClassNames(json: unknown): string[] {
  const src =
    json !== null && typeof json === 'object' && !Array.isArray(json) && 'names' in json
      ? json.names
      : json;
  let names: unknown[];
  if (Array.isArray(src)) {
    names = src;
  } else if (src !== null && typeof src === 'object') {
    const entries = Object.entries(src as Record<string, unknown>).map(
      ([k, v]) => [Number(k), v] as const,
    );
    entries.sort((a, b) => a[0] - b[0]);
    if (entries.some(([k], i) => k !== i)) throw new Error('class IDs must be contiguous from 0');
    names = entries.map(([, v]) => v);
  } else {
    throw new Error('class names must be an array or { names }');
  }
  if (names.length === 0 || !names.every((n): n is string => typeof n === 'string')) {
    throw new Error('class names must be a non-empty list of strings');
  }
  return names;
}

export async function resolveClassNames(
  source: readonly string[] | string,
  fetchFn: typeof fetch = fetch,
): Promise<string[]> {
  if (typeof source !== 'string') return parseClassNames([...source]);
  const res = await fetchFn(source);
  if (!res.ok) throw new Error(`failed to load class names from ${source}: ${res.status}`);
  return parseClassNames(await res.json());
}

// ───────────────────────────── detector ─────────────────────────────

export interface YoloDetectorOptions {
  tf: Tf;
  model: GraphModelLike;
  classNames: readonly string[];
  inputSize?: number;
  iouThreshold?: number;
  boxFormat?: BoxFormat;
  preNmsTopK?: number;
  frameToTensor?: FrameToTensor;
}

export class YoloDetector implements ObjectDetectorModel {
  readonly classNames: readonly string[];
  readonly inputSize: number;
  private readonly tf: Tf;
  private readonly model: GraphModelLike;
  private readonly iouThreshold: number;
  private readonly preNmsTopK: number;
  private readonly frameToTensor: FrameToTensor;
  private boxFormat: BoxFormat;
  private disposed = false;

  constructor(opts: YoloDetectorOptions) {
    if (opts.classNames.length === 0) throw new Error('YoloDetector needs class names');
    this.tf = opts.tf;
    this.model = opts.model;
    this.classNames = opts.classNames;
    this.inputSize = opts.inputSize ?? YOLO_DEFAULTS.INPUT_SIZE;
    this.iouThreshold = opts.iouThreshold ?? YOLO_DEFAULTS.IOU_THRESHOLD;
    this.preNmsTopK = opts.preNmsTopK ?? YOLO_DEFAULTS.PRE_NMS_TOP_K;
    this.boxFormat = opts.boxFormat ?? 'auto';
    this.frameToTensor = opts.frameToTensor ?? ((v) => opts.tf.browser.fromPixels(v));
  }

  async detect(
    input: HTMLVideoElement,
    maxNumBoxes: number = YOLO_DEFAULTS.MAX_BOXES,
    minScore: number = YOLO_DEFAULTS.MIN_SCORE,
  ): Promise<RawDetection[]> {
    if (this.disposed) throw new Error('YoloDetector used after dispose()');
    const tf = this.tf;
    let srcWidth = 0;
    let srcHeight = 0;
    let lb: Letterbox | null = null;
    const batch = tf.tidy(() => {
      const frame = this.frameToTensor(input);
      const [h, w] = frame.shape;
      srcWidth = w;
      srcHeight = h;
      lb = computeLetterbox(w, h, this.inputSize);
      return this.letterboxTensor(frame, lb);
    });
    const letterbox = lb as Letterbox | null;
    if (!letterbox) {
      batch.dispose();
      return [];
    }
    const cand = await this.runAndDecode(batch, minScore);
    const kept = await classwiseNms(tf, cand, maxNumBoxes, this.iouThreshold);
    return kept.map((i) => ({
      bbox: letterboxToSource(
        cand.boxes[i * 4] ?? 0,
        cand.boxes[i * 4 + 1] ?? 0,
        cand.boxes[i * 4 + 2] ?? 0,
        cand.boxes[i * 4 + 3] ?? 0,
        letterbox,
        srcWidth,
        srcHeight,
      ),
      class: this.classNames[cand.classIds[i] ?? 0] ?? `class_${cand.classIds[i] ?? 0}`,
      score: cand.scores[i] ?? 0,
    }));
  }

  /** Runs one zero frame: compiles shaders and checks the output matches the class list. */
  async warmup(): Promise<void> {
    const zeros = this.tf.zeros([1, this.inputSize, this.inputSize, 3]);
    await this.runAndDecode(zeros, 1.1);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.model.dispose();
  }

  // ───────────────────────────── internals ─────────────────────────────

  private letterboxTensor(frame: tfjs.Tensor3D, lb: Letterbox): tfjs.Tensor4D {
    const tf = this.tf;
    const s = this.inputSize;
    const resized = tf.image.resizeBilinear(frame.toFloat(), [lb.newHeight, lb.newWidth]);
    const padded = tf.pad(
      resized,
      [
        [lb.padY, s - lb.newHeight - lb.padY],
        [lb.padX, s - lb.newWidth - lb.padX],
        [0, 0],
      ],
      YOLO_DEFAULTS.PAD_VALUE,
    );
    return padded.div(255).expandDims(0);
  }

  /** Consumes (disposes) `batch`. */
  private async runAndDecode(batch: tfjs.Tensor, minScore: number): Promise<Candidates> {
    const tf = this.tf;
    let outputs: tfjs.Tensor[] = [];
    let reduced: tfjs.Tensor[] = [];
    try {
      const out = await this.model.executeAsync(batch);
      outputs = Array.isArray(out) ? out : [out];
      const nc = this.classNames.length;
      const raw = outputs.find((t) => t.shape.includes(4 + nc)) ?? outputs[0];
      if (!raw) throw new Error('YOLO model returned no outputs');
      const layout = resolveOutputLayout(raw.shape, nc);
      reduced = tf.tidy(() => {
        let m = raw.reshape(layout.anchorsFirst ? [layout.numAnchors, 4 + nc] : [4 + nc, -1]);
        if (!layout.anchorsFirst) m = m.transpose();
        const scores = m.slice([0, 4], [-1, nc]);
        return [m.slice([0, 0], [-1, 4]), scores.max(1), scores.argMax(1)];
      });
      const [boxesT, scoresT, idsT] = reduced as [tfjs.Tensor, tfjs.Tensor, tfjs.Tensor];
      const [boxes, scores, ids] = await Promise.all([boxesT.data(), scoresT.data(), idsT.data()]);
      if (this.boxFormat === 'auto' && layout.numAnchors > 0) {
        this.boxFormat = detectBoxFormat(boxes);
      }
      const format = this.boxFormat === 'normalized' ? 'normalized' : 'pixels';
      return decodeCandidates(
        boxes,
        scores,
        ids,
        minScore,
        this.inputSize,
        format,
        this.preNmsTopK,
      );
    } finally {
      batch.dispose();
      for (const t of outputs) t.dispose();
      for (const t of reduced) t.dispose();
    }
  }
}

// ───────────────────────────── loader ─────────────────────────────

export interface YoloLoadOptions {
  /** URL of the TF.js `model.json`. */
  modelUrl: string;
  /** Class names in ID order, or a URL of `classes.json` (written by training/export.py). */
  classNames: readonly string[] | string;
  inputSize?: number;
  iouThreshold?: number;
  boxFormat?: BoxFormat;
  fetchFn?: typeof fetch;
}

/** Where `training/export.py --web-out public/models/drishti-yolo` puts the model. */
export function defaultYoloModelUrls(base: string = import.meta.env.BASE_URL): {
  modelUrl: string;
  classNames: string;
} {
  const root = `${base.endsWith('/') ? base : `${base}/`}models/drishti-yolo/`;
  return { modelUrl: `${root}model.json`, classNames: `${root}classes.json` };
}

/**
 * Lazily loads TF.js and the YOLO graph model on WebGL (CPU fallback), then warms up.
 * Mirrors `loadCocoSsdDetector` so the runtime can swap one for the other.
 */
export async function loadYoloDetector(opts: YoloLoadOptions): Promise<LoadedDetector> {
  const tf = await import('@tensorflow/tfjs');
  const webglOk = await tf.setBackend('webgl').catch(() => false);
  if (!webglOk) await tf.setBackend('cpu');
  await tf.ready();

  const [model, classNames] = await Promise.all([
    tf.loadGraphModel(opts.modelUrl),
    resolveClassNames(opts.classNames, opts.fetchFn),
  ]);
  const detector = new YoloDetector({
    tf,
    model,
    classNames,
    ...(opts.inputSize !== undefined && { inputSize: opts.inputSize }),
    ...(opts.iouThreshold !== undefined && { iouThreshold: opts.iouThreshold }),
    ...(opts.boxFormat !== undefined && { boxFormat: opts.boxFormat }),
  });
  try {
    await detector.warmup();
  } catch (error) {
    detector.dispose();
    throw error;
  }
  return {
    model: detector,
    backend: tf.getBackend(),
    getTensorCount: () => tf.memory().numTensors,
  };
}
