import { DRISHTI_CONFIG } from '../../config/constants';
import type { SpeechIngestionEvent } from '../../contracts';

export type AcousticRejectionReason = 'LOW_CONFIDENCE' | 'TOO_SHORT' | 'NO_ANCHOR';

export type AcousticVerdict = { valid: true } | { valid: false; reason: AcousticRejectionReason };

// Romanized interrogative / semantic anchors (TRD §5.3), extended with English query words.
const LATIN_ANCHORS =
  /\b(kya|kahan|kahaan|kidhar|su|shu|che|chhe|kyan|hai|rasta|rasto|saaf|saf|aage|aagal|agal|samne|samane|dekho|batao|padho|parho|bottle|botal|chair|kursi|note|rupaye|dawa|dava|curtain|parda|privacy|camera|clear|path|where|what|find|read|is|phone|front|ahead|naam|nam|ketla|ketala|kitne|kitane)\b/iu;
// Native-script anchors: Wispr Flow often returns Devanagari for Hindi. No \b for non-ASCII.
const NATIVE_ANCHORS =
  /(क्या|कहाँ|कहां|किधर|है|रास्ता|साफ|आगे|देखो|बताओ|पढ़ो|बोतल|कुर्सी|नोट|रुपये|दवा|पर्दा|શું|છે|ક્યાં|રસ્તો)/u;

/** Gate before intent routing: confidence floor, minimum length, semantic anchor. */
export function evaluateAcousticInput(
  event: Pick<SpeechIngestionEvent, 'confidence' | 'cleanedTranscript'>,
): AcousticVerdict {
  if (event.confidence < DRISHTI_CONFIG.AUDIO.MIN_SPEECH_CONFIDENCE) {
    return { valid: false, reason: 'LOW_CONFIDENCE' };
  }
  const cleaned = event.cleanedTranscript;
  if (cleaned.length < DRISHTI_CONFIG.AUDIO.MIN_UTTERANCE_CHAR_LENGTH) {
    return { valid: false, reason: 'TOO_SHORT' };
  }
  if (!LATIN_ANCHORS.test(cleaned) && !NATIVE_ANCHORS.test(cleaned)) {
    return { valid: false, reason: 'NO_ANCHOR' };
  }
  return { valid: true };
}

export function validateAcousticInput(
  event: Pick<SpeechIngestionEvent, 'confidence' | 'cleanedTranscript'>,
): boolean {
  return evaluateAcousticInput(event).valid;
}
