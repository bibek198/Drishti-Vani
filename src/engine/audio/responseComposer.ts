import { DRISHTI_CONFIG } from '../../config/constants';
import type {
  CloudVLMErrorCode,
  DetectedObjectRecord,
  LanguageTag,
  ProximityTier,
  SpatialSector,
} from '../../contracts';
import { spokenLabel } from '../vision/labels';
import type { RecallResult } from '../vision/spatialBuffer';
import { enforceWordLimit } from './brevity';

/**
 * Vernacular natural-language templates. Every output is a direct answer with no filler and
 * passes through the hard 20-word cap. Romanized Hindi/Gujarati matches the PRD examples;
 * mr, ta, te, bn, kn, ml and pa are in native script because Indic TTS voices read native
 * script far better than ad-hoc Romanization (see LANGUAGE_INFO in ./language.ts).
 *
 * TODO(native-review): every mr/ta/te/bn/kn/ml/pa string in this file was drafted without a
 * native speaker. Lines marked TODO(native-review) are the ones we are least sure of.
 */

type Lang = LanguageTag;
type PerLang<T> = Readonly<Record<Lang, T>>;

const SECTOR_PHRASE: PerLang<Record<SpatialSector, string>> = {
  'hi-IN': { LEFT: 'aapke baayein', CENTER: 'aapke bilkul samne', RIGHT: 'aapke daayein' },
  'gu-IN': { LEFT: 'tamari dabi baju', CENTER: 'saame center ma', RIGHT: 'tamari jamni baju' },
  'mr-IN': { LEFT: 'तुमच्या डावीकडे', CENTER: 'तुमच्या अगदी समोर', RIGHT: 'तुमच्या उजवीकडे' },
  'ta-IN': { LEFT: 'உங்கள் இடது பக்கம்', CENTER: 'உங்கள் நேர் முன்னால்', RIGHT: 'உங்கள் வலது பக்கம்' },
  'te-IN': { LEFT: 'మీ ఎడమ వైపు', CENTER: 'మీ ఎదురుగా', RIGHT: 'మీ కుడి వైపు' },
  'bn-IN': { LEFT: 'আপনার বাঁ দিকে', CENTER: 'আপনার ঠিক সামনে', RIGHT: 'আপনার ডান দিকে' },
  'kn-IN': { LEFT: 'ನಿಮ್ಮ ಎಡಕ್ಕೆ', CENTER: 'ನಿಮ್ಮ ನೇರ ಮುಂದೆ', RIGHT: 'ನಿಮ್ಮ ಬಲಕ್ಕೆ' },
  'ml-IN': {
    LEFT: 'നിങ്ങളുടെ ഇടതുവശത്ത്',
    CENTER: 'നിങ്ങളുടെ നേരെ മുന്നിൽ',
    RIGHT: 'നിങ്ങളുടെ വലതുവശത്ത്',
  },
  'pa-IN': { LEFT: 'ਤੁਹਾਡੇ ਖੱਬੇ', CENTER: 'ਤੁਹਾਡੇ ਬਿਲਕੁਲ ਸਾਹਮਣੇ', RIGHT: 'ਤੁਹਾਡੇ ਸੱਜੇ' },
  'en-IN': { LEFT: 'on your left', CENTER: 'straight ahead', RIGHT: 'on your right' },
};

const SECTOR_SHORT: PerLang<Record<SpatialSector, string>> = {
  'hi-IN': { LEFT: 'baayein', CENTER: 'samne', RIGHT: 'daayein' },
  'gu-IN': { LEFT: 'dabi baju', CENTER: 'saame', RIGHT: 'jamni baju' },
  'mr-IN': { LEFT: 'डावीकडे', CENTER: 'समोर', RIGHT: 'उजवीकडे' },
  'ta-IN': { LEFT: 'இடது பக்கம்', CENTER: 'முன்னால்', RIGHT: 'வலது பக்கம்' },
  'te-IN': { LEFT: 'ఎడమ వైపు', CENTER: 'ముందు', RIGHT: 'కుడి వైపు' },
  'bn-IN': { LEFT: 'বাঁ দিকে', CENTER: 'সামনে', RIGHT: 'ডান দিকে' },
  'kn-IN': { LEFT: 'ಎಡಕ್ಕೆ', CENTER: 'ಮುಂದೆ', RIGHT: 'ಬಲಕ್ಕೆ' },
  'ml-IN': { LEFT: 'ഇടതുവശത്ത്', CENTER: 'മുന്നിൽ', RIGHT: 'വലതുവശത്ത്' },
  'pa-IN': { LEFT: 'ਖੱਬੇ', CENTER: 'ਸਾਹਮਣੇ', RIGHT: 'ਸੱਜੇ' },
  'en-IN': { LEFT: 'left', CENTER: 'ahead', RIGHT: 'right' },
};

