import type { LanguageTag } from '../../contracts';
import { romanizeIndic } from './transliterate';

// ───────────────────────────── the ten languages ─────────────────────────────

/** Every supported language, in settings-picker order. */
export const LANGUAGE_TAGS = [
  'hi-IN',
  'gu-IN',
  'mr-IN',
  'ta-IN',
  'te-IN',
  'bn-IN',
  'kn-IN',
  'ml-IN',
  'pa-IN',
  'en-IN',
] as const satisfies readonly LanguageTag[];

// Compile-time guard: fails if LanguageTag gains a member that LANGUAGE_TAGS lacks.
type MissingTag = Exclude<LanguageTag, (typeof LANGUAGE_TAGS)[number]>;
export const ALL_LANGUAGE_TAGS_LISTED: [MissingTag] extends [never] ? true : never = true;

export type Script =
  | 'LATIN'
  | 'DEVANAGARI'
  | 'BENGALI'
  | 'GURMUKHI'
  | 'GUJARATI'
  | 'TAMIL'
  | 'TELUGU'
  | 'KANNADA'
  | 'MALAYALAM';

export interface LanguageInfo {
  /** English name (settings label). */
  name: string;
  /** Endonym in its own script (settings hint, `lang` attribute). */
  nativeName: string;
  /** Script our spoken phrases for this language are written in. */
  phraseScript: Script;
  /** Script speech recognisers return for this locale. */
  nativeScript: Script;
  /** Where a missing phrase falls back to (see `pickPhrase`). */
  phraseFallback: LanguageTag;
}

/**
 * Script choice for spoken text.
 *
 * hi-IN and gu-IN keep their v1 Romanized phrases ("Ruko! Daayein se auto!"): they match the
 * PRD examples, every existing test and the Hindi Web Speech voice reads Romanized Hinglish
 * well, so there was no strong reason to change them.
 *
 * The seven new languages (mr, ta, te, bn, kn, ml, pa) are written in NATIVE SCRIPT. Indic TTS
 * engines (Sarvam Bulbul, Bhashini/AI4Bharat IndicTTS, and the Google ta-IN / te-IN / bn-IN …
 * Web Speech voices) are trained on native-script text; Romanized Tamil or Malayalam has no
 * standard spelling, so those voices mispronounce it (vowel length, retroflex ழ/ள, geminates
 * are lost). Native script is also what their recognisers return, so detection and replies
 * stay in one script. When a native-script reply has to be spoken by an English voice (last
 * fallback), the speech layer romanises it on the fly (`romanizeIndic`).
 */
export const LANGUAGE_INFO: Readonly<Record<LanguageTag, LanguageInfo>> = {
  'hi-IN': {
    name: 'Hindi',
    nativeName: 'हिन्दी',
    phraseScript: 'LATIN',
    nativeScript: 'DEVANAGARI',
    phraseFallback: 'en-IN',
  },
  'gu-IN': {
    name: 'Gujarati',
    nativeName: 'ગુજરાતી',
    phraseScript: 'LATIN',
    nativeScript: 'GUJARATI',
    phraseFallback: 'hi-IN',
  },
  'mr-IN': {
    name: 'Marathi',
    nativeName: 'मराठी',
    phraseScript: 'DEVANAGARI',
    nativeScript: 'DEVANAGARI',
    phraseFallback: 'hi-IN',
  },
  'ta-IN': {
    name: 'Tamil',
    nativeName: 'தமிழ்',
    phraseScript: 'TAMIL',
    nativeScript: 'TAMIL',
    phraseFallback: 'en-IN',
  },
  'te-IN': {
    name: 'Telugu',
    nativeName: 'తెలుగు',
    phraseScript: 'TELUGU',
    nativeScript: 'TELUGU',
    phraseFallback: 'en-IN',
  },
  'bn-IN': {
    name: 'Bengali',
    nativeName: 'বাংলা',
    phraseScript: 'BENGALI',
    nativeScript: 'BENGALI',
    phraseFallback: 'en-IN',
  },
  'kn-IN': {
    name: 'Kannada',
    nativeName: 'ಕನ್ನಡ',
    phraseScript: 'KANNADA',
    nativeScript: 'KANNADA',
    phraseFallback: 'en-IN',
  },
  'ml-IN': {
    name: 'Malayalam',
    nativeName: 'മലയാളം',
    phraseScript: 'MALAYALAM',
    nativeScript: 'MALAYALAM',
    phraseFallback: 'en-IN',
  },
  'pa-IN': {
    name: 'Punjabi',
    nativeName: 'ਪੰਜਾਬੀ',
    phraseScript: 'GURMUKHI',
    nativeScript: 'GURMUKHI',
    phraseFallback: 'hi-IN',
  },
  'en-IN': {
    name: 'English',
    nativeName: 'English',
    phraseScript: 'LATIN',
    nativeScript: 'LATIN',
    phraseFallback: 'en-IN',
  },
};

