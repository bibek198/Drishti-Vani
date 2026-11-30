import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioMutexEngine, type MicrophoneController } from './acousticMutex';
import type { ToneGeneratorLike } from './toneGenerator';

class FakeUtterance {
  lang = '';
  rate = 1;
  voice: SpeechSynthesisVoice | null = null;
  onend: (() => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  constructor(public text: string) {}
}

class FakeSynth {
  spoken: FakeUtterance[] = [];
  cancelCount = 0;
  speak(u: FakeUtterance): void {
    this.spoken.push(u);
  }
  cancel(): void {
    this.cancelCount++;
  }
  getVoices(): SpeechSynthesisVoice[] {
    return [];
  }
  get last(): FakeUtterance {
    const u = this.spoken.at(-1);
    if (!u) throw new Error('nothing spoken');
    return u;
  }
}

class FakeMic implements MicrophoneController {
  log: string[] = [];
  pause(): void {
    this.log.push('pause');
  }
  resume(): void {
    this.log.push('resume');
  }
}

class FakeTone implements ToneGeneratorLike {
  plays = 0;
  stops = 0;
  private resolver: (() => void) | null = null;
  play(): Promise<void> {
    this.plays++;
    return new Promise((resolve) => {
      this.resolver = resolve;
    });
  }
  stop(): void {
    this.stops++;
    this.finish();
  }
  finish(): void {
    this.resolver?.();
    this.resolver = null;
  }
}

function setup() {
  const synth = new FakeSynth();
  const mic = new FakeMic();
  const tone = new FakeTone();
  const mutex = new AudioMutexEngine({
    synth: synth as unknown as SpeechSynthesis,
    createUtterance: (text) => new FakeUtterance(text) as unknown as SpeechSynthesisUtterance,
    tone,
    now: () => Date.now(),
  });
  mutex.attachMicrophone(mic);
  return { synth, mic, tone, mutex };
}

describe('AudioMutexEngine', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('pauses the mic and cancels synthesis before speaking', () => {
    const { synth, mic, mutex } = setup();
    void mutex.speak('Bottle aapke daayein hai', 'hi-IN');
    expect(mic.log).toEqual(['pause']);
    expect(synth.cancelCount).toBe(1);
    expect(synth.spoken).toHaveLength(1);
    expect(mutex.isLocked()).toBe(true);
    expect(mutex.getState().playbackType).toBe('SYNTHESIS_TTS');
  });

  it('re-arms the mic only after the 85 ms settle delay', async () => {
    const { synth, mic, mutex } = setup();
    const outcome = mutex.speak('Rasta saaf hai', 'hi-IN');
    synth.last.onend?.();
    await expect(outcome).resolves.toBe('COMPLETED');

    expect(mutex.isLocked()).toBe(true);
    vi.advanceTimersByTime(84);
    expect(mic.log).toEqual(['pause']);
    expect(mutex.isLocked()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(mic.log).toEqual(['pause', 'resume']);
    expect(mutex.isLocked()).toBe(false);
  });

  it('caps normal replies at 20 words', () => {
    const { synth, mutex } = setup();
    const long = Array.from({ length: 30 }, (_, i) => `w${i}`).join(' ');
    void mutex.speak(long, 'en-IN');
    expect(synth.last.text.split(' ')).toHaveLength(20);
  });

  it('ignores a stale onend from a pre-empted utterance', async () => {
    const { synth, mic, mutex } = setup();
    const first = mutex.speak('pehla jawab', 'hi-IN');
    const firstUtterance = synth.last;
    void mutex.speak('doosra jawab', 'hi-IN');
    await expect(first).resolves.toBe('INTERRUPTED');

    firstUtterance.onend?.(); // late callback from the cancelled utterance
    vi.advanceTimersByTime(200);
    expect(mutex.isLocked()).toBe(true);
    expect(mic.log).not.toContain('resume');
  });

  it('emergency plays tone then a ≤ 6-word alert and rejects normal replies meanwhile', async () => {
    const { synth, tone, mutex } = setup();
    const emergency = mutex.playEmergency('Rukiye! Saamne se gaadi aa rahi hai jaldi', 'hi-IN');
    expect(mutex.getState().playbackType).toBe('EMERGENCY_TONE');
    await expect(mutex.speak('normal reply', 'hi-IN')).resolves.toBe('REJECTED');
    expect(mutex.bargeIn()).toBe(false);

    tone.finish();
    await vi.waitFor(() => {
      expect(synth.spoken).toHaveLength(1);
    });
    expect(synth.last.text.split(' ')).toHaveLength(6);
    synth.last.onend?.();
    await expect(emergency).resolves.toBe('COMPLETED');
  });

  it('emergency pre-empts an in-flight normal reply', async () => {
    const { tone, mutex } = setup();
    const normal = mutex.speak('Samne ek kursi aur table hai', 'hi-IN');
    void mutex.playEmergency('Rukiye gaadi', 'hi-IN');
    await expect(normal).resolves.toBe('INTERRUPTED');
    expect(tone.plays).toBe(1);
    expect(mutex.isEmergencyActive()).toBe(true);
  });

  it('barge-in flushes a normal reply and re-arms after settle', async () => {
    const { synth, mic, mutex } = setup();
    const reply = mutex.speak('Samne ek kursi hai', 'hi-IN');
    const cancelsBefore = synth.cancelCount;
    expect(mutex.bargeIn()).toBe(true);
    await expect(reply).resolves.toBe('INTERRUPTED');
    expect(synth.cancelCount).toBe(cancelsBefore + 1);
    vi.advanceTimersByTime(85);
    expect(mic.log).toEqual(['pause', 'resume']);
  });

  it('safety timeout releases the lock if onend never fires', async () => {
    const { mutex } = setup();
    const reply = mutex.speak('kuch nahi', 'hi-IN');
    vi.advanceTimersByTime(10_000);
    await expect(reply).resolves.toBe('COMPLETED');
    vi.advanceTimersByTime(85);
    expect(mutex.isLocked()).toBe(false);
  });

  it('reports UNAVAILABLE without synthesis but still re-arms', async () => {
    const mic = new FakeMic();
    const mutex = new AudioMutexEngine({ synth: null });
    mutex.attachMicrophone(mic);
    await expect(mutex.speak('hello there', 'en-IN')).resolves.toBe('UNAVAILABLE');
    vi.advanceTimersByTime(85);
    expect(mic.log).toEqual(['pause', 'resume']);
  });
});
