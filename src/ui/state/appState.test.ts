import { describe, expect, it } from 'vitest';
import type {
  AudioMutexState,
  EmergencyHazardState,
  QueryAnsweredEvent,
  SpeechIngestionEvent,
} from '../../contracts';
import { appReducer, createInitialState, type AppAction, type AppViewState } from './appState';

const speech: SpeechIngestionEvent = {
  eventId: 'e1',
  rawTranscript: 'Bottle kahan hai?',
  cleanedTranscript: 'bottle kahan hai',
  confidence: 1,
  source: 'WISPR_FLOW_DESKTOP',
  detectedLanguage: 'hi-IN',
  timestamp: 0,
};

function answer(response: string): QueryAnsweredEvent {
  return {
    eventId: 'e1',
    transcript: 'Bottle kahan hai?',
    intent: {
      intent: 'FIND_OBJECT',
      language: 'hi-IN',
      rawQuery: 'bottle kahan hai',
      isAcousticallyValid: true,
      routeTarget: 'EDGE_SPATIAL_BUFFER',
      targetEntity: 'bottle',
    },
    response,
    language: 'hi-IN',
    resolutionPath: 'EDGE_BUFFER',
    latencyMs: 42,
  };
}

const mutex = (patch: Partial<AudioMutexState>): AppAction => ({
  type: 'MUTEX',
  totalSpokenSec: 1.5,
  state: {
    isMutedForOutput: false,
    playbackType: 'IDLE',
    playbackStartTimestamp: null,
    rearmTimerId: null,
    configuredRearmDelayMs: 85,
    ...patch,
  },
});

const hazard = (active: boolean): AppAction => {
  const state: EmergencyHazardState = {
    isHazardActive: active,
    hazardClass: active ? 'car' : null,
    loomingVector: null,
    alertTimestamp: active ? 1 : null,
    isCooldownLocked: active,
    dispatchedWarning: active ? 'Rukiye! Samne gaadi aa rahi hai!' : null,
  };
  return { type: 'HAZARD', state };
};

function run(actions: AppAction[], start?: AppViewState): AppViewState {
  return actions.reduce(appReducer, start ?? createInitialState('WISPR_FLOW_DESKTOP', true, 0));
}

const ready: AppAction = { type: 'INIT_READY', backend: 'webgl' };

