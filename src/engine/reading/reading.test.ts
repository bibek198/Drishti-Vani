import { describe, expect, it } from 'vitest';
import { countWords } from '../audio/brevity';
import {
  composeBus,
  composeCurrency,
  composeMedicine,
  composeReadingGuidance,
  currencyTotal,
  expiryStatus,
  normalizeRoute,
  parseExpiry,
} from './compose';
import { hindiNumber, spokenCount } from './numbers';
import { parseBusReading, parseCurrencyReading, parseStructuredReading } from './parse';
import type { CurrencyReading, MedicineReading } from './types';

const clear = { confidence: 'high', issue: 'none' } as const;

function money(
  notes: Array<[number, number]>,
  coins: Array<[number, number]> = [],
  extra: Partial<CurrencyReading> = {},
): CurrencyReading {
  return {
    notes: notes.map(([denomination, count]) => ({ denomination, count })),
    coins: coins.map(([denomination, count]) => ({ denomination, count })),
    ...clear,
    ...extra,
  };
}

describe('hindi numbers', () => {
  it.each([
    [1, 'ek'],
    [20, 'bees'],
    [99, 'ninyaanave'],
    [100, 'ek sau'],
    [370, 'teen sau sattar'],
    [500, 'paanch sau'],
    [1100, 'ek hazaar ek sau'],
    [2680, 'do hazaar chhah sau assi'],
    [150000, 'ek lakh pachaas hazaar'],
  ])('%i → %s', (n, words) => {
    expect(hindiNumber(n)).toBe(words);
  });

  it('counts in words up to ten in Gujarati and English, digits above', () => {
    expect(spokenCount(2, 'gu-IN')).toBe('be');
    expect(spokenCount(3, 'en-IN')).toBe('three');
    expect(spokenCount(12, 'en-IN')).toBe('12');
  });
});

describe('currency composition', () => {
  it('names a single note without a total', () => {
    expect(composeCurrency(money([[500, 1]]), 'hi-IN')).toBe('Paanch sau rupaye ka note.');
    expect(composeCurrency(money([[500, 1]]), 'en-IN')).toBe('A 500-rupee note.');
    expect(composeCurrency(money([[500, 1]]), 'gu-IN')).toBe('500 rupiya ni note.');
    expect(composeCurrency(money([], [[10, 1]]), 'hi-IN')).toBe('Das rupaye ka sikka.');
  });

  it('breaks down several notes and computes the total itself', () => {
    const r = money([
      [100, 1],
      [200, 2],
    ]);
    expect(currencyTotal(r)).toBe(500);
    expect(composeCurrency(r, 'hi-IN')).toBe(
      'Do sau ke do note, ek sau ka ek note. Kul paanch sau rupaye.',
    );
    expect(composeCurrency(r, 'en-IN')).toBe(
      'Two 200-rupee notes, one 100-rupee note. Total 500 rupees.',
    );
    expect(composeCurrency(r, 'gu-IN')).toBe('200 ni be note, 100 ni ek note. Kul 500 rupiya.');
  });

  it('adds coins and merges repeated denominations', () => {
    const r = money(
      [
        [50, 1],
        [50, 2],
        [20, 1],
      ],
      [[5, 4]],
    );
    expect(composeCurrency(r, 'hi-IN')).toBe(
      'Pachaas ke teen note, bees ka ek note, paanch ke chaar sikke. Kul ek sau nabbe rupaye.',
    );
  });

  it('keeps the total when the breakdown would exceed the word cap', () => {
    const r = money([
      [500, 3],
      [200, 2],
      [100, 4],
      [50, 1],
      [20, 3],
      [10, 2],
    ]);
    const text = composeCurrency(r, 'hi-IN');
    expect(text).toBe('Kul do hazaar chaar sau tees rupaye.');
    expect(countWords(text)).toBeLessThanOrEqual(20);
  });

  it('says ₹2000 was withdrawn but is still legal tender', () => {
    const one = composeCurrency(money([[2000, 1]]), 'hi-IN');
    expect(one).toBe(
      'Do hazaar rupaye ka note. Do hazaar ka note 2023 mein waapas liya gaya, par abhi bhi kanooni mudra hai.',
    );
    const en = composeCurrency(
      money([
        [2000, 1],
        [500, 1],
      ]),
      'en-IN',
    );
    expect(en).toContain('Total 2500 rupees.');
    expect(en).toContain('withdrawn in 2023 but is still legal tender');
    expect(countWords(en)).toBeLessThanOrEqual(20);
  });

  it('never states an amount at low confidence or with an issue', () => {
    const low = composeCurrency(money([[500, 1]], [], { confidence: 'low' }), 'hi-IN');
    expect(low).toBe('Saaf nahi dikha. Note seedha karke camera ke saamne rakhiye.');
    const folded = composeCurrency(money([[500, 1]], [], { issue: 'folded' }), 'hi-IN');
    expect(folded).toBe('Muda hua hai. Note seedha karke camera ke saamne rakhiye.');
    const blurry = composeCurrency(money([[100, 2]], [], { issue: 'blurry' }), 'en-IN');
    expect(blurry).toBe('The picture is blurry. Hold the note flat in front of the camera.');
    for (const t of [low, folded, blurry]) expect(t).not.toMatch(/sau|500|100|kul|total/iu);
  });

  it('rejects denominations that do not exist as low confidence', () => {
    expect(composeCurrency(money([[1000, 1]]), 'hi-IN')).toBe(
      'Saaf nahi dikha. Note seedha karke camera ke saamne rakhiye.',
    );
    expect(composeCurrency(money([[100, 1]], [[50, 1]]), 'en-IN')).not.toMatch(/total/iu);
    expect(composeCurrency(money([[5, 1]]), 'en-IN')).not.toMatch(/rupee note/iu);
  });

  it('says so when no money is in view', () => {
    expect(composeCurrency(money([]), 'en-IN')).toMatch(/^I see no notes or coins/u);
  });
});

