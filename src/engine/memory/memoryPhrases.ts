import type { LanguageTag } from '../../contracts';
import { countWords, enforceWordLimit } from '../audio/brevity';
import { usesNativeScriptPhrases } from '../audio/language';
import { nativeStepsPhrase } from '../audio/phraseKit';
import { spokenLabel } from '../vision/labels';
import type { RelativeDirection } from '../sensors/heading';
import type { RelationKind } from './relations';
import type { RoomType } from './roomInference';
import type { FollowUpDirection } from './types';

/**
 * Spoken templates for memory answers: natural Indian phrasing, steps for distance,
 * left / right / ahead / behind from the user's point of view, ≤ 20 words.
 *
 * hi/gu/en are Romanized (v1); mr/ta/te/bn/kn/ml/pa are native script (see LANGUAGE_INFO in
 * audio/language.ts). For native-script languages `where` phrases are already locative
 * ("स्वयंपाकघरात", "சமையலறையில்"), because Dravidian case endings attach to the noun.
 *
 * TODO(native-review): every mr/ta/te/bn/kn/ml/pa string in this file was drafted without a
 * native speaker; place-name locatives (user-given names + "என்ற இடத்தில்" etc.) most of all.
 */

type Lang = LanguageTag;
type PerLang<T> = Readonly<Record<Lang, T>>;
/** Tables only reached by the Romanized languages (native ones return earlier). */
type RomanLang = 'hi-IN' | 'gu-IN' | 'en-IN';
type RomanPerLang<T> = Readonly<Record<RomanLang, T>>;
const roman = (language: Lang): RomanLang =>
  language === 'hi-IN' || language === 'gu-IN' ? language : 'en-IN';

const capitalize = (s: string): string => (s === '' ? s : s.charAt(0).toUpperCase() + s.slice(1));

function finalize(text: string): string {
  return capitalize(
    enforceWordLimit(
      text
        .replace(/\s+/gu, ' ')
        .replace(/\s+([,.])/gu, '$1')
        .trim(),
    ),
  );
}

// ───────────────────────────── building blocks ─────────────────────────────

const DIRECTION: PerLang<Record<RelativeDirection, string>> = {
  'hi-IN': {
    left: 'aapke baayein',
    ahead: 'aapke saamne',
    right: 'aapke daayein',
    behind: 'aapke peeche',
  },
  'gu-IN': {
    left: 'tamari dabi baju',
    ahead: 'tamari saame',
    right: 'tamari jamni baju',
    behind: 'tamari pachhal',
  },
  'mr-IN': {
    left: 'तुमच्या डावीकडे',
    ahead: 'तुमच्या समोर',
    right: 'तुमच्या उजवीकडे',
    behind: 'तुमच्या मागे',
  },
  'ta-IN': {
    left: 'உங்கள் இடது பக்கம்',
    ahead: 'உங்கள் முன்னால்',
    right: 'உங்கள் வலது பக்கம்',
    behind: 'உங்கள் பின்னால்',
  },
  'te-IN': { left: 'మీ ఎడమ వైపు', ahead: 'మీ ముందు', right: 'మీ కుడి వైపు', behind: 'మీ వెనుక' },
  'bn-IN': {
    left: 'আপনার বাঁ দিকে',
    ahead: 'আপনার সামনে',
    right: 'আপনার ডান দিকে',
    behind: 'আপনার পেছনে',
  },
  'kn-IN': { left: 'ನಿಮ್ಮ ಎಡಕ್ಕೆ', ahead: 'ನಿಮ್ಮ ಮುಂದೆ', right: 'ನಿಮ್ಮ ಬಲಕ್ಕೆ', behind: 'ನಿಮ್ಮ ಹಿಂದೆ' },
  'ml-IN': {
    left: 'നിങ്ങളുടെ ഇടതുവശത്ത്',
    ahead: 'നിങ്ങളുടെ മുന്നിൽ',
    right: 'നിങ്ങളുടെ വലതുവശത്ത്',
    behind: 'നിങ്ങളുടെ പിന്നിൽ',
  },
  'pa-IN': { left: 'ਤੁਹਾਡੇ ਖੱਬੇ', ahead: 'ਤੁਹਾਡੇ ਸਾਹਮਣੇ', right: 'ਤੁਹਾਡੇ ਸੱਜੇ', behind: 'ਤੁਹਾਡੇ ਪਿੱਛੇ' },
  'en-IN': {
    left: 'on your left',
    ahead: 'ahead of you',
    right: 'on your right',
    behind: 'behind you',
  },
};

const DIRECTION_SHORT: PerLang<Record<RelativeDirection, string>> = {
  'hi-IN': { left: 'baayein', ahead: 'saamne', right: 'daayein', behind: 'peeche' },
  'gu-IN': { left: 'dabi baju', ahead: 'saame', right: 'jamni baju', behind: 'pachhal' },
  'mr-IN': { left: 'डावीकडे', ahead: 'समोर', right: 'उजवीकडे', behind: 'मागे' },
  'ta-IN': { left: 'இடது பக்கம்', ahead: 'முன்னால்', right: 'வலது பக்கம்', behind: 'பின்னால்' },
  'te-IN': { left: 'ఎడమ వైపు', ahead: 'ముందు', right: 'కుడి వైపు', behind: 'వెనుక' },
  'bn-IN': { left: 'বাঁ দিকে', ahead: 'সামনে', right: 'ডান দিকে', behind: 'পেছনে' },
  'kn-IN': { left: 'ಎಡಕ್ಕೆ', ahead: 'ಮುಂದೆ', right: 'ಬಲಕ್ಕೆ', behind: 'ಹಿಂದೆ' },
  'ml-IN': { left: 'ഇടതുവശത്ത്', ahead: 'മുന്നിൽ', right: 'വലതുവശത്ത്', behind: 'പിന്നിൽ' },
  'pa-IN': { left: 'ਖੱਬੇ', ahead: 'ਸਾਹਮਣੇ', right: 'ਸੱਜੇ', behind: 'ਪਿੱਛੇ' },
  'en-IN': { left: 'on your left', ahead: 'ahead', right: 'on your right', behind: 'behind you' },
};

const RELATIVE_TO_SUBJECT: PerLang<Record<FollowUpDirection, string>> = {
  'hi-IN': {
    left: 'uske baayein',
    ahead: 'uske aage',
    right: 'uske daayein',
    behind: 'uske peeche',
    near: 'uske paas',
  },
  'gu-IN': {
    left: 'teni dabi baju',
    ahead: 'teni aagal',
    right: 'teni jamni baju',
    behind: 'teni pachhal',
    near: 'teni paase',
  },
  'mr-IN': {
    left: 'त्याच्या डावीकडे',
    ahead: 'त्याच्या पुढे',
    right: 'त्याच्या उजवीकडे',
    behind: 'त्याच्या मागे',
    near: 'त्याच्या जवळ',
  },
  'ta-IN': {
    left: 'அதன் இடது பக்கம்',
    ahead: 'அதற்கு அப்பால்',
    right: 'அதன் வலது பக்கம்',
    behind: 'அதன் பின்னால்',
    near: 'அதன் அருகில்',
  },
  'te-IN': {
    left: 'దాని ఎడమ వైపు',
    ahead: 'దాని ముందు',
    right: 'దాని కుడి వైపు',
    behind: 'దాని వెనుక',
    near: 'దాని పక్కన',
  },
  'bn-IN': {
    left: 'তার বাঁ দিকে',
    ahead: 'তার সামনে',
    right: 'তার ডান দিকে',
    behind: 'তার পেছনে',
    near: 'তার পাশে',
  },
  'kn-IN': {
    left: 'ಅದರ ಎಡಕ್ಕೆ',
    ahead: 'ಅದರ ಮುಂದೆ',
    right: 'ಅದರ ಬಲಕ್ಕೆ',
    behind: 'ಅದರ ಹಿಂದೆ',
    near: 'ಅದರ ಹತ್ತಿರ',
  },
  'ml-IN': {
    left: 'അതിന്റെ ഇടതുവശത്ത്',
    ahead: 'അതിനപ്പുറം',
    right: 'അതിന്റെ വലതുവശത്ത്',
    behind: 'അതിന്റെ പിന്നിൽ',
    near: 'അതിനടുത്ത്',
  },
  'pa-IN': {
    left: 'ਉਸਦੇ ਖੱਬੇ',
    ahead: 'ਉਸਤੋਂ ਅੱਗੇ',
    right: 'ਉਸਦੇ ਸੱਜੇ',
    behind: 'ਉਸਦੇ ਪਿੱਛੇ',
    near: 'ਉਸਦੇ ਕੋਲ',
  },
  'en-IN': {
    left: 'to its left',
    ahead: 'beyond it',
    right: 'to its right',
    behind: 'behind it',
    near: 'next to it',
  },
};

/** Romanized languages only; native-script step phrases come from phraseKit. */
const NUMBER_WORDS: Readonly<Record<'hi-IN' | 'gu-IN' | 'en-IN', readonly string[]>> = {
  'hi-IN': ['', 'ek', 'do', 'teen', 'chaar', 'paanch', 'chhe', 'saat', 'aath', 'nau', 'das'],
  'gu-IN': ['', 'ek', 'be', 'tran', 'chaar', 'paanch', 'chha', 'saat', 'aath', 'nav', 'das'],
  'en-IN': ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'],
};

export function directionPhrase(direction: RelativeDirection, language: Lang): string {
  return DIRECTION[language][direction];
}