describe('appReducer state machine', () => {
  it('starts initializing and becomes silent idle when ready', () => {
    const s0 = createInitialState('WISPR_FLOW_DESKTOP', true, 0);
    expect(s0.systemState).toBe('STATE_INITIALIZING');
    expect(run([ready]).systemState).toBe('STATE_SILENT_IDLE');
  });

  it('ignores speech before initialization completes', () => {
    expect(run([{ type: 'SPEECH_INGESTED', event: speech }]).systemState).toBe(
      'STATE_INITIALIZING',
    );
  });

  it('stays initializing with an error banner on camera refusal', () => {
    const s = run([{ type: 'INIT_FAILED', error: 'PERMISSION_DENIED' }]);
    expect(s.systemState).toBe('STATE_INITIALIZING');
    expect(s.ui.initError).toBe('PERMISSION_DENIED');
  });

  it('idle → processing → speaking → idle (after re-arm)', () => {
    const processing = run([ready, { type: 'SPEECH_INGESTED', event: speech }]);
    expect(processing.systemState).toBe('STATE_PROCESSING');
    expect(processing.ui.pendingTranscript).toBe('Bottle kahan hai?');

    const answered = run(
      [{ type: 'QUERY_ANSWERED', answer: answer('Bottle aapke daayein hai.') }],
      processing,
    );
    expect(answered.systemState).toBe('STATE_PROCESSING');
    expect(answered.audio.lastResponse).toBe('Bottle aapke daayein hai.');
    expect(answered.telemetry.lastQueryLatencyMs).toBe(42);

    const speaking = run(
      [mutex({ isMutedForOutput: true, playbackType: 'SYNTHESIS_TTS' })],
      answered,
    );
    expect(speaking.systemState).toBe('STATE_SPEAKING');

    // Playback ended, still muted during the 85 ms settle window → still speaking.
    const settling = run([mutex({ isMutedForOutput: true, playbackType: 'IDLE' })], speaking);
    expect(settling.systemState).toBe('STATE_SPEAKING');

    const idle = run([mutex({ isMutedForOutput: false })], settling);
    expect(idle.systemState).toBe('STATE_SILENT_IDLE');
    expect(idle.telemetry.totalSpokenDurationSec).toBe(1.5);
  });

  it('silent acknowledgement returns straight to idle', () => {
    const s = run([
      ready,
      { type: 'SPEECH_INGESTED', event: speech },
      { type: 'QUERY_ANSWERED', answer: answer('') },
    ]);
    expect(s.systemState).toBe('STATE_SILENT_IDLE');
  });

  it('barge-in: speech while speaking goes back to processing', () => {
    const s = run([
      ready,
      { type: 'SPEECH_INGESTED', event: speech },
      mutex({ isMutedForOutput: true, playbackType: 'SYNTHESIS_TTS' }),
      { type: 'SPEECH_INGESTED', event: { ...speech, rawTranscript: 'Rasta saaf hai?' } },
    ]);
    expect(s.systemState).toBe('STATE_PROCESSING');
    expect(s.ui.pendingTranscript).toBe('Rasta saaf hai?');
  });

  it('emergency overrides every state and is sticky until the hazard clears', () => {
    const speaking = run([ready, mutex({ isMutedForOutput: true, playbackType: 'SYNTHESIS_TTS' })]);
    const emergency = run([hazard(true)], speaking);
    expect(emergency.systemState).toBe('STATE_EMERGENCY');

    // Speech and TTS during the alert do not leave emergency.
    const still = run(
      [
        { type: 'SPEECH_INGESTED', event: speech },
        mutex({ isMutedForOutput: true, playbackType: 'SYNTHESIS_TTS' }),
      ],
      emergency,
    );
    expect(still.systemState).toBe('STATE_EMERGENCY');

    const cleared = run([mutex({ isMutedForOutput: false }), hazard(false)], still);
    expect(cleared.systemState).toBe('STATE_SILENT_IDLE');
  });

  it('privacy curtain becomes the resting state and clears vision memory', () => {
    const withVision = run([
      ready,
      {
        type: 'VISION_FRAME',
        active: [],
        decay: [],
        frameProcessingMs: 30,
        fps: 4,
        tensorCount: 120,
        vehicleInView: false,
      },
    ]);
    const curtain = run([{ type: 'CURTAIN', enabled: true }], withVision);
    expect(curtain.systemState).toBe('STATE_CURTAIN');
    expect(curtain.hardware.isCurtainEnabled).toBe(true);

    // A query under curtain returns to curtain, not idle.
    const afterQuery = run(
      [
        { type: 'SPEECH_INGESTED', event: speech },
        { type: 'QUERY_ANSWERED', answer: answer('Parda laga hai, camera band hai.') },
        mutex({ isMutedForOutput: true, playbackType: 'SYNTHESIS_TTS' }),
        mutex({ isMutedForOutput: false }),
      ],
      curtain,
    );
    expect(afterQuery.systemState).toBe('STATE_CURTAIN');

    expect(run([{ type: 'CURTAIN', enabled: false }], afterQuery).systemState).toBe(
      'STATE_SILENT_IDLE',
    );
  });

  it('curtain toggled mid-reply takes effect once speaking ends', () => {
    const s = run([
      ready,
      mutex({ isMutedForOutput: true, playbackType: 'SYNTHESIS_TTS' }),
      { type: 'CURTAIN', enabled: true },
    ]);
    expect(s.systemState).toBe('STATE_SPEAKING');
    expect(run([mutex({ isMutedForOutput: false })], s).systemState).toBe('STATE_CURTAIN');
  });

  it('records telemetry and speech engine changes', () => {
    const s = run([
      {
        type: 'VISION_FRAME',
        active: [],
        decay: [],
        frameProcessingMs: 33,
        fps: 3.9,
        tensorCount: 250,
        vehicleInView: false,
      },
      { type: 'SPEECH_ENGINE', mode: 'WEB_SPEECH_MOBILE' },
      { type: 'AUDIO_UNLOCKED' },
      { type: 'LUMINANCE', value: 31 },
    ]);
    expect(s.hardware.fps).toBe(3.9);
    expect(s.telemetry.lastFrameProcessingMs).toBe(33);
    expect(s.ui.tensorCount).toBe(250);
    expect(s.ui.speechEngine).toBe('WEB_SPEECH_MOBILE');
    expect(s.ui.audioUnlocked).toBe(true);
    expect(s.hardware.sceneLuminance).toBe(31);
  });
});

describe('cloud configuration status', () => {
  it('defaults to "key not set" and records the runtime report', () => {
    const s0 = createInitialState('WISPR_FLOW_DESKTOP', true, 0);
    expect(s0.ui.cloudConfigured).toBe(false);
    expect(run([{ type: 'CLOUD_STATUS', configured: true }]).ui.cloudConfigured).toBe(true);
    expect(run([{ type: 'CLOUD_STATUS', configured: false }], s0)).toBe(s0);
  });
});
