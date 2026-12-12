/* eslint-disable @typescript-eslint/no-non-null-assertion -- fixtures index elements the scenario guarantees */
import { describe, expect, it } from 'vitest';
import { analyzeDepthMap, createDepthObservation } from './depthHazards';
import { groundScale } from './metricScale';
import {
  flatGround,
  projectBox,
  renderDepthMap,
  stairsDown,
  stepDown,
  type SyntheticScene,
} from './syntheticDepth';

// Portrait chest camera, as the phone is worn; 182 × 252 is the model input (14-multiples).
const W = 182;
const H = 252;
const K = 10; // true metric scale of the synthetic maps

const render = (scene: SyntheticScene, noise = 0) =>
  renderDepthMap(scene, { width: W, height: H, disparityScale: K, noise, seed: 7 });

describe('analyzeDepthMap', () => {
  it('flat ground: no hazard', () => {
    expect(analyzeDepthMap(render({ ground: flatGround() }), { scale: K })).toEqual([]);
    expect(analyzeDepthMap(render({ ground: flatGround() }, 0.02), { scale: K })).toEqual([]);
  });

  it('flat ground with a 15 % scale error: still no hazard', () => {
    const map = render({ ground: flatGround() }, 0.02);
    expect(analyzeDepthMap(map, { scale: K * 0.85 })).toEqual([]);
    expect(analyzeDepthMap(map, { scale: K * 1.15 })).toEqual([]);
  });

  it('a step down at 1.2 m is a DROP_OFF at ~1.2 m', () => {
    const [drop, ...rest] = analyzeDepthMap(render({ ground: stepDown(1.2, 0.17) }, 0.01), {
      scale: K,
    });
    expect(rest).toEqual([]);
    expect(drop?.kind).toBe('DROP_OFF');
    expect(drop?.distanceM).toBeGreaterThan(1.0);
    expect(drop?.distanceM).toBeLessThan(1.35);
    expect(drop?.confidence).toBeGreaterThan(0.6);
  });

  it('a kerb drop of 15 cm at 3 m is found at ~3 m', () => {
    const [drop] = analyzeDepthMap(render({ ground: stepDown(3, 0.15) }), { scale: K });
    expect(drop?.kind).toBe('DROP_OFF');
    expect(drop?.distanceM).toBeGreaterThan(2.6);
    expect(drop?.distanceM).toBeLessThan(3.3);
  });

  it('stairs down at 1.6 m are detected before the 1.5 m DANGER line', () => {
    const [drop] = analyzeDepthMap(render({ ground: stairsDown(1.6) }, 0.01), { scale: K });
    expect(drop?.kind).toBe('DROP_OFF');
    expect(drop?.distanceM).toBeGreaterThan(1.45);
    expect(drop?.distanceM).toBeLessThan(1.8);
  });

  it('a step up (wall or kerb up) is not a drop-off', () => {
    // Ground rises by 15 cm at 1.3 m (riser face + raised ground beyond).
    const scene: SyntheticScene = {
      ground: [
        { fromM: 0, toM: 1.3, levelM: 0 },
        { fromM: 1.3, toM: Infinity, levelM: 0.15 },
      ],
      boxes: [{ forward: [1.3, 1.31], lateral: [-5, 5], height: [0, 0.15] }],
    };
    const candidates = analyzeDepthMap(render(scene), { scale: K });
    expect(candidates.some((c) => c.kind === 'DROP_OFF')).toBe(false);
  });

  it('an unlabelled pole within 1.5 m is an OBSTACLE', () => {
    const scene: SyntheticScene = {
      boxes: [{ forward: [1.1, 1.25], lateral: [-0.08, 0.08], height: [0, 3] }],
    };
    const [obstacle, ...rest] = analyzeDepthMap(render(scene), { scale: K });
    expect(rest).toEqual([]);
    expect(obstacle?.kind).toBe('OBSTACLE');
    expect(obstacle?.distanceM).toBeCloseTo(1.1, 1);
    expect(obstacle?.region.x).toBeLessThan(0.5);
    expect(obstacle!.region.x + obstacle!.region.width).toBeGreaterThan(0.5);
  });

  it('the same pole is ignored when the detector already labelled it', () => {
    const box = { forward: [1.1, 1.25], lateral: [-0.08, 0.08], height: [0, 3] } as const;
    const scene: SyntheticScene = {
      boxes: [{ forward: [...box.forward], lateral: [...box.lateral], height: [...box.height] }],
    };
    const bbox = projectBox(scene.boxes![0]!, W, H);
    const pad = { x: bbox.x - 0.02, y: bbox.y - 0.02, width: bbox.width + 0.04, height: 1 };
    expect(analyzeDepthMap(render(scene), { scale: K, excludeBoxes: [pad] })).toEqual([]);
  });

  it('a pole 2.5 m away is out of obstacle range', () => {
    const scene: SyntheticScene = {
      boxes: [{ forward: [2.5, 2.65], lateral: [-0.08, 0.08], height: [0, 3] }],
    };
    expect(analyzeDepthMap(render(scene), { scale: K })).toEqual([]);
  });

  it('a signboard at head height (free space below) is HEAD_HEIGHT', () => {
    const scene: SyntheticScene = {
      boxes: [{ forward: [1.2, 1.25], lateral: [-0.6, 0.6], height: [1.3, 1.9] }],
    };
    const [head] = analyzeDepthMap(render(scene, 0.01), { scale: K });
    expect(head?.kind).toBe('HEAD_HEIGHT');
    expect(head?.distanceM).toBeGreaterThan(1.1);
    expect(head?.distanceM).toBeLessThan(1.4);
    expect(head?.region.y).toBeLessThan(0.3); // upper corridor
  });

  it('works with the ground-plane fallback scale', () => {
    const map = render({ ground: stepDown(1.2, 0.17) }, 0.01);
    const scale = groundScale(map);
    expect(scale).not.toBeNull();
    expect(scale!).toBeGreaterThan(K * 0.97);
    expect(scale!).toBeLessThan(K * 1.03);
    expect(analyzeDepthMap(map, { scale: scale! })[0]?.kind).toBe('DROP_OFF');
  });

  it('observation looks up metric distance inside a box', () => {
    const car = {
      forward: [4, 4.5] as [number, number],
      lateral: [-0.9, 0.9] as [number, number],
      height: [0, 1.5] as [number, number],
    };
    const map = render({ boxes: [car] });
    const obs = createDepthObservation(map, K, []);
    const d = obs.distanceInBox(projectBox(car, W, H));
    // Planar depth of the car's front face (≈ 4 m forward, viewed with 20° pitch).
    expect(d).toBeGreaterThan(3.7);
    expect(d).toBeLessThan(4.4);
    expect(obs.distanceInBox({ x: 2, y: 2, width: 0.1, height: 0.1 })).toBeNull();
  });
});
