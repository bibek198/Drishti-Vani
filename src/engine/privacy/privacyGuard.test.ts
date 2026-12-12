import { describe, expect, it, vi } from 'vitest';
import type { LanguageTag } from '../../contracts';
import { countWords } from '../audio/brevity';
import type { CapturedFrame } from '../cloud/frameCapture';
import { CONSENT_STORAGE_KEY, ConsentStore } from './consent';
import { CONSENT_ANSWER_WINDOW_MS, PrivacyGuard, shouldScreenForDocuments } from './privacyGuard';
import {
  PRIVACY_PHRASES,
  composeSensitiveDocumentAnswer,
  pickPhrase,
  privacyNoticeLines,
  privacyPhrase,
} from './privacyPhrases';
import { verhoeffCheckDigit } from './sensitiveText';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

const redacted: CapturedFrame = {
  base64: 'QUJD',
  captureMs: 5,
  redaction: { status: 'redacted', faces: 0, ms: 20 },
};

function setup(opts: { consented?: boolean; ocrText?: string | Error } = {}) {
  let clock = 1_000;
  const storage = memoryStorage();
  const consent = new ConsentStore({ storage, now: () => new Date('2026-12-08T10:00:00Z') });
  if (opts.consented) consent.grant('button');
  // The fake ignores its frame argument, so it takes no parameters.
  const ocr = vi.fn((): Promise<string> =>
    opts.ocrText instanceof Error
      ? Promise.reject(opts.ocrText)
      : Promise.resolve(opts.ocrText ?? ''),
  );
  const onConsentGranted = vi.fn();
  const guard = new PrivacyGuard({ consent, ocr, now: () => clock, onConsentGranted });
  return {
    guard,
    consent,
    storage,
    ocr,
    onConsentGranted,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

describe('ConsentStore', () => {
  it('stores the decision with version, date and method, and reloads it', () => {
    const storage = memoryStorage();
    const store = new ConsentStore({ storage, now: () => new Date('2026-12-08T10:00:00Z') });
    expect(store.hasConsent()).toBe(false);
    expect(store.isDecided()).toBe(false);
    store.grant('voice');
    expect(JSON.parse(storage.map.get(CONSENT_STORAGE_KEY) ?? '')).toEqual({
      granted: true,
      version: store.version,
      at: '2026-12-08T10:00:00.000Z',
      method: 'voice',
    });
    expect(new ConsentStore({ storage }).hasConsent()).toBe(true);
  });

  it('asks again when the notice version changes', () => {
    const storage = memoryStorage();
    new ConsentStore({ storage, version: 'v1' }).grant('button');
    const next = new ConsentStore({ storage, version: 'v2' });
    expect(next.hasConsent()).toBe(false);
    expect(next.isDecided()).toBe(false);
  });

  it('withdraw takes effect immediately and notifies subscribers', () => {
    const store = new ConsentStore({ storage: memoryStorage() });
    const listener = vi.fn();
    store.subscribe(listener);
    store.grant('button');
    store.withdraw('button');
    expect(store.hasConsent()).toBe(false);
    expect(store.isDecided()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('ignores corrupt storage and survives storage errors', () => {
    const storage = memoryStorage();
    storage.map.set(CONSENT_STORAGE_KEY, '{not json');
    expect(new ConsentStore({ storage }).get()).toBeNull();
    const broken = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
      removeItem: () => undefined,
    };
    const store = new ConsentStore({ storage: broken });
    store.grant('button');
    expect(store.hasConsent()).toBe(true);
  });
});

describe('PrivacyGuard consent gating', () => {
  it('blocks the cloud path with a spoken prompt until consent is given', () => {
    const { guard } = setup();
    expect(guard.checkCloudAllowed('hi-IN')).toBe(privacyPhrase('CONSENT_PROMPT', 'hi-IN'));
  });

  it('"haan" right after the prompt grants consent by voice', () => {
    const { guard, consent, onConsentGranted } = setup();
    guard.checkCloudAllowed('hi-IN');
    expect(guard.isCommand('haan')).toBe(true);
    expect(guard.handleCommand('haan', 'hi-IN')).toBe(privacyPhrase('CONSENT_GRANTED', 'hi-IN'));
    expect(consent.hasConsent()).toBe(true);
    expect(consent.get()?.method).toBe('voice');
    expect(onConsentGranted).toHaveBeenCalledOnce();
    expect(guard.checkCloudAllowed('hi-IN')).toBeNull();
  });

  it('"haan" without a recent prompt is not a consent', () => {
    const { guard, consent, advance } = setup();
    expect(guard.isCommand('haan')).toBe(false);
    expect(guard.handleCommand('haan', 'hi-IN')).toBeNull();
    guard.checkCloudAllowed('hi-IN');
    advance(CONSENT_ANSWER_WINDOW_MS + 1);
    expect(guard.handleCommand('haan', 'hi-IN')).toBeNull();
    expect(consent.hasConsent()).toBe(false);
  });

  it('any other utterance ends the answer window', () => {
    const { guard, consent } = setup();
    guard.checkCloudAllowed('en-IN');
    expect(guard.handleCommand('where is my bottle', 'en-IN')).toBeNull();
    expect(guard.handleCommand('yes', 'en-IN')).toBeNull();
    expect(consent.hasConsent()).toBe(false);
  });

  it('"nahi" declines and records the decision', () => {
    const { guard, consent } = setup();
    guard.checkCloudAllowed('hi-IN');
    expect(guard.handleCommand('nahi', 'hi-IN')).toBe(privacyPhrase('CONSENT_DECLINED', 'hi-IN'));
    expect(consent.isDecided()).toBe(true);
    expect(consent.hasConsent()).toBe(false);
  });

  it('"cloud chalu karo" asks for consent rather than granting it', () => {
    const { guard, consent } = setup();
    expect(guard.handleCommand('cloud chalu karo', 'hi-IN')).toBe(
      privacyPhrase('CONSENT_PROMPT', 'hi-IN'),
    );
    expect(consent.hasConsent()).toBe(false);
    guard.handleCommand('haan ji', 'hi-IN');
    expect(consent.hasConsent()).toBe(true);
  });
});

describe('PrivacyGuard withdraw command', () => {
  it.each(['cloud band karo', 'cloud bandh kar do', 'cloud off', 'stop cloud', 'क्लाउड बंद करो'])(
    '"%s" withdraws consent',
    (text) => {
      const { guard, consent } = setup({ consented: true });
      expect(guard.isCommand(text)).toBe(true);
      expect(guard.handleCommand(text, 'hi-IN')).toBe(privacyPhrase('CONSENT_WITHDRAWN', 'hi-IN'));
      expect(consent.hasConsent()).toBe(false);
      expect(guard.checkCloudAllowed('hi-IN')).not.toBeNull();
    },
  );

  it('says it is already off when there was no consent', () => {
    const { guard } = setup();
    expect(guard.handleCommand('cloud band karo', 'en-IN')).toBe(
      privacyPhrase('ALREADY_OFF', 'en-IN'),
    );
  });

  it('does not treat the camera curtain or ordinary questions as cloud commands', () => {
    const { guard } = setup({ consented: true });
    for (const text of ['camera band karo', 'parda lagao', 'yeh kya hai', 'cloudy hai kya']) {
      expect(guard.isCommand(text)).toBe(false);
      expect(guard.handleCommand(text, 'hi-IN')).toBeNull();
    }
  });
});

describe('PrivacyGuard.screenBeforeUpload', () => {
  const aadhaar = (() => {
    const body = '98765432101';
    return `${body}${verhoeffCheckDigit(body)}`;
  })();

  it('fails closed when face redaction was unavailable', async () => {
    const { guard, ocr } = setup({ consented: true });
    const blocked: CapturedFrame = {
      base64: '',
      captureMs: 5,
      redaction: { status: 'unavailable', reason: 'x' },
    };
    expect(await guard.screenBeforeUpload(blocked, 'what is this note', 'hi-IN')).toBe(
      privacyPhrase('FACE_CHECK_UNAVAILABLE', 'hi-IN'),
    );
    expect(await guard.screenBeforeUpload({ base64: 'QUJD', captureMs: 1 }, 'x', 'en-IN')).toBe(
      privacyPhrase('FACE_CHECK_UNAVAILABLE', 'en-IN'),
    );
    expect(ocr).not.toHaveBeenCalled();
  });

  it('answers an Aadhaar card locally with the last four digits', async () => {
    const { guard } = setup({
      consented: true,
      ocrText: `Government of India\n${aadhaar.replace(/(\d{4})(?=\d)/gu, '$1 ')}`,
    });
    const reply = await guard.screenBeforeUpload(redacted, 'yeh card padho', 'hi-IN');
    const last4 = aadhaar.slice(-4).split('').join(' ');
    expect(reply).toBe(
      `Yeh Aadhaar card hai, number ke aakhri chaar ank ${last4} hain. Yeh cloud par nahi bheja gaya.`,
    );
    expect(reply).not.toContain(aadhaar.slice(0, 8));
  });

  it('lets a non-sensitive reading frame through', async () => {
    const { guard, ocr } = setup({ consented: true, ocrText: 'DOLO 650 Paracetamol' });
    expect(await guard.screenBeforeUpload(redacted, 'dawa ka naam padho', 'hi-IN')).toBeNull();
    expect(ocr).toHaveBeenCalledOnce();
  });

  it('skips OCR for currency questions (latency)', async () => {
    const { guard, ocr } = setup({ consented: true });
    expect(await guard.screenBeforeUpload(redacted, 'yeh note kitne ka hai', 'hi-IN')).toBeNull();
    expect(ocr).not.toHaveBeenCalled();
  });

  it('fails closed when OCR cannot run for a reading question', async () => {
    const { guard } = setup({ consented: true, ocrText: new Error('worker failed') });
    expect(await guard.screenBeforeUpload(redacted, 'read this', 'en-IN')).toBe(
      privacyPhrase('DOCUMENT_CHECK_UNAVAILABLE', 'en-IN'),
    );
  });
});

describe('shouldScreenForDocuments', () => {
  it.each([
    'read this',
    'dawa ka naam padho',
    'kya likha hai',
    'yeh kya hai',
    'what am i holding',
    'aadhaar card padho',
    'यह क्या लिखा है',
    'આ શું છે',
  ])('screens "%s"', (q) => {
    expect(shouldScreenForDocuments(q)).toBe(true);
  });
  it.each(['yeh note kitne ka hai', 'kaunsa note hai', 'chashma kahan hai', 'rang kya hai'])(
    'does not screen "%s"',
    (q) => {
      expect(shouldScreenForDocuments(q)).toBe(false);
    },
  );
});

describe('privacy phrases', () => {
  const langs: LanguageTag[] = ['hi-IN', 'gu-IN', 'en-IN'];

  it('every spoken reply and notice line fits the 20-word cap in hi, gu and en', () => {
    for (const phrase of Object.values(PRIVACY_PHRASES)) {
      for (const lang of langs)
        expect(countWords(pickPhrase(phrase, lang))).toBeLessThanOrEqual(20);
    }
    for (const lang of langs) {
      for (const line of privacyNoticeLines(lang)) expect(countWords(line)).toBeLessThanOrEqual(20);
    }
    for (const kind of ['AADHAAR', 'AADHAAR_VID', 'PAN', 'PAYMENT_CARD', 'ID_DOCUMENT'] as const) {
      for (const lang of langs) {
        const text = composeSensitiveDocumentAnswer(
          { kind, last4: '234F', numberVerified: true, evidence: 'number' },
          lang,
        );
        expect(countWords(text)).toBeLessThanOrEqual(20);
      }
    }
  });

  it('falls back to en-IN for a language without a translation', () => {
    expect(pickPhrase({ 'en-IN': 'fallback' }, 'gu-IN')).toBe('fallback');
  });
});