/** "do kadam" / "be pagla" / "two steps"; '' when unknown. */
export function stepsPhrase(steps: number | null, language: Lang): string {
  if (steps === null || steps <= 0) return '';
  const n = Math.max(1, Math.round(steps));
  if (language !== 'hi-IN' && language !== 'gu-IN' && language !== 'en-IN') {
    return nativeStepsPhrase(n, language);
  }
  const word = NUMBER_WORDS[language][n] ?? String(n);
  if (language === 'hi-IN') return `${word} kadam`;
  if (language === 'gu-IN') return `${word} pagla`;
  return `${word} ${n === 1 ? 'step' : 'steps'}`;
}

function hourPhrase(date: Date, language: Lang): string {
  const h = date.getHours();
  const h12 = h % 12 === 0 ? 12 : h % 12;
  if (language === 'en-IN') return `${h12} ${h < 12 ? 'am' : 'pm'}`;
  const part: PerLang<readonly [string, string, string, string]> = {
    'hi-IN': ['subah', 'dopahar', 'shaam', 'raat'],
    'gu-IN': ['savare', 'bapore', 'sanje', 'raate'],
    'mr-IN': ['सकाळी', 'दुपारी', 'संध्याकाळी', 'रात्री'],
    'ta-IN': ['காலை', 'மதியம்', 'மாலை', 'இரவு'],
    'te-IN': ['ఉదయం', 'మధ్యాహ్నం', 'సాయంత్రం', 'రాత్రి'],
    'bn-IN': ['সকাল', 'দুপুর', 'সন্ধ্যা', 'রাত'],
    'kn-IN': ['ಬೆಳಿಗ್ಗೆ', 'ಮಧ್ಯಾಹ್ನ', 'ಸಂಜೆ', 'ರಾತ್ರಿ'],
    'ml-IN': ['രാവിലെ', 'ഉച്ചയ്ക്ക്', 'വൈകിട്ട്', 'രാത്രി'],
    'pa-IN': ['ਸਵੇਰੇ', 'ਦੁਪਹਿਰੇ', 'ਸ਼ਾਮ', 'ਰਾਤ'],
    'en-IN': ['', '', '', ''],
  };
  const oclock: PerLang<(hour: number) => string> = {
    'hi-IN': (n) => `${n} baje`,
    'gu-IN': (n) => `${n} vage`,
    'mr-IN': (n) => `${n} वाजता`,
    'ta-IN': (n) => `${n} மணிக்கு`,
    'te-IN': (n) => `${n} గంటలకు`,
    'bn-IN': (n) => `${n}টায়`,
    'kn-IN': (n) => `${n} ಗಂಟೆಗೆ`,
    'ml-IN': (n) => `${n} മണിക്ക്`,
    'pa-IN': (n) => `${n} ਵਜੇ`,
    'en-IN': (n) => `${n}`,
  };
  const [morning, noon, evening, night] = part[language];
  const p =
    h >= 5 && h < 12 ? morning : h >= 12 && h < 16 ? noon : h >= 16 && h < 20 ? evening : night;
  return `${p} ${oclock[language](h12)}`;
}

function startOfDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** "5 minute pehle", "kal shaam 7 baje", "3 din pehle" (local time). */
export function timeAgoPhrase(at: number, now: number, language: Lang): string {
  const ms = Math.max(0, now - at);
  const sec = Math.round(ms / 1000);
  const min = Math.round(ms / 60_000);
  const hours = Math.round(ms / 3_600_000);
  if (usesNativeScriptPhrases(language)) return nativeTimeAgo(at, now, language);
  const ago: Readonly<Record<'hi-IN' | 'gu-IN' | 'en-IN', string>> = {
    'hi-IN': 'pehle',
    'gu-IN': 'pehla',
    'en-IN': 'ago',
  };
  const lang = language as 'hi-IN' | 'gu-IN' | 'en-IN';
  if (sec < 60) {
    const s = Math.max(1, sec);
    return language === 'en-IN' ? `${s} seconds ago` : `${s} second ${ago[lang]}`;
  }
  if (min < 60) {
    return language === 'en-IN'
      ? `${min} ${min === 1 ? 'minute' : 'minutes'} ago`
      : `${min} minute ${ago[lang]}`;
  }
  if (hours < 3) {
    if (language === 'en-IN') return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
    return language === 'hi-IN' ? `${hours} ghante pehle` : `${hours} kalak pehla`;
  }
  const days = Math.round((startOfDay(now) - startOfDay(at)) / 86_400_000);
  const date = new Date(at);
  if (days === 0) {
    const today = { 'hi-IN': 'aaj', 'gu-IN': 'aaje', 'en-IN': 'today at' } as const;
    return `${today[lang]} ${hourPhrase(date, language)}`;
  }
  if (days === 1) {
    const yesterday = { 'hi-IN': 'kal', 'gu-IN': 'gai kale', 'en-IN': 'yesterday at' } as const;
    return `${yesterday[lang]} ${hourPhrase(date, language)}`;
  }
  if (language === 'en-IN') return `${days} days ago`;
  return language === 'hi-IN' ? `${days} din pehle` : `${days} divas pehla`;
}

interface NativeTimeWords {
  seconds: (n: number) => string;
  minutes: (n: number) => string;
  hours: (n: number) => string;
  days: (n: number) => string;
  today: string;
  yesterday: string;
}

const NATIVE_TIME: Readonly<Partial<Record<Lang, NativeTimeWords>>> = {
  'mr-IN': {
    seconds: (n) => `${n} सेकंदांपूर्वी`,
    minutes: (n) => `${n} मिनिटांपूर्वी`,
    hours: (n) => `${n} तासांपूर्वी`,
    days: (n) => `${n} दिवसांपूर्वी`,
    today: 'आज',
    yesterday: 'काल',
  },
  'ta-IN': {
    seconds: (n) => `${n} வினாடிக்கு முன்`,
    minutes: (n) => `${n} நிமிடத்திற்கு முன்`,
    hours: (n) => `${n} மணி நேரத்திற்கு முன்`,
    days: (n) => `${n} நாட்களுக்கு முன்`,
    today: 'இன்று',
    yesterday: 'நேற்று',
  },
  'te-IN': {
    seconds: (n) => `${n} సెకన్ల క్రితం`,
    minutes: (n) => `${n} నిమిషాల క్రితం`,
    hours: (n) => `${n} గంటల క్రితం`,
    days: (n) => `${n} రోజుల క్రితం`,
    today: 'ఈరోజు',
    yesterday: 'నిన్న',
  },
  'bn-IN': {
    seconds: (n) => `${n} সেকেন্ড আগে`,
    minutes: (n) => `${n} মিনিট আগে`,
    hours: (n) => `${n} ঘণ্টা আগে`,
    days: (n) => `${n} দিন আগে`,
    today: 'আজ',
    yesterday: 'গতকাল',
  },
  'kn-IN': {
    seconds: (n) => `${n} ಸೆಕೆಂಡುಗಳ ಹಿಂದೆ`,
    minutes: (n) => `${n} ನಿಮಿಷಗಳ ಹಿಂದೆ`,
    hours: (n) => `${n} ಗಂಟೆಗಳ ಹಿಂದೆ`,
    days: (n) => `${n} ದಿನಗಳ ಹಿಂದೆ`,
    today: 'ಇಂದು',
    yesterday: 'ನಿನ್ನೆ',
  },
  'ml-IN': {
    seconds: (n) => `${n} സെക്കൻഡ് മുമ്പ്`,
    minutes: (n) => `${n} മിനിറ്റ് മുമ്പ്`,
    hours: (n) => `${n} മണിക്കൂർ മുമ്പ്`,
    days: (n) => `${n} ദിവസം മുമ്പ്`,
    today: 'ഇന്ന്',
    yesterday: 'ഇന്നലെ',
  },
  'pa-IN': {
    seconds: (n) => `${n} ਸਕਿੰਟ ਪਹਿਲਾਂ`,
    minutes: (n) => `${n} ਮਿੰਟ ਪਹਿਲਾਂ`,
    hours: (n) => `${n} ਘੰਟੇ ਪਹਿਲਾਂ`,
    days: (n) => `${n} ਦਿਨ ਪਹਿਲਾਂ`,
    today: 'ਅੱਜ',
    yesterday: 'ਕੱਲ੍ਹ',
  },
};

function nativeTimeAgo(at: number, now: number, language: Lang): string {
  const words = NATIVE_TIME[language];
  if (!words) return timeAgoPhrase(at, now, 'en-IN');
  const ms = Math.max(0, now - at);
  const sec = Math.round(ms / 1000);
  const min = Math.round(ms / 60_000);
  const hours = Math.round(ms / 3_600_000);
  if (sec < 60) return words.seconds(Math.max(1, sec));
  if (min < 60) return words.minutes(min);
  if (hours < 3) return words.hours(hours);
  const days = Math.round((startOfDay(now) - startOfDay(at)) / 86_400_000);
  const date = new Date(at);
  if (days === 0) return `${words.today} ${hourPhrase(date, language)}`;
  if (days === 1) return `${words.yesterday} ${hourPhrase(date, language)}`;
  return words.days(days);
}

