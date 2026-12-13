import { LANGUAGE_NAMES } from './prompt.ts';

export type Direction = 'left' | 'ahead' | 'right' | 'behind';

export interface SceneObject {
  label: string;
  direction: Direction;
  distanceSteps: number | null;
  lastSeenMsAgo: number;
}

export interface Turn {
  user: string;
  assistant: string;
}

/** Body of POST /api/inspect. Mirrors the client's GeminiInspectionInput extras. */
export interface InspectRequest {
  /** JPEG camera frame. Optional only in 'chat' mode (curtain on or camera off). */
  imageBase64?: string;
  query: string;
  language: string;
  sceneGraph?: SceneObject[];
  placeContext?: string;
  recentTurns?: Turn[];
  /** Reading mode (v2 §2.5). Absent means 'general'. */
  mode?: InspectMode;
}

/**
 * 'general' is the open-ended VLM answer about the frame, 'chat' a polite conversational
 * answer to any question (the frame is optional context); the others are reading modes.
 */
export type InspectMode = 'general' | 'chat' | 'currency' | 'medicine' | 'bus' | 'document';
/** Modes whose answer is strict JSON, validated here and returned as `structured`. */
export type StructuredMode = 'currency' | 'medicine' | 'bus';

export const INSPECT_MODES: readonly InspectMode[] = [
  'general',
  'chat',
  'currency',
  'medicine',
  'bus',
  'document',
];

export function isStructuredMode(mode: InspectMode | undefined): mode is StructuredMode {
  return mode === 'currency' || mode === 'medicine' || mode === 'bus';
}

export const LIMITS = {
  QUERY_CHARS: 500,
  PLACE_CHARS: 500,
  TURN_CHARS: 500,
  LABEL_CHARS: 64,
  SCENE_OBJECTS: 50,
  /** Accept a few extra turns from the client; only the last 3 reach the prompt. */
  TURNS: 10,
} as const;

const DIRECTIONS: ReadonlySet<string> = new Set(['left', 'ahead', 'right', 'behind']);
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export type Validation =
  { ok: true; value: InspectRequest } | { ok: false; status: 400 | 413; message: string };

