import { describe, expect, it } from 'vitest';
import {
  applyReadingIntent,
  readReadingIntent,
  resolveIntent,
  resolveReadingIntent,
} from './intentRouter';
import { cleanTranscript } from './language';

/** As the QueryEngine sees it: cleaned (and romanized) speech. */
const reading = (raw: string) => resolveReadingIntent(cleanTranscript(raw));

describe('reading intents', () => {
  it.each([
    'yeh kitne ka note hai',
    'Yeh kitne ka note hai?',
    'kitne paise hain',
    'paise gino',
    'how much money',
    'how much money is this',
    'count the money',
    'kaunsa note hai',
    'aa ketla rupiya che',
    'aa ketlani note che',
    'paisa gano',
    'कितने का नोट है',
    'कितने पैसे हैं',
    'पैसे गिनो',
    'આ કેટલા રૂપિયા છે',
    'પૈસા ગણો',
  ])('CURRENCY: %s', (q) => {
    expect(reading(q)).toBe('CURRENCY');
  });

  it.each([
    'yeh kaunsi dawai hai',
    'ye kaun si dawa hai',
    'expiry kya hai',
    'what medicine is this',
    'aa kai dava che',
    'यह कौनसी दवाई है',
    'एक्सपायरी क्या है',
    'કઈ દવા છે',
  ])('MEDICINE: %s', (q) => {
    expect(reading(q)).toBe('MEDICINE');
  });

  it.each([
    'kaunsi bus hai',
    'bus number',
    'bus ka number batao',
    'which bus is this',
    'aa kai bus che',
    'कौनसी बस है',
    'बस नंबर',
    'કઈ બસ છે',
  ])('BUS: %s', (q) => {
    expect(reading(q)).toBe('BUS');
  });

  it.each([
    'padh ke sunao',
    'padhke sunao',
    'read this out',
    'read it aloud',
    'aa vanchi sambhlavo',
    'पढ़ के सुनाओ',
    'વાંચી સંભળાવો',
  ])('DOCUMENT_READ: %s', (q) => {
    expect(reading(q)).toBe('DOCUMENT_READ');
  });

  it.each([
    'yeh kya hai',
    'rasta saaf hai',
    'mera phone kahan hai',
    'bus aa rahi hai',
    'theek hai',
  ])('is not a reading request: %s', (q) => {
    expect(reading(q)).toBeNull();
  });

  it('re-targets the classic payload and marks the mode', () => {
    const p = applyReadingIntent(resolveIntent('bus number', 'hi-IN'));
    expect(p.intent).toBe('IDENTIFY_ITEM');
    expect(p.routeTarget).toBe('CLOUD_GEMINI_VLM');
    expect(readReadingIntent(p)).toBe('BUS');
    expect(readReadingIntent(resolveIntent('yeh kya hai', 'hi-IN'))).toBeNull();
  });

  it('never overrides privacy commands or acknowledgements', () => {
    const privacy = applyReadingIntent(resolveIntent('camera band karo', 'hi-IN'));
    expect(privacy.intent).toBe('PRIVACY_TOGGLE');
    const ack = applyReadingIntent(resolveIntent('theek hai', 'hi-IN'));
    expect(ack.intent).toBe('UNKNOWN_FALLBACK');
  });
});
