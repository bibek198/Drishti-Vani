import { setCameraFrameSize } from './cameraModel';
import { DRISHTI_CONFIG } from '../../config/constants';
import { filterImplausibleDetections } from './detectionFilter';
import type { DetectedObjectRecord, DrishtiEventBus } from '../../contracts';
import type { LuminanceSampler } from './luminance';
import type { RawDetection, SpatialRingBuffer } from './spatialBuffer';

/**
 * Minimal detector contract (satisfied by COCO-SSD's ObjectDetection).
 * Kept stable on purpose: alternative loaders (e.g. YOLO) implement exactly this.
 */
export interface ObjectDetectorModel {
  detect(input: HTMLVideoElement, maxNumBoxes?: number, minScore?: number): Promise<RawDetection[]>;
  dispose?: () => void;
}

/** Which detector family is running (HUD, logs, 'ready' status). */
export type DetectorKind = 'yolo' | 'coco-ssd';

/** Per-detector inference thresholds (VISION.DETECTOR_THRESHOLDS). */
export interface DetectorThresholds {
  /** Score floor passed to `detect()` and used by the spatial buffer at ingest. */
  minScore: number;
  /** Box cap passed to `detect()`. */
  maxBoxes: number;
}

export function detectorThresholds(kind: DetectorKind): DetectorThresholds {
  const T = DRISHTI_CONFIG.VISION.DETECTOR_THRESHOLDS;
  const t = kind === 'yolo' ? T.YOLO : T.COCO_SSD;
  return { minScore: t.MIN_CONFIDENCE, maxBoxes: t.MAX_DETECTIONS };
}

export interface LoadedDetector {
  model: ObjectDetectorModel;
  backend: string;
  /** Live TF.js tensor count, for leak monitoring in the HUD. */
  getTensorCount: () => number;
  /** Optional: which model variant was loaded (e.g. 'lite_mobilenet_v2'), for the HUD/logs. */
  variant?: string;
  /** Optional: time of one warm inference pass after shader compilation, in ms. */
  warmupMs?: number;
  /** Optional: detector family; absent means COCO-SSD (the original loader). */
  kind?: DetectorKind;
  /** Optional: thresholds for this detector; absent → VISION MAX/MIN defaults. */
  thresholds?: DetectorThresholds;
  /** Optional: class names the model can emit (any naming; normalized by the app). */
  classNames?: readonly string[];
}

/**
 * The lite weights (18 MB) come from Google's model storage on first load; after that they are
 * kept in IndexedDB so the app starts without the network (a flaky connection otherwise shows
 * "Vision model did not load"). Bump the version to drop an old cache.
 */
export const COCO_SSD_LITE_CACHE_URL = 'indexeddb://drishti-coco-ssd-lite-v1';

type CocoSsdModule = typeof import('@tensorflow-models/coco-ssd');
type CocoSsdModel = Awaited<ReturnType<CocoSsdModule['load']>>;

async function loadLiteCached(cocoSsd: CocoSsdModule): Promise<CocoSsdModel> {
  try {
    return await cocoSsd.load({ base: 'lite_mobilenet_v2', modelUrl: COCO_SSD_LITE_CACHE_URL });
  } catch {
    // Not cached yet (or IndexedDB unavailable): download it.
  }
  const model = await cocoSsd.load({ base: 'lite_mobilenet_v2' });
  // The library keeps its GraphModel in a private field; save it when present.
  const inner = (model as unknown as { model?: { save?: (url: string) => Promise<unknown> } })
    .model;
  void inner?.save?.(COCO_SSD_LITE_CACHE_URL).catch(() => undefined);
  return model;
}

/** COCO-SSD base networks this app chooses between. */
export type CocoSsdBase = 'lite_mobilenet_v2' | 'mobilenet_v2';

export interface DeviceCapabilities {
  /** navigator.hardwareConcurrency (logical cores). */
  cores?: number;
  /** navigator.deviceMemory in GB (Chromium only, capped at 8). */
  memoryGb?: number;
  /** navigator.connection.saveData. */
  saveData?: boolean;
  /** The TF.js backend in use; the full model is never worth it on CPU. */
  backend?: string;
}

