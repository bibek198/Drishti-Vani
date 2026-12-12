import { describe, expect, it, vi } from 'vitest';
import {
  resumePerception,
  ScreenWakeLock,
  type VisibilityDocumentLike,
  type WakeLockApiLike,
  type WakeLockSentinelLike,
} from './wakeLock';

class FakeSentinel implements WakeLockSentinelLike {
  released = false;
  private listeners: Array<() => void> = [];
  addEventListener(_type: 'release', listener: () => void): void {
    this.listeners.push(listener);
  }
  release(): Promise<void> {
    this.released = true;
    this.listeners.forEach((l) => {
      l();
    });
    return Promise.resolve();
  }
}

class FakeWakeLock implements WakeLockApiLike {
  requests = 0;
  fail = false;
  last: FakeSentinel | null = null;
  request(): Promise<WakeLockSentinelLike> {
    this.requests++;
    if (this.fail) return Promise.reject(new DOMException('hidden', 'NotAllowedError'));
    this.last = new FakeSentinel();
    return Promise.resolve(this.last);
  }
}

class FakeDocument implements VisibilityDocumentLike {
  visibilityState: DocumentVisibilityState = 'visible';
  listeners = new Set<() => void>();
  addEventListener(_type: 'visibilitychange', listener: () => void): void {
    this.listeners.add(listener);
  }
  removeEventListener(_type: 'visibilitychange', listener: () => void): void {
    this.listeners.delete(listener);
  }
  setVisibility(state: DocumentVisibilityState): void {
    this.visibilityState = state;
    this.listeners.forEach((l) => {
      l();
    });
  }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup() {
  const api = new FakeWakeLock();
  const doc = new FakeDocument();
  const onResume = vi.fn();
  const changes: boolean[] = [];
  const lock = new ScreenWakeLock({
    wakeLock: api,
    document: doc,
    onResume,
    onChange: (held) => changes.push(held),
  });
  return { api, doc, onResume, changes, lock };
}

describe('ScreenWakeLock', () => {
  it('acquires a screen lock on enable', async () => {
    const { api, lock, changes } = setup();
    await expect(lock.enable()).resolves.toBe(true);
    expect(lock.isHeld()).toBe(true);
    expect(api.requests).toBe(1);
    expect(changes).toEqual([true]);
  });

  it('does not double-request while held or while a request is pending', async () => {
    const { api, lock } = setup();
    await Promise.all([lock.enable(), lock.acquire(), lock.acquire()]);
    await lock.acquire();
    expect(api.requests).toBe(1);
  });

  it('re-acquires after the browser releases it on hide, and runs onResume when visible', async () => {
    const { api, doc, lock, onResume, changes } = setup();
    await lock.enable();
    doc.setVisibility('hidden');
    void api.last?.release(); // the browser drops the lock when the page is hidden
    expect(lock.isHeld()).toBe(false);
    expect(onResume).not.toHaveBeenCalled();

    doc.setVisibility('visible');
    await flush();
    expect(api.requests).toBe(2);
    expect(lock.isHeld()).toBe(true);
    expect(onResume).toHaveBeenCalledTimes(1);
    expect(changes).toEqual([true, false, true]);
  });

  it('does not request while hidden', async () => {
    const { api, doc, lock } = setup();
    doc.visibilityState = 'hidden';
    await expect(lock.enable()).resolves.toBe(false);
    expect(api.requests).toBe(0);
  });

  it('swallows request failures (NotAllowedError) and retries on the next visible event', async () => {
    const { api, doc, lock } = setup();
    api.fail = true;
    await expect(lock.enable()).resolves.toBe(false);
    api.fail = false;
    doc.setVisibility('visible');
    await flush();
    expect(lock.isHeld()).toBe(true);
  });

  it('releases the lock and stops listening on disable', async () => {
    const { api, doc, lock, onResume } = setup();
    await lock.enable();
    await lock.disable();
    expect(api.last?.released).toBe(true);
    expect(doc.listeners.size).toBe(0);
    doc.setVisibility('visible');
    await flush();
    expect(onResume).not.toHaveBeenCalled();
  });

  it('is a safe no-op where the Wake Lock API is missing', async () => {
    const lock = new ScreenWakeLock({ wakeLock: null, document: new FakeDocument() });
    expect(lock.isSupported()).toBe(false);
    await expect(lock.enable()).resolves.toBe(false);
  });
});

describe('resumePerception', () => {
  function steps(cameraLive: boolean) {
    const order: string[] = [];
    return {
      order,
      steps: {
        ensureCameraPlaying: () => {
          order.push('check');
          return Promise.resolve(cameraLive);
        },
        restartCamera: () => {
          order.push('restartCamera');
          return Promise.resolve();
        },
        resumeAudio: () => {
          order.push('audio');
        },
        restartSentinel: () => {
          order.push('sentinel');
        },
      },
    };
  }

  it('keeps a live camera and re-arms audio and the sentinel', async () => {
    const { order, steps: s } = steps(true);
    await expect(resumePerception(s)).resolves.toEqual({
      cameraRestarted: false,
      cameraFailed: false,
    });
    expect(order).toEqual(['check', 'audio', 'sentinel']);
  });

  it('restarts a dead camera track before restarting the sentinel', async () => {
    const { order, steps: s } = steps(false);
    await expect(resumePerception(s)).resolves.toMatchObject({ cameraRestarted: true });
    expect(order).toEqual(['check', 'restartCamera', 'audio', 'sentinel']);
  });

  it('still resumes audio and the sentinel if the camera restart fails', async () => {
    const { order, steps: s } = steps(false);
    s.restartCamera = () => Promise.reject(new Error('NotReadableError'));
    const original = console.error;
    console.error = () => undefined;
    try {
      await expect(resumePerception(s)).resolves.toEqual({
        cameraRestarted: false,
        cameraFailed: true,
      });
    } finally {
      console.error = original;
    }
    expect(order).toEqual(['check', 'audio', 'sentinel']);
  });
});
