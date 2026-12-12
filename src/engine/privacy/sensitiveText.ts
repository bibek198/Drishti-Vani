/**
 * Detects Indian identity documents (and payment cards) in on-device OCR text, so the frame
 * that produced the text is never uploaded (v2 spec §2.5: "Aadhaar/PAN read locally, never
 * uploaded"; Phase 3 Privacy, DPDP Act 2023).
 *
 * Pure and synchronous: no I/O, no DOM. The caller runs OCR, passes the text here and, on a
 * hit, answers locally with at most the last four characters of the number.
 */

export type SensitiveKind =
  | 'AADHAAR' // 12-digit Aadhaar number (Verhoeff) or the card's own keywords
  | 'AADHAAR_VID' // 16-digit Aadhaar Virtual ID (Verhoeff)
  | 'PAN' // Permanent Account Number, AAAAA9999A
  | 'PAYMENT_CARD' // 13–19 digit card number that passes Luhn
  | 'ID_DOCUMENT'; // other government ID recognised by keywords (voter ID, licence, passport)

export interface SensitiveFinding {
  kind: SensitiveKind;
  /** Last four characters of the number, when a checksum-valid number was read. */
  last4: string | null;
  /** True when a number was found and its checksum / structure is valid. */
  numberVerified: boolean;
  /** What triggered the finding, for logs and tests (never the full number). */
  evidence: 'number' | 'masked-number' | 'keyword';
}

export interface SensitiveTextResult {
  sensitive: boolean;
  /** Most specific finding first (Aadhaar > VID > PAN > card > generic ID). */
  findings: SensitiveFinding[];
}

// ───────────────────────────── checksums ─────────────────────────────

// Verhoeff dihedral-group tables (UIDAI uses Verhoeff for the Aadhaar and VID check digit).
const VERHOEFF_D: readonly (readonly number[])[] = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const VERHOEFF_P: readonly (readonly number[])[] = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];
const VERHOEFF_INV: readonly number[] = [0, 4, 3, 2, 1, 5, 6, 7, 8, 9];

function verhoeffFold(digits: string, offset: number): number {
  let c = 0;
  const n = digits.length;
  for (let i = 0; i < n; i++) {
    const digit = digits.charCodeAt(n - 1 - i) - 48;
    const p = VERHOEFF_P[(i + offset) % 8];
    const row = VERHOEFF_D[c];
    if (!p || !row || digit < 0 || digit > 9) return -1;
    c = row[p[digit] ?? 0] ?? 0;
  }
  return c;
}

/** True when the digit string (check digit last) passes the Verhoeff checksum. */
export function verhoeffValidate(digits: string): boolean {
  if (!/^\d+$/u.test(digits)) return false;
  return verhoeffFold(digits, 0) === 0;
}

/** The Verhoeff check digit to append to `digits`. */
export function verhoeffCheckDigit(digits: string): number {
  if (!/^\d+$/u.test(digits)) throw new Error('digits only');
  return VERHOEFF_INV[verhoeffFold(digits, 1)] ?? 0;
}

