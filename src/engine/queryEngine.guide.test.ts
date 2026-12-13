import { describe, expect, it } from 'vitest';
import { createEventBus, type QueryAnsweredEvent } from '../contracts';
import type { SpeakOutcome } from './audio/acousticMutex';
import { SpeechIngestionBridge } from './audio/speechIngestion';
import { QueryEngine, type GuideHooks } from './queryEngine';
import { SpatialRingBuffer } from './vision/spatialBuffer';

function setup() {
  const bus = createEventBus();
  const spoken: string[] = [];
  const answers: QueryAnsweredEvent[] = [];
  const calls: string[] = [];
  let active = false;
  let curtain = false;
  bus.on('query:answered', (a) => answers.push(a));
  const guide: GuideHooks = {
    isActive: () => active,
    start: (language, target, announce) => {
      active = true;
      calls.push(`start:${language}:${target ?? '-'}:${String(announce)}`);
    },
    stop: (announce) => {
      active = false;
      calls.push(`stop:${String(announce)}`);
    },
  };
  const engine = new QueryEngine({
    bus,
    memory: new SpatialRingBuffer(),
    speech: {
      speak: (text) => {
        spoken.push(text);
        return Promise.resolve<SpeakOutcome>('COMPLETED');
      },
    },
    cloud: null,
    captureFrame: () => null,
    isCurtainEnabled: () => curtain,
    setCurtainEnabled: (enabled) => {
      curtain = enabled;
    },
    guide,
  });
  engine.start();
  const bridge = new SpeechIngestionBridge({ bus });
  return {
    bridge,
    spoken,
    answers,
    calls,
    setCurtain: (on: boolean) => {
      curtain = on;
    },
    flush: () => new Promise((r) => setTimeout(r, 0)),
  };
}

describe('QueryEngine guide mode', () => {
  it('starts guiding by voice and speaks one confirmation', async () => {
    const s = setup();
    s.bridge.ingest('Guide karo', 'WISPR_FLOW_DESKTOP', 1);
    await s.flush();
    expect(s.calls).toEqual(['start:hi-IN:-:false']);
    expect(s.spoken).toHaveLength(1);
    expect(s.spoken[0]).toMatch(/^Guide chalu/);
    expect(s.answers[0]?.intent).toMatchObject({
      intent: 'NAVIGATION_GUIDE',
      targetEntity: 'guide:START',
    });
  });

  it('guides to an on-device target with a beacon', async () => {
    const s = setup();
    s.bridge.ingest('Take me to the chair', 'WISPR_FLOW_DESKTOP', 1);
    await s.flush();
    expect(s.calls).toEqual(['start:en-IN:chair:false']);
    expect(s.spoken[0]).toBe('Okay, guiding you to the chair. Walk toward the sound.');
  });

  it('guides without a beacon when the target cannot be detected on the device', async () => {
    const s = setup();
    s.bridge.ingest('Take me to the window', 'WISPR_FLOW_DESKTOP', 1);
    await s.flush();
    expect(s.calls).toEqual(['start:en-IN:-:false']);
    expect(s.spoken[0]).toBe('I cannot recognise window yet. Guide is on, walk toward the sound.');
  });

  it('stops on a bare "ruko" while guiding (rescued from the acoustic gate)', async () => {
    const s = setup();
    s.bridge.ingest('Guide karo', 'WISPR_FLOW_DESKTOP', 1);
    await s.flush();
    s.bridge.ingest('Ruko', 'WISPR_FLOW_DESKTOP', 1);
    await s.flush();
    expect(s.calls).toEqual(['start:hi-IN:-:false', 'stop:false']);
    expect(s.spoken[1]).toBe('Guide band.');
  });

  it('asks to lift the curtain instead of guiding blind', async () => {
    const s = setup();
    s.setCurtain(true);
    s.bridge.ingest('Guide karo', 'WISPR_FLOW_DESKTOP', 1);
    await s.flush();
    expect(s.calls).toEqual([]);
    expect(s.spoken[0]).toMatch(/camera chahiye/);
  });
});
