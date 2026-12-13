import { describe, expect, it } from 'vitest';
import { createEventBus, type CloudVLMResponse, type QueryAnsweredEvent } from '../contracts';
import type { SpeakOutcome } from './audio/acousticMutex';
import { SpeechIngestionBridge } from './audio/speechIngestion';
import { FakeGeoSource } from './memory/geo';
import { MemorySystem } from './memory/memorySystem';
import { InMemoryStorage } from './memory/storage';
import { makeRecord, type RecordSpec } from './memory/testHelpers';
import {
  QueryEngine,
  type CloudInspectionInput,
  type CloudInspector,
  type MemoryIntentPayload,
} from './queryEngine';
import { FakeHeadingSource } from './sensors/heading';
import { SpatialRingBuffer } from './vision/spatialBuffer';

class RecordingCloud implements CloudInspector {
  calls: CloudInspectionInput[] = [];
  inspect(input: CloudInspectionInput): Promise<CloudVLMResponse> {
    this.calls.push(input);
    return Promise.resolve({
      spokenAnswer: 'Yeh 100 rupaye ka note hai.',
      wordCount: 6,
      language: input.language,
      timing: { frameCaptureMs: 1, networkRoundtripMs: 1, totalLatencyMs: 2 },
    });
  }
}

function setup() {
  let clock = new Date(2026, 11, 8, 10, 0).getTime();
  const bus = createEventBus();
  const heading = new FakeHeadingSource(0);
  const storage = new InMemoryStorage();
  const memorySystem = new MemorySystem({
    heading,
    geo: new FakeGeoSource(),
    storage,
    now: () => clock,
  });
  memorySystem.start(bus);
  const buffer = new SpatialRingBuffer();
  const cloud = new RecordingCloud();
  const spoken: string[] = [];
  const answers: QueryAnsweredEvent[] = [];
  let curtain = false;
  bus.on('query:answered', (a) => answers.push(a));
  const engine = new QueryEngine({
    bus,
    memory: buffer,
    speech: {
      speak: (text) => {
        spoken.push(text);
        return Promise.resolve<SpeakOutcome>('COMPLETED');
      },
    },
    cloud,
    captureFrame: () => ({ base64: 'QUJD', captureMs: 1 }),
    isCurtainEnabled: () => curtain,
    setCurtainEnabled: (enabled) => {
      curtain = enabled;
      bus.emit('curtain:toggled', { enabled });
    },
    memorySystem,
    now: () => clock,
  });
  engine.start();
  const bridge = new SpeechIngestionBridge({
    bus,
    now: () => clock,
  });
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const frame = (specs: Array<[string, Omit<RecordSpec, 't'>]>) => {
    bus.emit('vision:frame', {
      detections: specs.map(([label, s]) =>
        makeRecord(label, { id: `${label}-1`, ...s, t: clock }),
      ),
      frameProcessingMs: 1,
      timestamp: clock,
    });
  };
  const hold = (ms: number, specs: Array<[string, Omit<RecordSpec, 't'>]>) => {
    for (let t = 0; t <= ms; t += 250) {
      frame(specs);
      clock += 250;
    }
  };
  const say = async (
    text: string,
    source: 'WISPR_FLOW_DESKTOP' | 'WISPR_FLOW_MOBILE' = 'WISPR_FLOW_DESKTOP',
  ) => {
    clock += 1500; // past the duplicate window
    bridge.ingest(text, source, 0.95);
    await flush();
    await flush();
    return spoken[spoken.length - 1];
  };
  return {
    engine,
    memorySystem,
    spoken,
    answers,
    cloud,
    heading,
    storage,
    hold,
    frame,
    say,
    tick: (ms: number) => (clock += ms),
  };
}

const LIVING_ROOM: Array<[string, Omit<RecordSpec, 't'>]> = [
  ['sofa', { x: 0.5, y: 0.85, w: 0.8, h: 0.3 }],
  ['tv', { x: 0.5, y: 0.4, w: 0.2, h: 0.15 }],
];

