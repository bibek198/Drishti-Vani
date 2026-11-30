import type {
  DrishtiEventBus,
  InputMethod,
  LanguageTag,
  MicMode,
  SpeechIngestionEvent,
  SpeechSourceType,
} from '../../contracts';
import { evaluateAcousticInput, type AcousticRejectionReason } from './acousticGate';
import type { MicrophoneController } from './acousticMutex';
import { cleanTranscript, detectLanguage } from './language';

export type IngestionRejectionReason = AcousticRejectionReason | 'DUPLICATE' | 'MUTED';

export interface SpeechIngestionBridgeOptions {
  bus: DrishtiEventBus;
  /** Recognition locale for the Web Speech fallback. */
  recognitionLanguage?: LanguageTag;
  /** Called for every utterance dropped by the gate (for HUD diagnostics; never spoken). */
  onRejected?: (event: SpeechIngestionEvent, reason: IngestionRejectionReason) => void;
  /** Mic hardware status changes (Web Speech actually capturing or not). */
  onListeningChange?: (listening: boolean) => void;
  /**
   * Runs synchronously after the gate accepts an utterance and before it reaches any bus
   * subscriber. Used for vocal barge-in so output is flushed before the router responds.
   */
  onBeforeEmit?: (event: SpeechIngestionEvent) => void;
  /** Fatal mic problem, e.g. permission denied. */
  onRecognitionError?: (code: SpeechRecognitionErrorCode) => void;
  createRecognition?: () => SpeechRecognition | null;
  now?: () => number;
}

export interface WisprInputOptions {
  /** Keep the hidden dictation field focused so OS dictation always lands in it. */
  keepFocus?: boolean;
  /** Idle time after the last keystroke/paste before the text is committed. */
  idleCommitMs?: number;
}

/** Identical queries within this window are treated as one (flow doc §5). */
const DUPLICATE_WINDOW_MS = 800;
/** Default idle window for Wispr Flow text bursts. */
const WISPR_IDLE_COMMIT_MS = 450;
/** OS dictation does not report confidence; it is treated as fully confident. */
const WISPR_CONFIDENCE = 1.0;
/** Some engines (Safari) report 0 for unknown confidence on final results. */
const UNKNOWN_CONFIDENCE_FALLBACK = 0.8;
/** Back-off before restarting continuous recognition after the engine stops itself. */
const RECOGNITION_RESTART_DELAY_MS = 250;

function defaultCreateRecognition(): SpeechRecognition | null {
  const Ctor =
    typeof SpeechRecognition !== 'undefined'
      ? SpeechRecognition
      : typeof webkitSpeechRecognition !== 'undefined'
        ? webkitSpeechRecognition
        : null;
  return Ctor ? new Ctor() : null;
}

/** Wispr Flow inserts whole phrases at once (paste or bulk insert), unlike typing. */
function isDictationBurst(event: Event): boolean {
  if (typeof InputEvent === 'undefined' || !(event instanceof InputEvent)) return false;
  if (
    event.inputType === 'insertFromPaste' ||
    event.inputType === 'insertFromDrop' ||
    event.inputType === 'insertReplacementText'
  ) {
    return true;
  }
  const words = (event.data ?? '').trim().split(/\s+/u).filter(Boolean);
  return words.length >= 3;
}

