import type { LanguageTag } from '../../contracts';

/**
 * One-tap Wispr Flow voice for phones: tap Ask (or the volume triple-press / earbud button),
 * speak, and the question is sent by itself when you stop talking. The phone records the
 * microphone, ends the recording on silence, encodes 16 kHz mono WAV (what the Wispr Flow API
 * takes) and sends it to the server's /api/transcribe, which calls Wispr with the key.
 *
 * No keyboard, no text field, no stop button: built for people who cannot see the screen.
 */

export const WISPR_RATE = 16_000;

export const VAD = {
  /** Frame length used for the energy detector. */
  FRAME_MS: 20,
  /** Noise floor is learned over the first frames (the earcon has ended by then). */
  CALIBRATE_MS: 200,
  /** Speech = RMS above max(MIN_SPEECH_RMS, floor × SPEECH_FACTOR). */
  MIN_SPEECH_RMS: 0.012,
  SPEECH_FACTOR: 3,
  /** Speech must last this long before silence can end the recording (ignores clicks). */
  MIN_SPEECH_MS: 250,
  /** This much silence after speech ends the question. */
  END_SILENCE_MS: 900,
  /** No speech at all within this time: give up quietly. */
  NO_SPEECH_MS: 7000,
  /** Hard cap on one question. */
  MAX_MS: 15_000,
} as const;

export type VadVerdict = 'WAITING' | 'SPEAKING' | 'DONE' | 'NO_SPEECH' | 'MAX';

/** Energy voice-activity detector fed with frame RMS values. Pure and deterministic. */
export class EndOfSpeechDetector {
  private elapsedMs = 0;
  private floor = 0;
  private calibrationFrames = 0;
  private speechMs = 0;
  private silenceMs = 0;
  private heard = false;

  push(rms: number, frameMs: number): VadVerdict {
    this.elapsedMs += frameMs;
    if (this.elapsedMs <= VAD.CALIBRATE_MS) {
      this.calibrationFrames++;
      this.floor += (rms - this.floor) / this.calibrationFrames;
      return 'WAITING';
    }
    const threshold = Math.max(VAD.MIN_SPEECH_RMS, this.floor * VAD.SPEECH_FACTOR);
    if (rms >= threshold) {
      this.speechMs += frameMs;
      this.silenceMs = 0;
      if (this.speechMs >= VAD.MIN_SPEECH_MS) this.heard = true;
    } else {
      this.silenceMs += frameMs;
      if (!this.heard) this.speechMs = Math.max(0, this.speechMs - frameMs);
      // Track slow noise changes while nobody speaks.
      if (!this.heard) this.floor += (rms - this.floor) * 0.05;
    }
    if (this.elapsedMs >= VAD.MAX_MS) return this.heard ? 'MAX' : 'NO_SPEECH';
    if (this.heard && this.silenceMs >= VAD.END_SILENCE_MS) return 'DONE';
    if (!this.heard && this.elapsedMs >= VAD.NO_SPEECH_MS) return 'NO_SPEECH';
    return this.heard ? 'SPEAKING' : 'WAITING';
  }

  hasSpeech(): boolean {
    return this.heard;
  }
}

export function rms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (const s of samples) sum += s * s;
  return Math.sqrt(sum / samples.length);
}

/** Averaging downsampler to 16 kHz (box filter; fine for speech recognition). */
export function downsample(
  input: Float32Array,
  fromRate: number,
  toRate = WISPR_RATE,
): Float32Array {
  if (fromRate === toRate) return input;
  const ratio = fromRate / toRate;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j] ?? 0;
    out[i] = end > start ? sum / (end - start) : 0;
  }
  return out;
}