const ROOM: PerLang<Record<RoomType, string>> = {
  'hi-IN': {
    bedroom: 'bedroom',
    living_room: 'living room',
    kitchen: 'kitchen',
    bathroom: 'bathroom',
    dining_room: 'dining room',
    office: 'office',
    street: 'sadak',
  },
  'gu-IN': {
    bedroom: 'bedroom',
    living_room: 'living room',
    kitchen: 'rasoda',
    bathroom: 'bathroom',
    dining_room: 'dining room',
    office: 'office',
    street: 'rasta',
  },
  'mr-IN': {
    bedroom: 'बेडरूम',
    living_room: 'हॉल',
    kitchen: 'स्वयंपाकघर',
    bathroom: 'बाथरूम',
    dining_room: 'डायनिंग रूम',
    office: 'ऑफिस',
    street: 'रस्ता',
  },
  'ta-IN': {
    bedroom: 'படுக்கையறை',
    living_room: 'ஹால்',
    kitchen: 'சமையலறை',
    bathroom: 'குளியலறை',
    dining_room: 'டைனிங் ஹால்',
    office: 'அலுவலகம்',
    street: 'தெரு',
  },
  'te-IN': {
    bedroom: 'పడకగది',
    living_room: 'హాల్',
    kitchen: 'వంటగది',
    bathroom: 'బాత్రూమ్',
    dining_room: 'డైనింగ్ హాల్',
    office: 'ఆఫీసు',
    street: 'వీధి',
  },
  'bn-IN': {
    bedroom: 'শোবার ঘর',
    living_room: 'বসার ঘর',
    kitchen: 'রান্নাঘর',
    bathroom: 'বাথরুম',
    dining_room: 'খাবার ঘর',
    office: 'অফিস',
    street: 'রাস্তা',
  },
  'kn-IN': {
    bedroom: 'ಮಲಗುವ ಕೋಣೆ',
    living_room: 'ಹಾಲ್',
    kitchen: 'ಅಡುಗೆಮನೆ',
    bathroom: 'ಸ್ನಾನಗೃಹ',
    dining_room: 'ಊಟದ ಕೋಣೆ',
    office: 'ಆಫೀಸ್',
    street: 'ರಸ್ತೆ',
  },
  'ml-IN': {
    bedroom: 'കിടപ്പുമുറി',
    living_room: 'ഹാൾ',
    kitchen: 'അടുക്കള',
    bathroom: 'കുളിമുറി',
    dining_room: 'ഊണുമുറി',
    office: 'ഓഫീസ്',
    street: 'റോഡ്',
  },
  'pa-IN': {
    bedroom: 'ਬੈੱਡਰੂਮ',
    living_room: 'ਬੈਠਕ',
    kitchen: 'ਰਸੋਈ',
    bathroom: 'ਬਾਥਰੂਮ',
    dining_room: 'ਡਾਇਨਿੰਗ ਰੂਮ',
    office: 'ਦਫ਼ਤਰ',
    street: 'ਸੜਕ',
  },
  'en-IN': {
    bedroom: 'the bedroom',
    living_room: 'the living room',
    kitchen: 'the kitchen',
    bathroom: 'the bathroom',
    dining_room: 'the dining room',
    office: 'the office',
    street: 'the street',
  },
};

export function roomPhrase(room: RoomType, language: Lang): string {
  return ROOM[language][room];
}

/** Locative room forms for the native-script languages ("in the kitchen"). */
const ROOM_LOC: Readonly<Partial<Record<Lang, Record<RoomType, string>>>> = {
  'mr-IN': {
    bedroom: 'बेडरूममध्ये',
    living_room: 'हॉलमध्ये',
    kitchen: 'स्वयंपाकघरात',
    bathroom: 'बाथरूममध्ये',
    dining_room: 'डायनिंग रूममध्ये',
    office: 'ऑफिसमध्ये',
    street: 'रस्त्यावर',
  },
  'ta-IN': {
    bedroom: 'படுக்கையறையில்',
    living_room: 'ஹாலில்',
    kitchen: 'சமையலறையில்',
    bathroom: 'குளியலறையில்',
    dining_room: 'டைனிங் ஹாலில்',
    office: 'அலுவலகத்தில்',
    street: 'தெருவில்',
  },
  'te-IN': {
    bedroom: 'పడకగదిలో',
    living_room: 'హాల్లో',
    kitchen: 'వంటగదిలో',
    bathroom: 'బాత్రూములో',
    dining_room: 'డైనింగ్ హాల్లో',
    office: 'ఆఫీసులో',
    street: 'వీధిలో',
  },
  'bn-IN': {
    bedroom: 'শোবার ঘরে',
    living_room: 'বসার ঘরে',
    kitchen: 'রান্নাঘরে',
    bathroom: 'বাথরুমে',
    dining_room: 'খাবার ঘরে',
    office: 'অফিসে',
    street: 'রাস্তায়',
  },
  'kn-IN': {
    bedroom: 'ಮಲಗುವ ಕೋಣೆಯಲ್ಲಿ',
    living_room: 'ಹಾಲಿನಲ್ಲಿ',
    kitchen: 'ಅಡುಗೆಮನೆಯಲ್ಲಿ',
    bathroom: 'ಸ್ನಾನಗೃಹದಲ್ಲಿ',
    dining_room: 'ಊಟದ ಕೋಣೆಯಲ್ಲಿ',
    office: 'ಆಫೀಸಿನಲ್ಲಿ',
    street: 'ರಸ್ತೆಯಲ್ಲಿ',
  },
  'ml-IN': {
    bedroom: 'കിടപ്പുമുറിയിൽ',
    living_room: 'ഹാളിൽ',
    kitchen: 'അടുക്കളയിൽ',
    bathroom: 'കുളിമുറിയിൽ',
    dining_room: 'ഊണുമുറിയിൽ',
    office: 'ഓഫീസിൽ',
    street: 'റോഡിൽ',
  },
  'pa-IN': {
    bedroom: 'ਬੈੱਡਰੂਮ ਵਿੱਚ',
    living_room: 'ਬੈਠਕ ਵਿੱਚ',
    kitchen: 'ਰਸੋਈ ਵਿੱਚ',
    bathroom: 'ਬਾਥਰੂਮ ਵਿੱਚ',
    dining_room: 'ਡਾਇਨਿੰਗ ਰੂਮ ਵਿੱਚ',
    office: 'ਦਫ਼ਤਰ ਵਿੱਚ',
    street: 'ਸੜਕ ਉੱਤੇ',
  },
};

/** Locative for a user-given place name, as a separate word so any name works. */
const PLACE_LOC: Readonly<Partial<Record<Lang, (place: string) => string>>> = {
  'mr-IN': (p) => `${p} मध्ये`,
  'ta-IN': (p) => `${p} என்ற இடத்தில்`,
  'te-IN': (p) => `${p} దగ్గర`,
  'bn-IN': (p) => `${p}-এ`,
  'kn-IN': (p) => `${p} ಎಂಬ ಜಾಗದಲ್ಲಿ`,
  'ml-IN': (p) => `${p} എന്ന സ്ഥലത്ത്`,
  'pa-IN': (p) => `${p} ਵਿੱਚ`,
};

/** "ROOM of PLACE", locative: "ghar मधल्या स्वयंपाकघरात". */
const PLACE_ROOM_LOC: Readonly<Partial<Record<Lang, (place: string, roomLoc: string) => string>>> =
  {
    'mr-IN': (p, r) => `${p} मधल्या ${r}`,
    'ta-IN': (p, r) => `${p} இடத்தின் ${r}`,
    'te-IN': (p, r) => `${p} లోని ${r}`,
    'bn-IN': (p, r) => `${p}-এর ${r}`,
    'kn-IN': (p, r) => `${p} ಜಾಗದ ${r}`,
    'ml-IN': (p, r) => `${p} സ്ഥലത്തെ ${r}`,
    'pa-IN': (p, r) => `${p} ਦੇ ${r}`,
  };

function roomLoc(room: RoomType, language: Lang): string {
  return ROOM_LOC[language]?.[room] ?? roomPhrase(room, language);
}

function placeLoc(place: string, language: Lang): string {
  return PLACE_LOC[language]?.(place) ?? place;
}

/**
 * "ghar ke kitchen" / "ghar" / "kitchen"; null when nothing is known.
 * Native-script languages get the locative form ("in the kitchen of ghar").
 */
function wherePhrase(
  placeName: string | null,
  room: RoomType | null,
  language: Lang,
): string | null {
  if (usesNativeScriptPhrases(language)) {
    if (placeName && room && room !== 'street') {
      return PLACE_ROOM_LOC[language]?.(placeName, roomLoc(room, language)) ?? placeName;
    }
    if (placeName) return placeLoc(placeName, language);
    if (room) return roomLoc(room, language);
    return null;
  }
  if (placeName && room && room !== 'street') {
    if (language === 'hi-IN') return `${placeName} ke ${roomPhrase(room, language)}`;
    if (language === 'gu-IN') return `${placeName} na ${roomPhrase(room, language)}`;
    return `${roomPhrase(room, language)} at ${placeName}`;
  }
  if (placeName) return placeName;
  if (room) return roomPhrase(room, language);
  return null;
}

// ───────────────────────────── where am I ─────────────────────────────

const OUTSIDE: PerLang<string> = {
  'hi-IN': 'bahar',
  'gu-IN': 'bahar',
  'mr-IN': 'बाहेर',
  'ta-IN': 'வெளியே',
  'te-IN': 'బయట',
  'bn-IN': 'বাইরে',
  'kn-IN': 'ಹೊರಗೆ',
  'ml-IN': 'പുറത്ത്',
  'pa-IN': 'ਬਾਹਰ',
  'en-IN': 'outside',
};

export interface WhereAmIInfo {
  placeName: string | null;
  roomType: RoomType | null;
  hasGeo: boolean;
}

/** "You are LOC." for the native-script languages (LOC already locative). */
const YOU_ARE: Readonly<Partial<Record<Lang, (loc: string) => string>>> = {
  'mr-IN': (l) => `तुम्ही ${l} आहात.`,
  'ta-IN': (l) => `நீங்கள் ${l} இருக்கிறீர்கள்.`,
  'te-IN': (l) => `మీరు ${l} ఉన్నారు.`,
  'bn-IN': (l) => `আপনি ${l} আছেন.`,
  'kn-IN': (l) => `ನೀವು ${l} ಇದ್ದೀರಿ.`,
  'ml-IN': (l) => `നിങ്ങൾ ${l} ആണ്.`,
  'pa-IN': (l) => `ਤੁਸੀਂ ${l} ਹੋ.`,
};

