import { describe, expect, it } from 'vitest';
import { createEventBus } from '../../contracts';
import { VisionSentinel, type ObjectDetectorModel } from './detector';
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
