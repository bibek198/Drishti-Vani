import type { HazardDirection, HazardKind, HazardTier } from '../../contracts';
import { StaticEgoMotion, type WalkingState } from '../sensors/egoMotion';
import { SpatialRingBuffer, type RawDetection } from '../vision/spatialBuffer';
import { HazardEngine } from './hazardEngine';

/**
 * Offline replay harness (v2 spec Part 4, PHASE 0): runs the real tracker + hazard engine
 * over a recorded detection log and scores it against labelled events.
 *
 *   recall              = labelled events that got an alert / labelled events
 *   false alarms / min  = alerts outside every event window / log duration in minutes
 *
 * Log format (JSON):
 *   {
 *     "name": "optional",
 *     "frameWidth": 640, "frameHeight": 480,
 *     "frames": [ { "t": 0, "detections": [RawDetection…], "egoSpeedMps": 1.3?, "egoState": "WALKING"? } ],
 *     "events": [ { "startMs": 2000, "endMs": 5000, "tier": "DANGER"?, "kind": "VEHICLE"?, "label": "car"? } ]
 *   }
 * Frame `t` is milliseconds from the start of the clip. Without `egoState`, a frame with
 * `egoSpeedMps` counts as WALKING when the speed is above 0.2 m/s, otherwise STILL; frames
 * with neither are UNKNOWN (no ego-motion compensation).
 */

export interface ReplayFrame {
  t: number;
  detections: RawDetection[];
  egoSpeedMps?: number;
  egoState?: WalkingState;
}

/** A span of the clip in which the engine SHOULD alert. */
export interface ReplayEvent {
  id?: string;
  startMs: number;
  endMs: number;
  /** If set, an alert of at least this tier is needed for `tierMatched`. */
  tier?: HazardTier;
  /** If set, only an alert of this kind counts as a hit. */
  kind?: HazardKind;
  label?: string;
}

export interface ReplayLog {
  name?: string;
  frameWidth: number;
  frameHeight: number;
  frames: ReplayFrame[];
  events?: ReplayEvent[];
}

export interface ReplayAlert {
  t: number;
  trackId: string;
  label: string;
  tier: HazardTier;
  kind: HazardKind;
  direction: HazardDirection;
  pan: number;
  ttcSec: number | null;
  distanceM: number | null;
}

export interface ReplayEventResult {
  event: ReplayEvent;
  hit: boolean;
  tierMatched: boolean;
  /** Alert time minus event start, ms (null when missed). */
  latencyMs: number | null;
}

export interface ReplayReport {
  name: string;
  frames: number;
  durationMs: number;
  alerts: ReplayAlert[];
  events: ReplayEventResult[];
  /** null when the log has no labelled events. */
  recall: number | null;
  falseAlarms: number;
  falseAlarmsPerMin: number;
}

export interface ReplayOptions {
  /** An alert this long after an event's end still counts for it. Default 500 ms. */
  matchToleranceMs?: number;
}

const WALKING_SPEED_FLOOR_MPS = 0.2;
const TIER_RANK: Readonly<Record<HazardTier, number>> = { CAUTION: 1, DANGER: 2 };

function egoFor(frame: ReplayFrame): { state: WalkingState; speed: number } {
  const speed = frame.egoSpeedMps ?? 0;
  if (frame.egoState) return { state: frame.egoState, speed };
  if (frame.egoSpeedMps === undefined) return { state: 'UNKNOWN', speed: 0 };
  return { state: speed > WALKING_SPEED_FLOOR_MPS ? 'WALKING' : 'STILL', speed };
}

