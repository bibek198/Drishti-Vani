import { describe, expect, it } from 'vitest';
import { ConversationMemory } from './conversation';

const subject = { label: 'bottle', bearingDeg: 30, distanceSteps: 2 };

describe('ConversationMemory', () => {
  it('keeps only the last 3 non-silent turns', () => {
    const c = new ConversationMemory();
    for (let i = 0; i < 5; i++) c.push({ user: `q${i}`, assistant: `a${i}`, subject: null, at: i });
    c.push({ user: 'ok', assistant: '', subject: null, at: 6 });
    expect(c.recent().map((t) => t.user)).toEqual(['q2', 'q3', 'q4']);
  });

  it('returns the latest subject while recent', () => {
    const c = new ConversationMemory();
    c.push({ user: 'bottle kahan', assistant: 'daayein', subject, at: 0 });
    c.push({ user: 'samne kya', assistant: 'kursi', subject: null, at: 1000 });
    expect(c.lastSubject(2000)).toEqual(subject);
    expect(c.lastSubject(10 * 60_000)).toBeNull();
    c.clear();
    expect(c.lastSubject(0)).toBeNull();
  });
});