const NEAR_PLACE_ON_STREET: Readonly<Partial<Record<Lang, (place: string) => string>>> = {
  'mr-IN': (p) => `तुम्ही ${p} जवळ, रस्त्यावर आहात.`,
  'ta-IN': (p) => `நீங்கள் ${p} அருகில், தெருவில் இருக்கிறீர்கள்.`,
  'te-IN': (p) => `మీరు ${p} దగ్గర, వీధిలో ఉన్నారు.`,
  'bn-IN': (p) => `আপনি ${p}-এর কাছে, রাস্তায় আছেন.`,
  'kn-IN': (p) => `ನೀವು ${p} ಹತ್ತಿರ, ರಸ್ತೆಯಲ್ಲಿ ಇದ್ದೀರಿ.`,
  'ml-IN': (p) => `നിങ്ങൾ ${p} അടുത്ത്, റോഡിലാണ്.`,
  'pa-IN': (p) => `ਤੁਸੀਂ ${p} ਦੇ ਕੋਲ, ਸੜਕ ਉੱਤੇ ਹੋ.`,
};

export function composeWhereAmI(info: WhereAmIInfo, language: Lang): string {
  const { placeName, roomType } = info;
  const youAre = YOU_ARE[language];
  const nearOnStreet = NEAR_PLACE_ON_STREET[language];
  if (youAre && nearOnStreet) {
    if (roomType === 'street' && placeName) return finalize(nearOnStreet(placeName));
    if (roomType === 'street')
      return finalize(youAre(`${OUTSIDE[language]} ${roomLoc('street', language)}`));
    if (placeName && roomType) {
      return finalize(youAre(`${placeLoc(placeName, language)}, ${roomLoc(roomType, language)}`));
    }
    if (placeName) return finalize(youAre(placeLoc(placeName, language)));
    if (roomType) return finalize(youAre(roomLoc(roomType, language)));
  }
  if (roomType === 'street') {
    const t: RomanPerLang<string> = placeName
      ? {
          'hi-IN': `Aap ${placeName} ke paas, sadak par hain.`,
          'gu-IN': `Tame ${placeName} paase, raste par cho.`,
          'en-IN': `You are on the street near ${placeName}.`,
        }
      : {
          'hi-IN': 'Aap bahar sadak par hain.',
          'gu-IN': 'Tame bahar raste par cho.',
          'en-IN': 'You are outside, on the street.',
        };
    return finalize(t[roman(language)]);
  }
  if (placeName && roomType) {
    const room = roomPhrase(roomType, language);
    const t: RomanPerLang<string> = {
      'hi-IN': `Aap ${placeName} mein hain, ${room} mein.`,
      'gu-IN': `Tame ${placeName} ma cho, ${room} ma.`,
      'en-IN': `You are at ${placeName}, in ${room}.`,
    };
    return finalize(t[roman(language)]);
  }
  if (placeName) {
    const t: RomanPerLang<string> = {
      'hi-IN': `Aap ${placeName} mein hain.`,
      'gu-IN': `Tame ${placeName} ma cho.`,
      'en-IN': `You are at ${placeName}.`,
    };
    return finalize(t[roman(language)]);
  }
  if (roomType) {
    const room = roomPhrase(roomType, language);
    const t: RomanPerLang<string> = {
      'hi-IN': `Aap ${room} mein hain.`,
      'gu-IN': `Tame ${room} ma cho.`,
      'en-IN': `You are in ${room}.`,
    };
    return finalize(t[roman(language)]);
  }
  const t: PerLang<string> = info.hasGeo
    ? {
        'hi-IN': 'Yeh jagah save nahi hai. Camera thoda ghumaiye.',
        'gu-IN': 'Aa jagya save nathi. Camera thodo fervo.',
        'mr-IN': 'ही जागा सेव्ह केलेली नाही. कॅमेरा थोडा फिरवा.',
        'ta-IN': 'இந்த இடம் சேமிக்கப்படவில்லை. கேமராவைச் சற்று திருப்புங்கள்.',
        'te-IN': 'ఈ ప్రదేశం సేవ్ కాలేదు. కెమెరాను కొంచెం తిప్పండి.',
        'bn-IN': 'এই জায়গাটা সেভ করা নেই. ক্যামেরা একটু ঘোরান.',
        'kn-IN': 'ಈ ಜಾಗ ಸೇವ್ ಆಗಿಲ್ಲ. ಕ್ಯಾಮೆರಾ ಸ್ವಲ್ಪ ತಿರುಗಿಸಿ.',
        'ml-IN': 'ഈ സ്ഥലം സേവ് ചെയ്തിട്ടില്ല. ക്യാമറ അൽപ്പം തിരിക്കൂ.',
        'pa-IN': 'ਇਹ ਥਾਂ ਸੇਵ ਨਹੀਂ ਹੈ. ਕੈਮਰਾ ਥੋੜ੍ਹਾ ਘੁਮਾਓ.',
        'en-IN': 'This place is not saved. Please turn the camera a little.',
      }
    : {
        'hi-IN': 'Abhi pata nahi chal raha, camera thoda ghumaiye.',
        'gu-IN': 'Haju khabar nathi, camera thodo fervo.',
        'mr-IN': 'अजून कळत नाही, कॅमेरा थोडा फिरवा.',
        'ta-IN': 'இன்னும் தெரியவில்லை, கேமராவைச் சற்று திருப்புங்கள்.',
        'te-IN': 'ఇంకా తెలియడం లేదు, కెమెరాను కొంచెం తిప్పండి.',
        'bn-IN': 'এখনও বোঝা যাচ্ছে না, ক্যামেরা একটু ঘোরান.',
        'kn-IN': 'ಇನ್ನೂ ಗೊತ್ತಾಗುತ್ತಿಲ್ಲ, ಕ್ಯಾಮೆರಾ ಸ್ವಲ್ಪ ತಿರುಗಿಸಿ.',
        'ml-IN': 'ഇതുവരെ വ്യക്തമല്ല, ക്യാമറ അൽപ്പം തിരിക്കൂ.',
        'pa-IN': 'ਹਾਲੇ ਪਤਾ ਨਹੀਂ ਲੱਗ ਰਿਹਾ, ਕੈਮਰਾ ਥੋੜ੍ਹਾ ਘੁਮਾਓ.',
        'en-IN': 'Not sure yet, please turn the camera a little.',
      };
  return finalize(t[language]);
}

// ───────────────────────────── where am I sitting ─────────────────────────────

export interface WhereSittingInfo {
  posture: 'sitting' | 'standing' | 'moving' | null;
  roomType: RoomType | null;
  placeName: string | null;
  seatLabel: string | null;
  anchor: { label: string; direction: RelativeDirection } | null;
}

