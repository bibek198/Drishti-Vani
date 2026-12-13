import { isStructuredMode, type InspectRequest, type StructuredMode } from './validate.ts';

/**
 * VLM SYSTEM PROMPT from docs/V2-FIXES-AND-WORKFLOW.md (Part 3, Phase 3), verbatim.
 * Only the {placeholders} are replaced. Do not reword it here; change the spec first.
 */
export const VLM_SYSTEM_PROMPT_TEMPLATE = `You are Drishti, the eyes of a blind person in India. You receive one camera frame from a
chest-mounted phone, a list of detected objects with distance (metres) and direction, the
user's current place from memory, and the recent conversation.
Rules:
1. Answer in {language}, as an Indian speaker would say it naturally. Code-mixing is fine.
2. At most 2 short sentences, 20 words. No filler such as 'I see' or 'the image shows'.
3. Give directions as left/right/ahead/behind and distance in steps (1 step ≈ 0.7 m).
   Never say 'in the image'; speak from the user's point of view.
4. If anything is dangerous (vehicle, stairs, open drain, edge, fire, sharp object), say it
   FIRST.
5. Currency: state the exact ₹ denomination; if several, give the total. Medicine: name,
   strength, expiry. Buses: route number and destination.
6. If unsure, say so briefly and suggest a camera move ('thoda left ghumaiye'). Never guess
   about medicine, money or safety.
7. Use the memory context to answer 'where' questions even when the object is not in the
   frame, and say when it was last seen.
Detected objects: {scene_graph_json}
Place: {place_context}
Recent turns: {last_3_turns}
User: {query}`;

/**
 * BCP-47 tag → how the model should speak. The web client sends hi-IN, gu-IN and en-IN today;
 * the other v2 languages are accepted so the server does not block the Phase 3 rollout.
 */
export const LANGUAGE_NAMES: Readonly<Record<string, string>> = {
  'hi-IN': 'Hindi written in Roman script (Hinglish)',
  'gu-IN': 'Gujarati written in Roman script',
  'mr-IN': 'Marathi written in Roman script',
  'ta-IN': 'Tamil written in Roman script',
  'te-IN': 'Telugu written in Roman script',
  'bn-IN': 'Bengali written in Roman script',
  'kn-IN': 'Kannada written in Roman script',
  'ml-IN': 'Malayalam written in Roman script',
  'pa-IN': 'Punjabi written in Roman script',
  'en-IN': 'simple Indian English',
};

/** Spec: "the last 3 turns". */
export const MAX_PROMPT_TURNS = 3;

function sceneGraphJson(sceneGraph: InspectRequest['sceneGraph']): string {
  return JSON.stringify(sceneGraph ?? []);
}

function lastTurns(turns: InspectRequest['recentTurns']): string {
  const recent = (turns ?? []).slice(-MAX_PROMPT_TURNS);
  return recent.length === 0 ? 'none' : JSON.stringify(recent);
}

export function buildPrompt(req: InspectRequest): string {
  const values: Record<string, string> = {
    language: LANGUAGE_NAMES[req.language] ?? req.language,
    scene_graph_json: sceneGraphJson(req.sceneGraph),
    place_context: req.placeContext?.trim() ? req.placeContext.trim() : 'unknown',
    last_3_turns: lastTurns(req.recentTurns),
    query: req.query,
  };
  // One pass over the template, so text inside a value (for example a query that contains
  // "{language}") is never substituted again.
  return VLM_SYSTEM_PROMPT_TEMPLATE.replace(
    /\{(language|scene_graph_json|place_context|last_3_turns|query)\}/g,
    (_m, key: string) => values[key] ?? '',
  );
}

// ───────────────────────────── reading modes (v2 §2.5) ─────────────────────────────

const READING_RULES = `Return ONLY one JSON object matching the schema. No prose, no markdown.
Never guess: money and medicine must be read, not inferred. If any part is unreadable, set
confidence to "low" and name the problem in "issue" (blurry, partial or folded); use "none"
only when everything needed is clearly visible. Use null for any field you cannot read.`;

/**
 * Instructions for the structured reading modes. The answer is JSON, not speech: the client
 * composes the spoken sentence itself, so totals and expiry checks are never left to the model.
 */
