import { DRISHTI_CONFIG } from '../../config/constants';
import type { AudioMutexState, HazardTier, LanguageTag, PlaybackType } from '../../contracts';
import { enforceWordLimit } from './brevity';
import type { VoiceOutput } from './cloudVoice';
import { earconFor, type ToneGeneratorLike } from './toneGenerator';

/** Anything that can be told to stop and restart listening (the speech ingestion bridge). */
export interface MicrophoneController {
  pause(): void;
  resume(): void;
}

export type SpeechPriority = 'NORMAL' | 'EMERGENCY';

export type SpeakOutcome =
  /** Playback finished; mic re-arms after the settle delay. */
  | 'COMPLETED'
  /** Pre-empted by a newer utterance, emergency, barge-in or cancelAll(). */
  | 'INTERRUPTED'
  /** Refused: empty text, or a normal reply attempted during an emergency. */
  | 'REJECTED'
  /** No speech synthesis available on this device. */
  | 'UNAVAILABLE';

/** Hazard earcon parameters for `playEmergency`. */
export interface EmergencyPlaybackOptions {
  /** DANGER: double ~1 kHz tone. CAUTION: single soft tone. Default DANGER. */
  tier?: HazardTier;
  /** Stereo pan toward the hazard side, -1 (left) … +1 (right). Default 0. */
  pan?: number;
}

export interface AudioMutexEngineOptions {
  synth?: SpeechSynthesis | null;
  createUtterance?: (text: string) => SpeechSynthesisUtterance;
  tone?: ToneGeneratorLike | null;
  /** Optional natural voices and cached alert clips (see cloudVoice.ts). */
  voice?: VoiceOutput | null;
  rearmDelayMs?: number;
  speechRate?: number;
  now?: () => number;
}

type StateListener = (state: Readonly<AudioMutexState>) => void;

/** Upper bound for one utterance in case the browser never fires onend (Chrome quirk). */
function estimateMaxUtteranceMs(text: string): number {
  const words = text.split(/\s+/u).length;
  return 2000 + words * 600;
}

function defaultSynth(): SpeechSynthesis | null {
  return typeof speechSynthesis === 'undefined' ? null : speechSynthesis;
}

function defaultCreateUtterance(text: string): SpeechSynthesisUtterance {
  return new SpeechSynthesisUtterance(text);
}

/**
 * Acoustic mutex: the single owner of all audio output.
 *
 * Invariants:
 *  - The microphone is paused synchronously before any sound starts.
 *  - `speechSynthesis.cancel()` and tone stop run before every new playback (no overlap).
 *  - The mic re-arms only after playback ends + an 85 ms settle delay.
 *  - Each playback gets a generation number; callbacks from stale playbacks are ignored,
 *    so a cancelled utterance's late `onend` can never release a newer lock.
 *  - Emergency playback cannot be pre-empted by normal replies or barge-in.
 */
export class AudioMutexEngine {
  private readonly synth: SpeechSynthesis | null;
  private readonly createUtterance: (text: string) => SpeechSynthesisUtterance;
  private readonly tone: ToneGeneratorLike | null;
  private voice: VoiceOutput | null;
  private readonly speechRate: number;
  private readonly now: () => number;

  private mic: MicrophoneController | null = null;
  private generation = 0;
  private activePriority: SpeechPriority | null = null;
  private pendingFinish: ((outcome: SpeakOutcome) => void) | null = null;
  private safetyTimer: number | null = null;
  private spokenMsTotal = 0;
  private readonly listeners = new Set<StateListener>();
  private state: AudioMutexState;

  constructor(options: AudioMutexEngineOptions = {}) {
    this.synth = options.synth === undefined ? defaultSynth() : options.synth;
    this.createUtterance = options.createUtterance ?? defaultCreateUtterance;
    this.tone = options.tone ?? null;
    this.voice = options.voice ?? null;
    this.speechRate = options.speechRate ?? 1.05;
    this.now = options.now ?? (() => Date.now());
    this.state = {
      isMutedForOutput: false,
      playbackType: 'IDLE',
      playbackStartTimestamp: null,
      rearmTimerId: null,
      configuredRearmDelayMs:
        options.rearmDelayMs ?? DRISHTI_CONFIG.AUDIO.POST_SPEECH_REARM_DELAY_MS,
    };
  }

  attachMicrophone(mic: MicrophoneController | null): void {
    this.mic = mic;
  }

  /** Plugs in (or removes) natural voices and the alert clip cache. */
  setVoice(voice: VoiceOutput | null): void {
    this.voice = voice;
  }

  subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getState(): Readonly<AudioMutexState> {
    return this.state;
  }

  isLocked(): boolean {
    return this.state.isMutedForOutput;
  }

  isEmergencyActive(): boolean {
    return this.activePriority === 'EMERGENCY';
  }

