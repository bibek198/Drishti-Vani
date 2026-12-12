import { DRISHTI_CONFIG } from '../../config/constants';
import type { LanguageTag } from '../../contracts';
import { countWords } from '../audio/brevity';
import { spokenAmount, spokenCount } from './numbers';
import {
  BUS_PHRASES,
  CURRENCY_PHRASES,
  GUIDANCE_PHRASES,
  ISSUE_PHRASES,
  MEDICINE_PHRASES,
  MONTHS_EN,
  say,
} from './phrases';
import {
  VALID_COINS,
  VALID_NOTES,
  WITHDRAWN_NOTE,
  type BusReading,
  type CurrencyReading,
  type MoneyItem,
  type MedicineReading,
  type ReadingIssue,
  type StructuredReading,
  type StructuredReadingMode,
} from './types';

/**
 * Deterministic spoken answers for the reading modes. The model only reports what it read;
 * every total, validity check and expiry comparison happens here. Rule: low confidence or a
 * named issue never yields an amount, a medicine or a route, only guidance on the next shot.
 */

const MAX_WORDS = DRISHTI_CONFIG.AUDIO.MAX_RESPONSE_WORDS;

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The first candidate that fits the spoken word cap (the last one is used regardless). */
function firstThatFits(candidates: readonly string[]): string {
  for (const c of candidates) if (countWords(c) <= MAX_WORDS) return c;
  return candidates[candidates.length - 1] ?? '';
}

/** "Tasveer dhundhli hai. Note seedha karke camera ke saamne rakhiye." */
export function composeReadingGuidance(
  mode: StructuredReadingMode,
  issue: ReadingIssue,
  language: LanguageTag,
): string {
  return `${say(ISSUE_PHRASES[issue], language)} ${say(GUIDANCE_PHRASES[mode], language)}`;
}

function isClear(r: { confidence: string; issue: ReadingIssue }): boolean {
  return r.confidence !== 'low' && r.issue === 'none';
}

// ───────────────────────────── currency ─────────────────────────────

/** Every denomination is a current ₹ note or coin. Anything else is treated as low confidence. */
export function hasOnlyValidDenominations(r: CurrencyReading): boolean {
  return (
    r.notes.every((n) => VALID_NOTES.has(n.denomination)) &&
    r.coins.every((c) => VALID_COINS.has(c.denomination))
  );
}

export function currencyTotal(r: CurrencyReading): number {
  return [...r.notes, ...r.coins].reduce((sum, i) => sum + i.denomination * i.count, 0);
}

/** True when an amount may be spoken: confident, no issue, only real denominations. */
export function isConfidentCurrency(r: CurrencyReading): boolean {
  return isClear(r) && hasOnlyValidDenominations(r);
}

/** Merges duplicate denominations and sorts high to low. */
function grouped(items: readonly MoneyItem[]): MoneyItem[] {
  const map = new Map<number, number>();
  for (const i of items) map.set(i.denomination, (map.get(i.denomination) ?? 0) + i.count);
  return [...map.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([denomination, count]) => ({ denomination, count }));
}

/**
 * "Do sau ke do note, ek sau ka ek note. Kul teen sau rupaye." Single note: "Paanch sau
 * rupaye ka note." A ₹2000 note adds that it was withdrawn but is still legal tender.
 */
export function composeCurrency(r: CurrencyReading, language: LanguageTag): string {
  if (!isConfidentCurrency(r)) {
    // An unknown denomination is a misread, never an amount.
    return composeReadingGuidance('currency', r.issue, language);
  }
  const notes = grouped(r.notes);
  const coins = grouped(r.coins);
  if (notes.length === 0 && coins.length === 0) return say(CURRENCY_PHRASES.nothing, language);

  const P = CURRENCY_PHRASES;
  const d = (n: number) => spokenAmount(n, language);
  const total = currencyTotal(r);
  const totalText = say(P.total, language, { t: d(total) });
  const withdrawn = notes.some((n) => n.denomination === WITHDRAWN_NOTE)
    ? ` ${say(P.withdrawn2000, language)}`
    : '';

  const single = notes.length + coins.length === 1 && (notes[0] ?? coins[0])?.count === 1;
  if (single) {
    const only = notes[0] ?? coins[0];
    const table = notes[0] ? P.singleNote : P.singleCoin;
    return capitalize(say(table, language, { d: d(only?.denomination ?? 0) }) + withdrawn);
  }

  const parts = [
    ...notes.map((n) =>
      say(n.count === 1 ? P.noteOne : P.noteMany, language, {
        d: d(n.denomination),
        n: spokenCount(n.count, language),
      }),
    ),
    ...coins.map((c) =>
      say(c.count === 1 ? P.coinOne : P.coinMany, language, {
        d: d(c.denomination),
        n: spokenCount(c.count, language),
      }),
    ),
  ];
  const breakdown = `${capitalize(parts.join(', '))}.`;
  // Speech is capped at 20 words: the total matters most, then the ₹2000 notice.
  return firstThatFits([
    `${breakdown} ${totalText}${withdrawn}`,
    `${totalText}${withdrawn}`,
    totalText,
  ]);
}

// ───────────────────────────── medicine ─────────────────────────────

