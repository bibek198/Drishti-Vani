import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ServerConfig } from './config.ts';
import { callGemini } from './gemini.ts';
import { RateLimiter } from './rateLimit.ts';
import { callSarvamTts, validateTtsBody } from './tts.ts';
import { callSarvamStt } from './stt.ts';
import { callWisprTranscribe, validateTranscribeBody, warmUpWispr } from './wispr.ts';
import {
  isStructuredMode,
  parseModelJson,
  summarizeStructured,
  validateInspectBody,
  validateStructured,
} from './validate.ts';

export type ErrorCode =
  | 'BAD_REQUEST'
  | 'INVALID_DEVICE_ID'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'PAYLOAD_TOO_LARGE'
  | 'RATE_LIMITED'
  | 'NOT_CONFIGURED'
  | 'UPSTREAM_AUTH'
  | 'UPSTREAM_TIMEOUT'
  | 'UPSTREAM_ERROR'
  | 'VLM_REFUSAL'
  | 'NOT_FOUND'
  | 'METHOD_NOT_ALLOWED';

export interface AppDeps {
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** One line per request. Never receives the image, the query or any key. */
  log?: (line: string) => void;
}

const DEVICE_ID = /^[A-Za-z0-9_-]{8,128}$/;
/** JSON overhead allowed on top of the base64 image (prompt context, field names). */
const BODY_OVERHEAD_BYTES = 64 * 1024;

class HttpError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  constructor(status: number, code: ErrorCode, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/**
 * Privacy headers on every response: answers describe the user's surroundings, so no
 * browser, proxy or CDN may cache them. The proxy itself keeps nothing: the image and the
 * query live only in memory for the duration of one request and are never logged (the log
 * line is method, path, status, outcome and duration; see `finish`).
 */
const PRIVACY_HEADERS: Readonly<Record<string, string>> = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    ...PRIVACY_HEADERS,
    ...headers,
  });
  res.end(JSON.stringify(body));
}

function readBody(req: IncomingMessage, maxBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > maxBytes) {
      reject(new HttpError(413, 'PAYLOAD_TOO_LARGE', 'request body is too large'));
      req.resume();
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    req.on('data', (chunk: Buffer) => {
      if (done) return;
      size += chunk.length;
      if (size > maxBytes) {
        done = true;
        reject(new HttpError(413, 'PAYLOAD_TOO_LARGE', 'request body is too large'));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', (err) => {
      if (done) return;
      done = true;
      reject(err);
    });
  });
}

function clientIp(req: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const fwd = req.headers['x-forwarded-for'];
    const first = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(',')[0]?.trim();
    if (first) return first;
  }
  return req.socket.remoteAddress ?? 'unknown';
}

