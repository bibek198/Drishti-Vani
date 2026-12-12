import { DRISHTI_CONFIG } from '../../config/constants';
import type { GeoFix, GeoSource } from './geo';
import { ANCHOR_LABELS, SEAT_LABELS, inferRoomType, type RoomType } from './roomInference';
import { StationaryEstimator } from './stationary';
import { isSpeakable, type WorldObservation } from './types';

export interface NamedPlaceRef {
  id: string;
  name: string;
}

export interface PlaceContextQuery {
  geo: GeoFix | null;
  labels: readonly string[];
  roomType: RoomType | null;
}

export interface PlaceState {
  /** Changes whenever the named place or room type changes. */
  key: string;
  roomType: RoomType | null;
  namedPlace: NamedPlaceRef | null;
  outdoors: boolean;
  geo: GeoFix | null;
  since: number;
}

export type PostureKind = 'sitting' | 'standing' | 'moving';

export interface Posture {
  kind: PostureKind;
  /** The seat (chair / couch / bed …) when sitting. */
  seat: WorldObservation | null;
  since: number;
}

export interface PlaceMemoryOptions {
  geo?: GeoSource | null;
  /** L3 lookup: which saved place matches the current GPS fix / visible layout. */
  resolveNamedPlace?: (query: PlaceContextQuery) => NamedPlaceRef | null;
  /** `leftBehind`: what was seen in the previous place, captured before it is pruned. */
  onPlaceChange?: (next: PlaceState, previous: PlaceState, leftBehind: WorldObservation[]) => void;
}

/** Room inference only looks at what was seen recently, so walking into a new room wins fast. */
const ROOM_EVIDENCE_WINDOW_MS = 10_000;
const MAX_PLACE_OBJECTS = 60;
/** A seat must have been seen this recently to count as "under" the user. */
const SEAT_FRESH_MS = 1500;

function placeKey(named: NamedPlaceRef | null, room: RoomType | null): string {
  return `${named?.id ?? '-'}|${room ?? '-'}`;
}

/**
 * L2 session / place memory: which place the user is in (GPS outdoors, room type from anchor
 * objects indoors, saved places from L3), every object seen there, and whether the user is
 * sitting or standing and on what. Lives until the place changes.
 */
export class PlaceMemory {
  private readonly opts: PlaceMemoryOptions;
  private state: PlaceState;
  private readonly objects = new Map<string, WorldObservation>();
  private readonly stationary = new StationaryEstimator();
  private posture: Posture | null = null;
  private lastEval = Number.NEGATIVE_INFINITY;
  private pendingRoom: RoomType | null = null;
  private pendingCount = 0;

  constructor(options: PlaceMemoryOptions = {}) {
    this.opts = options;
    this.state = this.initialState(0);
  }

  /** Integrates one frame. `all` is the full L1 contents, `frame` this frame's observations. */
  update(
    frame: readonly WorldObservation[],
    all: readonly WorldObservation[],
    heading: number | null,
    now: number,
  ): void {
    for (const o of frame) {
      if (!isSpeakable(o.confidence)) continue;
      this.objects.set(o.trackId, o);
    }
    if (this.objects.size > MAX_PLACE_OBJECTS) {
      const oldest = [...this.objects.values()].sort((a, b) => a.timestamp - b.timestamp);
      for (const o of oldest.slice(0, this.objects.size - MAX_PLACE_OBJECTS)) {
        this.objects.delete(o.trackId);
      }
    }

    this.stationary.push(
      now,
      heading,
      new Map(frame.map((o) => [o.trackId, { x: o.xCenter, y: o.yCenter }])),
    );
    this.updatePosture(frame, now);

    if (now - this.lastEval >= DRISHTI_CONFIG.MEMORY.ROOM_EVAL_INTERVAL_MS) {
      this.lastEval = now;
      this.evaluatePlace(all, now);
    }
  }

  getPlace(): PlaceState {
    return this.state;
  }

  getPosture(): Posture | null {
    return this.posture;
  }

  /** Objects seen in the current place, most recent first. */
  getObjects(): WorldObservation[] {
    return [...this.objects.values()].sort((a, b) => b.timestamp - a.timestamp);
  }

  findInPlace(label: string): WorldObservation | null {
    const target = label.toLowerCase();
    return this.getObjects().find((o) => o.label === target) ?? null;
  }

