import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MediaSessionTrigger,
  createSilentWav,
  type MediaSessionLike,
  type SilentAudioLike,
  type TriggerAction,
} from './mediaSessionTrigger';

class FakeSession implements MediaSessionLike {
  handlers = new Map<TriggerAction, () => void>();
  playbackState: 'none' | 'paused' | 'playing' = 'none';
  metadata: unknown = null;
  unsupported = new Set<TriggerAction>();
  setActionHandler(action: TriggerAction, handler: (() => void) | null): void {
    if (this.unsupported.has(action)) throw new TypeError(`unsupported ${action}`);
    if (handler) this.handlers.set(action, handler);
    else this.handlers.delete(action);
  }
  fire(action: TriggerAction): void {
    const handler = this.handlers.get(action);
    if (!handler) throw new Error(`no handler for ${action}`);
    handler();
  }
}

class FakeAudio implements SilentAudioLike {
  loop = false;
  src = '';
  plays = 0;
  paused = true;
  rejectPlay = false;
  play(): Promise<void> {
    this.plays++;
    if (this.rejectPlay) return Promise.reject(new Error('NotAllowedError'));
    this.paused = false;
    return Promise.resolve();
  }
  pause(): void {
    this.paused = true;
  }
  removeAttribute(name: string): void {
    if (name === 'src') this.src = '';
  }
}

describe('MediaSessionTrigger', () => {
  let session: FakeSession;
  let audio: FakeAudio;
  let clock: number;
  let ask: ReturnType<typeof vi.fn<() => void>>;
  let revoke: ReturnType<typeof vi.fn<() => void>>;
  let trigger: MediaSessionTrigger;

  beforeEach(() => {
    session = new FakeSession();
    audio = new FakeAudio();
    clock = 0;
    ask = vi.fn<() => void>();
    revoke = vi.fn<() => void>();
    trigger = new MediaSessionTrigger({
      ask,
      mediaSession: session,
      createAudio: () => audio,
      createAudioSrc: () => ({ url: 'blob:silent', revoke }),
      createMetadata: () => ({ title: 'Drishti-Vani' }),
      now: () => clock,
    });
  });

  it('starts a looping silent clip and owns the session', async () => {
    await expect(trigger.start()).resolves.toBe(true);
    expect(audio.loop).toBe(true);
    expect(audio.src).toBe('blob:silent');
    expect(audio.paused).toBe(false);
    expect(session.playbackState).toBe('playing');
    expect(session.metadata).toEqual({ title: 'Drishti-Vani' });
    expect([...session.handlers.keys()].sort()).toEqual(['nexttrack', 'pause', 'play']);
    expect(trigger.isActive()).toBe(true);
  });

  it.each<TriggerAction>(['play', 'pause', 'nexttrack'])('%s calls ask()', async (action) => {
    await trigger.start();
    session.fire(action);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('treats a pause+play burst from one tap as a single ask', async () => {
    await trigger.start();
    session.fire('pause');
    clock += 120;
    session.fire('play');
    expect(ask).toHaveBeenCalledTimes(1);
    clock += 900;
    session.fire('nexttrack');
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('keeps playing after a pause action so the session stays active', async () => {
    await trigger.start();
    audio.pause();
    session.playbackState = 'paused';
    session.fire('pause');
    expect(audio.paused).toBe(false);
    expect(session.playbackState).toBe('playing');
  });

  it('resolves false and cleans up when autoplay is refused', async () => {
    audio.rejectPlay = true;
    await expect(trigger.start()).resolves.toBe(false);
    expect(session.handlers.size).toBe(0);
    expect(revoke).toHaveBeenCalledOnce();
    expect(trigger.isActive()).toBe(false);
  });

  it('resolves false without a Media Session', async () => {
    const t = new MediaSessionTrigger({ ask, mediaSession: null, createAudio: () => audio });
    await expect(t.start()).resolves.toBe(false);
    expect(audio.plays).toBe(0);
  });

  it('survives browsers that reject some actions', async () => {
    session.unsupported.add('nexttrack');
    await expect(trigger.start()).resolves.toBe(true);
    session.fire('play');
    expect(ask).toHaveBeenCalledOnce();
    expect(() => {
      trigger.stop();
    }).not.toThrow();
  });

  it('stop() removes handlers, stops audio and revokes the clip', async () => {
    await trigger.start();
    trigger.stop();
    expect(session.handlers.size).toBe(0);
    expect(session.playbackState).toBe('none');
    expect(audio.paused).toBe(true);
    expect(audio.src).toBe('');
    expect(revoke).toHaveBeenCalledOnce();
    trigger.stop();
    expect(revoke).toHaveBeenCalledOnce();
  });

  it('start() is idempotent', async () => {
    await trigger.start();
    await expect(trigger.start()).resolves.toBe(true);
    expect(audio.plays).toBe(1);
  });
});

describe('createSilentWav', () => {
  it('writes a valid 8-bit mono PCM header and silent samples', () => {
    const wav = createSilentWav(1000, 8000);
    const view = new DataView(wav.buffer);
    const text = (offset: number, length: number): string =>
      String.fromCharCode(...wav.subarray(offset, offset + length));
    expect(text(0, 4)).toBe('RIFF');
    expect(text(8, 4)).toBe('WAVE');
    expect(text(36, 4)).toBe('data');
    expect(view.getUint32(24, true)).toBe(8000);
    expect(view.getUint16(34, true)).toBe(8);
    expect(view.getUint32(40, true)).toBe(8000);
    expect(wav.length).toBe(44 + 8000);
    expect(view.getUint32(4, true)).toBe(wav.length - 8);
    expect(wav.subarray(44).every((b) => b === 128)).toBe(true);
  });

  it('defaults to a clip long enough for Chrome media controls (>= 5 s)', () => {
    const wav = createSilentWav();
    const view = new DataView(wav.buffer);
    expect(view.getUint32(40, true) / view.getUint32(24, true)).toBeGreaterThanOrEqual(5);
  });
});