const PROXIMITY_PHRASE: PerLang<Record<ProximityTier, string>> = {
  'hi-IN': { CLOSE: 'paas mein', MID: 'thoda aage', FAR: 'door' },
  'gu-IN': { CLOSE: 'najik', MID: 'thodu aagal', FAR: 'dur' },
  'mr-IN': { CLOSE: 'जवळ', MID: 'थोडे पुढे', FAR: 'लांब' },
  'ta-IN': { CLOSE: 'அருகில்', MID: 'கொஞ்சம் தள்ளி', FAR: 'தூரத்தில்' },
  'te-IN': { CLOSE: 'దగ్గరగా', MID: 'కొంచెం దూరంలో', FAR: 'దూరంగా' },
  'bn-IN': { CLOSE: 'খুব কাছে', MID: 'একটু দূরে', FAR: 'অনেক দূরে' },
  'kn-IN': { CLOSE: 'ಹತ್ತಿರ', MID: 'ಸ್ವಲ್ಪ ದೂರ', FAR: 'ದೂರ' },
  'ml-IN': { CLOSE: 'അടുത്ത്', MID: 'കുറച്ച് അകലെ', FAR: 'ദൂരെ' },
  'pa-IN': { CLOSE: 'ਨੇੜੇ', MID: 'ਥੋੜ੍ਹਾ ਅੱਗੇ', FAR: 'ਦੂਰ' },
  'en-IN': { CLOSE: 'very close', MID: 'a few steps away', FAR: 'far away' },
};

/**
 * @deprecated Use `spokenLabel` from vision/labels (the one spoken-name table). Kept as an
 * alias so callers outside this module keep compiling.
 */
export function localizeLabel(label: string, language: Lang): string {
  return spokenLabel(label, language);
}

const capitalize = (s: string): string => (s === '' ? s : s.charAt(0).toUpperCase() + s.slice(1));

/** Final gate on every spoken string: single spaces, capitalized, ≤ 20 words. */
function finalize(text: string): string {
  return capitalize(enforceWordLimit(text.replace(/\s+/gu, ' ').trim()));
}

// ───────────────────────────── FIND_OBJECT ─────────────────────────────

