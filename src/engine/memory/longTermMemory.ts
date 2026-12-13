import { DRISHTI_CONFIG } from '../../config/constants';
import { haversineM, type GeoFix } from './geo';
import { parseRelations, type Relation } from './relations';
import type { RoomType } from './roomInference';
import type { MemoryStorage } from './storage';

export interface LayoutItem {
  label: string;
  bearingDeg: number | null;
  distanceSteps: number | null;
}

export interface NamedPlace {
  kind: 'place';
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  geo: { lat: number; lon: number; accuracyM: number } | null;
  roomType: RoomType | null;
  layout: LayoutItem[];
  usualSeat: { label: string; bearingDeg: number | null } | null;
}

/** Where something was, in terms the user understands. */
export interface PlaceStamp {
  placeId: string | null;
  placeName: string | null;
  roomType: RoomType | null;
}

export interface TaughtObject extends PlaceStamp {
  kind: 'taught';
  id: string;
  /** The user's word, e.g. "chashma", "dawai ka dabba". */
  name: string;
  /** Canonical label for the same thing ("glasses"), when the lexicon knows it. */
  canonical: string | null;
  /** The detector label of the bound track. */
  baseLabel: string;
  trackId: string | null;
  bearingDeg: number | null;
  distanceSteps: number | null;
  taughtAt: number;
  lastSeenAt: number;
  /** Anchors it was seen with ("on the table"); absent in records written before v2.1. */
  near?: Relation[];
}

export interface Sighting extends PlaceStamp {
  kind: 'seen';
  id: string;
  label: string;
  bearingDeg: number | null;
  distanceSteps: number | null;
  seenAt: number;
  /** Anchors it was seen with ("next to the sofa"); absent in records written before v2.1. */
  near?: Relation[];
}

type StoredRecord = NamedPlace | TaughtObject | Sighting;

function isRecord(value: unknown): value is StoredRecord {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as { kind?: unknown; id?: unknown };
  return (
    typeof r.id === 'string' && (r.kind === 'place' || r.kind === 'taught' || r.kind === 'seen')
  );
}

const keyOf = (r: StoredRecord): string => `${r.kind}:${r.id}`;

export interface LongTermMemoryOptions {
  now?: () => number;
  newId?: () => string;
}

export interface SightingInput {
  label: string;
  trackId?: string;
  bearingDeg: number | null;
  distanceSteps: number | null;
  near?: Relation[];
}

/**
 * L3 long-term memory: named places with their layout, user-taught objects, and the last
 * place/time each object was seen. Reads are synchronous from an in-RAM cache loaded once;
 * writes go through to (encrypted) storage in order. The privacy curtain disables writes but
 * never deletes; deletion ("sab bhool jao", per-place delete) always works.
 */
export class LongTermMemory {
  private readonly storage: MemoryStorage;
  private readonly now: () => number;
  private readonly newId: () => string;
  private readonly places = new Map<string, NamedPlace>();
  private readonly taught = new Map<string, TaughtObject>();
  private readonly seen = new Map<string, Sighting>(); // by label
  private readonly lastWrite = new Map<string, { at: number; placeKey: string }>();
  private writes: Promise<void> = Promise.resolve();
  private writesEnabled = true;
  private loaded = false;

  constructor(storage: MemoryStorage, options: LongTermMemoryOptions = {}) {
    this.storage = storage;
    this.now = options.now ?? (() => Date.now());
    this.newId = options.newId ?? (() => crypto.randomUUID());
  }

  async load(): Promise<void> {
    const keys = await this.storage.keys();
    for (const key of keys) {
      const value = await this.storage.get(key);
      if (!isRecord(value)) continue;
      if (value.kind !== 'place') value.near = parseRelations(value.near);
      // Anything written before load finished wins over the stored copy.
      if (value.kind === 'place' && !this.places.has(value.id)) this.places.set(value.id, value);
      if (value.kind === 'taught' && !this.taught.has(value.id)) this.taught.set(value.id, value);
      if (value.kind === 'seen') {
        const prev = this.seen.get(value.label);
        if (!prev || prev.seenAt < value.seenAt) this.seen.set(value.label, value);
      }
    }
    this.loaded = true;
  }

  isLoaded(): boolean {
    return this.loaded;
  }

  setWritesEnabled(enabled: boolean): void {
    this.writesEnabled = enabled;
  }

  canWrite(): boolean {
    return this.writesEnabled;
  }

  /** Resolves when every queued write has reached storage. */
  flush(): Promise<void> {
    return this.writes;
  }

  // ───────────────────────────── places ─────────────────────────────

  listPlaces(): NamedPlace[] {
    return [...this.places.values()];
  }

  getPlace(id: string): NamedPlace | null {
    return this.places.get(id) ?? null;
  }

