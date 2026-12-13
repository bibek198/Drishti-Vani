import type {
  CloudVLMErrorCode,
  CloudVLMResponse,
  DetectedObjectRecord,
  DrishtiEventBus,
  IntentPayload,
  LanguageTag,
  ResolutionPath,
  SpeechIngestionEvent,
} from '../contracts';
import { DRISHTI_CONFIG } from '../config/constants';
import type { SpeakOutcome, SpeechPriority } from './audio/acousticMutex';
import {
  applyReadingIntent,
  isWhereQuestion,
  readPrivacyCommand,
  readReadingIntent,
  resolveReadingIntent,
  type ReadingIntentKind,
  resolveConfirmation,
  resolveIntent,
  resolveMemoryIntent,
  type MemoryIntent,
} from './audio/intentRouter';
import { cleanTranscript, detectLanguage } from './audio/language';
import {
  composeChatUnavailable,
  composeSmallTalk,
  resolveSmallTalk,
  type SmallTalkKind,
} from './audio/smallTalk';
import {
  composeCameraUnavailableResponse,
  composeClearanceResponse,
  composeCloudErrorResponse,
  composeCurtainBlockedResponse,
  composeFindResponse,
  composePrivacyResponse,
  composeSceneSummary,
} from './audio/responseComposer';
import type { CapturedFrame, FrameCaptureOptions } from './cloud/frameCapture';
import type { GeminiInspectionInput, GeminiInspectionResult } from './cloud/geminiClient';
import {
  composeForgetCancelled,
  composeForgetConfirm,
  composeForgetDone,
  composePlaceUnknown,
} from './memory/memoryPhrases';
import type { MemorySystem } from './memory/memorySystem';
import {
  composeGuideNeedsCamera,
  composeTargetUnsupported,
  resolveGuideCommand,
  type GuideCommand,
} from './navigation/guideIntents';
import { composeGuideStarted, composeGuideStopped } from './navigation/guideCue';
import type { PrivacyHooks } from './privacy/privacyGuard';
import type { CloudSceneItem, ConversationSubject } from './memory/types';
import {
  composeCurrency,
  composeReadingGuidance,
  composeStructuredReading,
  isConfidentCurrency,
} from './reading/compose';
import type { CurrencyClassifier } from './reading/currencyClassifier';
import { parseStructuredReading } from './reading/parse';
import type { ReadingMode } from './reading/types';
import { isOnDeviceLabel } from './vision/labels';
import type { RecallResult } from './vision/spatialBuffer';

/** Read-only view of spatial memory needed to answer edge queries. */
export interface SpatialMemoryView {
  findByLabel(label: string, now?: number): RecallResult | null;
  getActive(now?: number): DetectedObjectRecord[];
  isLowLight(): boolean;
}

export interface SpeechOutput {
  speak(text: string, language: LanguageTag, priority?: SpeechPriority): Promise<SpeakOutcome>;
}

/**
 * Gemini input plus memory context (v2 spec Phase 3). The same optional fields are being added
 * to GeminiInspectionInput in geminiClient.ts; this local extension keeps the two in step.
 */
export interface CloudInspectionInput extends GeminiInspectionInput {
  sceneGraph?: Array<{
    label: string;
    direction: 'left' | 'ahead' | 'right' | 'behind';
    distanceSteps: number | null;
    lastSeenMsAgo: number;
  }>;
  placeContext?: string;
  recentTurns?: Array<{ user: string; assistant: string }>;
}

export interface CloudInspector {
  /** Structured reading modes may add `structured` (see GeminiInspectionResult). */
  inspect(
    input: CloudInspectionInput,
    signal?: AbortSignal,
  ): Promise<CloudVLMResponse | GeminiInspectionResult>;
}

