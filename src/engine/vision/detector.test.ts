import { describe, expect, it } from 'vitest';
import { createEventBus } from '../../contracts';
import {
  chooseTargetFps,
  isSlowFrames,
  selectDetectorBase,
  VisionSentinel,
  watchBatteryLow,
  type ObjectDetectorModel,
  type WalkingState,
} from './detector';
import { SpatialRingBuffer, type RawDetection } from './spatialBuffer';

class DeferredModel implements ObjectDetectorModel {
  calls = 0;
  disposed = false;
  private resolvers: Array<(r: RawDetection[]) => void> = [];
  detect(): Promise<RawDetection[]> {
    this.calls++;
    return new Promise((resolve) => this.resolvers.push(resolve));
  }
  resolveNext(result: RawDetection[]): void {
    this.resolvers.shift()?.(result);
  }
  dispose(): void {
    this.disposed = true;
  }
}

const fakeVideo = {
  readyState: 4,
  videoWidth: 640,
  videoHeight: 480,
} as unknown as HTMLVideoElement;
const bottle: RawDetection = { class: 'bottle', score: 0.9, bbox: [500, 100, 64, 120] };

function setup() {
  const model = new DeferredModel();
  const buffer = new SpatialRingBuffer();
  const bus = createEventBus();
  const frames: number[] = [];
  bus.on('vision:frame', (f) => frames.push(f.detections.length));
  let t = 0;
  const sentinel = new VisionSentinel({
    model,
    buffer,
    bus,
    now: () => 1_000,
    clock: () => (t += 10),
  });
  return { model, buffer, frames, sentinel };
}

describe('VisionSentinel', () => {
  it('skips frames while an inference is in flight (isInferring lock)', async () => {
    const { model, sentinel, frames } = setup();
    const first = sentinel.processFrame(fakeVideo);
    await expect(sentinel.processFrame(fakeVideo)).resolves.toBe(false);
    await expect(sentinel.processFrame(fakeVideo)).resolves.toBe(false);
    expect(model.calls).toBe(1);

    model.resolveNext([bottle]);
    await expect(first).resolves.toBe(true);
    expect(frames).toEqual([1]);

    const next = sentinel.processFrame(fakeVideo);
    expect(model.calls).toBe(2);
    model.resolveNext([]);
    await expect(next).resolves.toBe(true);
  });

  it('feeds detections into the spatial buffer with sector classification', async () => {
    const { model, sentinel, buffer } = setup();
    const p = sentinel.processFrame(fakeVideo);
    model.resolveNext([bottle]);
    await p;
    expect(buffer.findByLabel('bottle', 1_000)?.record.spatial.sector).toBe('RIGHT');
  });

  it('does not run on an unready video', async () => {
    const { model, sentinel } = setup();
    const notReady = {
      readyState: 1,
      videoWidth: 0,
      videoHeight: 0,
    } as unknown as HTMLVideoElement;
    await expect(sentinel.processFrame(notReady)).resolves.toBe(false);
    expect(model.calls).toBe(0);
  });

  it('privacy suspension blocks inference, clears memory and discards in-flight frames', async () => {
    const { model, sentinel, buffer, frames } = setup();
    const warm = sentinel.processFrame(fakeVideo);
    model.resolveNext([bottle]);
    await warm;
    expect(buffer.size).toBe(1);

    const inFlight = sentinel.processFrame(fakeVideo);
    sentinel.setSuspended(true);
    expect(buffer.size).toBe(0);
    model.resolveNext([bottle]);
    await expect(inFlight).resolves.toBe(false);
    expect(buffer.size).toBe(0);
    expect(frames).toHaveLength(1);

    await expect(sentinel.processFrame(fakeVideo)).resolves.toBe(false);
    expect(model.calls).toBe(2);
  });

  it('releases the lock after a model error', async () => {
    const buffer = new SpatialRingBuffer();
    let fail = true;
    const model: ObjectDetectorModel = {
      detect: () => (fail ? Promise.reject(new Error('webgl lost')) : Promise.resolve([])),
    };
    const sentinel = new VisionSentinel({ model, buffer });
    const original = console.error;
    console.error = () => undefined;
    await expect(sentinel.processFrame(fakeVideo)).resolves.toBe(false);
    console.error = original;
    fail = false;
    await expect(sentinel.processFrame(fakeVideo)).resolves.toBe(true);
  });
});

