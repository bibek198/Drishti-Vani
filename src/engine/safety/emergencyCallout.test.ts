import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createEventBus,
  type EmergencyHazardState,
  type HazardDirection,
  type HazardKind,
  type HazardTier,
  type LanguageTag,
} from '../../contracts';
import type { EmergencyPlaybackOptions } from '../audio/acousticMutex';
import { countWords } from '../audio/brevity';
import { SpatialRingBuffer, type RawDetection } from '../vision/spatialBuffer';
import {
  composeAlertText,
  EmergencyCalloutSystem,
  type EmergencyAudioSink,
} from './emergencyCallout';
import { project } from './replayFixtures';

const W = 640;
const H = 480;
const LANGS: LanguageTag[] = ['hi-IN', 'gu-IN', 'en-IN'];

/** Car `d` metres straight ahead. */
const car = (d: number, label = 'car'): RawDetection | null =>
  project({ label, distanceM: d, offsetM: 0, widthM: 1.8, heightM: 1.5 });

function setup(language: LanguageTag = 'hi-IN') {
  let clock = 0;
  const bus = createEventBus();
  const buffer = new SpatialRingBuffer();
  const calls: Array<{ text: string; language: LanguageTag; options?: EmergencyPlaybackOptions }> =
    [];
  const order: string[] = [];
  const audio: EmergencyAudioSink = {
    playEmergency: (text, lang, options) => {
      order.push('audio');
      calls.push({ text, language: lang, options });
      return Promise.resolve('COMPLETED');
    },
  };
  const vibrations: number[][] = [];
  const hazards: EmergencyHazardState[] = [];
  bus.on('hazard:looming', (s) => {
    order.push('bus');
    hazards.push(s);
  });

  const system = new EmergencyCalloutSystem({
    bus,
    audio,
    getLanguage: () => language,
    vibrate: (p) => {
      order.push('vibrate');
      vibrations.push([...p]);
    },
    now: () => clock,
  });
  system.start();

  /** Runs one frame through buffer → bus, exactly as VisionSentinel does. */
  const frame = (detections: Array<RawDetection | null>, t: number) => {
    clock = t;
    const dets = detections.filter((d): d is RawDetection => d !== null);
    const records = buffer.ingestFrame(dets, W, H, t);
    bus.emit('vision:frame', { detections: records, frameProcessingMs: 40, timestamp: t });
  };
  /** Car closing at 10 m/s from 30 m, one frame per 200 ms, up to `untilMs`. */
  const approach = (untilMs: number, label = 'car') => {
    for (let t = 0; t <= untilMs; t += 200) frame([car(30 - (10 * t) / 1000, label)], t);
  };
  const advance = (ms: number) => {
    clock += ms;
    vi.advanceTimersByTime(ms);
  };
  return { system, frame, approach, advance, calls, vibrations, hazards, order, buffer };
}

describe('composeAlertText', () => {
  it('keeps every phrase within 5 words, with direction and class', () => {
    const tiers: HazardTier[] = ['DANGER', 'CAUTION'];
    const kinds: HazardKind[] = ['VEHICLE', 'ANIMAL', 'GROUND', 'OBSTACLE'];
    const dirs: HazardDirection[] = ['LEFT', 'AHEAD', 'RIGHT'];
    const labels = ['car', 'auto_rickshaw', 'e_rickshaw', 'cow', 'stairs_down', 'fire hydrant'];
    for (const language of LANGS)
      for (const tier of tiers)
        for (const kind of kinds)
          for (const direction of dirs)
            for (const label of labels)
              for (const reason of [null, 'DROP_OFF']) {
                const text = composeAlertText(
                  { tier, kind, label, direction, steps: 12, reason },
                  language,
                );
                expect(countWords(text), text).toBeLessThanOrEqual(5);
              }
  });

  it('matches the spec examples', () => {
    const base = { tier: 'DANGER', kind: 'VEHICLE', steps: 3 } as const;
    expect(composeAlertText({ ...base, label: 'auto_rickshaw', direction: 'RIGHT' }, 'hi-IN')).toBe(
      'Ruko! Daayein se auto!',
    );
    expect(composeAlertText({ ...base, label: 'car', direction: 'LEFT' }, 'en-IN')).toBe(
      'Stop! Car from left!',
    );
    expect(composeAlertText({ ...base, label: 'motorcycle', direction: 'LEFT' }, 'gu-IN')).toBe(
      'Ubha raho! Daabi thi bike!',
    );
    expect(
      composeAlertText(
        { tier: 'CAUTION', kind: 'OBSTACLE', label: 'pole', direction: 'AHEAD', steps: 3 },
        'en-IN',
      ),
    ).toBe('Pole ahead, 3 steps.');
    expect(
      composeAlertText(
        { tier: 'CAUTION', kind: 'OBSTACLE', label: 'pole', direction: 'AHEAD', steps: 3 },
        'hi-IN',
      ),
    ).toBe('Khamba saamne, teen kadam.');
    expect(
      composeAlertText(
        {
          tier: 'DANGER',
          kind: 'GROUND',
          label: 'stairs_down',
          direction: 'AHEAD',
          steps: 2,
          reason: 'DROP_OFF',
        },
        'hi-IN',
      ),
    ).toBe('Ruko! Saamne neeche seedhiyan!');
  });
});

