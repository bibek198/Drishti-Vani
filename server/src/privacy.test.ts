import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';

/** The proxy must never log or cache the image or the question (v2 Phase 3 Privacy). */

const IMAGE = '/9j/SECRETIMAGEBYTES==';
const QUERY = 'secret question about my medicine';

let server: Server | null = null;
afterEach(async () => {
  const s = server;
  server = null;
  if (s) await new Promise<void>((r) => s.close(() => r()));
});

async function start(lines: string[], upstream: () => Response): Promise<string> {
  const config = {
    ...loadConfig({ GEMINI_API_KEY: 'test-key' }),
    allowedOrigins: ['https://app.example'],
  };
  const fetchImpl: typeof fetch = () => Promise.resolve(upstream());
  server = createServer(createApp(config, { fetchImpl, log: (l) => lines.push(l) }));
  await new Promise<void>((r) => server?.listen(0, '127.0.0.1', () => r()));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const post = (base: string) =>
  fetch(`${base}/api/inspect?q=${encodeURIComponent(QUERY)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': 'device-1234abcd' },
    body: JSON.stringify({ imageBase64: IMAGE, query: QUERY, language: 'en-IN' }),
  });

describe('proxy privacy', () => {
  it.each([
    [
      'success',
      () =>
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'A strip of Dolo 650.' }] } }],
          }),
          { status: 200 },
        ),
    ],
    ['upstream auth failure', () => new Response('{}', { status: 403 })],
    ['upstream error', () => new Response('{}', { status: 500 })],
  ])('never logs the image or the query (%s) and sends no-store', async (_name, upstream) => {
    const lines: string[] = [];
    const base = await start(lines, upstream);
    const res = await post(base);
    await res.text();
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line).not.toContain('SECRETIMAGE');
      expect(line).not.toContain('secret');
      expect(line).not.toContain('medicine');
      expect(line).not.toContain('test-key');
    }
  });

  it('sends no-store on CORS preflight, health and 404 responses too', async () => {
    const base = await start([], () => new Response('{}'));
    const preflight = await fetch(`${base}/api/inspect`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://app.example', 'Access-Control-Request-Method': 'POST' },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('cache-control')).toBe('no-store');
    for (const path of ['/api/health', '/nope']) {
      const res = await fetch(`${base}${path}`);
      await res.text();
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
  });
});