export function composeWhereSitting(info: WhereSittingInfo, language: Lang): string {
  const where = wherePhrase(info.placeName, info.roomType, language);
  const anchor = info.anchor
    ? {
        name: spokenLabel(info.anchor.label, language),
        dir: DIRECTION_SHORT[language][info.anchor.direction],
      }
    : null;
  const anchorTail: PerLang<string> = anchor
    ? {
        'hi-IN': `, ${anchor.name} ${anchor.dir} hai.`,
        'gu-IN': `, ${anchor.name} ${anchor.dir} che.`,
        'mr-IN': `, ${anchor.name} ${anchor.dir} आहे.`,
        'ta-IN': `, ${anchor.name} ${anchor.dir} உள்ளது.`,
        'te-IN': `, ${anchor.name} ${anchor.dir} ఉంది.`,
        'bn-IN': `, ${anchor.name} ${anchor.dir} আছে.`,
        'kn-IN': `, ${anchor.name} ${anchor.dir} ಇದೆ.`,
        'ml-IN': `, ${anchor.name} ${anchor.dir} ഉണ്ട്.`,
        'pa-IN': `, ${anchor.name} ${anchor.dir} ਹੈ.`,
        'en-IN': `, ${anchor.name} ${anchor.dir}.`,
      }
    : {
        'hi-IN': '.',
        'gu-IN': '.',
        'mr-IN': '.',
        'ta-IN': '.',
        'te-IN': '.',
        'bn-IN': '.',
        'kn-IN': '.',
        'ml-IN': '.',
        'pa-IN': '.',
        'en-IN': '.',
      };
  const w = where ?? '';

  if (info.posture === 'sitting' && info.seatLabel) {
    const seat = spokenLabel(info.seatLabel, language);
    const head: PerLang<string> = where
      ? {
          'hi-IN': `${where} mein ${seat} par`,
          'gu-IN': `${where} ma ${seat} par`,
          'mr-IN': `तुम्ही ${w} ${seat} वर बसलेले आहात`,
          'ta-IN': `நீங்கள் ${w} ${seat} மேல் உட்கார்ந்திருக்கிறீர்கள்`,
          'te-IN': `మీరు ${w} ${seat} మీద కూర్చున్నారు`,
          'bn-IN': `আপনি ${w} ${seat}-এ বসে আছেন`,
          'kn-IN': `ನೀವು ${w} ${seat} ಮೇಲೆ ಕುಳಿತಿದ್ದೀರಿ`,
          'ml-IN': `നിങ്ങൾ ${w} ${seat} മേൽ ഇരിക്കുന്നു`,
          'pa-IN': `ਤੁਸੀਂ ${w} ${seat} ਉੱਤੇ ਬੈਠੇ ਹੋ`,
          'en-IN': `On the ${seat} in ${where}`,
        }
      : {
          'hi-IN': `Aap ${seat} par baithe hain`,
          'gu-IN': `Tame ${seat} par betha cho`,
          'mr-IN': `तुम्ही ${seat} वर बसलेले आहात`,
          'ta-IN': `நீங்கள் ${seat} மேல் உட்கார்ந்திருக்கிறீர்கள்`,
          'te-IN': `మీరు ${seat} మీద కూర్చున్నారు`,
          'bn-IN': `আপনি ${seat}-এ বসে আছেন`,
          'kn-IN': `ನೀವು ${seat} ಮೇಲೆ ಕುಳಿತಿದ್ದೀರಿ`,
          'ml-IN': `നിങ്ങൾ ${seat} മേൽ ഇരിക്കുന്നു`,
          'pa-IN': `ਤੁਸੀਂ ${seat} ਉੱਤੇ ਬੈਠੇ ਹੋ`,
          'en-IN': `You are sitting on the ${seat}`,
        };
    return finalize(head[language] + anchorTail[language]);
  }

  if (info.posture === 'standing') {
    const head: PerLang<string> = where
      ? {
          'hi-IN': `Aap ${where} mein khade hain`,
          'gu-IN': `Tame ${where} ma ubha cho`,
          'mr-IN': `तुम्ही ${w} उभे आहात`,
          'ta-IN': `நீங்கள் ${w} நிற்கிறீர்கள்`,
          'te-IN': `మీరు ${w} నిలబడి ఉన్నారు`,
          'bn-IN': `আপনি ${w} দাঁড়িয়ে আছেন`,
          'kn-IN': `ನೀವು ${w} ನಿಂತಿದ್ದೀರಿ`,
          'ml-IN': `നിങ്ങൾ ${w} നിൽക്കുകയാണ്`,
          'pa-IN': `ਤੁਸੀਂ ${w} ਖੜ੍ਹੇ ਹੋ`,
          'en-IN': `You are standing in ${where}`,
        }
      : {
          'hi-IN': 'Aap khade hain',
          'gu-IN': 'Tame ubha cho',
          'mr-IN': 'तुम्ही उभे आहात',
          'ta-IN': 'நீங்கள் நிற்கிறீர்கள்',
          'te-IN': 'మీరు నిలబడి ఉన్నారు',
          'bn-IN': 'আপনি দাঁড়িয়ে আছেন',
          'kn-IN': 'ನೀವು ನಿಂತಿದ್ದೀರಿ',
          'ml-IN': 'നിങ്ങൾ നിൽക്കുകയാണ്',
          'pa-IN': 'ਤੁਸੀਂ ਖੜ੍ਹੇ ਹੋ',
          'en-IN': 'You are standing',
        };
    return finalize(head[language] + anchorTail[language]);
  }

  if (info.posture === 'moving') {
    const t: PerLang<string> = where
      ? {
          'hi-IN': `Aap chal rahe hain, ${where} mein.`,
          'gu-IN': `Tame chali rahya cho, ${where} ma.`,
          'mr-IN': `तुम्ही ${w} चालत आहात.`,
          'ta-IN': `நீங்கள் ${w} நடந்துகொண்டிருக்கிறீர்கள்.`,
          'te-IN': `మీరు ${w} నడుస్తున్నారు.`,
          'bn-IN': `আপনি ${w} হাঁটছেন.`,
          'kn-IN': `ನೀವು ${w} ನಡೆಯುತ್ತಿದ್ದೀರಿ.`,
          'ml-IN': `നിങ്ങൾ ${w} നടക്കുകയാണ്.`,
          'pa-IN': `ਤੁਸੀਂ ${w} ਤੁਰ ਰਹੇ ਹੋ.`,
          'en-IN': `You are walking, in ${where}.`,
        }
      : {
          'hi-IN': 'Aap abhi chal rahe hain.',
          'gu-IN': 'Tame haju chali rahya cho.',
          'mr-IN': 'तुम्ही आत्ता चालत आहात.',
          'ta-IN': 'நீங்கள் இப்போது நடந்துகொண்டிருக்கிறீர்கள்.',
          'te-IN': 'మీరు ఇప్పుడు నడుస్తున్నారు.',
          'bn-IN': 'আপনি এখন হাঁটছেন.',
          'kn-IN': 'ನೀವು ಈಗ ನಡೆಯುತ್ತಿದ್ದೀರಿ.',
          'ml-IN': 'നിങ്ങൾ ഇപ്പോൾ നടക്കുകയാണ്.',
          'pa-IN': 'ਤੁਸੀਂ ਹੁਣ ਤੁਰ ਰਹੇ ਹੋ.',
          'en-IN': 'You are walking right now.',
        };
    return finalize(t[language]);
  }

  const t: PerLang<string> = where
    ? {
        'hi-IN': `Aap ${where} mein hain. Thoda ruk kar phir poochhiye.`,
        'gu-IN': `Tame ${where} ma cho. Thodi var pachhi fari puchho.`,
        'mr-IN': `तुम्ही ${w} आहात. थोडे थांबून पुन्हा विचारा.`,
        'ta-IN': `நீங்கள் ${w} இருக்கிறீர்கள். சற்று நின்று மீண்டும் கேளுங்கள்.`,
        'te-IN': `మీరు ${w} ఉన్నారు. కాసేపు ఆగి మళ్ళీ అడగండి.`,
        'bn-IN': `আপনি ${w} আছেন. একটু থেমে আবার জিজ্ঞেস করুন.`,
        'kn-IN': `ನೀವು ${w} ಇದ್ದೀರಿ. ಸ್ವಲ್ಪ ನಿಂತು ಮತ್ತೆ ಕೇಳಿ.`,
        'ml-IN': `നിങ്ങൾ ${w} ആണ്. അൽപ്പം നിന്നിട്ട് വീണ്ടും ചോദിക്കൂ.`,
        'pa-IN': `ਤੁਸੀਂ ${w} ਹੋ. ਥੋੜ੍ਹਾ ਰੁਕ ਕੇ ਦੁਬਾਰਾ ਪੁੱਛੋ.`,
        'en-IN': `You are in ${where}. Hold still and ask again.`,
      }
    : {
        'hi-IN': 'Pakka nahi pata, thoda ruk kar phir poochhiye.',
        'gu-IN': 'Pakku khabar nathi, thodi var pachhi fari puchho.',
        'mr-IN': 'नक्की माहीत नाही, थोडे थांबून पुन्हा विचारा.',
        'ta-IN': 'உறுதியாகத் தெரியவில்லை, சற்று நின்று மீண்டும் கேளுங்கள்.',
        'te-IN': 'ఖచ్చితంగా తెలియదు, కాసేపు ఆగి మళ్ళీ అడగండి.',
        'bn-IN': 'ঠিক বোঝা যাচ্ছে না, একটু থেমে আবার জিজ্ঞেস করুন.',
        'kn-IN': 'ಖಚಿತವಾಗಿ ಗೊತ್ತಿಲ್ಲ, ಸ್ವಲ್ಪ ನಿಂತು ಮತ್ತೆ ಕೇಳಿ.',
        'ml-IN': 'ഉറപ്പില്ല, അൽപ്പം നിന്നിട്ട് വീണ്ടും ചോദിക്കൂ.',
        'pa-IN': 'ਪੱਕਾ ਪਤਾ ਨਹੀਂ, ਥੋੜ੍ਹਾ ਰੁਕ ਕੇ ਦੁਬਾਰਾ ਪੁੱਛੋ.',
        'en-IN': 'Not sure yet, hold still and ask again.',
      };
  return finalize(t[language]);
}

// ───────────────────────────── find with memory ─────────────────────────────

export type MemoryRecall =
  | {
      source: 'L1';
      direction: RelativeDirection;
      steps: number | null;
      ageMs: number;
      fresh: boolean;
    }
  | {
      source: 'L2';
      direction: RelativeDirection;
      steps: number | null;
      seenAt: number;
    }
  | {
      source: 'L3';
      seenAt: number;
      placeName: string | null;
      roomType: RoomType | null;
      /** Same place as now: a direction is meaningful. */
      direction: RelativeDirection | null;
    };