/** Runs one log through SpatialRingBuffer → HazardEngine and scores it. */
export function runReplay(log: ReplayLog, options: ReplayOptions = {}): ReplayReport {
  const tolerance = options.matchToleranceMs ?? 500;
  const ego = new StaticEgoMotion();
  const engine = new HazardEngine({ ego });
  const buffer = new SpatialRingBuffer();
  const alerts: ReplayAlert[] = [];

  const frames = [...log.frames].sort((a, b) => a.t - b.t);
  for (const frame of frames) {
    const e = egoFor(frame);
    ego.state = e.state;
    ego.speedMps = e.speed;
    const records = buffer.ingestFrame(frame.detections, log.frameWidth, log.frameHeight, frame.t);
    const decision = engine.evaluateFrame(records, frame.t);
    if (!decision) continue;
    const state = engine.latch(decision, '', frame.t);
    const a = decision.assessment;
    alerts.push({
      t: frame.t,
      trackId: decision.record.trackId,
      label: decision.record.label,
      tier: a.tier,
      kind: a.kind,
      direction: a.direction,
      pan: a.pan,
      ttcSec: state.ttcSec ?? null,
      distanceM: state.distanceM ?? null,
    });
  }

  const events = log.events ?? [];
  const inWindow = (alert: ReplayAlert, ev: ReplayEvent): boolean =>
    alert.t >= ev.startMs && alert.t <= ev.endMs + tolerance;

  const results: ReplayEventResult[] = events.map((event) => {
    const matching = alerts.filter(
      (a) => inWindow(a, event) && (event.kind === undefined || a.kind === event.kind),
    );
    const first = matching[0];
    const needed = event.tier ? TIER_RANK[event.tier] : 0;
    return {
      event,
      hit: first !== undefined,
      tierMatched: matching.some((a) => TIER_RANK[a.tier] >= needed),
      latencyMs: first ? first.t - event.startMs : null,
    };
  });
  const falseAlarms = alerts.filter((a) => !events.some((ev) => inWindow(a, ev))).length;

  const first = frames[0];
  const last = frames.at(-1);
  const durationMs = first && last ? last.t - first.t : 0;
  const minutes = durationMs / 60_000;
  return {
    name: log.name ?? 'replay',
    frames: frames.length,
    durationMs,
    alerts,
    events: results,
    recall: results.length === 0 ? null : results.filter((r) => r.hit).length / results.length,
    falseAlarms,
    falseAlarmsPerMin: minutes > 0 ? falseAlarms / minutes : falseAlarms,
  };
}

export interface ReplaySummary {
  reports: ReplayReport[];
  events: number;
  hits: number;
  recall: number | null;
  falseAlarms: number;
  durationMin: number;
  falseAlarmsPerMin: number;
}

/** Aggregates several clips (the Part 3 P0 exit test is computed over a whole clip set). */
export function summarizeReplays(reports: readonly ReplayReport[]): ReplaySummary {
  const events = reports.reduce((n, r) => n + r.events.length, 0);
  const hits = reports.reduce((n, r) => n + r.events.filter((e) => e.hit).length, 0);
  const falseAlarms = reports.reduce((n, r) => n + r.falseAlarms, 0);
  const durationMin = reports.reduce((n, r) => n + r.durationMs, 0) / 60_000;
  return {
    reports: [...reports],
    events,
    hits,
    recall: events === 0 ? null : hits / events,
    falseAlarms,
    durationMin,
    falseAlarmsPerMin: durationMin > 0 ? falseAlarms / durationMin : falseAlarms,
  };
}

const pct = (v: number | null): string => (v === null ? 'n/a' : `${(v * 100).toFixed(1)}%`);

/** Human-readable report (used by `npm run replay`). */
export function formatReplaySummary(summary: ReplaySummary): string {
  const lines: string[] = [];
  for (const r of summary.reports) {
    const hits = r.events.filter((e) => e.hit).length;
    lines.push(
      `${r.name}: ${r.frames} frames, ${(r.durationMs / 1000).toFixed(1)} s, ` +
        `events ${hits}/${r.events.length}, false alarms ${r.falseAlarms} ` +
        `(${r.falseAlarmsPerMin.toFixed(2)}/min)`,
    );
    for (const a of r.alerts) {
      const ttc = a.ttcSec === null ? '-' : `${a.ttcSec.toFixed(2)} s`;
      lines.push(
        `    ${(a.t / 1000).toFixed(2)} s  ${a.tier.padEnd(7)} ${a.kind.padEnd(8)} ` +
          `${a.label} (${a.trackId}) ${a.direction} pan=${a.pan.toFixed(2)} ttc=${ttc}`,
      );
    }
  }
  lines.push(
    `TOTAL: recall ${pct(summary.recall)} (${summary.hits}/${summary.events}), ` +
      `false alarms ${summary.falseAlarms} over ${summary.durationMin.toFixed(2)} min ` +
      `= ${summary.falseAlarmsPerMin.toFixed(2)}/min`,
  );
  return lines.join('\n');
}

