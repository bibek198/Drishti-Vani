import { describe, expect, it } from 'vitest';
import {
  classifySensitiveText,
  luhnValidate,
  normalizeOcrText,
  verhoeffCheckDigit,
  verhoeffValidate,
} from './sensitiveText';

/** Appends the Verhoeff check digit, so tests use valid numbers without real people's data. */
const withCheck = (body: string): string => `${body}${verhoeffCheckDigit(body)}`;
/** A Verhoeff-INVALID variant: the correct check digit plus one (mod 10). */
const withWrongCheck = (body: string): string =>
  `${body}${(verhoeffCheckDigit(body) + 1) % 10}`;
const group4 = (digits: string): string => digits.replace(/(\d{4})(?=\d)/gu, '$1 ');

const AADHAAR = withCheck('23456789012'); // 12 digits, starts with 2
const VID = withCheck('912345678901234'); // 16 digits

describe('Verhoeff', () => {
  it('matches the published examples (236 → 3, 12345 → 1)', () => {
    expect(verhoeffCheckDigit('236')).toBe(3);
    expect(verhoeffValidate('2363')).toBe(true);
    expect(verhoeffCheckDigit('12345')).toBe(1);
    expect(verhoeffValidate('123451')).toBe(true);
  });

  it('rejects every single-digit error and adjacent transposition of a valid number', () => {
    expect(verhoeffValidate(AADHAAR)).toBe(true);
    for (let i = 0; i < AADHAAR.length; i++) {
      for (let d = 0; d <= 9; d++) {
        if (String(d) === AADHAAR[i]) continue;
        const mutated = `${AADHAAR.slice(0, i)}${d}${AADHAAR.slice(i + 1)}`;
        expect(verhoeffValidate(mutated)).toBe(false);
      }
    }
    for (let i = 0; i < AADHAAR.length - 1; i++) {
      if (AADHAAR[i] === AADHAAR[i + 1]) continue;
      const swapped =
        AADHAAR.slice(0, i) + (AADHAAR[i + 1] ?? '') + (AADHAAR[i] ?? '') + AADHAAR.slice(i + 2);
      expect(verhoeffValidate(swapped)).toBe(false);
    }
  });

  it('rejects non-digits and empty input', () => {
    expect(verhoeffValidate('')).toBe(false);
    expect(verhoeffValidate('2363a')).toBe(false);
    expect(() => verhoeffCheckDigit('12a')).toThrow();
  });
});

describe('Luhn', () => {
  it('validates the standard test card numbers', () => {
    expect(luhnValidate('4111111111111111')).toBe(true);
    expect(luhnValidate('5555555555554444')).toBe(true);
    expect(luhnValidate('4111111111111112')).toBe(false);
  });
});

describe('normalizeOcrText', () => {
  it('maps Devanagari and Gujarati digits to ASCII', () => {
    expect(normalizeOcrText('२३४५ ૬૭૮૯')).toBe('2345 6789');
  });
});

describe('classifySensitiveText: Aadhaar', () => {
  it('detects a valid Aadhaar number in 4-4-4 groups and reports only the last four digits', () => {
    const r = classifySensitiveText(`Name: Test User\nDOB: 01/01/1990\n${group4(AADHAAR)}`);
    expect(r.sensitive).toBe(true);
    expect(r.findings[0]).toEqual({
      kind: 'AADHAAR',
      last4: AADHAAR.slice(-4),
      numberVerified: true,
      evidence: 'number',
    });
  });

  it('accepts ungrouped and dash-separated Aadhaar numbers', () => {
    expect(classifySensitiveText(AADHAAR).findings[0]?.kind).toBe('AADHAAR');
    const dashed = `${AADHAAR.slice(0, 4)}-${AADHAAR.slice(4, 8)}-${AADHAAR.slice(8)}`;
    expect(classifySensitiveText(dashed).findings[0]?.kind).toBe('AADHAAR');
  });

  it('reads Devanagari digits from Hindi OCR', () => {
    const deva = AADHAAR.replace(/\d/gu, (d) => String.fromCharCode(0x0966 + Number(d)));
    expect(classifySensitiveText(group4(deva)).findings[0]?.last4).toBe(AADHAAR.slice(-4));
  });

  it('rejects a 12-digit number that fails Verhoeff when there is no Aadhaar context', () => {
    const r = classifySensitiveText(`Invoice ${group4(withWrongCheck('23456789012'))}`);
    expect(r.sensitive).toBe(false);
  });

  it('rejects numbers starting with 0 or 1 (never issued as Aadhaar)', () => {
    expect(classifySensitiveText(group4(withCheck('03456789012'))).sensitive).toBe(false);
    expect(classifySensitiveText(group4(withCheck('13456789012'))).sensitive).toBe(false);
  });

  it('still blocks a card with Aadhaar keywords when OCR misread a digit, without speaking digits', () => {
    const r = classifySensitiveText(`आधार\n${group4(withWrongCheck('23456789012'))}`);
    expect(r.findings[0]).toMatchObject({ kind: 'AADHAAR', last4: null, numberVerified: false });
  });

  it.each([
    'Aadhaar',
    'AADHAAR',
    'आधार - आम आदमी का अधिकार',
    'मेरा आधार, मेरी पहचान',
    'Unique Identification Authority of India',
    'આધાર',
  ])('detects the keyword %s on its own', (text) => {
    const r = classifySensitiveText(text);
    expect(r.findings[0]).toMatchObject({ kind: 'AADHAAR', evidence: 'keyword' });
  });

  it('detects a printed masked Aadhaar (XXXX XXXX 1234)', () => {
    const r = classifySensitiveText('Your Aadhaar No.: XXXX XXXX 4821');
    expect(r.findings[0]).toMatchObject({ kind: 'AADHAAR', last4: '4821' });
  });
});