export interface QueryEngineOptions {
  bus: DrishtiEventBus;
  memory: SpatialMemoryView;
  speech: SpeechOutput;
  cloud: CloudInspector | null;
  /**
   * Grabs the current camera frame; null when the camera is not delivering frames. Reading
   * modes ask for `{ resolution: 'high' }`. May be async (face redaction runs on the canvas
   * before encoding, see captureFrameForUpload).
   */
  captureFrame: (
    options?: FrameCaptureOptions,
  ) => CapturedFrame | null | Promise<CapturedFrame | null>;
  /** On-device ₹ classifier, tried before the cloud for currency. Null until one ships. */
  currencyClassifier?: CurrencyClassifier | null;
  isCurtainEnabled: () => boolean;
  /** Applies the privacy curtain to camera, vision and safety subsystems. */
  setCurtainEnabled: (enabled: boolean) => void;
  /** L1/L2/L3 memory + conversation (v2). Optional: without it v1 behaviour is unchanged. */
  memorySystem?: MemorySystem | null;
  /** Consent, voice privacy commands and the pre-upload ID-document check (DPDP). */
  privacy?: PrivacyHooks | null;
  /** Guide mode (continuous audio steering). Optional: without it guide commands are chat. */
  guide?: GuideHooks | null;
  now?: () => number;
}

/** The part of GuideController the query engine drives by voice. */
export interface GuideHooks {
  isActive(): boolean;
  start(language: LanguageTag, target: string | null, announce: boolean): void;
  stop(announce: boolean): void;
}

interface Resolution {
  response: string;
  path: ResolutionPath;
  cloudError?: CloudVLMErrorCode;
  /** The object the reply was about, for follow-ups. */
  subject?: ConversationSubject | null;
  /** Do not record this turn (e.g. the conversation was just wiped). */
  skipTurn?: boolean;
}

/** A delete waiting for "haan". */
interface PendingForget {
  placeId: string | null;
  placeName: string | null;
  at: number;
}

/** Memory routing decided before the classic intent router. */
type MemoryRoute =
  | { type: 'intent'; intent: MemoryIntent }
  | { type: 'confirm'; answer: 'yes' | 'no'; pending: PendingForget }
  | { type: 'taught'; name: string };

/** IntentPayload plus the memory command that produced it (extra field, same contract). */
export type MemoryIntentPayload = IntentPayload & { memoryIntent: string };

const READING_MODES: Readonly<Record<ReadingIntentKind, ReadingMode>> = {
  CURRENCY: 'currency',
  MEDICINE: 'medicine',
  BUS: 'bus',
  DOCUMENT_READ: 'document',
};

const speakable = (confidence: number): boolean =>
  confidence >= DRISHTI_CONFIG.MEMORY.SPEAK_MIN_CONFIDENCE;

/**
 * Hybrid execution pipeline: `speech:ingested` → intent → (edge buffer | Gemini | internal
 * command) → ≤ 20-word reply → audio mutex.
 *
 * Only the latest query may speak: a newer utterance supersedes (and aborts) any query still
 * waiting on the cloud, so stale answers never play after the user has moved on.
 */
export class QueryEngine {
  private readonly opts: QueryEngineOptions;
  private readonly now: () => number;
  private unsubscribe: (() => void) | null = null;
  private sequence = 0;
  private inflight: AbortController | null = null;
  private lastLanguage: LanguageTag = 'hi-IN';
  /** True once a query has been handled this session (its language is then meaningful). */
  private hasQueried = false;
  private pendingForget: PendingForget | null = null;
  private unsubscribeRejected: (() => void) | null = null;

  constructor(options: QueryEngineOptions) {
    this.opts = options;
    this.now = options.now ?? (() => Date.now());
  }