describe('medicine composition', () => {
  const now = new Date(2026, 11, 8); // 8 December 2026
  const med = (extra: Partial<MedicineReading> = {}): MedicineReading => ({
    name: 'Paracetamol',
    strength: '500 mg',
    expiry: '2027-03',
    mrp: 30,
    ...clear,
    ...extra,
  });

  it('reads name, strength, expiry and MRP for a valid medicine', () => {
    expect(composeMedicine(med(), 'hi-IN', now)).toBe(
      'Paracetamol 500 mg. Expiry March 2027. MRP 30 rupaye.',
    );
    expect(composeMedicine(med({ mrp: null }), 'en-IN', now)).toBe(
      'Paracetamol 500 mg. Expires March 2027.',
    );
  });

  it('warns first when the medicine has expired', () => {
    const text = composeMedicine(med({ expiry: '03/2024' }), 'hi-IN', now);
    expect(text).toBe(
      'Dhyaan dijiye, yeh dawai expire ho chuki hai. Paracetamol 500 mg, expiry March 2024 thi.',
    );
    expect(composeMedicine(med({ expiry: 'NOV 26' }), 'en-IN', now)).toMatch(
      /^Warning, this medicine has expired/u,
    );
  });

  it('is still valid through the expiry month', () => {
    expect(composeMedicine(med({ expiry: '12/26' }), 'hi-IN', now)).toBe(
      'Paracetamol 500 mg. Isi mahine, December 2026 mein expire hogi. MRP 30 rupaye.',
    );
  });

  it('asks to turn the strip when the expiry is unreadable', () => {
    expect(composeMedicine(med({ expiry: null }), 'hi-IN', now)).toBe(
      'Paracetamol 500 mg. Expiry saaf nahi dikhi, patta palat ke dikhaiye.',
    );
    expect(composeMedicine(med({ expiry: '13/2027' }), 'en-IN', now)).toMatch(
      /cannot read the expiry/u,
    );
  });

  it('guides instead of naming a medicine at low confidence', () => {
    expect(composeMedicine(med({ confidence: 'low' }), 'hi-IN', now)).toBe(
      'Saaf nahi dikha. Patte ka likha hua hissa camera ki taraf kijiye.',
    );
    expect(composeMedicine(med({ issue: 'partial', name: null }), 'gu-IN', now)).toBe(
      'Aakhu nathi dekhatu. Patta nu lakhelu bhaag camera taraf raakho.',
    );
  });

  it.each([
    ['2027-03', { year: 2027, month: 3 }],
    ['2027-03-31', { year: 2027, month: 3 }],
    ['03/2027', { year: 2027, month: 3 }],
    ['3/27', { year: 2027, month: 3 }],
    ['EXP. 03-27', { year: 2027, month: 3 }],
    ['31/03/2027', { year: 2027, month: 3 }],
    ['Mar 2027', { year: 2027, month: 3 }],
    ['SEPT.2026', { year: 2026, month: 9 }],
    ['13/2027', null],
    ['soon', null],
  ])('parses expiry %s', (raw, expected) => {
    expect(parseExpiry(raw)).toEqual(expected);
  });

  it('compares expiry by month', () => {
    expect(expiryStatus({ year: 2026, month: 11 }, now)).toBe('expired');
    expect(expiryStatus({ year: 2026, month: 12 }, now)).toBe('this-month');
    expect(expiryStatus({ year: 2027, month: 1 }, now)).toBe('valid');
  });
});

