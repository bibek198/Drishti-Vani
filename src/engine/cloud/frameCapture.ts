import { DRISHTI_CONFIG } from '../../config/constants';

export interface CapturedFrame {
  /** Base64 JPEG payload without the `data:` prefix. */
  base64: string;
  captureMs: number;
}

let canvas: HTMLCanvasElement | null = null;

/** Grabs the current video frame as a 640×480 JPEG for the cloud inspection path. */
export function captureFrameAsJpeg(
  video: HTMLVideoElement,
  quality: number = DRISHTI_CONFIG.CLOUD.JPEG_QUALITY,
): CapturedFrame | null {
  if (video.readyState < 2 || video.videoWidth === 0) return null;
  const started = performance.now();
  canvas ??= document.createElement('canvas');
  canvas.width = DRISHTI_CONFIG.VISION.FRAME_WIDTH;
  canvas.height = DRISHTI_CONFIG.VISION.FRAME_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return null;
  return { base64: dataUrl.slice(comma + 1), captureMs: performance.now() - started };
}
