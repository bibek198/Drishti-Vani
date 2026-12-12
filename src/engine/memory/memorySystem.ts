import { DRISHTI_CONFIG } from '../../config/constants';
import type { DetectedObjectRecord, DrishtiEventBus, LanguageTag } from '../../contracts';
import { spokenLabel } from '../vision/labels';
import { angleDelta, relativeDirection, type HeadingSource } from '../sensors/heading';
import { ConversationMemory } from './conversation';
import type { GeoSource } from './geo';
import {
  LongTermMemory,
  type LayoutItem,
  type NamedPlace,
  type PlaceStamp,
  type TaughtObject,
} from './longTermMemory';
import {
  composeFollowUp,
  composeMemoryFind,
  composeNamePlaceDone,
  composeNoFollowUpSubject,
  composeTeachDone,
  composeTeachNothing,
  composeWhereAmI,
  composeWhereSitting,
  composeWritesBlocked,
  type MemoryRecall,
} from './memoryPhrases';
import { PlaceMemory, type PlaceState } from './placeMemory';
import { DeferredStorage, type MemoryStorage } from './storage';
import {
  isSpeakable,
  type CloudSceneItem,
  type ConversationSubject,
  type FollowUpDirection,
  type WorldObservation,
} from './types';
import { WorkingMemory } from './workingMemory';

/** A spoken answer plus the object it was about (for follow-ups). */
export interface MemoryAnswer {
  text: string;
  subject: ConversationSubject | null;
}

export interface MemorySystemOptions {
  heading: HeadingSource;
  geo?: GeoSource | null;
  /** Long-term store; a promise while IndexedDB is still opening. */
  storage: MemoryStorage | Promise<MemoryStorage>;
  now?: () => number;
  newId?: () => string;
}

/** Never persisted to long-term memory: people (privacy) and passing traffic (noise). */
const NOT_PERSISTED: ReadonlySet<string> = new Set([
  'person',
  ...DRISHTI_CONFIG.EMERGENCY.VEHICLE_CLASSES,
  'train',
  'airplane',
  'boat',
  'bird',
]);

const MAX_SCENE_GRAPH_ITEMS = 12;

/**
 * Memory facade (v2 spec §2.3): L1 working memory, L2 place memory, L3 encrypted long-term
 * memory and the last 3 conversation turns, behind one query API for the QueryEngine.
 * Fed by 'vision:frame'; the privacy curtain stops new writes but never deletes L3.
 */
export class MemorySystem {
  readonly working: WorkingMemory;
  readonly place: PlaceMemory;
  readonly longTerm: LongTermMemory;
  readonly conversation = new ConversationMemory();
  /** Resolves once long-term memory has been read from storage. */
  readonly ready: Promise<void>;

  private readonly heading: HeadingSource;
  private readonly geo: GeoSource | null;
  private readonly now: () => number;
  private readonly unsubscribers: Array<() => void> = [];
  private curtain = false;

  constructor(options: MemorySystemOptions) {
    this.heading = options.heading;
    this.geo = options.geo ?? null;
    this.now = options.now ?? (() => Date.now());
    this.working = new WorkingMemory({ heading: options.heading });
    const storage =
      options.storage instanceof Promise ? new DeferredStorage(options.storage) : options.storage;
    this.longTerm = new LongTermMemory(storage, {
      now: this.now,
      ...(options.newId ? { newId: options.newId } : {}),
    });
    this.place = new PlaceMemory({
      geo: this.geo,
      resolveNamedPlace: (q) => {
        const p = this.longTerm.matchPlace(q);
        return p ? { id: p.id, name: p.name } : null;
      },
      onPlaceChange: (next, previous, leftBehind) => {
        this.onPlaceChange(next, previous, leftBehind);
      },
    });
    this.ready = this.longTerm.load().catch((error: unknown) => {
      console.error('[Memory] could not load long-term memory:', error);
    });
  }