/** 16-bit PCM mono WAV file. */
export function encodeWav(samples: Float32Array, rate = WISPR_RATE): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const ascii = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  ascii(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return bytes;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/** AudioWorklet that forwards ~21 ms mono frames (1024 samples at 48 kHz) to the page. */
const WORKLET_SOURCE = `
class DvCapture extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(1024); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i];
        if (this.n === this.buf.length) { this.port.postMessage(this.buf); this.buf = new Float32Array(1024); this.n = 0; }
      }
    }
    return true;
  }
}
registerProcessor('dv-capture', DvCapture);
`;

let cachedWorkletUrl: string | null = null;
function workletUrl(): string {
  cachedWorkletUrl ??= URL.createObjectURL(
    new Blob([WORKLET_SOURCE], { type: 'application/javascript' }),
  );
  return cachedWorkletUrl;
}

export type CaptureOutcome =
  | { kind: 'AUDIO'; wavBase64: string; durationMs: number }
  | { kind: 'NO_SPEECH' }
  | { kind: 'CANCELLED' }
  | { kind: 'MIC_ERROR'; message: string };

/**
 * Records one question from the microphone and returns it as base64 WAV once the speaker
 * stops. `finishNow()` ends early (second tap on Ask); `cancel()` drops it.
 */
export class OneShotCapture {
  private finish: ((force: 'SEND' | 'CANCEL') => void) | null = null;

  static isSupported(): boolean {
    if (typeof navigator === 'undefined' || typeof AudioContext === 'undefined') return false;
    // mediaDevices is undefined on insecure origins.
    const media = navigator.mediaDevices as MediaDevices | undefined;
    return typeof media?.getUserMedia === 'function' && typeof AudioWorkletNode !== 'undefined';
  }

  get active(): boolean {
    return this.finish !== null;
  }

  finishNow(): void {
    this.finish?.('SEND');
  }

  cancel(): void {
    this.finish?.('CANCEL');
  }

  async record(): Promise<CaptureOutcome> {
    if (this.finish) return { kind: 'CANCELLED' };
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      return { kind: 'MIC_ERROR', message: err instanceof Error ? err.name : 'mic unavailable' };
    }
    const ctx = new AudioContext();
    if (ctx.state === 'suspended') await ctx.resume().catch(() => undefined);
    let node: AudioWorkletNode;
    try {
      await ctx.audioWorklet.addModule(workletUrl());
      node = new AudioWorkletNode(ctx, 'dv-capture', { numberOfInputs: 1, numberOfOutputs: 0 });
    } catch (err) {
      stream.getTracks().forEach((t) => {
        t.stop();
      });
      void ctx.close().catch(() => undefined);
      return {
        kind: 'MIC_ERROR',
        message: err instanceof Error ? err.message : 'no audio worklet',
      };
    }
    const source = ctx.createMediaStreamSource(stream);
    const chunks: Float32Array[] = [];
    const detector = new EndOfSpeechDetector();

    return new Promise<CaptureOutcome>((resolve) => {
      const done = (verdict: 'SEND' | 'CANCEL' | 'NO_SPEECH'): void => {
        if (!this.finish) return;
        this.finish = null;
        node.port.onmessage = null;
        source.disconnect();
        node.disconnect();
        stream.getTracks().forEach((t) => {
          t.stop();
        });
        void ctx.close().catch(() => undefined);
        if (verdict === 'CANCEL') {
          resolve({ kind: 'CANCELLED' });
          return;
        }
        if (verdict === 'NO_SPEECH' || !detector.hasSpeech()) {
          resolve({ kind: 'NO_SPEECH' });
          return;
        }
        const total = chunks.reduce((n, c) => n + c.length, 0);
        const all = new Float32Array(total);
        let offset = 0;
        for (const c of chunks) {
          all.set(c, offset);
          offset += c.length;
        }
        const pcm = downsample(all, ctx.sampleRate);
        resolve({
          kind: 'AUDIO',
          wavBase64: toBase64(encodeWav(pcm)),
          durationMs: (pcm.length / WISPR_RATE) * 1000,
        });
      };
      this.finish = (force) => {
        done(force);
      };
      node.port.onmessage = (event: MessageEvent<Float32Array>) => {
        const frame = event.data;
        chunks.push(frame);
        const verdict = detector.push(rms(frame), (frame.length / ctx.sampleRate) * 1000);
        if (verdict === 'DONE' || verdict === 'MAX') done('SEND');
        else if (verdict === 'NO_SPEECH') done('NO_SPEECH');
      };
      source.connect(node);
    });
  }
}

export interface WisprTranscriberOptions {
  baseUrl: string;
  getDeviceId: () => string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export type TranscribeOutcome =
  { ok: true; text: string } | { ok: false; reason: 'NOT_CONFIGURED' | 'TIMEOUT' | 'ERROR' };

/** Talks to the server's Wispr Flow proxy (/api/transcribe). */
export class WisprTranscriber {
  private available: boolean | null = null;

  constructor(private readonly opts: WisprTranscriberOptions) {}

  private get fetchImpl(): typeof fetch {
    return this.opts.fetchImpl ?? ((input, init) => fetch(input, init));
  }

  private headers(): Record<string, string> {
    return { 'Content-Type': 'application/json', 'X-Device-Id': this.opts.getDeviceId() };
  }

  /** True when the server has a Wispr key (checked once via /api/health). */
  async isAvailable(): Promise<boolean> {
    if (this.available !== null) return this.available;
    try {
      const res = await this.fetchImpl(`${this.opts.baseUrl}/api/health`, {
        signal: AbortSignal.timeout(3000),
      });
      // One-tap voice works with the Wispr Flow API, or Sarvam speech-to-text as the fallback.
      const json = (await res.json()) as { wispr?: unknown; stt?: unknown };
      this.available = res.ok && (json.wispr === true || json.stt === 'sarvam');
    } catch {
      this.available = false;
    }
    return this.available;
  }

  /** Last known availability without waiting (false until checked). */
  isKnownAvailable(): boolean {
    return this.available === true;
  }

  /** Opens the Wispr connection while the user is still speaking. Never throws. */
  warmUp(): void {
    void this.fetchImpl(`${this.opts.baseUrl}/api/transcribe/warmup`, {
      method: 'POST',
      headers: this.headers(),
      body: '{}',
    }).catch(() => undefined);
  }

  async transcribe(wavBase64: string, language: LanguageTag | null): Promise<TranscribeOutcome> {
    const timeout = AbortSignal.timeout(this.opts.timeoutMs ?? 10_000);
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.opts.baseUrl}/api/transcribe`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({ audio: wavBase64, language }),
        signal: timeout,
      });
    } catch {
      return { ok: false, reason: timeout.aborted ? 'TIMEOUT' : 'ERROR' };
    }
    if (res.status === 503) {
      this.available = false;
      return { ok: false, reason: 'NOT_CONFIGURED' };
    }
    if (!res.ok) return { ok: false, reason: res.status === 504 ? 'TIMEOUT' : 'ERROR' };
    try {
      const json = (await res.json()) as { text?: unknown };
      return typeof json.text === 'string'
        ? { ok: true, text: json.text }
        : { ok: false, reason: 'ERROR' };
    } catch {
      return { ok: false, reason: 'ERROR' };
    }
  }
}
