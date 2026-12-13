import { describe, expect, it } from 'vitest';
import { createEventBus } from '../../contracts';
import { FakeHeadingSource } from '../sensors/heading';
import { FakeGeoSource } from './geo';
import { MemorySystem, stripPossessive } from './memorySystem';
import { InMemoryStorage } from './storage';
import { makeRecord, type RecordSpec } from './testHelpers';

function setup() {
  let clock = new Date(2026, 11, 8, 10, 0).getTime();
  const heading = new FakeHeadingSource(0);
  const geo = new FakeGeoSource();
  const storage = new InMemoryStorage();
  let n = 0;
  const mem = new MemorySystem({
    heading,
    geo,
    storage,
    now: () => clock,
    newId: () => `id${++n}`,
  });
  const frame = (specs: Array<[string, Omit<RecordSpec, 't'>]>) => {
    mem.ingestFrame(
      specs.map(([label, s]) => makeRecord(label, { id: `${label}-1`, ...s, t: clock })),
      clock,
    );
  };
  const hold = (ms: number, specs: Array<[string, Omit<RecordSpec, 't'>]>) => {
    for (let t = 0; t <= ms; t += 250) {
      frame(specs);
      clock += 250;
    }
  };
  return {
    mem,
    heading,
    geo,
    storage,
    frame,
    hold,
    tick: (ms: number) => (clock += ms),
    setClock: (t: number) => (clock = t),
  };
}

const LIVING_ROOM: Array<[string, Omit<RecordSpec, 't'>]> = [
  ['sofa', { x: 0.5, y: 0.85, w: 0.8, h: 0.3 }],
  ['tv', { x: 0.5, y: 0.4, w: 0.2, h: 0.15 }],
];

