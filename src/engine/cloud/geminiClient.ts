import { DRISHTI_CONFIG } from '../../config/constants';
import type { CloudVLMErrorCode, CloudVLMResponse, LanguageTag } from '../../contracts';
import { countWords } from '../audio/brevity';
import { composeCloudErrorResponse, sanitizeSpokenAnswer } from '../audio/responseComposer';
import { cloudConsent } from '../privacy/consent';
import { privacyPhrase } from '../privacy/privacyPhrases';
import type { RedactionStamp } from '../privacy/types';

/**
 * Client for the cloud deep-inspection path (currency, medicine OCR, open-ended "what is
 * this"). The browser never talks to Google and never holds a Gemini key: it posts the frame
 * and context to our proxy (`server/`, POST /api/inspect), which owns GEMINI_API_KEY,
 * GEMINI_MODEL and the VLM system prompt.
 */

export interface GeminiClientOptions {
  /**
   * Proxy base URL. '' means same origin (the Vite dev proxy, or nginx in Docker forwards
   * /api to the proxy). null disables the cloud path, so isConfigured() is false.
   */
  baseUrl: string | null;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  isOnline?: () => boolean;
  clock?: () => number;
  /** Stable anonymous id sent as X-Device-Id for per-device rate limiting. */
  getDeviceId?: () => string;
  /** Privacy gate (DPDP consent + redaction proof). Omitted = no gate (tests, tools). */
  privacy?: CloudPrivacyPolicy;
}

export interface CloudPrivacyPolicy {
  /** Cloud processing consent; false = nothing is sent. */
  hasConsent: () => boolean;
  /** Refuse frames without a 'redacted' stamp from captureFrameForUpload. */
  requireRedaction: boolean;
}

export interface GeminiInspectionInput {
  /** JPEG frame; '' only in 'chat' mode, when the camera is off or behind the curtain. */
  base64Jpeg: string;
  query: string;
  language: LanguageTag;
  frameCaptureMs: number;
  /** Face-redaction proof from captureFrameForUpload (see redactBeforeUpload). */
  redaction?: RedactionStamp;
  /** Tracked objects from on-device memory, user-relative. */
  sceneGraph?: Array<{
    label: string;
    direction: 'left' | 'ahead' | 'right' | 'behind';
    distanceSteps: number | null;
    lastSeenMsAgo: number;
  }>;
  /** Where the user is, from place memory (for example "kitchen, near the fridge"). */
  placeContext?: string;
  /** Previous question/answer pairs, oldest first. Only the last 3 are sent. */
  recentTurns?: Array<{ user: string; assistant: string }>;
  /** Reading mode (v2 §2.5). currency/medicine/bus answers carry `structured` JSON. */
  mode?: InspectMode;
}

/**
 * POST /api/inspect `mode`. 'general' (the default) is not sent. 'chat' is a polite answer to
 * any question, with the frame as optional context.
 */
export type InspectMode = 'general' | 'chat' | 'currency' | 'medicine' | 'bus' | 'document';

/**
 * CloudVLMResponse plus the proxy's validated reading JSON, when the request had a structured
 * mode. `structured` is left unparsed here; src/engine/reading/parse.ts checks it again.
 */
export interface GeminiInspectionResult extends CloudVLMResponse {
  structured?: unknown;
}

/** POST /api/inspect body. Field names are the proxy contract (see server/src/validate.ts). */
export interface InspectRequestBody {
  imageBase64?: string;
  query: string;
  language: LanguageTag;
  sceneGraph?: GeminiInspectionInput['sceneGraph'];
  placeContext?: string;
  recentTurns?: GeminiInspectionInput['recentTurns'];
  mode?: InspectMode;
}

