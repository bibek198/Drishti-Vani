import type { LanguageTag } from '../../contracts';
import { romanizeIndic } from './transliterate';

const GUJARATI_SCRIPT = /[઀-૿]/u;
const DEVANAGARI_SCRIPT = /[ऀ-ॿ]/u;

// Marker morphemes (TRD §6.1), anchored on word boundaries to avoid substring hits.
const GUJARATI_MARKERS =
  /\b(su|shu|che|chhe|kyan|aagal|agal|nathi|tamari|raho|mane|vastu|ketla|ketala)\b/iu;
const HINDI_MARKERS =
  /\b(kya|kahan|kahaan|kidhar|hai|rasta|saaf|saf|aage|samne|samane|dekho|rukiye|chashma|batao|lagao|hatao|kitne|kitane)\b/iu;

/** Detects query language from script, then Romanized marker morphemes. */
export function detectLanguage(text: string, fallback: LanguageTag = 'en-IN'): LanguageTag {
  if (GUJARATI_SCRIPT.test(text)) return 'gu-IN';
  if (DEVANAGARI_SCRIPT.test(text)) return 'hi-IN';
  if (GUJARATI_MARKERS.test(text)) return 'gu-IN';
  if (HINDI_MARKERS.test(text)) return 'hi-IN';
  return fallback;
}

/**
 * Lowercase, strip punctuation (incl. Devanagari danda), collapse whitespace, and romanise
 * Devanagari / Gujarati so native-script transcripts reach the Roman intent lexicon.
 * Use `detectLanguage` on the *original* text: script is its strongest signal.
 */
export function cleanTranscript(raw: string): string {
  return romanizeIndic(raw)
    .toLowerCase()
    .replace(/[\p{P}]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}
