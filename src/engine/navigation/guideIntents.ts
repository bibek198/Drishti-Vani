import type { LanguageTag } from '../../contracts';
import { pickPhrase } from '../audio/language';
import { findLexiconEntry } from '../audio/intentRouter';
import { spokenLabel } from '../vision/labels';

/**
 * Voice commands for guide mode, in Hindi / Hinglish, Gujarati and English:
 *   start:  "guide karo", "rasta dikhao", "guide me", "navigation chalu karo"
 *   target: "darwaze tak le chalo", "kursi tak le chaliye", "take me to the door"
 *   stop:   "guide band karo", "stop guide"; while guiding also "ruko", "bas", "stop"
 * Input is a cleaned transcript (lowercase, romanized, no punctuation).
 */
export type GuideCommand =
  { kind: 'START'; target: string | null; targetWord: string | null } | { kind: 'STOP' };

const START =
  /\b(?:guide (?:karo|kariye|kijiye|chalu|shuru|on|start|mode)|start guid(?:e|ing)|guide me|rasta dikhao|rasta dikhaiye|raste me madad|raste mein madad|chalne me madad|chalne mein madad|help me walk|navigate me|navigation (?:chalu|shuru|on|start)|start navigation|rasto batavo|rasto dekhado)\b/u;

const STOP =
  /\b(?:guide (?:band|bandh|off|stop|ruko|rok|roko|khatam|bas)|stop guid(?:e|ing)|navigation (?:band|bandh|off|stop)|stop navigation)\b/u;

/** While guiding, a bare "ruko" / "bas" / "stop" ends it. */
const STOP_WHILE_ACTIVE =
  /^(?:ruko|ruk jao|ruk jaiye|bas|bas karo|stop|band karo|bandh karo|thamo|ubha raho)$/u;

const TO_TARGET: readonly RegExp[] = [
  /^(?:mujhe |muje )?(.+?) (?:tak|ke paas|ke pas|sudhi|pase) (?:le chalo|le chaliye|le chal|le jao|le jaiye|pahunchao|pahuchao|lai jao|lai chalo)\b/u,
  /\b(?:take me to|guide me to|lead me to|walk me to|bring me to|get me to) (?:the |a |my )?(.+)$/u,
];

export function resolveGuideCommand(cleaned: string, guideActive: boolean): GuideCommand | null {
  const query = cleaned.trim();
  if (query === '') return null;
  if (STOP.test(query)) return { kind: 'STOP' };
  if (guideActive && STOP_WHILE_ACTIVE.test(query)) return { kind: 'STOP' };
  for (const re of TO_TARGET) {
    const m = re.exec(query);
    const word = m?.[1]?.trim();
    if (!word) continue;
    const entry = findLexiconEntry(word);
    return { kind: 'START', target: entry?.label ?? null, targetWord: word };
  }
  if (START.test(query)) return { kind: 'START', target: null, targetWord: null };
  return null;
}

/** Said when the requested target is not something the camera model can find. */
export function composeTargetUnsupported(word: string, language: LanguageTag): string {
  return pickPhrase(
    {
      'hi-IN': `${word} main abhi pehchaan nahi sakti. Guide chalu hai, awaaz ki taraf chaliye.`,
      'gu-IN': `${word} hu atyare olkhi nathi shakti. Guide chalu che, avaaj taraf chalo.`,
      'en-IN': `I cannot recognise ${word} yet. Guide is on, walk toward the sound.`,
    },
    language,
  );
}

/** For logs and UI: the target in the user's language. */
export function targetName(label: string, language: LanguageTag): string {
  return spokenLabel(label, language);
}

/** Guide mode needs the camera; said when the privacy curtain is on. */
export function composeGuideNeedsCamera(language: LanguageTag): string {
  return pickPhrase(
    {
      'hi-IN': 'Guide ke liye camera chahiye. Pehle parda hatao boliye.',
      'gu-IN': 'Guide mate camera joie. Pehla parda hatavo bolo.',
      'en-IN': 'Guide needs the camera. Say curtain off first.',
    },
    language,
  );
}
