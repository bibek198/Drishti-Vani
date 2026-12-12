import type {
  BusReading,
  CurrencyReading,
  MedicineReading,
  MoneyItem,
  NoteItem,
  ReadingConfidence,
  ReadingIssue,
  StructuredReading,
  StructuredReadingMode,
} from './types';

/**
 * Client-side check of the proxy's `structured` field. The proxy validates too, but the
 * client never trusts the network with money or medicine: anything malformed is null, and
 * the caller then gives camera guidance instead of an answer.
 */

const MAX_COUNT = 100;
const MAX_ITEMS = 20;
const MAX_TEXT = 80;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function confidenceOf(v: unknown): ReadingConfidence | null {
  return v === 'high' || v === 'medium' || v === 'low' ? v : null;
}

function issueOf(v: unknown): ReadingIssue | null {
  if (v === undefined || v === null) return 'none';
  return v === 'blurry' || v === 'partial' || v === 'folded' || v === 'none' ? v : null;
}

/** null/'' → null; a usable string → trimmed; anything else → undefined (invalid). */
function textOf(v: unknown): string | null | undefined {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string') return undefined;
  const t = v
    // eslint-disable-next-line no-control-regex -- strip control characters from model output
    .replace(/[\u0000-\u001f\u007f]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (t.length > MAX_TEXT) return undefined;
  return t === '' ? null : t;
}

function itemsOf(v: unknown, withSeries: boolean): NoteItem[] | null {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > MAX_ITEMS) return null;
  const out: NoteItem[] = [];
  for (const item of v) {
    if (!isRecord(item)) return null;
    const { denomination, count, series } = item;
    if (typeof denomination !== 'number' || !Number.isInteger(denomination) || denomination <= 0)
      return null;
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 0 || count > MAX_COUNT)
      return null;
    if (count === 0) continue;
    const entry: NoteItem = { denomination, count };
    if (withSeries && (series === 'new' || series === 'old')) entry.series = series;
    out.push(entry);
  }
  return out;
}

export function parseCurrencyReading(v: unknown): CurrencyReading | null {
  if (!isRecord(v)) return null;
  const notes = itemsOf(v.notes, true);
  const coins = itemsOf(v.coins, false);
  const confidence = confidenceOf(v.confidence);
  const issue = issueOf(v.issue);
  if (!notes || !coins || !confidence || !issue) return null;
  const plainCoins: MoneyItem[] = coins.map(({ denomination, count }) => ({ denomination, count }));
  return { notes, coins: plainCoins, confidence, issue };
}

export function parseMedicineReading(v: unknown): MedicineReading | null {
  if (!isRecord(v)) return null;
  const name = textOf(v.name);
  const strength = textOf(v.strength);
  const expiry = textOf(v.expiry);
  const confidence = confidenceOf(v.confidence);
  const issue = issueOf(v.issue);
  const mrp =
    v.mrp === undefined || v.mrp === null
      ? null
      : typeof v.mrp === 'number' && Number.isFinite(v.mrp) && v.mrp > 0 && v.mrp < 1e6
        ? v.mrp
        : undefined;
  if (
    name === undefined ||
    strength === undefined ||
    expiry === undefined ||
    mrp === undefined ||
    !confidence ||
    !issue
  )
    return null;
  return { name, strength, expiry, mrp, confidence, issue };
}

export function parseBusReading(v: unknown): BusReading | null {
  if (!isRecord(v)) return null;
  const route = textOf(typeof v.route === 'number' ? String(v.route) : v.route);
  const destination = textOf(v.destination);
  const confidence = confidenceOf(v.confidence);
  const issue = issueOf(v.issue);
  if (route === undefined || destination === undefined || !confidence || !issue) return null;
  return { route, destination, confidence, issue };
}

export function parseStructuredReading(
  mode: StructuredReadingMode,
  value: unknown,
): StructuredReading | null {
  switch (mode) {
    case 'currency': {
      const reading = parseCurrencyReading(value);
      return reading ? { mode, reading } : null;
    }
    case 'medicine': {
      const reading = parseMedicineReading(value);
      return reading ? { mode, reading } : null;
    }
    case 'bus': {
      const reading = parseBusReading(value);
      return reading ? { mode, reading } : null;
    }
  }
}