describe('VisionSentinel scheduling', () => {
  it('defers new inference while shouldDefer() is true (mic re-arm window)', () => {
    let defer = true;
    let rafCb: FrameRequestCallback | null = null;
    const g = globalThis as unknown as {
      requestAnimationFrame: (cb: FrameRequestCallback) => number;
      cancelAnimationFrame: (id: number) => void;
    };
    const origRaf = g.requestAnimationFrame;
    const origCancel = g.cancelAnimationFrame;
    g.requestAnimationFrame = (cb) => {
      rafCb = cb;
      return 1;
    };
    g.cancelAnimationFrame = () => undefined;
    try {
      let calls = 0;
      let t = 0;
      const sentinel = new VisionSentinel({
        model: {
          detect: () => {
            calls++;
            return new Promise<RawDetection[]>(() => undefined);
          },
        },
        buffer: new SpatialRingBuffer(),
        clock: () => (t += 300),
        shouldDefer: () => defer,
      });
      sentinel.start(fakeVideo);
      const tick = () => {
        const cb = rafCb;
        rafCb = null;
        cb?.(0);
      };
      tick();
      tick();
      expect(calls).toBe(0);
      defer = false;
      tick();
      expect(calls).toBe(1);
      sentinel.stop();
    } finally {
      g.requestAnimationFrame = origRaf;
      g.cancelAnimationFrame = origCancel;
    }
  });
});

describe('adaptive FPS policy', () => {
  it('walks at 12, stands at 5, defaults to 10', () => {
    const base = { batteryLow: false, slowFrames: false };
    expect(chooseTargetFps({ ...base, walking: 'WALKING' })).toEqual({
      fps: 12,
      reason: 'WALKING',
    });
    expect(chooseTargetFps({ ...base, walking: 'STILL' })).toEqual({ fps: 5, reason: 'STILL' });
    expect(chooseTargetFps({ ...base, walking: 'UNKNOWN' })).toEqual({
      fps: 10,
      reason: 'UNKNOWN',
    });
  });

  it('drops to 2 FPS on low battery and caps slow frames at 5, even while walking', () => {
    expect(chooseTargetFps({ walking: 'WALKING', batteryLow: true, slowFrames: false })).toEqual({
      fps: 2,
      reason: 'LOW_BATTERY',
    });
    expect(chooseTargetFps({ walking: 'WALKING', batteryLow: false, slowFrames: true })).toEqual({
      fps: 5,
      reason: 'SLOW_FRAMES',
    });
  });

  it('applies hysteresis to the slow-frame detector', () => {
    expect(isSlowFrames(false, 250)).toBe(false);
    expect(isSlowFrames(false, 350)).toBe(true);
    expect(isSlowFrames(true, 250)).toBe(true);
    expect(isSlowFrames(true, 150)).toBe(false);
  });
});

describe('selectDetectorBase', () => {
  it('uses the full model only on high-end WebGL devices', () => {
    expect(selectDetectorBase({ cores: 8, memoryGb: 8, backend: 'webgl' })).toBe('mobilenet_v2');
  });

  it('keeps lite on budget phones, unknown memory, CPU backend or data saver', () => {
    expect(selectDetectorBase({ cores: 8, memoryGb: 4, backend: 'webgl' })).toBe(
      'lite_mobilenet_v2',
    );
    expect(selectDetectorBase({ cores: 8, backend: 'webgl' })).toBe('lite_mobilenet_v2');
    expect(selectDetectorBase({ cores: 8, memoryGb: 8, backend: 'cpu' })).toBe('lite_mobilenet_v2');
    expect(selectDetectorBase({ cores: 12, memoryGb: 8, saveData: true })).toBe(
      'lite_mobilenet_v2',
    );
  });
});

describe('watchBatteryLow', () => {
  function fakeBattery(level: number, charging: boolean) {
    const listeners = new Map<string, () => void>();
    return {
      level,
      charging,
      listeners,
      addEventListener: (type: string, cb: () => void) => listeners.set(type, cb),
      removeEventListener: (type: string) => listeners.delete(type),
    };
  }

  it('reports low below 20% when not charging and follows charging changes', async () => {
    const battery = fakeBattery(0.15, false);
    const watch = watchBatteryLow({ getBattery: () => Promise.resolve(battery) });
    await Promise.resolve();
    await Promise.resolve();
    expect(watch.isLow()).toBe(true);
    battery.charging = true;
    battery.listeners.get('chargingchange')?.();
    expect(watch.isLow()).toBe(false);
    watch.stop();
    expect(battery.listeners.size).toBe(0);
  });

  it('reports not low where getBattery is unavailable', () => {
    expect(watchBatteryLow({}).isLow()).toBe(false);
    expect(watchBatteryLow(undefined).isLow()).toBe(false);
  });
});

