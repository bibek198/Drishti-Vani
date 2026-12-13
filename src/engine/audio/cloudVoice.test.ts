import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LanguageTag } from '../../contracts';
import { AudioMutexEngine } from './acousticMutex';
import {
  CloudVoice,
  type ClipOutcome,
  type ClipPlayer,
  type ClipStore,
  type VoiceOutput,
} from './cloudVoice';

class FakePlayer implements ClipPlayer {
  played: string[] = [];
  private resolve: ((o: ClipOutcome) => void) | null = null;
  play(url: string): Promise<ClipOutcome> {
    this.played.push(url);
    return new Promise((r) => {
      this.resolve = r;
    });
  }
  stop(): void {
    this.end('STOPPED');
  }
  end(outcome: ClipOutcome): void {
    const r = this.resolve;
    this.resolve = null;
    r?.(outcome);
  }
}

class MemoryStore implements ClipStore {
  readonly map = new Map<string, Blob>();
  keys(): Promise<string[]> {
    return Promise.resolve([...this.map.keys()]);
  }
  get(key: string): Promise<Blob | null> {
    return Promise.resolve(this.map.get(key) ?? null);
  }
  put(key: string, clip: Blob): Promise<void> {
    this.map.set(key, clip);
    return Promise.resolve();
  }
}

function wav(): Response {
  return new Response(new Blob(['RIFF'], { type: 'audio/wav' }), { status: 200 });
}

function voice(overrides: Partial<ConstructorParameters<typeof CloudVoice>[0]> = {}) {
  let n = 0;
  const calls: Array<{ url: string; body: unknown }> = [];
  const fetchImpl = vi.fn((url: string, init?: RequestInit) => {
    calls.push({ url, body: JSON.parse(init?.body as string) as unknown });
    return Promise.resolve(wav());
  });
  const v = new CloudVoice({
    baseUrl: '',
    getDeviceId: () => 'device-1234abcd',
    hasLocalVoice: (lang: LanguageTag) => lang === 'hi-IN',
    player: new FakePlayer(),
    fetchImpl: fetchImpl as unknown as typeof fetch,
    createObjectUrl: () => `blob:${++n}`,
    revokeObjectUrl: () => undefined,
    ...overrides,
  });
  return { v, calls, fetchImpl };
}

