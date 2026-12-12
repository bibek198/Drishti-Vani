import { DRISHTI_CONFIG } from '../../../config/constants';

const E = DRISHTI_CONFIG.EMERGENCY;
const D = DRISHTI_CONFIG.DEPTH;

/**
 * Pinhole model of the chest-mounted camera, tilted down by `pitch`.
 *
 * Image coordinates are normalized (0..1, y down). For a pixel, u = (x − 0.5)·hSpan and
 * v = (y − 0.5)·vSpan are the tangents of its ray off the optical axis. A point at planar depth
 * Zp (along the optical axis) then sits, in world terms,
 *   forward  = Zp·(cos θ − v·sin θ)
 *   down     = Zp·(sin θ + v·cos θ)     (below the camera)
 *   lateral  = Zp·u
 * so flat ground (down = camera height) is seen at Zp = height / (sin θ + v·cos θ).
 *
 * The field of view is the hazard engine's (EMERGENCY.CAMERA_HFOV/VFOV_DEG, landscape), so
 * depth distances agree with its box-height distances; a portrait frame swaps the two spans.
 */
export interface CameraGeometry {
  hSpan: number;
  vSpan: number;
  sinPitch: number;
  cosPitch: number;
  heightM: number;
}

const tanHalf = (deg: number): number => Math.tan((deg * Math.PI) / 360);

export interface GeometryOptions {
  pitchDeg?: number;
  heightM?: number;
}

export function cameraGeometry(
  width: number,
  height: number,
  options: GeometryOptions = {},
): CameraGeometry {
  const long = 2 * tanHalf(E.CAMERA_HFOV_DEG);
  const short = 2 * tanHalf(E.CAMERA_VFOV_DEG);
  const portrait = height > width;
  const pitch = ((options.pitchDeg ?? D.CAMERA_PITCH_DEG) * Math.PI) / 180;
  return {
    hSpan: portrait ? short : long,
    vSpan: portrait ? long : short,
    sinPitch: Math.sin(pitch),
    cosPitch: Math.cos(pitch),
    heightM: options.heightM ?? D.CAMERA_HEIGHT_M,
  };
}

/** Ray tangent below the optical axis for normalized row y. */
export const rowTangent = (g: CameraGeometry, y: number): number => (y - 0.5) * g.vSpan;
/** Ray tangent right of the optical axis for normalized column x. */
export const columnTangent = (g: CameraGeometry, x: number): number => (x - 0.5) * g.hSpan;

/** "down" per metre of planar depth for a row: > 0 only for rays below the horizon. */
export const downPerDepth = (g: CameraGeometry, v: number): number => g.sinPitch + v * g.cosPitch;
/** "forward" per metre of planar depth for a row. */
export const forwardPerDepth = (g: CameraGeometry, v: number): number =>
  g.cosPitch - v * g.sinPitch;

/** Planar depth at which flat ground is seen on this row, or Infinity above the horizon. */
export function groundPlanarDepth(g: CameraGeometry, v: number): number {
  const down = downPerDepth(g, v);
  return down > 1e-3 ? g.heightM / down : Infinity;
}

export interface WorldPoint {
  forwardM: number;
  lateralM: number;
  /** Height above the ground under the user. */
  heightM: number;
}

export function toWorld(g: CameraGeometry, u: number, v: number, planarDepth: number): WorldPoint {
  return {
    forwardM: planarDepth * forwardPerDepth(g, v),
    lateralM: planarDepth * u,
    heightM: g.heightM - planarDepth * downPerDepth(g, v),
  };
}
