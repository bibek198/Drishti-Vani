/**
 * Native-script → Roman normalisation for speech transcripts.
 *
 * Chrome's `hi-IN` / `gu-IN` recognisers return Devanagari / Gujarati script, including
 * English words written phonetically ("बॉटल", "व्हाट"). The intent router and acoustic gate
 * work on Romanised Hinglish / Gujlish, so transcripts are normalised here first:
 *   1. whole-word dictionary for common English loanwords and query words;
 *   2. a compact phonetic transliteration (Hunterian-style, single "a" for ā) with
 *      word-final schwa deletion, so "क्या" → "kya", "कहां" → "kahan", "बोतल" → "botal".
 * Every other Indic script (Gujarati, Bengali, Gurmukhi, Tamil, Telugu, Kannada, Malayalam)
 * is mapped onto the parallel Devanagari layout first: the Unicode blocks share the ISCII
 * arrangement, 0x80 apart. The result is a rough phonetic Roman form, good enough for the
 * intent lexicon and for an English voice reading a native-script reply as a last resort.
 */

const DEVANAGARI_START = 0x0900;
const GUJARATI_START = 0x0a80;
const GUJARATI_END = 0x0aff;
const BLOCK_OFFSET = GUJARATI_START - DEVANAGARI_START;

/** First and last code point of the Indic blocks handled here (Devanagari … Malayalam). */
const INDIC_START = 0x0900;
const INDIC_END = 0x0d7f;
const BLOCK_SIZE = 0x80;

const INDIC_WORD = /[ऀ-ൿ]+/gu;

/** Letters that have no slot in the shared layout, written as Devanagari equivalents. */
const SPECIAL_LETTERS: Readonly<Record<string, string>> = {
  // Malayalam chillu letters: a dead consonant (consonant + virama)
  ൺ: 'ण्',
  ൻ: 'न्',
  ർ: 'र्',
  ൽ: 'ल्',
  ൾ: 'ळ्',
  ൿ: 'क्',
  ൎ: 'र्',
  // Bengali khanda ta
  ৎ: 'त्',
  // Gurmukhi tippi (nasal) and addak (gemination, dropped)
  'ੰ': 'ं',
  'ੱ': '',
};

/** Loanwords and query words as Chrome usually spells them (after Gujarati → Devanagari). */
const WORD_MAP: Readonly<Record<string, string>> = {
  // English query words
  व्हाट: 'what',
  वॉट: 'what',
  व्हेयर: 'where',
  वेयर: 'where',
  इज: 'is',
  इज़: 'is',
  द: 'the',
  दिस: 'this',
  इन: 'in',
  ऑफ: 'off',
  ऑफ़: 'off',
  ऑन: 'on',
  मी: 'me',
  माय: 'my',
  फ्रंट: 'front',
  क्लियर: 'clear',
  पाथ: 'path',
  रीड: 'read',
  फाइंड: 'find',
  // Objects
  बॉटल: 'bottle',
  बोतल: 'bottle',
  चेयर: 'chair',
  फोन: 'phone',
  फ़ोन: 'phone',
  मोबाइल: 'mobile',
  कप: 'cup',
  बैग: 'bag',
  लैपटॉप: 'laptop',
  टेबल: 'table',
  सोफा: 'sofa',
  कार: 'car',
  बस: 'bus',
  ट्रक: 'truck',
  बाइक: 'bike',
  साइकिल: 'cycle',
  साइकल: 'cycle',
  // Inspection / commands
  नोट: 'note',
  मेडिसिन: 'medicine',
  कैमरा: 'camera',
  प्राइवेसी: 'privacy',
  // Gujarati words whose generic transliteration is ambiguous
  શું: 'shu',
  શુ: 'shu',
  // Common English loanwords as the other recognisers spell them
  போன்: 'phone',
  ஃபோன்: 'phone',
  பாட்டில்: 'bottle',
  கேமரா: 'camera',
  ఫోన్: 'phone',
  బాటిల్: 'bottle',
  కెమెరా: 'camera',
  ফোন: 'phone',
  বোতল: 'bottle',
  ক্যামেরা: 'camera',
  ಫೋನ್: 'phone',
  ಬಾಟಲ್: 'bottle',
  ಕ್ಯಾಮೆರಾ: 'camera',
  ഫോൺ: 'phone',
  ബോട്ടിൽ: 'bottle',
  ക്യാമറ: 'camera',
  ਫ਼ੋਨ: 'phone',
  ਫੋਨ: 'phone',
  ਬੋਤਲ: 'bottle',
  ਕੈਮਰਾ: 'camera',
};

// Independent vowels
const VOWELS: Readonly<Record<string, string>> = {
  अ: 'a',
  आ: 'a',
  इ: 'i',
  ई: 'i',
  उ: 'u',
  ऊ: 'u',
  ऋ: 'ri',
  ए: 'e',
  ऐ: 'ai',
  ओ: 'o',
  औ: 'au',
  ऑ: 'o',
  ऍ: 'e',
  ऎ: 'e', // short e/o: Tamil, Telugu, Kannada, Malayalam
  ऒ: 'o',
};

// Dependent vowel signs (matras)
const MATRAS: Readonly<Record<string, string>> = {
  'ा': 'a',
  'ि': 'i',
  'ी': 'i',
  'ु': 'u',
  'ू': 'u',
  'ृ': 'ri',
  'े': 'e',
  'ै': 'ai',
  'ो': 'o',
  'ौ': 'au',
  'ॉ': 'o',
  'ॅ': 'e',
  'ॆ': 'e',
  'ॊ': 'o',
};

