import type { LanguageTag } from '../../contracts';
import { NATIVE_ALERT_NAMES, NATIVE_NAMES } from './nativeLabelNames';

/**
 * One canonical label space for the whole app, whichever detector runs.
 *
 * Canonical names are `training/classes.yaml` → `names` (the India-trained YOLO model emits
 * them as-is). COCO-SSD names are mapped onto them at ingest (`SpatialRingBuffer.ingestFrame`),
 * so the hazard engine, memory, the query engine and the HUD only ever see canonical labels.
 * COCO classes the India model does not have (cat, horse, fire hydrant, …) keep their COCO
 * name in snake_case (`fire_hydrant`), the same rule `training/merge_datasets.py` uses.
 */

// ───────────────────────────── canonical classes ─────────────────────────────

/** `training/classes.yaml` → `names`, in ID order. A test keeps this in sync with the YAML. */
export const CANONICAL_CLASSES = [
  'person',
  'car',
  'bus',
  'truck',
  'auto_rickshaw',
  'e_rickshaw',
  'motorcycle_scooter',
  'bicycle',
  'cycle_rickshaw',
  'tractor',
  'handcart',
  'cow_buffalo',
  'dog',
  'pole',
  'bollard',
  'pothole',
  'open_drain_manhole',
  'speed_breaker',
  'stairs_up',
  'stairs_down',
  'kerb_drop',
  'water_logging',
  'debris',
  'low_branch_wire',
  'signboard_low',
  'door',
  'chair',
  'table',
  'sofa',
  'bed',
  'bottle',
  'glass_cup',
  'plate',
  'phone',
  'keys',
  'spectacles',
  'bag',
  'medicine_strip',
  'currency_note',
  'coin',
  'tv',
  'laptop',
  'toilet',
  'sink',
  'refrigerator',
  'microwave',
  'oven',
  'book',
  'clock',
  'umbrella',
  'bowl',
  'potted_plant',
  'bench',
  'remote',
  'keyboard',
  'mouse',
  'scissors',
  'toothbrush',
  'traffic_light',
] as const;

export type CanonicalClass = (typeof CANONICAL_CLASSES)[number];

const CANONICAL_SET: ReadonlySet<string> = new Set(CANONICAL_CLASSES);

export function isCanonicalClass(label: string): label is CanonicalClass {
  return CANONICAL_SET.has(label);
}

/** `training/classes.yaml` → `groups` (every class in exactly one group). */
export const CLASS_GROUPS = {
  person: ['person'],
  vehicle: [
    'car',
    'bus',
    'truck',
    'auto_rickshaw',
    'e_rickshaw',
    'motorcycle_scooter',
    'bicycle',
    'cycle_rickshaw',
    'tractor',
    'handcart',
  ],
  animal: ['cow_buffalo', 'dog'],
  ground_hazard: [
    'pothole',
    'open_drain_manhole',
    'speed_breaker',
    'stairs_up',
    'stairs_down',
    'kerb_drop',
    'water_logging',
    'debris',
  ],
  head_height: ['low_branch_wire', 'signboard_low'],
  street_furniture: ['pole', 'bollard', 'bench', 'traffic_light'],
  indoor_furniture: ['door', 'chair', 'table', 'sofa', 'bed', 'toilet', 'sink', 'refrigerator'],
  personal_item: [
    'bottle',
    'glass_cup',
    'plate',
    'phone',
    'keys',
    'spectacles',
    'bag',
    'medicine_strip',
    'currency_note',
    'coin',
    'tv',
    'laptop',
    'microwave',
    'oven',
    'book',
    'clock',
    'umbrella',
    'bowl',
    'potted_plant',
    'remote',
    'keyboard',
    'mouse',
    'scissors',
    'toothbrush',
  ],
} as const satisfies Readonly<Record<string, readonly CanonicalClass[]>>;

export type ClassGroup = keyof typeof CLASS_GROUPS;

// ───────────────────────────── normalization ─────────────────────────────

