import { DRISHTI_CONFIG } from '../config/constants';

export type HapticPattern = keyof typeof DRISHTI_CONFIG.HAPTICS;

/** Non-visual confirmation channel (UI brief §5). Silently no-ops where unsupported. */
export function triggerHaptic(pattern: HapticPattern): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  try {
    navigator.vibrate([...DRISHTI_CONFIG.HAPTICS[pattern]]);
  } catch {
    // Graceful degradation on unsupported hardware
  }
}