describe('classifySensitiveText: VID', () => {
  it('detects a 16-digit Verhoeff-valid VID', () => {
    const r = classifySensitiveText(`VID : ${group4(VID)}`);
    expect(r.findings.map((f) => f.kind)).toContain('AADHAAR_VID');
    const vid = r.findings.find((f) => f.kind === 'AADHAAR_VID');
    expect(vid?.last4).toBe(VID.slice(-4));
  });

  it('does not report the last 12 digits of a VID as a separate Aadhaar', () => {
    const r = classifySensitiveText(group4(VID));
    expect(r.findings.filter((f) => f.kind === 'AADHAAR')).toHaveLength(0);
  });

  it('rejects a 16-digit number that fails both Verhoeff and Luhn', () => {
    let body = '912345678901234';
    let candidate = withWrongCheck(body);
    // Make sure the fixture is not accidentally Luhn-valid.
    while (luhnValidate(candidate)) {
      body = String(Number(body) + 1);
      candidate = withWrongCheck(body);
    }
    expect(classifySensitiveText(group4(candidate)).sensitive).toBe(false);
  });
});

describe('classifySensitiveText: PAN', () => {
  it('detects a PAN and speaks only its last four characters', () => {
    const r = classifySensitiveText('INCOME TAX DEPARTMENT  GOVT. OF INDIA\nABCPE1234F');
    expect(r.findings[0]).toEqual({
      kind: 'PAN',
      last4: '234F',
      numberVerified: true,
      evidence: 'number',
    });
  });

  it('fixes OCR O→0 inside the digit block', () => {
    expect(classifySensitiveText('ABCPE1O34F').findings[0]?.last4).toBe('034F');
  });

  it('requires a valid holder-type letter in position 4', () => {
    expect(classifySensitiveText('ABCDE1234F').sensitive).toBe(false); // D is not a holder type
    expect(classifySensitiveText('AAACT1234Q').findings[0]?.kind).toBe('PAN'); // T = trust
  });

  it('detects "Income Tax Department" / आयकर विभाग without a readable number', () => {
    expect(classifySensitiveText('Income Tax Department').findings[0]).toMatchObject({
      kind: 'PAN',
      last4: null,
    });
    expect(classifySensitiveText('आयकर विभाग').findings[0]?.kind).toBe('PAN');
  });

  it('ignores PAN-like substrings inside longer tokens and lower-case text', () => {
    expect(classifySensitiveText('XABCPE1234F').sensitive).toBe(false);
    expect(classifySensitiveText('ABCPE1234F9').sensitive).toBe(false);
    expect(classifySensitiveText('abcpe1234f').sensitive).toBe(false);
  });
});

describe('classifySensitiveText: payment cards and other IDs', () => {
  it('detects a Luhn-valid card number', () => {
    const r = classifySensitiveText('VALID THRU 12/29\n4111 1111 1111 1111');
    expect(r.findings[0]).toMatchObject({ kind: 'PAYMENT_CARD', last4: '1111' });
  });

  it('detects a voter ID by keyword', () => {
    expect(classifySensitiveText('ELECTION COMMISSION OF INDIA').findings[0]?.kind).toBe(
      'ID_DOCUMENT',
    );
  });

  it('needs personal fields alongside "Government of India"', () => {
    expect(classifySensitiveText('Government of India').sensitive).toBe(false);
    expect(classifySensitiveText('Government of India\nDOB: 01/01/1990\nMale').sensitive).toBe(
      true,
    );
  });
});

describe('classifySensitiveText: false positives', () => {
  it.each([
    ['mobile number', 'Call 98765 43210 for delivery'],
    ['mobile with +91', 'Ph: +91 98765 43210'],
    ['mobile with 91 and no spaces', 'Contact 919876543210'],
    ['landline', 'Tel: 022-2345 6789'],
    ['bus route', 'Route 221 Ghatkopar to Andheri, Bus No. 340'],
    ['BEST bus board', 'A-123 LTD  MH01 AB 1234'],
    ['vehicle number plate', 'GJ01AB1234'],
    ['medicine strip', 'DOLO 650 Paracetamol Tablets IP\nB.No. DOBS3975 MFD 01/2024 EXP 12/2026'],
    ['price and MRP', 'MRP Rs. 1,234.00 incl. of all taxes'],
    ['currency note', 'RESERVE BANK OF INDIA  500  GUARANTEED BY THE CENTRAL GOVERNMENT'],
    ['date and time', '12/03/2024 10:45 AM'],
    ['IFSC code', 'IFSC: SBIN0001234'],
    ['empty', ''],
  ])('%s is not sensitive', (_name, text) => {
    expect(classifySensitiveText(text)).toEqual({ sensitive: false, findings: [] });
  });

  it('only about 1 in 10 random 4-4-4 numbers pass Verhoeff (blocked on the safe side)', () => {
    let hits = 0;
    for (let i = 0; i < 1000; i++) {
      const n = String(200000000000 + i * 7919);
      if (classifySensitiveText(group4(n)).sensitive) hits++;
    }
    expect(hits).toBeGreaterThan(50);
    expect(hits).toBeLessThan(150);
  });
});
