import { describe, expect, it } from 'vitest';
import type { LanguageTag, RecognizedIntentType } from '../../contracts';
import { readPrivacyCommand, resolveIntent } from './intentRouter';
import { cleanTranscript, detectLanguage } from './language';

function route(raw: string) {
  const cleaned = cleanTranscript(raw);
  return resolveIntent(cleaned, detectLanguage(cleaned));
}

const CASES: Array<[string, RecognizedIntentType, string | undefined, LanguageTag]> = [
  // PRD FR-2.3 examples
  ['Where is my bottle?', 'FIND_OBJECT', 'bottle', 'en-IN'],
  ['Chashma kidhar hai?', 'FIND_OBJECT', 'spectacles', 'hi-IN'],
  ['Bottle kyan che?', 'FIND_OBJECT', 'bottle', 'gu-IN'],
  ['What is in front of me?', 'SCENE_SUMMARY', undefined, 'en-IN'],
  ['Samne kya hai?', 'SCENE_SUMMARY', undefined, 'hi-IN'],
  ['Aagal su che?', 'SCENE_SUMMARY', undefined, 'gu-IN'],
  ['What do you see?', 'SCENE_SUMMARY', undefined, 'en-IN'],
  ['Aas paas kya hai?', 'SCENE_SUMMARY', undefined, 'hi-IN'],
  ['Who is the prime minister of India?', 'GENERAL_CHAT', undefined, 'en-IN'],
  ['Aaj mausam kaisa hai?', 'GENERAL_CHAT', undefined, 'hi-IN'],
  ['Tell me a joke', 'GENERAL_CHAT', undefined, 'en-IN'],
  ['Is the path clear?', 'CLEARANCE_CHECK', undefined, 'en-IN'],
  ['Rasta saaf hai?', 'CLEARANCE_CHECK', undefined, 'hi-IN'],
  ['Aage rasto saaf che?', 'CLEARANCE_CHECK', undefined, 'gu-IN'],
  ['Yeh kya hai?', 'IDENTIFY_ITEM', undefined, 'hi-IN'],
  ['What is this note?', 'IDENTIFY_ITEM', undefined, 'en-IN'],
  ['Medicine strip pe kya likha hai?', 'IDENTIFY_ITEM', undefined, 'hi-IN'],
  ['Kaunsa note hai?', 'IDENTIFY_ITEM', undefined, 'hi-IN'],
  // Flow doc journeys
  ['Aa ketla no note che?', 'IDENTIFY_ITEM', undefined, 'gu-IN'],
  ['Dawa nu naam su che?', 'IDENTIFY_ITEM', undefined, 'gu-IN'],
  ['Samne rasta saaf hai?', 'CLEARANCE_CHECK', undefined, 'hi-IN'],
  // Lexicon normalization
  ['Paani kahan hai', 'FIND_OBJECT', 'bottle', 'hi-IN'],
  ['Kursi kidhar hai', 'FIND_OBJECT', 'chair', 'hi-IN'],
  ['mera phone kahan hai', 'FIND_OBJECT', 'phone', 'hi-IN'],
  ['बोतल कहां है', 'FIND_OBJECT', 'bottle', 'hi-IN'],
  ['रास्ता साफ है', 'CLEARANCE_CHECK', undefined, 'hi-IN'],
];

describe('resolveIntent', () => {
  it.each(CASES)('%s → %s', (raw, intent, target, language) => {
    const p = route(raw);
    expect(p.intent).toBe(intent);
    expect(p.targetEntity).toBe(target);
    expect(p.language).toBe(language);
  });

  it('routes edge, cloud and internal targets', () => {
    expect(route('bottle kahan hai').routeTarget).toBe('EDGE_SPATIAL_BUFFER');
    expect(route('yeh kya hai').routeTarget).toBe('CLOUD_GEMINI_VLM');
    // Non-COCO objects cannot be found on-device → cloud.
    expect(route('chashma kahan hai').routeTarget).toBe('CLOUD_GEMINI_VLM');
    expect(route('parda lagao').routeTarget).toBe('INTERNAL_COMMAND');
  });

  it('distinguishes privacy on / off / toggle', () => {
    expect(readPrivacyCommand(route('Parda lagao'))).toBe('CURTAIN_ON');
    expect(readPrivacyCommand(route('Parda hatao'))).toBe('CURTAIN_OFF');
    expect(readPrivacyCommand(route('privacy mode'))).toBe('CURTAIN_ON');
    expect(readPrivacyCommand(route('curtain'))).toBe('CURTAIN_TOGGLE');
  });

  it('treats acknowledgements as silent fallback', () => {
    for (const ack of ['Theek hai', 'Okay', 'ruk gaya', 'accha']) {
      const p = route(ack);
      expect(p.intent).toBe('UNKNOWN_FALLBACK');
      expect(p.routeTarget).toBe('INTERNAL_COMMAND');
    }
  });

  it('uses word boundaries for Romanized lexicon terms', () => {
    // "card" must not match "car", "scarf" must not match "car"
    expect(route('what is on the card kya hai').intent).not.toBe('FIND_OBJECT');
    expect(route('where is the car').targetEntity).toBe('car');
  });

  it('marks invalid input as fallback', () => {
    expect(resolveIntent('bottle kahan hai', 'hi-IN', false).intent).toBe('UNKNOWN_FALLBACK');
  });
});
