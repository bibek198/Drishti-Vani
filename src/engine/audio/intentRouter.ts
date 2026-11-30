import type {
  IntentPayload,
  LanguageTag,
  RouteTarget,
  RecognizedIntentType,
} from '../../contracts';

/**
 * Vernacular → canonical object lexicon (PRD FR-2.4). `coco: false` targets cannot be found
 * by the on-device COCO-80 detector and are routed to the cloud VLM instead.
 * Romanized terms match on word boundaries; native-script terms match as substrings.
 */
interface LexiconEntry {
  label: string;
  coco: boolean;
  terms: readonly string[];
}

export const OBJECT_LEXICON: readonly LexiconEntry[] = [
  {
    label: 'cell phone',
    coco: true,
    terms: ['cell phone', 'cellphone', 'phone', 'mobile', 'फोन', 'मोबाइल', 'ફોન', 'મોબાઇલ'],
  },
  {
    label: 'bottle',
    coco: true,
    terms: ['bottle', 'botal', 'bootal', 'pani', 'paani', 'water', 'बोतल', 'पानी', 'બોટલ', 'પાણી'],
  },
  {
    label: 'chair',
    coco: true,
    terms: ['chair', 'kursi', 'khurshi', 'baithak', 'seat', 'कुर्सी', 'ખુરશી'],
  },
  {
    label: 'person',
    coco: true,
    terms: [
      'person',
      'people',
      'man',
      'woman',
      'aadmi',
      'aurat',
      'koi',
      'manas',
      'manush',
      'uncle',
      'bhaiya',
      'aunty',
      'व्यक्ति',
      'आदमी',
      'औरत',
      'કોઈ',
      'માણસ',
    ],
  },
  { label: 'cup', coco: true, terms: ['cup', 'chai', 'coffee', 'mug', 'pyala', 'कप', 'કપ'] },
  {
    label: 'backpack',
    coco: true,
    terms: ['backpack', 'bag', 'basta', 'thela', 'daptar', 'बैग', 'बस्ता', 'બેગ'],
  },
  { label: 'handbag', coco: true, terms: ['handbag', 'purse', 'parse', 'पर्स'] },
  { label: 'laptop', coco: true, terms: ['laptop', 'computer', 'लैपटॉप'] },
  {
    label: 'book',
    coco: true,
    terms: ['book', 'kitab', 'kitaab', 'pustak', 'chopdi', 'किताब', 'ચોપડી'],
  },
  { label: 'dining table', coco: true, terms: ['table', 'mez', 'mej', 'टेबल', 'મેજ'] },
  { label: 'couch', coco: true, terms: ['couch', 'sofa', 'सोफा'] },
  { label: 'bed', coco: true, terms: ['bed', 'palang', 'khaat', 'पलंग'] },
  { label: 'tv', coco: true, terms: ['tv', 'television', 'टीवी'] },
  { label: 'clock', coco: true, terms: ['clock', 'ghadi', 'ghadiyal', 'घड़ी'] },
  { label: 'umbrella', coco: true, terms: ['umbrella', 'chhata', 'chhatri', 'chata', 'छाता'] },
  { label: 'bench', coco: true, terms: ['bench', 'बेंच'] },
  { label: 'dog', coco: true, terms: ['dog', 'kutta', 'kutto', 'कुत्ता', 'કૂતરો'] },
  { label: 'cat', coco: true, terms: ['cat', 'billi', 'biladi', 'बिल्ली', 'બિલાડી'] },
  { label: 'bicycle', coco: true, terms: ['bicycle', 'cycle', 'saikil', 'साइकिल'] },
  {
    label: 'motorcycle',
    coco: true,
    terms: ['motorcycle', 'motorbike', 'bike', 'scooter', 'scooty'],
  },
  {
    label: 'car',
    coco: true,
    terms: ['car', 'kaar', 'gaadi', 'gadi', 'gari', 'vahan', 'गाड़ी', 'ગાડી'],
  },
  { label: 'bus', coco: true, terms: ['bus', 'बस'] },
  { label: 'truck', coco: true, terms: ['truck', 'trak', 'ट्रक'] },
  {
    label: 'glasses',
    coco: false,
    terms: ['glasses', 'specs', 'spectacles', 'chashma', 'chasma', 'chashmo', 'चश्मा', 'ચશ્મા'],
  },
  {
    label: 'keys',
    coco: false,
    terms: ['keys', 'key', 'chabi', 'chaabi', 'chavi', 'चाबी', 'ચાવી'],
  },
  { label: 'wallet', coco: false, terms: ['wallet', 'batua', 'बटुआ'] },
];