  findPlaceByName(name: string): NamedPlace | null {
    const target = name.trim().toLowerCase();
    return this.listPlaces().find((p) => p.name === target) ?? null;
  }

  /** Saves (or re-saves) the current place under `name`. Null when writes are blocked. */
  namePlace(
    name: string,
    context: { geo: GeoFix | null; roomType: RoomType | null; layout: LayoutItem[] },
  ): NamedPlace | null {
    if (!this.writesEnabled) return null;
    const clean = name.trim().toLowerCase();
    const now = this.now();
    const existing = this.findPlaceByName(clean);
    const place: NamedPlace = {
      kind: 'place',
      id: existing?.id ?? this.newId(),
      name: clean,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      geo: context.geo
        ? { lat: context.geo.lat, lon: context.geo.lon, accuracyM: context.geo.accuracyM }
        : (existing?.geo ?? null),
      roomType: context.roomType ?? existing?.roomType ?? null,
      layout: context.layout.length > 0 ? context.layout : (existing?.layout ?? []),
      usualSeat: existing?.usualSeat ?? null,
    };
    this.places.set(place.id, place);
    this.persist(place);
    return place;
  }

  /** Merges newly seen anchors into a saved place's layout. */
  updateLayout(placeId: string, layout: readonly LayoutItem[]): void {
    const place = this.places.get(placeId);
    if (!place || !this.writesEnabled || layout.length === 0) return;
    const merged = new Map(place.layout.map((l) => [l.label, l]));
    for (const item of layout) merged.set(item.label, item);
    const next: NamedPlace = { ...place, layout: [...merged.values()], updatedAt: this.now() };
    this.places.set(placeId, next);
    this.persist(next);
  }

  updateUsualSeat(placeId: string, seat: { label: string; bearingDeg: number | null }): void {
    const place = this.places.get(placeId);
    if (!place || !this.writesEnabled) return;
    if (place.usualSeat?.label === seat.label && place.usualSeat.bearingDeg === seat.bearingDeg) {
      return;
    }
    const next: NamedPlace = { ...place, usualSeat: seat, updatedAt: this.now() };
    this.places.set(placeId, next);
    this.persist(next);
  }

  /**
   * Which saved place the user is in: GPS first (within radius + accuracy), else the visible
   * layout's similarity (Jaccard over labels) to a saved layout of the same room type.
   */
  matchPlace(query: {
    geo: GeoFix | null;
    labels: readonly string[];
    roomType: RoomType | null;
  }): NamedPlace | null {
    const m = DRISHTI_CONFIG.MEMORY;
    const places = this.listPlaces();
    if (query.geo) {
      const fix = query.geo;
      let best: { place: NamedPlace; d: number } | null = null;
      for (const p of places) {
        if (!p.geo) continue;
        const d = haversineM(fix, p.geo);
        const limit = m.NAMED_PLACE_RADIUS_M + Math.min(fix.accuracyM, 150);
        if (d <= limit && (!best || d < best.d)) best = { place: p, d };
      }
      if (best) return best.place;
    }
    const labels = new Set(query.labels);
    if (labels.size === 0) return null;
    let best: { place: NamedPlace; j: number } | null = null;
    for (const p of places) {
      if (p.layout.length === 0) continue;
      if (query.roomType && p.roomType && query.roomType !== p.roomType) continue;
      const saved = new Set(p.layout.map((l) => l.label));
      const inter = [...labels].filter((l) => saved.has(l)).length;
      const j = inter / new Set([...labels, ...saved]).size;
      if (j >= m.LAYOUT_MATCH_MIN_JACCARD && (!best || j > best.j)) best = { place: p, j };
    }
    return best?.place ?? null;
  }

  /** Deletes a saved place and everything remembered as being there. */
  async deletePlace(placeId: string): Promise<boolean> {
    const place = this.places.get(placeId);
    if (!place) return false;
    this.places.delete(placeId);
    this.remove(place);
    for (const t of [...this.taught.values()]) {
      if (t.placeId === placeId) {
        this.taught.delete(t.id);
        this.remove(t);
      }
    }
    for (const s of [...this.seen.values()]) {
      if (s.placeId === placeId) {
        this.seen.delete(s.label);
        this.remove(s);
      }
    }
    await this.flush();
    return true;
  }

  // ───────────────────────────── taught objects ─────────────────────────────

  listTaught(): TaughtObject[] {
    return [...this.taught.values()];
  }

