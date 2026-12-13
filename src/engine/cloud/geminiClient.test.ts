import { describe, expect, it } from 'vitest';
import {
  buildInspectRequestBody,
  GeminiClient,
  getOrCreateDeviceId,
  redactBeforeUpload,
  resolveApiBaseUrl,
  type GeminiInspectionInput,
  type InspectRequestBody,
} from './geminiClient';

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

function client(
  fetchImpl: typeof fetch,
  extra: { baseUrl?: string | null; online?: boolean } = {},
) {
  let t = 0;
  return new GeminiClient({
    baseUrl: 'baseUrl' in extra ? (extra.baseUrl ?? null) : '',
    fetchImpl,
    isOnline: () => extra.online ?? true,
    clock: () => (t += 100),
    timeoutMs: 50,
    getDeviceId: () => 'device-test-1',
  });
}

function quietly<T>(fn: () => Promise<T>): Promise<T> {
  const original = console.error;
  console.error = () => undefined;
  return fn().finally(() => {
    console.error = original;
  });
}

describe('GeminiClient (via the /api/inspect proxy)', () => {
  it('posts the frame and context to the proxy, never to Google, with no key', async () => {
    let captured: { url: string; init: RequestInit } | null = null;
    const fetchImpl: typeof fetch = (url, init) => {
      captured = { url: url instanceof Request ? url.url : url.toString(), init: init ?? {} };
      return Promise.resolve(jsonResponse({ spokenAnswer: 'Aa paanch so rupiya no note che.' }));
    };
    const res = await client(fetchImpl).inspect({
      ...input,
      sceneGraph: [{ label: 'table', direction: 'ahead', distanceSteps: 2, lastSeenMsAgo: 300 }],
      placeContext: 'kitchen',
      recentTurns: [
        { user: 'u1', assistant: 'a1' },
        { user: 'u2', assistant: 'a2' },
        { user: 'u3', assistant: 'a3' },
        { user: 'u4', assistant: 'a4' },
      ],
    });

    expect(res.error).toBeUndefined();
    expect(res.spokenAnswer).toBe('Aa paanch so rupiya no note che.');
    expect(res.wordCount).toBe(7);
    expect(res.language).toBe('gu-IN');
    expect(res.timing.frameCaptureMs).toBe(12);
    expect(res.timing.totalLatencyMs).toBe(112);

    expect(captured).not.toBeNull();
    const { url, init } = captured as unknown as { url: string; init: RequestInit };
    expect(url).toBe('/api/inspect');
    expect(url).not.toContain('googleapis');
    const headers = init.headers as Record<string, string>;
    expect(headers['X-Device-Id']).toBe('device-test-1');
    expect(Object.keys(headers).map((h) => h.toLowerCase())).not.toContain('x-goog-api-key');
    const body = JSON.parse(init.body as string) as InspectRequestBody;
    expect(body).toEqual({
      imageBase64: 'QUJD',
      query: 'aa ketla no note che',
      language: 'gu-IN',
      sceneGraph: [{ label: 'table', direction: 'ahead', distanceSteps: 2, lastSeenMsAgo: 300 }],
      placeContext: 'kitchen',
      recentTurns: [
        { user: 'u2', assistant: 'a2' },
        { user: 'u3', assistant: 'a3' },
        { user: 'u4', assistant: 'a4' },
      ],
    });
  });

  it('uses VITE_API_BASE_URL as the proxy origin', async () => {
    let url = '';
    const fetchImpl: typeof fetch = (u) => {
      url = u instanceof Request ? u.url : u.toString();
      return Promise.resolve(jsonResponse({ spokenAnswer: 'ok' }));
    };
    await client(fetchImpl, { baseUrl: 'https://proxy.example/' }).inspect(input);
    expect(url).toBe('https://proxy.example/api/inspect');
  });

  it('omits empty context fields', () => {
    const body = buildInspectRequestBody({ ...input, sceneGraph: [], placeContext: '  ' });
    expect(Object.keys(body).sort()).toEqual(['imageBase64', 'language', 'query']);
  });

  it('sends a frame-less chat question without an image, past the redaction check', async () => {
    let sent: InspectRequestBody | null = null;
    const fetchImpl: typeof fetch = (_url, init) => {
      sent = JSON.parse(init?.body as string) as InspectRequestBody;
      return Promise.resolve(jsonResponse({ spokenAnswer: 'Namaste! Aaj dhoop hai.' }));
    };
    const strict = new GeminiClient({
      baseUrl: '',
      fetchImpl,
      isOnline: () => true,
      getDeviceId: () => 'device-test-1',
      privacy: { hasConsent: () => true, requireRedaction: true },
    });
    const res = await strict.inspect({
      ...input,
      base64Jpeg: '',
      query: 'aaj mausam kaisa hai',
      mode: 'chat',
    });
    expect(res.spokenAnswer).toBe('Namaste! Aaj dhoop hai.');
    expect(sent).not.toBeNull();
    expect(sent).not.toHaveProperty('imageBase64');
    expect(sent).toMatchObject({ mode: 'chat' });

    // A general (non-chat) request with no frame is still refused before upload.
    const refused = await strict.inspect({ ...input, base64Jpeg: '' });
    expect(refused.spokenAnswer).not.toBe('Namaste! Aaj dhoop hai.');
  });

  it('is not configured when disabled, and fails fast offline', async () => {
    const never: typeof fetch = () => Promise.reject(new Error('should not be called'));
    const disabled = client(never, { baseUrl: null });
    expect(disabled.isConfigured()).toBe(false);
    const res = await disabled.inspect(input);
    expect(res.error?.code).toBe('API_KEY_INVALID');
    expect(res.spokenAnswer).toBe(res.error?.fallbackSpokenText);
    expect(client(never).isConfigured()).toBe(true);
    expect((await client(never, { online: false }).inspect(input)).error?.code).toBe(
      'NETWORK_TIMEOUT',
    );
  });

  it('maps proxy failures, refusals and timeouts to spoken fallbacks', async () => {
    const notConfigured = await quietly(() =>
      client(() =>
        Promise.resolve(jsonResponse({ error: { code: 'NOT_CONFIGURED' } }, 503)),
      ).inspect(input),
    );
    expect(notConfigured.error?.code).toBe('API_KEY_INVALID');

    const noProxy = await quietly(() =>
      client(() => Promise.resolve(new Response('<html>', { status: 404 }))).inspect(input),
    );
    expect(noProxy.error?.code).toBe('API_KEY_INVALID');

    const limited = await client(() =>
      Promise.resolve(jsonResponse({ error: { code: 'RATE_LIMITED' } }, 429)),
    ).inspect(input);
    expect(limited.error?.code).toBe('NETWORK_TIMEOUT');

    const upstreamSlow = await client(() =>
      Promise.resolve(jsonResponse({ error: { code: 'UPSTREAM_TIMEOUT' } }, 504)),
    ).inspect(input);
    expect(upstreamSlow.error?.code).toBe('NETWORK_TIMEOUT');

    const refused = await client(() =>
      Promise.resolve(jsonResponse({ error: { code: 'VLM_REFUSAL' } }, 422)),
    ).inspect(input);
    expect(refused.error?.code).toBe('VLM_REFUSAL');

    const empty = await client(() => Promise.resolve(jsonResponse({ spokenAnswer: '' }))).inspect(
      input,
    );
    expect(empty.error?.code).toBe('VLM_REFUSAL');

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

describe('env and helpers', () => {
  it('resolves VITE_API_BASE_URL', () => {
    expect(resolveApiBaseUrl(undefined)).toBe('');
    expect(resolveApiBaseUrl(' https://x.example ')).toBe('https://x.example');
    expect(resolveApiBaseUrl('off')).toBeNull();
    expect(resolveApiBaseUrl('Disabled')).toBeNull();
  });

  it('persists one device id in storage', () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
    };
    const id = getOrCreateDeviceId(storage);
    expect(id).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
    expect(getOrCreateDeviceId(storage)).toBe(id);
    const broken = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => undefined,
    };
    expect(getOrCreateDeviceId(broken)).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
  });

  it('redactBeforeUpload passes an unstamped frame when redaction is not required', () => {
    const frame = { base64Jpeg: 'QUJD' };
    expect(redactBeforeUpload(frame)).toBe(frame);
  });
});
