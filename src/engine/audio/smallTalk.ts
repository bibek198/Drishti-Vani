import type { LanguageTag } from '../../contracts';
import { pickPhrase } from './language';

/**
 * Polite small talk answered on the device: greetings, thanks, "how are you", "who are you",
 * "what can you do", the time and the date. These replies are instant and work offline and
 * without cloud consent. Anything else that is not a known command goes to the cloud chat.
 *
 * Input is a cleaned transcript (lowercase, romanized, no punctuation; see cleanTranscript).
 */
export type SmallTalkKind =
  | 'GREETING'
  | 'THANKS'
  | 'HOW_ARE_YOU'
  | 'WHO_ARE_YOU'
  | 'CAPABILITIES'
  | 'TIME'
  | 'DATE'
  | 'GOODBYE';

type PhraseTable = Partial<Record<LanguageTag, string>>;

const GREETING_WORDS = new Set([
  'hello',
  'helo',
  'hallo',
  'hi',
  'hii',
  'hey',
  'namaste',
  'namaskar',
  'namaskaar',
  'pranam',
  'ram',
  'salaam',
  'salam',
  'sat',
  'shri',
  'akal',
  'jai',
  'shree',
  'krishna',
  'kem',
  'cho',
  'good',
  'morning',
  'afternoon',
  'evening',
]);

/** Words that may surround a greeting without turning it into a question. */
const GREETING_FILLER = new Set([
  'drishti',
  'ji',
  'there',
  'dost',
  'friend',
  'bhai',
  'didi',
  'sir',
  'madam',
  'aapko',
  'tumko',
  'sab',
  'everyone',
  'alaikum',
  'walekum',
  'aleikum',
]);

const PATTERNS: ReadonlyArray<{ kind: SmallTalkKind; re: RegExp }> = [
  {
    kind: 'THANKS',
    re: /^(?:(?:ok|okay|accha|achha)\s+)?(?:thanks?|thank\s+(?:you|u)|thanku|thankyou|shukriya|dhanyavad|dhanyavaad|dhanyawad|aabhar|abhar)(?:\s+(?:you|so much|a lot|bahut|bahut bahut|ji|drishti|dost|bhai))*$/u,
  },
  {
    kind: 'GOODBYE',
    re: /^(?:ok\s+)?(?:bye|bye bye|goodbye|good night|alvida|phir milenge|chalo bye|tata|aavjo)(?:\s+(?:drishti|ji|dost|bhai))?$/u,
  },
  {
    kind: 'HOW_ARE_YOU',
    re: /\b(?:how are you|how r you|how are u|kaise ho|kaisi ho|kaise hain|kaisi hain|kaisa hai|kem cho|kem chho|majama|maja ma|how is it going|whats up|what s up|kya haal|kya hal|haal chaal)\b/u,
  },
  {
    kind: 'WHO_ARE_YOU',
    re: /\b(?:who are you|what is your name|what s your name|whats your name|your name|tum kaun ho|aap kaun ho|aap kaun hain|tum kon ho|aap kon ho|tumhara naam|aapka naam|tame kon cho|tamaru naam)\b/u,
  },
  {
    kind: 'CAPABILITIES',
    re: /\b(?:what can you do|what do you do|how can you help|kya kar sakte|kya kar sakti|kya kya kar|tum kya karte|aap kya karte|aap kya kar|shu kari shako)\b/u,
  },
  {
    kind: 'TIME',
    re: /\b(?:what time is it|what is the time|what s the time|whats the time|time kya hai|kitne baje|kitna baja|samay kya|kya time|time batao|samay batao|ketla vagya|tell me the time)\b/u,
  },
  {
    kind: 'DATE',
    re: /\b(?:what is the date|what s the date|whats the date|today s date|todays date|what day is it|what day is today|aaj ki date|aaj ki tareekh|aaj ki tarikh|aaj kya din|aaj kaun sa din|aaj konsa din|tareekh kya|date kya hai|aaje kai tarikh)\b/u,
  },
];

/** Recognizes small talk; null for anything else (commands, questions about the world). */
export function resolveSmallTalk(cleaned: string): SmallTalkKind | null {
  const text = cleaned.trim();
  if (text === '') return null;
  const words = text.split(/\s+/u);
  if (
    words.length <= 6 &&
    words.some((w) => GREETING_WORDS.has(w)) &&
    words.every((w) => GREETING_WORDS.has(w) || GREETING_FILLER.has(w))
  ) {
    return 'GREETING';
  }
  for (const { kind, re } of PATTERNS) if (re.test(text)) return kind;
  return null;
}