const ASCII_ONLY = /^[\x20-\x7e]+$/u;

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/** Builds one matcher: Romanized terms anchored on word boundaries, native script as-is. */
function buildMatcher(terms: readonly string[]): RegExp {
  const parts = terms.map((t) => (ASCII_ONLY.test(t) ? `\\b${escapeRegex(t)}\\b` : escapeRegex(t)));
  return new RegExp(`(?:${parts.join('|')})`, 'iu');
}

const LEXICON_MATCHERS = OBJECT_LEXICON.map((entry) => ({
  entry,
  matcher: buildMatcher(entry.terms),
}));

// Bare acknowledgements must never produce speech (would otherwise default to a summary).
const ACKNOWLEDGEMENT =
  /^(theek hai|thik hai|theek|thik|ok|okay|ok hai|accha|achha|haan|han|ha|ruk gaya|samajh gaya|bas|thank you|thanks|shukriya|dhanyavad|saru|bhale|ठीक है|अच्छा|हाँ|ઠીક છે|સારું)$/iu;

const PRIVACY_ON = buildMatcher([
  'parda lagao',
  'parda laga do',
  'parda karo',
  'privacy on',
  'privacy mode',
  'camera band',
  'camera bandh',
  'camera off',
  'andhera',
  'parda lagavo',
  'पर्दा लगाओ',
  'कैमरा बंद',
  'પડદો લગાવો',
]);
const PRIVACY_OFF = buildMatcher([
  'parda hatao',
  'parda hata do',
  'privacy off',
  'camera chalu',
  'camera on',
  'camera start',
  'resume',
  'parda hatavo',
  'पर्दा हटाओ',
  'कैमरा चालू',
  'પડદો હટાવો',
]);
const PRIVACY_GENERIC = buildMatcher(['parda', 'curtain', 'privacy', 'पर्दा', 'પડદો']);

const CLEARANCE = buildMatcher([
  'clear',
  'rasta saaf',
  'rasto saaf',
  'saaf hai',
  'saaf che',
  'saaf chhe',
  'rasta saf',
  'rasto saf',
  'saf hai',
  'saf che',
  'saf chhe',
  'rukavat',
  'safe',
  'rukawat',
  'block',
  'blocked',
  'path',
  'obstacle',
  'can i walk',
  'chal sakta',
  'chal sakti',
  'रास्ता साफ',
  'रुकावट',
  'રસ્તો સાફ',
]);

const IDENTIFY = buildMatcher([
  'yeh kya hai',
  'ye kya hai',
  'yah kya hai',
  'aa su che',
  'aa shu che',
  'aa shu chhe',
  'a shu chhe',
  'kitane ka',
  'ketala no',
  'ketala ni',
  'parho',
  'nam',
  'what is this',
  'what is that',
  'what am i holding',
  'kaunsa note',
  'konsa note',
  'kitne ka',
  'ketla no',
  'ketla ni',
  'note',
  'rupaye',
  'rupiya',
  'rupees',
  'paisa',
  'paise',
  'currency',
  'medicine',
  'dawa',
  'dava',
  'dawai',
  'tablet',
  'goli',
  'strip',
  'read this',
  'read',
  'padho',
  'padhiye',
  'likha',
  'vancho',
  'tarikh',
  'expiry',
  'naam',
  'name',
  'colour',
  'color',
  'rang',
  'यह क्या है',
  'ये क्या है',
  'नोट',
  'रुपये',
  'दवा',
  'पढ़ो',
  'लिखा',
  'આ શું છે',
  'નોટ',
  'રૂપિયા',
  'દવા',
  'વાંચો',
]);

