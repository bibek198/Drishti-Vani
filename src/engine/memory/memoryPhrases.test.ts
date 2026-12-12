import { describe, expect, it } from 'vitest';
import { countWords } from '../audio/brevity';
import {
  composeFollowUp,
  composeForgetConfirm,
  composeMemoryFind,
  composeWhereAmI,
  composeWhereSitting,
  stepsPhrase,
  timeAgoPhrase,
} from './memoryPhrases';

const NOW = new Date(2026, 11, 8, 10, 0).getTime();

describe('memory phrases', () => {
  it('steps in each language', () => {
    expect(stepsPhrase(2, 'hi-IN')).toBe('do kadam');
    expect(stepsPhrase(3, 'gu-IN')).toBe('tran pagla');
    expect(stepsPhrase(1, 'en-IN')).toBe('one step');
    expect(stepsPhrase(null, 'hi-IN')).toBe('');
  });

  it('time ago, including "kal shaam 7 baje"', () => {
    expect(timeAgoPhrase(NOW - 20_000, NOW, 'hi-IN')).toBe('20 second pehle');
    expect(timeAgoPhrase(NOW - 5 * 60_000, NOW, 'hi-IN')).toBe('5 minute pehle');
    expect(timeAgoPhrase(NOW - 2 * 3_600_000, NOW, 'en-IN')).toBe('2 hours ago');
    const yesterday7pm = new Date(2026, 11, 7, 19, 0).getTime();
    expect(timeAgoPhrase(yesterday7pm, NOW, 'hi-IN')).toBe('kal shaam 7 baje');
    expect(timeAgoPhrase(yesterday7pm, NOW, 'gu-IN')).toBe('gai kale sanje 7 vage');
    expect(timeAgoPhrase(yesterday7pm, NOW, 'en-IN')).toBe('yesterday at 7 pm');
    const today6am = new Date(2026, 11, 8, 6, 0).getTime();
    expect(timeAgoPhrase(today6am, NOW, 'hi-IN')).toBe('aaj subah 6 baje');
    expect(timeAgoPhrase(NOW - 4 * 86_400_000, NOW, 'hi-IN')).toBe('4 din pehle');
  });

  it('where am I', () => {
    expect(
      composeWhereAmI({ placeName: 'ghar', roomType: 'living_room', hasGeo: true }, 'hi-IN'),
    ).toBe('Aap ghar mein hain, living room mein.');
    expect(composeWhereAmI({ placeName: null, roomType: 'kitchen', hasGeo: false }, 'gu-IN')).toBe(
      'Tame rasoda ma cho.',
    );
    expect(composeWhereAmI({ placeName: null, roomType: 'street', hasGeo: true }, 'en-IN')).toBe(
      'You are outside, on the street.',
    );
    expect(composeWhereAmI({ placeName: null, roomType: null, hasGeo: false }, 'hi-IN')).toContain(
      'pata nahi',
    );
  });

  it('where am I sitting matches the spec example', () => {
    expect(
      composeWhereSitting(
        {
          posture: 'sitting',
          roomType: 'living_room',
          placeName: null,
          seatLabel: 'sofa',
          anchor: { label: 'tv', direction: 'ahead' },
        },
        'hi-IN',
      ),
    ).toBe('Living room mein sofa par, TV saamne hai.');
    expect(
      composeWhereSitting(
        { posture: 'standing', roomType: null, placeName: null, seatLabel: null, anchor: null },
        'en-IN',
      ),
    ).toBe('You are standing.');
  });

  it('find answers from each memory layer', () => {
    expect(
      composeMemoryFind(
        'phone',
        { source: 'L1', direction: 'right', steps: 2, ageMs: 0, fresh: true },
        NOW,
        'hi-IN',
      ),
    ).toBe('Phone aapke daayein, do kadam par hai.');
    expect(
      composeMemoryFind(
        'phone',
        { source: 'L2', direction: 'behind', steps: 3, seenAt: NOW - 300_000 },
        NOW,
        'hi-IN',
      ),
    ).toBe('Phone isi jagah aapke peeche tha, 5 minute pehle.');
    expect(
      composeMemoryFind(
        'dawai ka dabba',
        {
          source: 'L3',
          seenAt: new Date(2026, 11, 7, 19, 0).getTime(),
          placeName: null,
          roomType: 'kitchen',
          direction: null,
        },
        NOW,
        'hi-IN',
      ),
    ).toBe('Dawai ka dabba kitchen mein tha, kal shaam 7 baje.');
  });

  it('follow-ups and confirmations stay within 20 words', () => {
    const texts = [
      composeFollowUp('left', { label: 'chair', steps: 3 }, 'hi-IN'),
      composeFollowUp('right', null, 'en-IN'),
      composeForgetConfirm(null, 'hi-IN'),
      composeForgetConfirm('a very long saved place name that goes on and on and on', 'en-IN'),
    ];
    expect(texts[0]).toBe('Uske baayein kursi hai, aapse teen kadam.');
    for (const t of texts) expect(countWords(t)).toBeLessThanOrEqual(20);
  });
});