  /** Subscribes to vision frames and the privacy curtain; starts the sensors. */
  start(bus: DrishtiEventBus): void {
    if (this.unsubscribers.length > 0) return;
    this.heading.start();
    this.geo?.start();
    this.unsubscribers.push(
      bus.on('vision:frame', (frame) => {
        this.ingestFrame(frame.detections, frame.timestamp);
      }),
      bus.on('curtain:toggled', ({ enabled }) => {
        this.setCurtain(enabled);
      }),
    );
  }

  /** iOS compass permission; call inside a user gesture. */
  requestSensorPermission(): Promise<boolean> {
    return this.heading.requestPermission?.() ?? Promise.resolve(true);
  }

  stop(): void {
    this.unsubscribers.splice(0).forEach((u) => {
      u();
    });
    this.heading.stop();
    this.geo?.stop();
  }

  /** Privacy curtain: no new memories (L1 is dropped like the spatial buffer); L3 stays. */
  setCurtain(enabled: boolean): void {
    this.curtain = enabled;
    this.longTerm.setWritesEnabled(!enabled);
    if (enabled) this.working.clear();
  }

  ingestFrame(records: readonly DetectedObjectRecord[], timestamp: number): void {
    if (this.curtain) return;
    const frame = this.working.ingest(records, timestamp);
    this.place.update(frame, this.working.getAll(timestamp), this.heading.getHeading(), timestamp);

    const stamp = this.stamp();
    for (const o of frame) {
      if (!isSpeakable(o.confidence) || NOT_PERSISTED.has(o.label)) continue;
      this.longTerm.recordSighting(
        {
          label: o.label,
          trackId: o.trackId,
          bearingDeg: o.bearingDeg,
          distanceSteps: o.distanceSteps,
        },
        stamp,
        timestamp,
      );
    }

    const posture = this.place.getPosture();
    const named = this.place.getPlace().namedPlace;
    if (named && posture?.kind === 'sitting' && posture.seat) {
      this.longTerm.updateUsualSeat(named.id, {
        label: posture.seat.label,
        bearingDeg: Math.round(posture.seat.bearingDeg),
      });
    }
  }

  // ───────────────────────────── where am I / sitting ─────────────────────────────

  whereAmI(language: LanguageTag): MemoryAnswer {
    const p = this.place.getPlace();
    const text = composeWhereAmI(
      {
        placeName: p.namedPlace ? this.displayPlaceName(p.namedPlace.name) : null,
        roomType: p.roomType,
        hasGeo: (this.geo?.getFix() ?? null) !== null,
      },
      language,
    );
    return { text, subject: null };
  }

  whereSitting(language: LanguageTag): MemoryAnswer {
    const p = this.place.getPlace();
    const posture = this.place.getPosture();
    const heading = this.working.currentHeading();
    const seat = posture?.kind === 'sitting' ? posture.seat : null;
    const anchors = this.place.anchorsAround(seat?.trackId).filter((a) => a.label !== seat?.label);
    // Prefer an anchor the user is facing: "TV saamne hai".
    const anchor =
      anchors.find((a) => relativeDirection(a.bearingDeg, heading) === 'ahead') ?? anchors[0];
    const text = composeWhereSitting(
      {
        posture: posture?.kind ?? null,
        roomType: p.roomType,
        placeName: p.namedPlace ? this.displayPlaceName(p.namedPlace.name) : null,
        seatLabel: seat?.label ?? null,
        anchor: anchor
          ? { label: anchor.label, direction: relativeDirection(anchor.bearingDeg, heading) }
          : null,
      },
      language,
    );
    return { text, subject: anchor ? this.subjectOf(anchor) : null };
  }

  // ───────────────────────────── find ─────────────────────────────

