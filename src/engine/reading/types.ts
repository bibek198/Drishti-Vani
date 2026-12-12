/**
 * Reading modes (v2 spec §2.5): money, medicine, bus boards and documents. For money,
 * medicine and buses the cloud returns structured JSON and the client composes the spoken
 * sentence itself, so totals and expiry checks are computed, never guessed by the model.
 */

export type ReadingMode = 'currency' | 'medicine' | 'bus' | 'document';
/** Modes answered with structured JSON. 'document' is spoken as the model says it. */
export type StructuredReadingMode = 'currency' | 'medicine' | 'bus';

export type ReadingConfidence = 'high' | 'medium' | 'low';
export type ReadingIssue = 'blurry' | 'partial' | 'folded' | 'none';

export interface MoneyItem {
  /** Face value in rupees. */
  denomination: number;
  count: number;
}

export interface NoteItem extends MoneyItem {
  series?: 'new' | 'old';
}

export interface CurrencyReading {
  notes: NoteItem[];
  coins: MoneyItem[];
  confidence: ReadingConfidence;
  issue: ReadingIssue;
}

export interface MedicineReading {
  name: string | null;
  strength: string | null;
  /** As read; "YYYY-MM" is requested, other common printed forms are parsed too. */
  expiry: string | null;
  mrp: number | null;
  confidence: ReadingConfidence;
  issue: ReadingIssue;
}

export interface BusReading {
  route: string | null;
  destination: string | null;
  confidence: ReadingConfidence;
  issue: ReadingIssue;
}

export type StructuredReading =
  | { mode: 'currency'; reading: CurrencyReading }
  | { mode: 'medicine'; reading: MedicineReading }
  | { mode: 'bus'; reading: BusReading };

/** Current ₹ notes. ₹2000 was withdrawn from circulation in 2023 but is still legal tender. */
export const VALID_NOTES: ReadonlySet<number> = new Set([10, 20, 50, 100, 200, 500, 2000]);
export const WITHDRAWN_NOTE = 2000;
export const VALID_COINS: ReadonlySet<number> = new Set([1, 2, 5, 10, 20]);
