import { DRISHTI_CONFIG } from '../../../config/constants';
import type { DetectedObjectRecord } from '../../../contracts';
import { isHazardClass } from '../../safety/hazardEngine';
import { analyzeDepthMap, createDepthObservation } from './depthHazards';
import { resolveDepthWorkerConfig } from './depthSettings';
import type { GeometryOptions } from './geometry';
import { DepthScaleCalibrator, type ScaleSource } from './metricScale';
import { chooseInputSize, type InputSize } from './preprocess';
import {
  isDepthResponse,
  type DepthBackend,
  type DepthRequest,
  type DepthWorkerConfig,
  type ResultMessage,
} from './protocol';
import type { DepthMap, DepthObservation, DepthProvider, DepthRegion } from './types';

const D = DRISHTI_CONFIG.DEPTH;

/** The slice of a Worker the estimator uses (fakeable in tests). */
export interface WorkerLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
}

export interface DepthEstimatorStats {
  ready: boolean;
  failed: boolean;
  backend: DepthBackend | null;
  /** Worker-side inference time of the last frame, ms. */
  lastInferMs: number | null;
  /** Depth frames per second actually delivered (EMA). */
  fps: number;
  scale: number | null;
  scaleSource: ScaleSource | null;
}

export interface DepthEstimatorOptions {
  /** Tracked detections right now (used for scale calibration and obstacle exclusion). */
  getDetections: () => readonly DetectedObjectRecord[];
  createWorker?: () => WorkerLike;
  /** Grabs the current frame scaled to `size` (default: createImageBitmap with resize). */
  captureFrame?: (video: HTMLVideoElement, size: InputSize) => Promise<ImageBitmap | null>;
  config?: Partial<DepthWorkerConfig>;
  geometry?: GeometryOptions;
  targetFps?: number;
  /** Skip this tick (e.g. low battery, mic re-arm window). */
  shouldPause?: () => boolean;
  /** Epoch clock (frame timestamps; must match the detector's). */
  now?: () => number;
  /** Monotonic clock (watchdog, FPS). */
  clock?: () => number;
  /** false = no internal timer; call tick() yourself (tests). Default true. */
  autoSchedule?: boolean;
  onReady?: (backend: DepthBackend, loadMs: number) => void;
  onError?: (message: string, fatal: boolean) => void;
}

function defaultCreateWorker(): WorkerLike {
  return new Worker(new URL('./depth.worker.ts', import.meta.url), {
    type: 'module',
    name: 'drishti-depth',
  }) as unknown as WorkerLike;
}

async function defaultCaptureFrame(
  video: HTMLVideoElement,
  size: InputSize,
): Promise<ImageBitmap | null> {
  if (typeof createImageBitmap !== 'function') return null;
  try {
    return await createImageBitmap(video, {
      resizeWidth: size.width,
      resizeHeight: size.height,
      resizeQuality: 'low',
    });
  } catch {
    // Resize options unsupported: the worker scales while drawing.
    return createImageBitmap(video).catch(() => null);
  }
}

const HAVE_CURRENT_DATA = 2;

interface InFlight {
  id: number;
  timestamp: number;
  sentAt: number;
  detections: readonly DetectedObjectRecord[];
}

/** Boxes the depth analysis must not re-report: hazard classes (the engine has them) + people. */
export function exclusionBoxes(records: readonly DetectedObjectRecord[]): DepthRegion[] {
  const pad = 0.02;
  return records
    .filter(
      (r) => isHazardClass(r.label) || (D.EXCLUDE_LABELS as readonly string[]).includes(r.label),
    )
    .map((r) => ({
      x: r.bbox.x - pad,
      y: r.bbox.y - pad,
      width: r.bbox.width + 2 * pad,
      height: r.bbox.height + 2 * pad,
    }));
}

/**
 * Main-thread side of monocular depth: paces frames to the worker at 2–3 FPS (one in flight,
 * never queued), turns each result into a metric map (per-frame calibration against detected
 * objects, ground-plane fallback) and hazard candidates, and serves them to the hazard engine
 * as a DepthProvider. The worker and the model load lazily on the first start().
 */
export class DepthEstimator implements DepthProvider {
  private readonly opts: DepthEstimatorOptions;
  private readonly now: () => number;
  private readonly clock: () => number;
  private readonly calibrator: DepthScaleCalibrator;
  private worker: WorkerLike | null = null;
  private video: HTMLVideoElement | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private ready = false;
  private failed = false;
  private suspended = false;
  private disposed = false;
  private nextId = 1;
  private inFlight: InFlight | null = null;
  private observation: DepthObservation | null = null;
  private backend: DepthBackend | null = null;
  private lastInferMs: number | null = null;
  private lastResultAt = Number.NEGATIVE_INFINITY;
  private fpsEma = 0;
  private lastScale: { scale: number; source: ScaleSource } | null = null;

  constructor(options: DepthEstimatorOptions) {
    this.opts = options;
    this.now = options.now ?? (() => Date.now());
    this.clock = options.clock ?? (() => performance.now());
    this.calibrator = new DepthScaleCalibrator(options.geometry);
  }

  start(video: HTMLVideoElement): void {
    if (this.disposed || this.failed) return;
    this.video = video;
    this.ensureWorker();
    if ((this.opts.autoSchedule ?? true) && this.timer === null) {
      const interval = 1000 / (this.opts.targetFps ?? D.TARGET_FPS);
      this.timer = setInterval(() => {
        void this.tick();
      }, interval);
    }
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.video = null;
    this.observation = null;
  }