  /**
   * Answers "X kahan hai / kahan rakha tha" from L1 (30 s, world bearing), then L2 (this
   * place), then L3 (last place and time). Null when nothing is remembered.
   */
  find(label: string, language: LanguageTag): MemoryAnswer | null {
    const now = this.now();
    const heading = this.working.currentHeading();
    const name = spokenLabel(label, language);

    const l1 = this.working.find(label, now);
    if (l1) {
      const o = l1.observation;
      const recall: MemoryRecall = {
        source: 'L1',
        direction: relativeDirection(o.bearingDeg, heading),
        steps: o.distanceSteps,
        ageMs: l1.ageMs,
        fresh: l1.fresh,
      };
      return { text: composeMemoryFind(name, recall, now, language), subject: this.subjectOf(o) };
    }

    const l2 = this.place.findInPlace(label);
    if (l2) {
      const recall: MemoryRecall = {
        source: 'L2',
        direction: relativeDirection(l2.bearingDeg, heading),
        steps: l2.distanceSteps,
        seenAt: l2.timestamp,
      };
      return { text: composeMemoryFind(name, recall, now, language), subject: this.subjectOf(l2) };
    }

    const l3 = this.longTerm.lastSeen(label);
    if (l3) {
      const here = this.isCurrentPlace(l3);
      const recall: MemoryRecall = {
        source: 'L3',
        seenAt: l3.seenAt,
        placeName: l3.placeName ? this.displayPlaceName(l3.placeName) : null,
        roomType: l3.roomType,
        direction:
          here && l3.bearingDeg !== null ? relativeDirection(l3.bearingDeg, heading) : null,
      };
      return {
        text: composeMemoryFind(name, recall, now, language),
        subject: {
          label,
          bearingDeg: here ? l3.bearingDeg : null,
          distanceSteps: here ? l3.distanceSteps : null,
        },
      };
    }
    return null;
  }

  /** A taught object named in the query ("mera chashma kahan hai"), if any. */
  findTaughtInQuery(query: string): TaughtObject | null {
    return this.longTerm.findTaughtInQuery(query);
  }

  /** Where a taught object is: live track if still in L1, else where it was last seen. */
  findTaught(obj: TaughtObject, language: LanguageTag): MemoryAnswer {
    const now = this.now();
    const heading = this.working.currentHeading();
    const live = obj.trackId ? this.working.getByTrackId(obj.trackId, now) : null;
    if (live) {
      const ageMs = Math.max(0, now - live.timestamp);
      const recall: MemoryRecall = {
        source: 'L1',
        direction: relativeDirection(live.bearingDeg, heading),
        steps: live.distanceSteps,
        ageMs,
        fresh: ageMs <= DRISHTI_CONFIG.MEMORY.L1_FRESH_MS,
      };
      return {
        text: composeMemoryFind(obj.name, recall, now, language),
        subject: { ...this.subjectOf(live), label: obj.baseLabel },
      };
    }
    const here = this.isCurrentPlace(obj);
    const recall: MemoryRecall = {
      source: 'L3',
      seenAt: obj.lastSeenAt,
      placeName: obj.placeName ? this.displayPlaceName(obj.placeName) : null,
      roomType: obj.roomType,
      direction:
        here && obj.bearingDeg !== null ? relativeDirection(obj.bearingDeg, heading) : null,
    };
    return {
      text: composeMemoryFind(obj.name, recall, now, language),
      subject: {
        label: obj.baseLabel,
        bearingDeg: here ? obj.bearingDeg : null,
        distanceSteps: here ? obj.distanceSteps : null,
      },
    };
  }

  // ───────────────────────────── teach / name / forget ─────────────────────────────

  /** "Yeh mera chashma hai": binds the name to the most central close object in view. */
  teach(name: string, canonical: string | null, language: LanguageTag): MemoryAnswer {
    if (!this.longTerm.canWrite()) return { text: composeWritesBlocked(language), subject: null };
    const now = this.now();
    const target = this.working.mostCentralClose(now, DRISHTI_CONFIG.MEMORY.TEACH_MAX_AGE_MS);
    if (!target || target.proximity === 'FAR') {
      return { text: composeTeachNothing(language), subject: null };
    }
    const taught = this.longTerm.teach({
      name,
      canonical,
      baseLabel: target.label,
      trackId: target.trackId,
      bearingDeg: Math.round(target.bearingDeg),
      distanceSteps: target.distanceSteps,
      place: this.stamp(),
    });
    if (!taught) return { text: composeWritesBlocked(language), subject: null };
    return { text: composeTeachDone(taught.name, language), subject: this.subjectOf(target) };
  }

