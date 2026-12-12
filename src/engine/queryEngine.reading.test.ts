import { describe, expect, it } from 'vitest';
import { createEventBus, type QueryAnsweredEvent } from '../contracts';
import type { SpeakOutcome } from './audio/acousticMutex';
import type { FrameCaptureOptions } from './cloud/frameCapture';
import type { GeminiInspectionInput, GeminiInspectionResult } from './cloud/geminiClient';
import { QueryEngine, type CloudInspector } from './queryEngine';
import type { CurrencyClassifier } from './reading/currencyClassifier';
import type { CurrencyReading } from './reading/types';
import { SpatialRingBuffer } from './vision/spatialBuffer';

const TIMING = { frameCaptureMs: 5, networkRoundtripMs: 300, totalLatencyMs: 305 };

class FakeCloud implements CloudInspector {
  calls: GeminiInspectionInput[] = [];
  constructor(private readonly reply: Partial<GeminiInspectionResult>) {}
  inspect(input: GeminiInspectionInput): Promise<GeminiInspectionResult> {
    this.calls.push(input);
    return Promise.resolve({
      spokenAnswer: 'Total 500 rupees.',
      wordCount: 3,
      language: input.language,
      timing: TIMING,
      ...this.reply,
    });
  }
}

function setup(
  opts: {
    cloud?: CloudInspector | null;
    classifier?: CurrencyClassifier | null;
    now?: number;
  } = {},
) {
  const bus = createEventBus();
  const spoken: string[] = [];
  const answers: QueryAnsweredEvent[] = [];
  const frames: Array<FrameCaptureOptions | undefined> = [];
  bus.on('query:answered', (a) => answers.push(a));
  const engine = new QueryEngine({
    bus,
    memory: new SpatialRingBuffer(),
    speech: {
      speak: (text) => {
        spoken.push(text);
        return Promise.resolve<SpeakOutcome>('COMPLETED');
      },
    },
    cloud: opts.cloud ?? null,
    currencyClassifier: opts.classifier ?? null,
    captureFrame: (o) => {
      frames.push(o);
      return { base64: '/9j/QUJD', captureMs: 5 };
    },
    isCurtainEnabled: () => false,
    setCurtainEnabled: () => undefined,
    now: () => opts.now ?? new Date(2026, 11, 8).getTime(),
  });
  engine.start();
  const ask = (text: string, language: 'hi-IN' | 'gu-IN' | 'en-IN' = 'hi-IN') =>
    engine.handle({
      eventId: `e-${text}`,
      rawTranscript: text,
      cleanedTranscript: text.toLowerCase(),
      confidence: 0.9,
      source: 'WISPR_FLOW_MOBILE',
      detectedLanguage: language,
      timestamp: opts.now ?? new Date(2026, 11, 8).getTime(),
    });
  return { bus, engine, spoken, answers, frames, ask };
}

const fiveHundred = {
  notes: [
    { denomination: 200, count: 2 },
    { denomination: 100, count: 1 },
  ],
  coins: [],
  confidence: 'high',
  issue: 'none',
};