  start(): void {
    if (this.unsubscribe) return;
    this.unsubscribe = this.opts.bus.on('speech:ingested', (event) => {
      // Handle after the current emit finishes, so every listener (the UI's processing state)
      // sees `speech:ingested` before this utterance's `query:answered`, even for replies
      // composed synchronously (small talk, privacy commands).
      queueMicrotask(() => {
        void this.handle(event);
      });
    });
    // The acoustic gate drops anchor-less utterances ("haan", "sab bhool jao", "aur uske left
    // mein?"). Rescue only those that are memory commands or a pending confirmation.
    this.unsubscribeRejected = this.opts.bus.on('speech:rejected', (rejected) => {
      if (rejected.reason !== 'NO_ANCHOR') return;
      const cleaned = cleanTranscript(rejected.transcript);
      // Privacy commands ("cloud band karo", "haan") and reading requests ("paise gino",
      // "bus number", "padh ke sunao") carry no anchor word, so rescue them here.
      if (
        this.opts.privacy?.isCommand(cleaned) ||
        resolveReadingIntent(cleaned) !== null ||
        (this.opts.guide && resolveGuideCommand(cleaned, this.opts.guide.isActive()) !== null)
      ) {
        void this.handle(this.rescued(rejected, cleaned));
        return;
      }
      if (!this.opts.memorySystem) return;
      const isConfirmation = this.pendingForget !== null && resolveConfirmation(cleaned) !== null;
      if (!isConfirmation && resolveMemoryIntent(cleaned) === null) return;
      void this.handle(this.rescued(rejected, cleaned));
    });
  }

  private rescued(
    rejected: { transcript: string; source: SpeechIngestionEvent['source']; timestamp: number },
    cleaned: string,
  ): SpeechIngestionEvent {
    return {
      eventId: `rescued-${rejected.timestamp}`,
      rawTranscript: rejected.transcript,
      cleanedTranscript: cleaned,
      confidence: DRISHTI_CONFIG.AUDIO.MIN_SPEECH_CONFIDENCE,
      source: rejected.source,
      detectedLanguage: detectLanguage(rejected.transcript, this.lastLanguage),
      timestamp: rejected.timestamp,
    };
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.unsubscribeRejected?.();
    this.unsubscribeRejected = null;
    this.inflight?.abort();
    this.inflight = null;
  }

  /** Language of the most recent query (emergency alerts follow it). */
  getLastLanguage(): LanguageTag {
    return this.lastLanguage;
  }

  /** Language of the most recent query, or null before the first one this session. */
  getLastQueryLanguage(): LanguageTag | null {
    return this.hasQueried ? this.lastLanguage : null;
  }

  /** Processes one accepted utterance end-to-end. Resolves once the reply is handed off. */
  async handle(event: SpeechIngestionEvent): Promise<void> {
    const seq = ++this.sequence;
    this.inflight?.abort();
    this.inflight = null;

    // Privacy commands ("cloud band karo", "haan" to the consent prompt) come first.
    const privacyReply =
      this.opts.privacy?.handleCommand(event.cleanedTranscript, event.detectedLanguage) ?? null;
    if (privacyReply !== null) this.pendingForget = null;
    // Guide mode commands ("guide karo", "darwaze tak le chalo", "ruko" while guiding).
    const guide = this.opts.guide ?? null;
    const guideCommand =
      privacyReply === null && guide
        ? resolveGuideCommand(event.cleanedTranscript, guide.isActive())
        : null;
    const memoryRoute =
      privacyReply === null && guideCommand === null ? this.routeMemory(event) : null;
    // Greetings, thanks, "kaise ho", the time: answered politely on the device, even offline.
    const smallTalk =
      privacyReply === null && guideCommand === null && !memoryRoute
        ? resolveSmallTalk(event.cleanedTranscript)
        : null;
    let intent: IntentPayload;
    if (privacyReply !== null) intent = privacyIntentPayload(event);
    else if (guideCommand) intent = guideIntentPayload(guideCommand, event);
    else if (memoryRoute) intent = memoryIntentPayload(memoryRoute, event);
    else if (smallTalk) intent = smallTalkIntentPayload(smallTalk, event);
    else
      intent = applyReadingIntent(resolveIntent(event.cleanedTranscript, event.detectedLanguage));
    this.lastLanguage = intent.language;
    this.hasQueried = true;
    this.opts.bus.emit('intent:resolved', intent);

    let resolution: Resolution | null;
    if (privacyReply !== null) resolution = { response: privacyReply, path: 'EDGE_BUFFER' };
    else if (guideCommand && guide) {
      resolution = {
        response: this.runGuideCommand(guide, guideCommand, intent.language),
        path: event.source === 'EVALUATOR_HUD_SIMULATOR' ? 'SIMULATOR' : 'EDGE_BUFFER',
      };
    } else if (memoryRoute) resolution = await this.resolveMemory(memoryRoute, intent, event);
    else if (smallTalk) {
      resolution = {
        response: composeSmallTalk(smallTalk, intent.language, new Date(this.now())),
        path: event.source === 'EVALUATOR_HUD_SIMULATOR' ? 'SIMULATOR' : 'EDGE_BUFFER',
      };
    } else resolution = await this.resolve(intent, event, seq);
    if (resolution === null || seq !== this.sequence) return; // superseded

    if (this.opts.memorySystem && !resolution.skipTurn) {
      this.opts.memorySystem.conversation.push({
        user: event.rawTranscript,
        assistant: resolution.response,
        subject: resolution.subject ?? null,
        at: this.now(),
      });
    }

    const latencyMs = Math.max(0, this.now() - event.timestamp);
    this.opts.bus.emit('query:answered', {
      eventId: event.eventId,
      transcript: event.rawTranscript,
      intent,
      response: resolution.response,
      language: intent.language,
      resolutionPath: resolution.path,
      latencyMs,
      source: event.source,
      ...(event.inputMethod ? { inputMethod: event.inputMethod } : {}),
      ...(resolution.cloudError ? { cloudError: resolution.cloudError } : {}),
    });

    if (resolution.response !== '') {
      void this.opts.speech.speak(resolution.response, intent.language);
    }
  }