describe('bus composition', () => {
  it('reads route and destination', () => {
    const r = { route: '45A', destination: 'Lal Darwaja', ...clear };
    expect(composeBus(r, 'hi-IN')).toBe('Bus number 45A, Lal Darwaja jaa rahi hai.');
    expect(composeBus(r, 'gu-IN')).toBe('Bus number 45A, Lal Darwaja jaay che.');
    expect(composeBus({ ...r, destination: null }, 'en-IN')).toBe('Bus number 45A.');
  });

  it('converts Indic digits and rejects junk routes', () => {
    expect(normalizeRoute('४५')).toBe('45');
    expect(normalizeRoute('૧૨ એ')).toBeNull();
    expect(normalizeRoute('Some long sentence here')).toBeNull();
  });

  it('guides at low confidence', () => {
    const r = { route: '45', destination: 'Station', confidence: 'low', issue: 'blurry' } as const;
    expect(composeBus(r, 'hi-IN')).toBe(
      'Tasveer dhundhli hai. Phone bus ke number board ki taraf kijiye.',
    );
  });
});

describe('guidance', () => {
  it('falls back to English for languages without a phrase', () => {
    expect(composeReadingGuidance('currency', 'partial', 'en-IN')).toBe(
      'Part of it is cut off. Hold the note flat in front of the camera.',
    );
  });
});

describe('client-side parsing', () => {
  it('accepts valid currency JSON and drops zero counts and unknown keys', () => {
    expect(
      parseCurrencyReading({
        notes: [
          { denomination: 500, count: 1, series: 'new', extra: 1 },
          { denomination: 10, count: 0 },
        ],
        coins: [],
        confidence: 'high',
        issue: 'none',
      }),
    ).toEqual({
      notes: [{ denomination: 500, count: 1, series: 'new' }],
      coins: [],
      confidence: 'high',
      issue: 'none',
    });
  });

  it.each([
    [null],
    [{ notes: [{ denomination: '500', count: 1 }], coins: [], confidence: 'high' }],
    [{ notes: [{ denomination: 500, count: 1.5 }], coins: [], confidence: 'high' }],
    [{ notes: [], coins: [], confidence: 'sure' }],
    [{ notes: [], coins: [], confidence: 'high', issue: 'wet' }],
  ])('rejects malformed currency %#', (value) => {
    expect(parseCurrencyReading(value)).toBeNull();
  });

  it('parses medicine and bus by mode', () => {
    expect(
      parseStructuredReading('medicine', {
        name: 'Crocin',
        strength: '650 mg',
        expiry: '2027-01',
        mrp: 32.5,
        confidence: 'medium',
        issue: 'none',
      })?.mode,
    ).toBe('medicine');
    expect(parseBusReading({ route: 45, destination: '', confidence: 'high' })).toEqual({
      route: '45',
      destination: null,
      confidence: 'high',
      issue: 'none',
    });
    expect(parseStructuredReading('bus', { route: 1, confidence: 'x' })).toBeNull();
  });
});
