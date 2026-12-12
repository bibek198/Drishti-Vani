import { describe, expect, it, vi } from 'vitest';
import { DRISHTI_CONFIG } from '../../config/constants';
import { detectorThresholds, type LoadedDetector } from './detector';
import {
  DEFAULT_DETECTOR_PREFERENCE,
  DETECTOR_PREFERENCE_KEY,
  probeYoloModel,
  readDetectorPreference,
  selectDetector,
  type DetectorSelectionDeps,
} from './detectorSelection';

const fakeLoaded = (extra: Partial<LoadedDetector> = {}): LoadedDetector => ({
  model: { detect: () => Promise.resolve([]) },
  backend: 'cpu',
  getTensorCount: () => 0,
  ...extra,
});

function deps(over: Partial<DetectorSelectionDeps> = {}) {
  const loadYolo = vi.fn(() =>
    Promise.resolve(
      fakeLoaded({
        model: { detect: () => Promise.resolve([]), classNames: ['person', 'pothole'] } as never,
      }),
    ),
  );
  const loadCocoSsd = vi.fn(() => Promise.resolve(fakeLoaded({ backend: 'webgl' })));
  const probeYolo = vi.fn(() => Promise.resolve(true));
  const warn = vi.fn();
  return {
    preference: 'auto' as const,
    probeYolo,
    loadYolo,
    loadCocoSsd,
    warn,
    ...over,
  };
}

describe('selectDetector', () => {
  it('uses YOLO when its model is reachable, with YOLO thresholds and class names', async () => {
    const d = deps();
    const loaded = await selectDetector(d);
    expect(loaded.kind).toBe('yolo');
    expect(loaded.thresholds).toEqual({ minScore: 0.3, maxBoxes: 30 });
    expect(loaded.classNames).toEqual(['person', 'pothole']);
    expect(d.loadCocoSsd).not.toHaveBeenCalled();
  });

  it('uses COCO-SSD when the YOLO model is missing', async () => {
    const d = deps({ probeYolo: vi.fn(() => Promise.resolve(false)) });
    const loaded = await selectDetector(d);
    expect(loaded.kind).toBe('coco-ssd');
    expect(loaded.thresholds).toEqual(detectorThresholds('coco-ssd'));
    expect(d.loadYolo).not.toHaveBeenCalled();
  });

  it('falls back to COCO-SSD when YOLO fails to load or warm up', async () => {
    const d = deps({ loadYolo: vi.fn(() => Promise.reject(new Error('output mismatch'))) });
    const loaded = await selectDetector(d);
    expect(loaded.kind).toBe('coco-ssd');
    expect(d.warn).toHaveBeenCalledOnce();
  });

  it('honours the coco-ssd override without probing', async () => {
    const d = deps({ preference: 'coco-ssd' });
    expect((await selectDetector(d)).kind).toBe('coco-ssd');
    expect(d.probeYolo).not.toHaveBeenCalled();
    expect(d.loadYolo).not.toHaveBeenCalled();
  });

  it('the yolo override skips the probe but still falls back', async () => {
    const d = deps({
      preference: 'yolo',
      probeYolo: vi.fn(() => Promise.resolve(false)),
      loadYolo: vi.fn(() => Promise.reject(new Error('404'))),
    });
    expect((await selectDetector(d)).kind).toBe('coco-ssd');
    expect(d.probeYolo).not.toHaveBeenCalled();
    expect(d.loadYolo).toHaveBeenCalledOnce();
  });

  it('propagates a COCO-SSD failure (nothing left to fall back to)', async () => {
    const d = deps({
      probeYolo: vi.fn(() => Promise.resolve(false)),
      loadCocoSsd: vi.fn(() => Promise.reject(new Error('offline'))),
    });
    await expect(selectDetector(d)).rejects.toThrow('offline');
  });

  it('per-detector thresholds come from VISION constants', () => {
    const T = DRISHTI_CONFIG.VISION.DETECTOR_THRESHOLDS;
    expect(detectorThresholds('yolo')).toEqual({
      minScore: T.YOLO.MIN_CONFIDENCE,
      maxBoxes: T.YOLO.MAX_DETECTIONS,
    });
    expect(T.COCO_SSD.MIN_CONFIDENCE).toBe(DRISHTI_CONFIG.VISION.MIN_DETECTION_CONFIDENCE);
    expect(T.COCO_SSD.MAX_DETECTIONS).toBe(DRISHTI_CONFIG.VISION.MAX_DETECTIONS_PER_FRAME);
  });
});

describe('probeYoloModel', () => {
  const response = (status: number, type: string, body: unknown = {}) =>
    new Response(status === 200 ? JSON.stringify(body) : null, {
      status,
      headers: { 'content-type': type },
    });

  it('accepts a JSON model.json', async () => {
    const fetchFn = vi.fn(() => Promise.resolve(response(200, 'application/json')));
    await expect(probeYoloModel('/m/model.json', fetchFn)).resolves.toBe(true);
    expect(fetchFn).toHaveBeenCalledWith('/m/model.json', { method: 'HEAD', cache: 'no-store' });
  });

  it('rejects 404s and the SPA index.html fallback', async () => {
    await expect(
      probeYoloModel('/m', () => Promise.resolve(response(404, 'text/plain'))),
    ).resolves.toBe(false);
    await expect(
      probeYoloModel('/m', () => Promise.resolve(response(200, 'text/html; charset=utf-8'))),
    ).resolves.toBe(false);
  });

  it('falls back to GET when HEAD is not allowed', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(response(405, 'text/plain'))
      .mockResolvedValueOnce(response(200, 'application/json', { modelTopology: {} }));
    await expect(probeYoloModel('/m', fetchFn as unknown as typeof fetch)).resolves.toBe(true);
  });

  it('treats network errors as missing', async () => {
    await expect(probeYoloModel('/m', () => Promise.reject(new Error('offline')))).resolves.toBe(
      false,
    );
  });
});

describe('readDetectorPreference', () => {
  const storage = (value: string | null) => ({ getItem: () => value });

  it('defaults to COCO-SSD until the India model is evaluated', () => {
    expect(DEFAULT_DETECTOR_PREFERENCE).toBe('coco-ssd');
    expect(readDetectorPreference('', storage(null))).toBe('coco-ssd');
    expect(readDetectorPreference(null, null)).toBe('coco-ssd');
  });

  it('lets evaluators opt in to the India model', () => {
    expect(readDetectorPreference('?detector=yolo', storage(null))).toBe('yolo');
    expect(readDetectorPreference('?detector=auto', storage(null))).toBe('auto');
    expect(readDetectorPreference('', storage('india'))).toBe('yolo');
  });

  it('reads the URL first, then localStorage', () => {
    expect(readDetectorPreference('?detector=coco', storage('yolo'))).toBe('coco-ssd');
    expect(readDetectorPreference('', storage('coco-ssd'))).toBe('coco-ssd');
    expect(readDetectorPreference('?detector=bogus', storage('yolo'))).toBe('yolo');
    expect(DETECTOR_PREFERENCE_KEY).toBe('dv.detector');
  });

  it('survives blocked storage', () => {
    const blocked = {
      getItem: () => {
        throw new Error('SecurityError');
      },
    };
    expect(readDetectorPreference('', blocked)).toBe('coco-ssd');
  });
});