  /** Starts or stops guide mode and returns the one spoken confirmation. */
  private runGuideCommand(guide: GuideHooks, command: GuideCommand, lang: LanguageTag): string {
    if (command.kind === 'STOP') {
      guide.stop(false);
      return composeGuideStopped(lang);
    }
    if (this.opts.isCurtainEnabled()) return composeGuideNeedsCamera(lang);
    const { target, targetWord } = command;
    if (targetWord !== null && (target === null || !isOnDeviceLabel(target))) {
      // A target the camera model cannot find: guide around obstacles without a beacon.
      guide.start(lang, null, false);
      return composeTargetUnsupported(targetWord, lang);
    }
    guide.start(lang, target, false);
    return composeGuideStarted(lang, target);
  }

  // ───────────────────────────── routing ─────────────────────────────

  private async resolve(
    intent: IntentPayload,
    event: SpeechIngestionEvent,
    seq: number,
  ): Promise<Resolution | null> {
    const lang = intent.language;
    const edgePath: ResolutionPath =
      event.source === 'EVALUATOR_HUD_SIMULATOR' ? 'SIMULATOR' : 'EDGE_BUFFER';

    switch (intent.intent) {
      case 'UNKNOWN_FALLBACK':
        // Acknowledgements / invalid input: deliberately silent.
        return { response: '', path: edgePath };

      case 'PRIVACY_TOGGLE': {
        const command = readPrivacyCommand(intent);
        const current = this.opts.isCurtainEnabled();
        const next = command === 'CURTAIN_ON' ? true : command === 'CURTAIN_OFF' ? false : !current;
        if (next !== current) this.opts.setCurtainEnabled(next);
        return { response: composePrivacyResponse(next, lang), path: edgePath };
      }

      case 'GENERAL_CHAT':
        // Conversation works behind the curtain too; the camera frame is simply not sent.
        return this.resolveChat(intent, seq);

      default:
        break;
    }

    if (this.opts.isCurtainEnabled()) {
      return { response: composeCurtainBlockedResponse(lang), path: edgePath };
    }

    const reading = readReadingIntent(intent);
    if (reading) return this.resolveReading(reading, intent, edgePath, seq);

    if (intent.routeTarget === 'CLOUD_GEMINI_VLM') {
      // Objects the detector cannot see (keys, glasses) may still be in long-term memory.
      if (intent.intent === 'FIND_OBJECT' && intent.targetEntity && this.opts.memorySystem) {
        const remembered = this.opts.memorySystem.find(intent.targetEntity, lang);
        if (remembered) {
          return { response: remembered.text, path: edgePath, subject: remembered.subject };
        }
      }
      return this.resolveCloud(intent, seq);
    }

    const memory = this.opts.memory;
    const now = this.now();
    // Detection runs at a lower floor for tracking; only confident objects are spoken.
    const active = memory.getActive(now).filter((r) => speakable(r.confidence));
    switch (intent.intent) {
      case 'FIND_OBJECT': {
        const label = intent.targetEntity ?? '';
        const remembered = this.opts.memorySystem?.find(label, lang) ?? null;
        if (remembered) {
          return { response: remembered.text, path: edgePath, subject: remembered.subject };
        }
        const recall = memory.findByLabel(label, now);
        const spoken = recall && speakable(recall.record.confidence) ? recall : null;
        return { response: composeFindResponse(label, spoken, lang), path: edgePath };
      }
      case 'CLEARANCE_CHECK':
        return {
          response: composeClearanceResponse(active, lang, memory.isLowLight()),
          path: edgePath,
        };
      case 'SCENE_SUMMARY':
      default:
        return {
          response: composeSceneSummary(active, lang, memory.isLowLight()),
          path: edgePath,
        };
    }
  }

