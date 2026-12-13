/**
 * Speaks demo answers: natural Sarvam voices through the app's proxy (POST /api/tts) when it is
 * running, otherwise the device's own speech voice. Nothing plays except after a click.
 */
import type { LanguageTag } from '../../contracts';
import { CloudVoice } from '../../engine/audio/cloudVoice';
import { getOrCreateDeviceId, resolveApiBaseUrl } from '../../engine/cloud/geminiClient';

let cloud: CloudVoice | null | undefined;
/** Set after the first failed cloud fetch (e.g. a static host with no proxy). */
let cloudDown = false;
let playing: HTMLAudioElement | null = null;
let audioCtx: AudioContext | null = null;

function synth(): SpeechSynthesis | null {
  return typeof speechSynthesis === 'undefined' ? null : speechSynthesis;
}

/** Same choice as the app: exact language, Hindi for Gujarati, then any Indian voice. */
function pickVoice(language: LanguageTag): SpeechSynthesisVoice | null {
  const voices = synth()?.getVoices() ?? [];
  const norm = (tag: string) => tag.replace('_', '-').toLowerCase();
  const want = language.toLowerCase();
  return (
    voices.find((v) => norm(v.lang) === want) ??
    voices.find((v) => norm(v.lang) === (language === 'gu-IN' ? 'hi-in' : want)) ??
    voices.find((v) => norm(v.lang).endsWith('-in')) ??
    null
  );
}

function cloudVoice(): CloudVoice | null {
  if (cloud === undefined) {
    const baseUrl = resolveApiBaseUrl(import.meta.env.VITE_API_BASE_URL);
    cloud =
      baseUrl === null
        ? null
        : new CloudVoice({
            baseUrl,
            getDeviceId: () => getOrCreateDeviceId(),
            hasLocalVoice: (l) => pickVoice(l) !== null,
            replyTimeoutMs: 2500,
          });
  }
  return cloudDown ? null : cloud;
}

export function stopSpeaking(): void {
  synth()?.cancel();
  if (playing) {
    playing.pause();
    playing = null;
  }
}

function playUrl(url: string, release: () => void): Promise<void> {
  return new Promise((resolve) => {
    const audio = new Audio(url);
    playing = audio;
    const done = (): void => {
      release();
      if (playing === audio) playing = null;
      resolve();
    };
    audio.onended = done;
    audio.onerror = done;
    audio.onpause = done;
    audio.play().catch(done);
  });
}

function speakDevice(text: string, language: LanguageTag): Promise<void> {
  const s = synth();
  if (!s) return Promise.resolve();
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = language;
    const voice = pickVoice(language);
    if (voice) u.voice = voice;
    u.onend = () => {
      resolve();
    };
    u.onerror = () => {
      resolve();
    };
    s.speak(u);
  });
}

/** Speak `text`; resolves when it has finished (or failed). Stops anything already playing. */
export async function speak(text: string, language: LanguageTag): Promise<void> {
  stopSpeaking();
  const voice = cloudVoice();
  if (voice) {
    const url = await voice.fetchClip(text, language).catch(() => null);
    if (url) {
      await playUrl(url, () => {
        voice.releaseClip(url);
      });
      return;
    }
    cloudDown = true;
  }
  await speakDevice(text, language);
}

/** Two short 880 Hz beeps, like the app's hazard tone. */
export function beep(): Promise<void> {
  try {
    audioCtx ??= new AudioContext();
    const ctx = audioCtx;
    void ctx.resume();
    for (const at of [0, 0.26]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 880;
      const t0 = ctx.currentTime + at;
      gain.gain.setValueAtTime(0, t0);
      gain.gain.linearRampToValueAtTime(0.14, t0 + 0.015);
      gain.gain.setValueAtTime(0.14, t0 + 0.16);
      gain.gain.linearRampToValueAtTime(0, t0 + 0.19);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.2);
    }
  } catch {
    // No Web Audio: the visual alert still runs.
  }
  return new Promise((resolve) => setTimeout(resolve, 480));
}