describe('VisionSentinel adaptive pacing', () => {
  type Raf = (cb: FrameRequestCallback) => number;
  const g = globalThis as unknown as {
    requestAnimationFrame: Raf;
    cancelAnimationFrame: (id: number) => void;
  };

  async function simulate(opts: {
    walking?: WalkingState;
    batteryLow?: boolean;
    tickMs?: number;
    durationMs: number;
    detectMs?: number;
  }) {
    let rafCb: FrameRequestCallback | null = null;
    const origRaf = g.requestAnimationFrame;
    const origCancel = g.cancelAnimationFrame;
    g.requestAnimationFrame = (cb) => {
      rafCb = cb;
      return 1;
    };
    g.cancelAnimationFrame = () => undefined;
    let t = 0;
    let calls = 0;
    const sentinel = new VisionSentinel({
      model: {
        detect: () => {
          calls++;
          t += opts.detectMs ?? 0;
          return Promise.resolve([]);
        },
      },
      buffer: new SpatialRingBuffer(),
      clock: () => t,
      getWalkingState: () => opts.walking ?? 'UNKNOWN',
      isBatteryLow: () => opts.batteryLow ?? false,
    });
    try {
      sentinel.start(fakeVideo);
      while (t < opts.durationMs) {
        t += opts.tickMs ?? 1000 / 30;
        const cb = rafCb as FrameRequestCallback | null;
        rafCb = null;
        cb?.(0);
        await Promise.resolve();
        await Promise.resolve();
      }
      return { calls, stats: sentinel.getStats() };
    } finally {
      sentinel.stop();
      g.requestAnimationFrame = origRaf;
      g.cancelAnimationFrame = origCancel;
    }
  }

  it('runs about 12 inferences per second while walking (30 Hz camera)', async () => {
    const { calls, stats } = await simulate({ walking: 'WALKING', durationMs: 2000 });
    expect(stats.targetFps).toBe(12);
    expect(calls).toBeGreaterThanOrEqual(22);
    expect(calls).toBeLessThanOrEqual(26);
  });

  it('keeps the 12 FPS target on a 15 Hz camera instead of rounding down to 7.5', async () => {
    const { calls } = await simulate({ walking: 'WALKING', tickMs: 1000 / 15, durationMs: 2000 });
    expect(calls).toBeGreaterThanOrEqual(22);
  });

  it('runs about 5 per second when still and 2 on low battery', async () => {
    const still = await simulate({ walking: 'STILL', durationMs: 2000 });
    expect(still.calls).toBeGreaterThanOrEqual(9);
    expect(still.calls).toBeLessThanOrEqual(11);
    const low = await simulate({ walking: 'WALKING', batteryLow: true, durationMs: 2000 });
    expect(low.stats.fpsReason).toBe('LOW_BATTERY');
    expect(low.calls).toBeGreaterThanOrEqual(3);
    expect(low.calls).toBeLessThanOrEqual(5);
  });

  it('stops pushing past 5 FPS when frame processing is too slow', async () => {
    const { stats } = await simulate({ walking: 'WALKING', durationMs: 3000, detectMs: 400 });
    expect(stats.fpsReason).toBe('SLOW_FRAMES');
    expect(stats.targetFps).toBe(5);
  });

  it('setTargetFps clamps to the allowed range and pins the rate when not adaptive', () => {
    const sentinel = new VisionSentinel({
      model: { detect: () => Promise.resolve([]) },
      buffer: new SpatialRingBuffer(),
      adaptiveFps: false,
      getWalkingState: () => 'WALKING',
    });
    sentinel.setTargetFps(60);
    expect(sentinel.getTargetFps()).toBe(15);
    sentinel.setTargetFps(0);
    expect(sentinel.getTargetFps()).toBe(1);
    sentinel.setTargetFps(7);
    sentinel.evaluateFpsPolicy();
    expect(sentinel.getStats()).toMatchObject({ targetFps: 7, fpsReason: 'MANUAL' });
  });
});