/** Decoded byte length of a base64 string without decoding it. */
export function base64DecodedBytes(b64: string): number {
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - padding;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function boundedString(v: unknown, max: number): v is string {
  return typeof v === 'string' && v.length <= max;
}

function parseSceneGraph(v: unknown): SceneObject[] | string {
  if (!Array.isArray(v)) return 'sceneGraph must be an array';
  if (v.length > LIMITS.SCENE_OBJECTS)
    return `sceneGraph has more than ${LIMITS.SCENE_OBJECTS} objects`;
  const out: SceneObject[] = [];
  for (const item of v) {
    if (!isRecord(item)) return 'sceneGraph items must be objects';
    const { label, direction, distanceSteps, lastSeenMsAgo } = item;
    if (!boundedString(label, LIMITS.LABEL_CHARS) || label.trim() === '')
      return 'sceneGraph label is invalid';
    if (typeof direction !== 'string' || !DIRECTIONS.has(direction))
      return 'sceneGraph direction must be left, ahead, right or behind';
    if (
      distanceSteps !== null &&
      (typeof distanceSteps !== 'number' || !Number.isFinite(distanceSteps) || distanceSteps < 0)
    )
      return 'sceneGraph distanceSteps must be a non-negative number or null';
    if (typeof lastSeenMsAgo !== 'number' || !Number.isFinite(lastSeenMsAgo) || lastSeenMsAgo < 0)
      return 'sceneGraph lastSeenMsAgo must be a non-negative number';
    // Rebuild the object so unknown keys never reach the prompt.
    out.push({ label, direction: direction as Direction, distanceSteps, lastSeenMsAgo });
  }
  return out;
}

function parseTurns(v: unknown): Turn[] | string {
  if (!Array.isArray(v)) return 'recentTurns must be an array';
  if (v.length > LIMITS.TURNS) return `recentTurns has more than ${LIMITS.TURNS} turns`;
  const out: Turn[] = [];
  for (const item of v) {
    if (
      !isRecord(item) ||
      !boundedString(item.user, LIMITS.TURN_CHARS) ||
      !boundedString(item.assistant, LIMITS.TURN_CHARS)
    )
      return 'recentTurns items must be {user, assistant} strings';
    out.push({ user: item.user, assistant: item.assistant });
  }
  return out;
}

export function validateInspectBody(body: unknown, maxImageBytes: number): Validation {
  const bad = (message: string): Validation => ({ ok: false, status: 400, message });
  if (!isRecord(body)) return bad('body must be a JSON object');

  const { imageBase64, query, language, sceneGraph, placeContext, recentTurns, mode } = body;

  const imageOptional = mode === 'chat';
  const hasImage = imageBase64 !== undefined && imageBase64 !== null && imageBase64 !== '';
  if (hasImage || !imageOptional) {
    if (typeof imageBase64 !== 'string' || imageBase64 === '')
      return bad('imageBase64 is required');
    if (base64DecodedBytes(imageBase64) > maxImageBytes)
      return { ok: false, status: 413, message: `image exceeds ${maxImageBytes} bytes` };
    if (!BASE64.test(imageBase64)) return bad('imageBase64 must be plain base64 (no data: prefix)');
    // Every JPEG starts with FF D8 FF, which is "/9j/" in base64.
    if (!imageBase64.startsWith('/9j/')) return bad('image must be a JPEG');
  }

  if (typeof query !== 'string' || query.trim() === '') return bad('query is required');
  if (query.length > LIMITS.QUERY_CHARS) return bad(`query exceeds ${LIMITS.QUERY_CHARS} chars`);

  if (typeof language !== 'string' || !(language in LANGUAGE_NAMES))
    return bad('language is not supported');

  const value: InspectRequest = { query: query.trim(), language };
  if (typeof imageBase64 === 'string' && imageBase64 !== '') value.imageBase64 = imageBase64;

  if (sceneGraph !== undefined && sceneGraph !== null) {
    const parsed = parseSceneGraph(sceneGraph);
    if (typeof parsed === 'string') return bad(parsed);
    value.sceneGraph = parsed;
  }
  if (placeContext !== undefined && placeContext !== null) {
    if (!boundedString(placeContext, LIMITS.PLACE_CHARS))
      return bad(`placeContext must be a string of at most ${LIMITS.PLACE_CHARS} chars`);
    value.placeContext = placeContext;
  }
  if (recentTurns !== undefined && recentTurns !== null) {
    const parsed = parseTurns(recentTurns);
    if (typeof parsed === 'string') return bad(parsed);
    value.recentTurns = parsed;
  }
  if (mode !== undefined && mode !== null) {
    if (typeof mode !== 'string' || !(INSPECT_MODES as readonly string[]).includes(mode))
      return bad(`mode must be one of ${INSPECT_MODES.join(', ')}`);
    if (mode !== 'general') value.mode = mode as InspectMode;
  }
  return { ok: true, value };
}

// ───────────────────────────── structured answers (reading modes) ─────────────────────────────

export type Confidence = 'high' | 'medium' | 'low';
export type ReadingIssue = 'blurry' | 'partial' | 'folded' | 'none';

export interface CurrencyStructured {
  notes: Array<{ denomination: number; count: number; series?: 'new' | 'old' }>;
  coins: Array<{ denomination: number; count: number }>;
  confidence: Confidence;
  issue: ReadingIssue;
}

export interface MedicineStructured {
  name: string | null;
  strength: string | null;
  expiry: string | null;
  mrp: number | null;
  confidence: Confidence;
  issue: ReadingIssue;
}

export interface BusStructured {
  route: string | null;
  destination: string | null;
  confidence: Confidence;
  issue: ReadingIssue;
}

export type StructuredAnswer = CurrencyStructured | MedicineStructured | BusStructured;

const CONFIDENCES: ReadonlySet<string> = new Set(['high', 'medium', 'low']);
const ISSUES: ReadonlySet<string> = new Set(['blurry', 'partial', 'folded', 'none']);
/** More of one denomination than this in a single frame is not a credible reading. */
export const MAX_ITEM_COUNT = 100;
const MAX_ITEMS = 20;
const MAX_FIELD_CHARS = 80;

/** Parses model text as JSON, tolerating a ```json fence around it. */
export function parseModelJson(text: string): unknown {
  const unfenced = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  try {
    return JSON.parse(unfenced) as unknown;
  } catch {
    return undefined;
  }
}

function confidenceOf(v: unknown): Confidence | null {
  return typeof v === 'string' && CONFIDENCES.has(v) ? (v as Confidence) : null;
}

/** A missing issue means none; an unknown value is rejected. */
function issueOf(v: unknown): ReadingIssue | null {
  if (v === undefined || v === null) return 'none';
  return typeof v === 'string' && ISSUES.has(v) ? (v as ReadingIssue) : null;
}

/** Trimmed, control-free string; '' and null become null. undefined means invalid. */
function optionalText(v: unknown): string | null | undefined {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string') return undefined;
  // eslint-disable-next-line no-control-regex
  const t = v
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (t.length > MAX_FIELD_CHARS) return undefined;
  return t === '' ? null : t;
}

function parseItems(v: unknown, allowSeries: boolean): CurrencyStructured['notes'] | null {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > MAX_ITEMS) return null;
  const out: CurrencyStructured['notes'] = [];
  for (const item of v) {
    if (!isRecord(item)) return null;
    const { denomination, count, series } = item;
    if (typeof denomination !== 'number' || !Number.isInteger(denomination) || denomination <= 0)
      return null;
    if (
      typeof count !== 'number' ||
      !Number.isInteger(count) ||
      count < 0 ||
      count > MAX_ITEM_COUNT
    )
      return null;
    if (count === 0) continue;
    const entry: CurrencyStructured['notes'][number] = { denomination, count };
    if (allowSeries && (series === 'new' || series === 'old')) entry.series = series;
    out.push(entry);
  }
  return out;
}

