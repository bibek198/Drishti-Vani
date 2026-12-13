import { angleDelta } from '../sensors/heading';
import type { WorldObservation } from './types';

/**
 * How one remembered object relates to another seen at the same moment, so memories are
 * connected: "chashma table ke upar", "chabi TV ke paas", "bottle sofa ke baayein".
 * Relations are stored with each sighting and spoken relative to the anchor object, which
 * stays true after the user turns (unlike "left of you").
 */
export type RelationKind = 'on' | 'next-to' | 'left-of' | 'right-of';

export interface Relation {
  /** Canonical label of the anchor object (sofa, table, tv …). */
  label: string;
  relation: RelationKind;
}

/** Furniture that things are put on. */
const SURFACES: ReadonlySet<string> = new Set([
  'table',
  'dining table',
  'desk',
  'bed',
  'sofa',
  'couch',
  'chair',
  'bench',
  'counter',
  'shelf',
]);

/** Good anchors: big, rarely moved, easy to find by hand or by asking. */
const ANCHOR_LABELS: ReadonlySet<string> = new Set([
  ...SURFACES,
  'tv',
  'refrigerator',
  'door',
  'toilet',
  'sink',
  'oven',
  'microwave',
  'laptop',
  'potted plant',
  'clock',
  'window',
]);

/** Within this bearing gap two objects are "next to" each other. */
const NEXT_TO_DEG = 12;
/** Up to this gap, a side relation (left-of / right-of) is still meaningful. */
const SIDE_MAX_DEG = 35;
/** Sightings older than this are not used as anchors. */
export const RELATION_MAX_AGE_MS = 2_000;
const MAX_RELATIONS = 2;

function horizontalOverlap(a: WorldObservation, b: WorldObservation): number {
  // Normalized box widths are not stored; approximate from area assuming similar aspect.
  const wa = Math.sqrt(Math.max(a.areaRatio, 0));
  const wb = Math.sqrt(Math.max(b.areaRatio, 0));
  const left = Math.max(a.xCenter - wa / 2, b.xCenter - wb / 2);
  const right = Math.min(a.xCenter + wa / 2, b.xCenter + wb / 2);
  return Math.max(0, right - left) / Math.max(1e-6, Math.min(wa, wb));
}

/** True when `item` sits on top of `surface` in the frame (smaller, above its bottom edge). */
function isOn(item: WorldObservation, surface: WorldObservation): boolean {
  if (!SURFACES.has(surface.label)) return false;
  if (item.areaRatio >= surface.areaRatio) return false;
  if (horizontalOverlap(item, surface) < 0.5) return false;
  // The item's base rests within the upper part of the surface's box.
  const surfaceTop = surface.bottom - Math.sqrt(surface.areaRatio);
  return item.bottom >= surfaceTop - 0.05 && item.bottom <= surface.bottom - 0.02;
}

/**
 * Relations of `item` to the anchors in `others` (same moment, world bearings), best first:
 * "on" a surface, then "next to", then left / right. At most two, never itself or its label.
 */
export function inferRelations(
  item: WorldObservation,
  others: readonly WorldObservation[],
): Relation[] {
  const candidates: Array<{ relation: Relation; rank: number }> = [];
  const seen = new Set<string>();
  for (const other of others) {
    if (other.trackId === item.trackId || other.label === item.label) continue;
    if (!ANCHOR_LABELS.has(other.label) || seen.has(other.label)) continue;
    if (Math.abs(other.timestamp - item.timestamp) > RELATION_MAX_AGE_MS) continue;
    const gap = angleDelta(other.bearingDeg, item.bearingDeg); // + = item is right of other
    const abs = Math.abs(gap);
    let relation: RelationKind | null = null;
    let rank = 0;
    if (isOn(item, other)) {
      relation = 'on';
      rank = 0;
    } else if (abs <= NEXT_TO_DEG) {
      relation = 'next-to';
      rank = 1 + abs / 100;
    } else if (abs <= SIDE_MAX_DEG) {
      relation = gap > 0 ? 'right-of' : 'left-of';
      rank = 2 + abs / 100;
    }
    if (relation === null) continue;
    seen.add(other.label);
    candidates.push({ relation: { label: other.label, relation }, rank });
  }
  return candidates
    .sort((a, b) => a.rank - b.rank)
    .slice(0, MAX_RELATIONS)
    .map((c) => c.relation);
}

/** Validates relations read back from storage (older records have none). */
export function parseRelations(value: unknown): Relation[] {
  if (!Array.isArray(value)) return [];
  const kinds: ReadonlySet<string> = new Set(['on', 'next-to', 'left-of', 'right-of']);
  const out: Relation[] = [];
  for (const v of value) {
    if (typeof v !== 'object' || v === null) continue;
    const r = v as { label?: unknown; relation?: unknown };
    if (typeof r.label === 'string' && typeof r.relation === 'string' && kinds.has(r.relation)) {
      out.push({ label: r.label, relation: r.relation as RelationKind });
    }
  }
  return out.slice(0, MAX_RELATIONS);
}