  private async resolveCloud(intent: IntentPayload, seq: number): Promise<Resolution | null> {
    const lang = intent.language;
    if (!this.opts.cloud) {
      return {
        response: composeCloudErrorResponse('API_KEY_INVALID', lang),
        path: 'GEMINI_VLM',
        cloudError: 'API_KEY_INVALID',
      };
    }
    const privacy = this.opts.privacy;
    const consentPrompt = privacy?.checkCloudAllowed(lang) ?? null;
    if (consentPrompt !== null) return { response: consentPrompt, path: 'EDGE_BUFFER' };

    const controller = new AbortController();
    const captured = this.opts.captureFrame();
    const frame = captured instanceof Promise ? await captured : captured;
    if (seq !== this.sequence) return null;
    if (!frame) {
      return { response: composeCameraUnavailableResponse(lang), path: 'GEMINI_VLM' };
    }

    this.inflight = controller;
    if (privacy) {
      // ID documents are answered locally and never uploaded; failed checks block upload.
      const local = await privacy.screenBeforeUpload(
        frame,
        intent.rawQuery,
        lang,
        controller.signal,
      );
      if (seq !== this.sequence || controller.signal.aborted) return null;
      if (local !== null) {
        this.inflight = null;
        return { response: local, path: 'EDGE_BUFFER' };
      }
    }
    const input: CloudInspectionInput = {
      base64Jpeg: frame.base64,
      query: intent.rawQuery,
      language: lang,
      frameCaptureMs: frame.captureMs,
      ...(frame.redaction ? { redaction: frame.redaction } : {}),
      ...this.cloudContext(),
    };
    const result = await this.opts.cloud.inspect(input, controller.signal);
    if (seq !== this.sequence || controller.signal.aborted) return null;
    this.inflight = null;

    return {
      response: result.spokenAnswer,
      path: 'GEMINI_VLM',
      ...(result.error ? { cloudError: result.error.code } : {}),
    };
  }

