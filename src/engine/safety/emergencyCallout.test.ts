import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEventBus, type EmergencyHazardState, type LanguageTag } from '../../contracts';
import { countWords } from '../audio/brevity';
import { SpatialRingBuffer, type RawDetection } from '../vision/spatialBuffer';
import {
  EMERGENCY_ALERT_TEXT,
  EmergencyCalloutSystem,
  type EmergencyAudioSink,
} from './emergencyCallout';

const W = 640;
const H = 480;

/** Centred vehicle box with normalized area `area` (square-ish). */
function vehicle(label: string, area: number, score = 0.9): RawDetection {
  const w = Math.sqrt(area);
  return { class: label, score, bbox: [(0.5 - w / 2) * W, (0.5 - w / 2) * H, w * W, w * H] };
}

function setup(language: LanguageTag = 'hi-IN') {
  let clock = 0;
  const bus = createEventBus();
  const buffer = new SpatialRingBuffer();
  const calls: Array<{ text: string; language: LanguageTag }> = [];
  const order: string[] = [];
  const audio: EmergencyAudioSink = {
    playEmergency: (text, lang) => {
      order.push('audio');
      calls.push({ text, language: lang });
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
    getAreaHistory: (id) => buffer.getAreaHistory(id),
    getLanguage: () => language,
    vibrate: (p) => {
      order.push('vibrate');
      vibrations.push([...p]);
    },
    now: () => clock,
  });
  system.start();

  /** Runs one frame through buffer → bus, exactly as VisionSentinel does. */
  const frame = (detections: RawDetection[], t: number) => {
    clock = t;
    const records = buffer.ingestFrame(detections, W, H, t);
    bus.emit('vision:frame', { detections: records, frameProcessingMs: 40, timestamp: t });
  };
  const advance = (ms: number) => {
    clock += ms;
    vi.advanceTimersByTime(ms);
  };
  return { system, frame, advance, calls, vibrations, hazards, order, buffer };
}

describe('EmergencyCalloutSystem', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps every alert within 6 words', () => {
    for (const text of Object.values(EMERGENCY_ALERT_TEXT)) {
      expect(countWords(text)).toBeLessThanOrEqual(6);
    }
  });

  it('stays silent for a static scene', () => {
    const { frame, calls, hazards } = setup();
    frame([vehicle('car', 0.1)], 0);
    frame([vehicle('car', 0.1)], 250);
    frame([vehicle('car', 0.105)], 500);
    expect(calls).toHaveLength(0);
    expect(hazards).toHaveLength(0);
  });

  it('end-to-end: approaching car fires tone+alert, vibration, then hazard event', () => {
    const { frame, calls, vibrations, hazards, order } = setup('hi-IN');
    frame([vehicle('car', 0.09)], 0);
    frame([vehicle('car', 0.24)], 500);

    expect(calls).toEqual([{ text: 'Rukiye! Samne gaadi aa rahi hai!', language: 'hi-IN' }]);
    expect(vibrations).toEqual([[200, 100, 200, 100, 300]]);
    expect(order).toEqual(['audio', 'vibrate', 'bus']);
    expect(hazards[0]).toMatchObject({
      isHazardActive: true,
      hazardClass: 'car',
      isCooldownLocked: true,
      dispatchedWarning: 'Rukiye! Samne gaadi aa rahi hai!',
    });
    expect(hazards[0]?.loomingVector?.smoothedExpansionRate).toBeCloseTo(0.18);
  });

  it('suppresses duplicates for 3,000 ms, then emits the cleared state', () => {
    const { frame, advance, calls, hazards } = setup();
    frame([vehicle('car', 0.09)], 0);
    frame([vehicle('car', 0.24)], 500);
    frame([vehicle('car', 0.38)], 750);
    expect(calls).toHaveLength(1);

    // Cooldown timer was armed at dispatch; fake timers have not advanced since.
    advance(2_999);
    expect(hazards).toHaveLength(1);
    advance(1);
    expect(hazards).toHaveLength(2);
    expect(hazards[1]).toMatchObject({ isHazardActive: false, isCooldownLocked: false });
  });

  it('speaks the alert in the user language', () => {
    const { frame, calls } = setup('gu-IN');
    frame([vehicle('bus', 0.09)], 0);
    frame([vehicle('bus', 0.24)], 500);
    expect(calls[0]?.text).toBe('Ubha raho! Saame gaadi aave che!');
  });

  it('hazard check only works on a real detected vehicle and honours cooldown', () => {
    const { system, frame, advance, calls, hazards, buffer } = setup('en-IN');
    // Nothing detected: a non-vehicle record is refused.
    frame([{ class: 'person', score: 0.9, bbox: [200, 100, 100, 200] }], 0);
    const person = buffer.getActive(0)[0];
    expect(person && system.checkDetectedVehicle(person)).toBe(false);
    expect(calls).toHaveLength(0);

    // A real, static car in view: the check fires on that exact track.
    frame([vehicle('car', 0.1)], 250);
    const car = buffer.getActive(250).find((r) => r.label === 'car');
    expect(car).toBeDefined();
    if (!car) return;
    expect(system.checkDetectedVehicle(car)).toBe(true);
    expect(calls[0]?.text).toBe('Stop! Vehicle approaching directly ahead!');
    expect(hazards[0]?.loomingVector?.trackId).toBe(car.trackId);
    expect(system.checkDetectedVehicle(car)).toBe(false);
    advance(3_000);
    expect(system.checkDetectedVehicle(car)).toBe(true);
  });

  it('disabled (privacy curtain) evaluates nothing and clears an active hazard', () => {
    const { system, frame, calls, hazards, buffer } = setup();
    frame([vehicle('car', 0.1)], 0);
    const car = buffer.getActive(0).find((r) => r.label === 'car');
    if (car) system.checkDetectedVehicle(car);
    system.setEnabled(false);
    expect(hazards.at(-1)?.isHazardActive).toBe(false);
    frame([vehicle('car', 0.09)], 100);
    frame([vehicle('car', 0.3)], 350);
    expect(calls).toHaveLength(1);
    expect(car && system.checkDetectedVehicle(car)).toBe(false);
  });
});
