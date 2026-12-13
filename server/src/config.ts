/**
 * Server configuration, read once from the environment. Nothing here is ever sent to the
 * browser: GEMINI_API_KEY stays on the server, which is the whole point of the proxy.
 */

/**
 * Default model: Gemini 3.5 Flash-Lite. A spoken answer has to arrive inside
 * UPSTREAM_TIMEOUT_MS (5 s). Measured 2026-12-13 with one camera frame and the real prompt,
 * Flash-Lite answered in 1.4-3.4 s while gemini-3.8-flash took 15-19 s and always timed out.
 * Google retires model versions regularly (gemini-1.5-flash is gone), so override it with
 * GEMINI_MODEL instead of editing code when this one is deprecated.
 */
export { DEFAULT_SARVAM_MODEL } from './tts.ts';
import { DEFAULT_SARVAM_MODEL } from './tts.ts';
import { DEFAULT_SARVAM_STT_MODEL } from './stt.ts';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

export interface ServerConfig {
  /** Undefined when GEMINI_API_KEY is unset: /api/inspect then answers 503 NOT_CONFIGURED. */
  apiKey: string | undefined;
  model: string;
  port: number;
  host: string;
  /** Exact origins allowed by CORS. Empty means same-origin only (no CORS headers). */
  allowedOrigins: string[];
  /** Requests per device per rolling minute. */
  rateLimitPerMinute: number;
  /** Requests per client IP per rolling minute; a coarse backstop for spoofed device IDs. */
  ipRateLimitPerMinute: number;
  upstreamTimeoutMs: number;
  /** Maximum decoded JPEG size. */
  maxImageBytes: number;
  /** Optional Gemini thinking level (for example "low"); omitted from the request if unset. */
  thinkingLevel: string | undefined;
  /** Sarvam AI key for /api/tts; undefined means TTS answers 503 and the app uses device voices. */
  sarvamApiKey: string | undefined;
  /** Sarvam Bulbul model id (SARVAM_TTS_MODEL). */
  sarvamModel: string;
  /** Optional Sarvam voice name (SARVAM_TTS_SPEAKER); the model default when unset. */
  sarvamSpeaker: string | undefined;
  /** Wispr Flow API key for /api/transcribe (one-tap voice); undefined → 503, the app keeps the Wispr keyboard. */
  wisprApiKey: string | undefined;
  /** Sarvam speech-to-text model for one-tap voice when there is no Wispr key (SARVAM_STT_MODEL). */
  sarvamSttModel: string;
  /** Upstream timeout for Wispr transcription (longer audio than a TTS reply). */
  wisprTimeoutMs: number;
  /** TTS requests per device per rolling minute. */
  ttsRateLimitPerMinute: number;
  /** Trust X-Forwarded-For for the client IP (set when running behind nginx or a load balancer). */
  trustProxy: boolean;
}

function intFrom(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === '') return fallback;
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

function nonEmpty(value: string | undefined): string | undefined {
  const v = value?.trim();
  return v ? v : undefined;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): ServerConfig {
  return {
    apiKey: nonEmpty(env.GEMINI_API_KEY),
    model: nonEmpty(env.GEMINI_MODEL) ?? DEFAULT_GEMINI_MODEL,
    port: intFrom(env.PORT, 8787),
    host: nonEmpty(env.HOST) ?? '0.0.0.0',
    allowedOrigins: (env.ALLOWED_ORIGINS ?? 'http://localhost:5173,http://localhost:3000')
      .split(',')
      .map((o) => o.trim())
      .filter((o) => o !== ''),
    rateLimitPerMinute: intFrom(env.RATE_LIMIT_PER_MINUTE, 20),
    ipRateLimitPerMinute: intFrom(env.IP_RATE_LIMIT_PER_MINUTE, 120),
    upstreamTimeoutMs: intFrom(env.UPSTREAM_TIMEOUT_MS, 5000),
    maxImageBytes: intFrom(env.MAX_IMAGE_BYTES, 2 * 1024 * 1024),
    thinkingLevel: nonEmpty(env.GEMINI_THINKING_LEVEL),
    sarvamApiKey: nonEmpty(env.SARVAM_API_KEY),
    sarvamModel: nonEmpty(env.SARVAM_TTS_MODEL) ?? DEFAULT_SARVAM_MODEL,
    sarvamSpeaker: nonEmpty(env.SARVAM_TTS_SPEAKER),
    wisprApiKey: nonEmpty(env.WISPR_API_KEY),
    sarvamSttModel: nonEmpty(env.SARVAM_STT_MODEL) ?? DEFAULT_SARVAM_STT_MODEL,
    wisprTimeoutMs: intFrom(env.WISPR_TIMEOUT_MS, 8000),
    ttsRateLimitPerMinute: intFrom(env.TTS_RATE_LIMIT_PER_MINUTE, 60),
    trustProxy: ['1', 'true', 'yes'].includes((env.TRUST_PROXY ?? '').trim().toLowerCase()),
  };
}
