import { DRISHTI_CONFIG } from '../../config/constants';
import type { DetectedObjectRecord, DrishtiEventBus } from '../../contracts';
import type { LuminanceSampler } from './luminance';
import type { RawDetection, SpatialRingBuffer } from './spatialBuffer';

/** Minimal detector contract (satisfied by COCO-SSD's ObjectDetection). */
export interface ObjectDetectorModel {
  detect(input: HTMLVideoElement, maxNumBoxes?: number, minScore?: number): Promise<RawDetection[]>;
  dispose?: () => void;
}

export interface LoadedDetector {
  model: ObjectDetectorModel;
  backend: string;
  /** Live TF.js tensor count, for leak monitoring in the HUD. */
  getTensorCount: () => number;
}

/**
 * Lazily loads TF.js + COCO-SSD (lite MobileNet v2) on WebGL with CPU fallback and runs a
 * warm-up pass so the first real query does not pay shader compilation cost.
 * Dynamic imports keep the ~1 MB TF.js bundle off the critical first paint.
 */
export async function loadCocoSsdDetector(): Promise<LoadedDetector> {
  const [tf, cocoSsd] = await Promise.all([
    import('@tensorflow/tfjs'),
    import('@tensorflow-models/coco-ssd'),
  ]);
  const webglOk = await tf.setBackend('webgl').catch(() => false);
  if (!webglOk) await tf.setBackend('cpu');
  await tf.ready();

  const model = await cocoSsd.load({ base: 'lite_mobilenet_v2' });
  const warmup = tf.zeros(
    [DRISHTI_CONFIG.VISION.FRAME_HEIGHT, DRISHTI_CONFIG.VISION.FRAME_WIDTH, 3],
    'int32',
  );
  try {
    await model.detect(warmup as Parameters<typeof model.detect>[0], 1);
  } finally {
    warmup.dispose();
  }

  return {
    model,
    backend: tf.getBackend(),
    getTensorCount: () => tf.memory().numTensors,
  };
}

export interface VisionFrameResult {
  detections: DetectedObjectRecord[];
  frameProcessingMs: number;
  timestamp: number;
}

export interface VisionStats {
  fps: number;
  lastFrameProcessingMs: number;
  inferenceCount: number;
  sceneLuminance: number | null;
}

export interface VisionSentinelOptions {
  model: ObjectDetectorModel;
  buffer: SpatialRingBuffer;
  bus?: DrishtiEventBus;
  onFrame?: (result: VisionFrameResult) => void;
  onLuminance?: (luminance: number, isLowLight: boolean) => void;
  luminanceSampler?: LuminanceSampler | null;
  /** Epoch clock for record timestamps. */
  now?: () => number;
  /** Monotonic clock for scheduling / latency. */
  clock?: () => number;
  /**
   * When true, no *new* inference starts this tick (an in-flight one still completes).
   * Used to keep the main thread free during the acoustic mutex's 85 ms re-arm window,
   * so the mic re-arm timer is not delayed by a detection pass.
   */
  shouldDefer?: () => boolean;
}

/** HTMLMediaElement.HAVE_CURRENT_DATA (literal so the module loads outside the DOM). */
const HAVE_CURRENT_DATA = 2;

type FrameHandle = { kind: 'rvfc'; id: number } | { kind: 'raf'; id: number };

/** `requestVideoFrameCallback` is missing on older Safari / Firefox. */
type VideoWithOptionalRVFC = Omit<
  HTMLVideoElement,
  'requestVideoFrameCallback' | 'cancelVideoFrameCallback'
> &
  Partial<Pick<HTMLVideoElement, 'requestVideoFrameCallback' | 'cancelVideoFrameCallback'>>;

/**
 * Silent Vision Sentinel: runs COCO-SSD at ≤ 4 FPS on new video frames.
 *  - Paced by requestVideoFrameCallback (rAF fallback) with a 250 ms minimum interval.
 *  - An atomic `isInferring` lock skips frames while a detection is in flight, so promises
 *    never pile up on slow devices.
 *  - COCO-SSD disposes its own intermediate tensors; the only tensor we allocate (warm-up)
 *    is disposed explicitly.
 *  - Never produces audio. Results flow to the spatial buffer and the event bus.
 */
export class VisionSentinel {
  private readonly opts: VisionSentinelOptions;
  private readonly now: () => number;
  private readonly clock: () => number;

  private isInferring = false;
  private running = false;
  private suspended = false;
  private video: HTMLVideoElement | null = null;
  private handle: FrameHandle | null = null;
  private lastInferenceStart = Number.NEGATIVE_INFINITY;
  private lastLuminanceAt = Number.NEGATIVE_INFINITY;
  private fpsEma = 0;
  private lastFrameMs = 0;
  private inferenceCount = 0;
  private sceneLuminance: number | null = null;

