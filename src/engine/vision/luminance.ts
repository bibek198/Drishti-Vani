import { DRISHTI_CONFIG } from '../../config/constants';

/** ITU-R BT.601 mean luma over an RGBA pixel buffer. */
export function computeMeanLuminance(rgba: Uint8ClampedArray): number {
  const pixels = Math.floor(rgba.length / 4);
  if (pixels === 0) return 0;
  let sum = 0;
  for (let i = 0; i < pixels * 4; i += 4) {
    sum += 0.299 * (rgba[i] ?? 0) + 0.587 * (rgba[i + 1] ?? 0) + 0.114 * (rgba[i + 2] ?? 0);
  }
  return sum / pixels;
}

/** Downscales the video to 32×24 on an offscreen canvas and measures scene brightness. */
export class LuminanceSampler {
  private ctx: CanvasRenderingContext2D | null = null;
  private readonly width = DRISHTI_CONFIG.VISION.LUMINANCE_SAMPLE_WIDTH;
  private readonly height = DRISHTI_CONFIG.VISION.LUMINANCE_SAMPLE_HEIGHT;

  sample(source: CanvasImageSource): number | null {
    const ctx = this.ensureContext();
    if (!ctx) return null;
    try {
      ctx.drawImage(source, 0, 0, this.width, this.height);
      return computeMeanLuminance(ctx.getImageData(0, 0, this.width, this.height).data);
    } catch {
      return null; // Source not ready or tainted
    }
  }

  private ensureContext(): CanvasRenderingContext2D | null {
    if (this.ctx) return this.ctx;
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = this.width;
    canvas.height = this.height;
    this.ctx = canvas.getContext('2d', { willReadFrequently: true });
    return this.ctx;
  }
}