export const INSPECT_PATH = '/api/inspect';
const DEVICE_ID_STORAGE_KEY = 'drishti-vani.deviceId';
/** Proxy limits (server/src/validate.ts). Trimming here keeps a long history from failing. */
const MAX_TEXT_CHARS = 500;
const MAX_LABEL_CHARS = 64;
const MAX_SCENE_OBJECTS = 50;
const MAX_TURNS = 3;

const DISABLED_BASE_URLS: ReadonlySet<string> = new Set(['off', 'none', 'false', 'disabled']);

// ───────────────────────────── privacy ─────────────────────────────

export interface RedactableFrame {
  base64Jpeg: string;
  redaction?: RedactionStamp;
}

/**
 * Privacy hook: the last check on every frame right before it leaves the device.
 *
 * Faces are pixelated on the capture canvas BEFORE JPEG encoding (captureFrameForUpload in
 * frameCapture.ts, src/engine/privacy/faceRedaction.ts), and ID documents are screened by
 * local OCR in the QueryEngine. A JPEG cannot be redacted after the fact, so this hook
 * verifies the redaction proof instead: it returns null (do not upload) when the frame is
 * empty, its redaction was unavailable, or `requireRedaction` is set and there is no proof.
 */
export function redactBeforeUpload<T extends RedactableFrame>(
  frame: T,
  requireRedaction = false,
): T | null {
  if (frame.base64Jpeg === '') return null;
  if (frame.redaction) return frame.redaction.status === 'redacted' ? frame : null;
  return requireRedaction ? null : frame;
}

/** A chat request without a frame: nothing visual leaves the device, so no redaction check. */
function isImageFreeChat(input: GeminiInspectionInput): boolean {
  return input.mode === 'chat' && input.base64Jpeg === '';
}

// ───────────────────────────── device id ─────────────────────────────

let memoryDeviceId: string | null = null;

function randomId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined') crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Anonymous per-install id, persisted in localStorage. It only keys the proxy's rate limiter;
 * it is not tied to the user. Falls back to a per-session id when storage is unavailable.
 */
export function getOrCreateDeviceId(
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = typeof localStorage === 'undefined'
    ? null
    : localStorage,
): string {
  try {
    const stored = storage?.getItem(DEVICE_ID_STORAGE_KEY);
    if (stored && /^[A-Za-z0-9_-]{8,128}$/.test(stored)) return stored;
    const id = memoryDeviceId ?? randomId();
    storage?.setItem(DEVICE_ID_STORAGE_KEY, id);
    memoryDeviceId = id;
    return id;
  } catch {
    // Private mode or storage disabled.
    memoryDeviceId ??= randomId();
    return memoryDeviceId;
  }
}

// ───────────────────────────── request / response ─────────────────────────────

function clip(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) : text;
}

export function buildInspectRequestBody(input: GeminiInspectionInput): InspectRequestBody {
  const body: InspectRequestBody = {
    ...(input.base64Jpeg !== '' ? { imageBase64: input.base64Jpeg } : {}),
    query: clip(input.query, MAX_TEXT_CHARS),
    language: input.language,
  };
  if (input.sceneGraph && input.sceneGraph.length > 0) {
    body.sceneGraph = input.sceneGraph.slice(0, MAX_SCENE_OBJECTS).map((o) => ({
      label: clip(o.label, MAX_LABEL_CHARS),
      direction: o.direction,
      distanceSteps: o.distanceSteps,
      lastSeenMsAgo: Math.max(0, Math.round(o.lastSeenMsAgo)),
    }));
  }
  if (input.placeContext?.trim()) body.placeContext = clip(input.placeContext, MAX_TEXT_CHARS);
  if (input.recentTurns && input.recentTurns.length > 0) {
    body.recentTurns = input.recentTurns.slice(-MAX_TURNS).map((t) => ({
      user: clip(t.user, MAX_TEXT_CHARS),
      assistant: clip(t.assistant, MAX_TEXT_CHARS),
    }));
  }
  if (input.mode && input.mode !== 'general') body.mode = input.mode;
  return body;
}

