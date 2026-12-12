/**
 * Proof that a frame went through on-device face redaction before JPEG encoding. The cloud
 * client refuses to upload a frame whose stamp is missing or not 'redacted' (fail closed).
 */
export type RedactionStamp =
  | {
      status: 'redacted';
      /** Faces found and pixelated (0 is a valid, checked result). */
      faces: number;
      /** Detection + pixelation time in ms. */
      ms: number;
    }
  | {
      /** Face detection could not run: the frame was NOT encoded and must not be uploaded. */
      status: 'unavailable';
      reason: string;
    };

/** A face box in canvas pixels. */
export interface FaceBox {
  x: number;
  y: number;
  width: number;
  height: number;
  score?: number;
}

/** Anything that can find faces in a canvas (BlazeFace in the app, a fake in tests). */
export interface FaceDetector {
  detect(canvas: HTMLCanvasElement): Promise<FaceBox[]>;
}

/** Rewrites the canvas in place before it is encoded; returns what it did. */
export type CanvasRedactor = (
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
) => Promise<RedactionStamp>;
