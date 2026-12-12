import { describe, expect, it } from 'vitest';
import { AudioMutexEngine } from './acousticMutex';
import { earconFor, type ToneGeneratorLike } from './toneGenerator';
import type { EmergencyToneConfig } from '../../contracts';

describe('hazard earcons', () => {
  it('DANGER is a double ~1 kHz tone; CAUTION a single softer tone', () => {
    const danger = earconFor('DANGER', -0.8);
    expect(danger.pulses).toBe(2);
    expect(danger.frequencyHz).toBe(1000);
    expect(danger.pan).toBe(-0.8);
    const caution = earconFor('CAUTION', 2);
    expect(caution.pulses).toBe(1);
    expect(caution.pan).toBe(1);
    expect(caution.gain?.peak).toBeLessThan(0.85);
  });

  it('playEmergency passes tier and pan to the tone generator', () => {
    const played: Array<Partial<EmergencyToneConfig> | undefined> = [];
    const tone: ToneGeneratorLike = {
      play: (o) => {
        played.push(o);
        return new Promise(() => undefined);
      },
      stop: () => undefined,
    };
    const mutex = new AudioMutexEngine({ tone, synth: null });
    void mutex.playEmergency('Stop! Car from left!', 'en-IN', { tier: 'DANGER', pan: -0.8 });
    void mutex.playEmergency('Careful! Bus ahead.', 'en-IN', { tier: 'CAUTION' });
    void mutex.playEmergency('Rukiye gaadi', 'hi-IN');
    expect(played[0]).toMatchObject({ pulses: 2, pan: -0.8 });
    expect(played[1]).toMatchObject({ pulses: 1, pan: 0 });
    expect(played[2]).toMatchObject({ pulses: 2, pan: 0 }); // legacy callers default to DANGER
  });
});