describe('QueryEngine + memory', () => {
  it('"Kya yaad hai?" summarizes connected memories', async () => {
    const s = setup();
    expect(await s.say('Kya yaad hai?')).toBe('Abhi mujhe kuch yaad nahi hai.');
    s.hold(1000, [
      ['table', { x: 0.5, y: 0.75, w: 0.6, h: 0.3 }],
      ['cup', { x: 0.5, y: 0.62, w: 0.08, h: 0.1 }],
    ]);
    const reply = await s.say('Kya yaad hai?');
    expect(reply).toMatch(/^Mujhe yaad hai: /u);
    expect(reply).toContain('table ke upar');
    expect((s.answers.at(-1)?.intent as MemoryIntentPayload).memoryIntent).toBe('RECALL_SUMMARY');
  });

  it('"Main kahan baitha hoon?" / "Main kahan hoon?"', async () => {
    const s = setup();
    s.hold(3000, LIVING_ROOM);
    expect(await s.say('Main kahan baitha hoon?')).toBe(
      'Living room mein sofa par, TV saamne hai.',
    );
    expect(await s.say('Main kahan hoon?')).toBe('Aap living room mein hain.');
    const intent = s.answers[1]?.intent as MemoryIntentPayload;
    expect(intent.intent).toBe('SCENE_SUMMARY');
    expect(intent.memoryIntent).toBe('WHERE_AM_I');
  });

  it('"Mera phone kahan rakha tha?" answers from L1 with world direction after a turn', async () => {
    const s = setup();
    s.frame([['phone', { x: 0.95, w: 0.6, h: 0.6 }]]);
    s.heading.set(200);
    expect(await s.say('Mera phone kahan rakha tha?')).toBe(
      'Phone aapke peeche, ek kadam par hai.',
    );
    s.tick(20_000);
    expect(await s.say('Mera phone kahan rakha tha?')).toBe(
      'Phone 23 second pehle aapke peeche tha, ek kadam par.',
    );
  });

  it('teach, then find the taught object (non-COCO name) from memory, not the cloud', async () => {
    const s = setup();
    s.hold(2000, [
      ['refrigerator', { x: 0.1 }],
      ['phone', { id: 'x', x: 0.5, w: 0.4, h: 0.4 }],
    ]);
    expect(await s.say('Drishti, yeh mera chashma hai')).toBe(
      'Theek hai, yeh aapka chashma hai, yaad rakh liya.',
    );
    s.memorySystem.working.clear();
    s.memorySystem.place.clear();
    s.tick(5 * 60_000);
    expect(await s.say('Mera chashma kahan hai?')).toBe(
      'Chashma kitchen mein tha, 5 minute pehle. Woh fridge ke daayein tha.',
    );
    expect(s.cloud.calls).toHaveLength(0);
  });

  it('follow-up via the gate rescue: "aur uske left mein?"', async () => {
    const s = setup();
    s.frame([
      ['bottle', { x: 0.5 }],
      ['cup', { x: 0.2 }],
    ]);
    expect(await s.say('Bottle kahan hai?')).toBe('Bottle aapke saamne, chhe kadam par hai.');
    expect(await s.say('aur uske left mein')).toBe(
      'Uske baayein glass ya cup hai, aapse chhe kadam.',
    );
  });

  it('"sab bhool jao" asks once and wipes on "haan"', async () => {
    const s = setup();
    s.hold(1000, [
      ['refrigerator', {}],
      ['cup', {}],
    ]);
    expect(await s.say('Drishti, sab bhool jao')).toBe('Sab yaadein mita doon? Haan ya na boliye.');
    expect(await s.say('haan')).toBe('Sab bhool gayi, saari yaadein mita di.');
    await s.memorySystem.longTerm.flush();
    expect(await s.storage.keys()).toEqual([]);
    expect(s.memorySystem.longTerm.lastSeen('cup')).toBeNull();
  });

  it('"na" cancels; a confirmation without a pending question stays silent', async () => {
    const s = setup();
    s.hold(1000, [['cup', {}]]);
    await s.say('sab bhool jao');
    expect(await s.say('nahi')).toBe('Theek hai, kuch nahi mitaya.');
    expect(s.memorySystem.longTerm.lastSeen('cup')).not.toBeNull();
    const before = s.spoken.length;
    await s.say('haan');
    expect(s.spoken.length).toBe(before);
  });

  it('name a place and delete it by voice', async () => {
    const s = setup();
    s.hold(2000, LIVING_ROOM);
    expect(await s.say('Is jagah ko mera ghar yaad rakho')).toBe(
      'Theek hai, is jagah ko ghar naam se yaad rakha.',
    );
    expect(await s.say('Main kahan hoon?')).toBe('Aap ghar mein hain, living room mein.');
    expect(await s.say('Ghar ko bhool jao')).toBe(
      'Ghar ki saari yaadein mita doon? Haan ya na boliye.',
    );
    expect(await s.say('haan')).toBe('Ghar ki yaadein mita di.');
    expect(s.memorySystem.longTerm.listPlaces()).toEqual([]);
  });

  it('the curtain blocks teaching but memory still answers', async () => {
    const s = setup();
    s.hold(1000, [
      ['refrigerator', {}],
      ['cup', {}],
    ]);
    await s.say('Parda lagao');
    expect(await s.say('Yeh mera chashma hai')).toBe(
      'Parda laga hai, abhi kuch naya yaad nahi hoga.',
    );
    expect(await s.say('Main kahan hoon?')).toBe('Aap kitchen mein hain.');
  });

  it('sends scene graph, place and recent turns to the cloud', async () => {
    const s = setup();
    s.hold(1000, [
      ['refrigerator', { x: 0.2 }],
      ['bottle', { x: 0.9 }],
    ]);
    await s.say('Main kahan hoon?');
    await s.say('Yeh kitne ka note hai?');
    const call = s.cloud.calls[0];
    expect(call?.placeContext).toContain('kitchen');
    expect(call?.sceneGraph?.map((i) => i.label).sort()).toEqual(['bottle', 'refrigerator']);
    expect(call?.recentTurns).toEqual([
      { user: 'Main kahan hoon?', assistant: 'Aap kitchen mein hain.' },
    ]);
  });

  it('does not speak objects below the 0.5 floor', async () => {
    const s = setup();
    s.frame([['bottle', { confidence: 0.4 }]]);
    expect(await s.say('Bottle kahan hai?')).toBe('Bottle nahi dikh raha.');
  });
});
