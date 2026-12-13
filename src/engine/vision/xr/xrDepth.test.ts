import { describe, expect, it } from 'vitest';
import { DRISHTI_CONFIG } from '../../../config/constants';
import { findFreePath } from '../../navigation/freePath';
import { cameraGeometry, forwardPerDepth, groundPlanarDepth, rowTangent } from '../depth/geometry';
import type { DepthMap } from '../depth/types';
import {
  columnDepthsFromMap,
  pitchDegFromOrientation,
  plausibleHeightM,
  sampleDisparityMap,
  XrDepthProvider,
  XR_DEPTH,
  type CpuDepthSample,
} from './xrDepth';

const PITCH = 20;
const HEIGHT = 1.2;
const geometry = { pitchDeg: PITCH, heightM: HEIGHT };

/**
 * A portrait depth map of flat floor, optionally with a wall `wallM` metres ahead that spans
 * the normalized columns [x0, x1).
 */
function scene(wall: { wallM: number; x0: number; x1: number } | null): DepthMap {
  const width = XR_DEPTH.GRID_SHORT;
  const height = XR_DEPTH.GRID_LONG;
  const g = cameraGeometry(width, height, geometry);
  const data = new Float32Array(width * height);
  for (let r = 0; r < height; r++) {
    const v = rowTangent(g, (r + 0.5) / height);
    for (let c = 0; c < width; c++) {
      const x = (c + 0.5) / width;
      let z = groundPlanarDepth(g, v);
      if (wall && x >= wall.x0 && x < wall.x1) {
        const zWall = wall.wallM / forwardPerDepth(g, v);
        if (zWall > 0 && zWall < z) z = zWall;
      }
      data[r * width + c] = Number.isFinite(z) && z <= XR_DEPTH.MAX_VALID_M ? 1 / z : 0;
    }
  }
  return { width, height, data, timestamp: 1000 };
}

describe('sampleDisparityMap', () => {
  it('stores 1 / metres and drops missing, far and out-of-buffer samples', () => {
    const info: CpuDepthSample = {
      width: 160,
      height: 90,
      getDepthInMeters: (x) => {
        if (x < 0.1) throw new RangeError('outside');
        if (x < 0.3) return 0;
        if (x > 0.9) return 12;
        return 2;
      },
    };
    const map = sampleDisparityMap(info, true, 5);
    expect(map.width).toBe(XR_DEPTH.GRID_SHORT);
    expect(map.height).toBe(XR_DEPTH.GRID_LONG);
    const row = Array.from(map.data.subarray(0, map.width));
    expect(row[0]).toBe(0); // threw
    expect(row[10]).toBe(0); // no estimate
    expect(row[24]).toBeCloseTo(0.5); // 2 m
    expect(row[map.width - 1]).toBe(0); // beyond MAX_VALID_M
    expect(map.timestamp).toBe(5);
  });
});

describe('pose helpers', () => {
  it('reads the downward tilt from the viewer orientation', () => {
    expect(pitchDegFromOrientation({ x: 0, y: 0, z: 0, w: 1 })).toBeCloseTo(0);
    const a = (-20 * Math.PI) / 180; // rotation about X: negative looks down
    expect(
      pitchDegFromOrientation({ x: Math.sin(a / 2), y: 0, z: 0, w: Math.cos(a / 2) }),
    ).toBeCloseTo(20);
    // Turning left or right does not change the tilt.
    const b = Math.PI / 3;
    const yaw = { x: 0, y: Math.sin(b / 2), z: 0, w: Math.cos(b / 2) };
    expect(pitchDegFromOrientation(yaw)).toBeCloseTo(0);
  });

  it('accepts only chest-camera heights from the floor pose', () => {
    expect(plausibleHeightM(1.3)).toBe(1.3);
    expect(plausibleHeightM(0)).toBeNull();
    expect(plausibleHeightM(2.5)).toBeNull();
    expect(plausibleHeightM(null)).toBeNull();
  });
});

describe('columnDepthsFromMap', () => {
  it('ignores the floor', () => {
    expect(columnDepthsFromMap(scene(null), geometry)).toEqual(Array(7).fill(null));
  });

  it('measures a wall in the middle column and leaves the sides open', () => {
    const cols = columnDepthsFromMap(scene({ wallM: 2, x0: 3 / 7, x1: 4 / 7 }), geometry);
    expect(cols[3]).not.toBeNull();
    expect(cols[3] ?? 0).toBeCloseTo(2, 1);
    expect(cols[0]).toBeNull();
    expect(cols[6]).toBeNull();
  });

  it('feeds guide mode: a measured wall ahead makes it steer to an open side', () => {
    const cols = columnDepthsFromMap(scene({ wallM: 1.2, x0: 2 / 7, x1: 5 / 7 }), geometry);
    const path = findFreePath([], cols);
    expect(path.state).toBe('STEER');
    expect(path.aheadM).toBeCloseTo(1.2, 1);
  });
});

describe('XrDepthProvider', () => {
  it('gives the hazard engine measured box distances while frames are fresh', () => {
    const provider = new XrDepthProvider();
    provider.update(scene({ wallM: 2, x0: 0, x1: 1 }), geometry);
    const obs = provider.getObservation(1100);
    expect(obs).not.toBeNull();
    const d = obs?.distanceInBox({ x: 0.3, y: 0.3, width: 0.4, height: 0.2 }) ?? 0;
    expect(d).toBeGreaterThan(1.8);
    expect(d).toBeLessThan(3);
    expect(provider.getColumnDepth(1100)?.[3]).not.toBeNull();
    // Stale frames fall back to the camera-only estimate.
    const stale = 1000 + DRISHTI_CONFIG.DEPTH.OBSERVATION_MAX_AGE_MS + 1;
    expect(provider.getObservation(stale)).toBeNull();
    expect(provider.getColumnDepth(stale)).toBeNull();
  });

  it('forgets everything under the privacy curtain', () => {
    const provider = new XrDepthProvider();
    provider.setSuspended(true);
    provider.update(scene(null), geometry);
    expect(provider.getObservation(1000)).toBeNull();
    provider.setSuspended(false);
    provider.update(scene(null), geometry);
    expect(provider.getObservation(1000)).not.toBeNull();
    expect(provider.getStats()).toMatchObject({ frames: 1, pitchDeg: PITCH, heightM: HEIGHT });
  });
});
