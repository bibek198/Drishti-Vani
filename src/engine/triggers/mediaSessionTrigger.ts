/**
 * Web fallback for hands-free Ask (spec §2.4). Web pages never receive the hardware volume
 * keys, but earbud / headset buttons and lock-screen media controls reach the page through the
 * Media Session API once the page is the active media session. Each play, pause or nexttrack
 * action calls the injected ask() callback.
 *
 * Earbuds usually send play/pause for a single tap and nexttrack for a double tap, and some send
 * pause+play for one tap, so actions closer together than `debounceMs` count as one Ask.
 *
 * To own the media session, the page must be playing audio: a silent looping clip keeps it so.
 * start() must be called from a user gesture (autoplay policy). The clip is about 6 s long,
 * because Chrome on Android shows media controls only for media of 5 s or more.
 */

export type TriggerAction = 'play' | 'pause' | 'nexttrack';

/** The subset of navigator.mediaSession this trigger uses (injectable for tests). */
export interface MediaSessionLike {
  setActionHandler(action: TriggerAction, handler: (() => void) | null): void;
  playbackState: 'none' | 'paused' | 'playing';
  metadata: unknown;
}

/** The subset of HTMLAudioElement this trigger uses. */
export interface SilentAudioLike {
  loop: boolean;
  src: string;
  play(): Promise<void>;
  pause(): void;
  removeAttribute(name: string): void;
}

export interface MediaSessionTriggerOptions {
  /** Readies Wispr Flow (runtime.ask()): focus, earcon, spoken cue. */
  ask: () => void;
  /** Defaults to navigator.mediaSession when available. */
  mediaSession?: MediaSessionLike | null;
  /** Defaults to `new Audio()`. */
  createAudio?: () => SilentAudioLike;
  /** Defaults to a Blob URL of a silent WAV made by createSilentWav(). */
  createAudioSrc?: () => { url: string; revoke: () => void };
  /** Builds the lock-screen metadata; defaults to `new MediaMetadata(...)` when available. */
  createMetadata?: () => unknown;
  /** Actions closer together than this are one Ask. Default 800 ms. */
  debounceMs?: number;
  /** Injectable clock. Default performance.now / Date.now. */
  now?: () => number;
}

export const TRIGGER_ACTIONS: readonly TriggerAction[] = ['play', 'pause', 'nexttrack'];

const DEFAULT_DEBOUNCE_MS = 800;

/**
 * An 8-bit mono PCM WAV of digital silence (sample value 128). 6 s at 8 kHz is about 48 KB.
 */
export function createSilentWav(durationMs = 6000, sampleRate = 8000): Uint8Array<ArrayBuffer> {
  const samples = Math.max(1, Math.round((durationMs / 1000) * sampleRate));
  const bytes = new Uint8Array(new ArrayBuffer(44 + samples));
  const view = new DataView(bytes.buffer);
  const ascii = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + samples, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate, true); // byte rate = rate * channels * bytesPerSample
  view.setUint16(32, 1, true); // block align
  view.setUint16(34, 8, true); // bits per sample
  ascii(36, 'data');
  view.setUint32(40, samples, true);
  bytes.fill(128, 44);
  return bytes;
}

function defaultMediaSession(): MediaSessionLike | null {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return null;
  return navigator.mediaSession;
}

function defaultAudioSrc(): { url: string; revoke: () => void } {
  const blob = new Blob([createSilentWav()], { type: 'audio/wav' });
  const url = URL.createObjectURL(blob);
  return {
    url,
    revoke: () => {
      URL.revokeObjectURL(url);
    },
  };
}

function defaultMetadata(): unknown {
  if (typeof MediaMetadata === 'undefined') return null;
  return new MediaMetadata({
    title: 'Drishti-Vani',
    artist: 'Press the earbud button to ask',
  });
}

export class MediaSessionTrigger {
  private readonly ask: () => void;
  private readonly session: MediaSessionLike | null;
  private readonly createAudio: () => SilentAudioLike;
  private readonly createAudioSrc: () => { url: string; revoke: () => void };
  private readonly createMetadata: () => unknown;
  private readonly debounceMs: number;
  private readonly now: () => number;

  private audio: SilentAudioLike | null = null;
  private revokeSrc: (() => void) | null = null;
  private lastAskAt = Number.NEGATIVE_INFINITY;
  private active = false;

  constructor(options: MediaSessionTriggerOptions) {
    this.ask = options.ask;
    this.session =
      options.mediaSession === undefined ? defaultMediaSession() : options.mediaSession;
    this.createAudio = options.createAudio ?? ((): SilentAudioLike => new Audio());
    this.createAudioSrc = options.createAudioSrc ?? defaultAudioSrc;
    this.createMetadata = options.createMetadata ?? defaultMetadata;
    this.debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
    this.now =
      options.now ??
      ((): number => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
  }

  /** True when the browser exposes the Media Session API. */
  static isSupported(): boolean {
    return defaultMediaSession() !== null;
  }

  isActive(): boolean {
    return this.active;
  }

  /**
   * Starts the silent loop and registers the handlers. Call from a user gesture.
   * Resolves false if Media Session is missing or the browser refused to play.
   */
  async start(): Promise<boolean> {
    if (this.active) return true;
    const session = this.session;
    if (!session) return false;

    const audio = this.createAudio();
    const src = this.createAudioSrc();
    audio.loop = true;
    audio.src = src.url;
    this.audio = audio;
    this.revokeSrc = src.revoke;
    try {
      await audio.play();
    } catch {
      this.releaseAudio();
      return false;
    }
    // stop() may have run while play() was pending.
    if (this.audio !== audio) return false;

    for (const action of TRIGGER_ACTIONS) {
      try {
        session.setActionHandler(action, () => {
          this.onAction();
        });
      } catch {
        // Older browsers throw for actions they do not support; the others still work.
      }
    }
    session.metadata = this.createMetadata();
    session.playbackState = 'playing';
    this.active = true;
    return true;
  }

  /** Removes the handlers and stops the silent loop. Safe to call more than once. */
  stop(): void {
    const session = this.session;
    if (session && this.active) {
      for (const action of TRIGGER_ACTIONS) {
        try {
          session.setActionHandler(action, null);
        } catch {
          // Unsupported action: nothing was registered.
        }
      }
      session.playbackState = 'none';
      session.metadata = null;
    }
    this.active = false;
    this.releaseAudio();
  }

  private onAction(): void {
    // A pause action pauses our element on some browsers; resume so the session stays ours.
    this.keepPlaying();
    const t = this.now();
    if (t - this.lastAskAt < this.debounceMs) return;
    this.lastAskAt = t;
    this.ask();
  }

  private keepPlaying(): void {
    if (this.session) this.session.playbackState = 'playing';
    this.audio?.play().catch(() => {
      // Autoplay refused outside a gesture: the next trigger will try again.
    });
  }

  private releaseAudio(): void {
    if (this.audio) {
      this.audio.pause();
      this.audio.removeAttribute('src');
      this.audio = null;
    }
    this.revokeSrc?.();
    this.revokeSrc = null;
  }
}