const PHRASES: Readonly<Record<Exclude<SmallTalkKind, 'TIME' | 'DATE'>, PhraseTable>> = {
  GREETING: {
    'hi-IN': 'Namaste! Main Drishti hoon. Boliye, kya madad karun?',
    'gu-IN': 'Namaste! Hu Drishti chhu. Bolo, shu madad karu?',
    'en-IN': 'Hello! I am Drishti. How can I help you?',
  },
  THANKS: {
    'hi-IN': 'Koi baat nahi. Aur kuch chahiye to boliye.',
    'gu-IN': 'Kai vandho nahi. Biju kai joie to bolo.',
    'en-IN': 'You are welcome. Just ask if you need anything else.',
  },
  HOW_ARE_YOU: {
    'hi-IN': 'Main theek hoon, shukriya! Aap kaise hain? Boliye, kya madad karun?',
    'gu-IN': 'Hu majama chhu, aabhar! Tame kem cho? Bolo, shu madad karu?',
    'en-IN': 'I am well, thank you! How are you? How can I help?',
  },
  WHO_ARE_YOU: {
    'hi-IN':
      'Main Drishti hoon, aapki aankhon ki saathi. Main dekh kar batati hoon aur raaste mein saath deti hoon.',
    'gu-IN':
      'Hu Drishti chhu, tamari aankh ni saathi. Hu joi ne kahu chhu ane raste saath aapu chhu.',
    'en-IN':
      'I am Drishti, your seeing companion. I describe things around you and warn you about dangers.',
  },
  CAPABILITIES: {
    'hi-IN':
      'Main saamne ki cheezein, rasta, paise, dawai aur bus number bata sakti hoon. Kuch bhi poochhiye.',
    'gu-IN': 'Hu saamne ni vastuo, rasto, paisa, dava ane bus number kahi shaku. Kai pan puchho.',
    'en-IN':
      'I can describe what is ahead, check the path, read money, medicine and bus numbers. Ask anything.',
  },
  GOODBYE: {
    'hi-IN': 'Theek hai, dhyan rakhiye. Main yahin hoon.',
    'gu-IN': 'Saru, dhyan rakhjo. Hu ahi j chhu.',
    'en-IN': 'Okay, take care. I am right here when you need me.',
  },
};

const HINDI_DAYS = [
  'Ravivaar',
  'Somvaar',
  'Mangalvaar',
  'Budhvaar',
  'Guruvaar',
  'Shukravaar',
  'Shanivaar',
];
const GUJARATI_DAYS = [
  'Ravivaar',
  'Somvaar',
  'Mangalvaar',
  'Budhvaar',
  'Guruvaar',
  'Shukravaar',
  'Shanivaar',
];
const ENGLISH_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ENGLISH_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function timeTable(now: Date): PhraseTable {
  const h24 = now.getHours();
  const h = h24 % 12 === 0 ? 12 : h24 % 12;
  const m = now.getMinutes();
  const mm = String(m).padStart(2, '0');
  const hiPart = h24 < 12 ? 'subah' : h24 < 17 ? 'dopahar' : h24 < 20 ? 'shaam' : 'raat';
  const enPart =
    h24 < 12
      ? 'in the morning'
      : h24 < 17
        ? 'in the afternoon'
        : h24 < 20
          ? 'in the evening'
          : 'at night';
  return {
    'hi-IN':
      m === 0
        ? `Abhi ${hiPart} ke ${h} baje hain.`
        : `Abhi ${hiPart} ke ${h} bajkar ${m} minute hue hain.`,
    'gu-IN': m === 0 ? `Atyare ${h} vagya chhe.` : `Atyare ${h} vagi ne ${m} minute thaya chhe.`,
    'en-IN': `It is ${h}:${mm} ${enPart}.`,
  };
}

function dateTable(now: Date): PhraseTable {
  const day = now.getDay();
  const date = now.getDate();
  const month = ENGLISH_MONTHS[now.getMonth()] ?? '';
  return {
    'hi-IN': `Aaj ${HINDI_DAYS[day] ?? ''} hai, ${date} ${month}.`,
    'gu-IN': `Aaje ${GUJARATI_DAYS[day] ?? ''} chhe, ${date} ${month}.`,
    'en-IN': `Today is ${ENGLISH_DAYS[day] ?? ''}, ${date} ${month}.`,
  };
}

/** The spoken reply for a small-talk kind (≤ 20 words). */
export function composeSmallTalk(kind: SmallTalkKind, language: LanguageTag, now: Date): string {
  if (kind === 'TIME') return pickPhrase(timeTable(now), language);
  if (kind === 'DATE') return pickPhrase(dateTable(now), language);
  return pickPhrase(PHRASES[kind], language);
}

/** Said when a general question needs the cloud but it is not available (no proxy). */
export function composeChatUnavailable(language: LanguageTag): string {
  return pickPhrase(
    {
      'hi-IN': 'Maaf kijiye, is sawaal ke liye internet wali madad abhi uplabdh nahi hai.',
      'gu-IN': 'Maaf karjo, aa prashna mate internet vali madad atyare uplabdh nathi.',
      'en-IN':
        'Sorry, I need the online assistant for that question, and it is not available right now.',
    },
    language,
  );
}
