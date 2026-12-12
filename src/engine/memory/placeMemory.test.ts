import { describe, expect, it } from 'vitest';
import { FakeHeadingSource } from '../sensors/heading';
import { FakeGeoSource } from './geo';
import { PlaceMemory, type PlaceState } from './placeMemory';
import { makeRecord, type RecordSpec } from './testHelpers';
import { WorkingMemory } from './workingMemory';

function setup(resolve?: ConstructorParameters<typeof PlaceMemory>[0]) {
  const heading = new FakeHeadingSource(0);
  const wm = new WorkingMemory({ heading });
  const changes: Array<[PlaceState, PlaceState]> = [];
  const pm = new PlaceMemory({
    onPlaceChange: (n, p) => changes.push([n, p]),
    ...resolve,
  });
  const frame = (t: number, specs: Array<[string, Omit<RecordSpec, 't'>]>) => {
    const obs = wm.ingest(
      specs.map(([label, s]) => makeRecord(label, { id: `${label}-1`, ...s, t })),
      t,
    );
    pm.update(obs, wm.getAll(t), heading.getHeading(), t);
  };
  return { pm, frame, heading, changes };
}

describe('PlaceMemory (L2)', () => {
  it('infers the room from anchors and detects a room change after confirmations', () => {
    const { pm, frame, changes } = setup();
    for (let t = 0; t <= 2000; t += 500)
      frame(t, [
        ['tv', { x: 0.5 }],
        ['sofa', { x: 0.2 }],
      ]);
    expect(pm.getPlace().roomType).toBe('living_room');
    expect(changes).toHaveLength(1);

    for (let t = 20_000; t <= 26_000; t += 500) frame(t, [['refrigerator', { x: 0.5 }]]);
    expect(pm.getPlace().roomType).toBe('kitchen');
    expect(changes).toHaveLength(2);
    expect(changes[1]?.[1].roomType).toBe('living_room');
    expect(pm.findInPlace('sofa')).toBeNull(); // old room's objects dropped
  });

  it('a single stray anchor does not flip the room', () => {
    const { pm, frame } = setup();
    for (let t = 0; t <= 2000; t += 500) frame(t, [['bed', {}]]);
    frame(15_000, [['refrigerator', {}]]);
    expect(pm.getPlace().roomType).toBe('bedroom');
  });

  it('resolves a saved place via the L3 callback with GPS', () => {
    const geo = new FakeGeoSource({ lat: 1, lon: 1, accuracyM: 10, timestamp: 0 });
    const { pm, frame } = setup({
      geo,
      resolveNamedPlace: (q) => (q.geo ? { id: 'p1', name: 'ghar' } : null),
    });
    frame(0, [['bottle', {}]]);
    expect(pm.getPlace().namedPlace?.name).toBe('ghar');
    expect(pm.getPlace().geo?.lat).toBe(1);
  });

  it('marks outdoors on the street', () => {
    const { pm, frame } = setup();
    frame(0, [
      ['bus', {}],
      ['traffic light', { x: 0.8 }],
    ]);
    expect(pm.getPlace().outdoors).toBe(true);
  });

  it('detects sitting on a close, low seat while still, and keeps anchors with bearings', () => {
    const { pm, frame } = setup();
    for (let t = 0; t <= 3000; t += 250) {
      frame(t, [
        ['sofa', { y: 0.85, w: 0.8, h: 0.3 }],
        ['tv', { x: 0.5, y: 0.4, w: 0.2, h: 0.15 }],
      ]);
    }
    const posture = pm.getPosture();
    expect(posture?.kind).toBe('sitting');
    expect(posture?.seat?.label).toBe('sofa');
    expect(pm.anchorsAround(posture?.seat?.trackId).map((a) => a.label)).toEqual(['tv']);
  });

  it('standing without a seat, moving while turning', () => {
    const { pm, frame, heading } = setup();
    for (let t = 0; t <= 3000; t += 250) frame(t, [['tv', { y: 0.4 }]]);
    expect(pm.getPosture()?.kind).toBe('standing');
    for (let t = 3250; t <= 6000; t += 250) {
      heading.set(t / 20);
      frame(t, [['tv', { y: 0.4 }]]);
    }
    expect(pm.getPosture()?.kind).toBe('moving');
    pm.clear(7000);
    expect(pm.getPosture()).toBeNull();
    expect(pm.getObjects()).toEqual([]);
  });
});
