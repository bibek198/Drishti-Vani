import type { CapturedFrame } from '../cloud/frameCapture';
import type { CurrencyReading } from './types';

/**
 * On-device ₹ note and coin classifier (v2 spec §2.5 "Currency mode"; training plan in
 * training/currency/README.md). The QueryEngine tries it first for currency questions and
 * speaks its answer only when it is confident (see isConfidentCurrency); otherwise it falls
 * back to the cloud. None ships yet, so the default is null.
 */
export interface CurrencyClassifier {
  /**
   * Classifies the notes and coins in a high-resolution frame. Resolve null when the model is
   * not loaded or sees no money; never throw for an unreadable frame, report confidence 'low'
   * and the issue instead.
   */
  classify(frame: CapturedFrame, signal?: AbortSignal): Promise<CurrencyReading | null>;
}

/** Default: no on-device model; currency goes to the cloud. */
export const NO_CURRENCY_CLASSIFIER: CurrencyClassifier | null = null;
