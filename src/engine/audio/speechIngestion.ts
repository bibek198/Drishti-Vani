import type {
  DrishtiEventBus,
  InputMethod,
  LanguageTag,
  SpeechIngestionEvent,
  SpeechSourceType,
} from '../../contracts';
import { evaluateAcousticInput, type AcousticRejectionReason } from './acousticGate';
import type { MicrophoneController } from './acousticMutex';
import { cleanTranscript, detectLanguage } from './language';

export type IngestionRejectionReason = AcousticRejectionReason | 'DUPLICATE';

export interface SpeechIngestionBridgeOptions {
  bus: DrishtiEventBus;
  /** Called for every utterance dropped by the gate (for HUD diagnostics; never spoken). */
  onRejected?: (event: SpeechIngestionEvent, reason: IngestionRejectionReason) => void;
  /** The dictation field gained or lost focus: whether Wispr Flow text will land in it. */
  onListeningChange?: (listening: boolean) => void;
  /**
   * Runs synchronously after the gate accepts an utterance and before it reaches any bus
   * subscriber. Used for vocal barge-in so output is flushed before the router responds.
   */
  onBeforeEmit?: (event: SpeechIngestionEvent) => void;
  now?: () => number;
}

export interface WisprInputOptions {
  /**
   * Keep the dictation field focused so Wispr Flow always types into it. Default: on for mouse
   * devices (desktop hotkey), off for touch devices, where a focused field keeps the on-screen
   * keyboard open; there the field is released after each question instead.
   */
  keepFocus?: boolean;
  /** Idle time after the last keystroke/paste before the text is committed. */
  idleCommitMs?: number;
  /** Desktop (hotkey) or mobile (floating bubble) Wispr Flow. */
  source?: Extract<SpeechSourceType, 'WISPR_FLOW_DESKTOP' | 'WISPR_FLOW_MOBILE'>;
}

/** Identical queries within this window are treated as one (flow doc §5). */
const DUPLICATE_WINDOW_MS = 800;
/** Default idle window for Wispr Flow text bursts. */
const WISPR_IDLE_COMMIT_MS = 450;

/** Phones and tablets: the primary pointer is a finger (on-screen keyboard). */
function isTouchDevice(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
}
/** Wispr Flow does not report confidence; its text is treated as fully confident. */
const WISPR_CONFIDENCE = 1.0;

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
 * The single voice input: Wispr Flow. Its dictation (desktop hotkey, or the mobile floating
 * bubble) types into a hidden, always-focused field; this bridge turns that text into one
 * gated stream on the event bus. Evaluator HUD buttons inject test phrases the same way.
 * There is deliberately no other speech-to-text engine.
 *
 * Implements `MicrophoneController` for the acoustic mutex. Wispr Flow is push-to-talk, so
 * the app's own speech cannot leak into it and pause/resume have nothing to stop.
 */
export class SpeechIngestionBridge implements MicrophoneController {
  private readonly bus: DrishtiEventBus;
  private readonly options: SpeechIngestionBridgeOptions;
  private readonly now: () => number;

  private lastAccepted: { cleaned: string; at: number } | null = null;
  private field: HTMLInputElement | HTMLTextAreaElement | null = null;
  private focused = false;

