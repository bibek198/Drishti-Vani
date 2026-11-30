import { DRISHTI_CONFIG } from '../../config/constants';

export function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed === '' ? 0 : trimmed.split(/\s+/u).length;
}

/** Hard brevity cap: truncates to at most `maxWords` whitespace-delimited words. */
export function enforceWordLimit(
  text: string,
  maxWords: number = DRISHTI_CONFIG.AUDIO.MAX_RESPONSE_WORDS,
): string {
  const words = text.trim().split(/\s+/u).filter(Boolean);
  return words.slice(0, Math.max(0, maxWords)).join(' ');
}
