import { rgbaToChw } from './preprocess';
import type {
  DepthBackend,
  DepthRequest,
  DepthResponse,
  DepthWorkerConfig,
  InferMessage,
} from './protocol';

/** The slice of an onnxruntime-web InferenceSession the worker uses (fakeable in tests). */
export interface DepthSession {
  readonly inputNames: readonly string[];
  readonly outputNames: readonly string[];
  run(feeds: Record<string, unknown>): Promise<Record<string, DepthTensorLike>>;
  release?: () => Promise<void>;
}

export interface DepthTensorLike {
  readonly dims: readonly number[];
  readonly data: unknown;
  dispose?: () => void;
}

export interface LoadedSession {
  session: DepthSession;
  backend: DepthBackend;
  modelUrl: string;
}

export interface DepthWorkerDeps {
  loadSession(config: DepthWorkerConfig): Promise<LoadedSession>;
  /** Wraps CHW float data as the runtime's input tensor. */
  makeInput(data: Float32Array, dims: readonly number[]): unknown;
  /** Draws the bitmap scaled to width × height and returns its RGBA bytes. */
  readPixels(bitmap: ImageBitmap, width: number, height: number): Uint8ClampedArray;
  post(message: DepthResponse, transfer?: Transferable[]): void;
  now?: () => number;
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Worker-side logic, independent of the worker global and of onnxruntime-web so it can be
 * tested with a fake session. One inference at a time; a frame that arrives while busy or
 * before the model is ready is answered with a non-fatal error (the main thread never sends
 * one, but the worker must never queue frames).
 */
export class DepthWorkerCore {
  private readonly deps: DepthWorkerDeps;
  private readonly now: () => number;
  private session: DepthSession | null = null;
  private loading: Promise<void> | null = null;
  private busy = false;
  private dead = false;

  constructor(deps: DepthWorkerDeps) {
    this.deps = deps;
    this.now = deps.now ?? (() => performance.now());
  }

  async handle(message: DepthRequest): Promise<void> {
    switch (message.type) {
      case 'init':
        await this.init(message.config);
        return;
      case 'infer':
        await this.infer(message);
        return;
      case 'dispose':
        await this.dispose();
        return;
    }
  }

  private async init(config: DepthWorkerConfig): Promise<void> {
    if (this.session || this.loading) return;
    const started = this.now();
    this.loading = (async () => {
      try {
        const loaded = await this.deps.loadSession(config);
        if (this.dead) {
          await loaded.session.release?.();
          return;
        }
        this.session = loaded.session;
        this.deps.post({
          type: 'ready',
          backend: loaded.backend,
          modelUrl: loaded.modelUrl,
          loadMs: this.now() - started,
        });
      } catch (error) {
        this.deps.post({ type: 'error', id: null, message: errorText(error), fatal: true });
      } finally {
        this.loading = null;
      }
    })();
    await this.loading;
  }

  private async infer(message: InferMessage): Promise<void> {
    const { id, bitmap, width, height, timestamp } = message;
    const session = this.session;
    if (!session || this.busy) {
      bitmap.close();
      this.deps.post({
        type: 'error',
        id,
        message: session ? 'busy' : 'not ready',
        fatal: false,
      });
      return;
    }
    this.busy = true;
    const started = this.now();
    try {
      let rgba: Uint8ClampedArray;
      try {
        rgba = this.deps.readPixels(bitmap, width, height);
      } finally {
        bitmap.close();
      }
      const input = this.deps.makeInput(rgbaToChw(rgba, width, height), [1, 3, height, width]);
      const inputName = session.inputNames[0] ?? 'pixel_values';
      const outputName = session.outputNames[0] ?? 'predicted_depth';
      const outputs = await session.run({ [inputName]: input });
      const out = outputs[outputName];
      if (!out || !(out.data instanceof Float32Array)) {
        throw new Error(`model output "${outputName}" missing or not float32`);
      }
      // predicted_depth is [1, H, W] (or [H, W]); H, W equal the input size for 14-multiples.
      const outH = out.dims.at(-2) ?? 0;
      const outW = out.dims.at(-1) ?? 0;
      if (outW * outH !== out.data.length || outW === 0) {
        throw new Error(`unexpected output shape [${out.dims.join(', ')}]`);
      }
      const depth = new Float32Array(out.data); // own copy: the transfer must not detach ORT memory
      for (const t of Object.values(outputs)) t.dispose?.();
      this.deps.post(
        {
          type: 'result',
          id,
          timestamp,
          width: outW,
          height: outH,
          depth,
          inferMs: this.now() - started,
        },
        [depth.buffer],
      );
    } catch (error) {
      this.deps.post({ type: 'error', id, message: errorText(error), fatal: false });
    } finally {
      this.busy = false;
    }
  }

  private async dispose(): Promise<void> {
    this.dead = true;
    const session = this.session;
    this.session = null;
    await session?.release?.().catch(() => undefined);
  }
}
