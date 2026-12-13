import { describe, expect, it } from 'vitest';
import type { MemoryItemView } from '../engine/memory/memorySystem';
import { describeItem, formatAge } from './memoryFormat';

const item = (over: Partial<MemoryItemView>): MemoryItemView => ({
  key: 'k',
  forget: null,
  name: 'cup',
  label: 'cup',
  taught: false,
  live: false,
  direction: null,
  steps: null,
  ageMs: 0,
  placeName: null,
  near: [],
  ...over,
});

describe('memory panel text', () => {
  it('formats ages', () => {
    expect(formatAge(1_000)).toBe('now');
    expect(formatAge(30_000)).toBe('30 s ago');
    expect(formatAge(10 * 60_000)).toBe('10 min ago');
    expect(formatAge(3 * 3_600_000)).toBe('3 h ago');
    expect(formatAge(2 * 86_400_000)).toBe('2 d ago');
  });

  it('says where a thing is relative to the user and its anchor', () => {
    expect(
      describeItem(
        item({ direction: 'left', steps: 2, near: [{ label: 'table', relation: 'on' }] }),
      ),
    ).toBe('on your left, 2 steps · on the table');
    expect(describeItem(item({ direction: 'ahead', steps: 1 }))).toBe('ahead, 1 step');
    expect(
      describeItem(item({ placeName: 'ghar', near: [{ label: 'sofa', relation: 'next-to' }] })),
    ).toBe('in ghar · next to the sofa');
    expect(describeItem(item({}))).toBe('');
  });
});