  /** Privacy curtain: no frames leave the camera, and everything seen is forgotten. */
  setSuspended(suspended: boolean): void {
    this.suspended = suspended;
    if (suspended) {
      this.observation = null;
      this.calibrator.reset();
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.stop();
    this.disposed = true;
    this.teardownWorker();
  }

  getObservation(now: number): DepthObservation | null {
    const obs = this.observation;
    if (!obs || this.suspended || now - obs.timestamp > D.OBSERVATION_MAX_AGE_MS) return null;
    return obs;
  }

  getStats(): DepthEstimatorStats {
    return {
      ready: this.ready,
      failed: this.failed,
      backend: this.backend,
      lastInferMs: this.lastInferMs,
      fps: this.fpsEma,
      scale: this.lastScale?.scale ?? null,
      scaleSource: this.lastScale?.source ?? null,
    };
  }

  /** Sends one frame if the worker is ready and idle. Returns true if a frame was sent. */
  async tick(): Promise<boolean> {
    if (this.inFlight && this.clock() - this.inFlight.sentAt > D.RESULT_TIMEOUT_MS) {
      this.inFlight = null; // lost reply: free the slot
    }
    const video = this.video;
    const worker = this.worker;
    if (!video || !worker || !this.ready || this.inFlight || this.suspended || this.failed) {
      return false;
    }
    if (this.opts.shouldPause?.()) return false;
    if (video.readyState < HAVE_CURRENT_DATA || video.videoWidth === 0) return false;

    const size = chooseInputSize(video.videoWidth, video.videoHeight);
    const flight: InFlight = {
      id: this.nextId++,
      timestamp: this.now(),
      sentAt: this.clock(),
      detections: [...this.opts.getDetections()],
    };
    this.inFlight = flight;
    const capture = this.opts.captureFrame ?? defaultCaptureFrame;
    const bitmap = await capture(video, size).catch(() => null);
    // suspended / disposed can flip while the capture was awaited.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (!bitmap || this.inFlight !== flight || this.suspended || this.disposed) {
      bitmap?.close();
      if (this.inFlight === flight) this.inFlight = null;
      return false;
    }
    const message: DepthRequest = {
      type: 'infer',
      id: flight.id,
      timestamp: flight.timestamp,
      width: size.width,
      height: size.height,
      bitmap,
    };
    worker.postMessage(message, [bitmap]);
    return true;
  }

  /** Worker reply handler (public for tests). */
  handleMessage(data: unknown): void {
    if (!isDepthResponse(data) || this.disposed) return;
    switch (data.type) {
      case 'ready':
        this.ready = true;
        this.backend = data.backend;
        console.info(
          `[Depth] ${data.backend} ready in ${data.loadMs.toFixed(0)} ms (${data.modelUrl})`,
        );
        this.opts.onReady?.(data.backend, data.loadMs);
        return;
      case 'result':
        if (this.inFlight?.id !== data.id) return; // late reply after a timeout / curtain
        this.onResult(data, this.inFlight);
        this.inFlight = null;
        return;
      case 'error':
        if (data.fatal) {
          console.warn('[Depth] disabled:', data.message);
          this.failed = true;
          this.ready = false;
          this.stop();
          this.teardownWorker();
        } else if (data.id !== null && this.inFlight?.id === data.id) {
          this.inFlight = null;
        }
        this.opts.onError?.(data.message, data.fatal);
        return;
    }
  }

  // ───────────────────────────── internals ─────────────────────────────

  private ensureWorker(): void {
    if (this.worker || this.failed) return;
    try {
      const worker = (this.opts.createWorker ?? defaultCreateWorker)();
      worker.onmessage = (event: MessageEvent) => {
        this.handleMessage(event.data);
      };
      worker.onerror = () => {
        this.handleMessage({ type: 'error', id: null, message: 'worker crashed', fatal: true });
      };
      this.worker = worker;
      const init: DepthRequest = {
        type: 'init',
        config: resolveDepthWorkerConfig(undefined, this.opts.config),
      };
      worker.postMessage(init);
    } catch (error) {
      this.failed = true;
      this.opts.onError?.(error instanceof Error ? error.message : String(error), true);
    }
  }

  private teardownWorker(): void {
    const worker = this.worker;
    this.worker = null;
    this.inFlight = null;
    if (!worker) return;
    try {
      worker.postMessage({ type: 'dispose' } satisfies DepthRequest);
    } catch {
      // Already gone.
    }
    worker.terminate();
  }

  private onResult(result: ResultMessage, flight: InFlight): void {
    this.lastInferMs = result.inferMs;
    const t = this.clock();
    const dt = t - this.lastResultAt;
    this.lastResultAt = t;
    if (Number.isFinite(dt) && dt > 0) {
      this.fpsEma = this.fpsEma === 0 ? 1000 / dt : 0.8 * this.fpsEma + 0.2 * (1000 / dt);
    }
    if (this.suspended) return;
    const map: DepthMap = {
      width: result.width,
      height: result.height,
      data: result.depth,
      timestamp: result.timestamp,
    };
    const scale = this.calibrator.update(map, flight.detections);
    if (!scale) {
      this.observation = null;
      return;
    }
    this.lastScale = { scale: scale.scale, source: scale.source };
    const candidates = analyzeDepthMap(map, {
      ...this.opts.geometry,
      scale: scale.scale,
      excludeBoxes: exclusionBoxes(flight.detections),
    });
    this.observation = createDepthObservation(map, scale.scale, candidates);
  }
}