  /**
   * A polite cloud answer to any question. The current frame goes along as context when the
   * camera is on (face-redacted, ID documents screened); with the curtain on or no camera
   * the question is sent without an image.
   */
  private async resolveChat(intent: IntentPayload, seq: number): Promise<Resolution | null> {
    const lang = intent.language;
    if (!this.opts.cloud) {
      return { response: composeChatUnavailable(lang), path: 'EDGE_BUFFER' };
    }
    const privacy = this.opts.privacy;
    const consentPrompt = privacy?.checkCloudAllowed(lang) ?? null;
    if (consentPrompt !== null) return { response: consentPrompt, path: 'EDGE_BUFFER' };

    const controller = new AbortController();
    let frame: CapturedFrame | null = null;
    if (!this.opts.isCurtainEnabled()) {
      const captured = this.opts.captureFrame();
      frame = captured instanceof Promise ? await captured : captured;
      if (seq !== this.sequence) return null;
    }

    this.inflight = controller;
    if (frame && privacy) {
      const local = await privacy.screenBeforeUpload(
        frame,
        intent.rawQuery,
        lang,
        controller.signal,
      );
      if (seq !== this.sequence || controller.signal.aborted) return null;
      if (local !== null) {
        this.inflight = null;
        return { response: local, path: 'EDGE_BUFFER' };
      }
    }
    const input: CloudInspectionInput = {
      base64Jpeg: frame?.base64 ?? '',
      query: intent.rawQuery,
      language: lang,
      frameCaptureMs: frame?.captureMs ?? 0,
      mode: 'chat',
      ...(frame?.redaction ? { redaction: frame.redaction } : {}),
      ...this.cloudContext(),
    };
    const result = await this.opts.cloud.inspect(input, controller.signal);
    if (seq !== this.sequence || controller.signal.aborted) return null;
    this.inflight = null;

    return {
      response: result.spokenAnswer,
      path: 'GEMINI_VLM',
      ...(result.error ? { cloudError: result.error.code } : {}),
    };
  }

  // ───────────────────────────── reading (v2 §2.5) ─────────────────────────────

  /**
   * Money, medicine, bus boards and documents, from a high-resolution frame. For money,
   * medicine and buses the spoken answer is composed here from the validated JSON, so totals
   * and expiry checks are computed, and an unclear reading becomes camera guidance.
   */
  private async resolveReading(
    kind: ReadingIntentKind,
    intent: IntentPayload,
    edgePath: ResolutionPath,
    seq: number,
  ): Promise<Resolution | null> {
    const lang = intent.language;
    const mode = READING_MODES[kind];
    const controller = new AbortController();
    this.inflight = controller;
    const superseded = (): boolean => seq !== this.sequence || controller.signal.aborted;
    const classifier = mode === 'currency' ? this.opts.currencyClassifier : null;

    // Without consent and without an on-device reader, nothing may be captured at all.
    if (!classifier && this.opts.cloud) {
      const consentPrompt = this.opts.privacy?.checkCloudAllowed(lang) ?? null;
      if (consentPrompt !== null) {
        this.inflight = null;
        return { response: consentPrompt, path: 'EDGE_BUFFER' };
      }
    }

    // Same face-redacted capture as the general cloud path, at reading resolution.
    const captured = this.opts.captureFrame({ resolution: 'high' });
    const frame = captured instanceof Promise ? await captured : captured;
    if (superseded()) return null;
    if (!frame) {
      this.inflight = null;
      return { response: composeCameraUnavailableResponse(lang), path: edgePath };
    }

    // On-device first for money; only a confident reading is spoken without the cloud.
    let localGuidance: string | null = null;
    if (classifier) {
      const local = await classifier.classify(frame, controller.signal).catch(() => null);
      if (superseded()) return null;
      if (local && isConfidentCurrency(local)) {
        this.inflight = null;
        return { response: composeCurrency(local, lang), path: edgePath };
      }
      if (local) localGuidance = composeCurrency(local, lang);
    }

    if (!this.opts.cloud) {
      this.inflight = null;
      if (localGuidance) return { response: localGuidance, path: edgePath };
      return {
        response: composeCloudErrorResponse('API_KEY_INVALID', lang),
        path: 'GEMINI_VLM',
        cloudError: 'API_KEY_INVALID',
      };
    }

    // Privacy gates apply to reading uploads too: consent first, then the ID-document screen
    // (Aadhaar / PAN are answered on the device and never uploaded).
    const privacy = this.opts.privacy;
    if (privacy) {
      const consentPrompt = privacy.checkCloudAllowed(lang);
      if (consentPrompt !== null) {
        this.inflight = null;
        return { response: localGuidance ?? consentPrompt, path: edgePath };
      }
      const local = await privacy.screenBeforeUpload(
        frame,
        intent.rawQuery,
        lang,
        controller.signal,
      );
      if (superseded()) return null;
      if (local !== null) {
        this.inflight = null;
        return { response: local, path: 'EDGE_BUFFER' };
      }
    }

    const input: CloudInspectionInput = {
      base64Jpeg: frame.base64,
      query: intent.rawQuery,
      language: lang,
      frameCaptureMs: frame.captureMs,
      mode,
      ...(frame.redaction ? { redaction: frame.redaction } : {}),
      ...this.cloudContext(),
    };
    const result: GeminiInspectionResult = await this.opts.cloud.inspect(input, controller.signal);
    if (superseded()) return null;
    this.inflight = null;

    if (mode === 'document') {
      return {
        response: result.spokenAnswer,
        path: 'GEMINI_VLM',
        ...(result.error ? { cloudError: result.error.code } : {}),
      };
    }
    if (result.error) {
      // A refusal or malformed JSON is an unreadable frame: guide, never guess.
      const response =
        result.error.code === 'VLM_REFUSAL'
          ? composeReadingGuidance(mode, 'none', lang)
          : (localGuidance ?? result.spokenAnswer);
      return { response, path: 'GEMINI_VLM', cloudError: result.error.code };
    }
    const structured = parseStructuredReading(mode, result.structured);
    const response = structured
      ? composeStructuredReading(structured, lang, new Date(this.now()))
      : composeReadingGuidance(mode, 'none', lang);
    return { response, path: 'GEMINI_VLM' };
  }

