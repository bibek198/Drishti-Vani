import * as tf from '@tensorflow/tfjs';
import { beforeAll, describe, expect, it } from 'vitest';
import classesYaml from '../../../training/classes.yaml?raw';
import { buildFakeYoloArtifacts, readClassNames } from '../../../scripts/make-fake-yolo.mjs';
import { detectorThresholds } from './detector';
import { selectDetector } from './detectorSelection';
import { isCanonicalClass } from './labels';
import { SpatialRingBuffer } from './spatialBuffer';
import { YoloDetector, type GraphModelLike } from './yoloDetector';

/**
 * Smoke test of the YOLO path with the random-weight graph model from
 * scripts/make-fake-yolo.mjs: real TF.js graph execution, decode, NMS, then ingest.
 */
const INPUT = 320; // multiple of 32; keeps the CPU backend fast
const CLASS_NAMES = readClassNames(classesYaml);

async function loadFake(seed = 1): Promise<GraphModelLike> {
  const art = buildFakeYoloArtifacts({ numClasses: CLASS_NAMES.length, inputSize: INPUT, seed });
  return tf.loadGraphModel(
    tf.io.fromMemory({
      modelTopology: art.modelTopology,
      weightSpecs: art.weightSpecs,
      weightData: art.weightData,
      format: 'graph-model',
    }),
  );
}

/** A busy random frame, so a few anchors cross the threshold. */
const frame = () =>
  tf.tidy(() => tf.randomUniform([240, 320, 3], 0, 255, 'float32', 3).toInt() as tf.Tensor3D);

beforeAll(async () => {
  await tf.setBackend('cpu');
  await tf.ready();
});

describe('fake YOLO graph model (scripts/make-fake-yolo.mjs)', () => {
  it('has the export contract: [1, 4 + nc, N] with N = the 8/16/32 anchor grids', async () => {
    const model = await loadFake();
    const out = (await model.executeAsync(tf.zeros([1, INPUT, INPUT, 3]))) as tf.Tensor;
    const anchors = (INPUT / 8) ** 2 + (INPUT / 16) ** 2 + (INPUT / 32) ** 2;
    expect(out.shape).toEqual([1, 4 + CLASS_NAMES.length, anchors]);
    out.dispose();
    model.dispose();
  });

  it('runs end-to-end through YoloDetector and ingest, producing canonical labels', async () => {
    const detector = new YoloDetector({
      tf,
      model: await loadFake(),
      classNames: CLASS_NAMES,
      inputSize: INPUT,
      frameToTensor: frame,
    });
    const before = tf.memory().numTensors;
    await detector.warmup();
    const { maxBoxes, minScore } = detectorThresholds('yolo');
    const dets = await detector.detect({} as HTMLVideoElement, maxBoxes, minScore);
    expect(tf.memory().numTensors).toBe(before); // no leaks per frame
    expect(dets.length).toBeGreaterThan(0); // seeded weights + seeded frame
    expect(dets.length).toBeLessThanOrEqual(maxBoxes);
    for (const d of dets) {
      expect(d.score).toBeGreaterThanOrEqual(minScore);
      expect(d.bbox[2]).toBeGreaterThanOrEqual(0);
    }

    const buffer = new SpatialRingBuffer();
    buffer.setMinDetectionConfidence(minScore);
    const records = buffer.ingestFrame(dets, 320, 240, 0);
    for (const r of records) expect(isCanonicalClass(r.label), r.label).toBe(true);
    detector.dispose();
  });

  it('is selected over COCO-SSD when it loads, and replaced by it when warm-up fails', async () => {
    const asLoaded = (model: YoloDetector) => ({
      model,
      backend: 'cpu',
      getTensorCount: () => tf.memory().numTensors,
    });
    const coco = () => Promise.resolve({ ...asLoaded(null as never), backend: 'coco' });

    const ok = await selectDetector({
      preference: 'auto',
      probeYolo: () => Promise.resolve(true),
      loadYolo: async () => {
        const d = new YoloDetector({
          tf,
          model: await loadFake(),
          classNames: CLASS_NAMES,
          inputSize: INPUT,
        });
        await d.warmup();
        return asLoaded(d);
      },
      loadCocoSsd: coco,
    });
    expect(ok.kind).toBe('yolo');
    expect(ok.classNames).toEqual(CLASS_NAMES);
    ok.model.dispose?.();

    // A class list that does not match the head (wrong export) fails warm-up → COCO-SSD.
    const fallback = await selectDetector({
      preference: 'auto',
      probeYolo: () => Promise.resolve(true),
      loadYolo: async () => {
        const d = new YoloDetector({
          tf,
          model: await loadFake(),
          classNames: CLASS_NAMES.slice(0, 10),
          inputSize: INPUT,
        });
        await d.warmup();
        return asLoaded(d);
      },
      loadCocoSsd: coco,
      warn: () => undefined,
    });
    expect(fallback.kind).toBe('coco-ssd');
    expect(fallback.backend).toBe('coco');
  });
});