/** The 80 COCO-SSD class names, as `@tensorflow-models/coco-ssd` emits them. */
export const COCO_SSD_CLASSES = [
  'person',
  'bicycle',
  'car',
  'motorcycle',
  'airplane',
  'bus',
  'train',
  'truck',
  'boat',
  'traffic light',
  'fire hydrant',
  'stop sign',
  'parking meter',
  'bench',
  'bird',
  'cat',
  'dog',
  'horse',
  'sheep',
  'cow',
  'elephant',
  'bear',
  'zebra',
  'giraffe',
  'backpack',
  'umbrella',
  'handbag',
  'tie',
  'suitcase',
  'frisbee',
  'skis',
  'snowboard',
  'sports ball',
  'kite',
  'baseball bat',
  'baseball glove',
  'skateboard',
  'surfboard',
  'tennis racket',
  'bottle',
  'wine glass',
  'cup',
  'fork',
  'knife',
  'spoon',
  'bowl',
  'banana',
  'apple',
  'sandwich',
  'orange',
  'broccoli',
  'carrot',
  'hot dog',
  'pizza',
  'donut',
  'cake',
  'chair',
  'couch',
  'potted plant',
  'bed',
  'dining table',
  'toilet',
  'tv',
  'laptop',
  'mouse',
  'remote',
  'keyboard',
  'cell phone',
  'microwave',
  'oven',
  'toaster',
  'sink',
  'refrigerator',
  'book',
  'clock',
  'vase',
  'scissors',
  'teddy bear',
  'hair drier',
  'toothbrush',
] as const;

/**
 * Names that differ from the canonical name after snake_casing. Keys are snake_case. Mirrors
 * `COCO_LABEL_MAP` in training/merge_datasets.py, plus a few legacy app labels and IDD
 * spellings so older stored memories and older exports still resolve.
 */
const ALIASES: Readonly<Record<string, CanonicalClass>> = {
  // COCO → India classes
  motorcycle: 'motorcycle_scooter',
  cell_phone: 'phone',
  couch: 'sofa',
  dining_table: 'table',
  cup: 'glass_cup',
  wine_glass: 'glass_cup',
  cow: 'cow_buffalo',
  backpack: 'bag',
  handbag: 'bag',
  suitcase: 'bag',
  // Legacy app labels and common spellings
  glasses: 'spectacles',
  autorickshaw: 'auto_rickshaw',
  auto: 'auto_rickshaw',
  erickshaw: 'e_rickshaw',
  toto: 'e_rickshaw',
  motorbike: 'motorcycle_scooter',
  scooter: 'motorcycle_scooter',
  buffalo: 'cow_buffalo',
  tvmonitor: 'tv',
  fridge: 'refrigerator',
  mobile: 'phone',
};

function snakeCase(label: string): string {
  return label
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/gu, '_');
}

/**
 * Maps any detector's class name (COCO-SSD, YOLO, a stored legacy label) to the canonical
 * label. Idempotent; canonical names pass through unchanged. Unknown names come back in
 * snake_case.
 */
export function normalizeLabel(label: string): string {
  const key = snakeCase(label);
  return ALIASES[key] ?? key;
}

// ───────────────────────────── on-device detectability ─────────────────────────────

/** Canonical labels COCO-SSD can produce. */
export const COCO_SSD_LABELS: ReadonlySet<string> = new Set(COCO_SSD_CLASSES.map(normalizeLabel));

let activeDetectorLabels: ReadonlySet<string> = COCO_SSD_LABELS;

/**
 * Tells the app which classes the running detector can see (the runtime calls this once the
 * detector is loaded). `null` restores the COCO-SSD default.
 */
export function setActiveDetectorLabels(labels: Iterable<string> | null): void {
  activeDetectorLabels =
    labels === null ? COCO_SSD_LABELS : new Set([...labels].map(normalizeLabel));
}

/**
 * True when the on-device detector can find this label, so FIND_OBJECT can answer from the
 * spatial buffer; otherwise the query goes to the cloud VLM. With COCO-SSD, `spectacles`,
 * `keys` or `currency_note` are cloud-only; with the India model they are on-device.
 */
export function isOnDeviceLabel(label: string): boolean {
  return activeDetectorLabels.has(normalizeLabel(label));
}

// ───────────────────────────── spoken names ─────────────────────────────

/**
 * Per-language spoken names. Partial on purpose: `LanguageTag` is being widened beyond
 * hi/gu/en, and a missing language falls back to `en-IN`. Romanized, as Indian TTS voices
 * read them; an article or "ek" is part of the name only where the reply templates need it.
 */
export type SpokenNames = Partial<Record<LanguageTag, string>> & { 'en-IN': string };

const n = (hi: string, gu: string, en: string): SpokenNames => ({
  'hi-IN': hi,
  'gu-IN': gu,
  'en-IN': en,
});

