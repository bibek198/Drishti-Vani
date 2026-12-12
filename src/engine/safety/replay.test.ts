import { describe, expect, it } from 'vitest';
import lateralJson from './fixtures/lateral-crossing-left.json?raw';
import { parseReplayLog, runReplay, summarizeReplays, formatReplaySummary } from './replay';
import { parkedCarJitterLog, syntheticReplayLogs, walkPastParkedCarsLog } from './replayFixtures';

describe('replay harness', () => {
  it('scores the synthetic clip set: full recall, no false alarms', () => {
    const summary = summarizeReplays(syntheticReplayLogs().map((log) => runReplay(log)));
    expect(summary.events).toBeGreaterThanOrEqual(3);
    expect(summary.recall).toBe(1);
    expect(summary.falseAlarms).toBe(0);
    expect(summary.falseAlarmsPerMin).toBe(0);
    expect(formatReplaySummary(summary)).toContain('TOTAL: recall 100.0%');
  });

  it('walking past parked cars with jitter and label flicker stays silent', () => {
    const report = runReplay(walkPastParkedCarsLog(120_000));
    expect(report.durationMs).toBe(120_000);
    expect(report.alerts).toHaveLength(0);
    expect(runReplay(parkedCarJitterLog()).alerts).toHaveLength(0);
  });

  it('counts alerts outside labelled events as false alarms per minute', () => {
    const log = parseReplayLog(JSON.parse(lateralJson));
    const labelled = runReplay(log);
    expect(labelled.recall).toBe(1);
    expect(labelled.events[0]?.tierMatched).toBe(true);
    expect(labelled.alerts[0]).toMatchObject({
      tier: 'DANGER',
      direction: 'LEFT',
      kind: 'VEHICLE',
    });

    const unlabelled = runReplay({ ...log, events: [] });
    expect(unlabelled.recall).toBeNull();
    expect(unlabelled.falseAlarms).toBe(1);
    expect(unlabelled.falseAlarmsPerMin).toBeCloseTo(1 / (3000 / 60_000));
  });

  it('reports a miss when the event kind does not match', () => {
    const log = parseReplayLog(JSON.parse(lateralJson));
    const report = runReplay({ ...log, events: [{ startMs: 0, endMs: 3000, kind: 'OBSTACLE' }] });
    expect(report.recall).toBe(0);
    expect(report.events[0]?.latencyMs).toBeNull();
  });

  it('validates log JSON with precise errors', () => {
    expect(() => parseReplayLog([])).toThrow(/JSON object/u);
    expect(() => parseReplayLog({ frameWidth: 640, frameHeight: 480, frames: [{ t: 0 }] })).toThrow(
      /frames\[0\]\.detections/u,
    );
    expect(() =>
      parseReplayLog({
        frameWidth: 640,
        frameHeight: 480,
        frames: [{ t: 0, detections: [{ class: 'car', score: 0.9, bbox: [1, 2, 3] }] }],
      }),
    ).toThrow(/bbox/u);
    expect(() =>
      parseReplayLog({ frameWidth: 640, frameHeight: 480, frames: [], events: [{ startMs: 0 }] }),
    ).toThrow(/events\[0\]/u);
  });
});
