import type { LanguageTag } from '../../contracts';
import type { SensitiveFinding } from './sensitiveText';

/**
 * Spoken privacy phrases. Written for hi / gu / en only; any other LanguageTag falls back to
 * en-IN, so this table keeps compiling when LanguageTag grows. Every reply is ≤ 20 words
 * except PRIVACY_NOTICE_SPOKEN, which only plays when the user asks for the full notice.
 */
export type Phrase = Partial<Record<LanguageTag, string>> & { 'en-IN': string };

export function pickPhrase(phrase: Phrase, language: LanguageTag): string {
  return phrase[language] ?? phrase['en-IN'];
}

export const PRIVACY_PHRASES = {
  CONSENT_PROMPT: {
    'hi-IN':
      'Cloud se padhne ke liye anumati chahiye. Chehre chhupakar ek photo aur sawaal jaayega, kuch save nahi. Haan bolein?',
    'gu-IN':
      'Cloud thi vanchva mate parvangi joie. Chehra chhupavi ek photo ane prashna jashe, kai save nahi. Haa bolo?',
    'en-IN':
      'Cloud reading needs your permission. One face-blurred photo and your question are sent, nothing stored. Say yes?',
  },
  CONSENT_GRANTED: {
    'hi-IN': 'Dhanyavaad. Cloud reading chalu hai. Ab apna sawaal dobara poochhiye.',
    'gu-IN': 'Aabhar. Cloud reading chalu che. Have tamaro prashna fari puchho.',
    'en-IN': 'Thank you. Cloud reading is on. Please ask your question again.',
  },
  CONSENT_DECLINED: {
    'hi-IN': 'Theek hai, cloud reading band rahegi. Photo phone se bahar nahi jaayegi.',
    'gu-IN': 'Saru, cloud reading bandh raheshe. Photo phone bahar nahi jay.',
    'en-IN': 'Okay, cloud reading stays off. No photo leaves your phone.',
  },
  CONSENT_WITHDRAWN: {
    'hi-IN': 'Cloud reading band kar di. Ab koi photo phone se bahar nahi jaayegi.',
    'gu-IN': 'Cloud reading bandh kari. Have koi photo phone bahar nahi jay.',
    'en-IN': 'Cloud reading is off. No photo will leave your phone now.',
  },
  ALREADY_OFF: {
    'hi-IN': 'Cloud reading pehle se band hai.',
    'gu-IN': 'Cloud reading pehla thi bandh che.',
    'en-IN': 'Cloud reading is already off.',
  },
  ALREADY_ON: {
    'hi-IN': 'Cloud reading pehle se chalu hai.',
    'gu-IN': 'Cloud reading pehla thi chalu che.',
    'en-IN': 'Cloud reading is already on.',
  },
  FACE_CHECK_UNAVAILABLE: {
    'hi-IN':
      'Chehra chhupane wala model load nahi hua, isliye photo nahi bheji. Thodi der baad koshish karein.',
    'gu-IN':
      'Chehra chhupavvanu model load na thayu, etle photo na mokli. Thodi var pachhi try karo.',
    'en-IN': 'The face privacy check did not load, so no photo was sent. Please try again shortly.',
  },
  DOCUMENT_CHECK_UNAVAILABLE: {
    'hi-IN': 'Document ki privacy jaanch nahi ho payi, isliye photo nahi bheji.',
    'gu-IN': 'Document ni privacy tapas na thai, etle photo na mokli.',
    'en-IN': 'Could not check the document for ID numbers, so no photo was sent.',
  },
  NOT_SENT_SUFFIX: {
    'hi-IN': 'Yeh cloud par nahi bheja gaya.',
    'gu-IN': 'Aa cloud par nathi mokalyu.',
    'en-IN': 'Not sent to the cloud.',
  },
  NOTICE_SHORT: {
    'hi-IN':
      'Pehchaan phone par hoti hai. Sirf padhne par chehre chhupi ek photo cloud jaati hai, kuch save nahi.',
    'gu-IN':
      'Olakh phone par thay che. Fakt vanchva mate chehra chhupavi ek photo cloud jay che, kai save nahi.',
    'en-IN':
      'Detection stays on your phone. Only for reading, one face-blurred photo goes to the cloud; nothing is stored.',
  },
} as const satisfies Record<string, Phrase>;

/**
 * The full notice, read aloud from the consent card. Each line is ≤ 20 words because the
 * audio mutex caps every utterance; the card speaks them one after another.
 */