  /** Total audible output this session, for the ear-time budget. */
  getTotalSpokenSeconds(): number {
    return this.spokenMsTotal / 1000;
  }

  /** Speak a reply. Capped at 20 words (6 for emergency priority). */
  speak(
    text: string,
    language: LanguageTag,
    priority: SpeechPriority = 'NORMAL',
  ): Promise<SpeakOutcome> {
    if (priority === 'NORMAL' && this.activePriority === 'EMERGENCY') {
      return Promise.resolve('REJECTED');
    }
    const maxWords =
      priority === 'EMERGENCY'
        ? DRISHTI_CONFIG.EMERGENCY.MAX_ALERT_WORDS
        : DRISHTI_CONFIG.AUDIO.MAX_RESPONSE_WORDS;
    const capped = enforceWordLimit(text, maxWords);
    if (capped === '') return Promise.resolve('REJECTED');

    const gen = this.acquire('SYNTHESIS_TTS', priority);
    return this.runUtterance(capped, language, gen);
  }

  /**
   * Hazard override: a tier earcon panned to the hazard side, then a ≤ 5-word alert.
   * Pre-empts everything (DANGER and CAUTION both outrank normal replies).
   */
  async playEmergency(
    alertText: string,
    language: LanguageTag,
    options: EmergencyPlaybackOptions = {},
  ): Promise<SpeakOutcome> {
    const capped = enforceWordLimit(alertText, DRISHTI_CONFIG.EMERGENCY.MAX_ALERT_WORDS);
    const gen = this.acquire('EMERGENCY_TONE', 'EMERGENCY');
    if (this.tone) {
      try {
        await this.tone.play(earconFor(options.tier ?? 'DANGER', options.pan ?? 0));
      } catch (error) {
        console.error('[AudioMutex] tone playback failed:', error);
      }
    }
    if (gen !== this.generation) return 'INTERRUPTED';
    if (capped === '') {
      this.release(gen);
      return 'COMPLETED';
    }
    this.setState({ playbackType: 'SYNTHESIS_TTS' });
    return this.runUtterance(capped, language, gen);
  }

  /**
   * User spoke while a normal reply was playing: flush output immediately so the new
   * utterance takes priority. Returns false if nothing was interrupted (or emergency).
   */
  bargeIn(): boolean {
    if (!this.state.isMutedForOutput || this.activePriority === 'EMERGENCY') return false;
    if (this.state.playbackType === 'IDLE') return false; // already in settle window
    const gen = ++this.generation;
    this.hardStopOutput();
    this.release(gen);
    return true;
  }

  /** Stop everything (including emergency) and re-arm. Used on teardown / privacy reset. */
  cancelAll(): void {
    if (!this.state.isMutedForOutput) return;
    const gen = ++this.generation;
    this.hardStopOutput();
    this.release(gen);
  }

  dispose(): void {
    this.generation++;
    this.hardStopOutput();
    this.clearRearmTimer();
    this.listeners.clear();
    this.mic = null;
  }

  // ───────────────────────────── internals ─────────────────────────────

  private acquire(playbackType: PlaybackType, priority: SpeechPriority): number {
    const gen = ++this.generation;
    this.hardStopOutput();
    this.clearRearmTimer();
    this.mic?.pause();
    this.activePriority = priority;
    this.setState({
      isMutedForOutput: true,
      playbackType,
      playbackStartTimestamp: this.now(),
      rearmTimerId: null,
    });
    return gen;
  }

  /**
   * Routes one utterance: a cached alert clip (instant), a cloud reply clip (the natural voice,
   * or any language the device cannot speak), or device speech synthesis. Alerts never wait on
   * the network; an uncached alert is spoken by the device and cached for next time.
   */
  private runUtterance(text: string, language: LanguageTag, gen: number): Promise<SpeakOutcome> {
    const voice = this.voice;
    if (voice) {
      if (this.activePriority === 'EMERGENCY') {
        const url = voice.cachedClip(text, language);
        if (url) return this.runClip(url, text, language, gen, null);
        voice.rememberAlert(text, language);
      } else if (voice.prefersCloud(language)) {
        return voice.fetchClip(text, language).then((url) => {
          if (gen !== this.generation) {
            if (url) voice.releaseClip(url);
            return 'INTERRUPTED';
          }
          return url
            ? this.runClip(url, text, language, gen, () => {
                voice.releaseClip(url);
              })
            : this.runSynth(text, language, gen);
        });
      }
    }
    return this.runSynth(text, language, gen);
  }