export function composeFindResponse(
  label: string,
  recall: RecallResult | null,
  language: Lang,
): string {
  const name = spokenLabel(label, language);
  if (!recall) {
    const notFound: PerLang<string> = {
      'hi-IN': `${name} nahi dikh raha.`,
      'gu-IN': `${name} nathi dekhatu.`,
      'mr-IN': `${name} दिसत नाही.`,
      'ta-IN': `${name} தெரியவில்லை.`,
      'te-IN': `${name} కనిపించడం లేదు.`,
      'bn-IN': `${name} দেখা যাচ্ছে না.`,
      'kn-IN': `${name} ಕಾಣಿಸುತ್ತಿಲ್ಲ.`,
      'ml-IN': `${name} കാണുന്നില്ല.`,
      'pa-IN': `${name} ਨਹੀਂ ਦਿਸ ਰਿਹਾ.`,
      'en-IN': `I can't see the ${name}.`,
    };
    return finalize(notFound[language]);
  }

  const { sector, proximity } = recall.record.spatial;
  const where = SECTOR_PHRASE[language][sector];
  if (recall.horizon === 'ACTIVE') {
    const near = PROXIMITY_PHRASE[language][proximity];
    const found: PerLang<string> = {
      'hi-IN': `${name} ${where}, ${near} hai.`,
      'gu-IN': `${name} ${where}, ${near} che.`,
      'mr-IN': `${name} ${where}, ${near} आहे.`,
      'ta-IN': `${name} ${where}, ${near} இருக்கிறது.`,
      'te-IN': `${name} ${where}, ${near} ఉంది.`,
      'bn-IN': `${name} ${where}, ${near} আছে.`,
      'kn-IN': `${name} ${where}, ${near} ಇದೆ.`,
      'ml-IN': `${name} ${where}, ${near} ഉണ്ട്.`,
      'pa-IN': `${name} ${where}, ${near} ਹੈ.`,
      'en-IN': `${name} ${where}, ${near}.`,
    };
    return finalize(found[language]);
  }

  const seconds = Math.max(1, Math.round(recall.ageMs / 1000));
  const recalled: PerLang<string> = {
    'hi-IN': `${seconds} second pehle ${name} ${where} tha.`,
    'gu-IN': `${seconds} second pehla ${name} ${where} hatu.`,
    'mr-IN': `${seconds} सेकंदांपूर्वी ${name} ${where} होते.`,
    'ta-IN': `${seconds} வினாடிக்கு முன் ${name} ${where} இருந்தது.`,
    'te-IN': `${seconds} సెకన్ల క్రితం ${name} ${where} ఉంది.`,
    'bn-IN': `${seconds} সেকেন্ড আগে ${name} ${where} ছিল.`,
    'kn-IN': `${seconds} ಸೆಕೆಂಡ್ ಹಿಂದೆ ${name} ${where} ಇತ್ತು.`,
    'ml-IN': `${seconds} സെക്കൻഡ് മുമ്പ് ${name} ${where} ഉണ്ടായിരുന്നു.`,
    'pa-IN': `${seconds} ਸਕਿੰਟ ਪਹਿਲਾਂ ${name} ${where} ਸੀ.`,
    'en-IN': `${name} was ${where} ${seconds} seconds ago.`,
  };
  return finalize(recalled[language]);
}

// ───────────────────────────── SCENE_SUMMARY ─────────────────────────────

const MAX_SCENE_ITEMS = 3;

function proximityRank(p: ProximityTier): number {
  return p === 'CLOSE' ? 0 : p === 'MID' ? 1 : 2;
}

interface SceneGroup {
  label: string;
  count: number;
  /** Distinct sectors in order of first (closest) appearance. */
  sectors: SpatialSector[];
  closest: ProximityTier;
}

/** Closest first, then larger boxes; repeated labels are grouped, not dropped. */
function groupForSpeech(records: readonly DetectedObjectRecord[]): SceneGroup[] {
  const sorted = [...records].sort(
    (a, b) =>
      proximityRank(a.spatial.proximity) - proximityRank(b.spatial.proximity) ||
      b.bbox.areaRatio - a.bbox.areaRatio,
  );
  const groups = new Map<string, SceneGroup>();
  for (const r of sorted) {
    const g = groups.get(r.label);
    if (g) {
      g.count += 1;
      if (!g.sectors.includes(r.spatial.sector)) g.sectors.push(r.spatial.sector);
    } else {
      groups.set(r.label, {
        label: r.label,
        count: 1,
        sectors: [r.spatial.sector],
        closest: r.spatial.proximity,
      });
    }
  }
  return [...groups.values()];
}

const PLURAL_LABELS: PerLang<Readonly<Record<string, string>>> = {
  'hi-IN': { person: 'log' },
  'gu-IN': { person: 'loko' },
  'mr-IN': { person: 'लोक' },
  'ta-IN': { person: 'பேர்' },
  'te-IN': { person: 'మంది' },
  'bn-IN': { person: 'জন' },
  'kn-IN': { person: 'ಜನ' },
  'ml-IN': { person: 'പേർ' },
  'pa-IN': { person: 'ਲੋਕ' },
  'en-IN': { person: 'people' },
};

function countedName(label: string, count: number, language: Lang): string {
  if (count === 1) return spokenLabel(label, language);
  const plural = PLURAL_LABELS[language][label];
  if (plural) return `${count} ${plural}`;
  const name = spokenLabel(label, language);
  return language === 'en-IN' ? `${count} ${name}s` : `${count} ${name}`;
}

