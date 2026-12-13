import { describe, expect, it } from 'vitest';
import { createEventBus, type CloudVLMResponse, type QueryAnsweredEvent } from '../contracts';
import type { SpeakOutcome } from './audio/acousticMutex';
import { SpeechIngestionBridge } from './audio/speechIngestion';
import type { GeminiInspectionInput } from './cloud/geminiClient';
import { QueryEngine, type CloudInspector } from './queryEngine';
import { SpatialRingBuffer } from './vision/spatialBuffer';

const W = 640;
const H = 480;

class DeferredCloud implements CloudInspector {
  calls: GeminiInspectionInput[] = [];
  private resolvers: Array<(r: CloudVLMResponse) => void> = [];
  inspect(input: GeminiInspectionInput): Promise<CloudVLMResponse> {
    this.calls.push(input);
    return new Promise((resolve) => this.resolvers.push(resolve));
  }
  answer(text: string, index = 0): void {
    this.resolvers[index]?.({
      spokenAnswer: text,
      wordCount: text.split(' ').length,
      language: 'hi-IN',
      timing: { frameCaptureMs: 5, networkRoundtripMs: 400, totalLatencyMs: 405 },
    });
  }
}

function setup(opts: { cloud?: CloudInspector | null; frame?: boolean } = {}) {
  let clock = 10_000;
  const bus = createEventBus();
  const buffer = new SpatialRingBuffer();
  const spoken: Array<{ text: string; language: string }> = [];
  const answers: QueryAnsweredEvent[] = [];
  let curtain = false;
  bus.on('query:answered', (a) => answers.push(a));

  const engine = new QueryEngine({
    bus,
    memory: buffer,
    speech: {
      speak: (text, language) => {
        spoken.push({ text, language });
        return Promise.resolve<SpeakOutcome>('COMPLETED');
      },
    },
    cloud: opts.cloud === undefined ? null : opts.cloud,
    captureFrame: () => (opts.frame === false ? null : { base64: 'QUJD', captureMs: 5 }),
    isCurtainEnabled: () => curtain,
    setCurtainEnabled: (enabled) => {
      curtain = enabled;
    },
    now: () => clock,
  });
  engine.start();
  const bridge = new SpeechIngestionBridge({
    bus,
    now: () => clock,
  });
  const flush = () => new Promise((r) => setTimeout(r, 0));
  return {
    engine,
    bus,
    buffer,
    bridge,
    spoken,
    answers,
    flush,
    isCurtain: () => curtain,
    tick: (ms: number) => {
      clock += ms;
    },
    seeBottleRight: () =>
      buffer.ingestFrame([{ class: 'bottle', score: 0.9, bbox: [500, 200, 64, 120] }], W, H, clock),
  };
}

