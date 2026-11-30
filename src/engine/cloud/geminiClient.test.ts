import { describe, expect, it } from 'vitest';
import { GeminiClient, type GeminiInspectionInput } from './geminiClient';

const input: GeminiInspectionInput = {
  base64Jpeg: 'QUJD',
  query: 'aa ketla no note che',
  language: 'gu-IN',
  frameCaptureMs: 12,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function client(fetchImpl: typeof fetch, extra: { apiKey?: string; online?: boolean } = {}) {
  let t = 0;
  return new GeminiClient({
    apiKey: 'apiKey' in extra ? extra.apiKey : 'test-key',
    fetchImpl,
    isOnline: () => extra.online ?? true,
    clock: () => (t += 100),
    timeoutMs: 50,
  });
}

describe('GeminiClient', () => {
  it('sends the spec payload with the key in a header and returns a capped answer', async () => {
    let captured: { url: string; init: RequestInit | undefined } | null = null;
    const fetchImpl: typeof fetch = (url, init) => {
      captured = { url: url instanceof Request ? url.url : url.toString(), init };
      return Promise.resolve(
        jsonResponse({
          candidates: [{ content: { parts: [{ text: 'Aa paanch so rupiya no note che.' }] } }],
        }),
      );
    };
    const res = await client(fetchImpl).inspect(input);

    expect(res.error).toBeUndefined();
    expect(res.spokenAnswer).toBe('Aa paanch so rupiya no note che.');
    expect(res.wordCount).toBe(7);
    expect(res.language).toBe('gu-IN');
    expect(res.timing.frameCaptureMs).toBe(12);
    expect(res.timing.totalLatencyMs).toBe(112);

    expect(captured).not.toBeNull();
    const { url, init } = captured as unknown as { url: string; init: RequestInit };
    expect(url).toContain('/models/gemini-1.5-flash:generateContent');
    expect(url).not.toContain('key=');
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('test-key');
    const body = JSON.parse(init.body as string) as {
      contents: Array<{
        parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }>;
      }>;
      generationConfig: { temperature: number; maxOutputTokens: number; topP: number };
    };
    expect(body.contents[0]?.parts[0]?.text).toContain('Gujarati');
    expect(body.contents[0]?.parts[0]?.text).toContain('Maximum 15 words');
    expect(body.contents[0]?.parts[1]?.inlineData).toEqual({
      mimeType: 'image/jpeg',
      data: 'QUJD',
    });
    expect(body.generationConfig).toEqual({ temperature: 0.2, maxOutputTokens: 60, topP: 0.8 });
  });

  it('fails fast without an API key or when offline', async () => {
    const never: typeof fetch = () => Promise.reject(new Error('should not be called'));
    const noKey = await client(never, { apiKey: undefined }).inspect(input);
    expect(noKey.error?.code).toBe('API_KEY_INVALID');
    expect(noKey.spokenAnswer).toBe(noKey.error?.fallbackSpokenText);
    expect((await client(never, { online: false }).inspect(input)).error?.code).toBe(
      'NETWORK_TIMEOUT',
    );
  });

  it('maps HTTP, refusal and timeout failures to spoken fallbacks', async () => {
    const original = console.error;
    console.error = () => undefined;
    const forbidden = await client(() => Promise.resolve(jsonResponse({}, 403))).inspect(input);
    console.error = original;
    expect(forbidden.error?.code).toBe('API_KEY_INVALID');

    const busy = await client(() => Promise.resolve(jsonResponse({}, 503))).inspect(input);
    expect(busy.error?.code).toBe('NETWORK_TIMEOUT');

    const blocked = await client(() =>
      Promise.resolve(jsonResponse({ promptFeedback: { blockReason: 'SAFETY' } })),
    ).inspect(input);
    expect(blocked.error?.code).toBe('VLM_REFUSAL');

    const hang: typeof fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    const timedOut = await client(hang).inspect(input);
    expect(timedOut.error?.code).toBe('NETWORK_TIMEOUT');
    expect(timedOut.spokenAnswer).toBe('Network nathi, fari try karo.');
  });
});