/** Name used in replies, scene summaries and memory answers. Covers every canonical class. */
export const SPOKEN_NAMES: Readonly<Record<CanonicalClass, SpokenNames>> = {
  person: n('ek vyakti', 'ek vyakti', 'a person'),
  car: n('gaadi', 'gaadi', 'car'),
  bus: n('bus', 'bus', 'bus'),
  truck: n('truck', 'truck', 'truck'),
  auto_rickshaw: n('auto', 'auto', 'auto'),
  e_rickshaw: n('e-rickshaw', 'e-rickshaw', 'e-rickshaw'),
  motorcycle_scooter: n('bike', 'bike', 'bike'),
  bicycle: n('cycle', 'cycle', 'bicycle'),
  cycle_rickshaw: n('rickshaw', 'rickshaw', 'cycle rickshaw'),
  tractor: n('tractor', 'tractor', 'tractor'),
  handcart: n('thela', 'laari', 'handcart'),
  cow_buffalo: n('gaay ya bhains', 'gaay ke bhens', 'cow or buffalo'),
  dog: n('kutta', 'kutro', 'dog'),
  pole: n('khamba', 'thambhlo', 'pole'),
  bollard: n('chhota khamba', 'nano thambhlo', 'bollard'),
  pothole: n('gaddha', 'khaado', 'pothole'),
  open_drain_manhole: n('khula naala', 'khulli gatar', 'open drain'),
  speed_breaker: n('speed breaker', 'speed breaker', 'speed breaker'),
  stairs_up: n('upar seedhiyan', 'upar pagathiya', 'stairs up'),
  stairs_down: n('neeche seedhiyan', 'neeche pagathiya', 'stairs down'),
  kerb_drop: n('footpath ka kinara', 'footpath no kinaro', 'kerb drop'),
  water_logging: n('bhara paani', 'bharayelu paani', 'standing water'),
  debris: n('malba', 'kachro', 'debris'),
  low_branch_wire: n('neechi daali ya taar', 'neechi daal ke taar', 'low branch or wire'),
  signboard_low: n('neecha board', 'neechu board', 'low signboard'),
  door: n('darwaza', 'darvajo', 'door'),
  chair: n('kursi', 'khurshi', 'chair'),
  table: n('table', 'table', 'table'),
  sofa: n('sofa', 'sofa', 'sofa'),
  bed: n('palang', 'palang', 'bed'),
  bottle: n('bottle', 'bottle', 'bottle'),
  glass_cup: n('glass ya cup', 'glass ke cup', 'glass or cup'),
  plate: n('plate', 'plate', 'plate'),
  phone: n('phone', 'phone', 'phone'),
  keys: n('chaabi', 'chavi', 'keys'),
  spectacles: n('chashma', 'chashma', 'glasses'),
  bag: n('bag', 'bag', 'bag'),
  medicine_strip: n('dawai ka patta', 'dava ni strip', 'medicine strip'),
  currency_note: n('rupaye ka note', 'rupiya ni note', 'currency note'),
  coin: n('sikka', 'sikko', 'coin'),
  tv: n('TV', 'TV', 'TV'),
  laptop: n('laptop', 'laptop', 'laptop'),
  toilet: n('toilet', 'toilet', 'toilet'),
  sink: n('sink', 'sink', 'sink'),
  refrigerator: n('fridge', 'fridge', 'fridge'),
  microwave: n('microwave', 'microwave', 'microwave'),
  oven: n('oven', 'oven', 'oven'),
  book: n('kitaab', 'chopdi', 'book'),
  clock: n('ghadi', 'ghadiyal', 'clock'),
  umbrella: n('chhata', 'chhatri', 'umbrella'),
  bowl: n('katori', 'vaatki', 'bowl'),
  potted_plant: n('gamla', 'kundu', 'plant'),
  bench: n('bench', 'bench', 'bench'),
  remote: n('remote', 'remote', 'remote'),
  keyboard: n('keyboard', 'keyboard', 'keyboard'),
  mouse: n('mouse', 'mouse', 'mouse'),
  scissors: n('kainchi', 'kaatar', 'scissors'),
  toothbrush: n('toothbrush', 'toothbrush', 'toothbrush'),
  traffic_light: n('signal', 'signal', 'traffic light'),
};

