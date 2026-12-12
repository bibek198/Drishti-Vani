import type { CanvasRedactor, FaceBox, FaceDetector, RedactionStamp } from './types';

/**
 * On-device face redaction for cloud frames (DPDP Act 2023: bystanders' faces are personal
 * data). Runs on the capture canvas after the video is drawn and BEFORE `toDataURL`, so no
 * encoded byte ever contains an unredacted face.
 *
 * Model: BlazeFace (@tensorflow-models/blazeface), the TF.js port of MediaPipe's short-range
 * face detector (~400 KB of weights, 128×128 input). It is loaded lazily on the first cloud
 * query, on the TF.js runtime the app already ships for COCO-SSD.
 *
 * Latency estimate on a mid-range phone (Snapdragon 7-series / Helio G9x, WebGL backend):
 *   one 128×128 BlazeFace pass ≈ 4–8 ms after warm-up; we run 5 passes (whole frame + four
 *   overlapping quadrants so smaller, farther faces are still caught) on one uploaded
 *   texture ≈ 20–40 ms; pixelating 0–3 faces with getImageData/putImageData ≈ 1–4 ms.
 *   Total ≈ 25–45 ms, inside the 60 ms budget. The first query also pays the one-time model
 *   download and shader compile (~300–800 ms), which `preloadFaceRedaction()` can hide.
 *   The measured time is reported in the RedactionStamp (`ms`).
 *
 * Fail closed: if the detector cannot load or throws, the redactor reports 'unavailable' and
 * the caller must not encode or upload the frame (see captureFrameForUpload).
 */

/** Extra area around the tight detector box: hair, ears, chin. Fractions of box size. */
export const FACE_MARGIN = { side: 0.35, top: 0.6, bottom: 0.35 } as const;
/** Faces are reduced to about this many mosaic blocks across, which defeats recognition. */
export const MOSAIC_BLOCKS_ACROSS = 6;
const MIN_BLOCK_PX = 6;

/** Grows a face box by FACE_MARGIN and clamps it to the canvas; rounds to whole pixels. */
export function expandFaceBox(box: FaceBox, canvasWidth: number, canvasHeight: number): FaceBox {
  const x0 = Math.max(0, Math.floor(box.x - box.width * FACE_MARGIN.side));
  const y0 = Math.max(0, Math.floor(box.y - box.height * FACE_MARGIN.top));
  const x1 = Math.min(canvasWidth, Math.ceil(box.x + box.width * (1 + FACE_MARGIN.side)));
  const y1 = Math.min(canvasHeight, Math.ceil(box.y + box.height * (1 + FACE_MARGIN.bottom)));
  return { x: x0, y: y0, width: Math.max(0, x1 - x0), height: Math.max(0, y1 - y0) };
}

/** Mosaic block size for a region, so it ends up ~MOSAIC_BLOCKS_ACROSS blocks wide. */
export function mosaicBlockSize(region: FaceBox): number {
  return Math.max(
    MIN_BLOCK_PX,
    Math.ceil(Math.max(region.width, region.height) / MOSAIC_BLOCKS_ACROSS),
  );
}

/**
 * Pixelates an RGBA buffer in place: every block×block cell becomes its average colour.
 * Pure (no DOM), so it is unit-tested directly.
 */
export function pixelateRgba(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  block: number,
): void {
  const size = Math.max(1, Math.floor(block));
  for (let by = 0; by < height; by += size) {
    for (let bx = 0; bx < width; bx += size) {
      const yEnd = Math.min(height, by + size);
      const xEnd = Math.min(width, bx + size);
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let y = by; y < yEnd; y++) {
        for (let x = bx; x < xEnd; x++) {
          const i = (y * width + x) * 4;
          r += data[i] ?? 0;
          g += data[i + 1] ?? 0;
          b += data[i + 2] ?? 0;
          n++;
        }
      }
      if (n === 0) continue;
      r = Math.round(r / n);
      g = Math.round(g / n);
      b = Math.round(b / n);
      for (let y = by; y < yEnd; y++) {
        for (let x = bx; x < xEnd; x++) {
          const i = (y * width + x) * 4;
          data[i] = r;
          data[i + 1] = g;
          data[i + 2] = b;
          data[i + 3] = 255;
        }
      }
    }
  }
}

/** Pixelates each face (with margin) directly on the 2D context. Returns regions touched. */
export function pixelateFaces(
  ctx: Pick<CanvasRenderingContext2D, 'getImageData' | 'putImageData'>,
  faces: readonly FaceBox[],
  canvasWidth: number,
  canvasHeight: number,
): FaceBox[] {
  const regions: FaceBox[] = [];
  for (const face of faces) {
    const region = expandFaceBox(face, canvasWidth, canvasHeight);
    if (region.width < 1 || region.height < 1) continue;
    const image = ctx.getImageData(region.x, region.y, region.width, region.height);
    pixelateRgba(image.data, image.width, image.height, mosaicBlockSize(region));
    ctx.putImageData(image, region.x, region.y);
    regions.push(region);
  }
  return regions;
}

export interface FaceRedactorOptions {
  /** Lazily creates the detector. Called again on the next frame if it failed. */
  loadDetector: () => Promise<FaceDetector>;
  now?: () => number;
}

/**
 * Builds the CanvasRedactor used by captureFrameForUpload. The detector is created on first
 * use and cached; a failed load is not cached, so a later query can retry (for example once
 * the network is back).
 */
