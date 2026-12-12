import {
  cameraGeometry,
  columnTangent,
  downPerDepth,
  forwardPerDepth,
  rowTangent,
  type GeometryOptions,
} from './geometry';
import type { DepthMap } from './types';

/**
 * Exact synthetic depth maps for tests and replay fixtures: a ray caster over a piecewise
 * flat ground and axis-aligned boxes, seen by the same chest camera model the analyzer uses.
 * Output is inverse depth (disparity = disparityScale / planar depth), like the model's.
 */

/** Ground at `levelM` (≤ 0 = below the user's ground) from fromM to toM forward. */
export interface GroundSegment {
  fromM: number;
  toM: number;
  levelM: number;
}

/** World box: forward × lateral (+ right) × height above the user's ground, metres. */
export interface WorldBox {
  forward: [number, number];
  lateral: [number, number];
  height: [number, number];
}

export interface SyntheticScene {
  /** Default: flat ground everywhere. */
  ground?: readonly GroundSegment[];
  boxes?: readonly WorldBox[];
}

export interface RenderOptions extends GeometryOptions {
  width: number;
  height: number;
  timestamp?: number;
  /** True metric scale: disparity = disparityScale / planar depth. Default 10. */
  disparityScale?: number;
  /** Multiplicative noise amplitude (± fraction), deterministic. Default 0. */
  noise?: number;
  seed?: number;
}

export const flatGround = (): GroundSegment[] => [{ fromM: 0, toM: Infinity, levelM: 0 }];

/** Flat ground, then a single step down of `dropM` at `atM`. */
export const stepDown = (atM: number, dropM: number): GroundSegment[] => [
  { fromM: 0, toM: atM, levelM: 0 },
  { fromM: atM, toM: Infinity, levelM: -dropM },
];

/** Flight of stairs going down from `atM`: `steps` risers of `riserM`, treads of `treadM`. */
export function stairsDown(atM: number, steps = 6, riserM = 0.17, treadM = 0.28): GroundSegment[] {
  const out: GroundSegment[] = [{ fromM: 0, toM: atM, levelM: 0 }];
  for (let i = 0; i < steps; i++) {
    const from = atM + i * treadM;
    out.push({
      fromM: from,
      toM: i === steps - 1 ? Infinity : from + treadM,
      levelM: -(i + 1) * riserM,
    });
  }
  return out;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Nearest planar depth at which the ray (per-unit-depth components) hits the scene. */
function castRay(
  scene: SyntheticScene,
  cameraHeight: number,
  fwd: number,
  down: number,
  lat: number,
): number {
  let best = Infinity;
  for (const seg of scene.ground ?? flatGround()) {
    if (down <= 1e-6) continue;
    const z = (cameraHeight - seg.levelM) / down;
    const f = z * fwd;
    if (f >= seg.fromM && f < seg.toM && z < best) best = z;
  }
  for (const box of scene.boxes ?? []) {
    // World coordinates are linear in z: forward = z·fwd, lateral = z·lat, height = H − z·down.
    let t0 = 0;
    let t1 = Infinity;
    const slabs: Array<[number, number, number]> = [
      [fwd, box.forward[0], box.forward[1]],
      [lat, box.lateral[0], box.lateral[1]],
      [-down, box.height[0] - cameraHeight, box.height[1] - cameraHeight],
    ];
    let hit = true;
    for (const [k, lo, hi] of slabs) {
      if (Math.abs(k) < 1e-9) {
        if (lo > 0 || hi < 0) hit = false;
        continue;
      }
      const a = lo / k;
      const b = hi / k;
      t0 = Math.max(t0, Math.min(a, b));
      t1 = Math.min(t1, Math.max(a, b));
    }
    if (hit && t1 >= t0 && t0 > 0 && t0 < best) best = t0;
  }
  return best;
}

export function renderDepthMap(scene: SyntheticScene, options: RenderOptions): DepthMap {
  const { width, height } = options;
  const g = cameraGeometry(width, height, options);
  const k = options.disparityScale ?? 10;
  const noise = options.noise ?? 0;
  const rand = mulberry32(options.seed ?? 1);
  const data = new Float32Array(width * height);
  for (let r = 0; r < height; r++) {
    const v = rowTangent(g, (r + 0.5) / height);
    const fwd = forwardPerDepth(g, v);
    const down = downPerDepth(g, v);
    for (let c = 0; c < width; c++) {
      const u = columnTangent(g, (c + 0.5) / width);
      const z = castRay(scene, g.heightM, fwd, down, u);
      const jitter = noise > 0 ? 1 + (rand() * 2 - 1) * noise : 1;
      data[r * width + c] = Number.isFinite(z) ? (k / z) * jitter : 0;
    }
  }
  return { width, height, data, timestamp: options.timestamp ?? 0 };
}

/**
 * Normalized image box of a world box (bounding rectangle of its projected corners), as a
 * detector would report it. Corners behind the camera are not handled (not needed here).
 */
export function projectBox(
  box: WorldBox,
  width: number,
  height: number,
  geometry: GeometryOptions = {},
): { x: number; y: number; width: number; height: number } {
  const g = cameraGeometry(width, height, geometry);
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const f of box.forward) {
    for (const l of box.lateral) {
      for (const h of box.height) {
        const down = g.heightM - h;
        // Camera frame: z along the optical axis, y down.
        const z = f * g.cosPitch + down * g.sinPitch;
        const yc = -f * g.sinPitch + down * g.cosPitch;
        const x = 0.5 + l / z / g.hSpan;
        const y = 0.5 + yc / z / g.vSpan;
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
    }
  }
  const cx0 = Math.max(0, x0);
  const cy0 = Math.max(0, y0);
  return { x: cx0, y: cy0, width: Math.min(1, x1) - cx0, height: Math.min(1, y1) - cy0 };
}