export function isLanguageTag(value: unknown): value is LanguageTag {
  return typeof value === 'string' && (LANGUAGE_TAGS as readonly string[]).includes(value);
}

/** True for languages whose phrases are written in an Indic script (mr, ta, te, bn, kn, ml, pa). */
export function usesNativeScriptPhrases(language: LanguageTag): boolean {
  return LANGUAGE_INFO[language].phraseScript !== 'LATIN';
}

/**
 * Where a missing phrase comes from: Hindi for the Hindi-belt / Devanagari-adjacent languages
 * (gu, mr, pa), Indian English for the south and east (ta, te, kn, ml, bn), whose speakers
 * understand English loan phrasing far better than Hindi.
 */
export function phraseFallbackLanguage(language: LanguageTag): LanguageTag {
  return LANGUAGE_INFO[language].phraseFallback;
}

/**
 * Picks the phrase for `language` from a table that may only cover some languages.
 *
 *   pickPhrase({ 'hi-IN': 'Kul 370 rupaye', 'gu-IN': 'Kul 370 rupiya', 'en-IN': '370 rupees' }, 'ta-IN')
 *     → '370 rupees'   (ta-IN → en-IN)
 *   … same table, 'mr-IN' → 'Kul 370 rupaye'   (mr-IN → hi-IN)
 *
 * Order: the language itself → its `phraseFallback` (hi-IN or en-IN) → en-IN → hi-IN → any.
 * New features may ship hi/gu/en strings only and still speak something sensible in all ten
 * languages; the speech layer notices Roman text tagged as a native-script language and
 * routes it to a voice that can read it (`speechLanguageFor`).
 */
export function pickPhrase(
  table: Partial<Record<LanguageTag, string>>,
  language: LanguageTag,
): string {
  return pickPhraseWithLanguage(table, language).text;
}

/** Like `pickPhrase`, but also returns which language the chosen text is actually in. */
export function pickPhraseWithLanguage(
  table: Partial<Record<LanguageTag, string>>,
  language: LanguageTag,
): { text: string; language: LanguageTag } {
  const order: LanguageTag[] = [language, phraseFallbackLanguage(language), 'en-IN', 'hi-IN'];
  for (const tag of order) {
    const text = table[tag];
    if (text !== undefined) return { text, language: tag };
  }
  for (const tag of LANGUAGE_TAGS) {
    const text = table[tag];
    if (text !== undefined) return { text, language: tag };
  }
  return { text: '', language };
}

// ───────────────────────────── scripts ─────────────────────────────

/** Unicode block per Indic script (the blocks share the ISCII layout, 0x80 apart). */
export const SCRIPT_RANGES: ReadonlyArray<readonly [Script, number, number]> = [
  ['DEVANAGARI', 0x0900, 0x097f],
  ['BENGALI', 0x0980, 0x09ff],
  ['GURMUKHI', 0x0a00, 0x0a7f],
  ['GUJARATI', 0x0a80, 0x0aff],
  ['TAMIL', 0x0b80, 0x0bff],
  ['TELUGU', 0x0c00, 0x0c7f],
  ['KANNADA', 0x0c80, 0x0cff],
  ['MALAYALAM', 0x0d00, 0x0d7f],
];

