import { DRISHTI_CONFIG } from '../../../config/constants';
import { readDeviceCapabilities, type DeviceCapabilities } from '../detector';
import type { DepthWorkerConfig } from './protocol';

const D = DRISHTI_CONFIG.DEPTH;

/**
 * Depth costs a 19–27 MB download and a second model running at 2–3 FPS, so it stays off on
 * low-end devices (wave-1 capability hints): data-saver, fewer than MIN_CORES cores, or a
 * reported deviceMemory below MIN_MEMORY_GB. Unknown memory (Safari / Firefox) is allowed.
 */
export function isDepthCapable(caps: DeviceCapabilities = readDeviceCapabilities()): boolean {
  if (caps.saveData) return false;
  if ((caps.cores ?? 0) < D.MIN_CORES) return false;
  if (caps.memoryGb !== undefined && caps.memoryGb < D.MIN_MEMORY_GB) return false;
  return true;
}

/** 'auto' = on when the device is a capable phone (depth hazards need a walking, chest-worn camera). */
export type DepthPreference = 'auto' | 'on' | 'off';

const STORAGE_KEY = 'dv.depth';
const listeners = new Set<() => void>();
let memoryValue: DepthPreference = 'auto';

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function getDepthPreference(): DepthPreference {
  try {
    const v = storage()?.getItem(STORAGE_KEY);
    if (v === 'on' || v === 'off' || v === 'auto') return v;
  } catch {
    // Blocked storage: fall through to the in-memory value.
  }
  return memoryValue;
}

export function setDepthPreference(value: DepthPreference): void {
  memoryValue = value;
  try {
    storage()?.setItem(STORAGE_KEY, value);
  } catch {
    // Private mode: the choice lasts for this page only.
  }
  listeners.forEach((l) => {
    l();
  });
}

export function subscribeDepthPreference(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Whether depth sensing should run: the user's choice, or device capability on 'auto'. */
export function isDepthSensingEnabled(
  preference: DepthPreference = getDepthPreference(),
  caps?: DeviceCapabilities,
): boolean {
  if (preference === 'on') return true;
  if (preference === 'off') return false;
  return isTouchPhone() && isDepthCapable(caps);
}

/** Phones and tablets (coarse pointer). Laptops and desktops keep depth off on 'auto'. */
export function isTouchPhone(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(pointer: coarse)').matches;
}

type Env = Readonly<Record<string, string | boolean | undefined>>;

const envString = (env: Env, key: string): string | undefined => {
  const v = env[key];
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
};

/**
 * Worker configuration. Self-hosting: set VITE_DEPTH_MODEL_URL (wasm model),
 * VITE_DEPTH_MODEL_URL_WEBGPU (WebGPU model, or "off" to never use WebGPU) and
 * VITE_ORT_WASM_PATHS (directory of the onnxruntime-web .wasm files) at build time.
 */
export function resolveDepthWorkerConfig(
  env: Env = import.meta.env,
  overrides: Partial<DepthWorkerConfig> = {},
): DepthWorkerConfig {
  const webgpu = envString(env, 'VITE_DEPTH_MODEL_URL_WEBGPU');
  return {
    modelUrl: envString(env, 'VITE_DEPTH_MODEL_URL') ?? D.MODEL_URL,
    webgpuModelUrl: webgpu === 'off' ? null : (webgpu ?? D.MODEL_URL_WEBGPU),
    wasmPaths: envString(env, 'VITE_ORT_WASM_PATHS') ?? null,
    wasmThreads: D.WASM_THREADS,
    cacheName: D.MODEL_CACHE_NAME,
    ...overrides,
  };
}