/** `name` is already localized (or the user's own word for a taught object). */
export function composeMemoryFind(
  name: string,
  recall: MemoryRecall,
  now: number,
  language: Lang,
): string {
  if (recall.source === 'L1') {
    const where = directionPhrase(recall.direction, language);
    const steps = stepsPhrase(recall.steps, language);
    if (recall.fresh) {
      const t: PerLang<string> = steps
        ? {
            'hi-IN': `${name} ${where}, ${steps} par hai.`,
            'gu-IN': `${name} ${where}, ${steps} par che.`,
            'mr-IN': `${name} ${where}, ${steps} अंतरावर आहे.`,
            'ta-IN': `${name} ${where}, ${steps} தூரத்தில் உள்ளது.`,
            'te-IN': `${name} ${where}, ${steps} దూరంలో ఉంది.`,
            'bn-IN': `${name} ${where}, ${steps} দূরে আছে.`,
            'kn-IN': `${name} ${where}, ${steps} ದೂರದಲ್ಲಿದೆ.`,
            'ml-IN': `${name} ${where}, ${steps} അകലെ ഉണ്ട്.`,
            'pa-IN': `${name} ${where}, ${steps} ਦੂਰ ਹੈ.`,
            'en-IN': `${name} is ${where}, ${steps} away.`,
          }
        : {
            'hi-IN': `${name} ${where} hai.`,
            'gu-IN': `${name} ${where} che.`,
            'mr-IN': `${name} ${where} आहे.`,
            'ta-IN': `${name} ${where} உள்ளது.`,
            'te-IN': `${name} ${where} ఉంది.`,
            'bn-IN': `${name} ${where} আছে.`,
            'kn-IN': `${name} ${where} ಇದೆ.`,
            'ml-IN': `${name} ${where} ഉണ്ട്.`,
            'pa-IN': `${name} ${where} ਹੈ.`,
            'en-IN': `${name} is ${where}.`,
          };
      return finalize(t[language]);
    }
    const ago = timeAgoPhrase(now - recall.ageMs, now, language);
    const t: PerLang<string> = steps
      ? {
          'hi-IN': `${name} ${ago} ${where} tha, ${steps} par.`,
          'gu-IN': `${name} ${ago} ${where} hatu, ${steps} par.`,
          'mr-IN': `${name} ${ago} ${where} होते, ${steps} अंतरावर.`,
          'ta-IN': `${name} ${ago} ${where} இருந்தது, ${steps} தூரத்தில்.`,
          'te-IN': `${name} ${ago} ${where} ఉంది, ${steps} దూరంలో.`,
          'bn-IN': `${name} ${ago} ${where} ছিল, ${steps} দূরে.`,
          'kn-IN': `${name} ${ago} ${where} ಇತ್ತು, ${steps} ದೂರದಲ್ಲಿ.`,
          'ml-IN': `${name} ${ago} ${where} ഉണ്ടായിരുന്നു, ${steps} അകലെ.`,
          'pa-IN': `${name} ${ago} ${where} ਸੀ, ${steps} ਦੂਰ.`,
          'en-IN': `${name} was ${where} ${ago}, ${steps} away.`,
        }
      : {
          'hi-IN': `${name} ${ago} ${where} tha.`,
          'gu-IN': `${name} ${ago} ${where} hatu.`,
          'mr-IN': `${name} ${ago} ${where} होते.`,
          'ta-IN': `${name} ${ago} ${where} இருந்தது.`,
          'te-IN': `${name} ${ago} ${where} ఉంది.`,
          'bn-IN': `${name} ${ago} ${where} ছিল.`,
          'kn-IN': `${name} ${ago} ${where} ಇತ್ತು.`,
          'ml-IN': `${name} ${ago} ${where} ഉണ്ടായിരുന്നു.`,
          'pa-IN': `${name} ${ago} ${where} ਸੀ.`,
          'en-IN': `${name} was ${where} ${ago}.`,
        };
    return finalize(t[language]);
  }

  if (recall.source === 'L2' || recall.direction !== null) {
    const direction = recall.direction ?? 'ahead';
    const where = directionPhrase(direction, language);
    const ago = timeAgoPhrase(recall.seenAt, now, language);
    const t: PerLang<string> = {
      'hi-IN': `${name} isi jagah ${where} tha, ${ago}.`,
      'gu-IN': `${name} aa j jagya par ${where} hatu, ${ago}.`,
      'mr-IN': `${name} याच जागी ${where} होते, ${ago}.`,
      'ta-IN': `${name} இதே இடத்தில் ${where} இருந்தது, ${ago}.`,
      'te-IN': `${name} ఇదే చోట ${where} ఉంది, ${ago}.`,
      'bn-IN': `${name} এই জায়গাতেই ${where} ছিল, ${ago}.`,
      'kn-IN': `${name} ಇದೇ ಜಾಗದಲ್ಲಿ ${where} ಇತ್ತು, ${ago}.`,
      'ml-IN': `${name} ഇവിടെ തന്നെ ${where} ഉണ്ടായിരുന്നു, ${ago}.`,
      'pa-IN': `${name} ਇਸੇ ਥਾਂ ${where} ਸੀ, ${ago}.`,
      'en-IN': `${name} was here, ${where}, ${ago}.`,
    };
    return finalize(t[language]);
  }

  const ago = timeAgoPhrase(recall.seenAt, now, language);
  const where = wherePhrase(recall.placeName, recall.roomType, language);
  const w = where ?? '';
  const t: PerLang<string> = where
    ? {
        'hi-IN': `${name} ${where} mein tha, ${ago}.`,
        'gu-IN': `${name} ${where} ma hatu, ${ago}.`,
        'mr-IN': `${name} ${w} होते, ${ago}.`,
        'ta-IN': `${name} ${w} இருந்தது, ${ago}.`,
        'te-IN': `${name} ${w} ఉంది, ${ago}.`,
        'bn-IN': `${name} ${w} ছিল, ${ago}.`,
        'kn-IN': `${name} ${w} ಇತ್ತು, ${ago}.`,
        'ml-IN': `${name} ${w} ഉണ്ടായിരുന്നു, ${ago}.`,
        'pa-IN': `${name} ${w} ਸੀ, ${ago}.`,
        'en-IN': `${name} was in ${where}, ${ago}.`,
      }
    : {
        'hi-IN': `${name} aakhri baar ${ago} dikha tha.`,
        'gu-IN': `${name} chhelle ${ago} dekhayu hatu.`,
        'mr-IN': `${name} शेवटचे ${ago} दिसले होते.`,
        'ta-IN': `${name} கடைசியாக ${ago} தெரிந்தது.`,
        'te-IN': `${name} చివరిసారి ${ago} కనిపించింది.`,
        'bn-IN': `${name} শেষবার ${ago} দেখা গিয়েছিল.`,
        'kn-IN': `${name} ಕೊನೆಯದಾಗಿ ${ago} ಕಂಡಿತ್ತು.`,
        'ml-IN': `${name} അവസാനം ${ago} കണ്ടിരുന്നു.`,
        'pa-IN': `${name} ਆਖ਼ਰੀ ਵਾਰ ${ago} ਦਿਸਿਆ ਸੀ.`,
        'en-IN': `${name} was last seen ${ago}.`,
      };
  return finalize(t[language]);
}

export function composeNotRemembered(name: string, language: Lang): string {
  const t: PerLang<string> = {
    'hi-IN': `${name} abhi nahi dikh raha, yaad bhi nahi hai.`,
    'gu-IN': `${name} haju nathi dekhatu, yaad pan nathi.`,
    'mr-IN': `${name} आत्ता दिसत नाही, आठवतही नाही.`,
    'ta-IN': `${name} இப்போது தெரியவில்லை, நினைவிலும் இல்லை.`,
    'te-IN': `${name} ఇప్పుడు కనిపించడం లేదు, గుర్తు కూడా లేదు.`,
    'bn-IN': `${name} এখন দেখা যাচ্ছে না, মনেও নেই.`,
    'kn-IN': `${name} ಈಗ ಕಾಣಿಸುತ್ತಿಲ್ಲ, ನೆನಪೂ ಇಲ್ಲ.`,
    'ml-IN': `${name} ഇപ്പോൾ കാണുന്നില്ല, ഓർമ്മയുമില്ല.`,
    'pa-IN': `${name} ਹੁਣ ਨਹੀਂ ਦਿਸਦਾ, ਯਾਦ ਵੀ ਨਹੀਂ.`,
    'en-IN': `I can't see the ${name}, and I don't remember it.`,
  };
  return finalize(t[language]);
}

// ───────────────────────────── teach / name / forget ─────────────────────────────

export function composeTeachDone(name: string, language: Lang): string {
  const t: PerLang<string> = {
    'hi-IN': `Theek hai, yeh aapka ${name} hai, yaad rakh liya.`,
    'gu-IN': `Saru, aa tamaru ${name} che, yaad rakhyu.`,
    'mr-IN': `ठीक आहे, हे तुमचे ${name} आहे, लक्षात ठेवले.`,
    'ta-IN': `சரி, இது உங்கள் ${name}, நினைவில் வைத்துக்கொண்டேன்.`,
    'te-IN': `సరే, ఇది మీ ${name}, గుర్తుపెట్టుకున్నాను.`,
    'bn-IN': `ঠিক আছে, এটা আপনার ${name}, মনে রাখলাম.`,
    'kn-IN': `ಸರಿ, ಇದು ನಿಮ್ಮ ${name}, ನೆನಪಿಟ್ಟುಕೊಂಡೆ.`,
    'ml-IN': `ശരി, ഇത് നിങ്ങളുടെ ${name} ആണ്, ഓർത്തുവെച്ചു.`,
    'pa-IN': `ਠੀਕ ਹੈ, ਇਹ ਤੁਹਾਡਾ ${name} ਹੈ, ਯਾਦ ਰੱਖ ਲਿਆ.`,
    'en-IN': `Got it, this is your ${name}. I'll remember.`,
  };
  return finalize(t[language]);
}

export function composeTeachNothing(language: Lang): string {
  const t: PerLang<string> = {
    'hi-IN': 'Kuch saaf nahi dikha. Cheez camera ke saamne paas rakhiye.',
    'gu-IN': 'Kai spasht nathi dekhatu. Vastu camera ni saame najik rakho.',
    'mr-IN': 'काही स्पष्ट दिसत नाही. वस्तू कॅमेऱ्यासमोर जवळ धरा.',
    'ta-IN': 'எதுவும் தெளிவாகத் தெரியவில்லை. பொருளை கேமரா முன் அருகில் காட்டுங்கள்.',
    'te-IN': 'ఏదీ స్పష్టంగా కనిపించడం లేదు. వస్తువును కెమెరా ముందు దగ్గరగా పట్టుకోండి.',
    'bn-IN': 'কিছু পরিষ্কার দেখা যাচ্ছে না. জিনিসটা ক্যামেরার সামনে কাছে ধরুন.',
    'kn-IN': 'ಏನೂ ಸ್ಪಷ್ಟವಾಗಿ ಕಾಣುತ್ತಿಲ್ಲ. ವಸ್ತುವನ್ನು ಕ್ಯಾಮೆರಾ ಮುಂದೆ ಹತ್ತಿರ ಹಿಡಿಯಿರಿ.',
    'ml-IN': 'ഒന്നും വ്യക്തമായി കാണുന്നില്ല. സാധനം ക്യാമറയുടെ മുന്നിൽ അടുത്ത് പിടിക്കൂ.',
    'pa-IN': 'ਕੁਝ ਸਾਫ਼ ਨਹੀਂ ਦਿਸਦਾ. ਚੀਜ਼ ਕੈਮਰੇ ਦੇ ਸਾਹਮਣੇ ਨੇੜੇ ਫੜੋ.',
    'en-IN': 'Nothing clear in view. Hold it close in front of the camera.',
  };
  return finalize(t[language]);
}