  constructor(options: VisionSentinelOptions) {
    this.opts = options;
    this.now = options.now ?? (() => Date.now());
    this.clock = options.clock ?? (() => performance.now());
  }

  start(video: HTMLVideoElement): void {
    this.stop();
    this.video = video;
    this.running = true;
    this.scheduleNext();
  }

  stop(): void {
    this.running = false;
    this.cancelScheduled();
    this.video = null;
  }

  /** Privacy curtain: halts inference and forgets everything seen so far. */
  setSuspended(suspended: boolean): void {
    this.suspended = suspended;
    if (suspended) this.opts.buffer.clear();
  }

  isSuspended(): boolean {
    return this.suspended;
  }

  getStats(): VisionStats {
    return {
      fps: this.fpsEma,
      lastFrameProcessingMs: this.lastFrameMs,
      inferenceCount: this.inferenceCount,
      sceneLuminance: this.sceneLuminance,
    };
  }

  dispose(): void {
    this.stop();
    this.opts.model.dispose?.();
  }

  /**
   * Runs one detection pass if the lock is free. Returns true if a frame was processed.
   * Public so the scheduler and tests share exactly the same guarded path.
   */
  async processFrame(video: HTMLVideoElement): Promise<boolean> {
    if (this.isInferring || this.suspended) return false;
    if (video.readyState < HAVE_CURRENT_DATA || video.videoWidth === 0) {
      return false;
    }
    this.isInferring = true;
    const started = this.clock();
    this.trackFps(started);

    try {
      const predictions = await this.opts.model.detect(
        video,
        DRISHTI_CONFIG.VISION.MAX_DETECTIONS_PER_FRAME,
        DRISHTI_CONFIG.VISION.MIN_DETECTION_CONFIDENCE,
      );
      // Curtain dropped while inference was in flight: discard the frame.
      // (Method call, not the field: the flag may have flipped during the await.)
      if (this.isSuspended()) return false;

      const timestamp = this.now();
      const detections = this.opts.buffer.ingestFrame(
        predictions,
        video.videoWidth,
        video.videoHeight,
        timestamp,
      );
      this.sampleLuminance(video, started);

      this.lastFrameMs = this.clock() - started;
      this.inferenceCount += 1;
      const result: VisionFrameResult = {
        detections,
        frameProcessingMs: this.lastFrameMs,
        timestamp,
      };
      this.opts.onFrame?.(result);
      this.opts.bus?.emit('vision:frame', result);
      return true;
    } catch (error) {
      console.error('[VisionEngine] Frame inference error:', error);
      return false;
    } finally {
      this.isInferring = false;
    }
  }

  // ───────────────────────────── internals ─────────────────────────────

  private readonly onTick = (): void => {
    this.handle = null;
    const video = this.video;
    if (!this.running || !video) return;
    const t = this.clock();
    if (
      !this.isInferring &&
      !this.suspended &&
      t - this.lastInferenceStart >= DRISHTI_CONFIG.VISION.INFERENCE_INTERVAL_MS &&
      !(this.opts.shouldDefer?.() ?? false)
    ) {
      void this.processFrame(video);
    }
    this.scheduleNext();
  };

  private scheduleNext(): void {
    const video = this.video as VideoWithOptionalRVFC | null;
    if (!this.running || !video || this.handle) return;
    if (typeof video.requestVideoFrameCallback === 'function') {
      this.handle = { kind: 'rvfc', id: video.requestVideoFrameCallback(this.onTick) };
    } else {
      this.handle = { kind: 'raf', id: requestAnimationFrame(this.onTick) };
    }
  }

  private cancelScheduled(): void {
    const handle = this.handle;
    this.handle = null;
    if (!handle) return;
    const video = this.video as VideoWithOptionalRVFC | null;
    if (handle.kind === 'rvfc') video?.cancelVideoFrameCallback?.(handle.id);
    else cancelAnimationFrame(handle.id);
  }

  private trackFps(started: number): void {
    const dt = started - this.lastInferenceStart;
    this.lastInferenceStart = started;
    if (!Number.isFinite(dt) || dt <= 0) return;
    const instantaneous = 1000 / dt;
    this.fpsEma = this.fpsEma === 0 ? instantaneous : 0.8 * this.fpsEma + 0.2 * instantaneous;
  }

  private sampleLuminance(video: HTMLVideoElement, t: number): void {
    const sampler = this.opts.luminanceSampler;
    if (!sampler) return;
    if (t - this.lastLuminanceAt < DRISHTI_CONFIG.VISION.LUMINANCE_SAMPLE_INTERVAL_MS) return;
    this.lastLuminanceAt = t;
    const y = sampler.sample(video);
    if (y === null) return;
    this.sceneLuminance = y;
    this.opts.buffer.setSceneLuminance(y);
    this.opts.onLuminance?.(y, this.opts.buffer.isLowLight());
  }
}