describe('EmergencyCalloutSystem', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('an approaching auto-rickshaw (India model label) fires vehicle logic', () => {
    const { approach, calls, hazards } = setup('hi-IN');
    approach(1200, 'auto_rickshaw');
    const danger = calls.findIndex((c) => c.options?.tier === 'DANGER');
    expect(danger).toBeGreaterThanOrEqual(0);
    expect(calls[danger]?.text).toBe('Ruko! Saamne se auto!');
    expect(hazards.at(danger)).toMatchObject({ hazardClass: 'auto_rickshaw', kind: 'VEHICLE' });
  });

  it('a COCO-SSD motorcycle is normalized at ingest and alerts as a bike', () => {
    const { approach, calls, hazards } = setup('en-IN');
    approach(1200, 'motorcycle');
    const danger = calls.findIndex((c) => c.options?.tier === 'DANGER');
    expect(calls[danger]?.text).toBe('Stop! Bike ahead!');
    expect(hazards.at(danger)?.hazardClass).toBe('motorcycle_scooter');
  });

  it('stays silent for a static scene, even a big parked car', () => {
    const { frame, calls, hazards } = setup();
    for (let t = 0; t <= 5000; t += 250) frame([car(2.5)], t);
    expect(calls).toHaveLength(0);
    expect(hazards).toHaveLength(0);
  });

  it('end-to-end: approaching car fires earcon+alert, vibration, then hazard event', () => {
    const { approach, calls, vibrations, hazards, order } = setup('hi-IN');
    approach(1200);
    const danger = calls.findIndex((c) => c.options?.tier === 'DANGER');
    expect(danger).toBeGreaterThanOrEqual(0);
    expect(calls[danger]).toEqual({
      text: 'Ruko! Saamne se gaadi!',
      language: 'hi-IN',
      options: { tier: 'DANGER', pan: 0 },
    });
    expect(vibrations.at(danger)).toEqual([200, 100, 200, 100, 300]);
    expect(order.slice(0, 3)).toEqual(['audio', 'vibrate', 'bus']);
    expect(hazards.at(danger)).toMatchObject({
      isHazardActive: true,
      hazardClass: 'car',
      isCooldownLocked: true,
      dispatchedWarning: 'Ruko! Saamne se gaadi!',
      tier: 'DANGER',
      kind: 'VEHICLE',
      direction: 'AHEAD',
    });
    expect(hazards.at(danger)?.loomingVector?.trackId).toMatch(/^car-/u);
  });

  it('a CAUTION uses the soft earcon and the light vibration', () => {
    const { frame, calls, vibrations } = setup('en-IN');
    // 3 m/s from 14 m: TTC goes below 4 s but stays above 2 s for the clip.
    for (let t = 0; t <= 1600; t += 200) frame([car(14 - (3 * t) / 1000)], t);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.options?.tier).toBe('CAUTION');
    expect(calls[0]?.text).toBe('Careful! Car ahead.');
    expect(vibrations[0]).toEqual([120, 80, 120]);
  });

  it('suppresses repeats on the same track for 3,000 ms, then emits the cleared state', () => {
    const { approach, advance, calls, hazards } = setup();
    approach(1600);
    const fired = calls.length;
    expect(calls.filter((c) => c.options?.tier === 'DANGER')).toHaveLength(1);
    const last = hazards.length;
    advance(2_999);
    expect(hazards).toHaveLength(last);
    advance(1);
    expect(hazards).toHaveLength(last + 1);
    expect(hazards.at(-1)).toMatchObject({ isHazardActive: false, isCooldownLocked: false });
    expect(calls).toHaveLength(fired);
  });

  it('speaks the alert in the user language', () => {
    const { approach, calls } = setup('gu-IN');
    approach(1200, 'bus');
    expect(calls.at(-1)?.text).toBe('Ubha raho! Saame thi bus!');
  });

  it('hazard check only works on a real detected vehicle and honours cooldown', () => {
    const { system, frame, advance, calls, hazards, buffer } = setup('en-IN');
    frame([{ class: 'person', score: 0.9, bbox: [200, 100, 100, 200] }], 0);
    const person = buffer.getActive(0)[0];
    expect(person && system.checkDetectedVehicle(person)).toBe(false);
    expect(calls).toHaveLength(0);

    // A real, static car in view: the check fires on that exact track.
    frame([car(6)], 250);
    const parked = buffer.getActive(250).find((r) => r.label === 'car');
    expect(parked).toBeDefined();
    if (!parked) return;
    expect(system.checkDetectedVehicle(parked)).toBe(true);
    expect(calls[0]?.text).toBe('Stop! Car ahead!');
    expect(calls[0]?.options?.tier).toBe('DANGER');
    expect(hazards[0]?.loomingVector?.trackId).toBe(parked.trackId);
    expect(system.checkDetectedVehicle(parked)).toBe(false);
    advance(3_000);
    expect(system.checkDetectedVehicle(parked)).toBe(true);
  });

  it('disabled (privacy curtain) evaluates nothing and clears an active hazard', () => {
    const { system, frame, calls, hazards, buffer } = setup();
    frame([car(6)], 0);
    const parked = buffer.getActive(0).find((r) => r.label === 'car');
    if (parked) system.checkDetectedVehicle(parked);
    system.setEnabled(false);
    expect(hazards.at(-1)?.isHazardActive).toBe(false);
    for (let t = 200; t <= 1400; t += 200) frame([car(20 - (10 * t) / 1000)], t);
    expect(calls).toHaveLength(1);
    expect(parked && system.checkDetectedVehicle(parked)).toBe(false);
  });
});
