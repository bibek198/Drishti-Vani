import { describe, expect, it } from 'vitest';
import { buildInspectRequestBody, GeminiClient, type GeminiInspectionInput } from './geminiClient';

const input: GeminiInspectionInput = {
  base64Jpeg: '/9j/QUJD',
  query: 'kitne paise hain',
  language: 'hi-IN',
  frameCaptureMs: 5,
};

function client(reply: unknown, status = 200) {
  const bodies: string[] = [];
  const c = new GeminiClient({
    baseUrl: '',
    isOnline: () => true,
    getDeviceId: () => 'device-1234abcd',
    fetchImpl: (_u, init) => {
      bodies.push(init?.body as string);
      return Promise.resolve(new Response(JSON.stringify(reply), { status }));
    },
  });
  return { c, bodies };
}

describe('GeminiClient reading modes', () => {
  it('sends mode only when it is not general', () => {
    expect(buildInspectRequestBody({ ...input, mode: 'currency' }).mode).toBe('currency');
    expect(buildInspectRequestBody({ ...input, mode: 'general' })).not.toHaveProperty('mode');
    expect(buildInspectRequestBody(input)).not.toHaveProperty('mode');
  });

  it('passes the structured field through', async () => {
    const structured = { notes: [], coins: [], confidence: 'low', issue: 'blurry' };
    const { c, bodies } = client({ spokenAnswer: 'Not clear.', structured });
    const r = await c.inspect({ ...input, mode: 'currency' });
    expect(r.structured).toEqual(structured);
    expect(r.error).toBeUndefined();
    expect(JSON.parse(bodies[0] ?? '{}')).toMatchObject({ mode: 'currency' });
  });

  it('accepts a structured answer without spokenAnswer', async () => {
    const { c } = client({ structured: { route: '45', confidence: 'high' } });
    const r = await c.inspect({ ...input, mode: 'bus' });
    expect(r.error).toBeUndefined();
    expect(r.structured).toEqual({ route: '45', confidence: 'high' });
  });

  it('has no structured field on a general answer', async () => {
    const { c } = client({ spokenAnswer: 'Kursi aapke baayein.' });
    const r = await c.inspect(input);
    expect(r).not.toHaveProperty('structured');
  });
});
