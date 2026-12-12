import { describe, expect, it } from 'vitest';
import { BrowserGeoSource, FakeGeoSource, haversineM } from './geo';

describe('geo', () => {
  it('computes great-circle distance', () => {
    const a = { lat: 23.0225, lon: 72.5714 }; // Ahmedabad
    expect(haversineM(a, a)).toBe(0);
    expect(haversineM(a, { lat: 23.0234, lon: 72.5714 })).toBeCloseTo(100, -1);
  });

  it('BrowserGeoSource watches coarse position and drops stale fixes', () => {
    let clock = 1_000_000;
    let success: PositionCallback | null = null;
    let options: PositionOptions | undefined;
    let cleared = -1;
    const geolocation = {
      watchPosition: (
        s: PositionCallback,
        _e?: PositionErrorCallback | null,
        o?: PositionOptions,
      ) => {
        success = s;
        options = o;
        return 7;
      },
      clearWatch: (id: number) => {
        cleared = id;
      },
      getCurrentPosition: () => undefined,
    } as unknown as Geolocation;
    const src = new BrowserGeoSource(geolocation, () => clock);
    src.start();
    expect(options?.enableHighAccuracy).toBe(false);
    expect(src.getFix()).toBeNull();
    (success as unknown as PositionCallback)({
      coords: { latitude: 1, longitude: 2, accuracy: 30 },
      timestamp: clock,
    } as unknown as GeolocationPosition);
    expect(src.getFix()).toMatchObject({ lat: 1, lon: 2, accuracyM: 30 });
    clock += 10 * 60_000;
    expect(src.getFix()).toBeNull();
    src.stop();
    expect(cleared).toBe(7);
  });

  it('works without geolocation; fake is settable', () => {
    const none = new BrowserGeoSource(null);
    none.start();
    none.stop();
    expect(none.getFix()).toBeNull();
    const fake = new FakeGeoSource();
    fake.set({ lat: 1, lon: 1, accuracyM: 10, timestamp: 0 });
    expect(fake.getFix()?.lat).toBe(1);
  });
});
