import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import { buildGeminiRequest, callGemini, READING_JSON_SCHEMAS } from './gemini.ts';
import { buildModePrompt, buildPrompt, READING_INSTRUCTIONS } from './prompt.ts';
import {
  parseModelJson,
  summarizeStructured,
  validateInspectBody,
  validateStructured,
  type CurrencyStructured,
  type InspectRequest,
} from './validate.ts';

const JPEG = '/9j/4AAQSkZJRg==';
const body = { imageBase64: JPEG, query: 'yeh kitne ka note hai', language: 'hi-IN' };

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

async function start(fetchImpl: typeof fetch): Promise<string> {
  const config = loadConfig({ GEMINI_API_KEY: 'test-key' });
  server = createServer(createApp(config, { fetchImpl, log: () => undefined }));
  await new Promise<void>((r) => server?.listen(0, '127.0.0.1', () => r()));
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

function post(base: string, payload: unknown) {
  return fetch(`${base}/api/inspect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': 'device-1234abcd' },
    body: JSON.stringify(payload),
  });
}

describe('mode field', () => {
  it('accepts every mode and omits general', () => {
    for (const mode of ['currency', 'medicine', 'bus', 'document'] as const) {
      const r = validateInspectBody({ ...body, mode }, 1e6);
      expect(r.ok && r.value.mode).toBe(mode);
    }
    const general = validateInspectBody({ ...body, mode: 'general' }, 1e6);
    expect(general.ok && general.value.mode).toBeUndefined();
  });

  it('rejects an unknown mode', () => {
    const r = validateInspectBody({ ...body, mode: 'aadhaar' }, 1e6);
    expect(r.ok).toBe(false);
  });
});

describe('reading prompts and JSON mode', () => {
  const req = (mode: InspectRequest['mode']): InspectRequest => ({ ...body, mode });

  it('uses the strict-JSON instruction for structured modes, the spec prompt otherwise', () => {
    expect(buildModePrompt(req('currency'))).toContain(READING_INSTRUCTIONS.currency);
    expect(buildModePrompt(req('medicine'))).toContain('"expiry"');
    expect(buildModePrompt(req('document'))).toBe(buildPrompt(req('document')));
    expect(buildModePrompt(req(undefined))).toBe(buildPrompt(req(undefined)));
  });

  it('asks Gemini for application/json with a response schema in structured modes', () => {
    const g = (buildGeminiRequest(req('bus')) as { generationConfig: Record<string, unknown> })
      .generationConfig;
    expect(g.responseMimeType).toBe('application/json');
    expect(g.responseJsonSchema).toEqual(READING_JSON_SCHEMAS.bus);
    const plain = (buildGeminiRequest(req(undefined)) as { generationConfig: object })
      .generationConfig;
    expect(plain).not.toHaveProperty('responseMimeType');
    expect(plain).not.toHaveProperty('responseJsonSchema');
  });

  it('retries once without the schema when the model rejects it with 400', async () => {
    const sent: Array<Record<string, unknown>> = [];
    const fetchImpl: typeof fetch = (_u, init) => {
      const b = JSON.parse(init?.body as string) as { generationConfig: Record<string, unknown> };
      sent.push(b.generationConfig);
      return Promise.resolve(
        sent.length === 1 ? new Response('', { status: 400 }) : geminiOk('{"route":null}'),
      );
    };
    const r = await callGemini(req('bus'), { apiKey: 'k', model: 'm', timeoutMs: 1000, fetchImpl });
    expect(r.ok).toBe(true);
    expect(sent[0]).toHaveProperty('responseJsonSchema');
    expect(sent[1]).not.toHaveProperty('responseJsonSchema');
    expect(sent[1]?.responseMimeType).toBe('application/json');
  });
});

describe('structured validation', () => {
  it('accepts valid currency JSON, strips unknown keys and zero counts', () => {
    expect(
      validateStructured('currency', {
        notes: [
          { denomination: 500, count: 2, series: 'new', guess: true },
          { denomination: 100, count: 0 },
        ],
        coins: [{ denomination: 5, count: 1, series: 'old' }],
        confidence: 'high',
        issue: 'none',
        total: 9999,
      }),
    ).toEqual({
      notes: [{ denomination: 500, count: 2, series: 'new' }],
      coins: [{ denomination: 5, count: 1 }],
      confidence: 'high',
      issue: 'none',
    });
  });

  it.each([
    ['not an object', 'Total 500'],
    ['string denomination', { notes: [{ denomination: '500', count: 1 }], confidence: 'high' }],
    ['fractional count', { notes: [{ denomination: 500, count: 1.5 }], confidence: 'high' }],
    ['huge count', { notes: [{ denomination: 10, count: 1000 }], confidence: 'high' }],
    ['bad confidence', { notes: [], coins: [], confidence: 'certain' }],
    ['bad issue', { notes: [], coins: [], confidence: 'low', issue: 'torn' }],
  ])('rejects currency: %s', (_label, value) => {
    expect(validateStructured('currency', value)).toBeNull();
  });

  it('validates medicine and bus', () => {
    expect(
      validateStructured('medicine', {
        name: ' Dolo ',
        strength: '650 mg',
        expiry: '2027-04',
        mrp: 30.5,
        confidence: 'medium',
        issue: 'none',
      }),
    ).toEqual({
      name: 'Dolo',
      strength: '650 mg',
      expiry: '2027-04',
      mrp: 30.5,
      confidence: 'medium',
      issue: 'none',
    });
    expect(validateStructured('medicine', { name: 5, confidence: 'high' })).toBeNull();
    expect(validateStructured('medicine', { name: 'x', mrp: -1, confidence: 'high' })).toBeNull();
    expect(validateStructured('bus', { route: 45, destination: '', confidence: 'high' })).toEqual({
      route: '45',
      destination: null,
      confidence: 'high',
      issue: 'none',
    });
    expect(validateStructured('bus', { route: 'x'.repeat(81), confidence: 'high' })).toBeNull();
  });

  it('parses fenced model JSON', () => {
    expect(parseModelJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseModelJson('not json')).toBeUndefined();
  });

  it('summarizes without an amount unless the reading is clear', () => {
    const clear: CurrencyStructured = {
      notes: [{ denomination: 200, count: 2 }],
      coins: [{ denomination: 10, count: 1 }],
      confidence: 'high',
      issue: 'none',
    };
    expect(summarizeStructured('currency', clear)).toBe('Total 410 rupees.');
    expect(summarizeStructured('currency', { ...clear, confidence: 'low' })).not.toMatch(/\d/u);
    expect(
      summarizeStructured('currency', { ...clear, notes: [{ denomination: 1000, count: 1 }] }),
    ).not.toMatch(/\d/u);
  });
});

describe('HTTP structured response', () => {
  it('returns validated structured JSON alongside spokenAnswer', async () => {
    let upstream = '';
    const base = await start((_u, init) => {
      upstream = init?.body as string;
      return Promise.resolve(
        geminiOk(
          '{"notes":[{"denomination":500,"count":1}],"coins":[],"confidence":"high","issue":"none"}',
        ),
      );
    });
    const res = await post(base, { ...body, mode: 'currency' });
    expect(res.status).toBe(200);
    const json = (await res.json()) as Record<string, unknown>;
    expect(json.structured).toEqual({
      notes: [{ denomination: 500, count: 1 }],
      coins: [],
      confidence: 'high',
      issue: 'none',
    });
    expect(json.spokenAnswer).toBe('Total 500 rupees.');
    expect(json.mode).toBe('currency');
    expect(upstream).toContain('"responseMimeType":"application/json"');
  });

  it('answers 422 VLM_REFUSAL when the model JSON is invalid', async () => {
    const base = await start(() => Promise.resolve(geminiOk('Yeh paanch sau ka note hai.')));
    const res = await post(base, { ...body, mode: 'medicine' });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('VLM_REFUSAL');
  });

  it('keeps the plain answer for document mode', async () => {
    const base = await start(() => Promise.resolve(geminiOk('Bijli bill, 840 rupaye.')));
    const res = await post(base, { ...body, mode: 'document' });
    expect(await res.json()).toMatchObject({ spokenAnswer: 'Bijli bill, 840 rupaye.' });
  });
});
