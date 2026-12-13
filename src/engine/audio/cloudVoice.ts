import type { LanguageTag } from '../../contracts';

/**
 * Natural Indian-language voices (Sarvam, through the server's POST /api/tts), with a
 * device-side clip cache so hazard alerts never wait on the network.
 *
 * Policy, applied by the audio mutex:
 *  - Hazard alerts: a cached clip plays instantly; otherwise the device voice speaks at once
 *    and the clip is fetched in the background for next time (`rememberAlert`).
 *  - Replies: Sarvam when the user picked the natural voice, or when the device has no voice
 *    for the language (common for Gujarati, Tamil, Bengali… on budget phones). The device
 *    voice is the fallback when Sarvam fails or does not answer in time.
 *
 * Privacy: only alert clips ("Car aage, ruko") are stored, and they hold no scene detail.
 * Reply audio lives in memory for one playback and is never persisted.
 */

export type ClipOutcome = 'COMPLETED' | 'FAILED' | 'STOPPED';

export interface ClipPlayer {
  play(url: string): Promise<ClipOutcome>;
  stop(): void;
}

/** What the audio mutex needs from a voice provider (fakeable in tests). */
export interface VoiceOutput {
  readonly player: ClipPlayer;
  /** Replies should try the cloud voice for this language (no device voice, online, keyed). */
  prefersCloud(language: LanguageTag): boolean;
  /** An already-cached clip URL for this exact text, synchronously; null when none. */
  cachedClip(text: string, language: LanguageTag): string | null;
  /** Synthesizes a one-off reply clip; null on any failure or timeout. Caller revokes it. */
  fetchClip(text: string, language: LanguageTag): Promise<string | null>;
  /** Releases a URL returned by `fetchClip`. */
  releaseClip(url: string): void;
  /** Fetches and stores an alert clip in the background, if not already cached. */
  rememberAlert(text: string, language: LanguageTag): void;
}

/** Persistent clip storage (Cache Storage in browsers). */
export interface ClipStore {
  keys(): Promise<string[]>;
  get(key: string): Promise<Blob | null>;
  put(key: string, clip: Blob): Promise<void>;
}

export interface CloudVoiceOptions {
  /** Proxy base URL ('' = same origin); null disables cloud voices entirely. */
  baseUrl: string | null;
  getDeviceId: () => string;
  /** The device has a speech-synthesis voice for this language. */
  hasLocalVoice: (language: LanguageTag) => boolean;
  store?: ClipStore | null;
  player?: ClipPlayer;
  fetchImpl?: typeof fetch;
  isOnline?: () => boolean;
  /**
   * The user agreed to cloud processing. Text goes to the TTS proxy only while this is true;
   * omitted means allowed (tests, tooling). Clips already cached still play.
   */
  hasConsent?: () => boolean;
  /** Speak every reply with the cloud voice when available, not only unsupported languages. */
  preferNatural?: () => boolean;
  /** Reply synthesis budget before falling back to the device voice. */
  replyTimeoutMs?: number;
  createObjectUrl?: (blob: Blob) => string;
  revokeObjectUrl?: (url: string) => void;
}

export const TTS_PATH = '/api/tts';
const CLIP_CACHE_NAME = 'dv-alert-clips-v1';
/**
 * Bulbul took 1.2-3.7 s per reply in measurements on 2026-12-13, so a shorter budget sends
 * most replies to the robotic device voice. The proxy itself gives up at 5 s.
 */
const DEFAULT_REPLY_TIMEOUT_MS = 5500;
const ALERT_TIMEOUT_MS = 8000;

function clipKey(text: string, language: LanguageTag): string {
  return `${language}|${text.trim()}`;
}

/** Cache Storage keyed by a synthetic same-origin URL per clip. */
export function createCacheStorageClipStore(): ClipStore | null {
  if (typeof caches === 'undefined') return null;
  const prefix = '/__dv-alert-clip/';
  const toUrl = (key: string): string => `${prefix}${encodeURIComponent(key)}`;
  return {
    async keys() {
      const cache = await caches.open(CLIP_CACHE_NAME);
      const requests = await cache.keys();
      return requests
        .map((r) => new URL(r.url).pathname)
        .filter((p) => p.startsWith(prefix))
        .map((p) => decodeURIComponent(p.slice(prefix.length)));
    },
    async get(key) {
      const cache = await caches.open(CLIP_CACHE_NAME);
      const res = await cache.match(toUrl(key));
      return res ? res.blob() : null;
    },
    async put(key, clip) {
      const cache = await caches.open(CLIP_CACHE_NAME);
      await cache.put(toUrl(key), new Response(clip, { headers: { 'Content-Type': clip.type } }));
    },
  };
}

/** Plays clips through one reusable <audio> element. */
export class AudioElementPlayer implements ClipPlayer {
  private audio: HTMLAudioElement | null = null;
  private finish: ((outcome: ClipOutcome) => void) | null = null;

