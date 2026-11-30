import { DRISHTI_CONFIG } from '../../config/constants';
import type {
  CloudVLMErrorCode,
  DetectedObjectRecord,
  LanguageTag,
  ProximityTier,
  SpatialSector,
} from '../../contracts';
import type { RecallResult } from '../vision/spatialBuffer';
import { enforceWordLimit } from './brevity';

/**
 * Vernacular natural-language templates. Every output is a direct answer with no filler and
 * passes through the hard 20-word cap. Romanized Hindi/Gujarati matches the PRD examples.
 */

type Lang = LanguageTag;
type PerLang<T> = Readonly<Record<Lang, T>>;

const SECTOR_PHRASE: PerLang<Record<SpatialSector, string>> = {
  'hi-IN': { LEFT: 'aapke baayein', CENTER: 'aapke bilkul samne', RIGHT: 'aapke daayein' },
  'gu-IN': { LEFT: 'tamari dabi baju', CENTER: 'saame center ma', RIGHT: 'tamari jamni baju' },
  'en-IN': { LEFT: 'on your left', CENTER: 'straight ahead', RIGHT: 'on your right' },
};

const SECTOR_SHORT: PerLang<Record<SpatialSector, string>> = {
  'hi-IN': { LEFT: 'baayein', CENTER: 'samne', RIGHT: 'daayein' },
  'gu-IN': { LEFT: 'dabi baju', CENTER: 'saame', RIGHT: 'jamni baju' },
  'en-IN': { LEFT: 'left', CENTER: 'ahead', RIGHT: 'right' },
};

const PROXIMITY_PHRASE: PerLang<Record<ProximityTier, string>> = {
  'hi-IN': { CLOSE: 'paas mein', MID: 'thoda aage', FAR: 'door' },
  'gu-IN': { CLOSE: 'najik', MID: 'thodu aagal', FAR: 'dur' },
  'en-IN': { CLOSE: 'very close', MID: 'a few steps away', FAR: 'far away' },
};

const LABELS: PerLang<Readonly<Record<string, string>>> = {
  'hi-IN': {
    person: 'ek vyakti',
    chair: 'kursi',
    'cell phone': 'phone',
    backpack: 'bag',
    handbag: 'purse',
    'dining table': 'table',
    couch: 'sofa',
    book: 'kitaab',
    clock: 'ghadi',
    umbrella: 'chhata',
    dog: 'kutta',
    cat: 'billi',
    bicycle: 'cycle',
    motorcycle: 'bike',
    car: 'gaadi',
    glasses: 'chashma',
    keys: 'chaabi',
    'potted plant': 'gamla',
    'traffic light': 'signal',
    bowl: 'katori',
  },
  'gu-IN': {
    person: 'ek vyakti',
    chair: 'khurshi',
    'cell phone': 'phone',
    backpack: 'bag',
    handbag: 'purse',
    'dining table': 'table',
    couch: 'sofa',
    book: 'chopdi',
    clock: 'ghadiyal',
    umbrella: 'chhatri',
    dog: 'kutro',
    cat: 'biladi',
    bicycle: 'cycle',
    motorcycle: 'bike',
    car: 'gaadi',
    glasses: 'chashma',
    keys: 'chavi',
    'potted plant': 'kundu',
    'traffic light': 'signal',
    bowl: 'vaatki',
  },
  'en-IN': {
    person: 'a person',
    'cell phone': 'phone',
    'dining table': 'table',
    'potted plant': 'plant',
  },
};

export function localizeLabel(label: string, language: Lang): string {
  return LABELS[language][label] ?? label;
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
  const name = localizeLabel(label, language);
  if (!recall) {
    const notFound: PerLang<string> = {
      'hi-IN': `${name} nahi dikh raha.`,
      'gu-IN': `${name} nathi dekhatu.`,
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
      'en-IN': `${name} ${where}, ${near}.`,
    };
    return finalize(found[language]);
  }

  const seconds = Math.max(1, Math.round(recall.ageMs / 1000));
  const recalled: PerLang<string> = {
    'hi-IN': `${seconds} second pehle ${name} ${where} tha.`,
    'gu-IN': `${seconds} second pehla ${name} ${where} hatu.`,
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
  'en-IN': { person: 'people' },
};

function countedName(label: string, count: number, language: Lang): string {
  if (count === 1) return localizeLabel(label, language);
  const plural = PLURAL_LABELS[language][label];
  if (plural) return `${count} ${plural}`;
  const name = localizeLabel(label, language);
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
      'en-IN': 'Nothing notable in front of you.',
    };
    return finalize(empty[language]);
  }

  const close: PerLang<string> = { 'hi-IN': 'paas', 'gu-IN': 'najik', 'en-IN': 'close' };
  const and: PerLang<string> = { 'hi-IN': 'aur', 'gu-IN': 'ane', 'en-IN': 'and' };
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
      'en-IN': 'The path ahead is clear.',
    };
    return finalize(clear[language]);
  }

  const biggest = ahead.reduce((a, b) => (b.bbox.areaRatio > a.bbox.areaRatio ? b : a));
  const name = localizeLabel(biggest.label, language);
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
    'en-IN': `Path blocked, ${name} ahead.`,
  };
  const detour: PerLang<Record<'LEFT' | 'RIGHT', string>> = {
    'hi-IN': { LEFT: 'Left side se nikal sakte hain.', RIGHT: 'Right side se nikal sakte hain.' },
    'gu-IN': { LEFT: 'Dabi baju thi jai shako.', RIGHT: 'Jamni baju thi jai shako.' },
    'en-IN': { LEFT: 'Move to your left.', RIGHT: 'Move to your right.' },
  };
  const stop: PerLang<string> = {
    'hi-IN': 'Ruk jaiye.',
    'gu-IN': 'Ubha raho.',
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
    'en-IN': 'It is too dark, please turn on a light.',
  };
  return finalize(text[language]);
}

export function composePrivacyResponse(enabled: boolean, language: Lang): string {
  const on: PerLang<string> = {
    'hi-IN': 'Parda laga diya, camera band.',
    'gu-IN': 'Parda lagavyo, camera bandh.',
    'en-IN': 'Privacy curtain on, camera off.',
  };
  const off: PerLang<string> = {
    'hi-IN': 'Parda hata diya, camera chalu.',
    'gu-IN': 'Parda hatavyo, camera chalu.',
    'en-IN': 'Privacy curtain off, camera on.',
  };
  return finalize((enabled ? on : off)[language]);
}

export function composeCurtainBlockedResponse(language: Lang): string {
  const text: PerLang<string> = {
    'hi-IN': 'Parda laga hai, camera band hai.',
    'gu-IN': 'Parda lagelo che, camera bandh che.',
    'en-IN': 'Privacy curtain is on, camera is off.',
  };
  return finalize(text[language]);
}

export function composeCameraUnavailableResponse(language: Lang): string {
  const text: PerLang<string> = {
    'hi-IN': 'Camera abhi taiyaar nahi hai.',
    'gu-IN': 'Camera haju taiyaar nathi.',
    'en-IN': 'The camera is not ready yet.',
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