interface ProxyBody {
  spokenAnswer?: unknown;
  structured?: unknown;
  error?: { code?: unknown };
}

function asProxyBody(value: unknown): ProxyBody {
  return typeof value === 'object' && value !== null ? value : {};
}

/** Maps a proxy failure to the spoken fallback category. */
export function errorCodeForProxyFailure(status: number, proxyCode: unknown): CloudVLMErrorCode {
  if (proxyCode === 'NOT_CONFIGURED' || proxyCode === 'UPSTREAM_AUTH') return 'API_KEY_INVALID';
  if (proxyCode === 'VLM_REFUSAL') return 'VLM_REFUSAL';
  // 404/405: no proxy behind this origin (for example a static-only deployment).
  if ([401, 403, 404, 405, 503].includes(status)) return 'API_KEY_INVALID';
  if ([400, 413, 415, 422].includes(status)) return 'VLM_REFUSAL';
  return 'NETWORK_TIMEOUT'; // 429, 502, 504, other 5xx
}

/**
 * Cloud inspection bridge. Never throws: every failure becomes a CloudVLMResponse with a
 * spoken fallback in the user's language, so the caller always has something brief to say.
 *
 * isConfigured(): true when the client has a proxy to call, i.e. `baseUrl` is not null.
 * createGeminiClientFromEnv() sets it from VITE_API_BASE_URL: unset or empty → same-origin
 * proxy (configured); "off" / "none" / "false" / "disabled" → not configured (for static
 * hosts such as GitHub Pages that have no /api). Whether the proxy itself has a Gemini key
 * is only known per request: a keyless proxy answers 503 NOT_CONFIGURED, which is spoken as
 * the API_KEY_INVALID ("cloud unavailable") fallback.
 */
export class GeminiClient {
  private readonly endpoint: string | null;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly isOnline: () => boolean;
  private readonly clock: () => number;
  private readonly getDeviceId: () => string;
  private readonly privacy: CloudPrivacyPolicy | null;

  constructor(options: GeminiClientOptions) {
    this.endpoint =
      options.baseUrl === null
        ? null
        : `${options.baseUrl.trim().replace(/\/+$/, '')}${INSPECT_PATH}`;
    this.timeoutMs = options.timeoutMs ?? DRISHTI_CONFIG.CLOUD.TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.isOnline =
      options.isOnline ?? (() => typeof navigator === 'undefined' || navigator.onLine);
    this.clock = options.clock ?? (() => performance.now());
    this.getDeviceId = options.getDeviceId ?? (() => getOrCreateDeviceId());
    this.privacy = options.privacy ?? null;
  }

  isConfigured(): boolean {
    return this.endpoint !== null;
  }

  getEndpoint(): string | null {
    return this.endpoint;
  }

