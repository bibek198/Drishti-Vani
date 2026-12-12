/**
 * Message protocol between the main thread (DepthEstimator) and the depth worker.
 *
 *   main → worker   init     once; the worker loads the model and answers ready / error
 *                   infer    one frame (an ImageBitmap, transferred); exactly one result or
 *                            error comes back with the same id
 *                   dispose  release the session
 *   worker → main   ready    backend in use
 *                   result   relative inverse depth, Float32Array (buffer transferred)
 *                   error    fatal = the worker cannot run depth at all
 */

export type DepthBackend = 'webgpu' | 'wasm';

export interface DepthWorkerConfig {
  /** Model for the wasm backend (int8 quantized). */
  modelUrl: string;
  /** Model for WebGPU (needs shader-f16), or null to never use WebGPU. */
  webgpuModelUrl: string | null;
  /** Where onnxruntime-web loads its .wasm files from; null = bundled with the app. */
  wasmPaths: string | null;
  wasmThreads: number;
  /** Cache Storage bucket for the model bytes, or null to skip caching. */
  cacheName: string | null;
}

export interface InitMessage {
  type: 'init';
  config: DepthWorkerConfig;
}

export interface InferMessage {
  type: 'infer';
  id: number;
  /** Epoch ms of the camera frame. */
  timestamp: number;
  /** Model input size (multiples of 14); the bitmap is drawn scaled to it. */
  width: number;
  height: number;
  bitmap: ImageBitmap;
}

export interface DisposeMessage {
  type: 'dispose';
}

export type DepthRequest = InitMessage | InferMessage | DisposeMessage;

export interface ReadyMessage {
  type: 'ready';
  backend: DepthBackend;
  modelUrl: string;
  loadMs: number;
}

export interface ResultMessage {
  type: 'result';
  id: number;
  timestamp: number;
  width: number;
  height: number;
  depth: Float32Array;
  inferMs: number;
}

export interface ErrorMessage {
  type: 'error';
  /** The infer id this answers, or null for init / unsolicited errors. */
  id: number | null;
  message: string;
  fatal: boolean;
}

export type DepthResponse = ReadyMessage | ResultMessage | ErrorMessage;

export function isDepthResponse(value: unknown): value is DepthResponse {
  if (typeof value !== 'object' || value === null) return false;
  const type = (value as { type?: unknown }).type;
  return type === 'ready' || type === 'result' || type === 'error';
}
