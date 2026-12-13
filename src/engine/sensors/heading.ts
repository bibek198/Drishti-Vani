import { DRISHTI_CONFIG } from '../../config/constants';
import { horizontalFovDeg } from '../vision/cameraModel';

/** User-relative direction for speech. */
export type RelativeDirection = 'left' | 'ahead' | 'right' | 'behind';

/** How trustworthy the current heading is. */
export type HeadingQuality = 'compass' | 'relative' | 'none';

/**
 * Compass heading of the camera's optical axis, degrees clockwise from north [0, 360).
 * `null` when no orientation sensor is available; callers then fall back to 0, which makes
 * every bearing camera-relative (the v1 behaviour).
 */
export interface HeadingSource {
  getHeading(): number | null;
  getQuality(): HeadingQuality;
  start(): void;
  stop(): void;
  /** iOS 13+: must run inside a user gesture. Resolves true when events may flow. */
  requestPermission?(): Promise<boolean>;
}

/** Wraps any angle into [0, 360). */
export function normalizeDeg(deg: number): number {
  const r = deg % 360;
  return r < 0 ? r + 360 : r;
}

/** Signed smallest difference `to − from`, in (−180, 180]. */
export function angleDelta(from: number, to: number): number {
  const d = normalizeDeg(to - from);
  return d > 180 ? d - 360 : d;
}

/** Converts a detection's horizontal centre to a world (compass) bearing. */
export function xCenterToBearing(
  xCenter: number,
  heading: number,
  fovDeg: number = horizontalFovDeg(),
): number {
  return normalizeDeg(heading + (xCenter - 0.5) * fovDeg);
}

/** Converts a world bearing back to left / ahead / right / behind for the current heading. */
export function relativeDirection(bearing: number, heading: number): RelativeDirection {
  const d = angleDelta(heading, bearing);
  const abs = Math.abs(d);
  if (abs <= DRISHTI_CONFIG.MEMORY.AHEAD_HALF_ANGLE_DEG) return 'ahead';
  if (abs > DRISHTI_CONFIG.MEMORY.BEHIND_ANGLE_DEG) return 'behind';
  return d < 0 ? 'left' : 'right';
}

/** Minimal event-target surface (window in the browser, a stub in tests). */
export interface OrientationEventTarget {
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
}

interface OrientationLike {
  alpha?: number | null;
  absolute?: boolean;
  webkitCompassHeading?: number;
}

interface PermissionCapableOrientation {
  requestPermission?: () => Promise<'granted' | 'denied' | 'default'>;
}

/**
 * Browser compass:
 *  1. `deviceorientationabsolute` (Chrome / Android): heading = 360 − alpha.
 *  2. `webkitCompassHeading` on `deviceorientation` (iOS Safari).
 *  3. Fallback: relative `deviceorientation` alpha. Not north-referenced, but stable within a
 *     session, so world-anchored memory still survives turning.
 * Without any sensor `getHeading()` stays null.
 */
export class DeviceHeadingSource implements HeadingSource {
  private heading: number | null = null;
  private quality: HeadingQuality = 'none';
  private started = false;
  private readonly target: OrientationEventTarget | null;

  private readonly onAbsolute = (event: Event): void => {
    const e = event as unknown as OrientationLike;
    if (typeof e.alpha !== 'number') return;
    this.heading = normalizeDeg(360 - e.alpha);
    this.quality = 'compass';
  };

  private readonly onRelative = (event: Event): void => {
    const e = event as unknown as OrientationLike;
    if (typeof e.webkitCompassHeading === 'number' && e.webkitCompassHeading >= 0) {
      this.heading = normalizeDeg(e.webkitCompassHeading);
      this.quality = 'compass';
      return;
    }
    if (this.quality === 'compass' || typeof e.alpha !== 'number') return;
    this.heading = normalizeDeg(360 - e.alpha);
    this.quality = e.absolute === true ? 'compass' : 'relative';
  };

  constructor(target?: OrientationEventTarget | null) {
    this.target = target !== undefined ? target : typeof window !== 'undefined' ? window : null;
  }

  start(): void {
    if (this.started || !this.target) return;
    this.started = true;
    this.target.addEventListener('deviceorientationabsolute', this.onAbsolute);
    this.target.addEventListener('deviceorientation', this.onRelative);
  }

  stop(): void {
    if (!this.started || !this.target) return;
    this.started = false;
    this.target.removeEventListener('deviceorientationabsolute', this.onAbsolute);
    this.target.removeEventListener('deviceorientation', this.onRelative);
  }

  getHeading(): number | null {
    return this.heading;
  }

  getQuality(): HeadingQuality {
    return this.quality;
  }

  async requestPermission(): Promise<boolean> {
    const ctor =
      typeof DeviceOrientationEvent !== 'undefined'
        ? (DeviceOrientationEvent as unknown as PermissionCapableOrientation)
        : null;
    if (!ctor?.requestPermission) return true;
    try {
      return (await ctor.requestPermission()) === 'granted';
    } catch {
      return false;
    }
  }
}

/** Test / simulator heading: set it by hand. */
export class FakeHeadingSource implements HeadingSource {
  constructor(private heading: number | null = 0) {}

  set(heading: number | null): void {
    this.heading = heading === null ? null : normalizeDeg(heading);
  }

  getHeading(): number | null {
    return this.heading;
  }

  getQuality(): HeadingQuality {
    return this.heading === null ? 'none' : 'compass';
  }

  start(): void {
    /* no-op */
  }

  stop(): void {
    /* no-op */
  }
}