function generateEventId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `evt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Unifies the three voice inputs into one gated stream on the event bus:
 *  1. Wispr Flow desktop dictation, typed into a hidden, always-focused input.
 *  2. Web Speech API (`hi-IN`, continuous) as the zero-install mobile fallback.
 *  3. Evaluator HUD simulator buttons.
 *
 * Implements `MicrophoneController` so the acoustic mutex can pause/resume Web Speech.
 */
export class SpeechIngestionBridge implements MicrophoneController {
  private readonly bus: DrishtiEventBus;
  private recognitionLanguage: LanguageTag;
  private readonly options: SpeechIngestionBridgeOptions;
  private readonly now: () => number;

  private recognition: SpeechRecognition | null = null;
  private recognitionArmed = false;
  private recognitionRunning = false;
  private paused = false;
  private restartTimer: number | null = null;
  private lastAccepted: { cleaned: string; at: number } | null = null;
  /** One-utterance "tap to ask" session (continuous = false, no auto-restart). */
  private singleShot = false;
  private lastMicError: string | null = null;

  constructor(options: SpeechIngestionBridgeOptions) {
    this.options = options;
    this.bus = options.bus;
    this.recognitionLanguage = options.recognitionLanguage ?? 'hi-IN';
    this.now = options.now ?? (() => Date.now());
  }

  static isWebSpeechSupported(): boolean {
    return (
      typeof SpeechRecognition !== 'undefined' || typeof webkitSpeechRecognition !== 'undefined'
    );
  }

  // ───────────────────────── unified ingestion ─────────────────────────

  /**
   * Builds a SpeechIngestionEvent, runs the acoustic gate and de-duplication, and emits
   * `speech:ingested` on success. Returns the event if accepted, otherwise null.
   */
  ingest(
    rawTranscript: string,
    source: SpeechSourceType,
    confidence: number,
    languageHint?: LanguageTag,
    inputMethod?: InputMethod,
  ): SpeechIngestionEvent | null {
    const cleanedTranscript = cleanTranscript(rawTranscript);
    const timestamp = this.now();
    const event: SpeechIngestionEvent = {
      eventId: generateEventId(),
      rawTranscript,
      cleanedTranscript,
      confidence: Math.min(1, Math.max(0, confidence)),
      source,
      // Script of the ORIGINAL text is the strongest language signal (cleaning romanises it).
      detectedLanguage: languageHint ?? detectLanguage(rawTranscript),
      timestamp,
      ...(inputMethod ? { inputMethod } : {}),
    };

    // Late Web Speech results arriving after the mutex aborted the mic are echo risk.
    if (source === 'WEB_SPEECH_MOBILE' && this.paused) {
      this.options.onRejected?.(event, 'MUTED');
      return null;
    }

    const verdict = evaluateAcousticInput(event);
    if (!verdict.valid) {
      this.options.onRejected?.(event, verdict.reason);
      if (rawTranscript.trim() !== '') {
        this.bus.emit('speech:rejected', {
          transcript: rawTranscript.trim(),
          reason: verdict.reason,
          source,
          timestamp,
        });
      }
      return null;
    }

    const last = this.lastAccepted;
    if (last && last.cleaned === cleanedTranscript && timestamp - last.at < DUPLICATE_WINDOW_MS) {
      this.options.onRejected?.(event, 'DUPLICATE');
      return null;
    }
    this.lastAccepted = { cleaned: cleanedTranscript, at: timestamp };

    this.options.onBeforeEmit?.(event);
    this.bus.emit('speech:ingested', event);
    return event;
  }

  /** Evaluator HUD quick-test button. */
  injectSimulated(transcript: string, language?: LanguageTag): SpeechIngestionEvent | null {
    return this.ingest(transcript, 'EVALUATOR_HUD_SIMULATOR', 1.0, language, 'SIMULATOR');
  }

  // ───────────────────────── Tier 1: Wispr Flow ─────────────────────────

  /**
   * Binds the dictation field that receives Wispr Flow OS dictation (or typing).
   * Text commits on Enter, on `change`, or after a short idle window. Inserts that arrive as
   * a burst (paste / ≥ 3 words in one input event) are attributed to dictation, which is how
   * Wispr Flow delivers text. Returns a detach fn.
   */
  attachWisprInput(
    element: HTMLInputElement | HTMLTextAreaElement,
    options: WisprInputOptions = {},
  ): () => void {
    const keepFocus = options.keepFocus ?? true;
    const idleCommitMs = options.idleCommitMs ?? WISPR_IDLE_COMMIT_MS;
    let idleTimer: number | null = null;
    let refocusTimer: number | null = null;
    let dictated = false;

    const clearIdle = (): void => {
      if (idleTimer !== null) {
        globalThis.clearTimeout(idleTimer);
        idleTimer = null;
      }
    };
    const commit = (): void => {
      clearIdle();
      const text = element.value.trim();
      element.value = '';
      const method: InputMethod = dictated ? 'DICTATION' : 'TYPED';
      dictated = false;
      this.bus.emit('speech:interim', { transcript: '', source: 'WISPR_FLOW_DESKTOP' });
      if (text !== '') this.ingest(text, 'WISPR_FLOW_DESKTOP', WISPR_CONFIDENCE, undefined, method);
    };
    const onInput = (event: Event): void => {
      if (isDictationBurst(event)) dictated = true;
      this.bus.emit('speech:interim', {
        transcript: element.value,
        source: 'WISPR_FLOW_DESKTOP',
      });
      clearIdle();
      idleTimer = globalThis.setTimeout(commit, idleCommitMs);
    };
    const onKeyDown = (event: Event): void => {
      if (event instanceof KeyboardEvent && event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        commit();
      }
    };
    const onBlur = (): void => {
      if (!keepFocus) return;
      if (refocusTimer !== null) globalThis.clearTimeout(refocusTimer);
      refocusTimer = globalThis.setTimeout(() => {
        refocusTimer = null;
        // Only reclaim focus when nothing else took it (e.g. a click on empty space), so
        // keyboard and screen-reader users can still move to other controls.
        const active = document.activeElement;
        if (active === null || active === document.body) element.focus({ preventScroll: true });
      }, 0);
    };

    element.addEventListener('input', onInput);
    element.addEventListener('change', commit);
    element.addEventListener('keydown', onKeyDown);
    element.addEventListener('blur', onBlur);
    if (keepFocus) element.focus({ preventScroll: true });

    return () => {
      clearIdle();
      if (refocusTimer !== null) globalThis.clearTimeout(refocusTimer);
      element.removeEventListener('input', onInput);
      element.removeEventListener('change', commit);
      element.removeEventListener('keydown', onKeyDown);
      element.removeEventListener('blur', onBlur);
    };
  }

  // ───────────────────────── Tier 2: Web Speech ─────────────────────────

  /** Starts continuous (hands-free) recognition. Returns false if unsupported. */
  startListening(): boolean {
    const recognition = this.ensureRecognition();
    if (!recognition) return false;
    this.singleShot = false;
    recognition.continuous = true;
    this.recognitionArmed = true;
    this.lastMicError = null;
    if (!this.paused) this.safeStart();
    this.emitMicStatus();
    return true;
  }

  /**
   * Tap-to-ask: one utterance with continuous = false (reliable on Android Chrome), ending
   * after its final result. No-op returning true if hands-free listening is already running.
   */
  startSingleShot(): boolean {
    const recognition = this.ensureRecognition();
    if (!recognition) return false;
    if (this.recognitionArmed && this.recognitionRunning) return true;
    this.clearRestartTimer();
    if (this.recognitionRunning) this.safeAbort();
    this.singleShot = true;
    this.recognitionArmed = false;
    this.lastMicError = null;
    recognition.continuous = false;
    this.paused = false;
    this.safeStart();
    this.emitMicStatus();
    return true;
  }

  stopListening(): void {
    this.recognitionArmed = false;
    this.singleShot = false;
    this.clearRestartTimer();
    this.safeAbort();
    this.emitMicStatus();
  }

  /** Switches the recogniser locale (Hindi / Gujarati / English+Hinglish) live. */
  setRecognitionLanguage(language: LanguageTag): void {
    if (this.recognitionLanguage === language) return;
    this.recognitionLanguage = language;
    if (!this.recognition) return;
    this.recognition.lang = language;
    // Restart a running session so the new locale applies (onend re-arms hands-free).
    if (this.recognitionRunning) this.safeAbort();
  }

  getRecognitionLanguage(): LanguageTag {
    return this.recognitionLanguage;
  }

  getMicMode(): MicMode {
    if (this.recognitionArmed) return 'continuous';
    return this.singleShot ? 'single' : 'off';
  }

  isListening(): boolean {
    return this.recognitionRunning;
  }

  // ─────────────── MicrophoneController (driven by the acoustic mutex) ───────────────

  pause(): void {
    this.paused = true;
    this.clearRestartTimer();
    this.safeAbort();
  }

  resume(): void {
    this.paused = false;
    if (this.recognitionArmed) this.safeStart();
  }

  dispose(): void {
    this.stopListening();
    if (this.recognition) {
      this.recognition.onresult = null;
      this.recognition.onend = null;
      this.recognition.onerror = null;
      this.recognition.onstart = null;
    }
    this.recognition = null;
  }

  // ───────────────────────────── internals ─────────────────────────────

  private ensureRecognition(): SpeechRecognition | null {
    if (this.recognition) return this.recognition;
    const recognition = (this.options.createRecognition ?? defaultCreateRecognition)();
    if (!recognition) return null;

    recognition.continuous = true;
    // Interim text is shown live ("hearing…") but never routed; only finals are ingested.
    recognition.interimResults = true;
    recognition.lang = this.recognitionLanguage;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      this.setRunning(true);
    };
    recognition.onresult = (event) => {
      if (this.paused) return;
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const alternative = result?.[0];
        if (!result || !alternative) continue;
        if (!result.isFinal) {
          interim += alternative.transcript;
          continue;
        }
        const confidence =
          alternative.confidence > 0 ? alternative.confidence : UNKNOWN_CONFIDENCE_FALLBACK;
        this.bus.emit('speech:interim', { transcript: '', source: 'WEB_SPEECH_MOBILE' });
        this.ingest(alternative.transcript, 'WEB_SPEECH_MOBILE', confidence, undefined, 'SPEECH');
      }
      if (interim.trim() !== '') {
        this.bus.emit('speech:interim', {
          transcript: interim.trim(),
          source: 'WEB_SPEECH_MOBILE',
        });
      }
    };
    recognition.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        this.recognitionArmed = false;
        this.singleShot = false;
        this.lastMicError = event.error;
        this.options.onRecognitionError?.(event.error);
      } else if (
        event.error === 'audio-capture' ||
        event.error === 'language-not-supported' ||
        event.error === 'network'
      ) {
        this.lastMicError = event.error;
        this.options.onRecognitionError?.(event.error);
      }
      // 'no-speech' and 'aborted' are transient; onend handles restart.
      this.emitMicStatus();
    };
    recognition.onend = () => {
      this.setRunning(false);
      if (this.singleShot) {
        this.singleShot = false;
        recognition.continuous = true;
        this.bus.emit('speech:interim', { transcript: '', source: 'WEB_SPEECH_MOBILE' });
      }
      if (this.recognitionArmed && !this.paused) this.scheduleRestart();
      this.emitMicStatus();
    };

    this.recognition = recognition;
    return recognition;
  }

  private safeStart(): void {
    if (!this.recognition || this.recognitionRunning) return;
    try {
      this.recognition.start();
    } catch {
      // InvalidStateError: already started; onend will reconcile.
    }
  }

  private safeAbort(): void {
    if (!this.recognition) return;
    try {
      this.recognition.abort();
    } catch {
      // Already stopped
    }
  }

  private scheduleRestart(): void {
    this.clearRestartTimer();
    this.restartTimer = globalThis.setTimeout(() => {
      this.restartTimer = null;
      if (this.recognitionArmed && !this.paused) this.safeStart();
    }, RECOGNITION_RESTART_DELAY_MS);
  }

  private clearRestartTimer(): void {
    if (this.restartTimer !== null) {
      globalThis.clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
  }

  private setRunning(running: boolean): void {
    if (this.recognitionRunning === running) return;
    this.recognitionRunning = running;
    if (running) this.lastMicError = null;
    this.options.onListeningChange?.(running);
    this.emitMicStatus();
  }

  private emitMicStatus(): void {
    this.bus.emit('mic:status', {
      mode: this.getMicMode(),
      listening: this.recognitionRunning,
      error: this.lastMicError,
    });
  }
}
