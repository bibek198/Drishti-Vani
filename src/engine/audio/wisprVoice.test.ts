import { describe, expect, it } from 'vitest';
import {
  downsample,
  encodeWav,
  EndOfSpeechDetector,
  rms,
  toBase64,
  VAD,
  WisprTranscriber,
} from './wisprVoice';

const F = VAD.FRAME_MS;
/** Feeds `ms` of frames at the given RMS; returns the last verdict. */
function feed(d: EndOfSpeechDetector, level: number, ms: number) {
  let v = d.push(level, F);
  for (let t = F; t < ms; t += F) v = d.push(level, F);
  return v;
}

describe('EndOfSpeechDetector', () => {
  it('ends the question after a pause following speech', () => {
    const d = new EndOfSpeechDetector();
    feed(d, 0.002, 300); // quiet room
    expect(feed(d, 0.08, 1200)).toBe('SPEAKING');
    expect(feed(d, 0.002, VAD.END_SILENCE_MS - 2 * F)).toBe('SPEAKING');
    expect(feed(d, 0.002, 3 * F)).toBe('DONE');
  });

  it('ignores a short click and gives up when nobody speaks', () => {
    const d = new EndOfSpeechDetector();
    feed(d, 0.002, 300);
    feed(d, 0.2, 60); // tap on the phone
    expect(feed(d, 0.002, 2000)).toBe('WAITING');
    expect(feed(d, 0.002, VAD.NO_SPEECH_MS)).toBe('NO_SPEECH');
    expect(d.hasSpeech()).toBe(false);
  });

  it('adapts to a noisy street and caps very long input', () => {
    const d = new EndOfSpeechDetector();
    feed(d, 0.03, 300); // traffic noise floor
    expect(feed(d, 0.035, 2000)).toBe('WAITING'); // noise is not speech
    expect(feed(d, 0.2, 1000)).toBe('SPEAKING');
    expect(feed(d, 0.2, VAD.MAX_MS)).toBe('MAX');
  });
});

describe('audio encoding', () => {
  it('downsamples 48 kHz to 16 kHz', () => {
    const input = new Float32Array(4800).fill(0.5);
    const out = downsample(input, 48_000);
    expect(out.length).toBe(1600);
    expect(out[10]).toBeCloseTo(0.5);
    expect(rms(out)).toBeCloseTo(0.5);
  });

  it('writes a 16 kHz mono PCM16 WAV that Wispr accepts', () => {
    const wav = encodeWav(new Float32Array([0, 1, -1, 0.5]));
    const view = new DataView(wav.buffer);
    expect(new TextDecoder().decode(wav.subarray(0, 4))).toBe('RIFF');
    expect(new TextDecoder().decode(wav.subarray(8, 12))).toBe('WAVE');
    expect(view.getUint32(24, true)).toBe(16_000);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getInt16(46, true)).toBe(0x7fff);
    expect(view.getInt16(48, true)).toBe(-0x8000);
    expect(wav.length).toBe(44 + 8);
    expect(toBase64(wav).startsWith('UklGR')).toBe(true);
  });
});

describe('WisprTranscriber', () => {
  it('checks /api/health once and posts the audio to /api/transcribe', async () => {
    const calls: Array<{ url: string; body?: string }> = [];
    const t = new WisprTranscriber({
      baseUrl: '',
      getDeviceId: () => 'device-1234abcd',
      fetchImpl: (input, init) => {
        const url = input instanceof Request ? input.url : input.toString();
        calls.push({ url, body: init?.body as string | undefined });
        if (url === '/api/health') return Promise.resolve(Response.json({ wispr: true }));
        return Promise.resolve(Response.json({ text: 'Bottle kahan hai?' }));
      },
    });
    expect(t.isKnownAvailable()).toBe(false);
    expect(await t.isAvailable()).toBe(true);
    expect(await t.isAvailable()).toBe(true);
    expect(t.isKnownAvailable()).toBe(true);
    expect(await t.transcribe('UklGRxxxx', 'hi-IN')).toEqual({
      ok: true,
      text: 'Bottle kahan hai?',
    });
    expect(calls.map((c) => c.url)).toEqual(['/api/health', '/api/transcribe']);
    expect(JSON.parse(calls[1]?.body ?? '{}')).toEqual({ audio: 'UklGRxxxx', language: 'hi-IN' });
  });

  it('turns itself off when the server has no Wispr key', async () => {
    const t = new WisprTranscriber({
      baseUrl: '',
      getDeviceId: () => 'device-1234abcd',
      fetchImpl: (input) =>
        Promise.resolve(
          (input instanceof Request ? input.url : input.toString()) === '/api/health'
            ? Response.json({ wispr: true })
            : new Response('{}', { status: 503 }),
        ),
    });
    await t.isAvailable();
    expect(await t.transcribe('UklGR', null)).toEqual({ ok: false, reason: 'NOT_CONFIGURED' });
    expect(t.isKnownAvailable()).toBe(false);
  });
});