export function composeSceneSummary(
  active: readonly DetectedObjectRecord[],
  language: Lang,
  isLowLight: boolean,
): string {
  const groups = groupForSpeech(active).slice(0, MAX_SCENE_ITEMS);
  if (groups.length === 0) {
    if (isLowLight) return composeLowLightWarning(language);
    const empty: PerLang<string> = {
      'hi-IN': 'Samne kuch khaas nahi dikh raha.',
      'gu-IN': 'Saame kai khaas nathi dekhatu.',
      'mr-IN': 'समोर खास काही दिसत नाही.',
      'ta-IN': 'முன்னால் குறிப்பாக எதுவும் தெரியவில்லை.',
      'te-IN': 'ముందు ప్రత్యేకంగా ఏమీ కనిపించడం లేదు.',
      'bn-IN': 'সামনে বিশেষ কিছু দেখা যাচ্ছে না.',
      'kn-IN': 'ಮುಂದೆ ವಿಶೇಷವಾಗಿ ಏನೂ ಕಾಣಿಸುತ್ತಿಲ್ಲ.',
      'ml-IN': 'മുന്നിൽ പ്രത്യേകിച്ച് ഒന്നും കാണുന്നില്ല.',
      'pa-IN': 'ਸਾਹਮਣੇ ਕੁਝ ਖ਼ਾਸ ਨਹੀਂ ਦਿਸਦਾ.',
      'en-IN': 'Nothing notable in front of you.',
    };
    return finalize(empty[language]);
  }

  const close: PerLang<string> = {
    'hi-IN': 'paas',
    'gu-IN': 'najik',
    'mr-IN': 'जवळ',
    'ta-IN': 'அருகில்',
    'te-IN': 'దగ్గర',
    'bn-IN': 'কাছে',
    'kn-IN': 'ಹತ್ತಿರ',
    'ml-IN': 'അടുത്ത്',
    'pa-IN': 'ਨੇੜੇ',
    'en-IN': 'close',
  };
  const and: PerLang<string> = {
    'hi-IN': 'aur',
    'gu-IN': 'ane',
    'mr-IN': 'आणि',
    'ta-IN': 'மற்றும்',
    'te-IN': 'మరియు',
    'bn-IN': 'আর',
    'kn-IN': 'ಮತ್ತು',
    'ml-IN': 'പിന്നെ', // TODO(native-review): "-um … -um" is more natural than a joining word
    'pa-IN': 'ਅਤੇ',
    'en-IN': 'and',
  };
  const phrases = groups.map((g) => {
    const where = g.sectors
      .map((sector) => SECTOR_SHORT[language][sector])
      .join(` ${and[language]} `);
    const base = `${countedName(g.label, g.count, language)} ${where}`;
    return g.closest === 'CLOSE' ? `${base} ${close[language]}` : base;
  });
  return finalize(`${phrases.join(', ')}.`);
}

// ───────────────────────────── CLEARANCE_CHECK ─────────────────────────────

/** Obstacles that matter for walking: in the centre corridor and not far away. */
function corridorObstacles(
  records: readonly DetectedObjectRecord[],
  sector: SpatialSector,
): DetectedObjectRecord[] {
  return records.filter((r) => r.spatial.sector === sector && r.spatial.proximity !== 'FAR');
}

