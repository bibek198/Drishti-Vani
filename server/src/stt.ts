/**
 * Speech to text through Sarvam AI (Saarika), used for one-tap voice on phones when no Wispr
 * Flow API key is configured. Same key as Bulbul TTS (SARVAM_API_KEY); audio is not stored.
 * POST https://api.sarvam.ai/speech-to-text, multipart { file: WAV, model, language_code },
 * header api-subscription-key, answered by { transcript, language_code }.
 */

export const SARVAM_STT_URL = 'https://api.sarvam.ai/speech-to-text';
export const DEFAULT_SARVAM_STT_MODEL = 'saarika:v2.5';

export interface SttOptions {
  apiKey: string;
  model: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

export type SttResult =
  | { ok: true; text: string; detectedLanguage: string | null }
  | { ok: false; kind: 'auth' | 'timeout' | 'error'; status?: number };

export async function callSarvamStt(
  wavBase64: string,
  options: SttOptions,
  signal?: AbortSignal,
): Promise<SttResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeout = AbortSignal.timeout(options.timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const form = new FormData();
  form.append('file', new Blob([Buffer.from(wavBase64, 'base64')], { type: 'audio/wav' }), 'q.wav');
  form.append('model', options.model);
  // Users mix Hindi, Gujarati and English: let Sarvam detect the language.
  form.append('language_code', 'unknown');
  let res: Response;
  try {
    res = await fetchImpl(SARVAM_STT_URL, {
      method: 'POST',
      headers: { 'api-subscription-key': options.apiKey },
      body: form,
      signal: combined,
    });
  } catch {
    return { ok: false, kind: timeout.aborted ? 'timeout' : 'error' };
  }
  if (res.status === 401 || res.status === 403)
    return { ok: false, kind: 'auth', status: res.status };
  if (!res.ok) return { ok: false, kind: 'error', status: res.status };
  try {
    const json = (await res.json()) as { transcript?: unknown; language_code?: unknown };
    if (typeof json.transcript !== 'string') return { ok: false, kind: 'error' };
    return {
      ok: true,
      text: json.transcript.trim(),
      detectedLanguage: typeof json.language_code === 'string' ? json.language_code : null,
    };
  } catch {
    return { ok: false, kind: 'error' };
  }
}
