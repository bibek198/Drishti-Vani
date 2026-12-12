import type { LanguageTag } from '../../contracts';

/** Hindi number words 0–99 (Roman script). Hindi 1–99 is irregular, so it is a table. */
// prettier-ignore
const HINDI_0_99: readonly string[] = [
  'shoonya', 'ek', 'do', 'teen', 'chaar', 'paanch', 'chhah', 'saat', 'aath', 'nau',
  'das', 'gyaarah', 'baarah', 'terah', 'chaudah', 'pandrah', 'solah', 'satrah', 'athaarah', 'unnees',
  'bees', 'ikkees', 'baaees', 'teyees', 'chaubees', 'pachchees', 'chhabbees', 'sattaees', 'atthaaees', 'untees',
  'tees', 'ikattees', 'battees', 'taintees', 'chauntees', 'paintees', 'chhattees', 'saintees', 'adtees', 'untaalees',
  'chaalees', 'iktaalees', 'bayaalees', 'taintaalees', 'chavaalees', 'paintaalees', 'chhiyaalees', 'saintaalees', 'adtaalees', 'unchaas',
  'pachaas', 'ikyaavan', 'baavan', 'tirpan', 'chauvan', 'pachpan', 'chhappan', 'sattaavan', 'atthaavan', 'unsath',
  'saath', 'iksath', 'baasath', 'tirsath', 'chausath', 'painsath', 'chhiyaasath', 'sadsath', 'adsath', 'unhattar',
  'sattar', 'ikhattar', 'bahattar', 'tihattar', 'chauhattar', 'pachhattar', 'chhihattar', 'satattar', 'athhattar', 'unaasi',
  'assi', 'ikyaasi', 'bayaasi', 'tiraasi', 'chauraasi', 'pachaasi', 'chhiyaasi', 'sattaasi', 'atthaasi', 'nawaasi',
  'nabbe', 'ikyaanave', 'baanave', 'tiraanave', 'chauraanave', 'pachaanave', 'chhiyaanave', 'sattaanave', 'atthaanave', 'ninyaanave',
];

// prettier-ignore
const GUJARATI_1_10: readonly string[] = [
  '', 'ek', 'be', 'tran', 'chaar', 'paanch', 'chha', 'saat', 'aath', 'nav', 'das',
];

// prettier-ignore
const ENGLISH_1_10: readonly string[] = [
  '', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
];

/**
 * Indian-system Hindi words for a non-negative integer: 500 → "paanch sau",
 * 2680 → "do hazaar chhah sau assi", 150000 → "ek lakh pachaas hazaar".
 */
export function hindiNumber(n: number): string {
  const value = Math.floor(Math.abs(n));
  if (value < 100) return HINDI_0_99[value] ?? String(value);
  const parts: string[] = [];
  const crore = Math.floor(value / 10_000_000);
  const lakh = Math.floor(value / 100_000) % 100;
  const hazaar = Math.floor(value / 1000) % 100;
  const sau = Math.floor(value / 100) % 10;
  const rest = value % 100;
  if (crore > 0) parts.push(`${hindiNumber(crore)} crore`);
  if (lakh > 0) parts.push(`${HINDI_0_99[lakh] ?? ''} lakh`);
  if (hazaar > 0) parts.push(`${HINDI_0_99[hazaar] ?? ''} hazaar`);
  if (sau > 0) parts.push(`${HINDI_0_99[sau] ?? ''} sau`);
  if (rest > 0) parts.push(HINDI_0_99[rest] ?? '');
  return parts.join(' ');
}

/**
 * A rupee amount as spoken in `language`. Hindi uses words (matching the spec's
 * "Kul paanch sau rupaye"); Gujarati and English use digits, which their TTS voices read
 * natively.
 */
export function spokenAmount(n: number, language: LanguageTag): string {
  return language === 'hi-IN' ? hindiNumber(n) : String(n);
}

/** A small count ("do note", "be note", "two notes"); digits above ten. */
export function spokenCount(n: number, language: LanguageTag): string {
  if (language === 'hi-IN') return hindiNumber(n);
  const table = language === 'gu-IN' ? GUJARATI_1_10 : ENGLISH_1_10;
  return n >= 1 && n <= 10 ? (table[n] ?? String(n)) : String(n);
}