export function composeClearanceResponse(
  active: readonly DetectedObjectRecord[],
  language: Lang,
  isLowLight: boolean,
): string {
  const ahead = corridorObstacles(active, 'CENTER');
  if (ahead.length === 0) {
    // Never claim "clear" when the camera cannot see.
    if (isLowLight) return composeLowLightWarning(language);
    const clear: PerLang<string> = {
      'hi-IN': 'Rasta bilkul saaf hai.',
      'gu-IN': 'Aagal rasto saaf che.',
      'mr-IN': 'रस्ता मोकळा आहे.',
      'ta-IN': 'வழி தெளிவாக இருக்கிறது.',
      'te-IN': 'దారి ఖాళీగా ఉంది.',
      'bn-IN': 'রাস্তা পরিষ্কার.',
      'kn-IN': 'ದಾರಿ ಖಾಲಿ ಇದೆ.',
      'ml-IN': 'വഴി തടസ്സമില്ല.',
      'pa-IN': 'ਰਸਤਾ ਸਾਫ਼ ਹੈ.',
      'en-IN': 'The path ahead is clear.',
    };
    return finalize(clear[language]);
  }

  const biggest = ahead.reduce((a, b) => (b.bbox.areaRatio > a.bbox.areaRatio ? b : a));
  const name = spokenLabel(biggest.label, language);
  const leftCount = corridorObstacles(active, 'LEFT').length;
  const rightCount = corridorObstacles(active, 'RIGHT').length;
  const side: SpatialSector | null =
    leftCount === 0 && rightCount === 0
      ? 'RIGHT'
      : leftCount === 0
        ? 'LEFT'
        : rightCount === 0
          ? 'RIGHT'
          : null;

  const blocked: PerLang<string> = {
    'hi-IN': `Rasta saaf nahi hai, samne ${name} hai.`,
    'gu-IN': `Rasto saaf nathi, saame ${name} che.`,
    'mr-IN': `रस्ता मोकळा नाही, समोर ${name} आहे.`,
    'ta-IN': `வழி அடைபட்டுள்ளது, முன்னால் ${name}.`,
    'te-IN': `దారి ఖాళీగా లేదు, ముందు ${name} ఉంది.`,
    'bn-IN': `রাস্তা বন্ধ, সামনে ${name}.`,
    'kn-IN': `ದಾರಿ ಮುಚ್ಚಿದೆ, ಮುಂದೆ ${name} ಇದೆ.`,
    'ml-IN': `വഴി തടസ്സമുണ്ട്, മുന്നിൽ ${name}.`,
    'pa-IN': `ਰਸਤਾ ਸਾਫ਼ ਨਹੀਂ, ਸਾਹਮਣੇ ${name} ਹੈ.`,
    'en-IN': `Path blocked, ${name} ahead.`,
  };
  const detour: PerLang<Record<'LEFT' | 'RIGHT', string>> = {
    'hi-IN': { LEFT: 'Left side se nikal sakte hain.', RIGHT: 'Right side se nikal sakte hain.' },
    'gu-IN': { LEFT: 'Dabi baju thi jai shako.', RIGHT: 'Jamni baju thi jai shako.' },
    'mr-IN': { LEFT: 'डावीकडून जा.', RIGHT: 'उजवीकडून जा.' },
    'ta-IN': { LEFT: 'இடது பக்கம் செல்லுங்கள்.', RIGHT: 'வலது பக்கம் செல்லுங்கள்.' },
    'te-IN': { LEFT: 'ఎడమ వైపు వెళ్ళండి.', RIGHT: 'కుడి వైపు వెళ్ళండి.' },
    'bn-IN': { LEFT: 'বাঁ দিক দিয়ে যান.', RIGHT: 'ডান দিক দিয়ে যান.' },
    'kn-IN': { LEFT: 'ಎಡಕ್ಕೆ ಸರಿಯಿರಿ.', RIGHT: 'ಬಲಕ್ಕೆ ಸರಿಯಿರಿ.' },
    'ml-IN': { LEFT: 'ഇടത്തോട്ട് മാറുക.', RIGHT: 'വലത്തോട്ട് മാറുക.' },
    'pa-IN': { LEFT: 'ਖੱਬੇ ਪਾਸਿਓਂ ਲੰਘੋ.', RIGHT: 'ਸੱਜੇ ਪਾਸਿਓਂ ਲੰਘੋ.' },
    'en-IN': { LEFT: 'Move to your left.', RIGHT: 'Move to your right.' },
  };
  const stop: PerLang<string> = {
    'hi-IN': 'Ruk jaiye.',
    'gu-IN': 'Ubha raho.',
    'mr-IN': 'थांबा.',
    'ta-IN': 'நில்லுங்கள்.',
    'te-IN': 'ఆగండి.',
    'bn-IN': 'থামুন.',
    'kn-IN': 'ನಿಲ್ಲಿ.',
    'ml-IN': 'നിൽക്കൂ.',
    'pa-IN': 'ਰੁਕੋ.',
    'en-IN': 'Please stop.',
  };
  const advice = side === 'LEFT' || side === 'RIGHT' ? detour[language][side] : stop[language];
  return finalize(`${blocked[language]} ${advice}`);
}

// ───────────────────────────── fixed phrases ─────────────────────────────