// ───────────────────────────── parsing ─────────────────────────────

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const WALKING_STATES: readonly string[] = ['WALKING', 'STILL', 'UNKNOWN'];
const TIERS: readonly string[] = ['DANGER', 'CAUTION'];
const KINDS: readonly string[] = ['VEHICLE', 'ANIMAL', 'GROUND', 'OBSTACLE'];

function parseDetection(v: unknown, where: string): RawDetection {
  if (!isObject(v)) throw new Error(`${where}: detection must be an object`);
  const { bbox, score } = v;
  const cls = v.class;
  if (typeof cls !== 'string') throw new Error(`${where}: "class" must be a string`);
  if (!isNum(score)) throw new Error(`${where}: "score" must be a number`);
  if (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every(isNum)) {
    throw new Error(`${where}: "bbox" must be [x, y, width, height] in pixels`);
  }
  const [x, y, w, h] = bbox as [number, number, number, number];
  return { class: cls, score, bbox: [x, y, w, h] };
}

/** Validates an untrusted JSON value as a ReplayLog (throws with a precise message). */
export function parseReplayLog(json: unknown): ReplayLog {
  if (!isObject(json)) throw new Error('replay log must be a JSON object');
  const { frameWidth, frameHeight, frames, events, name } = json;
  if (!isNum(frameWidth) || !isNum(frameHeight) || frameWidth <= 0 || frameHeight <= 0) {
    throw new Error('"frameWidth" and "frameHeight" must be positive numbers');
  }
  if (!Array.isArray(frames)) throw new Error('"frames" must be an array');
  const parsedFrames: ReplayFrame[] = frames.map((f: unknown, i) => {
    const where = `frames[${i}]`;
    if (!isObject(f)) throw new Error(`${where} must be an object`);
    if (!isNum(f.t)) throw new Error(`${where}.t must be a number (ms)`);
    if (!Array.isArray(f.detections)) throw new Error(`${where}.detections must be an array`);
    const frame: ReplayFrame = {
      t: f.t,
      detections: f.detections.map((d: unknown, j) =>
        parseDetection(d, `${where}.detections[${j}]`),
      ),
    };
    if (f.egoSpeedMps !== undefined) {
      if (!isNum(f.egoSpeedMps)) throw new Error(`${where}.egoSpeedMps must be a number`);
      frame.egoSpeedMps = f.egoSpeedMps;
    }
    if (f.egoState !== undefined) {
      if (typeof f.egoState !== 'string' || !WALKING_STATES.includes(f.egoState)) {
        throw new Error(`${where}.egoState must be WALKING, STILL or UNKNOWN`);
      }
      frame.egoState = f.egoState as WalkingState;
    }
    return frame;
  });
  let parsedEvents: ReplayEvent[] | undefined;
  if (events !== undefined) {
    if (!Array.isArray(events)) throw new Error('"events" must be an array');
    parsedEvents = events.map((e: unknown, i) => {
      const where = `events[${i}]`;
      if (!isObject(e) || !isNum(e.startMs) || !isNum(e.endMs)) {
        throw new Error(`${where} needs numeric startMs and endMs`);
      }
      const ev: ReplayEvent = { startMs: e.startMs, endMs: e.endMs };
      if (typeof e.id === 'string') ev.id = e.id;
      if (typeof e.label === 'string') ev.label = e.label;
      if (e.tier !== undefined) {
        if (typeof e.tier !== 'string' || !TIERS.includes(e.tier)) {
          throw new Error(`${where}.tier must be DANGER or CAUTION`);
        }
        ev.tier = e.tier as HazardTier;
      }
      if (e.kind !== undefined) {
        if (typeof e.kind !== 'string' || !KINDS.includes(e.kind)) {
          throw new Error(`${where}.kind must be one of ${KINDS.join(', ')}`);
        }
        ev.kind = e.kind as HazardKind;
      }
      return ev;
    });
  }
  const log: ReplayLog = { frameWidth, frameHeight, frames: parsedFrames };
  if (typeof name === 'string') log.name = name;
  if (parsedEvents) log.events = parsedEvents;
  return log;
}