export function composeNamePlaceDone(name: string, language: Lang): string {
  const t: PerLang<string> = {
    'hi-IN': `Theek hai, is jagah ko ${name} naam se yaad rakha.`,
    'gu-IN': `Saru, aa jagya ne ${name} naam thi yaad rakhi.`,
    'mr-IN': `ठीक आहे, ही जागा ${name} म्हणून लक्षात ठेवली.`,
    'ta-IN': `சரி, இந்த இடத்தை ${name} என்று நினைவில் வைத்தேன்.`,
    'te-IN': `సరే, ఈ ప్రదేశాన్ని ${name} అని గుర్తుపెట్టుకున్నాను.`,
    'bn-IN': `ঠিক আছে, এই জায়গাটা ${name} নামে মনে রাখলাম.`,
    'kn-IN': `ಸರಿ, ಈ ಜಾಗವನ್ನು ${name} ಎಂದು ನೆನಪಿಟ್ಟುಕೊಂಡೆ.`,
    'ml-IN': `ശരി, ഈ സ്ഥലം ${name} എന്ന പേരിൽ ഓർത്തുവെച്ചു.`,
    'pa-IN': `ਠੀਕ ਹੈ, ਇਸ ਥਾਂ ਨੂੰ ${name} ਨਾਂ ਨਾਲ ਯਾਦ ਰੱਖਿਆ.`,
    'en-IN': `Okay, I'll remember this place as ${name}.`,
  };
  return finalize(t[language]);
}

export function composeWritesBlocked(language: Lang): string {
  const t: PerLang<string> = {
    'hi-IN': 'Parda laga hai, abhi kuch naya yaad nahi hoga.',
    'gu-IN': 'Parda lagelo che, haju kai navu yaad nahi rahe.',
    'mr-IN': 'पडदा लावलेला आहे, आत्ता काही नवीन लक्षात ठेवणार नाही.',
    'ta-IN': 'திரை போடப்பட்டுள்ளது, இப்போது புதிதாக எதையும் நினைவில் வைக்க முடியாது.',
    'te-IN': 'పరదా వేసి ఉంది, ఇప్పుడు కొత్తగా ఏదీ గుర్తుపెట్టుకోలేను.',
    'bn-IN': 'পর্দা দেওয়া আছে, এখন নতুন কিছু মনে রাখতে পারব না.',
    'kn-IN': 'ಪರದೆ ಹಾಕಿದೆ, ಈಗ ಹೊಸದನ್ನು ನೆನಪಿಡಲು ಆಗುವುದಿಲ್ಲ.',
    'ml-IN': 'മറ ഇട്ടിരിക്കുന്നു, ഇപ്പോൾ പുതിയതൊന്നും ഓർത്തുവെക്കാനാവില്ല.',
    'pa-IN': 'ਪਰਦਾ ਲੱਗਾ ਹੈ, ਹੁਣ ਕੁਝ ਨਵਾਂ ਯਾਦ ਨਹੀਂ ਰੱਖ ਸਕਦੀ.',
    'en-IN': 'Privacy curtain is on, I cannot remember anything new.',
  };
  return finalize(t[language]);
}

export function composeForgetConfirm(placeName: string | null, language: Lang): string {
  const t: PerLang<string> = placeName
    ? {
        'hi-IN': `${placeName} ki saari yaadein mita doon? Haan ya na boliye.`,
        'gu-IN': `${placeName} ni badhi yaado bhuli jau? Ha ke na kaho.`,
        'mr-IN': `${placeName} च्या सगळ्या आठवणी पुसू का? हो किंवा नाही सांगा.`,
        'ta-IN': `${placeName} பற்றிய எல்லா நினைவுகளையும் அழிக்கவா? ஆம் அல்லது இல்லை சொல்லுங்கள்.`,
        'te-IN': `${placeName} గురించి అన్ని జ్ఞాపకాలు చెరిపేయనా? అవును లేదా కాదు చెప్పండి.`,
        'bn-IN': `${placeName}-এর সব স্মৃতি মুছে দেব? হ্যাঁ বা না বলুন.`,
        'kn-IN': `${placeName} ಬಗ್ಗೆ ಎಲ್ಲಾ ನೆನಪುಗಳನ್ನು ಅಳಿಸಲೇ? ಹೌದು ಅಥವಾ ಇಲ್ಲ ಎನ್ನಿ.`,
        'ml-IN': `${placeName} സംബന്ധിച്ച എല്ലാ ഓർമ്മകളും മായ്ക്കട്ടെ? അതെ അല്ലെങ്കിൽ ഇല്ല എന്ന് പറയൂ.`,
        'pa-IN': `${placeName} ਦੀਆਂ ਸਾਰੀਆਂ ਯਾਦਾਂ ਮਿਟਾ ਦਿਆਂ? ਹਾਂ ਜਾਂ ਨਾਂਹ ਕਹੋ.`,
        'en-IN': `Forget everything about ${placeName}? Say yes or no.`,
      }
    : {
        'hi-IN': 'Sab yaadein mita doon? Haan ya na boliye.',
        'gu-IN': 'Badhi yaado bhuli jau? Ha ke na kaho.',
        'mr-IN': 'सगळ्या आठवणी पुसू का? हो किंवा नाही सांगा.',
        'ta-IN': 'எல்லா நினைவுகளையும் அழிக்கவா? ஆம் அல்லது இல்லை சொல்லுங்கள்.',
        'te-IN': 'అన్ని జ్ఞాపకాలు చెరిపేయనా? అవును లేదా కాదు చెప్పండి.',
        'bn-IN': 'সব স্মৃতি মুছে দেব? হ্যাঁ বা না বলুন.',
        'kn-IN': 'ಎಲ್ಲಾ ನೆನಪುಗಳನ್ನು ಅಳಿಸಲೇ? ಹೌದು ಅಥವಾ ಇಲ್ಲ ಎನ್ನಿ.',
        'ml-IN': 'എല്ലാ ഓർമ്മകളും മായ്ക്കട്ടെ? അതെ അല്ലെങ്കിൽ ഇല്ല എന്ന് പറയൂ.',
        'pa-IN': 'ਸਾਰੀਆਂ ਯਾਦਾਂ ਮਿਟਾ ਦਿਆਂ? ਹਾਂ ਜਾਂ ਨਾਂਹ ਕਹੋ.',
        'en-IN': 'Forget everything I remember? Say yes or no.',
      };
  return finalize(t[language]);
}

export function composeForgetDone(placeName: string | null, language: Lang): string {
  const t: PerLang<string> = placeName
    ? {
        'hi-IN': `${placeName} ki yaadein mita di.`,
        'gu-IN': `${placeName} ni yaado bhuli gai.`,
        'mr-IN': `${placeName} च्या आठवणी पुसल्या.`,
        'ta-IN': `${placeName} பற்றிய நினைவுகள் அழிக்கப்பட்டன.`,
        'te-IN': `${placeName} జ్ఞాపకాలు చెరిపేశాను.`,
        'bn-IN': `${placeName}-এর স্মৃতি মুছে দিলাম.`,
        'kn-IN': `${placeName} ನೆನಪುಗಳನ್ನು ಅಳಿಸಿದೆ.`,
        'ml-IN': `${placeName} ഓർമ്മകൾ മായ്ച്ചു.`,
        'pa-IN': `${placeName} ਦੀਆਂ ਯਾਦਾਂ ਮਿਟਾ ਦਿੱਤੀਆਂ.`,
        'en-IN': `Forgot everything about ${placeName}.`,
      }
    : {
        'hi-IN': 'Sab bhool gayi, saari yaadein mita di.',
        'gu-IN': 'Badhu bhuli gai, badhi yaado bhusi nakhi.',
        'mr-IN': 'सगळं विसरले, सगळ्या आठवणी पुसल्या.',
        'ta-IN': 'எல்லாவற்றையும் மறந்துவிட்டேன், நினைவுகள் அழிக்கப்பட்டன.',
        'te-IN': 'అన్నీ మర్చిపోయాను, జ్ఞాపకాలన్నీ చెరిపేశాను.',
        'bn-IN': 'সব ভুলে গেছি, সব স্মৃতি মুছে দিয়েছি.',
        'kn-IN': 'ಎಲ್ಲವನ್ನೂ ಮರೆತೆ, ಎಲ್ಲಾ ನೆನಪುಗಳನ್ನು ಅಳಿಸಿದೆ.',
        'ml-IN': 'എല്ലാം മറന്നു, എല്ലാ ഓർമ്മകളും മായ്ച്ചു.',
        'pa-IN': 'ਸਭ ਭੁੱਲ ਗਈ, ਸਾਰੀਆਂ ਯਾਦਾਂ ਮਿਟਾ ਦਿੱਤੀਆਂ.',
        'en-IN': 'Done, I have forgotten everything.',
      };
  return finalize(t[language]);
}

