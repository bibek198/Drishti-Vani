import { describe, expect, it } from 'vitest';
import {
  isWhereQuestion,
  resolveConfirmation,
  resolveIntent,
  resolveMemoryIntent,
  type MemoryIntent,
} from './intentRouter';
import { cleanTranscript, detectLanguage } from './language';

const route = (raw: string) => resolveMemoryIntent(cleanTranscript(raw));

const CASES: Array<[string, MemoryIntent | null]> = [
  ['Kya yaad hai?', { kind: 'RECALL_SUMMARY' }],
  ['Tumhe kya kya yaad hai?', { kind: 'RECALL_SUMMARY' }],
  ['What do you remember?', { kind: 'RECALL_SUMMARY' }],
  ['Shu yaad che?', { kind: 'RECALL_SUMMARY' }],
  // where am I
  ['Main kahan hoon?', { kind: 'WHERE_AM_I' }],
  ['मैं कहाँ हूँ', { kind: 'WHERE_AM_I' }],
  ['Where am I?', { kind: 'WHERE_AM_I' }],
  ['હું ક્યાં છું', { kind: 'WHERE_AM_I' }],
  ['Yeh kaunsi jagah hai?', { kind: 'WHERE_AM_I' }],
  ['Aa kai jagya che?', { kind: 'WHERE_AM_I' }],
  // where am I sitting
  ['Main kahan baitha hoon?', { kind: 'WHERE_SITTING' }],
  ['मैं कहाँ बैठी हूँ', { kind: 'WHERE_SITTING' }],
  ['Where am I sitting?', { kind: 'WHERE_SITTING' }],
  ['હું ક્યાં બેઠો છું', { kind: 'WHERE_SITTING' }],
  ['Main kahan khada hoon?', { kind: 'WHERE_SITTING' }],
  // teach
  [
    'Drishti, yeh mera chashma hai',
    { kind: 'TEACH_OBJECT', name: 'chashma', canonical: 'spectacles' },
  ],
  [
    'दृष्टि, ये मेरी दवाई का डिब्बा है',
    { kind: 'TEACH_OBJECT', name: 'davai ka dibba', canonical: 'medicine_strip' },
  ],
  ['This is my wallet', { kind: 'TEACH_OBJECT', name: 'wallet', canonical: 'wallet' }],
  ['આ મારા ચશ્મા છે', { kind: 'TEACH_OBJECT', name: 'chashma', canonical: 'spectacles' }],
  // name place
  ['Is jagah ko mera ghar yaad rakho', { kind: 'NAME_PLACE', name: 'ghar' }],
  ['इस जगह को मेरा घर याद रखो', { kind: 'NAME_PLACE', name: 'ghar' }],
  ['Remember this place as office', { kind: 'NAME_PLACE', name: 'office' }],
  ['આ જગ્યાને મારું ઘર યાદ રાખો', { kind: 'NAME_PLACE', name: 'ghar' }],
  ['Yeh mera ghar hai', { kind: 'NAME_PLACE', name: 'ghar' }],
  // forget
  ['Drishti, sab bhool jao', { kind: 'FORGET_ALL' }],
  ['सब भूल जाओ', { kind: 'FORGET_ALL' }],
  ['Forget everything', { kind: 'FORGET_ALL' }],
  ['બધું ભૂલી જાઓ', { kind: 'FORGET_ALL' }],
  ['Is jagah ko bhool jao', { kind: 'FORGET_PLACE' }],
  ['Office ko bhool jao', { kind: 'FORGET_PLACE', name: 'office' }],
  ['Forget this place', { kind: 'FORGET_PLACE' }],
  // follow-up
  ['Aur uske left mein?', { kind: 'FOLLOW_UP', direction: 'left' }],
  ['और उसके बाएं में', { kind: 'FOLLOW_UP', direction: 'left' }],
  ['Uske daayein kya hai?', { kind: 'FOLLOW_UP', direction: 'right' }],
  ["What's to its right?", { kind: 'FOLLOW_UP', direction: 'right' }],
  ['તેની ડાબી બાજુ શું છે', { kind: 'FOLLOW_UP', direction: 'left' }],
  ['Aur peeche?', { kind: 'FOLLOW_UP', direction: 'behind' }],
  // not memory
  ['Samne kya hai?', null],
  ['Bottle kahan hai?', null],
  ['Yeh kya hai?', null],
  ['Mera phone kahan rakha tha?', null],
  ['Is it safe to go ahead?', null],
  ['Rasta saaf hai?', null],
];

describe('resolveMemoryIntent', () => {
  it.each(CASES)('%s', (raw, expected) => {
    expect(route(raw)).toEqual(expected);
  });

  it('find-with-memory still routes to FIND_OBJECT', () => {
    const cleaned = cleanTranscript('Mera phone kahan rakha tha?');
    expect(resolveIntent(cleaned, detectLanguage(cleaned)).targetEntity).toBe('phone');
    expect(isWhereQuestion(cleaned)).toBe(true);
    expect(isWhereQuestion('this is my wallet')).toBe(false);
  });

  it('new phrasing is detected as Hindi / Gujarati', () => {
    expect(detectLanguage('sab bhool jao')).toBe('hi-IN');
    expect(detectLanguage('main kahan baitha hoon')).toBe('hi-IN');
    expect(detectLanguage('badhu bhuli jao')).toBe('gu-IN');
  });
});

describe('resolveConfirmation', () => {
  it.each([
    ['haan', 'yes'],
    ['हाँ', 'yes'],
    ['હા', 'yes'],
    ['Yes', 'yes'],
    ['ji haan', 'yes'],
    ['nahi', 'no'],
    ['ના', 'no'],
    ['no', 'no'],
    ['samne kya hai', null],
    ['ok', null],
  ])('%s → %s', (raw, expected) => {
    expect(resolveConfirmation(cleanTranscript(raw))).toBe(expected);
  });
});
