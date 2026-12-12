import { describe, expect, it, vi } from 'vitest';
import { createEventBus, type CloudVLMResponse, type QueryAnsweredEvent } from '../../contracts';
import type { SpeakOutcome } from '../audio/acousticMutex';
import { SpeechIngestionBridge } from '../audio/speechIngestion';
import type { CapturedFrame } from '../cloud/frameCapture';
import { GeminiClient, type GeminiInspectionInput } from '../cloud/geminiClient';
import { QueryEngine, type CloudInspector } from '../queryEngine';
import { SpatialRingBuffer } from '../vision/spatialBuffer';
import { ConsentStore } from './consent';
import { PrivacyGuard } from './privacyGuard';
import { privacyPhrase } from './privacyPhrases';
import { verhoeffCheckDigit } from './sensitiveText';

class RecordingCloud implements CloudInspector {
  calls: GeminiInspectionInput[] = [];
  inspect(input: GeminiInspectionInput): Promise<CloudVLMResponse> {
    this.calls.push(input);
    return Promise.resolve({
      spokenAnswer: 'Yeh 500 rupaye ka note hai.',
      wordCount: 6,
      language: input.language,
      timing: { frameCaptureMs: 5, networkRoundtripMs: 300, totalLatencyMs: 305 },
    });
  }
}

const REDACTED_FRAME: CapturedFrame = {
  base64: 'UkVEQUNURUQ=',
  captureMs: 30,
  redaction: { status: 'redacted', faces: 1, ms: 28 },
};

function setup(
  opts: {
    consented?: boolean;
    frame?: CapturedFrame | null;
    ocrText?: string;
  } = {},
) {
  let clock = 50_000;
  const bus = createEventBus();
  const spoken: string[] = [];
  const answers: QueryAnsweredEvent[] = [];
  bus.on('query:answered', (a) => answers.push(a));
  const storage = new Map<string, string>();
  const consent = new ConsentStore({
    storage: {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => {
        storage.set(k, v);
      },
      removeItem: (k) => {
        storage.delete(k);
      },
    },
  });
  if (opts.consented) consent.grant('button');
  const ocr = vi.fn(() => Promise.resolve(opts.ocrText ?? ''));
  const cloud = new RecordingCloud();
  const captureFrame = vi.fn(() =>
    Promise.resolve(opts.frame === undefined ? REDACTED_FRAME : opts.frame),
  );
  const engine = new QueryEngine({
    bus,
    memory: new SpatialRingBuffer(),
    speech: {
      speak: (text) => {
        spoken.push(text);
        return Promise.resolve<SpeakOutcome>('COMPLETED');
      },
    },
    cloud,
    captureFrame,
    isCurtainEnabled: () => false,
    setCurtainEnabled: () => undefined,
    privacy: new PrivacyGuard({ consent, ocr, now: () => clock }),
    now: () => clock,
  });
  engine.start();
  const bridge = new SpeechIngestionBridge({
    bus,
    now: () => clock,
  });
  const flush = async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  };
  return {
    bridge,
    spoken,
    answers,
    consent,
    cloud,
    ocr,
    captureFrame,
    flush,
    tick: (ms: number) => {
      clock += ms;
    },
  };
}

describe('QueryEngine + PrivacyGuard: consent gating', () => {
  it('without consent: no capture, no upload, the consent prompt is spoken', async () => {
    const s = setup();
    s.bridge.injectSimulated('Yeh kaunsa note hai?', 'hi-IN');
    await s.flush();
    expect(s.captureFrame).not.toHaveBeenCalled();
    expect(s.cloud.calls).toHaveLength(0);
    expect(s.spoken).toEqual([privacyPhrase('CONSENT_PROMPT', 'hi-IN')]);
  });

  it('"haan" by voice grants consent; the next question goes to the cloud, redacted', async () => {
    const s = setup();
    s.bridge.injectSimulated('Yeh kaunsa note hai?', 'hi-IN');
    await s.flush();
    s.tick(2_000);
    // Real speech path: the acoustic gate rejects a bare "haan"; the engine rescues it.
    s.bridge.ingest('haan', 'WISPR_FLOW_MOBILE', 0.9);
    await s.flush();
    expect(s.consent.hasConsent()).toBe(true);
    expect(s.spoken.at(-1)).toBe(privacyPhrase('CONSENT_GRANTED', 'hi-IN'));

    s.tick(2_000);
    s.bridge.injectSimulated('Yeh kaunsa note hai?', 'hi-IN');
    await s.flush();
    expect(s.cloud.calls).toHaveLength(1);
    // A note question takes the currency reading path, which must upload the same redacted
    // frame. The fake returns no structured JSON, so the reply is guidance, never an amount.
    expect(s.cloud.calls[0]).toMatchObject({
      base64Jpeg: 'UkVEQUNURUQ=',
      redaction: { status: 'redacted', faces: 1 },
      mode: 'currency',
    });
    expect(s.spoken.at(-1)).not.toMatch(/\d/u);
  });

  it('"cloud band karo" withdraws consent and the cloud path is closed again', async () => {
    const s = setup({ consented: true });
    s.bridge.ingest('cloud band karo', 'WISPR_FLOW_MOBILE', 0.9);
    await s.flush();
    expect(s.consent.hasConsent()).toBe(false);
    expect(s.spoken.at(-1)).toBe(privacyPhrase('CONSENT_WITHDRAWN', 'hi-IN'));
    expect(s.answers.at(-1)?.intent.targetEntity).toBe('privacy:CONSENT');

    s.tick(2_000);
    s.bridge.injectSimulated('Yeh kaunsa note hai?', 'hi-IN');
    await s.flush();
    expect(s.cloud.calls).toHaveLength(0);
    expect(s.spoken.at(-1)).toBe(privacyPhrase('CONSENT_PROMPT', 'hi-IN'));
  });
});