export function composeLowLightWarning(language: Lang): string {
  const text: PerLang<string> = {
    'hi-IN': 'Roshni bohot kam hai, camera light on karein.',
    'gu-IN': 'Prakash ochho che, light chalu karo.',
    'mr-IN': 'खूप अंधार आहे, लाईट लावा.',
    'ta-IN': 'மிகவும் இருட்டாக உள்ளது, விளக்கைப் போடுங்கள்.',
    'te-IN': 'చాలా చీకటిగా ఉంది, లైట్ వేయండి.',
    'bn-IN': 'খুব অন্ধকার, আলো জ্বালান.',
    'kn-IN': 'ತುಂಬಾ ಕತ್ತಲೆ ಇದೆ, ಲೈಟ್ ಹಾಕಿ.',
    'ml-IN': 'വളരെ ഇരുട്ടാണ്, ലൈറ്റ് ഇടൂ.',
    'pa-IN': 'ਬਹੁਤ ਹਨੇਰਾ ਹੈ, ਲਾਈਟ ਜਗਾਓ.',
    'en-IN': 'It is too dark, please turn on a light.',
  };
  return finalize(text[language]);
}

export function composePrivacyResponse(enabled: boolean, language: Lang): string {
  const on: PerLang<string> = {
    'hi-IN': 'Parda laga diya, camera band.',
    'gu-IN': 'Parda lagavyo, camera bandh.',
    'mr-IN': 'पडदा लावला, कॅमेरा बंद.',
    'ta-IN': 'திரை போடப்பட்டது, கேமரா அணைந்தது.',
    'te-IN': 'పరదా వేశాను, కెమెరా ఆఫ్.',
    'bn-IN': 'পর্দা দেওয়া হলো, ক্যামেরা বন্ধ.',
    'kn-IN': 'ಪರದೆ ಹಾಕಿದೆ, ಕ್ಯಾಮೆರಾ ಆಫ್.',
    'ml-IN': 'സ്വകാര്യ മറ ഇട്ടു, ക്യാമറ ഓഫ്.',
    'pa-IN': 'ਪਰਦਾ ਲਾ ਦਿੱਤਾ, ਕੈਮਰਾ ਬੰਦ.',
    'en-IN': 'Privacy curtain on, camera off.',
  };
  const off: PerLang<string> = {
    'hi-IN': 'Parda hata diya, camera chalu.',
    'gu-IN': 'Parda hatavyo, camera chalu.',
    'mr-IN': 'पडदा काढला, कॅमेरा सुरू.',
    'ta-IN': 'திரை நீக்கப்பட்டது, கேமரா இயங்குகிறது.',
    'te-IN': 'పరదా తీశాను, కెమెరా ఆన్.',
    'bn-IN': 'পর্দা সরানো হলো, ক্যামেরা চালু.',
    'kn-IN': 'ಪರದೆ ತೆಗೆದೆ, ಕ್ಯಾಮೆರಾ ಆನ್.',
    'ml-IN': 'മറ മാറ്റി, ക്യാമറ ഓൺ.',
    'pa-IN': 'ਪਰਦਾ ਹਟਾ ਦਿੱਤਾ, ਕੈਮਰਾ ਚਾਲੂ.',
    'en-IN': 'Privacy curtain off, camera on.',
  };
  return finalize((enabled ? on : off)[language]);
}

export function composeCurtainBlockedResponse(language: Lang): string {
  const text: PerLang<string> = {
    'hi-IN': 'Parda laga hai, camera band hai.',
    'gu-IN': 'Parda lagelo che, camera bandh che.',
    'mr-IN': 'पडदा लावलेला आहे, कॅमेरा बंद आहे.',
    'ta-IN': 'திரை போடப்பட்டுள்ளது, கேமரா அணைந்துள்ளது.',
    'te-IN': 'పరదా వేసి ఉంది, కెమెరా ఆఫ్ లో ఉంది.',
    'bn-IN': 'পর্দা দেওয়া আছে, ক্যামেরা বন্ধ.',
    'kn-IN': 'ಪರದೆ ಹಾಕಿದೆ, ಕ್ಯಾಮೆರಾ ಆಫ್ ಆಗಿದೆ.',
    'ml-IN': 'മറ ഇട്ടിരിക്കുന്നു, ക്യാമറ ഓഫാണ്.',
    'pa-IN': 'ਪਰਦਾ ਲੱਗਾ ਹੈ, ਕੈਮਰਾ ਬੰਦ ਹੈ.',
    'en-IN': 'Privacy curtain is on, camera is off.',
  };
  return finalize(text[language]);
}