/** Reads capability hints from the browser; every field may be missing. */
export function readDeviceCapabilities(
  nav: Partial<Navigator> | undefined = typeof navigator === 'undefined' ? undefined : navigator,
): DeviceCapabilities {
  if (!nav) return {};
  const extra = nav as {
    deviceMemory?: number;
    connection?: { saveData?: boolean };
  };
  return {
    cores: nav.hardwareConcurrency,
    memoryGb: extra.deviceMemory,
    saveData: extra.connection?.saveData,
  };
}

/**
 * Lite vs full COCO-SSD.
 *
 * Measured from the hosted model manifests: `lite_mobilenet_v2` ≈ 18 MB of float32 weights,
 * `mobilenet_v2` ≈ 67 MB (3.7× the download, roughly 2–3× the inference cost because the
 * full SSD head uses dense rather than depthwise convolutions). On the ₹12k reference phone
 * (4 GB RAM, 8 slow cores, Mali/Adreno 6xx) the full model would push frame time far past
 * the 100 ms walking budget and drain the battery, so it is only chosen when the device
 * reports high-end hints (≥ 8 cores AND ≥ 8 GB) on WebGL, with no data-saver flag. Unknown
 * memory (Safari/Firefox) counts as "not enough". The loader then verifies the choice with a
 * timed warm-up pass and falls back to lite if the full model is too slow (see
 * FULL_MODEL_MAX_WARM_MS). Recall gains of the full model are real but modest; the
 * India-trained YOLO detector (Phase 2) replaces both.
 */
export function selectDetectorBase(caps: DeviceCapabilities): CocoSsdBase {
  const V = DRISHTI_CONFIG.VISION;
  if (caps.saveData) return 'lite_mobilenet_v2';
  if (caps.backend !== undefined && caps.backend !== 'webgl' && caps.backend !== 'webgpu') {
    return 'lite_mobilenet_v2';
  }
  const coresOk = (caps.cores ?? 0) >= V.FULL_MODEL_MIN_CORES;
  const memoryOk = (caps.memoryGb ?? 0) >= V.FULL_MODEL_MIN_MEMORY_GB;
  return coresOk && memoryOk ? 'mobilenet_v2' : 'lite_mobilenet_v2';
}

export interface LoadCocoSsdOptions {
  /**
   * Base network. Default `lite_mobilenet_v2`. 'auto' uses selectDetectorBase + a timed warm-up.
   * Lite is the default because, measured on 128 labelled COCO images through this app's own
   * pipeline, the full model's gain is small (AP50 0.31 vs 0.29) and at the app's 0.35 threshold
   * it finds fewer vehicles and people (recall 0.27 vs 0.29), while costing a 67 MB download
   * (about 30 s more to boot on a laptop) and ~2x the frame time.
   */
  base?: CocoSsdBase | 'auto';
}

/**
 * Lazily loads TF.js + COCO-SSD on WebGL with CPU fallback and runs a warm-up pass so the
 * first real query does not pay shader compilation cost. The base network is chosen by
 * device capability (see selectDetectorBase).
 * Dynamic imports keep the ~1 MB TF.js bundle off the critical first paint.
 */