  // ───────────────────────────── memory ─────────────────────────────

  /** Memory commands, a pending yes/no, or a taught object's name; null = classic routing. */
  private routeMemory(event: SpeechIngestionEvent): MemoryRoute | null {
    const mem = this.opts.memorySystem;
    if (!mem) return null;
    const text = event.cleanedTranscript;

    const pending = this.pendingForget;
    this.pendingForget = null; // any utterance ends the confirmation window
    if (pending && this.now() - pending.at <= DRISHTI_CONFIG.MEMORY.CONFIRM_TIMEOUT_MS) {
      const answer = resolveConfirmation(text);
      if (answer) return { type: 'confirm', answer, pending };
    }

    const intent = resolveMemoryIntent(text);
    if (intent) return { type: 'intent', intent };

    if (isWhereQuestion(text)) {
      const taught = mem.findTaughtInQuery(text);
      if (taught) return { type: 'taught', name: taught.name };
    }
    return null;
  }

  private async resolveMemory(
    route: MemoryRoute,
    intent: IntentPayload,
    event: SpeechIngestionEvent,
  ): Promise<Resolution> {
    const mem = this.opts.memorySystem;
    const lang = intent.language;
    const path: ResolutionPath =
      event.source === 'EVALUATOR_HUD_SIMULATOR' ? 'SIMULATOR' : 'EDGE_BUFFER';
    if (!mem) return { response: '', path };

    if (route.type === 'confirm') {
      if (route.answer === 'no') return { response: composeForgetCancelled(lang), path };
      const { placeId, placeName } = route.pending;
      if (placeId) {
        await mem.forgetPlace(placeId);
        return { response: composeForgetDone(placeName, lang), path };
      }
      await mem.forgetAll();
      return { response: composeForgetDone(null, lang), path, skipTurn: true };
    }

    if (route.type === 'taught') {
      const taught = mem.longTerm.findTaughtByName(route.name);
      if (!taught) return { response: '', path };
      const answer = mem.findTaught(taught, lang);
      return { response: answer.text, path, subject: answer.subject };
    }

    const { intent: m } = route;
    switch (m.kind) {
      case 'WHERE_AM_I': {
        const a = mem.whereAmI(lang);
        return { response: a.text, path, subject: a.subject };
      }
      case 'WHERE_SITTING': {
        const a = mem.whereSitting(lang);
        return { response: a.text, path, subject: a.subject };
      }
      case 'FOLLOW_UP': {
        const a = mem.followUp(m.direction ?? 'near', lang);
        return { response: a.text, path, subject: a.subject };
      }
      case 'TEACH_OBJECT': {
        const a = mem.teach(m.name ?? '', m.canonical ?? null, lang);
        return { response: a.text, path, subject: a.subject };
      }
      case 'NAME_PLACE': {
        const a = mem.namePlace(m.name ?? '', lang);
        return { response: a.text, path };
      }
      case 'RECALL_SUMMARY': {
        const a = mem.summary(lang);
        return { response: a.text, path };
      }
      case 'FORGET_ALL':
        this.pendingForget = { placeId: null, placeName: null, at: this.now() };
        return { response: composeForgetConfirm(null, lang), path };
      case 'FORGET_PLACE': {
        const place = mem.resolvePlaceForForget(m.name ?? null);
        if (!place) return { response: composePlaceUnknown(lang), path };
        const placeName = mem.displayPlaceName(place.name);
        this.pendingForget = { placeId: place.id, placeName, at: this.now() };
        return { response: composeForgetConfirm(placeName, lang), path };
      }
    }
  }