const MONTH_INDEX: Readonly<Record<string, number>> = Object.fromEntries(
  MONTHS_EN.flatMap((m, i): Array<[string, number]> => [
    [m.toLowerCase(), i + 1],
    [m.slice(0, 3).toLowerCase(), i + 1],
  ]).concat([['sept', 9]]),
);

export interface ExpiryDate {
  year: number;
  /** 1–12 */
  month: number;
}

function expiry(year: number, month: number): ExpiryDate | null {
  const y = year < 100 ? 2000 + year : year;
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  if (!Number.isInteger(y) || y < 2000 || y > 2099) return null;
  return { year: y, month };
}

/**
 * Parses a printed expiry: "2027-03", "03/2027", "03/27", "MAR 2027", "EXP. 03-27",
 * "2027-03-31", "31/03/2027". Returns null when it is not a credible month and year.
 */
export function parseExpiry(raw: string | null): ExpiryDate | null {
  if (!raw) return null;
  const s = raw
    .trim()
    .toLowerCase()
    .replace(/^(?:exp(?:iry)?(?:\s*date)?|use before|best before)[.:\s]*/u, '')
    .trim();
  let m = /^(\d{4})[-/.](\d{1,2})(?:[-/.]\d{1,2})?$/u.exec(s);
  if (m) return expiry(Number(m[1]), Number(m[2]));
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/u.exec(s);
  if (m) return expiry(Number(m[3]), Number(m[2]));
  m = /^(\d{1,2})\s*[-/. ]\s*(\d{2}|\d{4})$/u.exec(s);
  if (m) return expiry(Number(m[2]), Number(m[1]));
  m = /^([a-z]{3,9})[\s\-/.,']*(\d{2}|\d{4})$/u.exec(s);
  if (m) {
    const month = MONTH_INDEX[m[1] ?? ''];
    return month ? expiry(Number(m[2]), month) : null;
  }
  return null;
}

export type ExpiryStatus = 'expired' | 'this-month' | 'valid';

/** Medicines are good through the last day of the printed expiry month. */
export function expiryStatus(e: ExpiryDate, now: Date): ExpiryStatus {
  const nowIndex = now.getFullYear() * 12 + now.getMonth(); // month 0-based
  const expIndex = e.year * 12 + (e.month - 1);
  if (nowIndex > expIndex) return 'expired';
  return nowIndex === expIndex ? 'this-month' : 'valid';
}

/**
 * "Paracetamol 500 mg. Expiry March 2027. MRP 30 rupaye." An expired medicine is said first:
 * "Dhyaan dijiye, yeh dawai expire ho chuki hai. …"
 */
export function composeMedicine(r: MedicineReading, language: LanguageTag, now: Date): string {
  if (!isClear(r) || !r.name) return composeReadingGuidance('medicine', r.issue, language);
  const med = r.strength ? `${r.name} ${r.strength}` : r.name;
  const mrp = r.mrp === null ? '' : say(MEDICINE_PHRASES.mrp, language, { mrp: String(r.mrp) });
  const parsed = parseExpiry(r.expiry);
  if (!parsed) return say(MEDICINE_PHRASES.noExpiry, language, { med });

  const date = `${MONTHS_EN[parsed.month - 1] ?? ''} ${parsed.year}`;
  const status = expiryStatus(parsed, now);
  if (status === 'expired') return say(MEDICINE_PHRASES.expired, language, { med, date });
  const base = say(
    status === 'this-month' ? MEDICINE_PHRASES.thisMonth : MEDICINE_PHRASES.valid,
    language,
    { med, date },
  );
  return firstThatFits(mrp ? [`${base} ${mrp}`, base] : [base]);
}

// ───────────────────────────── bus ─────────────────────────────

const DEVANAGARI_ZERO = 0x0966;
const GUJARATI_ZERO = 0x0ae6;

/** Indic digits → Latin, then only letters, digits, space, '-' and '/' (e.g. "45A", "7/1"). */
export function normalizeRoute(raw: string | null): string | null {
  if (!raw) return null;
  const latin = raw
    .replace(/[०-९]/gu, (c) => String(c.charCodeAt(0) - DEVANAGARI_ZERO))
    .replace(/[૦-૯]/gu, (c) => String(c.charCodeAt(0) - GUJARATI_ZERO))
    .trim()
    .toUpperCase();
  return /^[A-Z0-9][A-Z0-9 /-]{0,11}$/u.test(latin) && /\d/u.test(latin) ? latin : null;
}

/** "Bus number 45, Lal Darwaja jaa rahi hai." */
export function composeBus(r: BusReading, language: LanguageTag): string {
  const route = normalizeRoute(r.route);
  if (!isClear(r) || !route) return composeReadingGuidance('bus', r.issue, language);
  if (!r.destination) return say(BUS_PHRASES.routeOnly, language, { route });
  return firstThatFits([
    say(BUS_PHRASES.routeTo, language, { route, dest: r.destination }),
    say(BUS_PHRASES.routeOnly, language, { route }),
  ]);
}

export function composeStructuredReading(
  s: StructuredReading,
  language: LanguageTag,
  now: Date,
): string {
  switch (s.mode) {
    case 'currency':
      return composeCurrency(s.reading, language);
    case 'medicine':
      return composeMedicine(s.reading, language, now);
    case 'bus':
      return composeBus(s.reading, language);
  }
}
