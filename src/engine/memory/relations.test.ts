import { describe, expect, it } from 'vitest';
import { FakeHeadingSource } from '../sensors/heading';
import { FakeGeoSource } from './geo';
import { composeMemorySummary, composeNearPhrase, withNear } from './memoryPhrases';
import { MemorySystem } from './memorySystem';
import { inferRelations, parseRelations } from './relations';
import { InMemoryStorage } from './storage';
import { makeRecord, type RecordSpec } from './testHelpers';
import { toWorldObservation } from './types';

const obs = (label: string, spec: Omit<RecordSpec, 't'>, t = 1000, heading = 0) =>
  toWorldObservation(makeRecord(label, { id: `${label}-1`, ...spec, t }), heading);

describe('inferRelations', () => {
  it('puts a small object resting on a table "on" it', () => {
    const table = obs('table', { x: 0.5, y: 0.75, w: 0.6, h: 0.3 });
    const cup = obs('cup', { x: 0.5, y: 0.62, w: 0.08, h: 0.1 });
    expect(inferRelations(cup, [table])).toEqual([{ label: 'table', relation: 'on' }]);
  });

  it('uses next-to, left-of and right-of by bearing, nearest anchor first', () => {
    const tv = obs('tv', { x: 0.5, y: 0.4 });
    const fridge = obs('refrigerator', { x: 0.15, y: 0.5 });
    const keys = obs('keys', { x: 0.55, y: 0.5, w: 0.05, h: 0.05 });
    expect(inferRelations(keys, [fridge, tv])[0]).toEqual({ label: 'tv', relation: 'next-to' });
    const bottle = obs('bottle', { x: 0.8, y: 0.5, w: 0.05, h: 0.1 });
    expect(inferRelations(bottle, [tv])).toEqual([{ label: 'tv', relation: 'right-of' }]);
    const remote = obs('remote', { x: 0.2, y: 0.5, w: 0.05, h: 0.05 });
    expect(inferRelations(remote, [tv])).toEqual([{ label: 'tv', relation: 'left-of' }]);
  });

  it('ignores non-anchors, itself, far-apart objects and stale sightings', () => {
    const keys = obs('keys', { x: 0.5 });
    expect(inferRelations(keys, [keys, obs('cup', { x: 0.5 })])).toEqual([]);
    expect(inferRelations(keys, [obs('tv', { x: 0.5 }, 1000, 90)])).toEqual([]);
    expect(inferRelations(keys, [obs('tv', { x: 0.5 }, 1000 - 5000)])).toEqual([]);
  });

  it('validates relations read back from storage', () => {
    expect(
      parseRelations([{ label: 'sofa', relation: 'on' }, { label: 'tv', relation: 'under' }, 'x']),
    ).toEqual([{ label: 'sofa', relation: 'on' }]);
    expect(parseRelations(undefined)).toEqual([]);
  });
});

describe('connected-memory phrases', () => {
  it('speaks the anchor relation within 20 words', () => {
    expect(composeNearPhrase('sofa', 'next-to', 'hi-IN')).toBe('sofa ke paas');
    expect(composeNearPhrase('table', 'on', 'en-IN')).toBe('on the table');
    expect(composeNearPhrase('sofa', 'on', 'ta-IN')).toBe('');
    expect(withNear('Chabi kitchen mein thi.', 'TV ke paas', true, 'hi-IN')).toBe(
      'Chabi kitchen mein thi. Woh TV ke paas tha.',
    );
    expect(withNear('Phone is ahead.', '', false, 'en-IN')).toBe('Phone is ahead.');
  });

  it('summarizes what is remembered', () => {
    expect(composeMemorySummary([], 'hi-IN')).toBe('Abhi mujhe kuch yaad nahi hai.');
    expect(
      composeMemorySummary(
        [
          { name: 'glasses', where: 'on the table' },
          { name: 'bottle', where: 'on your right' },
        ],
        'en-IN',
      ),
    ).toBe('I remember: glasses on the table, bottle on your right.');
  });
});

function setup() {
  let clock = new Date(2026, 11, 13, 10, 0).getTime();
  const heading = new FakeHeadingSource(0);
  let n = 0;
  const mem = new MemorySystem({
    heading,
    geo: new FakeGeoSource(),
    storage: new InMemoryStorage(),
    now: () => clock,
    newId: () => `id${++n}`,
  });
  const frame = (specs: Array<[string, Omit<RecordSpec, 't'>]>) => {
    mem.ingestFrame(
      specs.map(([label, s]) => makeRecord(label, { id: `${label}-1`, ...s, t: clock })),
      clock,
    );
  };
  return { mem, heading, frame, tick: (ms: number) => (clock += ms) };
}

describe('memory panel snapshot', () => {
  const scene: Array<[string, Omit<RecordSpec, 't'>]> = [
    ['table', { x: 0.5, y: 0.75, w: 0.6, h: 0.3 }],
    ['cup', { x: 0.5, y: 0.62, w: 0.08, h: 0.1 }],
    ['person', { x: 0.9 }],
  ];

  it('lists live objects relative to the user, connected to anchors, without people', () => {
    const s = setup();
    s.frame(scene);
    const snap = s.mem.snapshot();
    const cup = snap.items.find((i) => i.label === 'cup');
    expect(cup).toMatchObject({ live: true, direction: 'ahead', taught: false });
    expect(cup?.near).toEqual([{ label: 'table', relation: 'on' }]);
    expect(snap.items.some((i) => i.label === 'person')).toBe(false);
  });

  it('re-projects directions when the user turns, and keeps stored items after they leave view', () => {
    const s = setup();
    s.frame(scene);
    s.tick(10_000);
    s.heading.set(90); // turned right: the cup is now on the left
    const cup = s.mem.snapshot().items.find((i) => i.label === 'cup');
    expect(cup).toMatchObject({ live: false, ageMs: 10_000 });
    expect(cup?.near).toEqual([{ label: 'table', relation: 'on' }]);
    expect(s.mem.summary('hi-IN').text).toContain('table ke upar');
  });

  it('forgets one item from the panel', async () => {
    const s = setup();
    s.frame(scene);
    s.tick(10_000);
    const cup = s.mem.snapshot().items.find((i) => i.label === 'cup');
    expect(cup?.forget).not.toBeNull();
    if (cup?.forget) await s.mem.forgetItem(cup.forget.kind, cup.forget.id);
    expect(s.mem.snapshot().items.some((i) => i.label === 'cup')).toBe(false);
  });
});
