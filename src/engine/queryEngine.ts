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
import type { SpeakOutcome, SpeechPriority } from './audio/acousticMutex';
import { readPrivacyCommand, resolveIntent } from './audio/intentRouter';
import {
  composeCameraUnavailableResponse,
  composeClearanceResponse,
  composeCloudErrorResponse,
  composeCurtainBlockedResponse,
  composeFindResponse,
  composePrivacyResponse,
  composeSceneSummary,
} from './audio/responseComposer';
import type { CapturedFrame } from './cloud/frameCapture';
import type { GeminiInspectionInput } from './cloud/geminiClient';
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

export interface CloudInspector {
  inspect(input: GeminiInspectionInput, signal?: AbortSignal): Promise<CloudVLMResponse>;
}

export interface QueryEngineOptions {
  bus: DrishtiEventBus;
  memory: SpatialMemoryView;
  speech: SpeechOutput;
  cloud: CloudInspector | null;
  /** Grabs the current camera frame; null when the camera is not delivering frames. */
  captureFrame: () => CapturedFrame | null;
  isCurtainEnabled: () => boolean;
  /** Applies the privacy curtain to camera, vision and safety subsystems. */
  setCurtainEnabled: (enabled: boolean) => void;
  now?: () => number;
}

interface Resolution {
  response: string;
  path: ResolutionPath;
  cloudError?: CloudVLMErrorCode;
}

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

  constructor(options: QueryEngineOptions) {
    this.opts = options;
    this.now = options.now ?? (() => Date.now());
  }

  start(): void {
    if (this.unsubscribe) return;
    this.unsubscribe = this.opts.bus.on('speech:ingested', (event) => {
      void this.handle(event);
    });
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.inflight?.abort();
    this.inflight = null;
  }

  /** Language of the most recent query (emergency alerts follow it). */
  getLastLanguage(): LanguageTag {
    return this.lastLanguage;
  }

  /** Processes one accepted utterance end-to-end. Resolves once the reply is handed off. */
  async handle(event: SpeechIngestionEvent): Promise<void> {
    const seq = ++this.sequence;
    this.inflight?.abort();
    this.inflight = null;

    const intent = resolveIntent(event.cleanedTranscript, event.detectedLanguage);
    this.lastLanguage = intent.language;
    this.opts.bus.emit('intent:resolved', intent);

    const resolution = await this.resolve(intent, event, seq);
    if (resolution === null || seq !== this.sequence) return; // superseded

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

      default:
        break;
    }

    if (this.opts.isCurtainEnabled()) {
      return { response: composeCurtainBlockedResponse(lang), path: edgePath };
    }

    if (intent.routeTarget === 'CLOUD_GEMINI_VLM') {
      return this.resolveCloud(intent, seq);
    }

    const memory = this.opts.memory;
    const now = this.now();
    switch (intent.intent) {
      case 'FIND_OBJECT': {
        const label = intent.targetEntity ?? '';
        return {
          response: composeFindResponse(label, memory.findByLabel(label, now), lang),
          path: edgePath,
        };
      }
      case 'CLEARANCE_CHECK':
        return {
          response: composeClearanceResponse(memory.getActive(now), lang, memory.isLowLight()),
          path: edgePath,
        };
      case 'SCENE_SUMMARY':
      default:
        return {
          response: composeSceneSummary(memory.getActive(now), lang, memory.isLowLight()),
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
    const frame = this.opts.captureFrame();
    if (!frame) {
      return { response: composeCameraUnavailableResponse(lang), path: 'GEMINI_VLM' };
    }

    const controller = new AbortController();
    this.inflight = controller;
    const result = await this.opts.cloud.inspect(
      {
        base64Jpeg: frame.base64,
        query: intent.rawQuery,
        language: lang,
        frameCaptureMs: frame.captureMs,
      },
      controller.signal,
    );
    if (seq !== this.sequence || controller.signal.aborted) return null;
    this.inflight = null;

    return {
      response: result.spokenAnswer,
      path: 'GEMINI_VLM',
      ...(result.error ? { cloudError: result.error.code } : {}),
    };
  }
}
