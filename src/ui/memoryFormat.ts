import type { MemoryItemView } from '../engine/memory/memorySystem';
import type { Relation } from '../engine/memory/relations';
import type { RelativeDirection } from '../engine/sensors/heading';
import { spokenLabel } from '../engine/vision/labels';

/** Text for the memory panel (English UI; spoken answers are composed in the engine). */
export const ARROW: Readonly<Record<RelativeDirection, string>> = {
  left: '←',
  ahead: '↑',
  right: '→',
  behind: '↓',
};

const DIRECTION_TEXT: Readonly<Record<RelativeDirection, string>> = {
  left: 'on your left',
  ahead: 'ahead',
  right: 'on your right',
  behind: 'behind you',
};

const RELATION_TEXT: Readonly<Record<Relation['relation'], string>> = {
  on: 'on the',
  'next-to': 'next to the',
  'left-of': 'left of the',
  'right-of': 'right of the',
};

export function formatAge(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 5) return 'now';
  if (s < 60) return `${s} s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

/** "ahead, 2 steps · on the table" — where the item is, relative to the user and an anchor. */
export function describeItem(item: MemoryItemView): string {
  const parts: string[] = [];
  if (item.direction) {
    const steps =
      item.steps !== null && item.steps > 0
        ? `, ${Math.round(item.steps)} ${Math.round(item.steps) === 1 ? 'step' : 'steps'}`
        : '';
    parts.push(`${DIRECTION_TEXT[item.direction]}${steps}`);
  } else if (item.placeName) {
    parts.push(`in ${item.placeName}`);
  }
  const anchor = item.near[0];
  if (anchor) parts.push(`${RELATION_TEXT[anchor.relation]} ${spokenLabel(anchor.label, 'en-IN')}`);
  return parts.join(' · ');
}