export async function loadCocoSsdDetector(
  options: LoadCocoSsdOptions = {},
): Promise<LoadedDetector> {
  const [tf, cocoSsd] = await Promise.all([
    import('@tensorflow/tfjs'),
    import('@tensorflow-models/coco-ssd'),
  ]);
  const webglOk = await tf.setBackend('webgl').catch(() => false);
  if (!webglOk) await tf.setBackend('cpu');
  await tf.ready();
  const backend = tf.getBackend();

  type CocoModel = Awaited<ReturnType<typeof cocoSsd.load>>;
  const warm = async (model: CocoModel): Promise<number> => {
    const input = tf.zeros(
      [DRISHTI_CONFIG.VISION.FRAME_HEIGHT, DRISHTI_CONFIG.VISION.FRAME_WIDTH, 3],
      'int32',
    );
    try {
      const frame = input as Parameters<CocoModel['detect']>[0];
      await model.detect(frame, 1); // compiles shaders
      const t0 = performance.now();
      await model.detect(frame, 1); // steady-state cost
      return performance.now() - t0;
    } finally {
      input.dispose();
    }
  };
  const loadLite = async (): Promise<{ model: CocoModel; ms: number; variant: CocoSsdBase }> => {
    const model = await loadLiteCached(cocoSsd);
    return { model, ms: await warm(model), variant: 'lite_mobilenet_v2' };
  };

  const requested = options.base ?? 'lite_mobilenet_v2';
  const base =
    requested === 'auto' ? selectDetectorBase({ ...readDeviceCapabilities(), backend }) : requested;

  let loaded: { model: CocoModel; ms: number; variant: CocoSsdBase };
  if (base === 'mobilenet_v2') {
    try {
      const full = await cocoSsd.load({ base: 'mobilenet_v2' });
      const ms = await warm(full);
      if (requested === 'auto' && ms > DRISHTI_CONFIG.VISION.FULL_MODEL_MAX_WARM_MS) {
        console.info(`[VisionEngine] mobilenet_v2 too slow (${ms.toFixed(0)} ms); using lite`);
        full.dispose();
        loaded = await loadLite();
      } else {
        loaded = { model: full, ms, variant: 'mobilenet_v2' };
      }
    } catch (error) {
      console.warn('[VisionEngine] mobilenet_v2 failed to load; using lite:', error);
      loaded = await loadLite();
    }
  } else {
    loaded = await loadLite();
  }

  return {
    model: loaded.model,
    backend,
    getTensorCount: () => tf.memory().numTensors,
    variant: loaded.variant,
    warmupMs: loaded.ms,
    kind: 'coco-ssd',
    thresholds: detectorThresholds('coco-ssd'),
  };
}

// ───────────────────────────── adaptive FPS ─────────────────────────────

/** Coarse motion state from the IMU step detector (owned by the motion module). */
export type WalkingState = 'WALKING' | 'STILL' | 'UNKNOWN';

export type FpsReason = WalkingState | 'LOW_BATTERY' | 'SLOW_FRAMES';

export interface FpsPolicyInput {
  walking: WalkingState;
  batteryLow: boolean;
  slowFrames: boolean;
}

export interface FpsDecision {
  fps: number;
  reason: FpsReason;
}

/**
 * Adaptive inference rate (spec §2.5): walking 12 (10–15), still 5, 2 when the battery is
 * low, and at most 5 when frames are too slow to keep up. Thermal throttling has no web API; slow frames are
 * its observable symptom, so SLOW_FRAMES stands in for it.
 */
export function chooseTargetFps(input: FpsPolicyInput): FpsDecision {
  const F = DRISHTI_CONFIG.VISION.ADAPTIVE_FPS;
  if (input.batteryLow) return { fps: F.LOW_POWER, reason: 'LOW_BATTERY' };
  // Slow frames already cap the rate; dropping to LOW_POWER on top would starve the hazard
  // engine on exactly the budget phones that need it, so only stop pushing past STILL.
  if (input.slowFrames) return { fps: F.STILL, reason: 'SLOW_FRAMES' };
  if (input.walking === 'WALKING') return { fps: F.WALKING, reason: 'WALKING' };
  if (input.walking === 'STILL') return { fps: F.STILL, reason: 'STILL' };
  return { fps: F.UNKNOWN, reason: 'UNKNOWN' };
}

/** Slow-frame detector with hysteresis, so the rate does not oscillate at the threshold. */
export function isSlowFrames(wasSlow: boolean, frameMsEma: number): boolean {
  const F = DRISHTI_CONFIG.VISION.ADAPTIVE_FPS;
  return wasSlow ? frameMsEma > F.SLOW_FRAME_RECOVER_MS : frameMsEma > F.SLOW_FRAME_MS;
}