function corsHeaders(req: IncomingMessage, allowed: readonly string[]): Record<string, string> {
  const origin = req.headers.origin;
  if (!origin || !allowed.includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Device-Id',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
}

/** Collapses whitespace and strips wrapping quotes the model sometimes adds. */
export function tidyAnswer(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .trim();
}

/**
 * Builds the request handler. Kept separate from `listen` so tests can drive it on an
 * ephemeral port with a fake upstream.
 */
export function createApp(
  config: ServerConfig,
  deps: AppDeps = {},
): (req: IncomingMessage, res: ServerResponse) => void {
  const now = deps.now ?? (() => Date.now());
  const log = deps.log ?? ((line: string) => console.log(line));
  const deviceLimiter = new RateLimiter(config.rateLimitPerMinute, 60_000, now);
  const ipLimiter = new RateLimiter(config.ipRateLimitPerMinute, 60_000, now);
  const ttsLimiter = new RateLimiter(config.ttsRateLimitPerMinute, 60_000, now);
  const maxBodyBytes = Math.ceil((config.maxImageBytes * 4) / 3) + BODY_OVERHEAD_BYTES;

  async function inspect(req: IncomingMessage, res: ServerResponse, cors: Record<string, string>) {
    const contentType = req.headers['content-type'] ?? '';
    if (!contentType.toLowerCase().startsWith('application/json'))
      throw new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json');

    const deviceHeader = req.headers['x-device-id'];
    const deviceId = Array.isArray(deviceHeader) ? deviceHeader[0] : deviceHeader;
    if (!deviceId || !DEVICE_ID.test(deviceId))
      throw new HttpError(400, 'INVALID_DEVICE_ID', 'X-Device-Id header is missing or invalid');

    const retryAfter =
      deviceLimiter.hit(`d:${deviceId}`) || ipLimiter.hit(`i:${clientIp(req, config.trustProxy)}`);
    if (retryAfter > 0) {
      req.resume();
      sendJson(
        res,
        429,
        { error: { code: 'RATE_LIMITED', message: 'too many requests' } },
        { ...cors, 'Retry-After': String(retryAfter) },
      );
      return 'RATE_LIMITED';
    }

    if (!config.apiKey) {
      req.resume();
      throw new HttpError(503, 'NOT_CONFIGURED', 'GEMINI_API_KEY is not set on the server');
    }

    const raw = await readBody(req, maxBodyBytes);
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new HttpError(400, 'BAD_REQUEST', 'body is not valid JSON');
    }
    const parsed = validateInspectBody(body, config.maxImageBytes);
    if (!parsed.ok) {
      throw new HttpError(
        parsed.status,
        parsed.status === 413 ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST',
        parsed.message,
      );
    }

    // Stop the upstream call if the phone gives up (closed tab, client timeout).
    const aborted = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) aborted.abort();
    });

    const result = await callGemini(
      parsed.value,
      {
        apiKey: config.apiKey,
        model: config.model,
        timeoutMs: config.upstreamTimeoutMs,
        thinkingLevel: config.thinkingLevel,
        fetchImpl: deps.fetchImpl,
      },
      aborted.signal,
    );

    const mode = parsed.value.mode;
    if (result.ok && isStructuredMode(mode)) {
      const structured = validateStructured(mode, parseModelJson(result.text));
      if (!structured) throw new HttpError(422, 'VLM_REFUSAL', 'the model returned invalid JSON');
      const spokenAnswer = summarizeStructured(mode, structured);
      sendJson(res, 200, { spokenAnswer, structured, mode, model: config.model }, cors);
      return 'OK';
    }
    if (result.ok) {
      const spokenAnswer = tidyAnswer(result.text);
      if (spokenAnswer === '') throw new HttpError(422, 'VLM_REFUSAL', 'empty answer');
      sendJson(res, 200, { spokenAnswer, model: config.model }, cors);
      return 'OK';
    }
    switch (result.kind) {
      case 'refusal':
        throw new HttpError(422, 'VLM_REFUSAL', 'the model declined or returned no text');
      case 'timeout':
        throw new HttpError(504, 'UPSTREAM_TIMEOUT', 'Gemini did not answer in time');
      case 'auth':
        log(
          `[inspect] Gemini HTTP ${result.status ?? '?'}: check GEMINI_API_KEY and GEMINI_MODEL="${config.model}"`,
        );
        throw new HttpError(502, 'UPSTREAM_AUTH', 'Gemini rejected the key or model');
      default:
        throw new HttpError(502, 'UPSTREAM_ERROR', 'Gemini is unavailable');
    }
  }

  /** Device id + per-device / per-IP limits shared by the voice endpoints. */
  function voiceGate(
    req: IncomingMessage,
    res: ServerResponse,
    cors: Record<string, string>,
    prefix: string,
  ): 'OK' | 'RATE_LIMITED' {
    const contentType = req.headers['content-type'] ?? '';
    if (!contentType.toLowerCase().startsWith('application/json'))
      throw new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json');
    const deviceHeader = req.headers['x-device-id'];
    const deviceId = Array.isArray(deviceHeader) ? deviceHeader[0] : deviceHeader;
    if (!deviceId || !DEVICE_ID.test(deviceId))
      throw new HttpError(400, 'INVALID_DEVICE_ID', 'X-Device-Id header is missing or invalid');
    const retryAfter =
      ttsLimiter.hit(`${prefix}:${deviceId}`) ||
      ipLimiter.hit(`i:${clientIp(req, config.trustProxy)}`);
    if (retryAfter > 0) {
      req.resume();
      sendJson(
        res,
        429,
        { error: { code: 'RATE_LIMITED', message: 'too many requests' } },
        { ...cors, 'Retry-After': String(retryAfter) },
      );
      return 'RATE_LIMITED';
    }
    return 'OK';
  }

  /**
   * POST /api/transcribe: { audio: base64 16 kHz WAV, language? } → { text } from Wispr Flow.
   * POST /api/transcribe/warmup: opens the Wispr connection when the user taps Ask.
   * Audio and text are never logged.
   */
  async function transcribe(
    req: IncomingMessage,
    res: ServerResponse,
    cors: Record<string, string>,
    warmup: boolean,
  ) {
    if (voiceGate(req, res, cors, warmup ? 'ww' : 'w') === 'RATE_LIMITED') return 'RATE_LIMITED';
    const engine = sttEngine();
    if (!engine) {
      req.resume();
      throw new HttpError(503, 'NOT_CONFIGURED', 'neither WISPR_API_KEY nor SARVAM_API_KEY is set');
    }
    if (engine === 'sarvam') {
      if (warmup) {
        req.resume();
        sendJson(res, 200, { warmed: false }, cors);
        return 'OK';
      }
      return transcribeWithSarvam(req, res, cors);
    }
    const options = {
      apiKey: config.wisprApiKey ?? '',
      timeoutMs: config.wisprTimeoutMs,
      fetchImpl: deps.fetchImpl,
    };
    if (warmup) {
      req.resume();
      const warmed = await warmUpWispr(options);
      sendJson(res, 200, { warmed }, cors);
      return 'OK';
    }
    let body: unknown;
    try {
      body = JSON.parse(await readBody(req, 1_600_000));
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(400, 'BAD_REQUEST', 'body is not valid JSON');
    }
    const parsed = validateTranscribeBody(body);
    if (!parsed.ok) throw new HttpError(400, 'BAD_REQUEST', parsed.message);
    const aborted = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) aborted.abort();
    });
    const result = await callWisprTranscribe(parsed.value, options, aborted.signal);
    if (result.ok) {
      sendJson(res, 200, { text: result.text, language: result.detectedLanguage }, cors);
      return 'OK';
    }
    if (result.kind === 'timeout')
      throw new HttpError(504, 'UPSTREAM_TIMEOUT', 'Wispr did not answer in time');
    if (result.kind === 'auth') {
      log(`[transcribe] Wispr HTTP ${result.status ?? '?'}: check WISPR_API_KEY`);
      throw new HttpError(502, 'UPSTREAM_AUTH', 'Wispr rejected the key');
    }
    throw new HttpError(502, 'UPSTREAM_ERROR', 'Wispr is unavailable');
  }

  /** Wispr Flow API when its key is set; otherwise Sarvam speech-to-text; otherwise none. */
  function sttEngine(): 'wispr' | 'sarvam' | null {
    if (config.wisprApiKey) return 'wispr';
    if (config.sarvamApiKey) return 'sarvam';
    return null;
  }

  async function transcribeWithSarvam(
    req: IncomingMessage,
    res: ServerResponse,
    cors: Record<string, string>,
  ) {
    let body: unknown;
    try {
      body = JSON.parse(await readBody(req, 1_600_000));
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(400, 'BAD_REQUEST', 'body is not valid JSON');
    }
    const parsed = validateTranscribeBody(body);
    if (!parsed.ok) throw new HttpError(400, 'BAD_REQUEST', parsed.message);
    const aborted = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) aborted.abort();
    });
    const result = await callSarvamStt(
      parsed.value.audio,
      {
        apiKey: config.sarvamApiKey ?? '',
        model: config.sarvamSttModel,
        timeoutMs: config.wisprTimeoutMs,
        fetchImpl: deps.fetchImpl,
      },
      aborted.signal,
    );
    if (result.ok) {
      sendJson(res, 200, { text: result.text, language: result.detectedLanguage }, cors);
      return 'OK';
    }
    if (result.kind === 'timeout')
      throw new HttpError(504, 'UPSTREAM_TIMEOUT', 'Sarvam did not answer in time');
    if (result.kind === 'auth') {
      log(
        `[transcribe] Sarvam HTTP ${result.status ?? '?'}: check SARVAM_API_KEY / SARVAM_STT_MODEL`,
      );
      throw new HttpError(502, 'UPSTREAM_AUTH', 'Sarvam rejected the key or model');
    }
    throw new HttpError(502, 'UPSTREAM_ERROR', 'Sarvam is unavailable');
  }

  /** POST /api/tts: { text, language } → audio/wav from Sarvam. Text is never logged. */
  async function tts(req: IncomingMessage, res: ServerResponse, cors: Record<string, string>) {
    const contentType = req.headers['content-type'] ?? '';
    if (!contentType.toLowerCase().startsWith('application/json'))
      throw new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json');
    const deviceHeader = req.headers['x-device-id'];
    const deviceId = Array.isArray(deviceHeader) ? deviceHeader[0] : deviceHeader;
    if (!deviceId || !DEVICE_ID.test(deviceId))
      throw new HttpError(400, 'INVALID_DEVICE_ID', 'X-Device-Id header is missing or invalid');
    const retryAfter =
      ttsLimiter.hit(`t:${deviceId}`) || ipLimiter.hit(`i:${clientIp(req, config.trustProxy)}`);
    if (retryAfter > 0) {
      req.resume();
      sendJson(
        res,
        429,
        { error: { code: 'RATE_LIMITED', message: 'too many requests' } },
        { ...cors, 'Retry-After': String(retryAfter) },
      );
      return 'RATE_LIMITED';
    }
    if (!config.sarvamApiKey) {
      req.resume();
      throw new HttpError(503, 'NOT_CONFIGURED', 'SARVAM_API_KEY is not set on the server');
    }
    let body: unknown;
    try {
      body = JSON.parse(await readBody(req, 8 * 1024));
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(400, 'BAD_REQUEST', 'body is not valid JSON');
    }
    const parsed = validateTtsBody(body);
    if (!parsed.ok) throw new HttpError(400, 'BAD_REQUEST', parsed.message);

    const aborted = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) aborted.abort();
    });
    const result = await callSarvamTts(
      parsed.value,
      {
        apiKey: config.sarvamApiKey,
        model: config.sarvamModel,
        speaker: config.sarvamSpeaker,
        timeoutMs: config.upstreamTimeoutMs,
        fetchImpl: deps.fetchImpl,
      },
      aborted.signal,
    );
    if (result.ok) {
      res.writeHead(200, {
        'Content-Type': 'audio/wav',
        'Content-Length': String(result.audio.length),
        ...PRIVACY_HEADERS,
        ...cors,
      });
      res.end(result.audio);
      return 'OK';
    }
    if (result.kind === 'timeout')
      throw new HttpError(504, 'UPSTREAM_TIMEOUT', 'Sarvam did not answer in time');
    if (result.kind === 'auth') {
      log(`[tts] Sarvam HTTP ${result.status ?? '?'}: check SARVAM_API_KEY and SARVAM_TTS_MODEL`);
      throw new HttpError(502, 'UPSTREAM_AUTH', 'Sarvam rejected the key or model');
    }
    throw new HttpError(502, 'UPSTREAM_ERROR', 'Sarvam is unavailable');
  }

  return (req, res) => {
    const started = now();
    const cors = corsHeaders(req, config.allowedOrigins);
    const path = (req.url ?? '/').split('?')[0];
    const finish = (outcome: string): void => {
      log(`${req.method ?? '?'} ${path ?? '/'} ${res.statusCode} ${outcome} ${now() - started}ms`);
    };

    if (req.method === 'OPTIONS') {
      const allowed = Object.keys(cors).length > 0;
      res.writeHead(allowed ? 204 : 403, { ...cors, ...PRIVACY_HEADERS });
      res.end();
      return;
    }

    if (path === '/api/health' || path === '/healthz') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendJson(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'use GET' } }, cors);
        return;
      }
      sendJson(
        res,
        200,
        {
          status: 'ok',
          configured: Boolean(config.apiKey),
          model: config.model,
          tts: Boolean(config.sarvamApiKey),
          wispr: Boolean(config.wisprApiKey),
          stt: sttEngine(),
        },
        cors,
      );
      return;
    }

    if (path === '/api/transcribe' || path === '/api/transcribe/warmup') {
      if (req.method !== 'POST') {
        req.resume();
        sendJson(
          res,
          405,
          { error: { code: 'METHOD_NOT_ALLOWED', message: 'use POST' } },
          { ...cors, Allow: 'POST, OPTIONS' },
        );
        return;
      }
      transcribe(req, res, cors, path === '/api/transcribe/warmup')
        .then(finish)
        .catch((err: unknown) => {
          const e =
            err instanceof HttpError ? err : new HttpError(500, 'UPSTREAM_ERROR', 'internal error');
          if (!res.headersSent) {
            sendJson(res, e.status, { error: { code: e.code, message: e.message } }, cors);
          }
          finish(e.code);
        });
      return;
    }

    if (path === '/api/tts') {
      if (req.method !== 'POST') {
        req.resume();
        sendJson(
          res,
          405,
          { error: { code: 'METHOD_NOT_ALLOWED', message: 'use POST' } },
          { ...cors, Allow: 'POST, OPTIONS' },
        );
        return;
      }
      tts(req, res, cors)
        .then(finish)
        .catch((err: unknown) => {
          const e =
            err instanceof HttpError ? err : new HttpError(500, 'UPSTREAM_ERROR', 'internal error');
          if (!res.headersSent) {
            sendJson(res, e.status, { error: { code: e.code, message: e.message } }, cors);
          }
          finish(e.code);
        });
      return;
    }

    if (path !== '/api/inspect') {
      req.resume();
      sendJson(res, 404, { error: { code: 'NOT_FOUND', message: 'not found' } }, cors);
      return;
    }
    if (req.method !== 'POST') {
      req.resume();
      sendJson(
        res,
        405,
        { error: { code: 'METHOD_NOT_ALLOWED', message: 'use POST' } },
        {
          ...cors,
          Allow: 'POST, OPTIONS',
        },
      );
      return;
    }

    inspect(req, res, cors)
      .then(finish)
      .catch((err: unknown) => {
        const e =
          err instanceof HttpError ? err : new HttpError(500, 'UPSTREAM_ERROR', 'internal error');
        if (!res.headersSent) {
          sendJson(res, e.status, { error: { code: e.code, message: e.message } }, cors);
        }
        finish(e.code);
      });
  };
}
