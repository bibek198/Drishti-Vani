import type {
  IntentPayload,
  LanguageTag,
  RouteTarget,
  RecognizedIntentType,
} from '../../contracts';
import { COCO_SSD_LABELS, isOnDeviceLabel, normalizeLabel } from '../vision/labels';

/**
 * Vernacular → canonical object lexicon (PRD FR-2.4). Labels are canonical class names
 * (vision/labels.ts, = training/classes.yaml), so they match whatever detector runs. Whether
 * a target is found on-device or sent to the cloud VLM depends on the active detector
 * (`isOnDeviceLabel`): with COCO-SSD `spectacles` or `keys` go to the cloud, with the India
 * model they are found on-device.
 * Romanized terms match on word boundaries; native-script terms match as substrings. The
 * first matching entry wins, so more specific entries (e-rickshaw) come before general ones.
 */
interface LexiconEntry {
  label: string;
  terms: readonly string[];
}

export const OBJECT_LEXICON: readonly LexiconEntry[] = [
  {
    label: 'phone',
    terms: ['cell phone', 'cellphone', 'phone', 'mobile', 'फोन', 'मोबाइल', 'ફોન', 'મોબાઇલ'],
  },
  {
    label: 'bottle',
    terms: ['bottle', 'botal', 'bootal', 'pani', 'paani', 'water', 'बोतल', 'पानी', 'બોટલ', 'પાણી'],
  },
  {
    label: 'chair',
    terms: ['chair', 'kursi', 'khurshi', 'baithak', 'seat', 'कुर्सी', 'ખુરશી'],
  },
  {
    label: 'person',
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
  {
    label: 'spectacles',
    terms: [
      'glasses',
      'specs',
      'spectacles',
      'chashma',
      'chasma',
      'chashmo',
      'chashme',
      'ainak',
      'चश्मा',
      'ऐनक',
      'ચશ્મા',
    ],
  },
  {
    label: 'glass_cup',
    terms: ['cup', 'glass', 'gilas', 'chai', 'coffee', 'mug', 'pyala', 'कप', 'गिलास', 'કપ', 'ગ્લાસ'],
  },
  {
    label: 'keys',
    terms: ['keys', 'key', 'chabi', 'chaabi', 'chavi', 'chaavi', 'चाबी', 'ચાવી'],
  },
  {
    label: 'medicine_strip',
    terms: ['dawai', 'dawa', 'dava', 'davai', 'medicine', 'tablet', 'goli', 'दवाई', 'दवा', 'દવા'],
  },
  {
    label: 'currency_note',
    terms: ['paise', 'paisa', 'rupaye', 'rupiya', 'rupees', 'money', 'note', 'पैसे', 'नोट', 'રૂપિયા'],
  },
  { label: 'coin', terms: ['coin', 'sikka', 'sikko', 'सिक्का', 'સિક્કો'] },
  { label: 'wallet', terms: ['wallet', 'batua', 'paakit', 'बटुआ', 'પાકીટ'] },
  {
    label: 'bag',
    terms: [
      'backpack',
      'bag',
      'basta',
      'thela',
      'thaila',
      'jhola',
      'daptar',
      'handbag',
      'purse',
      'parse',
      'बैग',
      'बस्ता',
      'झोला',
      'पर्स',
      'બેગ',
    ],
  },
  { label: 'plate', terms: ['plate', 'thali', 'thaali', 'प्लेट', 'थाली', 'થાળી'] },
  { label: 'bowl', terms: ['bowl', 'katori', 'vaatki', 'vatki', 'कटोरी', 'વાટકી'] },
  { label: 'laptop', terms: ['laptop', 'computer', 'लैपटॉप'] },
  { label: 'remote', terms: ['remote', 'रिमोट'] },
  {
    label: 'book',
    terms: ['book', 'kitab', 'kitaab', 'pustak', 'chopdi', 'किताब', 'ચોપડી'],
  },
  { label: 'table', terms: ['table', 'mez', 'mej', 'टेबल', 'મેજ'] },
  { label: 'sofa', terms: ['couch', 'sofa', 'सोफा'] },
  { label: 'bed', terms: ['bed', 'palang', 'khaat', 'charpai', 'पलंग', 'खाट'] },
  { label: 'door', terms: ['door', 'darwaza', 'darwaja', 'darvajo', 'दरवाजा', 'दरवाज़ा', 'દરવાજો'] },
  { label: 'tv', terms: ['tv', 'television', 'टीवी'] },
  { label: 'refrigerator', terms: ['fridge', 'refrigerator', 'फ्रिज'] },
  { label: 'clock', terms: ['clock', 'ghadi', 'ghadiyal', 'घड़ी'] },
  { label: 'umbrella', terms: ['umbrella', 'chhata', 'chhatri', 'chata', 'छाता'] },
  { label: 'scissors', terms: ['scissors', 'kainchi', 'kaatar', 'कैंची', 'કાતર'] },
  { label: 'toilet', terms: ['toilet', 'washroom', 'bathroom', 'shauchalay', 'टॉयलेट'] },
  { label: 'bench', terms: ['bench', 'बेंच'] },
  { label: 'dog', terms: ['dog', 'kutta', 'kutto', 'kutro', 'कुत्ता', 'કૂતરો'] },
  {
    label: 'cow_buffalo',
    terms: ['cow', 'buffalo', 'gaay', 'bhains', 'bhens', 'गाय', 'भैंस', 'ગાય', 'ભેંસ'],
  },
  { label: 'cat', terms: ['cat', 'billi', 'biladi', 'बिल्ली', 'બિલાડી'] },
  {
    label: 'e_rickshaw',
    terms: ['e rickshaw', 'e-rickshaw', 'erickshaw', 'toto', 'battery rickshaw', 'ई रिक्शा'],
  },
  { label: 'cycle_rickshaw', terms: ['cycle rickshaw', 'cycle riksha', 'साइकिल रिक्शा'] },
  {
    label: 'auto_rickshaw',
    terms: ['auto', 'autorickshaw', 'rickshaw', 'riksha', 'tuk tuk', 'ऑटो', 'रिक्शा', 'રિક્ષા'],
  },
  { label: 'bicycle', terms: ['bicycle', 'cycle', 'saikil', 'साइकिल'] },
  {
    label: 'motorcycle_scooter',
    terms: ['motorcycle', 'motorbike', 'bike', 'scooter', 'scooty', 'activa', 'बाइक', 'स्कूटर'],
  },
  {
    label: 'car',
    terms: ['car', 'kaar', 'gaadi', 'gadi', 'gari', 'vahan', 'गाड़ी', 'ગાડી'],
  },
  { label: 'bus', terms: ['bus', 'बस'] },
  { label: 'truck', terms: ['truck', 'trak', 'ट्रक'] },
  { label: 'tractor', terms: ['tractor', 'ट्रैक्टर'] },
  { label: 'traffic_light', terms: ['signal', 'traffic light', 'सिग्नल'] },
];

/**
 * "Where / find" words. A query with one of these and a lexicon object is FIND_OBJECT even
 * when the object word also reads as an inspection cue ("dawai kahan hai", "paise kidhar
 * hain"); without them, "dawai pe kya likha hai" stays IDENTIFY_ITEM.
 */
const FIND_CUE =
  /(?:\b(?:kahan|kahaan|kaha|kidhar|kiddhar|where|kyan|kyaan|find|dhundo|dhoondo|dhundho|khojo|shodho)\b|कहाँ|कहां|किधर|ढूंढो|ક્યાં|શોધો)/iu;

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

/** True when COCO-SSD can detect this label (any naming; it is normalized first). */
export function isCocoLabel(label: string): boolean {
  return COCO_SSD_LABELS.has(normalizeLabel(label));
}

function findPayload(entry: LexiconEntry, language: LanguageTag, query: string): IntentPayload {
  const route: RouteTarget = isOnDeviceLabel(entry.label)
    ? 'EDGE_SPATIAL_BUFFER'
    : 'CLOUD_GEMINI_VLM';
  return payload('FIND_OBJECT', route, language, query, true, entry.label);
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
 * Questions about the surroundings ("samne kya hai", "what do you see", "aas paas kya hai").
 * Only these get the on-device scene summary; other unmatched speech is GENERAL_CHAT.
 */
const SCENE_CUE =
  /(?:\b(?:samne|saamne|samane|samnay|aage|aagey|aagal|agal|aas paas|aaspaas|aju baju|around|front|ahead|surrounding|surroundings|see|seeing|dekho|dekh|dekhte|dikh|dikhta|dikhai|dikhayi|nazar|scene|describe|chaaro|charo|room|kamra|kamre|yahan|idhar|ahiya)\b|सामने|आगे|आसपास|देखो|दिख|यहाँ|સામે|આગળ|આસપાસ|અહીં)/iu;

/**
 * Semantic intent router (TRD §6.1, hardened):
 *   acknowledgement → privacy → clearance → identify → find object → scene summary → chat.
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

  if (FIND_CUE.test(query)) {
    const wanted = findLexiconEntry(query);
    if (wanted) return findPayload(wanted, language, query);
  }

  if (IDENTIFY.test(query)) {
    return payload('IDENTIFY_ITEM', 'CLOUD_GEMINI_VLM', language, query, true);
  }

  const entry = findLexiconEntry(query);
  if (entry) return findPayload(entry, language, query);

  if (SCENE_CUE.test(query)) {
    return payload('SCENE_SUMMARY', 'EDGE_SPATIAL_BUFFER', language, query, true);
  }
  // Anything else ("hello", "aaj mausam kaisa hai", "tell me a joke") is conversation:
  // small talk is answered on the device first, the rest by the cloud chat.
  return payload('GENERAL_CHAT', 'CLOUD_GEMINI_VLM', language, query, true);
}

// ───────────────────────────── memory intents (v2 §2.3) ─────────────────────────────

/**
 * Memory commands and questions. Kept separate from `RecognizedIntentType` (a shared
 * contract); the QueryEngine checks these before the classic router.
 */
export type MemoryIntentKind =
  | 'WHERE_AM_I'
  | 'WHERE_SITTING'
  | 'TEACH_OBJECT'
  | 'NAME_PLACE'
  | 'FORGET_ALL'
  | 'FORGET_PLACE'
  | 'FOLLOW_UP'
  | 'RECALL_SUMMARY';

export type FollowUpSide = 'left' | 'right' | 'ahead' | 'behind' | 'near';

export interface MemoryIntent {
  kind: MemoryIntentKind;
  /** Taught object or place name (TEACH_OBJECT, NAME_PLACE, FORGET_PLACE). */
  name?: string;
  /** Canonical lexicon label for a taught name ("chashma" → "glasses"). */
  canonical?: string;
  direction?: FollowUpSide;
}

const WAKE_WORD =
  /^(?:hey |ok |okay )?(?:drishti|drashti|dristi|drushti|drishty|drishtee)\b[\s,]*/u;

function stripWakeWord(query: string): string {
  return query.replace(WAKE_WORD, '').trim();
}

const POSSESSIVE_WORD =
  /\b(?:mera|meri|mere|apna|apni|apne|hamara|hamari|my|our|maru|marun|mari|maro|mara|maaru|maari)\b\s*/gu;

/** Trims possessives and filler from a spoken name: "mera ghar" → "ghar". */
function cleanName(raw: string): string {
  return raw
    .replace(POSSESSIVE_WORD, '')
    .replace(/\b(?:naam se|ke naam se|tarike|as|ko|ne|ka naam|nu naam)\b/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

const PLACE_WORDS = new Set([
  'ghar',
  'home',
  'house',
  'office',
  'daftar',
  'dukaan',
  'dukan',
  'shop',
  'school',
  'college',
  'hospital',
  'mandir',
  'kamra',
  'room',
  'jagah',
  'place',
]);

const POSTURE_WORD =
  /\b(?:baitha|baithi|baithe|baita|baiti|betha|bethi|betho|bethe|besi|sitting|seated|khada|khadi|khade|standing|ubho|ubha|ubhi)\b/u;
const WHERE_WORD = /\b(?:kahan|kahaan|kaha|kidhar|kis|kyan|kya|where|what|shu|su|kona|kai|kaun)\b/u;

const WHERE_AM_I = [
  /\bwhere am i\b/u,
  /\bwhere are we\b/u,
  /\b(?:main|mai|mein|hum|hun|hu)\b.*\b(?:kahan|kahaan|kaha|kidhar|kyan)\b.*\b(?:hoon|hun|hu|hoo|hain|chhun|chhu|chu|chun|chhie)\b/u,
  /\b(?:kaun ?si|konsi|kon si|kaunsa|konsa|kai|kayi|which|what) (?:jagah|jagha|jagya|place|room|kamra|kamre|ruum)\b/u,
  /\bkis (?:jagah|kamre)\b/u,
];

const TEACH = [
  /\b(?:yeh|ye|yah|yahi|is|isko|ise)\b (?:hai )?(?:mera|meri|mere|apna|apni) (.+?) (?:hai|he|h)\b/u,
  /\bthis is my (.+?)(?: remember(?: it| this)?)?$/u,
  /\b(?:aa|a) (?:maru|marun|mari|maro|mara|maaru|maari) (.+?) (?:che|chhe|chhe|chee)\b/u,
];

const NAME_PLACE = [
  /\b(?:is|iss|yeh|ye|yah) (?:jagah|jagha) ko (.+?) (?:yad|yaad) (?:rakho|rakhna|rakh lo|rakhiye|karo)\b/u,
  /\b(?:is|iss) (?:jagah|jagha) ka naam (.+?) (?:rakho|rakh do|rakhiye|hai)\b/u,
  /\b(?:is|iss) (?:jagah|jagha) ko (.+?) (?:naam do|naam se save karo|save karo|bulao)\b/u,
  /\b(?:remember|save|call|name) this place(?: as)? (.+)$/u,
  /\bthis place is (.+)$/u,
  /\b(?:aa|a) (?:jagya|jagyaa|jagyane|jagyaane)(?: ne)? (.+?) (?:tarike )?(?:yad|yaad) (?:rakho|rakhjo|rakh)\b/u,
  /\b(?:aa|a) (?:jagya|jagyaa)(?:nu| nu) naam (.+?) (?:rakho|rakhjo)\b/u,
];

const FORGET_ALL = [
  /\b(?:sab|sabkuch|saari|sari|saara|sara|poori|puri)\b.*\b(?:bhool|bhul|bhula|mita|mitao|mitado|delete|hatao)\w*/u,
  /\bforget (?:everything|all)\b/u,
  /\b(?:delete|erase|wipe|clear) (?:all|everything|my) ?(?:memory|memories|data)?\b/u,
  /\b(?:badhu|badhun|badhuj|badhuy|badhi)\b.*\b(?:bhuli|bhulo|bhul|bhusi|delete)\w*/u,
];

const FORGET_PLACE = [
  /\b(?:is|iss|yeh|ye) (?:jagah|jagha) ko (?:bhool|bhul)\w*/u,
  /\bforget this place\b/u,
  /\b(?:aa|a) (?:jagya|jagyaa|jagyane)(?: ne)? (?:bhuli|bhul)\w*/u,
  /^(.+?) (?:ko|ne) (?:bhool|bhul|bhuli) (?:jao|ja|jaao|do|jajo)\b/u,
  /^forget (?:the |my )?(.+?)(?: place)?$/u,
];

const FOLLOW_UP_PRONOUN =
  /\b(?:uske|usake|uski|usaki|uska|usaka|iske|isake|isaki|its|tena|teni|tenu|tene|eni|enu|ena)\b/u;
const FOLLOW_UP_LEAD = /^(?:aur|or|and|ane|to|then)\b/u;
const FOLLOW_UP_SIDES: ReadonlyArray<[FollowUpSide, RegExp]> = [
  ['left', /\b(?:left|baayein|baen|bayen|baaye|baye|bayan|dabi|dabe|daabi)\b/u],
  ['right', /\b(?:right|daayein|daen|dayen|daaye|daye|jamni|jamne|jamani)\b/u],
  ['behind', /\b(?:peeche|piche|pichhe|peechhe|behind|pachhal|pachal|pachhad)\b/u],
  ['ahead', /\b(?:aage|samne|saamne|front|aagal|agal|saame)\b/u],
  ['near', /\b(?:paas|pas|near|next to|beside|najik|paase|bagal)\b/u],
];

function followUpSide(query: string): FollowUpSide | null {
  for (const [side, re] of FOLLOW_UP_SIDES) if (re.test(query)) return side;
  return null;
}

/** "Kya yaad hai?", "what do you remember", "shu yaad che": a summary of memory. */
const RECALL_SUMMARY =
  /\b(?:(?:tumhe|tumko|aapko|tujhe)?\s*kya(?: kya)? yaad (?:hai|he|h|rakha|rakha hai)|what do you remember|what have you remembered|what did you remember|what is in your memory|(?:tamne )?shu (?:shu )?yaad (?:che|chhe))\b/u;

/** Recognizes memory questions and commands in Hindi / Hinglish, Gujarati and English. */
export function resolveMemoryIntent(text: string): MemoryIntent | null {
  const query = stripWakeWord(text.toLowerCase().replace(/\s+/gu, ' ').trim());
  if (query === '') return null;

  if (FORGET_ALL.some((re) => re.test(query))) return { kind: 'FORGET_ALL' };
  for (const re of FORGET_PLACE) {
    const m = re.exec(query);
    if (!m) continue;
    const name = m[1] ? cleanName(m[1]) : '';
    return name === '' ? { kind: 'FORGET_PLACE' } : { kind: 'FORGET_PLACE', name };
  }

  // Follow-ups: "aur uske left mein?", "what's to its right", "teni dabi baju shu che".
  const side = followUpSide(query);
  if (
    side &&
    (FOLLOW_UP_PRONOUN.test(query) || (FOLLOW_UP_LEAD.test(query) && query.split(' ').length <= 5))
  ) {
    return { kind: 'FOLLOW_UP', direction: side };
  }

  if (RECALL_SUMMARY.test(query)) return { kind: 'RECALL_SUMMARY' };

  if (POSTURE_WORD.test(query) && WHERE_WORD.test(query)) return { kind: 'WHERE_SITTING' };
  if (WHERE_AM_I.some((re) => re.test(query))) return { kind: 'WHERE_AM_I' };

  for (const re of NAME_PLACE) {
    const m = re.exec(query);
    const name = m?.[1] ? cleanName(m[1]) : '';
    if (name !== '') return { kind: 'NAME_PLACE', name };
  }

  for (const re of TEACH) {
    const m = re.exec(query);
    const name = m?.[1] ? cleanName(m[1]) : '';
    if (name === '' || /\b(?:kya|kaun|kaunsa|shu|su|what|which)\b/u.test(name)) continue;
    if (PLACE_WORDS.has(name)) return { kind: 'NAME_PLACE', name };
    const entry = findLexiconEntry(name);
    return entry
      ? { kind: 'TEACH_OBJECT', name, canonical: entry.label }
      : { kind: 'TEACH_OBJECT', name };
  }
  return null;
}

export type Confirmation = 'yes' | 'no';

const CONFIRM_YES =
  /^(?:haan|han|haa|ha|hanji|haanji|haan ji|han ji|ji|ji haan|ji han|yes|yeah|yep|haan mita do|han mita do|mita do|haa bhuli jao|ha bhuli jao)$/u;
const CONFIRM_NO =
  /^(?:nahi|nahin|nai|na|naa|no|nope|mat|mat karo|rehne do|rahne do|nako|cancel|ना)\b/u;

/** Answer to a yes/no confirmation prompt; null for anything else. */
export function resolveConfirmation(text: string): Confirmation | null {
  const query = stripWakeWord(text.toLowerCase().replace(/\s+/gu, ' ').trim());
  if (CONFIRM_YES.test(query)) return 'yes';
  if (CONFIRM_NO.test(query)) return 'no';
  return null;
}

const WHERE_QUESTION = /\b(?:kahan|kahaan|kaha|kidhar|kyan|kya|where|rakha|rakhi|rakhyo|rakhyu)\b/u;

/** "…kahan hai / kahan rakha tha / where is…": a location question about some object. */
export function isWhereQuestion(text: string): boolean {
  return WHERE_QUESTION.test(text.toLowerCase());
}

// ───────────────────────────── reading intents (v2 §2.5) ─────────────────────────────

/**
 * Reading modes: money, medicine, bus boards and "read this out". Kept separate from
 * `RecognizedIntentType` (a shared contract). The QueryEngine marks a classic payload with
 * `targetEntity: "reading:<KIND>"` so `intent:resolved` listeners can see the mode.
 */
export type ReadingIntentKind = 'CURRENCY' | 'MEDICINE' | 'BUS' | 'DOCUMENT_READ';

/**
 * Patterns run on cleaned text (lowercase, punctuation stripped, Indic script romanized by
 * cleanTranscript) and on raw text, so native-script phrases are listed too.
 * Order matters: medicine and bus win over money ("is dawai ki MRP kitne rupaye").
 */
const READING_PATTERNS: ReadonlyArray<[ReadingIntentKind, readonly RegExp[]]> = [
  [
    'MEDICINE',
    [
      /\b(?:kaun ?a?si|kon ?a?si|kaun ?a?sa|kon ?a?sa|kai|kayi|which|what) (?:dawai|dawa|dava|davai|dwai|medicine|tablet|goli)\b/u,
      /\b(?:dawai|dawa|dava|davai|medicine|tablet|goli)\b.*\b(?:naam|name|expiry|kaun ?a?si|kon ?a?si|kaun ?a?sa|kon ?a?sa|kai|kayi|which|what)\b/u,
      /\b(?:expiry|eksapayari|eksapaayari|ekspayari|expairi|eksapaayri)\b/u,
      /\bexpir(?:e|ed|y) date\b/u,
      /\b(?:mrp|expire)\b.*\b(?:dawai|dawa|dava|medicine)\b/u,
      /(?:कौन ?सी दवा|कौनसी दवाई|कौन सी दवाई|एक्सपायरी|કઈ દવા|એક્સપાયરી)/u,
    ],
  ],
  [
    'BUS',
    [
      /\b(?:kaun ?a?si|kon ?a?si|kaun ?a?sa|kon ?a?sa|kai|kayi|which|what) bus\b/u,
      /\bbus (?:number|no|nambar|nanbar|route)\b/u,
      /\bbus (?:ka|ko|nu|no|ni) (?:number|nambar|route)\b/u,
      /\b(?:number|route) (?:of )?(?:the |this |that )?bus\b/u,
      /\bbus\b.*\b(?:kahan|kaha|kyan|kidhar) (?:ja|jaa|jay|jaay|jati|jaati)\w*/u,
      /(?:कौन ?सी बस|बस नंबर|बस का नंबर|કઈ બસ|બસ નંબર)/u,
    ],
  ],
  [
    'CURRENCY',
    [
      /\b(?:kitne|kitna|kitni|kitane|ketla|ketala|ketli|ketlu|ketlaa|ketlani|ketalani|ketlano|ketalano|ketlana|ketalana)(?: \w+){0,2} (?:note|noto|nota|paise|paisa|paisaa|rupaye|rupiya|rupiye|rupees|rupee|sikke|sikka)\b/u,
      /\b(?:note|paise|paisa|rupaye|rupiya)\b.*\b(?:kitne|kitna|kitni|ketla|ketala|ketli)\b/u,
      /\b(?:paise|paisa|paisaa|note|noto|rupaye|rupiya|money|cash)\b \b(?:gino|gin do|gan|gano|ganjo|gani do|count)\b/u,
      /\bcount (?:the |my |this )?(?:money|cash|notes|coins)\b/u,
      /\bhow much (?:money|cash|is this note|is this|rupees)\b/u,
      /\b(?:which|what) (?:note|currency)\b/u,
      /\b(?:kaun ?a?si|kon ?a?si|kaun ?a?sa|kon ?a?sa|kai|kayi|which|what) note\b/u,
      /(?:कितने का नोट|कितने पैसे|कितने रुपये|पैसे गिनो|કેટલા રૂપિયા|કેટલાની નોટ|પૈસા ગણો)/u,
    ],
  ],
  [
    'DOCUMENT_READ',
    [
      /\b(?:padh|padhke|padhkar|parh|parhke|padho|padhiye) ?(?:ke|kar|kr)? (?:sunao|sunaiye|suna do|bolo|batao)\b/u,
      /\bread (?:this|it|that)? ?(?:out|aloud|to me)\b/u,
      /\bread (?:this|the) (?:page|letter|paper|document)\b/u,
      /\b(?:vanchi|vaanchi|vachi|vanchine|vaanchine) (?:sambhlavo|sambhalavo|sanbhalavo|sanbhlavo|sambhdavo|sambhado|sunavo|bolo)\b/u,
      /(?:पढ़ ?के सुनाओ|पढ़कर सुनाओ|पढ़ के सुनाइए|વાંચી સંભળાવો)/u,
    ],
  ],
];

/** Recognizes a reading request in Hindi / Hinglish, Gujarati or English; null otherwise. */
export function resolveReadingIntent(text: string): ReadingIntentKind | null {
  const query = stripWakeWord(text.toLowerCase().replace(/\s+/gu, ' ').trim());
  if (query === '') return null;
  for (const [kind, patterns] of READING_PATTERNS) {
    if (patterns.some((re) => re.test(query))) return kind;
  }
  return null;
}

const READING_TOKEN_PREFIX = 'reading:';
const READING_KINDS: ReadonlySet<string> = new Set([
  'CURRENCY',
  'MEDICINE',
  'BUS',
  'DOCUMENT_READ',
]);

/**
 * Re-targets a classic payload at the reading path when the query is a reading request.
 * Privacy commands and silent acknowledgements are never overridden.
 */
export function applyReadingIntent(base: IntentPayload): IntentPayload {
  if (base.intent === 'PRIVACY_TOGGLE' || base.intent === 'UNKNOWN_FALLBACK') return base;
  const kind = resolveReadingIntent(base.rawQuery);
  if (!kind) return base;
  return {
    ...base,
    intent: 'IDENTIFY_ITEM',
    routeTarget: 'CLOUD_GEMINI_VLM',
    targetEntity: `${READING_TOKEN_PREFIX}${kind}`,
  };
}

/** The reading kind a payload was marked with by applyReadingIntent, or null. */
export function readReadingIntent(payload: IntentPayload): ReadingIntentKind | null {
  const t = payload.targetEntity;
  if (!t?.startsWith(READING_TOKEN_PREFIX)) return null;
  const kind = t.slice(READING_TOKEN_PREFIX.length);
  return READING_KINDS.has(kind) ? (kind as ReadingIntentKind) : null;
}
