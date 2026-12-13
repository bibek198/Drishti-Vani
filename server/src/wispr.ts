/**
 * Speech to text through the Wispr Flow API (api-docs.wisprflow.ai). The key stays on the
 * server; the phone records one question and sends it here.
 *
 * REST with API key auth: POST /api/v1/dash/api, `Authorization: Bearer <key>`, JSON
 * { audio: base64 16 kHz WAV, language?: ISO 639-1 codes, context?: {...} }, answered by
 * { id, text, detected_language, total_time, generated_tokens }. GET /warmup_dash opens the
 * connection ahead of the request ("As soon as the user starts a dictation, send a request
 * to the warmup endpoint").
 *
 * Audio is neither logged nor stored.
 */

export const WISPR_TRANSCRIBE_URL = 'https://platform-api.wisprflow.ai/api/v1/dash/api';
export const WISPR_WARMUP_URL = 'https://platform-api.wisprflow.ai/api/v1/dash/warmup_dash';

/** Questions are short; 30 s of 16 kHz mono PCM16 is ~0.96 MB, ~1.3 MB as base64. */
export const MAX_AUDIO_BASE64_CHARS = 1_400_000;

/** App language tags → Wispr language codes (ISO 639-1). */
const LANGUAGE_CODES: Readonly<Record<string, string>> = {
  'hi-IN': 'hi',
  'gu-IN': 'gu',
  'en-IN': 'en',
  'mr-IN': 'mr',
  'ta-IN': 'ta',
  'te-IN': 'te',
  'bn-IN': 'bn',
  'kn-IN': 'kn',
  'ml-IN': 'ml',
  'pa-IN': 'pa',
};

/**
 * Words users say to Drishti, so Wispr spells them the way the intent router expects
 * (Hinglish is romanized).
 */
export const DICTIONARY = [
  'Drishti',
  'kahan hai',
  'saamne kya hai',
  'rasta saaf hai',
  'parda lagao',
  'parda hatao',
  'guide karo',
  'ruko',
  'yaad rakho',
  'kya yaad hai',
  'paise gino',
  'dawai padho',
  'kem cho',
  'kya che',
];

export type TranscribeBody = { audio: string; language: string | null };

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export function validateTranscribeBody(
  body: unknown,
): { ok: true; value: TranscribeBody } | { ok: false; message: string } {
  if (typeof body !== 'object' || body === null)
    return { ok: false, message: 'body must be an object' };
  const { audio, language } = body as Record<string, unknown>;
  if (typeof audio !== 'string' || audio.length < 64)
    return { ok: false, message: 'audio is required' };
  if (audio.length > MAX_AUDIO_BASE64_CHARS) return { ok: false, message: 'audio is too long' };
  if (!BASE64.test(audio)) return { ok: false, message: 'audio must be base64' };
  // A WAV file starts with "RIFF" ("UklGR" in base64).
  if (!audio.startsWith('UklGR')) return { ok: false, message: 'audio must be a WAV file' };
  if (language !== undefined && language !== null) {
    if (typeof language !== 'string' || !(language in LANGUAGE_CODES))
      return { ok: false, message: 'language is not supported' };
  }
  return { ok: true, value: { audio, language: typeof language === 'string' ? language : null } };
}

/**
 * Languages Wispr should expect: the user's language plus English (Indians mix them), or
 * Hindi + English + Gujarati when unknown. More than one code keeps autodetection on.
 */
export function wisprLanguages(language: string | null): string[] {
  const code = language ? LANGUAGE_CODES[language] : undefined;
  if (!code) return ['hi', 'en', 'gu'];
  return code === 'en' ? ['en', 'hi'] : [code, 'en'];
}

export interface WisprOptions {
  apiKey: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

export type TranscribeResult =
  | { ok: true; text: string; detectedLanguage: string | null }
  | { ok: false; kind: 'auth' | 'timeout' | 'error'; status?: number };

export async function callWisprTranscribe(
  body: TranscribeBody,
  options: WisprOptions,
  signal?: AbortSignal,
): Promise<TranscribeResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeout = AbortSignal.timeout(options.timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let res: Response;
  try {
    res = await fetchImpl(WISPR_TRANSCRIBE_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${options.apiKey}`,
      },
      body: JSON.stringify({
        audio: body.audio,
        language: wisprLanguages(body.language),
        context: {
          app: { name: 'Drishti-Vani', type: 'ai' },
          dictionary_context: DICTIONARY,
        },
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
    const json = (await res.json()) as { text?: unknown; detected_language?: unknown };
    if (typeof json.text !== 'string') return { ok: false, kind: 'error' };
    return {
      ok: true,
      text: json.text.trim(),
      detectedLanguage: typeof json.detected_language === 'string' ? json.detected_language : null,
    };
  } catch {
    return { ok: false, kind: 'error' };
  }
}

/** Opens the TLS connection to Wispr before the audio arrives. Never throws. */
export async function warmUpWispr(options: WisprOptions): Promise<boolean> {
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl(WISPR_WARMUP_URL, {
      method: 'GET',
      headers: { Authorization: `Bearer ${options.apiKey}` },
      signal: AbortSignal.timeout(options.timeoutMs),
    });
    await res.body?.cancel();
    return res.ok;
  } catch {
    return false;
  }
}