/** COCO-only classes the app still meets while COCO-SSD runs, and labels taught or asked for. */
const EXTRA_SPOKEN_NAMES: Readonly<Record<string, SpokenNames>> = {
  cat: n('billi', 'biladi', 'cat'),
  horse: n('ghoda', 'ghodo', 'horse'),
  sheep: n('bhed', 'gheta', 'sheep'),
  bird: n('chidiya', 'pakshi', 'bird'),
  fire_hydrant: n('hydrant', 'hydrant', 'fire hydrant'),
  parking_meter: n('parking meter', 'parking meter', 'parking meter'),
  stop_sign: n('board', 'board', 'stop sign'),
  wallet: n('batua', 'paakit', 'wallet'),
  train: n('train', 'train', 'train'),
};

/**
 * Short forms for the ≤ 5-word hazard alert ("Ruko! Daayein se auto!"). Every alert template
 * must stay within EMERGENCY.MAX_ALERT_WORDS (the call-out throws otherwise), so the class
 * word is at most two words in hi-IN / en-IN and one word in gu-IN, whose "Ubha raho! Daabi
 * thi …" already takes four. Classes not listed here have a short enough SPOKEN_NAMES entry.
 */
const ALERT_NAMES: Readonly<Record<string, SpokenNames>> = {
  person: n('vyakti', 'vyakti', 'person'),
  bicycle: n('cycle', 'cycle', 'cycle'),
  cycle_rickshaw: n('rickshaw', 'rickshaw', 'rickshaw'),
  handcart: n('thela', 'laari', 'cart'),
  cow_buffalo: n('gaay bhains', 'dhor', 'cattle'),
  bollard: n('khamba', 'thambhlo', 'bollard'),
  open_drain_manhole: n('khula naala', 'gatar', 'open drain'),
  speed_breaker: n('breaker', 'breaker', 'breaker'),
  stairs_up: n('upar seedhiyan', 'chadhaan', 'stairs up'),
  stairs_down: n('neeche seedhiyan', 'utaar', 'stairs down'),
  kerb_drop: n('kinara', 'kinaro', 'kerb'),
  water_logging: n('paani', 'paani', 'water'),
  low_branch_wire: n('neechi daali', 'daali', 'low branch'),
  signboard_low: n('board', 'board', 'signboard'),
  glass_cup: n('glass', 'glass', 'cup'),
  medicine_strip: n('dawai', 'dava', 'medicine'),
  currency_note: n('note', 'note', 'note'),
  fire_hydrant: n('hydrant', 'hydrant', 'hydrant'),
  parking_meter: n('meter', 'meter', 'meter'),
  stop_sign: n('board', 'board', 'signboard'),
};

export type SpokenForm = 'name' | 'alert';

function lookup(table: Readonly<Record<string, SpokenNames>>, label: string) {
  return Object.prototype.hasOwnProperty.call(table, label) ? table[label] : undefined;
}

/**
 * The one way to say a detected class out loud. Accepts any detector's label (it is
 * normalized first), picks the user's language, falls back to en-IN, then to the label itself
 * with underscores as spaces. `form: 'alert'` returns the ≤ 2-word hazard-alert form.
 */
/** Names for the seven languages beyond hi/gu/en, keyed by raw (COCO) or canonical label. */
function nativeLookup(
  table: Readonly<Record<string, Partial<Record<LanguageTag, string>>>>,
  raw: string,
  canonical: string,
  lang: LanguageTag,
): string | undefined {
  return (table[raw.toLowerCase()] ?? table[canonical])?.[lang];
}

export function spokenLabel(label: string, lang: LanguageTag, form: SpokenForm = 'name'): string {
  const canonical = normalizeLabel(label);
  const names =
    (form === 'alert' ? lookup(ALERT_NAMES, canonical) : undefined) ??
    lookup(SPOKEN_NAMES, canonical) ??
    lookup(EXTRA_SPOKEN_NAMES, canonical);
  const native =
    (form === 'alert' ? nativeLookup(NATIVE_ALERT_NAMES, label, canonical, lang) : undefined) ??
    nativeLookup(NATIVE_NAMES, label, canonical, lang);
  if (names) return names[lang] ?? native ?? names['en-IN'];
  if (native !== undefined) return native;
  const plain = canonical.replace(/_+/gu, ' ').trim();
  // Unknown label in an alert: hyphenate so it still counts as one word.
  return form === 'alert' ? plain.replace(/\s+/gu, '-') : plain;
}
