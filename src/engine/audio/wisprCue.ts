import type { LanguageTag } from '../../contracts';
import { pickPhraseWithLanguage } from './language';

export type WisprDevice = 'desktop' | 'mobile';

/**
 * Spoken right after Ask (volume triple-press, earbud button, shortcut) so a blind user knows
 * the app is ready for Wispr Flow: on desktop they hold the Wispr hotkey, on a phone they use
 * the Wispr bubble (which the Android shell taps for them).
 */
const CUES: Readonly<Record<WisprDevice, Partial<Record<LanguageTag, string>>>> = {
  desktop: {
    'hi-IN': 'Wispr Flow hotkey dabakar boliye',
    'gu-IN': 'Wispr Flow hotkey dabavi ne bolo',
    'en-IN': 'Hold the Wispr Flow hotkey and speak',
  },
  mobile: {
    'hi-IN': 'Wispr Flow bubble se boliye',
    'gu-IN': 'Wispr Flow bubble thi bolo',
    'en-IN': 'Speak using the Wispr Flow bubble',
  },
};

/** Said when Ask fires but no dictation field exists to receive Wispr Flow text. */
const NOT_READY: Partial<Record<LanguageTag, string>> = {
  'hi-IN': 'Wispr Flow abhi taiyaar nahi hai',
  'gu-IN': 'Wispr Flow haju taiyaar nathi',
  'en-IN': 'Wispr Flow is not ready yet',
};

export function wisprCue(
  device: WisprDevice,
  language: LanguageTag,
): { text: string; language: LanguageTag } {
  return pickPhraseWithLanguage(CUES[device], language);
}

export function wisprNotReady(language: LanguageTag): { text: string; language: LanguageTag } {
  return pickPhraseWithLanguage(NOT_READY, language);
}