  /** Scene graph, place and recent turns for the VLM prompt (empty without memory). */
  private cloudContext(): Pick<
    CloudInspectionInput,
    'sceneGraph' | 'placeContext' | 'recentTurns'
  > {
    const mem = this.opts.memorySystem;
    if (!mem) return {};
    const sceneGraph: CloudSceneItem[] = mem.sceneGraph();
    return {
      sceneGraph,
      placeContext: mem.placeContext(),
      recentTurns: mem.conversation.recent().map(({ user, assistant }) => ({ user, assistant })),
    };
  }
}

function smallTalkIntentPayload(kind: SmallTalkKind, event: SpeechIngestionEvent): IntentPayload {
  return {
    intent: 'GENERAL_CHAT',
    routeTarget: 'INTERNAL_COMMAND',
    targetEntity: `smalltalk:${kind}`,
    language: event.detectedLanguage,
    rawQuery: event.cleanedTranscript,
    isAcousticallyValid: true,
  };
}

function guideIntentPayload(command: GuideCommand, event: SpeechIngestionEvent): IntentPayload {
  const target = command.kind === 'START' && command.target ? `:${command.target}` : '';
  return {
    intent: 'NAVIGATION_GUIDE',
    routeTarget: 'INTERNAL_COMMAND',
    targetEntity: `guide:${command.kind}${target}`,
    language: event.detectedLanguage,
    rawQuery: event.cleanedTranscript,
    isAcousticallyValid: true,
  };
}

function privacyIntentPayload(event: SpeechIngestionEvent): IntentPayload {
  return {
    intent: 'UNKNOWN_FALLBACK',
    routeTarget: 'INTERNAL_COMMAND',
    targetEntity: 'privacy:CONSENT',
    language: event.detectedLanguage,
    rawQuery: event.cleanedTranscript,
    isAcousticallyValid: true,
  };
}

function memoryIntentPayload(route: MemoryRoute, event: SpeechIngestionEvent): MemoryIntentPayload {
  const base = {
    language: event.detectedLanguage,
    rawQuery: event.cleanedTranscript,
    isAcousticallyValid: true,
  };
  if (route.type === 'taught') {
    return {
      ...base,
      intent: 'FIND_OBJECT',
      routeTarget: 'EDGE_SPATIAL_BUFFER',
      targetEntity: route.name,
      memoryIntent: 'FIND_TAUGHT',
    };
  }
  const kind =
    route.type === 'confirm' ? `CONFIRM_${route.answer.toUpperCase()}` : route.intent.kind;
  if (kind === 'WHERE_AM_I' || kind === 'WHERE_SITTING' || kind === 'FOLLOW_UP') {
    return {
      ...base,
      intent: 'SCENE_SUMMARY',
      routeTarget: 'EDGE_SPATIAL_BUFFER',
      memoryIntent: kind,
    };
  }
  return {
    ...base,
    intent: 'UNKNOWN_FALLBACK',
    routeTarget: 'INTERNAL_COMMAND',
    targetEntity: `memory:${kind}`,
    memoryIntent: kind,
  };
}