  /** "Is jagah ko mera ghar yaad rakho". */
  namePlace(name: string, language: LanguageTag): MemoryAnswer {
    if (!this.longTerm.canWrite()) return { text: composeWritesBlocked(language), subject: null };
    const p = this.place.getPlace();
    const saved = this.longTerm.namePlace(name, {
      geo: this.geo?.getFix() ?? null,
      roomType: p.roomType === 'street' ? null : p.roomType,
      layout: this.layoutOf(this.place.getObjects()),
    });
    if (!saved) return { text: composeWritesBlocked(language), subject: null };
    this.place.refreshNamedPlace(this.now());
    return {
      text: composeNamePlaceDone(this.displayPlaceName(saved.name), language),
      subject: null,
    };
  }

  /** The saved place a forget command refers to: by name, else the current place. */
  resolvePlaceForForget(name: string | null): NamedPlace | null {
    if (name) {
      const exact = this.longTerm.findPlaceByName(name);
      if (exact) return exact;
      const bare = stripPossessive(name);
      return this.longTerm.listPlaces().find((p) => stripPossessive(p.name) === bare) ?? null;
    }
    const current = this.place.getPlace().namedPlace;
    return current ? this.longTerm.getPlace(current.id) : null;
  }

  /** "Sab bhool jao": wipes L1, L2, L3 and the conversation. */
  async forgetAll(): Promise<void> {
    this.working.clear();
    this.place.clear(this.now());
    this.conversation.clear();
    await this.longTerm.wipeAll();
  }

  async forgetPlace(placeId: string): Promise<boolean> {
    const ok = await this.longTerm.deletePlace(placeId);
    this.place.refreshNamedPlace(this.now());
    return ok;
  }

  displayPlaceName(name: string): string {
    return stripPossessive(name);
  }

  // ───────────────────────────── follow-up ─────────────────────────────

  /** "Aur uske left mein?": the nearest object on that side of the previous answer's object. */
  followUp(direction: FollowUpDirection, language: LanguageTag): MemoryAnswer {
    const now = this.now();
    const subject = this.conversation.lastSubject(now);
    if (!subject) return { text: composeNoFollowUpSubject(language), subject: null };
    const ref = subject.bearingDeg ?? this.working.currentHeading();
    const maxAngle = DRISHTI_CONFIG.MEMORY.FOLLOW_UP_MAX_ANGLE_DEG;

    const candidates = new Map<string, WorldObservation>();
    for (const o of [...this.place.getObjects(), ...this.working.getSpeakable(now)]) {
      candidates.set(o.trackId, o);
    }
    let best: { o: WorldObservation; score: number } | null = null;
    for (const o of candidates.values()) {
      const d = angleDelta(ref, o.bearingDeg);
      if (o.label === subject.label && Math.abs(d) < 8) continue; // the subject itself
      const steps = o.distanceSteps ?? 0;
      const subjSteps = subject.distanceSteps ?? 0;
      let ok: boolean;
      switch (direction) {
        case 'left':
          ok = d <= -2 && d >= -maxAngle;
          break;
        case 'right':
          ok = d >= 2 && d <= maxAngle;
          break;
        case 'near':
          ok = Math.abs(d) <= 30;
          break;
        case 'behind': // farther along the same line of sight
          ok = Math.abs(d) <= 15 && steps > subjSteps;
          break;
        case 'ahead': // between the user and the subject
          ok = Math.abs(d) <= 15 && steps < subjSteps;
          break;
      }
      if (!ok) continue;
      const score = Math.abs(d) + (now - o.timestamp) / 10_000;
      if (!best || score < best.score) best = { o, score };
    }
    if (!best) return { text: composeFollowUp(direction, null, language), subject };
    return {
      text: composeFollowUp(
        direction,
        { label: best.o.label, steps: best.o.distanceSteps },
        language,
      ),
      subject: this.subjectOf(best.o),
    };
  }

