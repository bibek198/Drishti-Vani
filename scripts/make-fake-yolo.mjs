#!/usr/bin/env node
/**
 * Builds a tiny random-weight TF.js *graph model* with the same contract as the real India
 * YOLO export (training/README.md, "Outputs and runtime contracts"):
 *
 *   input   NHWC float32 [1, S, S, 3] in [0, 1]       (S = 640 by default)
 *   output  float32 [1, 4 + nc, 8400]                  rows 0–3: cx, cy, w, h in input pixels
 *                                                      rows 4+: per-class sigmoid scores
 *   classes.json  the class names of training/classes.yaml, in ID order
 *
 * The graph is three average pools (strides 8 / 16 / 32, the YOLO anchor grids, so N = 8400 at
 * 640 px), a random 3 × (4 + nc) projection and a sigmoid. Its detections are noise, but they
 * exercise the whole YOLO path in the browser (probe, load, warm-up, decode, NMS, label
 * normalization, HUD) before a trained model exists. The weights are about 1 KB.
 *
 *   node scripts/make-fake-yolo.mjs                    # → public/models/drishti-yolo/
 *   node scripts/make-fake-yolo.mjs --out some/dir --input-size 320 --seed 7
 *
 * Remove the folder (or open the app with ?detector=coco-ssd) to go back to COCO-SSD. Never
 * commit the generated files; a real export replaces them (see training/README.md).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** `names:` of training/classes.yaml, in ID order. */
export function readClassNames(yamlText) {
  const lines = yamlText.split(/\r?\n/u);
  const start = lines.findIndex((l) => l.startsWith('names:'));
  if (start < 0) throw new Error('classes.yaml has no names: section');
  const names = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\S/u.test(line)) break;
    const m = /^\s+(\d+):\s*(\S+)/u.exec(line);
    if (m) names[Number(m[1])] = m[2];
  }
  if (names.length === 0 || names.some((n) => n === undefined)) {
    throw new Error('classes.yaml names must be contiguous from 0');
  }
  return names;
}

/** Mulberry32: small seeded PRNG, so the same seed gives the same model. */
function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const F = { type: 'DT_FLOAT' };
const I = { type: 'DT_INT32' };
const dims = (shape) => ({ dim: shape.map((d) => ({ size: String(d) })) });

/**
 * Returns `{ modelTopology, weightSpecs, weightData, numAnchors }`: everything
 * `tf.io.fromMemory` needs, plus what `model.json` is written from.
 */
