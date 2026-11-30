import type { LanguageTag } from '../../contracts';

const GUJARATI_SCRIPT = /[઀-૿]/u;
const DEVANAGARI_SCRIPT = /[ऀ-ॿ]/u;

// Marker morphemes (TRD §6.1), anchored on word boundaries to avoid substring hits.
const GUJARATI_MARKERS = /\b(su|shu|che|chhe|kyan|aagal|nathi|tamari|raho|mane|vastu)\b/iu;
const HINDI_MARKERS =
  /\b(kya|kahan|kahaan|kidhar|hai|rasta|saaf|aage|dekho|rukiye|chashma|batao|lagao|hatao)\b/iu;

/** Detects query language from script, then Romanized marker morphemes. */
export function detectLanguage(text: string, fallback: LanguageTag = 'en-IN'): LanguageTag {
  if (GUJARATI_SCRIPT.test(text)) return 'gu-IN';
  if (DEVANAGARI_SCRIPT.test(text)) return 'hi-IN';
  if (GUJARATI_MARKERS.test(text)) return 'gu-IN';
  if (HINDI_MARKERS.test(text)) return 'hi-IN';
  return fallback;
}

/** Lowercase, strip punctuation (incl. Devanagari danda), collapse whitespace. */
export function cleanTranscript(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[\p{P}]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}
