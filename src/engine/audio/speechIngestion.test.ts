import { afterEach, describe, expect, it, vi } from 'vitest';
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
    expect(cleanTranscript('रास्ता साफ है।')).toBe('rasta saf hai');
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

  it('accepts conversation without an anchor word but still drops noise', () => {
    for (const text of [
      'hello',
      'thank you',
      'who is the prime minister of india',
      'tell me a joke',
    ]) {
      expect(evaluateAcousticInput({ confidence: 0.9, cleanedTranscript: text }), text).toEqual({
        valid: true,
      });
    }
    for (const text of ['honk honk beeep', 'tak tak tak', 'uh um hmm', 'beep', 'banana']) {
      expect(evaluateAcousticInput({ confidence: 0.9, cleanedTranscript: text }), text).toEqual({
        valid: false,
        reason: 'NO_ANCHOR',
      });
    }
    expect(
      evaluateAcousticInput({ confidence: 0.4, cleanedTranscript: 'hello there my friend' }),
    ).toEqual({ valid: false, reason: 'LOW_CONFIDENCE' });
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

  it('accepts Wispr Flow input while the app is speaking (push-to-talk barge-in)', () => {
    const { bridge, accepted } = setup();
    bridge.pause();
    bridge.ingest('rasta saaf hai', 'WISPR_FLOW_MOBILE', 1);
    expect(accepted).toHaveLength(1);
  });

  it('runs onBeforeEmit before bus subscribers', () => {
    const order: string[] = [];
    const bus = createEventBus();
    bus.on('speech:ingested', () => order.push('bus'));
    const bridge = new SpeechIngestionBridge({
      bus,
      onBeforeEmit: () => order.push('before'),
    });
    bridge.injectSimulated('samne kya hai');
    expect(order).toEqual(['before', 'bus']);
  });
});

/** Minimal stand-ins for the dictation field and document (tests run without a DOM). */
class FakeField extends EventTarget {
  value = '';
  constructor(private readonly doc: FakeDocument) {
    super();
  }
  focus(): void {
    if (this.doc.activeElement === this) return;
    this.doc.activeElement = this;
    this.dispatchEvent(new Event('focus'));
  }
  blur(): void {
    this.blurTo(this.doc.body);
  }
  blurTo(next: unknown): void {
    this.doc.activeElement = next;
    this.dispatchEvent(new Event('blur'));
  }
  type(text: string): void {
    this.value = text;
    this.dispatchEvent(new Event('input'));
  }
}

class FakeDocument extends EventTarget {
  readonly body = { tag: 'body' };
  activeElement: unknown = this.body;
  visibilityState: 'visible' | 'hidden' = 'visible';
}

function setupWispr() {
  vi.useFakeTimers();
  const doc = new FakeDocument();
  vi.stubGlobal('document', doc);
  const field = new FakeField(doc);
  const bus = createEventBus();
  const accepted: SpeechIngestionEvent[] = [];
  const mic: Array<{ mode: string; listening: boolean }> = [];
  bus.on('speech:ingested', (e) => accepted.push(e));
  bus.on('mic:status', (m) => mic.push(m));
  const bridge = new SpeechIngestionBridge({ bus });
  return { doc, field, bus, bridge, accepted, mic };
}

describe('SpeechIngestionBridge: Wispr Flow is the only voice input', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('focuses the field on attach and reports it ready', () => {
    const s = setupWispr();
    s.bridge.attachWisprInput(s.field as unknown as HTMLInputElement);
    expect(s.doc.activeElement).toBe(s.field);
    expect(s.bridge.isListening()).toBe(true);
    expect(s.mic.at(-1)).toMatchObject({ mode: 'wispr', listening: true });
  });

  it('commits Wispr text after the idle window, tagged with the mobile source', () => {
    const s = setupWispr();
    s.bridge.attachWisprInput(s.field as unknown as HTMLInputElement, {
      source: 'WISPR_FLOW_MOBILE',
    });
    s.field.type('samne kya hai');
    expect(s.accepted).toHaveLength(0);
    vi.advanceTimersByTime(500);
    expect(s.accepted).toHaveLength(1);
    expect(s.accepted[0]?.source).toBe('WISPR_FLOW_MOBILE');
    expect(s.field.value).toBe('');
  });

  it('takes focus back when lost to nothing, but not from another control', () => {
    const s = setupWispr();
    s.bridge.attachWisprInput(s.field as unknown as HTMLInputElement);
    s.field.blurTo(s.doc.body);
    expect(s.bridge.isListening()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(s.doc.activeElement).toBe(s.field);

    const button = { tag: 'button' };
    s.field.blurTo(button);
    vi.advanceTimersByTime(1);
    expect(s.doc.activeElement).toBe(button);
  });

  it('refocuses when the page becomes visible again', () => {
    const s = setupWispr();
    s.bridge.attachWisprInput(s.field as unknown as HTMLInputElement);
    s.doc.activeElement = s.doc.body;
    s.doc.dispatchEvent(new Event('visibilitychange'));
    expect(s.doc.activeElement).toBe(s.field);
  });

  it('on touch devices, lets go of the field after sending so the keyboard closes', () => {
    const s = setupWispr();
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(pointer: coarse)' }));
    s.bridge.attachWisprInput(s.field as unknown as HTMLInputElement, {
      source: 'WISPR_FLOW_MOBILE',
    });
    expect(s.doc.activeElement).toBe(s.doc.body); // no keyboard until Ask
    expect(s.bridge.focusDictation()).toBe(true);
    s.field.type('samne kya hai');
    vi.advanceTimersByTime(500);
    expect(s.accepted).toHaveLength(1);
    expect(s.doc.activeElement).toBe(s.doc.body);
    vi.advanceTimersByTime(100);
    expect(s.doc.activeElement).toBe(s.doc.body); // not grabbed back
  });

  it('focusDictation readies the field for Ask, and fails without one', () => {
    const s = setupWispr();
    expect(s.bridge.focusDictation()).toBe(false);
    const detach = s.bridge.attachWisprInput(s.field as unknown as HTMLInputElement, {
      keepFocus: false,
    });
    expect(s.doc.activeElement).toBe(s.doc.body);
    expect(s.bridge.focusDictation()).toBe(true);
    expect(s.doc.activeElement).toBe(s.field);
    detach();
    expect(s.bridge.focusDictation()).toBe(false);
    expect(s.mic.at(-1)).toMatchObject({ mode: 'off', listening: false });
  });
});
