import { describe, expect, it } from 'vitest';
import { inferRoomType } from './roomInference';

describe('inferRoomType', () => {
  it.each([
    [['bed'], 'bedroom'],
    [['tv', 'sofa'], 'living_room'],
    [['sofa'], 'living_room'],
    [['refrigerator'], 'kitchen'],
    [['oven', 'sink'], 'kitchen'],
    [['toilet', 'sink'], 'bathroom'],
    [['table', 'chair'], 'dining_room'],
    [['laptop', 'keyboard', 'mouse'], 'office'],
    [['bed', 'tv'], 'bedroom'],
    [['bus', 'traffic light'], 'street'],
  ])('%j → %s', (labels, room) => {
    expect(inferRoomType(labels).room).toBe(room);
  });

  it('returns null without enough evidence', () => {
    expect(inferRoomType(['bottle', 'cup']).room).toBeNull();
    expect(inferRoomType(['laptop']).room).toBeNull();
    expect(inferRoomType([]).room).toBeNull();
  });
});
