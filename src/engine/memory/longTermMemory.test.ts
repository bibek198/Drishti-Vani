import { describe, expect, it } from 'vitest';
import { LongTermMemory } from './longTermMemory';
import { InMemoryStorage } from './storage';

function setup() {
  let clock = 1_000_000;
  let n = 0;
  const storage = new InMemoryStorage();
  const lt = new LongTermMemory(storage, { now: () => clock, newId: () => `id${++n}` });
  return { lt, storage, tick: (ms: number) => (clock += ms), now: () => clock };
}

const HOME_GEO = { lat: 23.0225, lon: 72.5714, accuracyM: 20, timestamp: 0 };
const noPlace = { placeId: null, placeName: null, roomType: null };

describe('LongTermMemory (L3)', () => {
  it('names a place and matches it by GPS', async () => {
    const { lt, storage } = setup();
    await lt.load();
    const p = lt.namePlace('Mera Ghar', { geo: HOME_GEO, roomType: 'living_room', layout: [] });
    expect(p?.name).toBe('mera ghar');
    expect(
      lt.matchPlace({ geo: { ...HOME_GEO, lat: 23.0228 }, labels: [], roomType: null })?.id,
    ).toBe(p?.id);
    expect(
      lt.matchPlace({ geo: { ...HOME_GEO, lat: 23.05 }, labels: [], roomType: null }),
    ).toBeNull();
    await lt.flush();
    expect(await storage.keys()).toEqual(['place:id1']);
  });

  it('matches indoors by layout when GPS is missing', () => {
    const { lt } = setup();
    const layout = ['sofa', 'tv', 'potted_plant'].map((label) => ({
      label,
      bearingDeg: 0,
      distanceSteps: 3,
    }));
    lt.namePlace('ghar', { geo: null, roomType: 'living_room', layout });
    expect(
      lt.matchPlace({ geo: null, labels: ['sofa', 'tv'], roomType: 'living_room' })?.name,
    ).toBe('ghar');
    expect(lt.matchPlace({ geo: null, labels: ['sofa', 'tv'], roomType: 'kitchen' })).toBeNull();
    expect(lt.matchPlace({ geo: null, labels: ['bed'], roomType: null })).toBeNull();
  });

  it('persists across sessions', async () => {
    const { lt, storage } = setup();
    lt.namePlace('office', { geo: HOME_GEO, roomType: null, layout: [] });
    lt.teach({
      name: 'chashma',
      canonical: 'spectacles',
      baseLabel: 'phone',
      trackId: 't1',
      bearingDeg: 10,
      distanceSteps: 1,
      place: noPlace,
    });
    lt.recordSighting({ label: 'bottle', bearingDeg: 5, distanceSteps: 3 }, noPlace);
    await lt.flush();
    const again = new LongTermMemory(storage);
    await again.load();
    expect(again.listPlaces().map((p) => p.name)).toEqual(['office']);
    expect(again.findTaughtByName('spectacles')?.name).toBe('chashma');
    expect(again.lastSeen('bottle')?.bearingDeg).toBe(5);
  });

  it('throttles sightings per label but writes on a place change', () => {
    const { lt, tick } = setup();
    const kitchen = { placeId: null, placeName: null, roomType: 'kitchen' as const };
    lt.recordSighting({ label: 'cup', bearingDeg: 1, distanceSteps: 1 }, noPlace);
    tick(1000);
    lt.recordSighting({ label: 'cup', bearingDeg: 2, distanceSteps: 1 }, noPlace);
    expect(lt.lastSeen('cup')?.bearingDeg).toBe(1);
    lt.recordSighting({ label: 'cup', bearingDeg: 3, distanceSteps: 1 }, kitchen);
    expect(lt.lastSeen('cup')?.roomType).toBe('kitchen');
    tick(31_000);
    lt.recordSighting({ label: 'cup', bearingDeg: 4, distanceSteps: 1 }, kitchen);
    expect(lt.lastSeen('cup')?.bearingDeg).toBe(4);
  });

  it('refreshes a taught object seen on the same track', () => {
    const { lt, tick, now } = setup();
    lt.teach({
      name: 'dawai ka dabba',
      canonical: null,
      baseLabel: 'book',
      trackId: 't9',
      bearingDeg: 0,
      distanceSteps: 1,
      place: noPlace,
    });
    tick(60_000);
    lt.recordSighting(
      { label: 'book', trackId: 't9', bearingDeg: 50, distanceSteps: 3 },
      { placeId: null, placeName: null, roomType: 'kitchen' },
    );
    const t = lt.findTaughtInQuery('meri dawai ka dabba kahan hai');
    expect(t?.lastSeenAt).toBe(now());
    expect(t?.roomType).toBe('kitchen');
  });

  it('the curtain blocks writes but never deletes', async () => {
    const { lt, storage } = setup();
    lt.namePlace('ghar', { geo: null, roomType: null, layout: [] });
    lt.setWritesEnabled(false);
    expect(lt.canWrite()).toBe(false);
    expect(lt.namePlace('office', { geo: null, roomType: null, layout: [] })).toBeNull();
    lt.recordSighting({ label: 'cup', bearingDeg: 0, distanceSteps: 1 }, noPlace);
    expect(lt.lastSeen('cup')).toBeNull();
    await lt.flush();
    expect(await storage.keys()).toHaveLength(1);
  });

  it('per-place delete removes the place and what was there; wipeAll clears storage', async () => {
    const { lt, storage } = setup();
    const home = lt.namePlace('ghar', { geo: null, roomType: null, layout: [] });
    const stamp = { placeId: home?.id ?? null, placeName: 'ghar', roomType: null };
    lt.recordSighting({ label: 'cup', bearingDeg: 0, distanceSteps: 1 }, stamp);
    lt.recordSighting({ label: 'book', bearingDeg: 0, distanceSteps: 1 }, noPlace);
    lt.updateUsualSeat(home?.id ?? '', { label: 'sofa', bearingDeg: 0 });
    lt.updateLayout(home?.id ?? '', [{ label: 'tv', bearingDeg: 10, distanceSteps: 3 }]);
    expect(lt.getPlace(home?.id ?? '')?.usualSeat?.label).toBe('sofa');
    expect(await lt.deletePlace(home?.id ?? '')).toBe(true);
    expect(lt.lastSeen('cup')).toBeNull();
    expect(lt.lastSeen('book')).not.toBeNull();
    expect(await lt.deletePlace('nope')).toBe(false);
    await lt.wipeAll();
    expect(lt.lastSeen('book')).toBeNull();
    expect(await storage.keys()).toEqual([]);
  });

  it('ignores malformed stored records', async () => {
    const storage = new InMemoryStorage();
    await storage.put('x', { kind: 'bogus' });
    await storage.put('y', 'hello');
    const lt = new LongTermMemory(storage);
    await lt.load();
    expect(lt.isLoaded()).toBe(true);
    expect(lt.listPlaces()).toEqual([]);
  });
});
