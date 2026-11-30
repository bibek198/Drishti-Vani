import { describe, expect, it } from 'vitest';
import { resolveIntent } from './intentRouter';
import { cleanTranscript, detectLanguage } from './language';
import { evaluateAcousticInput } from './acousticGate';
import { romanizeIndic } from './transliterate';

describe('romanizeIndic', () => {
  it('transliterates common Hindi query words', () => {
    expect(romanizeIndic('क्या')).toBe('kya');
    expect(romanizeIndic('कहां')).toBe('kahan');
    expect(romanizeIndic('कहाँ')).toBe('kahan');
    expect(romanizeIndic('है')).toBe('hai');
    expect(romanizeIndic('रास्ता साफ')).toBe('rasta saf');
    expect(romanizeIndic('पर्दा लगाओ')).toBe('parda lagao');
    expect(romanizeIndic('कुर्सी')).toBe('kursi');
    expect(romanizeIndic('किधर')).toBe('kidhar');
  });

  it('maps English loanwords Chrome writes in Devanagari', () => {
    expect(romanizeIndic('बॉटल कहां है')).toBe('bottle kahan hai');
    expect(romanizeIndic('व्हाट इज इन फ्रंट ऑफ मी')).toBe('what is in front off me');
  });

  it('transliterates Gujarati through the parallel Devanagari layout', () => {
    expect(romanizeIndic('રસ્તો સાફ છે')).toBe('rasto saf chhe');
    expect(romanizeIndic('બોટલ ક્યાં છે')).toBe('botal kyan chhe');
    expect(romanizeIndic('આગળ શું છે')).toBe('agal shu chhe');
  });

  it('leaves Latin text unchanged', () => {
    expect(romanizeIndic('Bottle kahan hai?')).toBe('Bottle kahan hai?');
  });
});

describe('native-script transcripts reach the right intent', () => {
  const CASES: Array<[string, string, string | undefined, string]> = [
    ['बॉटल कहां है', 'FIND_OBJECT', 'bottle', 'hi-IN'],
    ['बोतल कहाँ है?', 'FIND_OBJECT', 'bottle', 'hi-IN'],
    ['सामने क्या है', 'SCENE_SUMMARY', undefined, 'hi-IN'],
    ['रास्ता साफ है', 'CLEARANCE_CHECK', undefined, 'hi-IN'],
    ['पर्दा लगाओ', 'PRIVACY_TOGGLE', 'CURTAIN_ON', 'hi-IN'],
    ['व्हाट इज इन फ्रंट ऑफ मी', 'SCENE_SUMMARY', undefined, 'hi-IN'],
    ['રસ્તો સાફ છે', 'CLEARANCE_CHECK', undefined, 'gu-IN'],
    ['બોટલ ક્યાં છે', 'FIND_OBJECT', 'bottle', 'gu-IN'],
    ['આ કેટલા નો નોટ છે', 'IDENTIFY_ITEM', undefined, 'gu-IN'],
  ];
  it.each(CASES)('%s', (raw, intent, target, lang) => {
    const cleaned = cleanTranscript(raw);
    expect(evaluateAcousticInput({ confidence: 0.9, cleanedTranscript: cleaned }).valid).toBe(true);
    // Language comes from the original script.
    expect(detectLanguage(raw)).toBe(lang);
    const p = resolveIntent(cleaned, detectLanguage(raw));
    expect(p.intent).toBe(intent);
    expect(p.targetEntity).toBe(target);
  });
});