/** True when the digit string passes the Luhn (mod 10) checksum. */
export function luhnValidate(digits: string): boolean {
  if (!/^\d+$/u.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

// ───────────────────────────── normalisation ─────────────────────────────

const DEVANAGARI_ZERO = 0x0966;
const GUJARATI_ZERO = 0x0ae6;

/** Devanagari / Gujarati digits → ASCII, unify dashes and whitespace (OCR output varies). */
export function normalizeOcrText(text: string): string {
  return text
    .replace(/[०-९]/gu, (d) => String(d.charCodeAt(0) - DEVANAGARI_ZERO))
    .replace(/[૦-૯]/gu, (d) => String(d.charCodeAt(0) - GUJARATI_ZERO))
    .replace(/[‐-―−]/gu, '-')
    .replace(/[\t\u00a0\u2000-\u200b]+/gu, ' ');
}

// ───────────────────────────── keywords ─────────────────────────────

const AADHAAR_KEYWORDS =
  /\b(aadhaar|aadhar|adhaar|unique identification authority|uidai|enrolment no|enrollment no)\b|आधार|मेरा आधार|भारतीय विशिष्ट पहचान|આધાર/iu;
const VID_KEYWORD = /\bVID\b/u;
const PAN_KEYWORDS =
  /\b(income tax department|permanent account number)\b|आयकर विभाग|स्थायी लेखा संख्या/iu;
const OTHER_ID_KEYWORDS =
  /\b(election commission of india|elector'?s? photo identity card|driving licen[cs]e|union of india|republic of india|passport no)\b|भारत निर्वाचन आयोग|निर्वाचक फोटो पहचान पत्र|चालक अनुज्ञप्ति/iu;
/** "Government of India" alone is common (forms, packaging); it needs personal-data context. */
const GOVERNMENT_OF_INDIA = /\bgovernment of india\b|भारत सरकार|ભારત સરકાર/iu;
const PERSONAL_FIELDS =
  /\b(dob|d\.o\.b|date of birth|year of birth|yob|male|female|father'?s? name)\b|जन्म तिथि|जन्म वर्ष|पुरुष|महिला|पिता का नाम|જન્મ તારીખ/iu;

// ───────────────────────────── numbers ─────────────────────────────

/** 16 digits, 4-4-4-4 (separators optional), not part of a longer number. */
const SIXTEEN = /(?<![+\d])(?<!\d[ -])(\d{4})[ -]?(\d{4})[ -]?(\d{4})[ -]?(\d{4})(?![ -]?\d)/gu;
/** 12 digits, 4-4-4 (separators optional), not part of a longer number. */
const TWELVE = /(?<![+\d])(?<!\d[ -])(\d{4})([ -]?)(\d{4})([ -]?)(\d{4})(?![ -]?\d)/gu;
/** Printed masked Aadhaar: "XXXX XXXX 1234". */
const MASKED_AADHAAR = /(?<![\w*])[xX*]{4}[ -]?[xX*]{4}[ -]?(\d{4})(?![ -]?\d)/u;
/** Card numbers: 13–19 digits in groups of 4 (or 4-6-5 Amex), separators optional. */
const CARD_CANDIDATE = /(?<![+\d])(?<!\d[ -])\d(?:[ -]?\d){12,18}(?![ -]?\d)/gu;
/**
 * PAN: 5 letters, 4 digits, 1 letter. The 4th letter is the holder type
 * (P person, C company, H HUF, F firm, A AOP, T trust, B BOI, L local authority,
 * J artificial juridical person, G government); requiring it cuts false positives.
 */
const PAN = /(?<![A-Z0-9])([A-Z]{3}[ABCFGHJLPT][A-Z])(\d{4})([A-Z])(?![A-Z0-9])/gu;

const last4Of = (digits: string): string => digits.slice(-4);

/** Indian mobile number written with the 91 country code and no grouping. */
const looksLikePhone = (digits: string, grouped: boolean): boolean =>
  !grouped && /^91[6-9]\d{9}$/u.test(digits);

function findAadhaarNumber(text: string, hasKeyword: boolean): SensitiveFinding | null {
  let unverified: SensitiveFinding | null = null;
  for (const m of text.matchAll(TWELVE)) {
    const digits = `${m[1] ?? ''}${m[3] ?? ''}${m[5] ?? ''}`;
    const grouped = Boolean(m[2] || m[4]);
    // Aadhaar numbers never start with 0 or 1.
    if (/^[01]/u.test(digits)) continue;
    if (looksLikePhone(digits, grouped) && !hasKeyword) continue;
    if (verhoeffValidate(digits)) {
      return { kind: 'AADHAAR', last4: last4Of(digits), numberVerified: true, evidence: 'number' };
    }
    // A misread digit on a card that is clearly an Aadhaar: still Aadhaar, but no digits.
    if (hasKeyword && grouped) {
      unverified ??= { kind: 'AADHAAR', last4: null, numberVerified: false, evidence: 'keyword' };
    }
  }
  return unverified;
}

function findVid(text: string, hasVidKeyword: boolean): SensitiveFinding | null {
  for (const m of text.matchAll(SIXTEEN)) {
    const digits = `${m[1] ?? ''}${m[2] ?? ''}${m[3] ?? ''}${m[4] ?? ''}`;
    if (verhoeffValidate(digits) && (hasVidKeyword || !luhnValidate(digits))) {
      return {
        kind: 'AADHAAR_VID',
        last4: last4Of(digits),
        numberVerified: true,
        evidence: 'number',
      };
    }
  }
  return null;
}

function findPaymentCard(text: string): SensitiveFinding | null {
  for (const m of text.matchAll(CARD_CANDIDATE)) {
    const digits = m[0].replace(/[ -]/gu, '');
    if (digits.length < 13 || digits.length > 19) continue;
    // Real card numbers start with 2–6 (Mastercard, Visa, Amex, RuPay, Discover, Maestro).
    if (!/^[2-6]/u.test(digits)) continue;
    if (/^(\d)\1+$/u.test(digits)) continue; // 0000…, 4444…
    if (luhnValidate(digits)) {
      return {
        kind: 'PAYMENT_CARD',
        last4: last4Of(digits),
        numberVerified: true,
        evidence: 'number',
      };
    }
  }
  return null;
}

function findPan(text: string, hasKeyword: boolean): SensitiveFinding | null {
  // OCR often reads O for 0 inside the digit block; fix only that block.
  const fixed = text.replace(
    /(?<![A-Z0-9])([A-Z]{5})([0-9OIl]{4})([A-Z])(?![A-Z0-9])/gu,
    (_all, a: string, d: string, z: string) =>
      `${a}${d.replace(/O/gu, '0').replace(/[Il]/gu, '1')}${z}`,
  );
  for (const m of fixed.matchAll(PAN)) {
    const value = `${m[1] ?? ''}${m[2] ?? ''}${m[3] ?? ''}`;
    return { kind: 'PAN', last4: value.slice(-4), numberVerified: true, evidence: 'number' };
  }
  if (hasKeyword) return { kind: 'PAN', last4: null, numberVerified: false, evidence: 'keyword' };
  return null;
}

/**
 * Classifies OCR text. A frame is sensitive when it shows any of:
 *  - an Aadhaar number (12 digits, 4-4-4, first digit 2–9, Verhoeff-valid), a masked
 *    Aadhaar ("XXXX XXXX 1234"), or Aadhaar / UIDAI keywords (English, Hindi, Gujarati);
 *  - a 16-digit VID (Verhoeff-valid);
 *  - a PAN (AAAAA9999A with a valid holder-type letter) or "Income Tax Department";
 *  - a payment card number (Luhn-valid, 13–19 digits);
 *  - other ID-card keywords, or "Government of India" together with personal fields
 *    (date of birth, gender, father's name).
 *
 * Phone numbers, bus routes, prices, dates and medicine batch codes are not sensitive:
 * a 12-digit run must also pass Verhoeff, which random numbers do only 1 time in 10.
 */
export function classifySensitiveText(text: string): SensitiveTextResult {
  const normalized = normalizeOcrText(text);
  const findings: SensitiveFinding[] = [];

  const aadhaarKeyword = AADHAAR_KEYWORDS.test(normalized);
  const aadhaar = findAadhaarNumber(normalized, aadhaarKeyword);
  if (aadhaar) findings.push(aadhaar);
  else {
    const masked = MASKED_AADHAAR.exec(normalized);
    if (masked?.[1]) {
      findings.push({
        kind: 'AADHAAR',
        last4: masked[1],
        numberVerified: false,
        evidence: 'masked-number',
      });
    } else if (aadhaarKeyword) {
      findings.push({ kind: 'AADHAAR', last4: null, numberVerified: false, evidence: 'keyword' });
    }
  }

  const vid = findVid(normalized, VID_KEYWORD.test(normalized));
  if (vid) findings.push(vid);

  const pan = findPan(normalized, PAN_KEYWORDS.test(normalized));
  if (pan) findings.push(pan);

  if (!vid) {
    const card = findPaymentCard(normalized);
    if (card) findings.push(card);
  }

  if (
    findings.length === 0 &&
    (OTHER_ID_KEYWORDS.test(normalized) ||
      (GOVERNMENT_OF_INDIA.test(normalized) && PERSONAL_FIELDS.test(normalized)))
  ) {
    findings.push({ kind: 'ID_DOCUMENT', last4: null, numberVerified: false, evidence: 'keyword' });
  }

  return { sensitive: findings.length > 0, findings };
}