export function buildFakeYoloArtifacts({ numClasses, inputSize = 640, seed = 1 }) {
  if (!Number.isInteger(numClasses) || numClasses < 1) throw new Error('numClasses must be ≥ 1');
  if (inputSize % 32 !== 0) throw new Error('inputSize must be a multiple of 32');
  const S = inputSize;
  const C = 4 + numClasses;
  const strides = [8, 16, 32];
  const numAnchors = strides.reduce((n, s) => n + (S / s) ** 2, 0);
  const rand = prng(seed);

  const nodes = [];
  const weights = []; // { name, shape, dtype, values }
  const constant = (name, dtype, shape, values) => {
    weights.push({ name, shape, dtype, values });
    const t = dtype === 'int32' ? 'DT_INT32' : 'DT_FLOAT';
    nodes.push({
      name,
      op: 'Const',
      attr: { dtype: { type: t }, value: { tensor: { dtype: t, tensorShape: dims(shape) } } },
    });
    return name;
  };
  const op = (name, opName, input, attr = {}) => {
    nodes.push({ name, op: opName, input, attr });
    return name;
  };

  op('images', 'Placeholder', [], { dtype: F, shape: { shape: dims([1, S, S, 3]) } });
  const flat = constant('flat_shape', 'int32', [2], [-1, 3]);
  const grids = strides.map((s) => {
    const pool = op(`pool_${s}`, 'AvgPool', ['images'], {
      T: F,
      ksize: { list: { i: ['1', String(s), String(s), '1'] } },
      strides: { list: { i: ['1', String(s), String(s), '1'] } },
      padding: { s: b64('VALID') },
      data_format: { s: b64('NHWC') },
    });
    return op(`grid_${s}`, 'Reshape', [pool, flat], { T: F, Tshape: I });
  });
  const axis = constant('concat_axis', 'int32', [], [0]);
  const anchors = op('anchors', 'ConcatV2', [...grids, axis], {
    N: { i: String(grids.length) },
    T: F,
    Tidx: I,
  });

  // Random projection. Box logits ~ N(0, 1); class logits biased low so most anchors stay
  // under the 0.3 deploy threshold and only a handful of boxes survive per frame.
  const normal = () => Math.sqrt(-2 * Math.log(rand() || 1e-9)) * Math.cos(2 * Math.PI * rand());
  const w = [];
  for (let k = 0; k < 3; k += 1) for (let c = 0; c < C; c += 1) w.push(normal() * (c < 4 ? 1 : 2));
  const bias = Array.from({ length: C }, (_, c) => (c < 4 ? 0 : -4));
  const scale = Array.from({ length: C }, (_, c) => (c < 2 ? S : c < 4 ? S / 4 : 1));
  const kernel = constant('kernel', 'float32', [3, C], w);
  const biasName = constant('bias', 'float32', [C], bias);
  const scaleName = constant('box_scale', 'float32', [C], scale);
  const mm = op('logits', 'MatMul', [anchors, kernel], {
    T: F,
    transpose_a: { b: false },
    transpose_b: { b: false },
  });
  const biased = op('logits_biased', 'AddV2', [mm, biasName], { T: F });
  const sig = op('scores', 'Sigmoid', [biased], { T: F });
  const scaled = op('decoded', 'Mul', [sig, scaleName], { T: F });
  const perm = constant('perm', 'int32', [2], [1, 0]);
  const tr = op('channels_first', 'Transpose', [scaled, perm], { T: F, Tperm: I });
  const outShape = constant('out_shape', 'int32', [3], [1, C, -1]);
  op('output0', 'Reshape', [tr, outShape], { T: F, Tshape: I });

  const total = weights.reduce((n, wt) => n + wt.values.length, 0);
  const buffer = new ArrayBuffer(total * 4);
  let offset = 0;
  for (const wt of weights) {
    const View = wt.dtype === 'int32' ? Int32Array : Float32Array;
    new View(buffer, offset * 4, wt.values.length).set(wt.values);
    offset += wt.values.length;
  }
  return {
    modelTopology: { node: nodes, library: {}, versions: { producer: 1 } },
    weightSpecs: weights.map(({ name, shape, dtype }) => ({ name, shape, dtype })),
    weightData: buffer,
    numAnchors,
  };
}

function parseArgs(argv) {
  const args = { out: join(ROOT, 'public/models/drishti-yolo'), inputSize: 640, seed: 1 };
  for (let i = 0; i < argv.length; i += 1) {
    const [flag, value] = [argv[i], argv[i + 1]];
    if (flag === '--out') args.out = resolve(value);
    else if (flag === '--input-size') args.inputSize = Number(value);
    else if (flag === '--seed') args.seed = Number(value);
    else throw new Error(`unknown argument ${flag}`);
    i += 1;
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const classNames = readClassNames(readFileSync(join(ROOT, 'training/classes.yaml'), 'utf8'));
  const art = buildFakeYoloArtifacts({
    numClasses: classNames.length,
    inputSize: args.inputSize,
    seed: args.seed,
  });
  const shard = 'group1-shard1of1.bin';
  mkdirSync(args.out, { recursive: true });
  writeFileSync(
    join(args.out, 'model.json'),
    JSON.stringify(
      {
        format: 'graph-model',
        generatedBy: 'scripts/make-fake-yolo.mjs (random weights, NOT a trained model)',
        convertedBy: 'scripts/make-fake-yolo.mjs',
        modelTopology: art.modelTopology,
        weightsManifest: [{ paths: [shard], weights: art.weightSpecs }],
      },
      null,
      1,
    ),
  );
  writeFileSync(join(args.out, shard), Buffer.from(art.weightData));
  writeFileSync(join(args.out, 'classes.json'), JSON.stringify(classNames));
  console.log(
    `fake YOLO → ${args.out}: input [1, ${args.inputSize}, ${args.inputSize}, 3], output ` +
      `[1, ${4 + classNames.length}, ${art.numAnchors}], ${art.weightData.byteLength} bytes of weights`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