const PRIVACY_ON_TOKEN = 'CURTAIN_ON';
const PRIVACY_OFF_TOKEN = 'CURTAIN_OFF';
export type PrivacyCommand = 'CURTAIN_ON' | 'CURTAIN_OFF' | 'CURTAIN_TOGGLE';

export function readPrivacyCommand(payload: IntentPayload): PrivacyCommand {
  if (payload.targetEntity === PRIVACY_ON_TOKEN) return 'CURTAIN_ON';
  if (payload.targetEntity === PRIVACY_OFF_TOKEN) return 'CURTAIN_OFF';
  return 'CURTAIN_TOGGLE';
}

export function findLexiconEntry(query: string): LexiconEntry | null {
  for (const { entry, matcher } of LEXICON_MATCHERS) {
    if (matcher.test(query)) return entry;
  }
  return null;
}

export function isCocoLabel(label: string): boolean {
  return OBJECT_LEXICON.some((e) => e.label === label && e.coco);
}

function payload(
  intent: RecognizedIntentType,
  routeTarget: RouteTarget,
  language: LanguageTag,
  rawQuery: string,
  isAcousticallyValid: boolean,
  targetEntity?: string,
): IntentPayload {
  return {
    intent,
    language,
    rawQuery,
    isAcousticallyValid,
    routeTarget,
    ...(targetEntity !== undefined ? { targetEntity } : {}),
  };
}

/**
 * Semantic intent router (TRD §6.1, hardened):
 *   acknowledgement → privacy → clearance → identify → find object → scene summary.
 * `text` should already be cleaned (lowercase, no punctuation); `language` comes from
 * ingestion so replies match the query's language.
 */
export function resolveIntent(
  text: string,
  language: LanguageTag,
  isAcousticallyValid = true,
): IntentPayload {
  const query = text.toLowerCase().replace(/\s+/gu, ' ').trim();

  if (!isAcousticallyValid || query === '' || ACKNOWLEDGEMENT.test(query)) {
    return payload('UNKNOWN_FALLBACK', 'INTERNAL_COMMAND', language, query, isAcousticallyValid);
  }

  if (PRIVACY_ON.test(query)) {
    return payload('PRIVACY_TOGGLE', 'INTERNAL_COMMAND', language, query, true, PRIVACY_ON_TOKEN);
  }
  if (PRIVACY_OFF.test(query)) {
    return payload('PRIVACY_TOGGLE', 'INTERNAL_COMMAND', language, query, true, PRIVACY_OFF_TOKEN);
  }
  if (PRIVACY_GENERIC.test(query)) {
    return payload('PRIVACY_TOGGLE', 'INTERNAL_COMMAND', language, query, true);
  }

  if (CLEARANCE.test(query)) {
    return payload('CLEARANCE_CHECK', 'EDGE_SPATIAL_BUFFER', language, query, true);
  }

  if (IDENTIFY.test(query)) {
    return payload('IDENTIFY_ITEM', 'CLOUD_GEMINI_VLM', language, query, true);
  }

  const entry = findLexiconEntry(query);
  if (entry) {
    const route: RouteTarget = entry.coco ? 'EDGE_SPATIAL_BUFFER' : 'CLOUD_GEMINI_VLM';
    return payload('FIND_OBJECT', route, language, query, true, entry.label);
  }

  return payload('SCENE_SUMMARY', 'EDGE_SPATIAL_BUFFER', language, query, true);
}
