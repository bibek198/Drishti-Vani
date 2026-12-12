/** Types for scripts/make-fake-yolo.mjs (imported by the YOLO smoke test). */

export interface FakeYoloWeightSpec {
  name: string;
  shape: number[];
  dtype: 'float32' | 'int32';
}

export interface FakeYoloArtifacts {
  /** TF.js graph-model topology (GraphDef JSON). */
  modelTopology: { node: unknown[]; library: object; versions: object };
  weightSpecs: FakeYoloWeightSpec[];
  weightData: ArrayBuffer;
  /** Anchors in the output (8400 at 640 px). */
  numAnchors: number;
}

export function readClassNames(yamlText: string): string[];

export function buildFakeYoloArtifacts(options: {
  numClasses: number;
  inputSize?: number;
  seed?: number;
}): FakeYoloArtifacts;