export function composeCameraUnavailableResponse(language: Lang): string {
  const text: PerLang<string> = {
    'hi-IN': 'Camera abhi taiyaar nahi hai.',
    'gu-IN': 'Camera haju taiyaar nathi.',
    'mr-IN': 'कॅमेरा अजून तयार नाही.',
    'ta-IN': 'கேமரா இன்னும் தயாராகவில்லை.',
    'te-IN': 'కెమెరా ఇంకా సిద్ధంగా లేదు.',
    'bn-IN': 'ক্যামেরা এখনও তৈরি নয়.',
    'kn-IN': 'ಕ್ಯಾಮೆರಾ ಇನ್ನೂ ಸಿದ್ಧವಾಗಿಲ್ಲ.',
    'ml-IN': 'ക്യാമറ ഇതുവരെ തയ്യാറായിട്ടില്ല.',
    'pa-IN': 'ਕੈਮਰਾ ਹਾਲੇ ਤਿਆਰ ਨਹੀਂ.',
    'en-IN': 'The camera is not ready yet.',
  };
  return finalize(text[language]);
}

/** Spoken once when the camera permission is refused (was a fixed Hinglish string). */
export function composeCameraDeniedResponse(language: Lang): string {
  const text: PerLang<string> = {
    'hi-IN': 'Camera permission nahi mili. Please settings check karein.',
    'gu-IN': 'Camera ni permission nathi mali. Settings check karo.',
    'mr-IN': 'कॅमेरा परवानगी मिळाली नाही. कृपया सेटिंग्ज तपासा.',
    'ta-IN': 'கேமரா அனுமதி கிடைக்கவில்லை. செட்டிங்ஸைச் சரிபார்க்கவும்.',
    'te-IN': 'కెమెరా అనుమతి రాలేదు. దయచేసి సెట్టింగ్స్ చూడండి.',
    'bn-IN': 'ক্যামেরার অনুমতি পাওয়া যায়নি. সেটিংস দেখুন.',
    'kn-IN': 'ಕ್ಯಾಮೆರಾ ಅನುಮತಿ ಸಿಕ್ಕಿಲ್ಲ. ದಯವಿಟ್ಟು ಸೆಟ್ಟಿಂಗ್ಸ್ ನೋಡಿ.',
    'ml-IN': 'ക്യാമറ അനുമതി ലഭിച്ചില്ല. സെറ്റിംഗ്സ് പരിശോധിക്കൂ.',
    'pa-IN': 'ਕੈਮਰੇ ਦੀ ਇਜਾਜ਼ਤ ਨਹੀਂ ਮਿਲੀ. ਕਿਰਪਾ ਕਰਕੇ ਸੈਟਿੰਗਾਂ ਦੇਖੋ.',
    'en-IN': 'Camera permission was denied. Please check settings.',
  };
  return finalize(text[language]);
}

