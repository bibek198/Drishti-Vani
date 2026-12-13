import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from './app.ts';
import { DEFAULT_GEMINI_MODEL, loadConfig, type ServerConfig } from './config.ts';
import { buildGeminiRequest, callGemini, extractText } from './gemini.ts';
import {
  buildChatPrompt,
  buildModePrompt,
  buildPrompt,
  VLM_SYSTEM_PROMPT_TEMPLATE,
} from './prompt.ts';
import { RateLimiter } from './rateLimit.ts';
import { base64DecodedBytes, validateInspectBody, type InspectRequest } from './validate.ts';

const JPEG = '/9j/4AAQSkZJRg==';
const DEVICE = 'device-1234abcd';

const validBody = {
  imageBase64: JPEG,
  query: 'aur uske left mein?',
  language: 'hi-IN',
  sceneGraph: [{ label: 'chair', direction: 'left', distanceSteps: 3, lastSeenMsAgo: 1200 }],
  placeContext: 'Living room, sitting on the sofa facing the TV',
  recentTurns: [
    { user: 'q1', assistant: 'a1' },
    { user: 'q2', assistant: 'a2' },
    { user: 'q3', assistant: 'a3' },
    { user: 'q4', assistant: 'a4' },
  ],
};

function config(overrides: Partial<ServerConfig> = {}): ServerConfig {
  return { ...loadConfig({ GEMINI_API_KEY: 'test-key' }), ...overrides };
}