  teach(input: {
    name: string;
    canonical: string | null;
    baseLabel: string;
    trackId: string | null;
    bearingDeg: number | null;
    distanceSteps: number | null;
    near?: Relation[];
    place: PlaceStamp;
  }): TaughtObject | null {
    if (!this.writesEnabled) return null;
    const name = input.name.trim().toLowerCase();
    const now = this.now();
    const existing = this.findTaughtByName(name);
    const obj: TaughtObject = {
      kind: 'taught',
      id: existing?.id ?? this.newId(),
      name,
      canonical: input.canonical,
      baseLabel: input.baseLabel,
      trackId: input.trackId,
      bearingDeg: input.bearingDeg,
      distanceSteps: input.distanceSteps,
      taughtAt: now,
      lastSeenAt: now,
      near: input.near ?? [],
      ...input.place,
    };
    this.taught.set(obj.id, obj);
    this.persist(obj);
    return obj;
  }

  findTaughtByName(name: string): TaughtObject | null {
    const target = name.trim().toLowerCase();
    return this.listTaught().find((t) => t.name === target || t.canonical === target) ?? null;
  }

  /** A taught object whose name occurs in the (cleaned) query, longest name first. */
  findTaughtInQuery(query: string): TaughtObject | null {
    const q = ` ${query.toLowerCase()} `;
    const hits = this.listTaught().filter((t) => q.includes(` ${t.name} `));
    if (hits.length === 0) return null;
    return hits.reduce((a, b) => (b.name.length > a.name.length ? b : a));
  }

  // ───────────────────────────── sightings ─────────────────────────────

  /**
   * Records "last seen here, now" for a label (throttled per label, but always written on a
   * place change) and refreshes any taught object bound to the same track.
   */
  recordSighting(input: SightingInput, place: PlaceStamp, at: number = this.now()): void {
    if (!this.writesEnabled) return;
    const placeKey = `${place.placeId ?? '-'}|${place.roomType ?? '-'}`;

    for (const t of this.taught.values()) {
      if (input.trackId === undefined || t.trackId !== input.trackId) continue;
      if (this.throttled(`taught:${t.id}`, placeKey, at)) continue;
      const next: TaughtObject = {
        ...t,
        ...place,
        bearingDeg: input.bearingDeg,
        distanceSteps: input.distanceSteps,
        lastSeenAt: at,
        near: input.near ?? t.near ?? [],
      };
      this.taught.set(t.id, next);
      this.persist(next);
    }

    if (this.throttled(`seen:${input.label}`, placeKey, at)) return;
    const prev = this.seen.get(input.label);
    const s: Sighting = {
      kind: 'seen',
      id: prev?.id ?? this.newId(),
      label: input.label,
      bearingDeg: input.bearingDeg,
      distanceSteps: input.distanceSteps,
      seenAt: at,
      near: input.near ?? [],
      ...place,
    };
    this.seen.set(input.label, s);
    this.persist(s);
  }

  lastSeen(label: string): Sighting | null {
    return this.seen.get(label.toLowerCase()) ?? null;
  }

  /** Every remembered sighting (one per label), most recent first. */
  listSightings(): Sighting[] {
    return [...this.seen.values()].sort((a, b) => b.seenAt - a.seenAt);
  }

  /** Forgets one sighting or taught object (the memory panel's per-item delete). */
  async forgetItem(kind: 'seen' | 'taught', id: string): Promise<boolean> {
    if (kind === 'taught') {
      const t = this.taught.get(id);
      if (!t) return false;
      this.taught.delete(id);
      this.lastWrite.delete(`taught:${id}`);
      this.remove(t);
    } else {
      const s = [...this.seen.values()].find((x) => x.id === id);
      if (!s) return false;
      this.seen.delete(s.label);
      this.lastWrite.delete(`seen:${s.label}`);
      this.remove(s);
    }
    await this.flush();
    return true;
  }

  // ───────────────────────────── wipe ─────────────────────────────

  /** "Drishti, sab bhool jao": deletes every long-term record. */
  async wipeAll(): Promise<void> {
    this.places.clear();
    this.taught.clear();
    this.seen.clear();
    this.lastWrite.clear();
    this.writes = this.writes.then(() => this.storage.clear()).catch(logWriteError);
    await this.writes;
  }

  // ───────────────────────────── internals ─────────────────────────────

  private throttled(key: string, placeKey: string, at: number): boolean {
    const last = this.lastWrite.get(key);
    const interval = DRISHTI_CONFIG.MEMORY.SIGHTING_WRITE_INTERVAL_MS;
    if (last && last.placeKey === placeKey && at - last.at < interval) return true;
    this.lastWrite.set(key, { at, placeKey });
    return false;
  }

  private persist(record: StoredRecord): void {
    const snapshot = structuredClone(record);
    this.writes = this.writes
      .then(() => this.storage.put(keyOf(snapshot), snapshot))
      .catch(logWriteError);
  }

  private remove(record: StoredRecord): void {
    const key = keyOf(record);
    this.writes = this.writes.then(() => this.storage.delete(key)).catch(logWriteError);
  }
}

function logWriteError(error: unknown): void {
  console.error('[Memory] long-term write failed:', error);
}
