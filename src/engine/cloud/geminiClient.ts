import { DRISHTI_CONFIG } from '../../config/constants';
import type {
  CloudVLMErrorCode,
  CloudVLMResponse,
  GeminiGenerateContentResponse,
  GeminiInspectionRequest,
  LanguageTag,
} from '../../contracts';
import { countWords } from '../audio/brevity';
import { composeCloudErrorResponse, sanitizeSpokenAnswer } from '../audio/responseComposer';

export interface GeminiClientOptions {
  apiKey: string | undefined;
  model?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  isOnline?: () => boolean;
  clock?: () => number;
}

export interface GeminiInspectionInput {
  base64Jpeg: string;
  query: string;
  language: LanguageTag;
  frameCaptureMs: number;
}

const LANGUAGE_INSTRUCTION: Readonly<Record<LanguageTag, string>> = {
  'hi-IN': 'Hindi written in Roman script (Hinglish)',
  'gu-IN': 'Gujarati written in Roman script',
  'en-IN': 'simple Indian English',
};

const DEFAULT_TIMEOUT_MS = 8000;
const API_ROOT = 'https://generativelanguage.googleapis.com/v1beta/models';

/** System prompt from TRD §6.2 Path B, with the language made explicit for the model. */
export function buildInspectionPrompt(query: string, language: LanguageTag): string {
  return [
    'You are Drishti-Vani, a voice visual assistant for a blind user in India.',
    `Inspect the image and answer the user's question directly in ${LANGUAGE_INSTRUCTION[language]}.`,
    'ABSOLUTE RULES:',
    '1. Deliver the answer in exactly 1 or 2 short sentences.',
    '2. Maximum 15 words.',
    "3. No conversational filler (do not say 'I see', 'Looking at the image').",
    '4. If reading Indian currency or medicine, state the exact denomination or drug name clearly.',
    `User Question: "${query}"`,
  ].join('\n');
}

export function buildInspectionRequest(
  base64Jpeg: string,
  query: string,
  language: LanguageTag,
): GeminiInspectionRequest {
  return {
    contents: [
      {
        parts: [
          { text: buildInspectionPrompt(query, language) },
          { inlineData: { mimeType: 'image/jpeg', data: base64Jpeg } },
        ],
      },
    ],
    generationConfig: {
      temperature: DRISHTI_CONFIG.CLOUD.TEMPERATURE,
      maxOutputTokens: DRISHTI_CONFIG.CLOUD.MAX_OUTPUT_TOKENS,
      topP: DRISHTI_CONFIG.CLOUD.TOP_P,
    },
  };
}

function isGenerateContentResponse(value: unknown): value is GeminiGenerateContentResponse {
  return typeof value === 'object' && value !== null;
}

export function extractAnswerText(response: GeminiGenerateContentResponse): string | null {
  if (response.promptFeedback?.blockReason) return null;
  const parts = response.candidates?.[0]?.content?.parts ?? [];
  const text = parts
    .map((p) => p.text ?? '')
    .join(' ')
    .trim();
  return text === '' ? null : text;
}

/**
 * Gemini Flash deep-inspection bridge (currency, medicine OCR, open-ended "what is this").
 * Never throws: every failure becomes a CloudVLMResponse with a spoken fallback in the
 * user's language, so the caller always has something brief to say.
 */
export class GeminiClient {
  private readonly apiKey: string | undefined;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly isOnline: () => boolean;
  private readonly clock: () => number;

  constructor(options: GeminiClientOptions) {
    this.apiKey = options.apiKey?.trim() || undefined;
    this.model = options.model?.trim() || DRISHTI_CONFIG.CLOUD.GEMINI_MODEL;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.isOnline =
      options.isOnline ?? (() => typeof navigator === 'undefined' || navigator.onLine);
    this.clock = options.clock ?? (() => performance.now());
  }

  isConfigured(): boolean {
    return this.apiKey !== undefined;
  }

  getModel(): string {
    return this.model;
  }

  async inspect(input: GeminiInspectionInput, signal?: AbortSignal): Promise<CloudVLMResponse> {
    const started = this.clock();
    const fail = (code: CloudVLMErrorCode): CloudVLMResponse =>
      this.errorResponse(code, input, started);

    if (!this.apiKey) return fail('API_KEY_INVALID');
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
      const response = await this.fetchImpl(
        `${API_ROOT}/${encodeURIComponent(this.model)}:generateContent`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.apiKey },
          body: JSON.stringify(
            buildInspectionRequest(input.base64Jpeg, input.query, input.language),
          ),
          signal: controller.signal,
        },
      );

      if (!response.ok) {
        const authFailure = [400, 401, 403, 404].includes(response.status);
        if (authFailure) {
          console.error(`[Gemini] HTTP ${response.status} for model "${this.model}"`);
        }
        return fail(authFailure ? 'API_KEY_INVALID' : 'NETWORK_TIMEOUT');
      }

      const json: unknown = await response.json();
      const text = isGenerateContentResponse(json) ? extractAnswerText(json) : null;
      if (text === null) return fail('VLM_REFUSAL');

      const spokenAnswer = sanitizeSpokenAnswer(text);
      if (spokenAnswer === '') return fail('VLM_REFUSAL');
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
      };
    } catch {
      return fail('NETWORK_TIMEOUT');
    } finally {
      globalThis.clearTimeout(timer);
      signal?.removeEventListener('abort', onExternalAbort);
    }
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

export function createGeminiClientFromEnv(): GeminiClient {
  return new GeminiClient({
    apiKey: import.meta.env.VITE_GEMINI_API_KEY,
    model: import.meta.env.VITE_GEMINI_MODEL,
  });
}
