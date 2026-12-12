/**
 * Indian-language speech synthesis through Sarvam AI (Bulbul). The key stays on the server.
 * Request shape per Sarvam's REST reference (docs.sarvam.ai, text-to-speech/convert):
 * POST /text-to-speech with `api-subscription-key`, JSON { text, target_language_code,
 * model, speaker? }, answered by { request_id, audios: [base64 WAV] }.
 * Check that reference if Sarvam renames fields; model and speaker are configurable.
 */

export const SARVAM_TTS_URL = 'https://api.sarvam.ai/text-to-speech';
export const DEFAULT_SARVAM_MODEL = 'bulbul:v3';

/** Languages the app speaks (src/contracts LanguageTag); all are Sarvam language codes. */
export const TTS_LANGUAGES = [
  'hi-IN',
  'gu-IN',
  'mr-IN',
  'ta-IN',
  'te-IN',
  'bn-IN',
  'kn-IN',
  'ml-IN',
  'pa-IN',
  'en-IN',
] as const;
export type TtsLanguage = (typeof TTS_LANGUAGES)[number];

/** Replies are ≤ 20 words; anything much longer is not app speech. */
export const MAX_TTS_CHARS = 400;

export type TtsBody = { text: string; language: TtsLanguage };

export function validateTtsBody(
  body: unknown,
): { ok: true; value: TtsBody } | { ok: false; message: string } {
  if (typeof body !== 'object' || body === null)
    return { ok: false, message: 'body must be an object' };
  const { text, language } = body as Record<string, unknown>;
  if (typeof text !== 'string' || text.trim() === '')
    return { ok: false, message: 'text is required' };
  if (text.length > MAX_TTS_CHARS)
    return { ok: false, message: `text exceeds ${MAX_TTS_CHARS} characters` };
  if (typeof language !== 'string' || !(TTS_LANGUAGES as readonly string[]).includes(language))
    return { ok: false, message: 'language is not supported' };
  return { ok: true, value: { text: text.trim(), language: language as TtsLanguage } };
}

export interface TtsOptions {
  apiKey: string;
  model: string;
  speaker: string | undefined;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

export type TtsResult =
  { ok: true; audio: Buffer } | { ok: false; kind: 'auth' | 'timeout' | 'error'; status?: number };

export async function callSarvamTts(
  body: TtsBody,
  options: TtsOptions,
  signal?: AbortSignal,
): Promise<TtsResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeout = AbortSignal.timeout(options.timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let res: Response;
  try {
    res = await fetchImpl(SARVAM_TTS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'api-subscription-key': options.apiKey },
      body: JSON.stringify({
        text: body.text,
        target_language_code: body.language,
        model: options.model,
        ...(options.speaker ? { speaker: options.speaker } : {}),
      }),
      signal: combined,
    });
  } catch {
    return { ok: false, kind: timeout.aborted ? 'timeout' : 'error' };
  }
  if (res.status === 401 || res.status === 403)
    return { ok: false, kind: 'auth', status: res.status };
  if (!res.ok) return { ok: false, kind: 'error', status: res.status };
  try {
    const json = (await res.json()) as { audios?: unknown };
    const first = Array.isArray(json.audios) ? json.audios[0] : undefined;
    if (typeof first !== 'string' || first === '') return { ok: false, kind: 'error' };
    return { ok: true, audio: Buffer.from(first, 'base64') };
  } catch {
    return { ok: false, kind: 'error' };
  }
}