describe('QueryEngine + PrivacyGuard: never upload sensitive frames', () => {
  it('fails closed when face redaction is unavailable', async () => {
    const s = setup({
      consented: true,
      frame: { base64: '', captureMs: 3, redaction: { status: 'unavailable', reason: 'offline' } },
    });
    s.bridge.injectSimulated('Yeh kaunsa note hai?', 'hi-IN');
    await s.flush();
    expect(s.cloud.calls).toHaveLength(0);
    expect(s.spoken).toEqual([privacyPhrase('FACE_CHECK_UNAVAILABLE', 'hi-IN')]);
  });

  it('answers an Aadhaar card locally; neither pixels nor text leave the device', async () => {
    const body = '45678901234';
    const aadhaar = `${body}${verhoeffCheckDigit(body)}`;
    const s = setup({
      consented: true,
      ocrText: `आधार\n${aadhaar.replace(/(\d{4})(?=\d)/gu, '$1 ')}`,
    });
    s.bridge.injectSimulated('Yeh card padho', 'hi-IN');
    await s.flush();
    expect(s.ocr).toHaveBeenCalledOnce();
    expect(s.cloud.calls).toHaveLength(0);
    expect(s.spoken[0]).toContain('Yeh Aadhaar card hai');
    expect(s.spoken[0]).toContain(aadhaar.slice(-4).split('').join(' '));
    expect(s.answers[0]?.resolutionPath).toBe('EDGE_BUFFER');
  });

  it('uploads a non-sensitive reading frame after the OCR check', async () => {
    const s = setup({ consented: true, ocrText: 'Crocin Advance 500 mg' });
    s.bridge.injectSimulated('Dawa ka naam padho', 'hi-IN');
    await s.flush();
    expect(s.ocr).toHaveBeenCalledOnce();
    expect(s.cloud.calls).toHaveLength(1);
  });
});

describe('GeminiClient privacy gate (defence in depth)', () => {
  const input = (extra: Partial<GeminiInspectionInput> = {}): GeminiInspectionInput => ({
    base64Jpeg: 'QUJD',
    query: 'yeh kya hai',
    language: 'en-IN',
    frameCaptureMs: 5,
    ...extra,
  });

  it('never fetches without consent', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const client = new GeminiClient({
      baseUrl: '',
      fetchImpl,
      privacy: { hasConsent: () => false, requireRedaction: true },
    });
    const r = await client.inspect(input({ redaction: { status: 'redacted', faces: 0, ms: 1 } }));
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(r.spokenAnswer).toBe(privacyPhrase('CONSENT_PROMPT', 'en-IN'));
    expect(r.error?.code).toBe('VLM_REFUSAL');
  });

  it('never fetches a frame without a redaction stamp, or with an unavailable one', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const client = new GeminiClient({
      baseUrl: '',
      fetchImpl,
      privacy: { hasConsent: () => true, requireRedaction: true },
    });
    await client.inspect(input());
    await client.inspect(input({ redaction: { status: 'unavailable', reason: 'x' } }));
    await client.inspect(
      input({ base64Jpeg: '', redaction: { status: 'redacted', faces: 0, ms: 1 } }),
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('uploads a consented, redacted frame', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(JSON.stringify({ spokenAnswer: 'A red cup.' }), { status: 200 }),
      ),
    );
    const client = new GeminiClient({
      baseUrl: '',
      fetchImpl,
      isOnline: () => true,
      getDeviceId: () => 'device-1234abcd',
      privacy: { hasConsent: () => true, requireRedaction: true },
    });
    const r = await client.inspect(input({ redaction: { status: 'redacted', faces: 0, ms: 1 } }));
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(r.spokenAnswer).toBe('A red cup.');
    const rawBody = fetchImpl.mock.calls[0]?.[1]?.body;
    const body = JSON.parse(typeof rawBody === 'string' ? rawBody : '{}') as Record<
      string,
      unknown
    >;
    expect(body).not.toHaveProperty('redaction');
  });
});