describe('MemorySystem', () => {
  it('"Main kahan baitha hoon?" → room, seat and the anchor in front', async () => {
    const s = setup();
    await s.mem.ready;
    s.hold(3000, LIVING_ROOM);
    expect(s.mem.whereSitting('hi-IN').text).toBe('Living room mein sofa par, TV saamne hai.');
    expect(s.mem.whereAmI('hi-IN').text).toBe('Aap living room mein hain.');
    expect(s.mem.placeContext()).toContain('sitting on the sofa');
  });

  it('names a place, then says it; matches again by GPS in a later session', async () => {
    const s = setup();
    s.geo.set({ lat: 23, lon: 72, accuracyM: 20, timestamp: 0 });
    s.hold(2000, LIVING_ROOM);
    expect(s.mem.namePlace('mera ghar', 'hi-IN').text).toBe(
      'Theek hai, is jagah ko ghar naam se yaad rakha.',
    );
    expect(s.mem.whereAmI('hi-IN').text).toBe('Aap ghar mein hain, living room mein.');
    await s.mem.longTerm.flush();

    const later = new MemorySystem({
      heading: new FakeHeadingSource(0),
      geo: new FakeGeoSource({ lat: 23.0002, lon: 72, accuracyM: 30, timestamp: 0 }),
      storage: s.storage,
    });
    await later.ready;
    later.ingestFrame([makeRecord('bottle', { t: 0 })], 0);
    expect(later.whereAmI('en-IN').text).toBe('You are at ghar.');
  });

  it('find: L1 with world bearing, survives a turn', () => {
    const s = setup();
    s.frame([['phone', { x: 0.95, w: 0.6, h: 0.6 }]]);
    expect(s.mem.find('phone', 'hi-IN')?.text).toBe('Phone aapke daayein, ek kadam par hai.');
    s.heading.set(30);
    expect(s.mem.find('phone', 'hi-IN')?.text).toBe('Phone aapke saamne, ek kadam par hai.');
    s.tick(10_000);
    expect(s.mem.find('phone', 'hi-IN')?.text).toBe(
      'Phone 10 second pehle aapke saamne tha, ek kadam par.',
    );
  });

  it('find: falls through to L3 with "kal shaam 7 baje"', () => {
    const s = setup();
    s.setClock(new Date(2026, 11, 7, 19, 0).getTime());
    s.hold(2000, [
      ['refrigerator', { x: 0.2 }],
      ['phone', { x: 0.5 }],
    ]);
    s.mem.place.clear(); // left the kitchen; L2 gone
    s.setClock(new Date(2026, 11, 8, 10, 0).getTime());
    expect(s.mem.find('phone', 'hi-IN')?.text).toBe(
      'Phone kitchen mein tha, kal shaam 7 baje. Woh fridge ke daayein tha.',
    );
    expect(s.mem.find('umbrella', 'hi-IN')).toBeNull();
  });

  it('never persists people', () => {
    const s = setup();
    s.frame([['person', {}]]);
    expect(s.mem.longTerm.lastSeen('person')).toBeNull();
  });

  it('teach mode binds the central close object and finds it later', () => {
    const s = setup();
    s.hold(2000, [
      ['refrigerator', { x: 0.1 }],
      ['book', { id: 'b', x: 0.5, w: 0.4, h: 0.4 }],
    ]);
    expect(s.mem.teach('dawai ka dabba', null, 'hi-IN').text).toBe(
      'Theek hai, yeh aapka dawai ka dabba hai, yaad rakh liya.',
    );
    const taught = s.mem.findTaughtInQuery('meri dawai ka dabba kahan hai');
    expect(taught?.baseLabel).toBe('book');
    s.tick(5 * 60_000);
    s.mem.place.clear();
    expect(taught && s.mem.findTaught(taught, 'hi-IN').text).toBe(
      'Dawai ka dabba kitchen mein tha, 5 minute pehle. Woh fridge ke daayein tha.',
    );
  });

  it('teach with nothing close says so', () => {
    const s = setup();
    expect(s.mem.teach('chashma', 'spectacles', 'en-IN').text).toContain('Nothing clear');
  });

  it('follow-up resolves against the previous answer', () => {
    const s = setup();
    s.frame([
      ['bottle', { x: 0.5 }],
      ['cup', { x: 0.2 }],
      ['laptop', { x: 0.85 }],
    ]);
    const a = s.mem.find('bottle', 'hi-IN');
    s.mem.conversation.push({
      user: 'bottle',
      assistant: a?.text ?? '',
      subject: a?.subject ?? null,
      at: s.tick(0),
    });
    expect(s.mem.followUp('left', 'hi-IN').text).toBe(
      'Uske baayein glass ya cup hai, aapse chhe kadam.',
    );
    expect(s.mem.followUp('right', 'en-IN').text).toBe('To its right, laptop, six steps from you.');
  });

  it('follow-up without a previous object asks what', () => {
    const s = setup();
    expect(s.mem.followUp('left', 'hi-IN').text).toContain('Kiske baare');
  });

  it('curtain blocks writes, keeps L3; forgetAll wipes everything', async () => {
    const s = setup();
    s.hold(1000, [
      ['refrigerator', {}],
      ['cup', {}],
    ]);
    s.mem.setCurtain(true);
    s.frame([['bottle', {}]]);
    expect(s.mem.longTerm.lastSeen('bottle')).toBeNull();
    expect(s.mem.longTerm.lastSeen('cup')).not.toBeNull();
    expect(s.mem.namePlace('ghar', 'hi-IN').text).toContain('Parda');
    s.mem.setCurtain(false);
    await s.mem.forgetAll();
    expect(s.mem.longTerm.lastSeen('cup')).toBeNull();
    expect(await s.storage.keys()).toEqual([]);
  });

  it('per-place forget resolves by name or current place', async () => {
    const s = setup();
    s.hold(2000, LIVING_ROOM);
    s.mem.namePlace('mera ghar', 'hi-IN');
    expect(s.mem.resolvePlaceForForget('ghar')?.name).toBe('mera ghar');
    const current = s.mem.resolvePlaceForForget(null);
    expect(current?.name).toBe('mera ghar');
    expect(await s.mem.forgetPlace(current?.id ?? '')).toBe(true);
    expect(s.mem.longTerm.listPlaces()).toEqual([]);
  });

  it('builds the Gemini scene graph from speakable objects only', () => {
    const s = setup();
    s.frame([
      ['bottle', { x: 0.9 }],
      ['cup', { x: 0.1, confidence: 0.4 }],
    ]);
    expect(s.mem.sceneGraph()).toEqual([
      { label: 'bottle', direction: 'right', distanceSteps: 6, lastSeenMsAgo: 0 },
    ]);
  });

  it('subscribes to vision frames and the curtain on the bus', () => {
    const s = setup();
    const bus = createEventBus();
    s.mem.start(bus);
    bus.emit('vision:frame', {
      detections: [makeRecord('bottle', { t: 1 })],
      frameProcessingMs: 1,
      timestamp: 1,
    });
    expect(s.mem.working.size).toBe(1);
    bus.emit('curtain:toggled', { enabled: true });
    expect(s.mem.working.size).toBe(0);
    expect(s.mem.longTerm.canWrite()).toBe(false);
    s.mem.stop();
  });

  it('strips possessives for speech', () => {
    expect(stripPossessive('Mera Ghar')).toBe('ghar');
    expect(stripPossessive('maru office')).toBe('office');
  });
});
