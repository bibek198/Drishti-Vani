import { describe, expect, it } from 'vitest';
import type { LanguageTag } from '../../contracts';
import { countWords } from './brevity';
import { cleanTranscript } from './language';
import {
  composeChatUnavailable,
  composeSmallTalk,
  resolveSmallTalk,
  type SmallTalkKind,
} from './smallTalk';

const kindOf = (raw: string): SmallTalkKind | null => resolveSmallTalk(cleanTranscript(raw));

describe('resolveSmallTalk', () => {
  it.each<[string, SmallTalkKind]>([
    ['Hello', 'GREETING'],
    ['hi Drishti', 'GREETING'],
    ['Namaste ji', 'GREETING'],
    ['नमस्ते', 'GREETING'],
    ['Good morning', 'GREETING'],
    ['Kem cho', 'GREETING'],
    ['Thank you so much', 'THANKS'],
    ['Shukriya', 'THANKS'],
    ['ok thanks', 'THANKS'],
    ['Aap kaise ho?', 'HOW_ARE_YOU'],
    ['How are you?', 'HOW_ARE_YOU'],
    ['Tum kaun ho?', 'WHO_ARE_YOU'],
    ["What's your name?", 'WHO_ARE_YOU'],
    ['What can you do?', 'CAPABILITIES'],
    ['Tum kya kya kar sakti ho', 'CAPABILITIES'],
    ['What time is it?', 'TIME'],
    ['Kitne baje hain?', 'TIME'],
    ['Aaj ki date kya hai?', 'DATE'],
    ['What day is it today?', 'DATE'],
    ['Bye', 'GOODBYE'],
  ])('%s → %s', (raw, kind) => {
    expect(kindOf(raw)).toBe(kind);
  });

  it.each([
    'Hello, what is in front of me?',
    'Bottle kahan hai?',
    'Who is the prime minister of India?',
    'theek hai',
    'Tell me a joke',
    '',
  ])('%s is not small talk', (raw) => {
    expect(kindOf(raw)).toBeNull();
  });
});

describe('composeSmallTalk', () => {
  const kinds: SmallTalkKind[] = [
    'GREETING',
    'THANKS',
    'HOW_ARE_YOU',
    'WHO_ARE_YOU',
    'CAPABILITIES',
    'TIME',
    'DATE',
    'GOODBYE',
  ];
  const languages: LanguageTag[] = ['hi-IN', 'gu-IN', 'en-IN', 'ta-IN'];
  const now = new Date(2026, 11, 13, 16, 5);

  it('has a polite reply of at most 20 words for every kind and language', () => {
    for (const kind of kinds) {
      for (const language of languages) {
        const text = composeSmallTalk(kind, language, now);
        expect(text, `${kind} ${language}`).not.toBe('');
        expect(countWords(text), `${kind} ${language}`).toBeLessThanOrEqual(20);
      }
    }
    expect(countWords(composeChatUnavailable('en-IN'))).toBeLessThanOrEqual(20);
  });

  it('tells the time and date', () => {
    expect(composeSmallTalk('TIME', 'en-IN', now)).toBe('It is 4:05 in the afternoon.');
    expect(composeSmallTalk('TIME', 'hi-IN', now)).toBe(
      'Abhi dopahar ke 4 bajkar 5 minute hue hain.',
    );
    expect(composeSmallTalk('TIME', 'hi-IN', new Date(2026, 11, 13, 21, 0))).toBe(
      'Abhi raat ke 9 baje hain.',
    );
    expect(composeSmallTalk('DATE', 'en-IN', now)).toBe('Today is Sunday, 13 December.');
    expect(composeSmallTalk('DATE', 'hi-IN', now)).toBe('Aaj Ravivaar hai, 13 December.');
  });
});