describe('CloudVoice', () => {
  it('prefers the cloud only for languages the device cannot speak', () => {
    const { v } = voice();
    expect(v.prefersCloud('hi-IN')).toBe(false);
    expect(v.prefersCloud('ta-IN')).toBe(true);
    expect(voice({ baseUrl: null }).v.prefersCloud('ta-IN')).toBe(false);
    expect(voice({ isOnline: () => false }).v.prefersCloud('ta-IN')).toBe(false);
  });

  it('speaks every reply with the natural voice when preferred', () => {
    let natural = true;
    const { v } = voice({ preferNatural: () => natural });
    expect(v.prefersCloud('hi-IN')).toBe(true);
    natural = false;
    expect(v.prefersCloud('hi-IN')).toBe(false);
    expect(v.prefersCloud('ta-IN')).toBe(true);
    expect(
      voice({ preferNatural: () => true, hasConsent: () => false }).v.prefersCloud('hi-IN'),
    ).toBe(false);
  });

  it('caches alert clips in memory and the store, and reloads them', async () => {
    const store = new MemoryStore();
    const { v, calls } = voice({ store });
    await v.prewarm([{ text: 'Ruko! Baayein se car!', language: 'hi-IN' }]);
    expect(calls[0]).toEqual({
      url: '/api/tts',
      body: { text: 'Ruko! Baayein se car!', language: 'hi-IN' },
    });
    expect(v.cachedClip('Ruko! Baayein se car!', 'hi-IN')).toBe('blob:1');
    expect(store.map.size).toBe(1);

    const fresh = voice({ store }).v;
    expect(fresh.cachedClip('Ruko! Baayein se car!', 'hi-IN')).toBeNull();
    expect(await fresh.loadCache()).toBe(1);
    expect(fresh.cachedClip('Ruko! Baayein se car!', 'hi-IN')).not.toBeNull();
  });

  it('stops calling the server once it says TTS is not configured', async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(new Response('', { status: 503 })));
    const { v } = voice({ fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(await v.fetchClip('a b', 'ta-IN')).toBeNull();
    expect(v.prefersCloud('ta-IN')).toBe(false);
    await v.prewarm([{ text: 'x', language: 'ta-IN' }]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('sends no text to the server without cloud consent, but still plays cached clips', async () => {
    const store = new MemoryStore();
    const warm = voice({ store });
    await warm.v.prewarm([{ text: 'Ruko!', language: 'ta-IN' }]);

    let consent = false;
    const { v, fetchImpl } = voice({ store, hasConsent: () => consent });
    await v.loadCache();
    expect(v.cachedClip('Ruko!', 'ta-IN')).not.toBeNull();
    expect(v.prefersCloud('ta-IN')).toBe(false);
    expect(await v.fetchClip('mera chashma kahan hai', 'ta-IN')).toBeNull();
    await v.prewarm([{ text: 'Ruko! Car!', language: 'ta-IN' }]);
    v.rememberAlert('Ruko! Bus!', 'ta-IN');
    expect(fetchImpl).not.toHaveBeenCalled();

    consent = true;
    expect(v.prefersCloud('ta-IN')).toBe(true);
    expect(await v.fetchClip('a b', 'ta-IN')).not.toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

class FakeSynth {
  spoken: Array<{ text: string; onend: (() => void) | null }> = [];
  speak(u: { text: string; onend: (() => void) | null }): void {
    this.spoken.push(u);
  }
  cancel(): void {}
  getVoices(): SpeechSynthesisVoice[] {
    return [];
  }
}

function mutexWith(v: VoiceOutput) {
  const synth = new FakeSynth();
  const mutex = new AudioMutexEngine({
    synth: synth as unknown as SpeechSynthesis,
    createUtterance: (text) =>
      ({ text, onend: null, onerror: null }) as unknown as SpeechSynthesisUtterance,
    tone: null,
    voice: v,
  });
  return { synth, mutex };
}

function fakeVoice(over: Partial<VoiceOutput> = {}) {
  const releaseClip = vi.fn<(url: string) => void>();
  const rememberAlert = vi.fn<(text: string, language: LanguageTag) => void>();
  const player = new FakePlayer();
  const v: VoiceOutput = {
    player,
    prefersCloud: () => false,
    cachedClip: () => null,
    fetchClip: () => Promise.resolve(null),
    releaseClip,
    rememberAlert,
    ...over,
  };
  return Object.assign(v, { player, releaseSpy: releaseClip, rememberSpy: rememberAlert });
}

describe('AudioMutexEngine voice routing', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('plays a cached alert clip instantly instead of device speech', async () => {
    const v = fakeVoice({ cachedClip: () => 'blob:alert' });
    const { synth, mutex } = mutexWith(v);
    const done = mutex.playEmergency('Ruko! Car!', 'hi-IN');
    await Promise.resolve();
    await Promise.resolve();
    expect(v.player.played).toEqual(['blob:alert']);
    expect(synth.spoken).toHaveLength(0);
    v.player.end('COMPLETED');
    expect(await done).toBe('COMPLETED');
  });

  it('speaks an uncached alert on the device at once and caches it for next time', async () => {
    const v = fakeVoice();
    const { synth, mutex } = mutexWith(v);
    void mutex.playEmergency('Ruko! Bus!', 'gu-IN');
    await Promise.resolve();
    await Promise.resolve();
    expect(synth.spoken.map((u) => u.text)).toEqual(['Ruko! Bus!']);
    expect(v.rememberSpy).toHaveBeenCalledWith('Ruko! Bus!', 'gu-IN');
  });

  it('uses a cloud clip for replies in a language the device lacks', async () => {
    const v = fakeVoice({
      prefersCloud: () => true,
      fetchClip: () => Promise.resolve('blob:reply'),
    });
    const { synth, mutex } = mutexWith(v);
    const done = mutex.speak('நாற்காலி இடது', 'ta-IN');
    await vi.waitFor(() => {
      expect(v.player.played).toEqual(['blob:reply']);
    });
    v.player.end('COMPLETED');
    expect(await done).toBe('COMPLETED');
    expect(synth.spoken).toHaveLength(0);
    expect(v.releaseSpy).toHaveBeenCalledWith('blob:reply');
  });

  it('falls back to device speech when the cloud fails or the clip cannot play', async () => {
    const failing = fakeVoice({ prefersCloud: () => true });
    const a = mutexWith(failing);
    void a.mutex.speak('one two', 'ta-IN');
    await vi.waitFor(() => {
      expect(a.synth.spoken).toHaveLength(1);
    });

    const broken = fakeVoice({
      prefersCloud: () => true,
      fetchClip: () => Promise.resolve('blob:bad'),
    });
    const b = mutexWith(broken);
    void b.mutex.speak('three four', 'ta-IN');
    await vi.waitFor(() => {
      expect(broken.player.played).toHaveLength(1);
    });
    broken.player.end('FAILED');
    await vi.waitFor(() => {
      expect(b.synth.spoken.map((u) => u.text)).toEqual(['three four']);
    });
  });

  it('drops a cloud clip that arrives after barge-in', async () => {
    let resolveClip: (url: string) => void = () => undefined;
    const v = fakeVoice({
      prefersCloud: () => true,
      fetchClip: () =>
        new Promise<string>((r) => {
          resolveClip = r;
        }),
    });
    const { mutex } = mutexWith(v);
    const done = mutex.speak('one two', 'ta-IN');
    expect(mutex.bargeIn()).toBe(true);
    resolveClip('blob:late');
    expect(await done).toBe('INTERRUPTED');
    expect(v.player.played).toHaveLength(0);
    expect(v.releaseSpy).toHaveBeenCalledWith('blob:late');
  });
});