export const PRIVACY_NOTICE_LINES: Partial<Record<LanguageTag, readonly string[]>> & {
  'en-IN': readonly string[];
} = {
  'hi-IN': [
    'Drishti Vani privacy suchna. Camera, raasta aur cheezon ki pehchaan phone par hi hoti hai.',
    'Jab aap kuch padhne ko kehte hain, tabhi ek photo aur aapka sawaal cloud par jaata hai.',
    'Photo bhejne se pehle chehre chhupa diye jaate hain. Cloud par kuch save nahi hota.',
    'Aadhaar, PAN aur bank card phone par hi padhe jaate hain, kabhi bheje nahi jaate.',
    'Yaadein sirf phone par, encrypted rehti hain. Sab mitane ke liye boliye: Drishti, sab bhool jao.',
    'Cloud band karne ke liye boliye: cloud band karo. Anumati dene ke liye haan boliye.',
  ],
  'gu-IN': [
    'Drishti Vani privacy suchna. Camera, rasto ane vastuo ni olakh phone par j thay che.',
    'Tame kai vanchva kaho tyare j ek photo ane tamaro prashna cloud par jay che.',
    'Mokalta pehla chehra chhupavi devay che. Cloud par kai save thatu nathi.',
    'Aadhaar, PAN ane bank card phone par j vanchay che, kyarey mokalata nathi.',
    'Yaado phone par j, encrypted rahe che. Badhu bhusva bolo: Drishti, sab bhool jao.',
    'Cloud bandh karva bolo: cloud band karo. Parvangi aapva haa bolo.',
  ],
  'en-IN': [
    'Drishti Vani privacy notice. Camera, path and object detection run on your phone.',
    'Only when you ask to read something, one photo and your question go to the cloud.',
    'Faces are blurred before the photo is sent. Nothing is stored in the cloud.',
    'Aadhaar, PAN and bank cards are read on the phone and never sent.',
    'Memories stay on your phone, encrypted. To delete everything, say: Drishti, sab bhool jao.',
    'To stop cloud reading, say: cloud band karo. To agree, say yes.',
  ],
};

export function privacyNoticeLines(language: LanguageTag): readonly string[] {
  return PRIVACY_NOTICE_LINES[language] ?? PRIVACY_NOTICE_LINES['en-IN'];
}

export type PrivacyPhraseKey = keyof typeof PRIVACY_PHRASES;

export function privacyPhrase(key: PrivacyPhraseKey, language: LanguageTag): string {
  return pickPhrase(PRIVACY_PHRASES[key], language);
}

/** "1234" → "1 2 3 4" so speech engines read characters, not a number. */
export function spellOut(chars: string): string {
  return chars.split('').join(' ');
}

const DOCUMENT_ANSWER: Record<SensitiveFinding['kind'], { withDigits: Phrase; noDigits: Phrase }> =
  {
    AADHAAR: {
      withDigits: {
        'hi-IN': 'Yeh Aadhaar card hai, number ke aakhri chaar ank {last4} hain.',
        'gu-IN': 'Aa Aadhaar card che, number na chhella chaar ank {last4} che.',
        'en-IN': 'This is an Aadhaar card, the last four digits are {last4}.',
      },
      noDigits: {
        'hi-IN': 'Yeh Aadhaar card lagta hai.',
        'gu-IN': 'Aa Aadhaar card lage che.',
        'en-IN': 'This looks like an Aadhaar card.',
      },
    },
    AADHAAR_VID: {
      withDigits: {
        'hi-IN': 'Yeh Aadhaar VID hai, aakhri chaar ank {last4} hain.',
        'gu-IN': 'Aa Aadhaar VID che, chhella chaar ank {last4} che.',
        'en-IN': 'This is an Aadhaar virtual ID, the last four digits are {last4}.',
      },
      noDigits: {
        'hi-IN': 'Yeh Aadhaar VID lagta hai.',
        'gu-IN': 'Aa Aadhaar VID lage che.',
        'en-IN': 'This looks like an Aadhaar virtual ID.',
      },
    },
    PAN: {
      withDigits: {
        'hi-IN': 'Yeh PAN card hai, number ke aakhri chaar akshar {last4} hain.',
        'gu-IN': 'Aa PAN card che, number na chhella chaar akshar {last4} che.',
        'en-IN': 'This is a PAN card, the last four characters are {last4}.',
      },
      noDigits: {
        'hi-IN': 'Yeh PAN card lagta hai.',
        'gu-IN': 'Aa PAN card lage che.',
        'en-IN': 'This looks like a PAN card.',
      },
    },
    PAYMENT_CARD: {
      withDigits: {
        'hi-IN': 'Yeh bank card hai, aakhri chaar ank {last4} hain.',
        'gu-IN': 'Aa bank card che, chhella chaar ank {last4} che.',
        'en-IN': 'This is a bank card, the last four digits are {last4}.',
      },
      noDigits: {
        'hi-IN': 'Yeh bank card lagta hai.',
        'gu-IN': 'Aa bank card lage che.',
        'en-IN': 'This looks like a bank card.',
      },
    },
    ID_DOCUMENT: {
      withDigits: {
        'hi-IN': 'Yeh sarkari pehchaan patra lagta hai.',
        'gu-IN': 'Aa sarkari olakhpatra lage che.',
        'en-IN': 'This looks like a government ID card.',
      },
      noDigits: {
        'hi-IN': 'Yeh sarkari pehchaan patra lagta hai.',
        'gu-IN': 'Aa sarkari olakhpatra lage che.',
        'en-IN': 'This looks like a government ID card.',
      },
    },
  };

/** Local answer for an ID document: kind, at most the last four characters, "not sent". */
export function composeSensitiveDocumentAnswer(
  finding: SensitiveFinding,
  language: LanguageTag,
): string {
  const entry = DOCUMENT_ANSWER[finding.kind];
  const head = finding.last4
    ? pickPhrase(entry.withDigits, language).replace('{last4}', spellOut(finding.last4))
    : pickPhrase(entry.noDigits, language);
  return `${head} ${privacyPhrase('NOT_SENT_SUFFIX', language)}`;
}
