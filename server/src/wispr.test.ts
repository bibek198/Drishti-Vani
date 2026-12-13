import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import {
  validateTranscribeBody,
  WISPR_TRANSCRIBE_URL,
  WISPR_WARMUP_URL,
  wisprLanguages,
} from './wispr.ts';

const DEVICE = 'device-1234abcd';
/** A tiny WAV header + silence, base64 ("UklGR…"). */
const AUDIO = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(96)]).toString('base64');

let server: Server | null = null;
afterEach(async () => {
  const s = server;
  server = null;
  if (s) await new Promise<void>((r) => s.close(() => r()));
});

async function start(env: Record<string, string>, fetchImpl: typeof fetch): Promise<string> {
  server = createServer(createApp(loadConfig(env), { fetchImpl, log: () => undefined }));
  await new Promise<void>((r) => server?.listen(0, '127.0.0.1', () => r()));
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

const post = (base: string, path: string, body: unknown) =>
  fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': DEVICE },
    body: JSON.stringify(body),
  });

describe('transcribe body validation', () => {
  it('accepts a base64 WAV and an app language', () => {
    expect(validateTranscribeBody({ audio: AUDIO, language: 'hi-IN' })).toEqual({
      ok: true,
      value: { audio: AUDIO, language: 'hi-IN' },
    });
    expect(validateTranscribeBody({ audio: AUDIO }).ok).toBe(true);
    expect(validateTranscribeBody({ audio: 'bm90IGEgd2F2'.repeat(10) }).ok).toBe(false); // not WAV
    expect(validateTranscribeBody({ audio: AUDIO, language: 'fr-FR' }).ok).toBe(false);
    expect(validateTranscribeBody({ audio: '' }).ok).toBe(false);
  });

  it('lets Wispr expect the user language plus English (code-mixing)', () => {
    expect(wisprLanguages('hi-IN')).toEqual(['hi', 'en']);
    expect(wisprLanguages('en-IN')).toEqual(['en', 'hi']);
    expect(wisprLanguages(null)).toEqual(['hi', 'en', 'gu']);
  });
});

describe('POST /api/transcribe', () => {
  it('sends the audio to Wispr with the bearer key and returns the text', async () => {
    let url = '';
    let init: RequestInit | undefined;
    const base = await start({ WISPR_API_KEY: 'wispr-key' }, (u, i) => {
      url = String(u);
      init = i;
      return Promise.resolve(
        new Response(
          JSON.stringify({ id: 'x', text: ' Bottle kahan hai? ', detected_language: 'hi' }),
          { status: 200 },
        ),
      );
    });
    const res = await post(base, '/api/transcribe', { audio: AUDIO, language: 'hi-IN' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text: 'Bottle kahan hai?', language: 'hi' });
    expect(url).toBe(WISPR_TRANSCRIBE_URL);
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer wispr-key');
    const sent = JSON.parse(init?.body as string) as Record<string, unknown>;
    expect(sent.audio).toBe(AUDIO);
    expect(sent.language).toEqual(['hi', 'en']);
  });

  it('warms the Wispr connection up', async () => {
    let url = '';
    const base = await start({ WISPR_API_KEY: 'wispr-key' }, (u) => {
      url = String(u);
      return Promise.resolve(new Response('{"status":"warmed"}', { status: 200 }));
    });
    const res = await post(base, '/api/transcribe/warmup', {});
    expect(await res.json()).toEqual({ warmed: true });
    expect(url).toBe(WISPR_WARMUP_URL);
  });

  it('falls back to Sarvam speech-to-text when there is no Wispr key', async () => {
    let url = '';
    let key = '';
    const base = await start({ SARVAM_API_KEY: 'sarvam-key' }, (u, i) => {
      url = String(u);
      key = (i?.headers as Record<string, string>)['api-subscription-key'] ?? '';
      return Promise.resolve(
        Response.json({ transcript: 'Bottle kahan hai?', language_code: 'hi-IN' }),
      );
    });
    expect(((await (await fetch(`${base}/api/health`)).json()) as { stt: string }).stt).toBe(
      'sarvam',
    );
    const res = await post(base, '/api/transcribe', { audio: AUDIO });
    expect(await res.json()).toEqual({ text: 'Bottle kahan hai?', language: 'hi-IN' });
    expect(url).toBe('https://api.sarvam.ai/speech-to-text');
    expect(key).toBe('sarvam-key');
  });

  it('answers 503 without a key and maps upstream failures', async () => {
    const off = await start({}, () => Promise.reject(new Error('unused')));
    expect((await post(off, '/api/transcribe', { audio: AUDIO })).status).toBe(503);
    expect(((await (await fetch(`${off}/api/health`)).json()) as { wispr: boolean }).wispr).toBe(
      false,
    );
    server?.close();
    const bad = await start({ WISPR_API_KEY: 'k' }, () =>
      Promise.resolve(new Response('', { status: 401 })),
    );
    expect((await post(bad, '/api/transcribe', { audio: AUDIO })).status).toBe(502);
    expect((await post(bad, '/api/transcribe', { audio: 'xx' })).status).toBe(400);
  });
});
