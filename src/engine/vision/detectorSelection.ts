import { detectorThresholds, type DetectorKind, type LoadedDetector } from './detector';

/**
 * Picks the on-device detector: the India-trained YOLO model when it has been dropped into
 * `public/models/drishti-yolo/` and the preference allows it, COCO-SSD otherwise. A YOLO model
 * that fails to load or warm up falls back to COCO-SSD, so a broken export never leaves the
 * user without hazard detection.
 */

/**
 * `auto`: YOLO if its model.json is reachable, else COCO-SSD.
 * `yolo`: same as auto, but skips the reachability probe (still falls back on failure).
 * `coco-ssd` (default): never load YOLO.
 */
export type DetectorPreference = 'auto' | 'yolo' | 'coco-ssd';

/**
 * Used when neither the URL nor localStorage names a detector. COCO-SSD stays the default until
 * the India YOLO model is evaluated: the current export only ever emits auto_rickshaw among its
 * India classes, scores 0 AP50 on truck and traffic light, and is ~9x slower per frame.
 * Opt in with `?detector=yolo` (or `auto`), or localStorage `dv.detector`.
 */
export const DEFAULT_DETECTOR_PREFERENCE: DetectorPreference = 'coco-ssd';

/** localStorage key and URL query parameter (`?detector=coco-ssd`) for the override. */
export const DETECTOR_PREFERENCE_KEY = 'dv.detector';
export const DETECTOR_PREFERENCE_PARAM = 'detector';

const PREFERENCE_ALIASES: Readonly<Record<string, DetectorPreference>> = {
  auto: 'auto',
  yolo: 'yolo',
  india: 'yolo',
  'coco-ssd': 'coco-ssd',
  coco: 'coco-ssd',
  cocossd: 'coco-ssd',
};

function parsePreference(value: string | null | undefined): DetectorPreference | null {
  if (!value) return null;
  return PREFERENCE_ALIASES[value.trim().toLowerCase()] ?? null;
}

/**
 * Reads the override: URL query first (handy for evaluators), then localStorage, else
 * DEFAULT_DETECTOR_PREFERENCE.
 * Both sources are optional so this works in tests and outside the browser.
 */
export function readDetectorPreference(
  search: string | null = typeof location === 'undefined' ? null : location.search,
  storage: Pick<Storage, 'getItem'> | null = typeof localStorage === 'undefined'
    ? null
    : localStorage,
): DetectorPreference {
  if (search) {
    const fromUrl = parsePreference(new URLSearchParams(search).get(DETECTOR_PREFERENCE_PARAM));
    if (fromUrl) return fromUrl;
  }
  try {
    const stored = parsePreference(storage?.getItem(DETECTOR_PREFERENCE_KEY));
    if (stored) return stored;
  } catch {
    // Blocked storage (private mode): use the default.
  }
  return DEFAULT_DETECTOR_PREFERENCE;
}

/**
 * Cheap reachability check for `model.json`: a HEAD request (GET if the server refuses HEAD).
 * The Vite dev server and SPA hosts answer unknown paths with index.html and status 200, so an
 * HTML content type counts as "not there".
 */
export async function probeYoloModel(
  modelUrl: string,
  fetchFn: typeof fetch = fetch,
): Promise<boolean> {
  const looksLikeModel = (res: Response): boolean => {
    if (!res.ok) return false;
    const type = res.headers.get('content-type') ?? '';
    return !type.includes('text/html');
  };
  try {
    const head = await fetchFn(modelUrl, { method: 'HEAD', cache: 'no-store' });
    if (head.status !== 405 && head.status !== 501) return looksLikeModel(head);
    const get = await fetchFn(modelUrl, { cache: 'no-store' });
    if (!looksLikeModel(get)) return false;
    const json: unknown = await get.json();
    return json !== null && typeof json === 'object' && 'modelTopology' in json;
  } catch {
    return false;
  }
}

export interface DetectorSelectionDeps {
  preference: DetectorPreference;
  /** True when the YOLO model files are reachable. */
  probeYolo: () => Promise<boolean>;
  loadYolo: () => Promise<LoadedDetector>;
  loadCocoSsd: () => Promise<LoadedDetector>;
  warn?: (message: string, error?: unknown) => void;
}

/** Display name for the HUD and logs. */
export function detectorDisplayName(kind: DetectorKind): string {
  return kind === 'yolo' ? 'YOLO-IN' : 'COCO-SSD';
}

function asYolo(loaded: LoadedDetector): LoadedDetector {
  const classNames =
    loaded.classNames ?? (loaded.model as { classNames?: readonly string[] }).classNames;
  return {
    ...loaded,
    kind: 'yolo',
    thresholds: loaded.thresholds ?? detectorThresholds('yolo'),
    ...(classNames ? { classNames } : {}),
  };
}

function asCocoSsd(loaded: LoadedDetector): LoadedDetector {
  return {
    ...loaded,
    kind: 'coco-ssd',
    thresholds: loaded.thresholds ?? detectorThresholds('coco-ssd'),
  };
}

/**
 * Runs the selection policy. The YOLO loader is expected to include its warm-up pass
 * (`loadYoloDetector` does), so a model whose output does not match its class list is caught
 * here and replaced by COCO-SSD. COCO-SSD failures propagate (nothing left to fall back to).
 */
export async function selectDetector(deps: DetectorSelectionDeps): Promise<LoadedDetector> {
  const warn =
    deps.warn ??
    ((message: string, error?: unknown) => {
      console.warn(message, error);
    });
  if (deps.preference !== 'coco-ssd') {
    const available = deps.preference === 'yolo' || (await deps.probeYolo());
    if (available) {
      try {
        return asYolo(await deps.loadYolo());
      } catch (error) {
        warn('[VisionEngine] India YOLO model failed to load or warm up; using COCO-SSD:', error);
      }
    }
  }
  return asCocoSsd(await deps.loadCocoSsd());
}
