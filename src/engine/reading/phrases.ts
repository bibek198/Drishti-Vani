import type { LanguageTag } from '../../contracts';
import type { ReadingIssue, StructuredReadingMode } from './types';

/**
 * Spoken phrase tables for the reading modes. Only hi-IN, gu-IN and en-IN are written here;
 * any other language falls back to en-IN. `{name}` placeholders are filled by `fill()`.
 */
export type Phrase = Partial<Record<LanguageTag, string>>;

export function phrase(table: Phrase, language: LanguageTag): string {
  return table[language] ?? table['en-IN'] ?? '';
}

/** Fills `{key}` placeholders; a missing key becomes ''. */
export function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/gu, (_m, key: string) => values[key] ?? '');
}

export function say(table: Phrase, language: LanguageTag, values: Record<string, string> = {}) {
  return fill(phrase(table, language), values);
}

// ───────────────────────────── guidance ─────────────────────────────

/** What went wrong, said first. 'none' covers low confidence with no named problem. */
export const ISSUE_PHRASES: Readonly<Record<ReadingIssue, Phrase>> = {
  blurry: {
    'hi-IN': 'Tasveer dhundhli hai.',
    'gu-IN': 'Photo jhankho che.',
    'en-IN': 'The picture is blurry.',
  },
  partial: {
    'hi-IN': 'Poora nahi dikh raha.',
    'gu-IN': 'Aakhu nathi dekhatu.',
    'en-IN': 'Part of it is cut off.',
  },
  folded: {
    'hi-IN': 'Muda hua hai.',
    'gu-IN': 'Valelu che.',
    'en-IN': 'It is folded.',
  },
  none: {
    'hi-IN': 'Saaf nahi dikha.',
    'gu-IN': 'Barabar na dekhayu.',
    'en-IN': 'I cannot read it clearly.',
  },
};

/** How to fix the shot, per mode. */
export const GUIDANCE_PHRASES: Readonly<Record<StructuredReadingMode, Phrase>> = {
  currency: {
    'hi-IN': 'Note seedha karke camera ke saamne rakhiye.',
    'gu-IN': 'Note seedhi kari ne camera saame raakho.',
    'en-IN': 'Hold the note flat in front of the camera.',
  },
  medicine: {
    'hi-IN': 'Patte ka likha hua hissa camera ki taraf kijiye.',
    'gu-IN': 'Patta nu lakhelu bhaag camera taraf raakho.',
    'en-IN': 'Turn the printed side towards the camera.',
  },
  bus: {
    'hi-IN': 'Phone bus ke number board ki taraf kijiye.',
    'gu-IN': 'Phone bus na number board taraf raakho.',
    'en-IN': 'Point the phone at the bus number board.',
  },
};

// ───────────────────────────── currency ─────────────────────────────

export const CURRENCY_PHRASES = {
  noteOne: { 'hi-IN': '{d} ka ek note', 'gu-IN': '{d} ni ek note', 'en-IN': 'one {d}-rupee note' },
  noteMany: {
    'hi-IN': '{d} ke {n} note',
    'gu-IN': '{d} ni {n} note',
    'en-IN': '{n} {d}-rupee notes',
  },
  coinOne: {
    'hi-IN': '{d} ka ek sikka',
    'gu-IN': '{d} no ek sikko',
    'en-IN': 'one {d}-rupee coin',
  },
  coinMany: {
    'hi-IN': '{d} ke {n} sikke',
    'gu-IN': '{d} na {n} sikka',
    'en-IN': '{n} {d}-rupee coins',
  },
  singleNote: {
    'hi-IN': '{d} rupaye ka note.',
    'gu-IN': '{d} rupiya ni note.',
    'en-IN': 'A {d}-rupee note.',
  },
  singleCoin: {
    'hi-IN': '{d} rupaye ka sikka.',
    'gu-IN': '{d} rupiya no sikko.',
    'en-IN': 'A {d}-rupee coin.',
  },
  total: { 'hi-IN': 'Kul {t} rupaye.', 'gu-IN': 'Kul {t} rupiya.', 'en-IN': 'Total {t} rupees.' },
  withdrawn2000: {
    'hi-IN': 'Do hazaar ka note 2023 mein waapas liya gaya, par abhi bhi kanooni mudra hai.',
    'gu-IN': '2000 ni note 2023 ma paachhi khenchai, pan haju kaydesar chalan che.',
    'en-IN': 'The 2000 note was withdrawn in 2023 but is still legal tender.',
  },
  nothing: {
    'hi-IN': 'Koi note ya sikka nahi dikha. Paise camera ke saamne rakhiye.',
    'gu-IN': 'Koi note ke sikko na dekhayo. Paisa camera saame raakho.',
    'en-IN': 'I see no notes or coins. Hold the money in front of the camera.',
  },
} satisfies Record<string, Phrase>;

// ───────────────────────────── medicine ─────────────────────────────

export const MEDICINE_PHRASES = {
  expired: {
    'hi-IN': 'Dhyaan dijiye, yeh dawai expire ho chuki hai. {med}, expiry {date} thi.',
    'gu-IN': 'Dhyaan aapo, aa dava expire thai gayi che. {med}, expiry {date} hati.',
    'en-IN': 'Warning, this medicine has expired. {med}, expiry was {date}.',
  },
  valid: {
    'hi-IN': '{med}. Expiry {date}.',
    'gu-IN': '{med}. Expiry {date}.',
    'en-IN': '{med}. Expires {date}.',
  },
  thisMonth: {
    'hi-IN': '{med}. Isi mahine, {date} mein expire hogi.',
    'gu-IN': '{med}. Aa mahine, {date} ma expire thashe.',
    'en-IN': '{med}. It expires this month, {date}.',
  },
  noExpiry: {
    'hi-IN': '{med}. Expiry saaf nahi dikhi, patta palat ke dikhaiye.',
    'gu-IN': '{med}. Expiry barabar na dekhai, patta ne fervi ne batavo.',
    'en-IN': '{med}. I cannot read the expiry, turn the strip over.',
  },
  mrp: { 'hi-IN': 'MRP {mrp} rupaye.', 'gu-IN': 'MRP {mrp} rupiya.', 'en-IN': 'MRP {mrp} rupees.' },
} satisfies Record<string, Phrase>;

// ───────────────────────────── bus ─────────────────────────────

export const BUS_PHRASES = {
  routeTo: {
    'hi-IN': 'Bus number {route}, {dest} jaa rahi hai.',
    'gu-IN': 'Bus number {route}, {dest} jaay che.',
    'en-IN': 'Bus number {route}, going to {dest}.',
  },
  routeOnly: {
    'hi-IN': 'Bus number {route}.',
    'gu-IN': 'Bus number {route}.',
    'en-IN': 'Bus number {route}.',
  },
} satisfies Record<string, Phrase>;

export const MONTHS_EN: readonly string[] = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
