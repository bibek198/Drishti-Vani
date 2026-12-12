import type { DepthWorkerConfig } from './protocol';
import type { DepthSession, LoadedSession } from './workerCore';

type OrtModule = typeof import('onnxruntime-web/webgpu');

interface GpuLike {
  requestAdapter(): Promise<{ features: { has(name: string): boolean } } | null>;
}

/** WebGPU with fp16 shaders (the q4f16 model needs them). */
export async function hasWebGpuF16(nav: unknown = globalThis.navigator): Promise<boolean> {
  const gpu = (nav as { gpu?: GpuLike } | undefined)?.gpu;
  if (!gpu) return false;
  try {
    const adapter = await gpu.requestAdapter();
    return adapter?.features.has('shader-f16') ?? false;
  } catch {
    return false;
  }
}

/** Model bytes, from Cache Storage when present (offline after the first download). */
export async function fetchModelBytes(url: string, cacheName: string | null): Promise<Uint8Array> {
  const cache =
    cacheName && typeof caches !== 'undefined'
      ? await caches.open(cacheName).catch(() => null)
      : null;
  const cached = await cache?.match(url).catch(() => undefined);
  if (cached) return new Uint8Array(await cached.arrayBuffer());
  const response = await fetch(url, { mode: 'cors' });
  if (!response.ok) throw new Error(`depth model download failed: HTTP ${response.status}`);
  if (cache) await cache.put(url, response.clone()).catch(() => undefined);
  return new Uint8Array(await response.arrayBuffer());
}

/**
 * onnxruntime-web adapters for the worker. The runtime (and its ~25 MB wasm) is imported
 * lazily, only when depth sensing is actually switched on.
 *   WebGPU + shader-f16 → webgpuModelUrl (q4f16) on ['webgpu', 'wasm']
 *   otherwise           → modelUrl (int8) on ['wasm']
 */
export function createOrtAdapters(): {
  loadSession: (config: DepthWorkerConfig) => Promise<LoadedSession>;
  makeInput: (data: Float32Array, dims: readonly number[]) => unknown;
} {
  let ort: OrtModule | null = null;

  const create = async (
    url: string,
    providers: string[],
    cacheName: string | null,
  ): Promise<DepthSession> => {
    if (!ort) throw new Error('onnxruntime-web not loaded');
    const bytes = await fetchModelBytes(url, cacheName);
    return ort.InferenceSession.create(bytes, {
      executionProviders: providers,
      graphOptimizationLevel: 'all',
    });
  };

  return {
    async loadSession(config) {
      ort = await import('onnxruntime-web/webgpu');
      if (config.wasmPaths) ort.env.wasm.wasmPaths = config.wasmPaths;
      // Threads need SharedArrayBuffer (cross-origin isolation); otherwise single-threaded.
      ort.env.wasm.numThreads = globalThis.crossOriginIsolated ? config.wasmThreads : 1;
      if (config.webgpuModelUrl && (await hasWebGpuF16())) {
        try {
          const session = await create(config.webgpuModelUrl, ['webgpu', 'wasm'], config.cacheName);
          return { session, backend: 'webgpu', modelUrl: config.webgpuModelUrl };
        } catch (error) {
          console.warn('[Depth] WebGPU session failed; falling back to wasm:', error);
        }
      }
      const session = await create(config.modelUrl, ['wasm'], config.cacheName);
      return { session, backend: 'wasm', modelUrl: config.modelUrl };
    },
    makeInput(data, dims) {
      if (!ort) throw new Error('onnxruntime-web not loaded');
      return new ort.Tensor('float32', data, [...dims]);
    },
  };
}