  /** Anchor furniture around the user (excluding the seat), one per label, closest first. */
  anchorsAround(excludeTrackId?: string): WorldObservation[] {
    const byLabel = new Map<string, WorldObservation>();
    for (const o of this.getObjects()) {
      if (!ANCHOR_LABELS.has(o.label) || o.trackId === excludeTrackId) continue;
      const prev = byLabel.get(o.label);
      if (!prev || o.areaRatio > prev.areaRatio) byLabel.set(o.label, o);
    }
    return [...byLabel.values()].sort((a, b) => b.areaRatio - a.areaRatio);
  }

  /** Re-checks the saved-place match now (after naming or deleting a place). */
  refreshNamedPlace(now: number): void {
    this.lastEval = Number.NEGATIVE_INFINITY;
    this.evaluatePlace([...this.objects.values()], now, true);
  }

  clear(now = 0): void {
    this.objects.clear();
    this.stationary.clear();
    this.posture = null;
    this.pendingRoom = null;
    this.pendingCount = 0;
    this.lastEval = Number.NEGATIVE_INFINITY;
    this.state = this.initialState(now);
  }

  private initialState(now: number): PlaceState {
    return {
      key: placeKey(null, null),
      roomType: null,
      namedPlace: null,
      outdoors: false,
      geo: null,
      since: now,
    };
  }

  private evaluatePlace(all: readonly WorldObservation[], now: number, immediate = false): void {
    const recentLabels = all
      .filter((o) => isSpeakable(o.confidence) && now - o.timestamp <= ROOM_EVIDENCE_WINDOW_MS)
      .map((o) => o.label);
    const guess = inferRoomType(recentLabels).room;

    let room = this.state.roomType;
    if (guess !== null && guess !== room) {
      if (guess === this.pendingRoom) this.pendingCount += 1;
      else {
        this.pendingRoom = guess;
        this.pendingCount = 1;
      }
      const needed =
        room === null || immediate ? 1 : DRISHTI_CONFIG.MEMORY.ROOM_CHANGE_CONFIRMATIONS;
      if (this.pendingCount >= needed) {
        room = guess;
        this.pendingRoom = null;
        this.pendingCount = 0;
      }
    } else if (guess === room) {
      this.pendingRoom = null;
      this.pendingCount = 0;
    }

    const geo = this.opts.geo?.getFix() ?? null;
    const labels = [...new Set([...this.objects.values()].map((o) => o.label))];
    const named = this.opts.resolveNamedPlace?.({ geo, labels, roomType: room }) ?? null;

    const key = placeKey(named, room);
    const previous = this.state;
    if (key === previous.key) {
      this.state = { ...previous, geo, outdoors: room === 'street', namedPlace: named };
      return;
    }
    const leftBehind = this.getObjects();
    this.state = {
      key,
      roomType: room,
      namedPlace: named,
      outdoors: room === 'street',
      geo,
      since: now,
    };
    // A new room: what was seen in the old one no longer describes the surroundings.
    if (room !== previous.roomType && previous.roomType !== null) {
      for (const [id, o] of this.objects) {
        if (now - o.timestamp > ROOM_EVIDENCE_WINDOW_MS) this.objects.delete(id);
      }
      this.posture = null;
    }
    this.opts.onPlaceChange?.(this.state, previous, leftBehind);
  }

  private updatePosture(frame: readonly WorldObservation[], now: number): void {
    const still = this.stationary.isStationary(now);
    if (still === false) {
      if (this.posture?.kind !== 'moving')
        this.posture = { kind: 'moving', seat: null, since: now };
      return;
    }
    if (still === null) return;

    const m = DRISHTI_CONFIG.MEMORY;
    const seats = frame.filter(
      (o) =>
        SEAT_LABELS.has(o.label) &&
        isSpeakable(o.confidence) &&
        now - o.timestamp <= SEAT_FRESH_MS &&
        (o.bottom >= m.SEAT_MIN_BOTTOM || o.areaRatio >= m.SEAT_MIN_AREA) &&
        o.yCenter >= 0.5,
    );
    const seat =
      seats.length > 0 ? seats.reduce((a, b) => (b.areaRatio > a.areaRatio ? b : a)) : null;
    if (seat) {
      const sameSeat = this.posture?.kind === 'sitting' && this.posture.seat?.label === seat.label;
      this.posture = {
        kind: 'sitting',
        seat,
        since: sameSeat && this.posture ? this.posture.since : now,
      };
      return;
    }
    // Sitting persists while still: the seat often drops out of a chest camera's view.
    if (this.posture?.kind === 'sitting') return;
    if (this.posture?.kind !== 'standing')
      this.posture = { kind: 'standing', seat: null, since: now };
  }
}
