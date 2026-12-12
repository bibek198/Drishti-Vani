import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from './app.ts';
import { loadConfig, type ServerConfig } from './config.ts';
import { DEFAULT_SARVAM_MODEL, SARVAM_TTS_URL, validateTtsBody } from './tts.ts';

const DEVICE = 'device-1234abcd';
const WAV = Buffer.from('RIFF....WAVEfmt ');

let server: Server | null = null;
afterEach(async () => {
  const s = server;
  server = null;
  if (s) await new Promise<void>((r) => s.close(() => r()));
});

function config(env: Record<string, string> = { SARVAM_API_KEY: 'sarvam-key' }): ServerConfig {
  return loadConfig(env);
}

async function start(cfg: ServerConfig, fetchImpl: typeof fetch): Promise<string> {
  server = createServer(createApp(cfg, { fetchImpl, log: () => undefined }));
  await new Promise<void>((r) => server?.listen(0, '127.0.0.1', () => r()));
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

function postTts(base: string, body: unknown) {
  return fetch(`${base}/api/tts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': DEVICE },
    body: JSON.stringify(body),
  });
}

describe('tts body validation', () => {
  it('accepts the ten app languages and rejects the rest', () => {
    expect(validateTtsBody({ text: ' Car aage ', language: 'ta-IN' })).toEqual({
      ok: true,
      value: { text: 'Car aage', language: 'ta-IN' },
    });
    expect(validateTtsBody({ text: 'x', language: 'fr-FR' }).ok).toBe(false);
    expect(validateTtsBody({ text: '', language: 'hi-IN' }).ok).toBe(false);
    expect(validateTtsBody({ text: 'a'.repeat(401), language: 'hi-IN' }).ok).toBe(false);
  });
});

describe('POST /api/tts', () => {
  it('calls Sarvam with the key header and returns WAV bytes', async () => {
    let url = '';
    let init: RequestInit | undefined;
    const base = await start(config(), (u, i) => {
      url = String(u);
      init = i;
      return Promise.resolve(
        new Response(JSON.stringify({ request_id: 'r', audios: [WAV.toString('base64')] }), {
          status: 200,
        }),
      );
    });
    const res = await postTts(base, { text: 'Kursi baayein', language: 'hi-IN' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('audio/wav');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(Buffer.from(await res.arrayBuffer())).toEqual(WAV);
    expect(url).toBe(SARVAM_TTS_URL);
    expect((init?.headers as Record<string, string>)['api-subscription-key']).toBe('sarvam-key');
    expect(JSON.parse(init?.body as string)).toEqual({
      text: 'Kursi baayein',
      target_language_code: 'hi-IN',
      model: DEFAULT_SARVAM_MODEL,
    });
  });

  it('answers 503 without a key, so the app falls back to device voices', async () => {
    const base = await start(config({}), () => Promise.reject(new Error('unused')));
    const res = await postTts(base, { text: 'x y', language: 'hi-IN' });
    expect(res.status).toBe(503);
  });

  it('maps upstream failures and rejects bad bodies', async () => {
    const base = await start(config(), () => Promise.resolve(new Response('', { status: 403 })));
    expect((await postTts(base, { text: 'x y', language: 'hi-IN' })).status).toBe(502);
    expect((await postTts(base, { text: 'x y', language: 'xx' })).status).toBe(400);
  });

  it('rate-limits per device', async () => {
    const base = await start(config({ SARVAM_API_KEY: 'k', TTS_RATE_LIMIT_PER_MINUTE: '1' }), () =>
      Promise.resolve(new Response(JSON.stringify({ audios: ['AAAA'] }), { status: 200 })),
    );
    expect((await postTts(base, { text: 'a b', language: 'en-IN' })).status).toBe(200);
    expect((await postTts(base, { text: 'a b', language: 'en-IN' })).status).toBe(429);
  });
});