export const READING_INSTRUCTIONS: Readonly<Record<StructuredMode, string>> = {
  currency: `You are reading Indian money (₹) in one camera frame for a blind person.
List every banknote and coin you can see with its denomination and how many of it there are.
Count each physical note or coin once. Notes are 10, 20, 50, 100, 200, 500 or 2000; coins are
1, 2, 5, 10 or 20. Mark a note's series "new" (Mahatma Gandhi New Series, 2016 onward) or
"old" when you can tell. If a note is folded, overlapping, cut off or blurred so that its
denomination is not certain, do not list a guess: set confidence "low" and the issue.
${READING_RULES}
Schema: {"notes":[{"denomination":number,"count":number,"series":"new"|"old"}],
"coins":[{"denomination":number,"count":number}],"confidence":"high"|"medium"|"low",
"issue":"blurry"|"partial"|"folded"|"none"}`,
  medicine: `You are reading a medicine strip, bottle or box in one camera frame for a blind person.
Read the brand or generic name, the strength (for example "500 mg"), the expiry date and the
MRP in rupees exactly as printed. Give expiry as "YYYY-MM" (expiry dates are printed as
month and year; "EXP 03/27" is "2027-03"). Do not use the manufacturing date (MFG) as expiry.
${READING_RULES}
Schema: {"name":string|null,"strength":string|null,"expiry":string|null,"mrp":number|null,
"confidence":"high"|"medium"|"low","issue":"blurry"|"partial"|"folded"|"none"}`,
  bus: `You are reading the route board of an Indian city bus in one camera frame for a blind
person. Read the route number (it may be in Devanagari, Gujarati or another Indian script;
write it with Latin digits and letters, for example "45A") and the destination, transliterated
into Latin script.
${READING_RULES}
Schema: {"route":string|null,"destination":string|null,"confidence":"high"|"medium"|"low",
"issue":"blurry"|"partial"|"folded"|"none"}`,
};

// ───────────────────────────── conversation ('chat' mode) ─────────────────────────────

export const CHAT_PROMPT_TEMPLATE = `You are Drishti, a warm, polite companion for a blind person in India. They spoke to
you by voice and will hear your reply through text-to-speech.
Rules:
1. Answer in {language}, as an Indian speaker would say it naturally. Code-mixing is fine.
2. Be kind and respectful. Answer the actual question, including general knowledge, small
   talk, advice and simple maths. At most 2 short sentences, 20 words. No emojis, lists or
   markdown.
3. {camera_rule}
4. If something in view is dangerous (vehicle, stairs, open drain, edge, fire), say it first.
5. Never invent facts: do not describe weather, time, places or things you were not given.
   You have no live data (weather, news, prices); say so in a few words and suggest a
   source, such as a weather app. For medical, legal or money decisions, suggest a
   trusted person or professional.
6. Directions are left/right/ahead/behind; distances in steps (1 step ≈ 0.7 m).
Detected objects: {scene_graph_json}
Place: {place_context}
Recent turns: {last_3_turns}
User: {query}`;

const CAMERA_RULE_WITH_FRAME =
  "A camera frame from the user's chest is attached. Use it only when the question is about " +
  "their surroundings; otherwise ignore it. Never say 'in the image'.";
const CAMERA_RULE_NO_FRAME =
  'The camera is off right now. If the question needs sight, say politely that the camera is off.';

export function buildChatPrompt(req: InspectRequest): string {
  const values: Record<string, string> = {
    language: LANGUAGE_NAMES[req.language] ?? req.language,
    camera_rule: req.imageBase64 ? CAMERA_RULE_WITH_FRAME : CAMERA_RULE_NO_FRAME,
    scene_graph_json: sceneGraphJson(req.sceneGraph),
    place_context: req.placeContext?.trim() ? req.placeContext.trim() : 'unknown',
    last_3_turns: lastTurns(req.recentTurns),
    query: req.query,
  };
  return CHAT_PROMPT_TEMPLATE.replace(
    /\{(language|camera_rule|scene_graph_json|place_context|last_3_turns|query)\}/g,
    (_m, key: string) => values[key] ?? '',
  );
}

/** Prompt for one request: the strict-JSON reading instruction, the chat prompt, or the spec VLM prompt. */
export function buildModePrompt(req: InspectRequest): string {
  if (req.mode === 'chat') return buildChatPrompt(req);
  if (isStructuredMode(req.mode)) {
    return `${READING_INSTRUCTIONS[req.mode]}
User question (context only): ${req.query}`;
  }
  return buildPrompt(req);
}