function scriptOf(codePoint: number): Script | null {
  if ((codePoint >= 0x41 && codePoint <= 0x5a) || (codePoint >= 0x61 && codePoint <= 0x7a)) {
    return 'LATIN';
  }
  for (const [script, start, end] of SCRIPT_RANGES) {
    if (codePoint >= start && codePoint <= end) return script;
  }
  return null;
}

/** Letter counts per script (digits, spaces and punctuation are ignored). */
export function countScripts(text: string): Partial<Record<Script, number>> {
  const counts: Partial<Record<Script, number>> = {};
  for (const ch of text) {
    const script = scriptOf(ch.codePointAt(0) ?? 0);
    if (script) counts[script] = (counts[script] ?? 0) + 1;
  }
  return counts;
}

/** The Indic script with the most letters, or null for Latin-only / empty text. */
export function dominantIndicScript(text: string): Script | null {
  let best: Script | null = null;
  let bestCount = 0;
  for (const [script, count] of Object.entries(countScripts(text)) as Array<[Script, number]>) {
    if (script !== 'LATIN' && count > bestCount) {
      best = script;
      bestCount = count;
    }
  }
  return best;
}

const SCRIPT_LANGUAGE: Readonly<Partial<Record<Script, LanguageTag>>> = {
  BENGALI: 'bn-IN',
  GURMUKHI: 'pa-IN',
  GUJARATI: 'gu-IN',
  TAMIL: 'ta-IN',
  TELUGU: 'te-IN',
  KANNADA: 'kn-IN',
  MALAYALAM: 'ml-IN',
};

// ───────────────────────────── detection ─────────────────────────────

// Devanagari is shared by Hindi and Marathi: separate them by function words. No \b for
// non-ASCII text, so these are matched as substrings of whitespace-split tokens.
const MARATHI_DEVANAGARI = new Set([
  'आहे',
  'आहेत',
  'कुठे',
  'काय',
  'माझा',
  'माझी',
  'माझे',
  'तुम्ही',
  'नाही',
  'समोर',
  'दिसत',
  'सांगा',
  'किती',
]);
const HINDI_DEVANAGARI = new Set([
  'है',
  'हैं',
  'कहाँ',
  'कहां',
  'क्या',
  'मेरा',
  'मेरी',
  'नहीं',
  'सामने',
  'में',
  'कितने',
  'बताओ',
]);

// Romanized marker morphemes (TRD §6.1), anchored on word boundaries.
const ROMAN_MARKERS: ReadonlyArray<readonly [LanguageTag, RegExp]> = [
  [
    'gu-IN',
    /\b(su|shu|che|chhe|kyan|aagal|agal|nathi|tamari|raho|mane|vastu|ketla|ketala|maru|marun|chhun|chhu|betho|bethi|jagya|jagyane|bhuli|teni|tena|hatu|hato|badhu|badhun|rupiya|nu|tamaru|rasto)\b/giu,
  ],
  [
    'mr-IN',
    /\b(aahe|ahe|aahet|kuthe|kuthay|kay|kaay|majha|maza|mazha|majhi|mazi|majhe|maze|tumhi|tumcha|tumchi|samor|disat|nahiye|sanga|kiti|ithe|zala|jhala)\b/giu,
  ],
  [
    'hi-IN',
    /\b(kya|kahan|kahaan|kidhar|hai|rasta|saaf|saf|aage|samne|samane|dekho|rukiye|chashma|batao|lagao|hatao|kitne|kitane|mera|meri|hoon|baitha|baithi|jagah|yaad|bhool|bhul|uske|usake|rakha|karo|kariye|karna|karte|karti|band|chalu|kaise|kaisa|kaisi|aap|aapka|aapki|tum|tumhara|tumhari|mujhe|mujhko|kuch|kuchh|nahi|nahin|bhi|aur|kaun|kyun|kyon|kab|accha|achha|theek|thik|bahut|abhi|aaj|mausam|bolo|boliye|suniye|bataiye|chahiye|sakte|sakti|raha|rahi|rahe|namaste|shukriya|dhanyavad|dhanyavaad)\b/giu,
  ],
  // Conservative markers for Romanized South/East/Punjabi speech: only words that are not
  // also English or Hindi (no "ache", "undo", "ide").
  ['ta-IN', /\b(enga|engey|irukku|irukka|munnadi|sollu|paaru)\b/giu],
  ['te-IN', /\b(ekkada|undi|emiti|ledu|cheppu|chudu)\b/giu],
  ['kn-IN', /\b(elli|ellide|yenu|illi|nodi|heli)\b/giu],
  ['ml-IN', /\b(evide|enthanu|entha|aano|kaanunilla|nokku)\b/giu],
  ['bn-IN', /\b(kothay|kothae|achhe|tomar|aamar|dekhao)\b/giu],
  ['pa-IN', /\b(kithe|kitthe|hega|tuhada|tuhanu|mainu|dasso)\b/giu],
];