function validateCurrency(v: Record<string, unknown>): CurrencyStructured | null {
  const notes = parseItems(v.notes, true);
  const coins = parseItems(v.coins, false);
  const confidence = confidenceOf(v.confidence);
  const issue = issueOf(v.issue);
  if (!notes || !coins || !confidence || !issue) return null;
  return {
    notes,
    coins: coins.map(({ denomination, count }) => ({ denomination, count })),
    confidence,
    issue,
  };
}

function validateMedicine(v: Record<string, unknown>): MedicineStructured | null {
  const name = optionalText(v.name);
  const strength = optionalText(v.strength);
  const expiry = optionalText(v.expiry);
  const confidence = confidenceOf(v.confidence);
  const issue = issueOf(v.issue);
  const mrp =
    v.mrp === null || v.mrp === undefined
      ? null
      : typeof v.mrp === 'number' && Number.isFinite(v.mrp) && v.mrp > 0 && v.mrp < 1e6
        ? v.mrp
        : undefined;
  if (
    name === undefined ||
    strength === undefined ||
    expiry === undefined ||
    mrp === undefined ||
    !confidence ||
    !issue
  )
    return null;
  return { name, strength, expiry, mrp, confidence, issue };
}

function validateBus(v: Record<string, unknown>): BusStructured | null {
  const route = optionalText(typeof v.route === 'number' ? String(v.route) : v.route);
  const destination = optionalText(v.destination);
  const confidence = confidenceOf(v.confidence);
  const issue = issueOf(v.issue);
  if (route === undefined || destination === undefined || !confidence || !issue) return null;
  return { route, destination, confidence, issue };
}

/**
 * Validates the model's JSON for a reading mode and rebuilds it, so unknown keys never reach
 * the client. Returns null when the shape is wrong: the caller treats that as a refusal, never
 * as a reading. Semantic checks (valid ₹ denominations, expiry vs today) are the client's job,
 * because the client composes what is spoken.
 */
export function validateStructured(mode: StructuredMode, value: unknown): StructuredAnswer | null {
  if (!isRecord(value)) return null;
  switch (mode) {
    case 'currency':
      return validateCurrency(value);
    case 'medicine':
      return validateMedicine(value);
    case 'bus':
      return validateBus(value);
  }
}

const NOTE_DENOMINATIONS: ReadonlySet<number> = new Set([10, 20, 50, 100, 200, 500, 2000]);
const COIN_DENOMINATIONS: ReadonlySet<number> = new Set([1, 2, 5, 10, 20]);

function isClear(s: { confidence: Confidence; issue: ReadingIssue }): boolean {
  return s.confidence !== 'low' && s.issue === 'none';
}

/**
 * Plain English `spokenAnswer` for clients that do not compose from `structured` (the web
 * client does, in the user's language). It follows the same rule: no amount, name or route
 * unless the reading is clear.
 */
export function summarizeStructured(mode: StructuredMode, s: StructuredAnswer): string {
  if (mode === 'currency') {
    const c = s as CurrencyStructured;
    const valid =
      c.notes.every((n) => NOTE_DENOMINATIONS.has(n.denomination)) &&
      c.coins.every((n) => COIN_DENOMINATIONS.has(n.denomination));
    const total = [...c.notes, ...c.coins].reduce((sum, n) => sum + n.denomination * n.count, 0);
    if (!isClear(c) || !valid || total === 0)
      return 'Not clear. Hold the note flat in front of the camera.';
    return `Total ${total} rupees.`;
  }
  if (mode === 'medicine') {
    const m = s as MedicineStructured;
    if (!isClear(m) || !m.name) return 'Not clear. Show the label to the camera.';
    const strength = m.strength ? ` ${m.strength}` : '';
    return `${m.name}${strength}. Expiry ${m.expiry ?? 'not readable'}.`;
  }
  const b = s as BusStructured;
  if (!isClear(b) || !b.route) return 'Not clear. Point the phone at the bus board.';
  return `Bus ${b.route}${b.destination ? ` to ${b.destination}` : ''}.`;
}
