import { DRISHTI_CONFIG } from '../../config/constants';

export type RoomType =
  'bedroom' | 'living_room' | 'kitchen' | 'bathroom' | 'dining_room' | 'office' | 'street';

/**
 * Anchor objects → evidence per room type. Each label counts once per evaluation. Labels are
 * canonical (vision/labels.ts): India-model classes plus COCO-only extras (toaster,
 * stop_sign, …) that still arrive while COCO-SSD runs.
 */
const ANCHOR_WEIGHTS: Readonly<Record<string, Partial<Record<RoomType, number>>>> = {
  bed: { bedroom: 2 },
  toilet: { bathroom: 2 },
  sink: { bathroom: 0.6, kitchen: 0.6 },
  toothbrush: { bathroom: 0.8 },
  refrigerator: { kitchen: 2 },
  oven: { kitchen: 2 },
  microwave: { kitchen: 1.5 },
  toaster: { kitchen: 1 },
  tv: { living_room: 1, bedroom: 0.3 },
  sofa: { living_room: 1.2 },
  remote: { living_room: 0.4 },
  table: { dining_room: 1.2, kitchen: 0.3 },
  plate: { dining_room: 0.4, kitchen: 0.4 },
  laptop: { office: 0.6 },
  keyboard: { office: 0.6 },
  mouse: { office: 0.5 },
  car: { street: 0.8 },
  bus: { street: 1 },
  truck: { street: 1 },
  auto_rickshaw: { street: 1 },
  e_rickshaw: { street: 1 },
  cycle_rickshaw: { street: 1 },
  tractor: { street: 1 },
  handcart: { street: 0.8 },
  motorcycle_scooter: { street: 0.8 },
  bicycle: { street: 0.4 },
  cow_buffalo: { street: 0.8 },
  traffic_light: { street: 1.5 },
  pole: { street: 0.6 },
  bollard: { street: 1 },
  pothole: { street: 1.5 },
  open_drain_manhole: { street: 1.5 },
  speed_breaker: { street: 1.5 },
  kerb_drop: { street: 1 },
  stop_sign: { street: 1.5 },
  fire_hydrant: { street: 1 },
  parking_meter: { street: 1 },
};

/** Furniture and fixtures that orient a person inside a room. */
export const ANCHOR_LABELS: ReadonlySet<string> = new Set([
  'bed',
  'sofa',
  'chair',
  'bench',
  'tv',
  'table',
  'door',
  'refrigerator',
  'oven',
  'microwave',
  'sink',
  'toilet',
  'laptop',
  'potted_plant',
  'clock',
]);

/** Things a person sits on. */
export const SEAT_LABELS: ReadonlySet<string> = new Set([
  'chair',
  'sofa',
  'bed',
  'bench',
  'toilet',
]);

export interface RoomGuess {
  room: RoomType | null;
  score: number;
}

/** Scores every room type from the set of labels seen; null below ROOM_MIN_SCORE. */
export function inferRoomType(labels: Iterable<string>): RoomGuess {
  const seen = new Set(labels);
  const scores = new Map<RoomType, number>();
  for (const label of seen) {
    const weights = ANCHOR_WEIGHTS[label];
    if (!weights) continue;
    for (const [room, w] of Object.entries(weights) as Array<[RoomType, number]>) {
      scores.set(room, (scores.get(room) ?? 0) + w);
    }
  }
  if (seen.has('tv') && seen.has('sofa')) {
    scores.set('living_room', (scores.get('living_room') ?? 0) + 0.8);
  }
  let best: RoomGuess = { room: null, score: 0 };
  for (const [room, score] of scores) {
    if (score > best.score) best = { room, score };
  }
  return best.score >= DRISHTI_CONFIG.MEMORY.ROOM_MIN_SCORE ? best : { room: null, score: 0 };
}