function countMatches(re: RegExp, text: string): number {
  return text.match(re)?.length ?? 0;
}

function devanagariLanguage(text: string, hint: LanguageTag | undefined): LanguageTag {
  let mr = 0;
  let hi = 0;
  for (const token of text.split(/[\s\p{P}]+/u)) {
    if (MARATHI_DEVANAGARI.has(token)) mr++;
    if (HINDI_DEVANAGARI.has(token)) hi++;
  }
  if (text.includes('ळ')) mr++; // ळ is everyday Marathi, rare in Hindi
  if (mr > hi) return 'mr-IN';
  if (hi > mr) return 'hi-IN';
  return hint === 'mr-IN' ? 'mr-IN' : 'hi-IN';
}

/**
 * Per-utterance language detection, for speech, Wispr Flow dictation and typed text alike.
 *
 *  1. Script of the ORIGINAL text (cleaning romanises it): the Indic script with the most
 *     letters wins, so code-mixed "मेरा phone कहाँ है" is Hindi and "என் phone எங்கே" Tamil.
 *     Devanagari is split into Hindi / Marathi by function words (and the recogniser hint).
 *  2. Romanized marker words (Hinglish, Gujlish, Romanized Marathi, a few for the others);
 *     most matches wins, ties go to the earlier language (gu, mr, hi, …).
 *  3. `fallback` (default en-IN) when nothing matched: plain English.
 *
 * `hint` is the recogniser locale; it only breaks Hindi/Marathi ties within Devanagari.
 */
export function detectLanguage(
  text: string,
  fallback: LanguageTag = 'en-IN',
  hint?: LanguageTag,
): LanguageTag {
  const script = dominantIndicScript(text);
  if (script === 'DEVANAGARI') return devanagariLanguage(text, hint);
  if (script) return SCRIPT_LANGUAGE[script] ?? fallback;

  let best: LanguageTag | null = null;
  let bestCount = 0;
  for (const [language, re] of ROMAN_MARKERS) {
    const n = countMatches(re, text);
    if (n > bestCount) {
      best = language;
      bestCount = n;
    }
  }
  return best ?? fallback;
}

/**
 * The language a TTS voice should use for `text` that was composed for `language`.
 * A native-script language given Roman text (a phrase that fell back via `pickPhrase`, or a
 * cloud answer in Hinglish) is spoken by its fallback language's voice instead, because a
 * Tamil voice cannot read "Kul 370 rupaye".
 */
export function speechLanguageFor(text: string, language: LanguageTag): LanguageTag {
  if (!usesNativeScriptPhrases(language)) return language;
  if (dominantIndicScript(text) !== null) return language;
  return /[A-Za-z]/u.test(text) ? phraseFallbackLanguage(language) : language;
}

/**
 * Lowercase, strip punctuation (incl. the danda), collapse whitespace, and romanise every
 * Indic script so native-script transcripts reach the Roman intent lexicon.
 * Use `detectLanguage` on the *original* text: script is its strongest signal.
 */
export function cleanTranscript(raw: string): string {
  return romanizeIndic(raw)
    .toLowerCase()
    .replace(/[\p{P}]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}