export function composeCloudErrorResponse(code: CloudVLMErrorCode, language: Lang): string {
  const text: PerLang<Record<CloudVLMErrorCode, string>> = {
    'hi-IN': {
      NETWORK_TIMEOUT: 'Network nahi hai, dobara koshish karein.',
      API_KEY_INVALID: 'Cloud seva abhi uplabdh nahi hai.',
      VLM_REFUSAL: 'Saaf nahi dikh raha, phir se dikhaiye.',
    },
    'gu-IN': {
      NETWORK_TIMEOUT: 'Network nathi, fari try karo.',
      API_KEY_INVALID: 'Cloud seva haju uplabdh nathi.',
      VLM_REFUSAL: 'Spasht nathi dekhatu, fari batavo.',
    },
    'mr-IN': {
      NETWORK_TIMEOUT: 'नेटवर्क नाही, पुन्हा प्रयत्न करा.',
      API_KEY_INVALID: 'क्लाउड सेवा सध्या उपलब्ध नाही.',
      VLM_REFUSAL: 'स्पष्ट दिसत नाही, पुन्हा दाखवा.',
    },
    'ta-IN': {
      NETWORK_TIMEOUT: 'நெட்வொர்க் இல்லை, மீண்டும் முயலுங்கள்.',
      API_KEY_INVALID: 'கிளவுட் சேவை இப்போது கிடைக்கவில்லை.',
      VLM_REFUSAL: 'தெளிவாகத் தெரியவில்லை, மீண்டும் காட்டுங்கள்.',
    },
    'te-IN': {
      NETWORK_TIMEOUT: 'నెట్వర్క్ లేదు, మళ్ళీ ప్రయత్నించండి.',
      API_KEY_INVALID: 'క్లౌడ్ సేవ ఇప్పుడు అందుబాటులో లేదు.',
      VLM_REFUSAL: 'స్పష్టంగా కనిపించడం లేదు, మళ్ళీ చూపించండి.',
    },
    'bn-IN': {
      NETWORK_TIMEOUT: 'নেটওয়ার্ক নেই, আবার চেষ্টা করুন.',
      API_KEY_INVALID: 'ক্লাউড পরিষেবা এখন পাওয়া যাচ্ছে না.',
      VLM_REFUSAL: 'পরিষ্কার দেখা যাচ্ছে না, আবার দেখান.',
    },
    'kn-IN': {
      NETWORK_TIMEOUT: 'ನೆಟ್ವರ್ಕ್ ಇಲ್ಲ, ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
      API_KEY_INVALID: 'ಕ್ಲೌಡ್ ಸೇವೆ ಈಗ ಲಭ್ಯವಿಲ್ಲ.',
      VLM_REFUSAL: 'ಸ್ಪಷ್ಟವಾಗಿ ಕಾಣುತ್ತಿಲ್ಲ, ಮತ್ತೆ ತೋರಿಸಿ.',
    },
    'ml-IN': {
      NETWORK_TIMEOUT: 'നെറ്റ്വർക്ക് ഇല്ല, വീണ്ടും ശ്രമിക്കൂ.',
      API_KEY_INVALID: 'ക്ലൗഡ് സേവനം ഇപ്പോൾ ലഭ്യമല്ല.',
      VLM_REFUSAL: 'വ്യക്തമായി കാണുന്നില്ല, വീണ്ടും കാണിക്കൂ.',
    },
    'pa-IN': {
      NETWORK_TIMEOUT: 'ਨੈੱਟਵਰਕ ਨਹੀਂ ਹੈ, ਦੁਬਾਰਾ ਕੋਸ਼ਿਸ਼ ਕਰੋ.',
      API_KEY_INVALID: 'ਕਲਾਊਡ ਸੇਵਾ ਹਾਲੇ ਉਪਲਬਧ ਨਹੀਂ.',
      VLM_REFUSAL: 'ਸਾਫ਼ ਨਹੀਂ ਦਿਸਦਾ, ਦੁਬਾਰਾ ਦਿਖਾਓ.',
    },
    'en-IN': {
      NETWORK_TIMEOUT: 'Network unavailable, please try again.',
      API_KEY_INVALID: 'Cloud service is unavailable right now.',
      VLM_REFUSAL: 'Not clear, please show it again.',
    },
  };
  return finalize(text[language][code]);
}

// ───────────────────────────── cloud sanitizer ─────────────────────────────

const FILLER_PREFIX =
  /^(sure|okay|ok|certainly|of course|well|so|alright|i see|i can see( that)?|looking at (the|this) (image|picture|photo)|in (the|this) (image|picture|photo)|the (image|picture|photo) shows|it (looks|appears) like|this (image|picture|photo) shows)[\s,:.!-]*/iu;

/**
 * Normalizes free-form VLM text for speech: strips markdown, line breaks and conversational
 * filler, then applies the 20-word cap.
 */
export function sanitizeSpokenAnswer(
  text: string,
  maxWords: number = DRISHTI_CONFIG.AUDIO.MAX_RESPONSE_WORDS,
): string {
  let out = text
    .replace(/[*_#`>]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/^["'“]+|["'”]+$/gu, '');
  for (let i = 0; i < 3; i++) {
    const next = out.replace(FILLER_PREFIX, '').trim();
    if (next === out) break;
    out = next;
  }
  return capitalize(enforceWordLimit(out, maxWords));
}
