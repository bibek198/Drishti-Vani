import { describe, expect, it } from 'vitest';
import { createEventBus, type SpeechIngestionEvent } from '../../contracts';
import { evaluateAcousticInput } from './acousticGate';
import { countWords, enforceWordLimit } from './brevity';
import { cleanTranscript, detectLanguage } from './language';
import { SpeechIngestionBridge, type IngestionRejectionReason } from './speechIngestion';

function setup(start = 1_000) {
  let clock = start;
  const bus = createEventBus();
  const accepted: SpeechIngestionEvent[] = [];
  const rejected: IngestionRejectionReason[] = [];
  bus.on('speech:ingested', (e) => accepted.push(e));
  const bridge = new SpeechIngestionBridge({
    bus,
    createRecognition: () => null,
    now: () => clock,
    onRejected: (_e, reason) => rejected.push(reason),
  });
  return {
    bridge,
    accepted,
    rejected,
    tick: (ms: number) => {
      clock += ms;
    },
  };
}

describe('language & cleaning', () => {
  it('detects Hindi, Gujarati and English', () => {
    expect(detectLanguage('bottle kahan hai')).toBe('hi-IN');
    expect(detectLanguage('aagal rasto saaf che')).toBe('gu-IN');
    expect(detectLanguage('where is my phone')).toBe('en-IN');
    expect(detectLanguage('बोतल कहां है')).toBe('hi-IN');
    expect(detectLanguage('રસ્તો સાફ છે')).toBe('gu-IN');
  });

  it('does not treat substrings as markers', () => {
    expect(detectLanguage('such a chair')).toBe('en-IN');
  });

  it('cleans punctuation and danda', () => {
    expect(cleanTranscript('  Bottle KAHAN hai?? ')).toBe('bottle kahan hai');
    expect(cleanTranscript('रास्ता साफ है।')).toBe('रास्ता साफ है');
  });
});

describe('brevity', () => {
  it('counts and caps words', () => {
    expect(countWords('  ek  do teen ')).toBe(3);
    expect(countWords('')).toBe(0);
    expect(enforceWordLimit('a b c d e f g', 6)).toBe('a b c d e f');
  });
});

describe('acoustic gate', () => {
  it('rejects low confidence, short and anchorless input', () => {
    expect(
      evaluateAcousticInput({ confidence: 0.5, cleanedTranscript: 'bottle kahan hai' }),
    ).toEqual({ valid: false, reason: 'LOW_CONFIDENCE' });
    expect(evaluateAcousticInput({ confidence: 0.9, cleanedTranscript: 'hm' })).toEqual({
      valid: false,
      reason: 'TOO_SHORT',
    });
    expect(evaluateAcousticInput({ confidence: 0.9, cleanedTranscript: 'honk honk beep' })).toEqual(
      {
        valid: false,
        reason: 'NO_ANCHOR',
      },
    );
  });

  it('accepts anchored Romanized and native-script queries', () => {
    expect(
      evaluateAcousticInput({ confidence: 0.9, cleanedTranscript: 'rasta saaf hai' }).valid,
    ).toBe(true);
    expect(evaluateAcousticInput({ confidence: 0.9, cleanedTranscript: 'बोतल कहां है' }).valid).toBe(
      true,
    );
  });
});

describe('SpeechIngestionBridge', () => {
  it('emits a fully populated event for simulator input', () => {
    const { bridge, accepted } = setup();
    const event = bridge.injectSimulated('Bottle kahan hai?', 'hi-IN');
    expect(event).not.toBeNull();
    expect(accepted).toHaveLength(1);
    expect(accepted[0]).toMatchObject({
      rawTranscript: 'Bottle kahan hai?',
      cleanedTranscript: 'bottle kahan hai',
      confidence: 1,
      source: 'EVALUATOR_HUD_SIMULATOR',
      detectedLanguage: 'hi-IN',
      timestamp: 1_000,
    });
  });

  it('debounces identical queries within 800 ms', () => {
    const { bridge, accepted, rejected, tick } = setup();
    bridge.ingest('kya hai', 'WISPR_FLOW_DESKTOP', 1);
    tick(400);
    bridge.ingest('Kya hai?', 'WISPR_FLOW_DESKTOP', 1);
    tick(500);
    bridge.ingest('kya hai', 'WISPR_FLOW_DESKTOP', 1);
    expect(accepted).toHaveLength(2);
    expect(rejected).toEqual(['DUPLICATE']);
  });

  it('drops Web Speech results while paused by the mutex', () => {
    const { bridge, accepted, rejected } = setup();
    bridge.pause();
    bridge.ingest('rasta saaf hai', 'WEB_SPEECH_MOBILE', 0.9);
    expect(accepted).toHaveLength(0);
    expect(rejected).toEqual(['MUTED']);
    // Typed Wispr input during output is a deliberate barge-in, not echo.
    bridge.ingest('rasta saaf hai', 'WISPR_FLOW_DESKTOP', 1);
    expect(accepted).toHaveLength(1);
  });

  it('runs onBeforeEmit before bus subscribers', () => {
    const order: string[] = [];
    const bus = createEventBus();
    bus.on('speech:ingested', () => order.push('bus'));
    const bridge = new SpeechIngestionBridge({
      bus,
      createRecognition: () => null,
      onBeforeEmit: () => order.push('before'),
    });
    bridge.injectSimulated('samne kya hai');
    expect(order).toEqual(['before', 'bus']);
  });

  it('reports Web Speech unsupported when no recognizer exists', () => {
    const { bridge } = setup();
    expect(bridge.startListening()).toBe(false);
  });
});