  async inspect(
    input: GeminiInspectionInput,
    signal?: AbortSignal,
  ): Promise<GeminiInspectionResult> {
    const started = this.clock();
    const fail = (code: CloudVLMErrorCode): CloudVLMResponse =>
      this.errorResponse(code, input, started);

    if (this.endpoint === null) return fail('API_KEY_INVALID');
    const blocked = this.privacyBlock(input, started);
    if (blocked) return blocked;
    if (!this.isOnline()) return fail('NETWORK_TIMEOUT');

    const controller = new AbortController();
    const onExternalAbort = (): void => {
      controller.abort();
    };
    signal?.addEventListener('abort', onExternalAbort, { once: true });
    const timer = globalThis.setTimeout(() => {
      controller.abort();
    }, this.timeoutMs);

    try {
      const response = await this.fetchImpl(this.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Device-Id': this.getDeviceId() },
        body: JSON.stringify(buildInspectRequestBody(input)),
        signal: controller.signal,
      });

      if (!response.ok) {
        let proxyCode: unknown;
        try {
          proxyCode = asProxyBody(await response.json()).error?.code;
        } catch {
          proxyCode = undefined;
        }
        const code = errorCodeForProxyFailure(response.status, proxyCode);
        if (code === 'API_KEY_INVALID') {
          console.error(
            `[Cloud] proxy HTTP ${response.status}${typeof proxyCode === 'string' ? ` ${proxyCode}` : ''}`,
          );
        }
        return fail(code);
      }

      const proxyBody = asProxyBody(await response.json());
      const answer = proxyBody.spokenAnswer;
      const structured = proxyBody.structured;
      const hasStructured = structured !== undefined && structured !== null;
      if (typeof answer !== 'string' && !hasStructured) return fail('VLM_REFUSAL');
      const spokenAnswer = typeof answer === 'string' ? sanitizeSpokenAnswer(answer) : '';
      if (spokenAnswer === '' && !hasStructured) return fail('VLM_REFUSAL');
      const network = this.clock() - started;
      return {
        spokenAnswer,
        wordCount: countWords(spokenAnswer),
        language: input.language,
        timing: {
          frameCaptureMs: input.frameCaptureMs,
          networkRoundtripMs: network,
          totalLatencyMs: input.frameCaptureMs + network,
        },
        ...(hasStructured ? { structured } : {}),
      };
    } catch {
      return fail('NETWORK_TIMEOUT');
    } finally {
      globalThis.clearTimeout(timer);
      signal?.removeEventListener('abort', onExternalAbort);
    }
  }

  /** Consent + redaction gate. Nothing is fetched when this returns a response. */
  private privacyBlock(input: GeminiInspectionInput, started: number): CloudVLMResponse | null {
    let spoken: string | null = null;
    if (this.privacy && !this.privacy.hasConsent()) {
      spoken = privacyPhrase('CONSENT_PROMPT', input.language);
    } else if (
      !isImageFreeChat(input) &&
      !redactBeforeUpload(input, this.privacy?.requireRedaction ?? false)
    ) {
      spoken = privacyPhrase('FACE_CHECK_UNAVAILABLE', input.language);
    }
    if (spoken === null) return null;
    const network = this.clock() - started;
    return {
      spokenAnswer: spoken,
      wordCount: countWords(spoken),
      language: input.language,
      timing: {
        frameCaptureMs: input.frameCaptureMs,
        networkRoundtripMs: network,
        totalLatencyMs: input.frameCaptureMs + network,
      },
      // No dedicated contract code exists for "blocked for privacy"; VLM_REFUSAL is the
      // closest ("could not answer"), and the spoken text explains why.
      error: { code: 'VLM_REFUSAL', fallbackSpokenText: spoken },
    };
  }

  private errorResponse(
    code: CloudVLMErrorCode,
    input: GeminiInspectionInput,
    started: number,
  ): CloudVLMResponse {
    const fallbackSpokenText = composeCloudErrorResponse(code, input.language);
    const network = this.clock() - started;
    return {
      spokenAnswer: fallbackSpokenText,
      wordCount: countWords(fallbackSpokenText),
      language: input.language,
      timing: {
        frameCaptureMs: input.frameCaptureMs,
        networkRoundtripMs: network,
        totalLatencyMs: input.frameCaptureMs + network,
      },
      error: { code, fallbackSpokenText },
    };
  }
}

/** Resolves VITE_API_BASE_URL to a proxy base URL, or null when cloud inspection is off. */
export function resolveApiBaseUrl(raw: string | undefined): string | null {
  const value = (raw ?? '').trim();
  return DISABLED_BASE_URLS.has(value.toLowerCase()) ? null : value;
}

export function createGeminiClientFromEnv(): GeminiClient {
  return new GeminiClient({
    baseUrl: resolveApiBaseUrl(import.meta.env.VITE_API_BASE_URL),
    privacy: { hasConsent: () => cloudConsent.hasConsent(), requireRedaction: true },
  });
}