  // ───────────────────────────── cloud context ─────────────────────────────

  /** Speakable L1 objects as the Gemini scene graph, most recent first. */
  sceneGraph(): CloudSceneItem[] {
    const now = this.now();
    const heading = this.working.currentHeading();
    return this.working
      .getSpeakable(now)
      .slice(0, MAX_SCENE_GRAPH_ITEMS)
      .map((o) => ({
        label: o.label,
        direction: relativeDirection(o.bearingDeg, heading),
        distanceSteps: o.distanceSteps,
        lastSeenMsAgo: Math.max(0, now - o.timestamp),
      }));
  }

  /** One English line for the VLM: place, posture, anchors around the user. */
  placeContext(): string {
    const p = this.place.getPlace();
    const posture = this.place.getPosture();
    const heading = this.working.currentHeading();
    const parts: string[] = [];
    if (p.namedPlace) parts.push(`Saved place: ${this.displayPlaceName(p.namedPlace.name)}.`);
    if (p.roomType) parts.push(`Room: ${p.roomType.replace('_', ' ')}.`);
    if (posture?.kind === 'sitting' && posture.seat) {
      parts.push(`User is sitting on the ${posture.seat.label}.`);
    } else if (posture) {
      parts.push(`User is ${posture.kind}.`);
    }
    const anchors = this.place
      .anchorsAround(posture?.seat?.trackId)
      .slice(0, 4)
      .map((a) => `${a.label} ${relativeDirection(a.bearingDeg, heading)}`);
    if (anchors.length > 0) parts.push(`Around: ${anchors.join(', ')}.`);
    return parts.length > 0 ? parts.join(' ') : 'Unknown place.';
  }

  // ───────────────────────────── internals ─────────────────────────────

  private stamp(): PlaceStamp {
    const p = this.place.getPlace();
    return {
      placeId: p.namedPlace?.id ?? null,
      placeName: p.namedPlace?.name ?? null,
      roomType: p.roomType,
    };
  }

  private isCurrentPlace(s: PlaceStamp): boolean {
    const p = this.place.getPlace();
    if (p.roomType === null && p.namedPlace === null) return false;
    return s.placeId === (p.namedPlace?.id ?? null) && s.roomType === p.roomType;
  }

  private subjectOf(o: WorldObservation): ConversationSubject {
    return { label: o.label, bearingDeg: o.bearingDeg, distanceSteps: o.distanceSteps };
  }

  private layoutOf(objects: readonly WorldObservation[]): LayoutItem[] {
    const byLabel = new Map<string, LayoutItem>();
    for (const o of objects) {
      if (NOT_PERSISTED.has(o.label) || byLabel.has(o.label)) continue;
      byLabel.set(o.label, {
        label: o.label,
        bearingDeg: Math.round(o.bearingDeg),
        distanceSteps: o.distanceSteps,
      });
    }
    return [...byLabel.values()];
  }

  private onPlaceChange(
    _next: PlaceState,
    previous: PlaceState,
    leftBehind: readonly WorldObservation[],
  ): void {
    // Leaving a saved place: keep its layout up to date for indoor matching without GPS.
    if (previous.namedPlace && previous.roomType !== null) {
      this.longTerm.updateLayout(previous.namedPlace.id, this.layoutOf(leftBehind));
    }
  }
}

const POSSESSIVE =
  /^(mera|meri|mere|apna|apni|apne|hamara|hamari|my|our|maru|marun|mari|maro|mara|maaru|maari|amaru|aapnu)\s+/u;

/** "mera ghar" → "ghar" for speech ("Aap ghar mein hain"). */
export function stripPossessive(name: string): string {
  return name.trim().toLowerCase().replace(POSSESSIVE, '');
}