  constructor(options: SpeechIngestionBridgeOptions) {
    this.options = options;
    this.bus = options.bus;
    this.now = options.now ?? (() => Date.now());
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

  // ───────────────────────── Wispr Flow ─────────────────────────

  /**
   * Binds the dictation field that receives Wispr Flow text (or typing).
   * Text commits on Enter, on `change`, or after a short idle window. Inserts that arrive as
   * a burst (paste / ≥ 3 words in one input event) are attributed to dictation, which is how
   * Wispr Flow delivers text. The field takes focus back when it is lost to nothing (a tap on
   * empty space) and when the page becomes visible again. Returns a detach fn.
   */
  attachWisprInput(
    element: HTMLInputElement | HTMLTextAreaElement,
    options: WisprInputOptions = {},
  ): () => void {
    const keepFocus = options.keepFocus ?? !isTouchDevice();
    const idleCommitMs = options.idleCommitMs ?? WISPR_IDLE_COMMIT_MS;
    const source = options.source ?? 'WISPR_FLOW_DESKTOP';
    let idleTimer: number | null = null;
    let refocusTimer: number | null = null;
    let dictated = false;
    this.field = element;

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
      this.bus.emit('speech:interim', { transcript: '', source });
      if (text !== '') this.ingest(text, source, WISPR_CONFIDENCE, undefined, method);
      // Touch devices: let go of the field so the on-screen keyboard closes after the question.
      if (!keepFocus && text !== '' && document.activeElement === element) element.blur();
    };
    const onInput = (event: Event): void => {
      if (isDictationBurst(event)) dictated = true;
      this.bus.emit('speech:interim', { transcript: element.value, source });
      clearIdle();
      idleTimer = globalThis.setTimeout(commit, idleCommitMs);
    };
    const onKeyDown = (event: Event): void => {
      if (event instanceof KeyboardEvent && event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        commit();
      }
    };
    const reclaim = (): void => {
      // Only reclaim focus when nothing else took it, so keyboard and screen-reader users can
      // still move to other controls.
      const active = document.activeElement;
      if (active === null || active === document.body) element.focus({ preventScroll: true });
    };
    const onFocus = (): void => {
      this.setFocused(true);
    };
    const onBlur = (): void => {
      this.setFocused(false);
      if (!keepFocus) return;
      if (refocusTimer !== null) globalThis.clearTimeout(refocusTimer);
      refocusTimer = globalThis.setTimeout(() => {
        refocusTimer = null;
        reclaim();
      }, 0);
    };
    const onVisibility = (): void => {
      if (keepFocus && document.visibilityState === 'visible') reclaim();
    };

    element.addEventListener('input', onInput);
    element.addEventListener('change', commit);
    element.addEventListener('keydown', onKeyDown);
    element.addEventListener('focus', onFocus);
    element.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibility);
    if (keepFocus) element.focus({ preventScroll: true });
    this.setFocused(document.activeElement === element);

    return () => {
      clearIdle();
      if (refocusTimer !== null) globalThis.clearTimeout(refocusTimer);
      element.removeEventListener('input', onInput);
      element.removeEventListener('change', commit);
      element.removeEventListener('keydown', onKeyDown);
      element.removeEventListener('focus', onFocus);
      element.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibility);
      if (this.field === element) {
        this.field = null;
        this.setFocused(false);
      }
    };
  }

  /**
   * Puts focus on the dictation field so the next Wispr Flow dictation lands in it (Ask,
   * earbud button, shortcuts). Returns false when no field is attached.
   */
  focusDictation(): boolean {
    if (!this.field) return false;
    this.field.focus({ preventScroll: true });
    return true;
  }

  /** The dictation field has focus, so Wispr Flow text will reach the app. */
  isListening(): boolean {
    return this.focused;
  }

  // ─────────────── MicrophoneController (driven by the acoustic mutex) ───────────────

  pause(): void {
    // Push-to-talk input: nothing to stop while the app speaks.
  }

  resume(): void {
    // See pause().
  }

  dispose(): void {
    this.field = null;
    this.setFocused(false);
  }

  /** One-tap Wispr Flow recording started / ended (drives the mic indicator). */
  reportListening(listening: boolean): void {
    this.focused = false;
    this.options.onListeningChange?.(listening);
    this.bus.emit('mic:status', {
      mode: listening ? 'wispr-tap' : 'off',
      listening,
      error: null,
    });
  }

  private setFocused(focused: boolean): void {
    if (this.focused === focused) return;
    this.focused = focused;
    this.options.onListeningChange?.(focused);
    this.bus.emit('mic:status', {
      mode: focused ? 'wispr' : 'off',
      listening: focused,
      error: this.field ? null : 'no-dictation-field',
    });
  }
}