describe('QueryEngine reading modes', () => {
  it('sends a high-resolution frame in currency mode and composes the total itself', async () => {
    const cloud = new FakeCloud({ structured: fiveHundred });
    const s = setup({ cloud });
    await s.ask('yeh kitne ka note hai');
    expect(s.frames).toEqual([{ resolution: 'high' }]);
    expect(cloud.calls[0]?.mode).toBe('currency');
    expect(s.spoken).toEqual(['Do sau ke do note, ek sau ka ek note. Kul paanch sau rupaye.']);
    expect(s.answers[0]?.resolutionPath).toBe('GEMINI_VLM');
    expect(s.answers[0]?.intent.targetEntity).toBe('reading:CURRENCY');
  });

  it('ignores the proxy spokenAnswer and gives guidance when the reading is unclear', async () => {
    const cloud = new FakeCloud({
      spokenAnswer: 'Total 500 rupees.',
      structured: { ...fiveHundred, confidence: 'low', issue: 'folded' },
    });
    const s = setup({ cloud });
    await s.ask('kitne paise hain');
    expect(s.spoken).toEqual(['Muda hua hai. Note seedha karke camera ke saamne rakhiye.']);
  });

  it('turns a refusal or malformed JSON into guidance, never a guess', async () => {
    const refusal = new FakeCloud({
      spokenAnswer: 'Saaf nahi dikh raha.',
      error: { code: 'VLM_REFUSAL', fallbackSpokenText: 'Saaf nahi dikh raha.' },
    });
    const a = setup({ cloud: refusal });
    await a.ask('yeh kaunsi dawai hai');
    expect(a.spoken).toEqual(['Saaf nahi dikha. Patte ka likha hua hissa camera ki taraf kijiye.']);

    const junk = new FakeCloud({ structured: { route: ['x'] } });
    const b = setup({ cloud: junk });
    await b.ask('bus number');
    expect(b.spoken).toEqual(['Saaf nahi dikha. Phone bus ke number board ki taraf kijiye.']);
  });

  it('checks medicine expiry against the current date', async () => {
    const cloud = new FakeCloud({
      structured: {
        name: 'Crocin',
        strength: '650 mg',
        expiry: '2026-10',
        mrp: null,
        confidence: 'high',
        issue: 'none',
      },
    });
    const s = setup({ cloud });
    await s.ask('expiry kya hai', 'en-IN');
    expect(cloud.calls[0]?.mode).toBe('medicine');
    expect(s.spoken[0]).toBe(
      'Warning, this medicine has expired. Crocin 650 mg, expiry was October 2026.',
    );
  });

  it('reads a bus board', async () => {
    const cloud = new FakeCloud({
      structured: { route: '45', destination: 'Maninagar', confidence: 'high', issue: 'none' },
    });
    const s = setup({ cloud });
    await s.ask('kaunsi bus hai', 'gu-IN');
    expect(s.spoken).toEqual(['Bus number 45, Maninagar jaay che.']);
  });

  it('speaks the model answer for document reading, from a high-resolution frame', async () => {
    const cloud = new FakeCloud({ spokenAnswer: 'Bijli bill, kul 840 rupaye, 12 tarikh tak.' });
    const s = setup({ cloud });
    await s.ask('padh ke sunao');
    expect(s.frames).toEqual([{ resolution: 'high' }]);
    expect(cloud.calls[0]?.mode).toBe('document');
    expect(s.spoken).toEqual(['Bijli bill, kul 840 rupaye, 12 tarikh tak.']);
  });

  it('tries the on-device classifier first and skips the cloud when it is confident', async () => {
    const cloud = new FakeCloud({ structured: fiveHundred });
    const local: CurrencyReading = {
      notes: [{ denomination: 500, count: 1 }],
      coins: [],
      confidence: 'high',
      issue: 'none',
    };
    const s = setup({ cloud, classifier: { classify: () => Promise.resolve(local) } });
    await s.ask('paise gino');
    expect(cloud.calls).toHaveLength(0);
    expect(s.spoken).toEqual(['Paanch sau rupaye ka note.']);
    expect(s.answers[0]?.resolutionPath).toBe('EDGE_BUFFER');
  });

  it('falls back to the cloud when the classifier is unsure, and to its guidance offline', async () => {
    const unsure: CurrencyReading = {
      notes: [{ denomination: 500, count: 1 }],
      coins: [],
      confidence: 'low',
      issue: 'blurry',
    };
    const classifier = { classify: () => Promise.resolve(unsure) };
    const cloud = new FakeCloud({ structured: fiveHundred });
    const online = setup({ cloud, classifier });
    await online.ask('paise gino');
    expect(cloud.calls).toHaveLength(1);
    expect(online.spoken[0]).toMatch(/Kul paanch sau rupaye/u);

    const offline = setup({ cloud: null, classifier });
    await offline.ask('paise gino');
    expect(offline.spoken).toEqual([
      'Tasveer dhundhli hai. Note seedha karke camera ke saamne rakhiye.',
    ]);
  });

  it('rescues anchor-less reading requests rejected by the acoustic gate', async () => {
    const cloud = new FakeCloud({ structured: fiveHundred });
    const s = setup({ cloud });
    s.bus.emit('speech:rejected', {
      transcript: 'paise gino',
      reason: 'NO_ANCHOR',
      source: 'WISPR_FLOW_MOBILE',
      timestamp: 1,
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(cloud.calls[0]?.mode).toBe('currency');
  });
});
