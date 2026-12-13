/**
 * Reply voice preference. 'natural' (default): replies are spoken by the cloud voice (Sarvam
 * Bulbul through the proxy) when it is configured and the user has given cloud consent, with
 * the device voice as an instant fallback. 'device': replies use the phone's own voices, and
 * the cloud voice is used only for languages the device cannot speak.
 */
export type VoicePreference = 'natural' | 'device';

const STORAGE_KEY = 'dv.voice';
const listeners = new Set<() => void>();
let memoryValue: VoicePreference = 'natural';

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function getVoicePreference(): VoicePreference {
  try {
    const v = storage()?.getItem(STORAGE_KEY);
    if (v === 'natural' || v === 'device') return v;
  } catch {
    // Blocked storage: fall through to the in-memory value.
  }
  return memoryValue;
}

export function setVoicePreference(value: VoicePreference): void {
  memoryValue = value;
  try {
    storage()?.setItem(STORAGE_KEY, value);
  } catch {
    // Private mode: the choice lasts for this page only.
  }
  listeners.forEach((l) => {
    l();
  });
}

export function subscribeVoicePreference(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