  play(url: string): Promise<ClipOutcome> {
    this.stop();
    if (typeof Audio === 'undefined') return Promise.resolve('FAILED');
    const audio = (this.audio ??= new Audio());
    return new Promise<ClipOutcome>((resolve) => {
      const done = (outcome: ClipOutcome): void => {
        if (this.finish !== done) return;
        this.finish = null;
        audio.onended = null;
        audio.onerror = null;
        resolve(outcome);
      };
      this.finish = done;
      audio.onended = () => {
        done('COMPLETED');
      };
      audio.onerror = () => {
        done('FAILED');
      };
      audio.src = url;
      audio.play().catch(() => {
        done('FAILED');
      });
    });
  }

  stop(): void {
    const finish = this.finish;
    if (this.audio) this.audio.pause();
    finish?.('STOPPED');
  }
}

export class CloudVoice implements VoiceOutput {
  readonly player: ClipPlayer;
  private readonly endpoint: string | null;
  private readonly opts: CloudVoiceOptions;
  private readonly fetchImpl: typeof fetch;
  private readonly createUrl: (blob: Blob) => string;
  private readonly revokeUrl: (url: string) => void;
  /** Alert clips ready to play: key → object URL. */
  private readonly clips = new Map<string, string>();
  private readonly pending = new Set<string>();
  /** False after the server says TTS is not configured; stops further attempts. */
  private available: boolean;

  constructor(options: CloudVoiceOptions) {
    this.opts = options;
    this.endpoint =
      options.baseUrl === null ? null : `${options.baseUrl.trim().replace(/\/+$/u, '')}${TTS_PATH}`;
    this.available = this.endpoint !== null;
    this.player = options.player ?? new AudioElementPlayer();
    this.fetchImpl = options.fetchImpl ?? ((...args) => fetch(...args));
    this.createUrl = options.createObjectUrl ?? ((blob) => URL.createObjectURL(blob));
    this.revokeUrl =
      options.revokeObjectUrl ??
      ((url) => {
        URL.revokeObjectURL(url);
      });
  }

  /** Loads stored alert clips into memory so `cachedClip` can answer synchronously. */
  async loadCache(): Promise<number> {
    const store = this.opts.store;
    if (!store) return 0;
    try {
      const keys = await store.keys();
      for (const key of keys) {
        if (this.clips.has(key)) continue;
        const blob = await store.get(key);
        if (blob) this.clips.set(key, this.createUrl(blob));
      }
    } catch {
      // Storage unavailable (private mode): alerts use the device voice.
    }
    return this.clips.size;
  }

  /** Background pre-synthesis of likely alerts (e.g. common vehicles × directions). */
  async prewarm(phrases: ReadonlyArray<{ text: string; language: LanguageTag }>): Promise<void> {
    for (const { text, language } of phrases) {
      if (!this.canFetch()) return;
      await this.storeAlert(text, language);
    }
  }

  prefersCloud(language: LanguageTag): boolean {
    if (!this.canFetch()) return false;
    return (this.opts.preferNatural?.() ?? false) || !this.opts.hasLocalVoice(language);
  }

  cachedClip(text: string, language: LanguageTag): string | null {
    return this.clips.get(clipKey(text, language)) ?? null;
  }

  async fetchClip(text: string, language: LanguageTag): Promise<string | null> {
    const blob = await this.synthesize(
      text,
      language,
      this.opts.replyTimeoutMs ?? DEFAULT_REPLY_TIMEOUT_MS,
    );
    return blob ? this.createUrl(blob) : null;
  }

  releaseClip(url: string): void {
    this.revokeUrl(url);
  }

  rememberAlert(text: string, language: LanguageTag): void {
    void this.storeAlert(text, language);
  }

  private canFetch(): boolean {
    return this.available && (this.opts.isOnline?.() ?? true) && (this.opts.hasConsent?.() ?? true);
  }

  private async storeAlert(text: string, language: LanguageTag): Promise<void> {
    const key = clipKey(text, language);
    if (this.clips.has(key) || this.pending.has(key) || !this.canFetch()) return;
    this.pending.add(key);
    try {
      const blob = await this.synthesize(text, language, ALERT_TIMEOUT_MS);
      if (!blob) return;
      this.clips.set(key, this.createUrl(blob));
      await this.opts.store?.put(key, blob).catch(() => undefined);
    } finally {
      this.pending.delete(key);
    }
  }

  private async synthesize(
    text: string,
    language: LanguageTag,
    timeoutMs: number,
  ): Promise<Blob | null> {
    if (!this.endpoint || !this.canFetch()) return null;
    try {
      const res = await this.fetchImpl(this.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Device-Id': this.opts.getDeviceId() },
        body: JSON.stringify({ text: text.trim(), language }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status === 503 || res.status === 404) {
        this.available = false; // no Sarvam key or no proxy: stop asking
        return null;
      }
      if (!res.ok) return null;
      const blob = await res.blob();
      return blob.size > 0 ? blob : null;
    } catch {
      return null;
    }
  }
}