  /** Plays a synthesized clip; falls back to device speech if the clip cannot play. */
  private runClip(
    url: string,
    text: string,
    language: LanguageTag,
    gen: number,
    cleanup: (() => void) | null,
  ): Promise<SpeakOutcome> {
    const player = this.voice?.player;
    if (!player) {
      cleanup?.();
      return this.runSynth(text, language, gen);
    }
    return new Promise<SpeakOutcome>((resolve) => {
      let settled = false;
      const finish = (outcome: SpeakOutcome): void => {
        if (settled) return;
        settled = true;
        cleanup?.();
        if (this.pendingFinish === finish) this.pendingFinish = null;
        if (gen === this.generation) {
          this.clearSafetyTimer();
          this.release(gen);
          resolve(outcome);
        } else {
          resolve('INTERRUPTED');
        }
      };
      this.pendingFinish = finish;
      this.safetyTimer = globalThis.setTimeout(() => {
        this.safetyTimer = null;
        player.stop();
        finish('COMPLETED');
      }, estimateMaxUtteranceMs(text));

      void player.play(url).then((outcome) => {
        if (outcome === 'FAILED' && !settled && gen === this.generation) {
          // Hand over to device speech without releasing the lock in between.
          settled = true;
          cleanup?.();
          this.clearSafetyTimer();
          if (this.pendingFinish === finish) this.pendingFinish = null;
          resolve(this.runSynth(text, language, gen));
          return;
        }
        finish(outcome === 'STOPPED' ? 'INTERRUPTED' : 'COMPLETED');
      });
    });
  }

  private runSynth(text: string, language: LanguageTag, gen: number): Promise<SpeakOutcome> {
    const synth = this.synth;
    if (!synth) {
      this.release(gen);
      return Promise.resolve('UNAVAILABLE');
    }

    return new Promise<SpeakOutcome>((resolve) => {
      let settled = false;
      const finish = (outcome: SpeakOutcome): void => {
        if (settled) return;
        settled = true;
        if (this.pendingFinish === finish) this.pendingFinish = null;
        if (gen === this.generation) {
          this.clearSafetyTimer();
          this.release(gen);
          resolve(outcome);
        } else {
          resolve('INTERRUPTED');
        }
      };
      this.pendingFinish = finish;

      const utterance = this.createUtterance(text);
      utterance.lang = language;
      utterance.rate = this.speechRate;
      const voice = this.pickVoice(synth, language);
      if (voice) utterance.voice = voice;
      utterance.onend = () => {
        finish('COMPLETED');
      };
      utterance.onerror = (event) => {
        const interrupted = event.error === 'interrupted' || event.error === 'canceled';
        finish(interrupted ? 'INTERRUPTED' : 'COMPLETED');
      };

      this.safetyTimer = globalThis.setTimeout(() => {
        this.safetyTimer = null;
        synth.cancel();
        finish('COMPLETED');
      }, estimateMaxUtteranceMs(text));

      synth.speak(utterance);
    });
  }

  /** Playback over: account ear-time, then re-arm the mic after the settle delay. */
  private release(gen: number): void {
    if (gen !== this.generation) return;
    const started = this.state.playbackStartTimestamp;
    if (started !== null) this.spokenMsTotal += Math.max(0, this.now() - started);
    this.activePriority = null;
    this.clearRearmTimer();

    const timerId = globalThis.setTimeout(() => {
      if (gen !== this.generation) return;
      this.setState({ isMutedForOutput: false, rearmTimerId: null });
      this.mic?.resume();
    }, this.state.configuredRearmDelayMs);

    this.setState({ playbackType: 'IDLE', playbackStartTimestamp: null, rearmTimerId: timerId });
  }

  private hardStopOutput(): void {
    this.clearSafetyTimer();
    const pending = this.pendingFinish;
    this.pendingFinish = null;
    try {
      this.synth?.cancel();
    } catch {
      // Synthesis engine unavailable
    }
    this.tone?.stop();
    this.voice?.player.stop();
    pending?.('INTERRUPTED');
  }

  private clearSafetyTimer(): void {
    if (this.safetyTimer !== null) {
      globalThis.clearTimeout(this.safetyTimer);
      this.safetyTimer = null;
    }
  }

  private clearRearmTimer(): void {
    if (this.state.rearmTimerId !== null) {
      globalThis.clearTimeout(this.state.rearmTimerId);
      this.state = { ...this.state, rearmTimerId: null };
    }
  }

  private pickVoice(synth: SpeechSynthesis, language: LanguageTag): SpeechSynthesisVoice | null {
    const voices = synth.getVoices();
    if (voices.length === 0) return null;
    const norm = (tag: string) => tag.replace('_', '-').toLowerCase();
    const exact = voices.find((v) => norm(v.lang) === language.toLowerCase());
    if (exact) return exact;
    // Gujarati voices are rare; Hindi voices read Romanized Gujarati acceptably.
    const fallbackTag = language === 'gu-IN' ? 'hi-in' : language.toLowerCase();
    const fallback = voices.find((v) => norm(v.lang) === fallbackTag);
    if (fallback) return fallback;
    return voices.find((v) => norm(v.lang).endsWith('-in')) ?? null;
  }

  private setState(patch: Partial<AudioMutexState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener(this.state);
  }
}