const CONSONANTS: Readonly<Record<string, string>> = {
  क: 'k',
  ख: 'kh',
  ग: 'g',
  घ: 'gh',
  ङ: 'n',
  च: 'ch',
  छ: 'chh',
  ज: 'j',
  झ: 'jh',
  ञ: 'n',
  ट: 't',
  ठ: 'th',
  ड: 'd',
  ढ: 'dh',
  ण: 'n',
  त: 't',
  थ: 'th',
  द: 'd',
  ध: 'dh',
  न: 'n',
  प: 'p',
  फ: 'f', // modern Hindi/Gujarati pronunciation ("saaf", "phone")
  ब: 'b',
  भ: 'bh',
  म: 'm',
  य: 'y',
  र: 'r',
  ल: 'l',
  ळ: 'l',
  व: 'v',
  श: 'sh',
  ष: 'sh',
  स: 's',
  ह: 'h',
  ऩ: 'n', // Tamil ன
  ऱ: 'r', // Tamil ற, Malayalam റ
  ऴ: 'zh', // Tamil ழ, Malayalam ഴ
};

// Nukta forms (precomposed or base + U+093C)
const NUKTA_CONSONANTS: Readonly<Record<string, string>> = {
  क: 'q',
  ख: 'kh',
  ग: 'g',
  ज: 'z',
  ड: 'r',
  ढ: 'rh',
  फ: 'f',
  य: 'y',
};
const PRECOMPOSED_NUKTA: Readonly<Record<string, string>> = {
  क़: 'q',
  ख़: 'kh',
  ग़: 'g',
  ज़: 'z',
  ड़: 'r',
  ढ़: 'rh',
  फ़: 'f',
  य़: 'y',
};

const VIRAMA = '्';
const NUKTA = '़';
const ANUSVARA = 'ं';
const CANDRABINDU = 'ँ';
const VISARGA = 'ः';

const DIGITS = '०१२३४५६७८९';

/** Maps Gujarati code points onto the parallel Devanagari layout. */
export function gujaratiToDevanagari(text: string): string {
  let out = '';
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    out +=
      cp >= GUJARATI_START && cp <= GUJARATI_END ? String.fromCodePoint(cp - BLOCK_OFFSET) : ch;
  }
  return out;
}

/**
 * Maps any supported Indic script onto Devanagari code points (Devanagari passes through).
 * Unmappable signs are dropped later by the transliterator.
 */
export function indicToDevanagari(text: string): string {
  let out = '';
  for (const ch of text) {
    const special = SPECIAL_LETTERS[ch];
    if (special !== undefined) {
      out += special;
      continue;
    }
    const cp = ch.codePointAt(0) ?? 0;
    if (cp > DEVANAGARI_START + BLOCK_SIZE - 1 && cp >= INDIC_START && cp <= INDIC_END) {
      out += String.fromCodePoint(DEVANAGARI_START + ((cp - INDIC_START) % BLOCK_SIZE));
    } else {
      out += ch;
    }
  }
  return out;
}

/** Transliterates one Devanagari word to Roman with word-final schwa deletion. */
function transliterateWord(word: string): string {
  const chars = Array.from(word); // code points (Indic letters are single BMP units)
  let out = '';
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i] ?? '';
    const next = chars[i + 1];

    if (VOWELS[ch] !== undefined) {
      out += VOWELS[ch];
      continue;
    }
    const digit = DIGITS.indexOf(ch);
    if (digit >= 0) {
      out += String(digit);
      continue;
    }
    if (ch === ANUSVARA || ch === CANDRABINDU) {
      out += 'n';
      continue;
    }
    if (ch === VISARGA) {
      out += 'h';
      continue;
    }

    let consonant: string | undefined = PRECOMPOSED_NUKTA[ch] ?? CONSONANTS[ch];
    let lookahead = next;
    let consumed = 0;
    if (consonant !== undefined && next === NUKTA) {
      consonant = NUKTA_CONSONANTS[ch] ?? consonant;
      lookahead = chars[i + 2];
      consumed = 1;
    }
    if (consonant === undefined) continue; // unknown sign: drop

    out += consonant;
    i += consumed;
    if (lookahead === VIRAMA) {
      i += 1; // conjunct: no vowel
    } else if (lookahead !== undefined && MATRAS[lookahead] !== undefined) {
      out += MATRAS[lookahead] ?? '';
      i += 1;
    } else {
      const isLast = i + 1 >= chars.length;
      if (!isLast) out += 'a'; // inherent vowel (dropped at word end)
    }
  }
  return out;
}

/** True if the text contains letters of any supported Indic script. */
export function hasIndicScript(text: string): boolean {
  return /[ऀ-ൿ]/u.test(text);
}

/**
 * Converts every Indic-script word in `text` to Roman; Latin text is untouched.
 * The output is lowercase-friendly ASCII suitable for the Roman intent lexicon.
 */
export function romanizeIndic(text: string): string {
  if (!hasIndicScript(text)) return text;
  return text.replace(INDIC_WORD, (word) => {
    const deva = indicToDevanagari(word);
    const mapped = WORD_MAP[word] ?? WORD_MAP[deva];
    return mapped ?? transliterateWord(deva);
  });
}