interface BatteryManagerLike {
  level: number;
  charging: boolean;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface BatteryWatch {
  isLow: () => boolean;
  stop: () => void;
}

/**
 * Tracks "battery below LOW_BATTERY_LEVEL and not charging" via navigator.getBattery
 * (Chromium only). Where the API is missing the battery is reported as not low.
 */
export function watchBatteryLow(
  nav: unknown = typeof navigator === 'undefined' ? undefined : navigator,
): BatteryWatch {
  let low = false;
  let stopped = false;
  let detach: (() => void) | null = null;
  const getBattery = (nav as { getBattery?: () => Promise<BatteryManagerLike> } | undefined)
    ?.getBattery;
  if (typeof getBattery === 'function') {
    getBattery
      .call(nav)
      .then((battery) => {
        if (stopped) return;
        const update = (): void => {
          low =
            !battery.charging &&
            battery.level < DRISHTI_CONFIG.VISION.ADAPTIVE_FPS.LOW_BATTERY_LEVEL;
        };
        update();
        battery.addEventListener('levelchange', update);
        battery.addEventListener('chargingchange', update);
        detach = () => {
          battery.removeEventListener('levelchange', update);
          battery.removeEventListener('chargingchange', update);
        };
      })
      .catch(() => undefined);
  }
  return {
    isLow: () => low,
    stop: () => {
      stopped = true;
      detach?.();
      detach = null;
    },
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
  /** Current pacing target and why the policy chose it. */
  targetFps: number;
  fpsReason: FpsReason | 'MANUAL';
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
  /** Motion state from the IMU module; absent → 'UNKNOWN'. */
  getWalkingState?: () => WalkingState;
  /** Battery override (tests); absent → navigator.getBattery watcher. */
  isBatteryLow?: () => boolean;
  /** Adaptive FPS policy on (default). When false, only setTargetFps changes the rate. */
  adaptiveFps?: boolean;
  /** Called when the policy changes the target rate. */
  onTargetFpsChange?: (decision: FpsDecision) => void;
  /** Per-detector `detect()` thresholds; absent → VISION MAX_DETECTIONS / MIN_CONFIDENCE. */
  thresholds?: DetectorThresholds;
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
 * Silent Vision Sentinel: runs the detector on new video frames at an adaptive rate.
 *  - Paced by requestVideoFrameCallback (rAF fallback) with a minimum interval of
 *    1000 / targetFps. The target comes from chooseTargetFps (walking / still / low battery
 *    / slow frames), re-evaluated every POLICY_INTERVAL_MS, or from setTargetFps.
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
  private frameMsEma = 0;
  private slowFrames = false;
  private inferenceCount = 0;
  private sceneLuminance: number | null = null;

  private targetFps: number = DRISHTI_CONFIG.VISION.ADAPTIVE_FPS.UNKNOWN;
  private intervalMs = 1000 / this.targetFps;
  private fpsReason: FpsReason | 'MANUAL' = 'UNKNOWN';
  private lastPolicyAt = Number.NEGATIVE_INFINITY;
  private nextDueAt = Number.NEGATIVE_INFINITY;
  private lastTickAt = Number.NEGATIVE_INFINITY;
  private tickPeriodEma = 0;
  private battery: BatteryWatch | null = null;

  constructor(options: VisionSentinelOptions) {
    this.opts = options;
    this.now = options.now ?? (() => Date.now());
    this.clock = options.clock ?? (() => performance.now());
  }

  start(video: HTMLVideoElement): void {
    this.stop();
    this.video = video;
    this.running = true;
    if (this.isAdaptive() && !this.opts.isBatteryLow && !this.battery) {
      this.battery = watchBatteryLow();
    }
    this.lastPolicyAt = Number.NEGATIVE_INFINITY;
    this.lastTickAt = Number.NEGATIVE_INFINITY;
    this.nextDueAt = Number.NEGATIVE_INFINITY;
    this.scheduleNext();
  }

  stop(): void {
    this.running = false;
    this.cancelScheduled();
    this.video = null;
  }

  /** True while the scheduler is armed on a video (used by the resume path). */
  isRunning(): boolean {
    return this.running;
  }

  /**
   * Sets the inference pacing target (clamped to ADAPTIVE_FPS.MIN..MAX). With the adaptive
   * policy on, the next policy evaluation may replace it; pass `adaptiveFps: false` to pin it.
   */
  setTargetFps(fps: number, reason: FpsReason | 'MANUAL' = 'MANUAL'): void {
    const F = DRISHTI_CONFIG.VISION.ADAPTIVE_FPS;
    const clamped = Math.min(F.MAX, Math.max(F.MIN, Number.isFinite(fps) ? fps : F.UNKNOWN));
    this.targetFps = clamped;
    this.intervalMs = 1000 / clamped;
    this.fpsReason = reason;
  }

  getTargetFps(): number {
    return this.targetFps;
  }

  /** Re-runs the adaptive policy now. Returns the decision (also applied when adaptive). */
  evaluateFpsPolicy(): FpsDecision {
    this.slowFrames = isSlowFrames(this.slowFrames, this.frameMsEma);
    const decision = chooseTargetFps({
      walking: this.opts.getWalkingState?.() ?? 'UNKNOWN',
      batteryLow: this.opts.isBatteryLow?.() ?? this.battery?.isLow() ?? false,
      slowFrames: this.slowFrames,
    });
    if (this.isAdaptive()) {
      const changed = decision.fps !== this.targetFps || decision.reason !== this.fpsReason;
      this.setTargetFps(decision.fps, decision.reason);
      if (changed) this.opts.onTargetFpsChange?.(decision);
    }
    return decision;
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
      targetFps: this.targetFps,
      fpsReason: this.fpsReason,
    };
  }

  dispose(): void {
    this.stop();
    this.battery?.stop();
    this.battery = null;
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
        this.opts.thresholds?.maxBoxes ?? DRISHTI_CONFIG.VISION.MAX_DETECTIONS_PER_FRAME,
        this.opts.thresholds?.minScore ?? DRISHTI_CONFIG.VISION.MIN_DETECTION_CONFIDENCE,
      );
      // Curtain dropped while inference was in flight: discard the frame.
      // (Method call, not the field: the flag may have flipped during the await.)
      if (this.isSuspended()) return false;

      const timestamp = this.now();
      // Distance estimates follow the real frame shape (portrait phone, 16:9 webcam).
      setCameraFrameSize(video.videoWidth, video.videoHeight);
      const detections = this.opts.buffer.ingestFrame(
        filterImplausibleDetections(predictions, video.videoWidth, video.videoHeight),
        video.videoWidth,
        video.videoHeight,
        timestamp,
      );
      this.sampleLuminance(video, started);

      this.lastFrameMs = this.clock() - started;
      this.frameMsEma =
        this.frameMsEma === 0 ? this.lastFrameMs : 0.7 * this.frameMsEma + 0.3 * this.lastFrameMs;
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

  private isAdaptive(): boolean {
    return this.opts.adaptiveFps ?? true;
  }

  private readonly onTick = (): void => {
    this.handle = null;
    const video = this.video;
    if (!this.running || !video) return;
    const t = this.clock();
    this.trackTick(t);
    if (
      this.isAdaptive() &&
      t - this.lastPolicyAt >= DRISHTI_CONFIG.VISION.ADAPTIVE_FPS.POLICY_INTERVAL_MS
    ) {
      this.lastPolicyAt = t;
      this.evaluateFpsPolicy();
    }
    if (
      !this.isInferring &&
      !this.suspended &&
      t >= this.nextDueAt - this.slackMs() &&
      !(this.opts.shouldDefer?.() ?? false)
    ) {
      this.advanceDue(t);
      void this.processFrame(video);
    }
    this.scheduleNext();
  };

  /**
   * Ticks arrive at the camera frame rate, so a strict `elapsed >= interval` check would
   * round the rate down to a divisor of it (12 FPS on a 15 Hz camera would become 7.5).
   * Instead each inference lands on the frame nearest its due time (half a tick of slack)
   * and due times advance by exactly one interval, so the average rate matches the target.
   */
  private slackMs(): number {
    return Math.min(this.tickPeriodEma / 2, this.intervalMs / 2);
  }

  private advanceDue(t: number): void {
    // Fell behind (slow inference, hidden tab, first frame): restart the cadence from now.
    const base = this.nextDueAt >= t - this.intervalMs ? this.nextDueAt : t;
    this.nextDueAt = base + this.intervalMs;
  }

  private trackTick(t: number): void {
    const dt = t - this.lastTickAt;
    this.lastTickAt = t;
    if (!Number.isFinite(dt) || dt <= 0 || dt > 1000) return; // skip gaps (tab hidden)
    this.tickPeriodEma = this.tickPeriodEma === 0 ? dt : 0.9 * this.tickPeriodEma + 0.1 * dt;
  }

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