export function composeForgetCancelled(language: Lang): string {
  const t: PerLang<string> = {
    'hi-IN': 'Theek hai, kuch nahi mitaya.',
    'gu-IN': 'Saru, kai bhusyu nathi.',
    'mr-IN': 'ठीक आहे, काहीही पुसले नाही.',
    'ta-IN': 'சரி, எதுவும் அழிக்கப்படவில்லை.',
    'te-IN': 'సరే, ఏదీ చెరిపేయలేదు.',
    'bn-IN': 'ঠিক আছে, কিছুই মোছা হয়নি.',
    'kn-IN': 'ಸರಿ, ಏನೂ ಅಳಿಸಿಲ್ಲ.',
    'ml-IN': 'ശരി, ഒന്നും മായ്ച്ചിട്ടില്ല.',
    'pa-IN': 'ਠੀਕ ਹੈ, ਕੁਝ ਨਹੀਂ ਮਿਟਾਇਆ.',
    'en-IN': 'Okay, nothing was deleted.',
  };
  return finalize(t[language]);
}

export function composePlaceUnknown(language: Lang): string {
  const t: PerLang<string> = {
    'hi-IN': 'Yeh jagah save nahi hai.',
    'gu-IN': 'Aa jagya save nathi.',
    'mr-IN': 'ही जागा सेव्ह केलेली नाही.',
    'ta-IN': 'இந்த இடம் சேமிக்கப்படவில்லை.',
    'te-IN': 'ఈ ప్రదేశం సేవ్ కాలేదు.',
    'bn-IN': 'এই জায়গাটা সেভ করা নেই.',
    'kn-IN': 'ಈ ಜಾಗ ಸೇವ್ ಆಗಿಲ್ಲ.',
    'ml-IN': 'ഈ സ്ഥലം സേവ് ചെയ്തിട്ടില്ല.',
    'pa-IN': 'ਇਹ ਥਾਂ ਸੇਵ ਨਹੀਂ ਹੈ.',
    'en-IN': 'This place is not saved.',
  };
  return finalize(t[language]);
}

// ───────────────────────────── follow-up ─────────────────────────────

export function composeFollowUp(
  direction: FollowUpDirection,
  found: { label: string; steps: number | null } | null,
  language: Lang,
): string {
  const rel = RELATIVE_TO_SUBJECT[language][direction];
  if (!found) {
    const t: PerLang<string> = {
      'hi-IN': `${rel} kuch nahi dikha.`,
      'gu-IN': `${rel} kai nathi dekhatu.`,
      'mr-IN': `${rel} काही दिसत नाही.`,
      'ta-IN': `${rel} எதுவும் தெரியவில்லை.`,
      'te-IN': `${rel} ఏమీ కనిపించడం లేదు.`,
      'bn-IN': `${rel} কিছু দেখা যাচ্ছে না.`,
      'kn-IN': `${rel} ಏನೂ ಕಾಣಿಸುತ್ತಿಲ್ಲ.`,
      'ml-IN': `${rel} ഒന്നും കാണുന്നില്ല.`,
      'pa-IN': `${rel} ਕੁਝ ਨਹੀਂ ਦਿਸਦਾ.`,
      'en-IN': `Nothing ${rel}.`,
    };
    return finalize(t[language]);
  }
  const name = spokenLabel(found.label, language);
  const steps = stepsPhrase(found.steps, language);
  const tail: PerLang<string> = steps
    ? {
        'hi-IN': `, aapse ${steps}`,
        'gu-IN': `, tamarathi ${steps}`,
        'mr-IN': `, तुमच्यापासून ${steps}`,
        'ta-IN': `, உங்களிடமிருந்து ${steps}`,
        'te-IN': `, మీ నుంచి ${steps}`,
        'bn-IN': `, আপনার থেকে ${steps}`,
        'kn-IN': `, ನಿಮ್ಮಿಂದ ${steps}`,
        'ml-IN': `, നിങ്ങളിൽ നിന്ന് ${steps}`,
        'pa-IN': `, ਤੁਹਾਡੇ ਤੋਂ ${steps}`,
        'en-IN': `, ${steps} from you`,
      }
    : {
        'hi-IN': '',
        'gu-IN': '',
        'mr-IN': '',
        'ta-IN': '',
        'te-IN': '',
        'bn-IN': '',
        'kn-IN': '',
        'ml-IN': '',
        'pa-IN': '',
        'en-IN': '',
      };
  const t: PerLang<string> = {
    'hi-IN': `${rel} ${name} hai${tail['hi-IN']}.`,
    'gu-IN': `${rel} ${name} che${tail['gu-IN']}.`,
    'mr-IN': `${rel} ${name} आहे${tail['mr-IN']}.`,
    'ta-IN': `${rel} ${name} உள்ளது${tail['ta-IN']}.`,
    'te-IN': `${rel} ${name} ఉంది${tail['te-IN']}.`,
    'bn-IN': `${rel} ${name} আছে${tail['bn-IN']}.`,
    'kn-IN': `${rel} ${name} ಇದೆ${tail['kn-IN']}.`,
    'ml-IN': `${rel} ${name} ഉണ്ട്${tail['ml-IN']}.`,
    'pa-IN': `${rel} ${name} ਹੈ${tail['pa-IN']}.`,
    'en-IN': `${capitalize(rel)}, ${name}${tail['en-IN']}.`,
  };
  return finalize(t[language]);
}

export function composeNoFollowUpSubject(language: Lang): string {
  const t: PerLang<string> = {
    'hi-IN': 'Kiske baare mein? Pehle koi cheez poochhiye.',
    'gu-IN': 'Shena vishe? Pehla koi vastu puchho.',
    'mr-IN': 'कशाच्या जवळ? आधी एखाद्या वस्तूबद्दल विचारा.',
    'ta-IN': 'எதன் அருகில்? முதலில் ஒரு பொருளைப் பற்றிக் கேளுங்கள்.',
    'te-IN': 'దేని పక్కన? ముందు ఏదైనా వస్తువు గురించి అడగండి.',
    'bn-IN': 'কীসের পাশে? আগে কোনো জিনিসের কথা জিজ্ঞেস করুন.',
    'kn-IN': 'ಯಾವುದರ ಹತ್ತಿರ? ಮೊದಲು ಒಂದು ವಸ್ತುವಿನ ಬಗ್ಗೆ ಕೇಳಿ.',
    'ml-IN': 'എന്തിന്റെ അടുത്ത്? ആദ്യം ഒരു സാധനത്തെക്കുറിച്ച് ചോദിക്കൂ.',
    'pa-IN': 'ਕਿਸ ਦੇ ਕੋਲ? ਪਹਿਲਾਂ ਕਿਸੇ ਚੀਜ਼ ਬਾਰੇ ਪੁੱਛੋ.',
    'en-IN': 'Next to what? Please ask about an object first.',
  };
  return finalize(t[language]);
}

// ───────────────────────────── connected memory (v2.1) ─────────────────────────────

/** "sofa ke paas" / "sofa ni paase" / "next to the sofa"; '' for languages without it. */
export function composeNearPhrase(
  anchorName: string,
  relation: RelationKind,
  language: Lang,
): string {
  if (language !== 'hi-IN' && language !== 'gu-IN' && language !== 'en-IN') return '';
  const t: RomanPerLang<Record<RelationKind, string>> = {
    'hi-IN': {
      on: `${anchorName} ke upar`,
      'next-to': `${anchorName} ke paas`,
      'left-of': `${anchorName} ke baayein`,
      'right-of': `${anchorName} ke daayein`,
    },
    'gu-IN': {
      on: `${anchorName} upar`,
      'next-to': `${anchorName} ni paase`,
      'left-of': `${anchorName} ni dabi baju`,
      'right-of': `${anchorName} ni jamni baju`,
    },
    'en-IN': {
      on: `on the ${anchorName}`,
      'next-to': `next to the ${anchorName}`,
      'left-of': `left of the ${anchorName}`,
      'right-of': `right of the ${anchorName}`,
    },
  };
  return t[language][relation];
}

/**
 * Adds where an object is relative to an anchor ("Woh sofa ke paas tha.") to a find answer,
 * within the 20-word limit. `near` comes from composeNearPhrase; '' leaves `text` unchanged.
 */
export function withNear(text: string, near: string, past: boolean, language: Lang): string {
  if (near === '' || text === '') return text;
  const r = roman(language);
  const t: RomanPerLang<string> = past
    ? { 'hi-IN': `Woh ${near} tha.`, 'gu-IN': `Te ${near} hatu.`, 'en-IN': `It was ${near}.` }
    : { 'hi-IN': `Woh ${near} hai.`, 'gu-IN': `Te ${near} che.`, 'en-IN': `It is ${near}.` };
  const combined = `${text} ${t[r]}`;
  return countWords(combined) <= 20 ? finalize(combined) : text;
}

/** One remembered thing for the spoken summary: its name and where, already localized. */
export interface MemorySummaryItem {
  name: string;
  where: string;
}

/** "kya yaad hai?" → "Mujhe yaad hai: chashma table ke upar, bottle aapke daayein." */
export function composeMemorySummary(items: readonly MemorySummaryItem[], language: Lang): string {
  const r = roman(language);
  if (items.length === 0) {
    const none: RomanPerLang<string> = {
      'hi-IN': 'Abhi mujhe kuch yaad nahi hai.',
      'gu-IN': 'Atyare mane kai yaad nathi.',
      'en-IN': 'I do not remember anything yet.',
    };
    return finalize(none[r]);
  }
  const lead: RomanPerLang<string> = {
    'hi-IN': 'Mujhe yaad hai:',
    'gu-IN': 'Mane yaad che:',
    'en-IN': 'I remember:',
  };
  const parts: string[] = [];
  for (const item of items.slice(0, 4)) {
    const part = item.where === '' ? item.name : `${item.name} ${item.where}`;
    const next = `${lead[r]} ${[...parts, part].join(', ')}.`;
    if (countWords(next) > 20) break;
    parts.push(part);
  }
  return finalize(`${lead[r]} ${parts.join(', ')}.`);
}
