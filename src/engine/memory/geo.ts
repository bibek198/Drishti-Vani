/** A coarse GPS / Wi-Fi location fix. */
export interface GeoFix {
  lat: number;
  lon: number;
  accuracyM: number;
  timestamp: number;
}

export interface GeoSource {
  getFix(): GeoFix | null;
  start(): void;
  stop(): void;
}

const EARTH_RADIUS_M = 6_371_000;

/** Great-circle distance in metres. */
export function haversineM(a: Pick<GeoFix, 'lat' | 'lon'>, b: Pick<GeoFix, 'lat' | 'lon'>): number {
  const rad = (d: number): number => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Fixes older than this are treated as stale. */
const MAX_FIX_AGE_MS = 5 * 60_000;

/** navigator.geolocation, coarse (no high-accuracy GPS drain). */
export class BrowserGeoSource implements GeoSource {
  private fix: GeoFix | null = null;
  private watchId: number | null = null;
  private readonly geolocation: Geolocation | null;
  private readonly now: () => number;

  constructor(geolocation?: Geolocation | null, now: () => number = () => Date.now()) {
    this.geolocation =
      geolocation !== undefined
        ? geolocation
        : typeof navigator !== 'undefined' && 'geolocation' in navigator
          ? navigator.geolocation
          : null;
    this.now = now;
  }

  start(): void {
    if (this.watchId !== null || !this.geolocation) return;
    this.watchId = this.geolocation.watchPosition(
      (pos) => {
        this.fix = {
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          accuracyM: pos.coords.accuracy,
          timestamp: pos.timestamp,
        };
      },
      () => {
        /* permission denied / unavailable: stay on visual place inference */
      },
      { enableHighAccuracy: false, maximumAge: 60_000, timeout: 20_000 },
    );
  }

  stop(): void {
    if (this.watchId === null || !this.geolocation) return;
    this.geolocation.clearWatch(this.watchId);
    this.watchId = null;
  }

  getFix(): GeoFix | null {
    if (!this.fix || this.now() - this.fix.timestamp > MAX_FIX_AGE_MS) return null;
    return this.fix;
  }
}

/** Test geolocation: set the fix by hand. */
export class FakeGeoSource implements GeoSource {
  constructor(private fix: GeoFix | null = null) {}

  set(fix: GeoFix | null): void {
    this.fix = fix;
  }

  getFix(): GeoFix | null {
    return this.fix;
  }

  start(): void {
    /* no-op */
  }

  stop(): void {
    /* no-op */
  }
}
