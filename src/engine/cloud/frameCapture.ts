import { DRISHTI_CONFIG } from '../../config/constants';
import type { CanvasRedactor, RedactionStamp } from '../privacy/types';

export interface CapturedFrame {
  /** Base64 JPEG payload without the `data:` prefix. */
  base64: string;
  captureMs: number;
  /** Output JPEG size in px (optional for callers/fakes that predate it). */
  width?: number;
  height?: number;
  /**
   * Set by captureFrameForUpload: proof the canvas went through face redaction before it
   * was encoded. When `status` is 'unavailable', `base64` is empty and nothing may be sent.
   */
  redaction?: RedactionStamp;
}

export interface FrameCaptureOptions {
  /** JPEG quality 0–1 (defaults to CLOUD.JPEG_QUALITY). */
  quality?: number;
  /**
   * 'standard' (default): letterboxed into FRAME_WIDTH × FRAME_HEIGHT (640×480), aspect kept.
   * 'high': long edge HIGH_RES_LONG_EDGE (1280 px), aspect kept, no padding. Use for
   * OCR-type queries (reading text, medicine strips, currency notes).
   */
  resolution?: 'standard' | 'high';
}

export interface DrawRect {
  /** Canvas size. */
  canvasWidth: number;
  canvasHeight: number;
  /** Where the video is drawn inside the canvas. */
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

/**
 * Letterbox: scales the source to fit inside the target box without distortion and centres
 * it; the remaining bars are filled black by the caller.
 */
export function computeLetterbox(
  srcWidth: number,
  srcHeight: number,
  boxWidth: number,
  boxHeight: number,
): DrawRect {
  const scale = Math.min(boxWidth / srcWidth, boxHeight / srcHeight);
  const dw = Math.round(srcWidth * scale);
  const dh = Math.round(srcHeight * scale);
  return {
    canvasWidth: boxWidth,
    canvasHeight: boxHeight,
    dx: Math.floor((boxWidth - dw) / 2),
    dy: Math.floor((boxHeight - dh) / 2),
    dw,
    dh,
  };
}

/**
 * Scales the source so its long edge is `longEdge` px (never upscales), aspect kept and no
 * padding, so text keeps every available pixel.
 */
export function computeLongEdgeFit(
  srcWidth: number,
  srcHeight: number,
  longEdge: number,
): DrawRect {
  const scale = Math.min(1, longEdge / Math.max(srcWidth, srcHeight));
  const dw = Math.max(1, Math.round(srcWidth * scale));
  const dh = Math.max(1, Math.round(srcHeight * scale));
  return { canvasWidth: dw, canvasHeight: dh, dx: 0, dy: 0, dw, dh };
}

let canvas: HTMLCanvasElement | null = null;

interface DrawnFrame {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  rect: DrawRect;
  quality: number;
  started: number;
}

/** Draws the current video frame onto the shared canvas (not yet encoded). */
function drawFrame(
  video: HTMLVideoElement,
  qualityOrOptions: number | FrameCaptureOptions,
  target?: HTMLCanvasElement,
): DrawnFrame | null {
  if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) return null;
  const options: FrameCaptureOptions =
    typeof qualityOrOptions === 'number' ? { quality: qualityOrOptions } : qualityOrOptions;
  const quality = options.quality ?? DRISHTI_CONFIG.CLOUD.JPEG_QUALITY;
  const V = DRISHTI_CONFIG.VISION;
  const started = performance.now();

  const rect =
    options.resolution === 'high'
      ? computeLongEdgeFit(video.videoWidth, video.videoHeight, V.HIGH_RES_LONG_EDGE)
      : computeLetterbox(video.videoWidth, video.videoHeight, V.FRAME_WIDTH, V.FRAME_HEIGHT);

  const surface = target ?? (canvas ??= document.createElement('canvas'));
  surface.width = rect.canvasWidth;
  surface.height = rect.canvasHeight;
  const ctx = surface.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, rect.canvasWidth, rect.canvasHeight);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(video, rect.dx, rect.dy, rect.dw, rect.dh);
  return { canvas: surface, ctx, rect, quality, started };
}

function encode(frame: DrawnFrame): CapturedFrame | null {
  const dataUrl = frame.canvas.toDataURL('image/jpeg', frame.quality);
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return null;
  return {
    base64: dataUrl.slice(comma + 1),
    captureMs: performance.now() - frame.started,
    width: frame.rect.canvasWidth,
    height: frame.rect.canvasHeight,
  };
}

/**
 * Grabs the current video frame as a JPEG for the cloud inspection path.
 * The second argument may be a JPEG quality (legacy signature) or an options object.
 *
 * Not redacted: cloud uploads must use captureFrameForUpload.
 */
export function captureFrameAsJpeg(
  video: HTMLVideoElement,
  qualityOrOptions: number | FrameCaptureOptions = {},
): CapturedFrame | null {
  const frame = drawFrame(video, qualityOrOptions);
  return frame ? encode(frame) : null;
}

/**
 * Privacy-safe capture for cloud uploads: draws the frame, lets `redact` rewrite the canvas
 * (face pixelation) and only then encodes the JPEG, so no encoded byte holds an unredacted
 * face. If redaction is unavailable the frame is NOT encoded: the result has an empty
 * `base64` and an 'unavailable' stamp, and the caller must explain instead of uploading.
 */
export async function captureFrameForUpload(
  video: HTMLVideoElement,
  qualityOrOptions: number | FrameCaptureOptions,
  redact: CanvasRedactor,
): Promise<CapturedFrame | null> {
  // Own canvas per upload: redaction is async, and a shared canvas could be redrawn with a
  // newer, unredacted frame before this one is encoded.
  const frame = drawFrame(video, qualityOrOptions, document.createElement('canvas'));
  if (!frame) return null;
  const stamp = await redact(frame.canvas, frame.ctx);
  if (stamp.status !== 'redacted') {
    // Wipe the unredacted pixels before the canvas is released.
    frame.ctx.fillStyle = '#000';
    frame.ctx.fillRect(0, 0, frame.rect.canvasWidth, frame.rect.canvasHeight);
    return {
      base64: '',
      captureMs: performance.now() - frame.started,
      width: frame.rect.canvasWidth,
      height: frame.rect.canvasHeight,
      redaction: stamp,
    };
  }
  const encoded = encode(frame);
  return encoded ? { ...encoded, redaction: stamp } : null;
}