function geminiOk(text: string): Response {
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

let server: Server | null = null;
afterEach(async () => {
  const s = server;
  server = null;
  if (s) await new Promise<void>((r) => s.close(() => r()));
});

async function start(cfg: ServerConfig, fetchImpl: typeof fetch): Promise<string> {
  server = createServer(createApp(cfg, { fetchImpl, log: () => undefined }));
  await new Promise<void>((r) => server?.listen(0, '127.0.0.1', () => r()));
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

function post(base: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(`${base}/api/inspect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': DEVICE, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

describe('prompt', () => {
  it('fills every placeholder of the verbatim spec prompt', () => {
    const req = validateInspectBody(validBody, 1e6);
    if (!req.ok) throw new Error(req.message);
    const prompt = buildPrompt(req.value);
    expect(prompt).not.toMatch(/\{(language|scene_graph_json|place_context|last_3_turns|query)\}/);
    expect(prompt.startsWith('You are Drishti, the eyes of a blind person in India.')).toBe(true);
    expect(prompt).toContain('1. Answer in Hindi written in Roman script (Hinglish), as an');
    expect(prompt).toContain(
      'Detected objects: [{"label":"chair","direction":"left","distanceSteps":3,"lastSeenMsAgo":1200}]',
    );
    expect(prompt).toContain('Place: Living room, sitting on the sofa facing the TV');
    // Only the last 3 turns.
    expect(prompt).toContain('Recent turns: [{"user":"q2"');
    expect(prompt).not.toContain('"q1"');
    expect(prompt.endsWith('User: aur uske left mein?')).toBe(true);
  });

  it('uses neutral fillers when there is no context and never re-substitutes values', () => {
    const prompt = buildPrompt({ imageBase64: JPEG, query: 'say {language}', language: 'en-IN' });
    expect(prompt).toContain('Detected objects: []');
    expect(prompt).toContain('Place: unknown');
    expect(prompt).toContain('Recent turns: none');
    expect(prompt).toContain('User: say {language}');
  });

  it('keeps the spec rules intact', () => {
    expect(VLM_SYSTEM_PROMPT_TEMPLATE).toContain('2. At most 2 short sentences, 20 words.');
    expect(VLM_SYSTEM_PROMPT_TEMPLATE).toContain('(1 step ≈ 0.7 m)');
  });
});

describe('validation', () => {
  it('accepts the full body and strips unknown scene keys', () => {
    const r = validateInspectBody(
      { ...validBody, sceneGraph: [{ ...validBody.sceneGraph[0], secret: 'x' }] },
      1e6,
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.sceneGraph?.[0]).not.toHaveProperty('secret');
  });

  it.each([
    [{ ...validBody, imageBase64: '' }, 400],
    [{ ...validBody, imageBase64: 'data:image/jpeg;base64,/9j/' }, 400],
    [{ ...validBody, imageBase64: 'iVBORw0KGgo=' }, 400],
    [{ ...validBody, query: '  ' }, 400],
    [{ ...validBody, query: 'x'.repeat(501) }, 400],
    [{ ...validBody, language: 'fr-FR' }, 400],
    [
      {
        ...validBody,
        sceneGraph: [{ label: 'a', direction: 'up', distanceSteps: 1, lastSeenMsAgo: 0 }],
      },
      400,
    ],
    [
      {
        ...validBody,
        sceneGraph: [{ label: 'a', direction: 'left', distanceSteps: -1, lastSeenMsAgo: 0 }],
      },
      400,
    ],
    [{ ...validBody, recentTurns: [{ user: 1, assistant: 'a' }] }, 400],
    [{ ...validBody, placeContext: 'x'.repeat(501) }, 400],
    [{ ...validBody, imageBase64: '/9j/' + 'A'.repeat(4000) }, 413],
  ])('rejects invalid body %#', (body, status) => {
    const r = validateInspectBody(body, 2000);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(status);
  });

  it('chat mode accepts a question without an image; other modes still need one', () => {
    const { imageBase64: _image, ...noImage } = validBody;
    const chat = validateInspectBody({ ...noImage, mode: 'chat' }, 1e6);
    expect(chat.ok).toBe(true);
    if (chat.ok) {
      expect(chat.value.mode).toBe('chat');
      expect(chat.value).not.toHaveProperty('imageBase64');
    }
    expect(validateInspectBody({ ...noImage }, 1e6).ok).toBe(false);
    expect(validateInspectBody({ ...noImage, mode: 'currency' }, 1e6).ok).toBe(false);
    // A frame sent with a chat question is still validated.
    expect(
      validateInspectBody({ ...validBody, mode: 'chat', imageBase64: 'iVBORw0KGgo=' }, 1e6).ok,
    ).toBe(false);
  });

  it('computes decoded base64 size', () => {
    expect(base64DecodedBytes('QUJD')).toBe(3);
    expect(base64DecodedBytes('QUI=')).toBe(2);
    expect(base64DecodedBytes('QQ==')).toBe(1);
  });
});

describe('chat prompt', () => {
  const base: InspectRequest = { query: 'Tell me a joke', language: 'en-IN', mode: 'chat' };

  it('asks for a polite, brief answer to any question in the user language', () => {
    const prompt = buildModePrompt(base);
    expect(prompt).toBe(buildChatPrompt(base));
    expect(prompt).toContain('polite');
    expect(prompt).toContain('simple Indian English');
    expect(prompt).toContain('The camera is off right now');
    expect(prompt).toContain('User: Tell me a joke');
    expect(prompt).not.toMatch(/\{[a-z_0-9]+\}/u);
  });

  it('tells the model to use the frame only when the question is about the surroundings', () => {
    const prompt = buildChatPrompt({ ...base, imageBase64: JPEG });
    expect(prompt).toContain('camera frame');
    expect(prompt).not.toContain('The camera is off right now');
  });

  it('sends no image part when the chat has no frame', () => {
    const body = buildGeminiRequest(base) as {
      contents: Array<{ parts: Array<Record<string, unknown>> }>;
    };
    expect(body.contents[0]?.parts).toHaveLength(1);
    const withFrame = buildGeminiRequest({ ...base, imageBase64: JPEG }) as typeof body;
    expect(withFrame.contents[0]?.parts).toHaveLength(2);
  });
});

describe('rate limiter', () => {
  it('allows N per window per key, then reports a retry delay', () => {
    let t = 0;
    const rl = new RateLimiter(2, 60_000, () => t);
    expect(rl.hit('a')).toBe(0);
    expect(rl.hit('a')).toBe(0);
    expect(rl.hit('a')).toBe(60);
    expect(rl.hit('b')).toBe(0);
    t = 60_001;
    expect(rl.hit('a')).toBe(0);
    t = 200_000;
    rl.hit('c');
    expect(rl.size()).toBe(1);
  });
});

describe('gemini call', () => {
  const req: InspectRequest = { imageBase64: JPEG, query: 'q', language: 'gu-IN' };

  it('sends the key in a header, the model in the path and the image inline', async () => {
    let url = '';
    let init: RequestInit | undefined;
    const fetchImpl: typeof fetch = (u, i) => {
      url = u.toString();
      init = i;
      return Promise.resolve(geminiOk('Paanch so rupiya.'));
    };
    const r = await callGemini(req, { apiKey: 'k', model: 'm-1', timeoutMs: 1000, fetchImpl });
    expect(r).toEqual({ ok: true, text: 'Paanch so rupiya.' });
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/m-1:generateContent');
    expect((init?.headers as Record<string, string>)['x-goog-api-key']).toBe('k');
    const body = JSON.parse(init?.body as string) as {
      contents: Array<{ parts: unknown[] }>;
      generationConfig: Record<string, unknown>;
    };
    expect(body).toEqual(buildGeminiRequest(req));
    expect(body.contents[0]?.parts[1]).toEqual({
      inlineData: { mimeType: 'image/jpeg', data: JPEG },
    });
    expect(body.generationConfig.thinkingConfig).toBeUndefined();
  });

  it('adds thinkingConfig only when configured', () => {
    const body = buildGeminiRequest(req, 'low') as { generationConfig: Record<string, unknown> };
    expect(body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'low' });
  });

  it('times out, maps auth errors and refusals', async () => {
    const hang: typeof fetch = (_u, i) =>
      new Promise((_r, reject) => {
        i?.signal?.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    const opts = { apiKey: 'k', model: 'm', timeoutMs: 20 };
    expect(await callGemini(req, { ...opts, fetchImpl: hang })).toEqual({
      ok: false,
      kind: 'timeout',
    });
    expect(
      await callGemini(req, {
        ...opts,
        fetchImpl: () => Promise.resolve(new Response('', { status: 403 })),
      }),
    ).toEqual({ ok: false, kind: 'auth', status: 403 });
    expect(
      await callGemini(req, {
        ...opts,
        fetchImpl: () => Promise.resolve(new Response('', { status: 500 })),
      }),
    ).toEqual({ ok: false, kind: 'upstream', status: 500 });
    expect(extractText({ promptFeedback: { blockReason: 'SAFETY' } })).toBeNull();
    expect(
      extractText({
        candidates: [{ content: { parts: [{ text: 'x', thought: true }, { text: 'y' }] } }],
      }),
    ).toBe('y');
  });
});

describe('config', () => {
  it('defaults to the current stable Flash model and reads overrides', () => {
    expect(loadConfig({}).model).toBe(DEFAULT_GEMINI_MODEL);
    expect(loadConfig({}).apiKey).toBeUndefined();
    const c = loadConfig({
      GEMINI_MODEL: 'other',
      RATE_LIMIT_PER_MINUTE: '5',
      ALLOWED_ORIGINS: 'https://a.b',
    });
    expect(c.model).toBe('other');
    expect(c.rateLimitPerMinute).toBe(5);
    expect(c.allowedOrigins).toEqual(['https://a.b']);
    expect(loadConfig({}).rateLimitPerMinute).toBe(20);
    expect(loadConfig({}).upstreamTimeoutMs).toBe(5000);
  });
});

describe('HTTP service', () => {
  it('proxies a valid request and returns the spoken answer', async () => {
    let upstreamBody = '';
    const base = await start(config(), (_u, i) => {
      upstreamBody = i?.body as string;
      return Promise.resolve(geminiOk('  "Kursi aapke baayein, teen kadam."  '));
    });
    const res = await post(base, validBody);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      spokenAnswer: 'Kursi aapke baayein, teen kadam.',
      model: DEFAULT_GEMINI_MODEL,
    });
    expect(upstreamBody).toContain('Place: Living room');
  });

  it('serves health without exposing the key', async () => {
    const base = await start(config(), () => Promise.reject(new Error('unused')));
    const res = await fetch(`${base}/api/health`);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({
      status: 'ok',
      configured: true,
      model: DEFAULT_GEMINI_MODEL,
      tts: false,
      wispr: false,
      stt: null,
    });
    expect(text).not.toContain('test-key');
  });

  it('answers 503 NOT_CONFIGURED without a key', async () => {
    const base = await start(config({ apiKey: undefined }), () =>
      Promise.reject(new Error('unused')),
    );
    const res = await post(base, validBody);
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('NOT_CONFIGURED');
  });

  it('requires a device id, JSON and a valid body', async () => {
    const base = await start(config(), () => Promise.resolve(geminiOk('x')));
    expect((await post(base, validBody, { 'X-Device-Id': 'bad id!' })).status).toBe(400);
    expect((await post(base, validBody, { 'Content-Type': 'text/plain' })).status).toBe(415);
    expect((await post(base, '{nope')).status).toBe(400);
    expect((await post(base, { ...validBody, language: 'xx' })).status).toBe(400);
    expect((await fetch(`${base}/api/inspect`)).status).toBe(405);
    expect((await fetch(`${base}/nope`)).status).toBe(404);
  });

  it('rejects images over the size limit with 413', async () => {
    const base = await start(config({ maxImageBytes: 1000 }), () => Promise.resolve(geminiOk('x')));
    const small = await post(base, { ...validBody, imageBase64: '/9j/' + 'A'.repeat(2000) });
    expect(small.status).toBe(413);
    const huge = await post(base, { ...validBody, imageBase64: '/9j/' + 'A'.repeat(200_000) });
    expect(huge.status).toBe(413);
  });

  it('rate limits per device and sends Retry-After', async () => {
    const base = await start(config({ rateLimitPerMinute: 2 }), () =>
      Promise.resolve(geminiOk('ok')),
    );
    expect((await post(base, validBody)).status).toBe(200);
    expect((await post(base, validBody)).status).toBe(200);
    const limited = await post(base, validBody);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await post(base, validBody, { 'X-Device-Id': 'another-device-1' })).status).toBe(200);
  });

  it('maps upstream failures to 422 / 502 / 504', async () => {
    const refusal = await start(config(), () =>
      Promise.resolve(new Response(JSON.stringify({ promptFeedback: { blockReason: 'SAFETY' } }))),
    );
    expect((await post(refusal, validBody)).status).toBe(422);
    await new Promise<void>((r) => server?.close(() => r()));

    const auth = await start(config(), () => Promise.resolve(new Response('', { status: 403 })));
    const authRes = await post(auth, validBody);
    expect(authRes.status).toBe(502);
    expect(((await authRes.json()) as { error: { code: string } }).error.code).toBe(
      'UPSTREAM_AUTH',
    );
    await new Promise<void>((r) => server?.close(() => r()));

    const slow = await start(
      config({ upstreamTimeoutMs: 20 }),
      (_u, i) =>
        new Promise((_r, reject) => {
          i?.signal?.addEventListener('abort', () => {
            reject(new DOMException('aborted', 'AbortError'));
          });
        }),
    );
    expect((await post(slow, validBody)).status).toBe(504);
  });

  it('allows CORS only for configured origins', async () => {
    const base = await start(config({ allowedOrigins: ['https://app.example'] }), () =>
      Promise.resolve(geminiOk('ok')),
    );
    const ok = await fetch(`${base}/api/inspect`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://app.example', 'Access-Control-Request-Method': 'POST' },
    });
    expect(ok.status).toBe(204);
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://app.example');
    expect(ok.headers.get('access-control-allow-headers')).toContain('X-Device-Id');
    const denied = await fetch(`${base}/api/inspect`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' },
    });
    expect(denied.status).toBe(403);
    expect(denied.headers.get('access-control-allow-origin')).toBeNull();
  });
});
