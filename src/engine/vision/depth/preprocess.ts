import { DRISHTI_CONFIG } from '../../../config/constants';

const D = DRISHTI_CONFIG.DEPTH;

export interface InputSize {
  width: number;
  height: number;
}

/**
 * Model input size for a camera frame: aspect kept, long edge INPUT_LONG_EDGE, both sides
 * rounded to multiples of the ViT patch (14), at least one patch.
 */
export function chooseInputSize(
  frameWidth: number,
  frameHeight: number,
  longEdge: number = D.INPUT_LONG_EDGE,
  patch: number = D.PATCH_SIZE,
): InputSize {
  const fw = frameWidth > 0 ? frameWidth : 4;
  const fh = frameHeight > 0 ? frameHeight : 3;
  const k = longEdge / Math.max(fw, fh);
  const snap = (v: number): number => Math.max(patch, Math.round(v / patch) * patch);
  return { width: snap(fw * k), height: snap(fh * k) };
}

/**
 * RGBA bytes → normalized float32 CHW tensor data (DPTImageProcessor: rescale 1/255, then
 * ImageNet mean / std).
 */
export function rgbaToChw(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): Float32Array {
  const n = width * height;
  const out = new Float32Array(3 * n);
  const [mr, mg, mb] = D.IMAGE_MEAN;
  const [sr, sg, sb] = D.IMAGE_STD;
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    out[i] = ((rgba[p] ?? 0) / 255 - mr) / sr;
    out[n + i] = ((rgba[p + 1] ?? 0) / 255 - mg) / sg;
    out[2 * n + i] = ((rgba[p + 2] ?? 0) / 255 - mb) / sb;
  }
  return out;
}
