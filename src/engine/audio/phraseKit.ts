import type { LanguageTag } from '../../contracts';

/**
 * Shared building blocks for the native-script languages (mr, ta, te, bn, kn, ml, pa), used
 * by the response, memory and alert phrase tables. hi/gu/en keep their own v1 helpers.
 *
 * For phrase lookup with fallback (hi-IN for gu/mr/pa, en-IN for the south and east) use
 * `pickPhrase` from ./language.
 */

/** Number words 1–10, in the form used before a counted noun ("three steps"). */
const NUMBER_WORDS: Readonly<Partial<Record<LanguageTag, readonly string[]>>> = {
  'mr-IN': ['', 'एक', 'दोन', 'तीन', 'चार', 'पाच', 'सहा', 'सात', 'आठ', 'नऊ', 'दहा'],
  'ta-IN': ['', 'ஒரு', 'இரண்டு', 'மூன்று', 'நான்கு', 'ஐந்து', 'ஆறு', 'ஏழு', 'எட்டு', 'ஒன்பது', 'பத்து'],
  'te-IN': ['', 'ఒక', 'రెండు', 'మూడు', 'నాలుగు', 'ఐదు', 'ఆరు', 'ఏడు', 'ఎనిమిది', 'తొమ్మిది', 'పది'],
  'bn-IN': ['', 'এক', 'দুই', 'তিন', 'চার', 'পাঁচ', 'ছয়', 'সাত', 'আট', 'নয়', 'দশ'],
  'kn-IN': ['', 'ಒಂದು', 'ಎರಡು', 'ಮೂರು', 'ನಾಲ್ಕು', 'ಐದು', 'ಆರು', 'ಏಳು', 'ಎಂಟು', 'ಒಂಬತ್ತು', 'ಹತ್ತು'],
  'ml-IN': ['', 'ഒരു', 'രണ്ട്', 'മൂന്ന്', 'നാല്', 'അഞ്ച്', 'ആറ്', 'ഏഴ്', 'എട്ട്', 'ഒമ്പത്', 'പത്ത്'],
  'pa-IN': ['', 'ਇੱਕ', 'ਦੋ', 'ਤਿੰਨ', 'ਚਾਰ', 'ਪੰਜ', 'ਛੇ', 'ਸੱਤ', 'ਅੱਠ', 'ਨੌਂ', 'ਦਸ'],
};

/**
 * Step unit, singular and plural. Indian walking directions count steps ("teen kadam").
 * TODO(native-review): ta "அடி" (also "foot"), ml "ചുവട്", bn "পা" as the everyday word for
 * a walking step.
 */
const STEP_UNIT: Readonly<Partial<Record<LanguageTag, readonly [string, string]>>> = {
  'mr-IN': ['पाऊल', 'पावले'],
  'ta-IN': ['அடி', 'அடி'],
  'te-IN': ['అడుగు', 'అడుగులు'],
  'bn-IN': ['পা', 'পা'],
  'kn-IN': ['ಹೆಜ್ಜೆ', 'ಹೆಜ್ಜೆ'],
  'ml-IN': ['ചുവട്', 'ചുവട്'],
  'pa-IN': ['ਕਦਮ', 'ਕਦਮ'],
};

/** "तीन पावले", "மூன்று அடி", "ਤਿੰਨ ਕਦਮ"; digits above ten. English for other languages. */
export function nativeStepsPhrase(steps: number, language: LanguageTag): string {
  const n = Math.max(1, Math.round(steps));
  const unit = STEP_UNIT[language];
  if (!unit) return `${n} ${n === 1 ? 'step' : 'steps'}`;
  const word = NUMBER_WORDS[language]?.[n] ?? String(n);
  return `${word} ${n === 1 ? unit[0] : unit[1]}`;
}
