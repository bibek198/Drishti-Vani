import { buildModePrompt } from './prompt.ts';
import { isStructuredMode, type InspectRequest, type StructuredMode } from './validate.ts';

const API_ROOT = 'https://generativelanguage.googleapis.com/v1beta/models';

export const GENERATION_CONFIG = {
  temperature: 0.2,
  topP: 0.8,
  // 20 words is far below this; the headroom covers models that spend output tokens on
  // thinking. The client caps the spoken answer anyway.
  maxOutputTokens: 256,
} as const;

/** JSON answers are longer than 20 words; leave room for thinking tokens too. */
export const STRUCTURED_MAX_OUTPUT_TOKENS = 1024;

const CONFIDENCE_SCHEMA = { type: 'string', enum: ['high', 'medium', 'low'] } as const;
const ISSUE_SCHEMA = { type: 'string', enum: ['blurry', 'partial', 'folded', 'none'] } as const;
const NULLABLE_STRING = { type: ['string', 'null'] } as const;
const COUNT_ITEM = {
  type: 'object',
  properties: {
    denomination: { type: 'integer' },
    count: { type: 'integer', minimum: 0, maximum: 100 },
  },
  required: ['denomination', 'count'],
} as const;

/**
 * JSON Schemas for `generationConfig.responseJsonSchema` (Gemini structured output; uses only
 * the supported subset: type, enum, properties, required, items, minimum/maximum). The server
 * validates the answer again (validate.ts), so the schema is a guide for the model, not trust.
 */
export const READING_JSON_SCHEMAS: Readonly<Record<StructuredMode, object>> = {
  currency: {
    type: 'object',
    properties: {
      notes: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            ...COUNT_ITEM.properties,
            series: { type: 'string', enum: ['new', 'old'] },
          },
          required: ['denomination', 'count'],
        },
      },
      coins: { type: 'array', items: COUNT_ITEM },
      confidence: CONFIDENCE_SCHEMA,
      issue: ISSUE_SCHEMA,
    },
    required: ['notes', 'coins', 'confidence', 'issue'],
  },
  medicine: {
    type: 'object',
    properties: {
      name: NULLABLE_STRING,
      strength: NULLABLE_STRING,
      expiry: { type: ['string', 'null'], description: 'YYYY-MM' },
      mrp: { type: ['number', 'null'] },
      confidence: CONFIDENCE_SCHEMA,
      issue: ISSUE_SCHEMA,
    },
    required: ['name', 'strength', 'expiry', 'mrp', 'confidence', 'issue'],
  },
  bus: {
    type: 'object',
    properties: {
      route: NULLABLE_STRING,
      destination: NULLABLE_STRING,
      confidence: CONFIDENCE_SCHEMA,
      issue: ISSUE_SCHEMA,
    },
    required: ['route', 'destination', 'confidence', 'issue'],
  },
};

export interface GeminiCallOptions {
  apiKey: string;
  model: string;
  timeoutMs: number;
  thinkingLevel?: string | undefined;
  fetchImpl?: typeof fetch;
}

export type GeminiResult =
  | { ok: true; text: string }
  | { ok: false; kind: 'timeout' | 'auth' | 'refusal' | 'upstream'; status?: number };

interface GenerateContentResponse {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
  promptFeedback?: { blockReason?: string };
}

export interface BuildRequestOptions {
  /** Structured modes only: false sends JSON mode without the schema (fallback retry). */
  withSchema?: boolean;
}

export function buildGeminiRequest(
  req: InspectRequest,
  thinkingLevel?: string,
  options: BuildRequestOptions = {},
): object {
  const structured = isStructuredMode(req.mode)
    ? {
        maxOutputTokens: STRUCTURED_MAX_OUTPUT_TOKENS,
        responseMimeType: 'application/json',
        ...(options.withSchema === false
          ? {}
          : { responseJsonSchema: READING_JSON_SCHEMAS[req.mode] }),
      }
    : {};
  return {
    contents: [
      {
        role: 'user',
        parts: [
          { text: buildModePrompt(req) },
          ...(req.imageBase64
            ? [{ inlineData: { mimeType: 'image/jpeg', data: req.imageBase64 } }]
            : []),
        ],
      },
    ],
    generationConfig: {
      ...GENERATION_CONFIG,
      ...structured,
      ...(thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {}),
    },
  };
}

export function extractText(json: unknown): string | null {
  if (typeof json !== 'object' || json === null) return null;
  const res = json as GenerateContentResponse;
  if (res.promptFeedback?.blockReason) return null;
  const text = (res.candidates?.[0]?.content?.parts ?? [])
    .filter((p) => p.thought !== true)
    .map((p) => p.text ?? '')
    .join(' ')
    .trim();
  return text === '' ? null : text;
}

/** Calls generateContent once, with a hard timeout. Never throws. */
export async function callGemini(
  req: InspectRequest,
  opts: GeminiCallOptions,
  signal?: AbortSignal,
): Promise<GeminiResult> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, opts.timeoutMs);
  const onAbort = (): void => {
    controller.abort();
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  const send = (withSchema: boolean): Promise<Response> =>
    fetchImpl(`${API_ROOT}/${encodeURIComponent(opts.model)}:generateContent`, {
      method: 'POST',
      // Key in a header, never in the URL, so it cannot leak into access logs.
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': opts.apiKey },
      body: JSON.stringify(buildGeminiRequest(req, opts.thinkingLevel, { withSchema })),
      signal: controller.signal,
    });

  try {
    let response = await send(true);
    // A model that rejects responseJsonSchema answers 400. Retry once in plain JSON mode (the
    // prompt carries the schema too) within the same deadline, before calling it an auth error.
    if (response.status === 400 && isStructuredMode(req.mode)) response = await send(false);
    if (!response.ok) {
      // 400 also covers an invalid key and an unknown/retired model id.
      const auth = [400, 401, 403, 404].includes(response.status);
      return { ok: false, kind: auth ? 'auth' : 'upstream', status: response.status };
    }
    const text = extractText(await response.json());
    return text === null ? { ok: false, kind: 'refusal' } : { ok: true, text };
  } catch {
    return { ok: false, kind: controller.signal.aborted ? 'timeout' : 'upstream' };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}