export function createFaceRedactor(options: FaceRedactorOptions): CanvasRedactor & {
  preload: () => Promise<boolean>;
} {
  const now = options.now ?? (() => performance.now());
  let detectorPromise: Promise<FaceDetector> | null = null;
  const getDetector = (): Promise<FaceDetector> => {
    detectorPromise ??= options.loadDetector().catch((error: unknown) => {
      detectorPromise = null;
      throw error;
    });
    return detectorPromise;
  };

  const redact = async (
    canvas: HTMLCanvasElement,
    ctx: CanvasRenderingContext2D,
  ): Promise<RedactionStamp> => {
    const started = now();
    try {
      const detector = await getDetector();
      const faces = await detector.detect(canvas);
      const regions = pixelateFaces(ctx, faces, canvas.width, canvas.height);
      return { status: 'redacted', faces: regions.length, ms: now() - started };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return { status: 'unavailable', reason: reason || 'face detector failed' };
    }
  };

  return Object.assign(redact, {
    preload: async (): Promise<boolean> => {
      try {
        await getDetector();
        return true;
      } catch {
        return false;
      }
    },
  });
}

// ───────────────────────────── BlazeFace loader ─────────────────────────────

/** Overlapping quadrants (fractions of the frame) scanned after the whole-frame pass. */
const QUADRANTS: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 0, 0.6, 0.6],
  [0.4, 0, 0.6, 0.6],
  [0, 0.4, 0.6, 0.6],
  [0.4, 0.4, 0.6, 0.6],
];

/** Merges overlapping boxes (IoU > 0.3) so a face found twice is pixelated once. */
export function mergeFaceBoxes(boxes: readonly FaceBox[]): FaceBox[] {
  const out: FaceBox[] = [];
  const iou = (a: FaceBox, b: FaceBox): number => {
    const ix = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
    const iy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
    const inter = ix * iy;
    const union = a.width * a.height + b.width * b.height - inter;
    return union > 0 ? inter / union : 0;
  };
  for (const box of boxes) {
    const hit = out.findIndex((o) => iou(o, box) > 0.3);
    const existing = hit >= 0 ? out[hit] : undefined;
    if (!existing) {
      out.push({ ...box });
      continue;
    }
    const x = Math.min(existing.x, box.x);
    const y = Math.min(existing.y, box.y);
    out[hit] = {
      x,
      y,
      width: Math.max(existing.x + existing.width, box.x + box.width) - x,
      height: Math.max(existing.y + existing.height, box.y + box.height) - y,
    };
  }
  return out;
}

/**
 * Lazily loads TF.js + BlazeFace (verified API, @tensorflow-models/blazeface 0.1.0):
 *   `load({ maxFaces, scoreThreshold, iouThreshold }) → BlazeFaceModel`
 *   `model.estimateFaces(input, returnTensors=false, flipHorizontal=false, annotateBoxes)`
 *   → `{ topLeft: [x, y], bottomRight: [x, y], probability? }[]` in input pixels.
 * The score threshold is lower than the library default (0.75): for privacy a missed face is
 * worse than an extra mosaic.
 */
export async function loadBlazeFaceDetector(): Promise<FaceDetector> {
  const [tf, blazeface] = await Promise.all([
    import('@tensorflow/tfjs'),
    import('@tensorflow-models/blazeface'),
  ]);
  await tf.ready();
  const model = await blazeface.load({ maxFaces: 10, scoreThreshold: 0.5, iouThreshold: 0.3 });

  const toBoxes = (
    faces: Awaited<ReturnType<typeof model.estimateFaces>>,
    offsetX: number,
    offsetY: number,
  ): FaceBox[] =>
    faces.flatMap((f) => {
      if (!Array.isArray(f.topLeft) || !Array.isArray(f.bottomRight)) return [];
      const [x0, y0] = f.topLeft;
      const [x1, y1] = f.bottomRight;
      return [{ x: x0 + offsetX, y: y0 + offsetY, width: x1 - x0, height: y1 - y0 }];
    });

  return {
    async detect(canvas: HTMLCanvasElement): Promise<FaceBox[]> {
      const w = canvas.width;
      const h = canvas.height;
      const image = tf.browser.fromPixels(canvas); // one texture upload for all passes
      try {
        const boxes = toBoxes(await model.estimateFaces(image, false, false, false), 0, 0);
        for (const [fx, fy, fw, fh] of QUADRANTS) {
          const x = Math.floor(fx * w);
          const y = Math.floor(fy * h);
          const cw = Math.min(w - x, Math.ceil(fw * w));
          const ch = Math.min(h - y, Math.ceil(fh * h));
          const crop = tf.slice(image, [y, x, 0], [ch, cw, 3]);
          try {
            boxes.push(...toBoxes(await model.estimateFaces(crop, false, false, false), x, y));
          } finally {
            crop.dispose();
          }
        }
        return mergeFaceBoxes(boxes);
      } finally {
        image.dispose();
      }
    },
  };
}

let defaultRedactor: ReturnType<typeof createFaceRedactor> | null = null;

/** App-wide face redactor (BlazeFace, loaded on first use). */
export function getDefaultFaceRedactor(): ReturnType<typeof createFaceRedactor> {
  defaultRedactor ??= createFaceRedactor({ loadDetector: loadBlazeFaceDetector });
  return defaultRedactor;
}

/** Warms the face model (e.g. right after consent) so the first cloud query is not slower. */
export function preloadFaceRedaction(): Promise<boolean> {
  return getDefaultFaceRedactor().preload();
}