describe('QueryEngine', () => {
  it('Sequence 1: Wispr query → edge buffer hit → Hindi reply spoken', async () => {
    const s = setup();
    s.seeBottleRight();
    s.tick(1200);
    s.bridge.ingest('Bottle kahan hai?', 'WISPR_FLOW_DESKTOP', 1);
    await s.flush();
    expect(s.spoken).toEqual([{ text: 'Bottle aapke daayein, door hai.', language: 'hi-IN' }]);
    expect(s.answers[0]).toMatchObject({ resolutionPath: 'EDGE_BUFFER', latencyMs: 0 });
    expect(s.answers[0]?.intent.intent).toBe('FIND_OBJECT');
  });

  it('temporal recall from the decay horizon', async () => {
    const s = setup();
    s.seeBottleRight();
    s.tick(4_000);
    s.bridge.ingest('where is my bottle', 'WISPR_FLOW_MOBILE', 0.9);
    await s.flush();
    expect(s.spoken[0]?.text).toBe('Bottle was on your right 4 seconds ago.');
  });

  it('acknowledgements produce no speech', async () => {
    const s = setup();
    s.bridge.injectSimulated('theek hai');
    await s.flush();
    expect(s.spoken).toHaveLength(0);
    expect(s.answers[0]?.response).toBe('');
  });

  it('privacy toggle drives the curtain and blocks vision queries while on', async () => {
    const s = setup();
    s.bridge.injectSimulated('Parda lagao');
    await s.flush();
    expect(s.isCurtain()).toBe(true);
    expect(s.spoken[0]?.text).toBe('Parda laga diya, camera band.');

    s.tick(1000);
    s.bridge.injectSimulated('Samne kya hai?');
    await s.flush();
    expect(s.spoken[1]?.text).toBe('Parda laga hai, camera band hai.');

    s.tick(1000);
    s.bridge.injectSimulated('Parda hatao');
    await s.flush();
    expect(s.isCurtain()).toBe(false);
  });

  it('Sequence 2: identify → Gemini → capped reply with GEMINI_VLM path', async () => {
    const cloud = new DeferredCloud();
    const s = setup({ cloud });
    // Money questions take the structured reading path (queryEngine.reading.test.ts).
    s.bridge.injectSimulated('Yeh kya hai?', 'hi-IN');
    await s.flush();
    expect(cloud.calls[0]).toMatchObject({
      base64Jpeg: 'QUJD',
      language: 'hi-IN',
      frameCaptureMs: 5,
    });
    expect(s.spoken).toHaveLength(0);
    cloud.answer('Ek laal rang ki kitaab hai.');
    await s.flush();
    expect(s.spoken[0]?.text).toBe('Ek laal rang ki kitaab hai.');
    expect(s.answers[0]?.resolutionPath).toBe('GEMINI_VLM');
  });

  it('a newer query supersedes a pending cloud answer (no stale speech)', async () => {
    const cloud = new DeferredCloud();
    const s = setup({ cloud });
    s.bridge.injectSimulated('Yeh kya hai?');
    await s.flush();
    s.tick(500);
    s.bridge.injectSimulated('Rasta saaf hai?');
    await s.flush();
    cloud.answer('Ek purani kitaab hai.');
    await s.flush();
    expect(s.spoken.map((x) => x.text)).toEqual(['Rasta bilkul saaf hai.']);
    expect(s.answers).toHaveLength(1);
  });

  it('degrades gracefully without a cloud client or camera frame', async () => {
    const noCloud = setup({ cloud: null });
    noCloud.bridge.injectSimulated('Dawa padho', 'hi-IN');
    await noCloud.flush();
    expect(noCloud.spoken[0]?.text).toBe('Cloud seva abhi uplabdh nahi hai.');
    expect(noCloud.answers[0]?.cloudError).toBe('API_KEY_INVALID');

    const noFrame = setup({ cloud: new DeferredCloud(), frame: false });
    noFrame.bridge.injectSimulated('What is this?', 'en-IN');
    await noFrame.flush();
    expect(noFrame.spoken[0]?.text).toBe('The camera is not ready yet.');
  });

  it('greets politely on the device without calling the cloud', async () => {
    const cloud = new DeferredCloud();
    const s = setup({ cloud });
    s.bridge.ingest('Hello', 'WISPR_FLOW_DESKTOP', 1);
    await s.flush();
    expect(s.spoken).toEqual([
      { text: 'Hello! I am Drishti. How can I help you?', language: 'en-IN' },
    ]);
    expect(cloud.calls).toHaveLength(0);
    expect(s.answers[0]?.intent).toMatchObject({
      intent: 'GENERAL_CHAT',
      targetEntity: 'smalltalk:GREETING',
    });

    s.tick(2_000);
    s.bridge.ingest('Shukriya', 'WISPR_FLOW_DESKTOP', 1);
    await s.flush();
    expect(s.spoken[1]?.text).toBe('Koi baat nahi. Aur kuch chahiye to boliye.');
  });

  it('emits query:answered after speech:ingested reaches every listener, even for instant replies', async () => {
    const s = setup();
    const order: string[] = [];
    // Registered after the engine, like the UI: it must still see the utterance first.
    s.bus.on('speech:ingested', () => order.push('ingested'));
    s.bus.on('query:answered', () => order.push('answered'));
    s.bridge.ingest('Hello', 'WISPR_FLOW_DESKTOP', 1);
    s.bridge.ingest('cloud band karo', 'WISPR_FLOW_DESKTOP', 1);
    await s.flush();
    expect(order).toEqual(['ingested', 'ingested', 'answered', 'answered']);
  });

  it('answers any other question through the cloud chat, with the frame as context', async () => {
    const cloud = new DeferredCloud();
    const s = setup({ cloud });
    s.bridge.ingest('Who is the prime minister of India?', 'WISPR_FLOW_DESKTOP', 1);
    await s.flush();
    expect(cloud.calls).toHaveLength(1);
    expect(cloud.calls[0]).toMatchObject({ mode: 'chat', base64Jpeg: 'QUJD', language: 'en-IN' });
    cloud.answer('Narendra Modi is the Prime Minister of India.');
    await s.flush();
    expect(s.spoken[0]?.text).toBe('Narendra Modi is the Prime Minister of India.');
    expect(s.answers[0]?.resolutionPath).toBe('GEMINI_VLM');
  });

  it('keeps chatting behind the privacy curtain without sending a frame', async () => {
    const cloud = new DeferredCloud();
    const s = setup({ cloud });
    s.bridge.injectSimulated('Parda lagao');
    await s.flush();
    s.tick(1_000);
    s.bridge.ingest('Tell me a joke', 'WISPR_FLOW_DESKTOP', 1);
    await s.flush();
    expect(cloud.calls).toHaveLength(1);
    expect(cloud.calls[0]).toMatchObject({ mode: 'chat', base64Jpeg: '' });
  });

  it('says politely when a general question needs a cloud that is not there', async () => {
    const s = setup({ cloud: null });
    s.bridge.ingest('Tell me a joke', 'WISPR_FLOW_DESKTOP', 1);
    await s.flush();
    expect(s.spoken[0]?.text).toBe(
      'Sorry, I need the online assistant for that question, and it is not available right now.',
    );
  });

  it('tracks the last query language for emergency alerts', async () => {
    const s = setup();
    expect(s.engine.getLastQueryLanguage()).toBeNull();
    s.bridge.injectSimulated('Aagal su che?');
    await s.flush();
    expect(s.engine.getLastLanguage()).toBe('gu-IN');
    expect(s.engine.getLastQueryLanguage()).toBe('gu-IN');
  });
});
