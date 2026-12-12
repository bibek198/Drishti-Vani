import { DRISHTI_CONFIG } from '../../config/constants';
import type {
  AudioMutexState,
  InputMethod,
  LanguageTag,
  MicStatus,
  DetectedObjectRecord,
  DrishtiVaniAppState,
  EmergencyHazardState,
  QueryAnsweredEvent,
  SpeechIngestionEvent,
  SpeechSourceType,
  SystemState,
} from '../../contracts';
import { IDLE_HAZARD_STATE } from '../../engine/vision/looming';

/** Which Wispr Flow is in use: desktop hotkey app or mobile floating bubble. */
export type SpeechEngineMode = 'WISPR_FLOW_DESKTOP' | 'WISPR_FLOW_MOBILE';

export type InitErrorCode =
  'PERMISSION_DENIED' | 'NO_CAMERA' | 'INSECURE_CONTEXT' | 'MODEL_LOAD_FAILED' | 'UNKNOWN';

/** Store contract (schemas §7) plus view-only fields the spec's UI regions need. */
export interface AppViewState extends DrishtiVaniAppState {
  ui: {
    speechEngine: SpeechEngineMode;
    audioUnlocked: boolean;
    /** False when no Gemini key was provided at build time ("key not set"). */
    cloudConfigured: boolean;
    /** Transcript currently being processed (status pill "LISTENING: …"). */
    pendingTranscript: string | null;
    lastIntentLabel: string | null;
    lastCloudError: string | null;
    initError: InitErrorCode | null;
    tensorCount: number | null;
    visionBackend: string | null;
    /** Active object detector ('yolo' India model or 'coco-ssd'), from the 'ready' status. */
    visionDetector: string | null;
    /** Live partial transcript while the user is speaking / dictating. */
    interimTranscript: string;
    /** Last utterance the gate dropped (shown as "didn't catch a question"). */
    lastRejected: { transcript: string; reason: string; at: number } | null;
    mic: MicStatus;
    online: boolean;
    vehicleInView: boolean;
    voiceLanguage: LanguageTag;
    lastSource: SpeechSourceType | null;
    lastInputMethod: InputMethod | null;
    /** Hazard check refused (no vehicle in view / cooldown); timestamp keys a toast. */
    hazardRefused: { reason: 'NO_VEHICLE' | 'COOLDOWN_OR_DISABLED'; at: number } | null;
  };
}

export type AppAction =
  | { type: 'INIT_READY'; backend: string; detector?: string }
  | { type: 'INIT_FAILED'; error: InitErrorCode }
  | { type: 'CAMERA_STATUS'; active: boolean }
  | { type: 'MIC_STATUS'; active: boolean }
  | { type: 'SPEECH_INGESTED'; event: SpeechIngestionEvent }
  | { type: 'QUERY_ANSWERED'; answer: QueryAnsweredEvent }
  | { type: 'MUTEX'; state: AudioMutexState; totalSpokenSec: number }
  | { type: 'HAZARD'; state: EmergencyHazardState }
  | { type: 'CURTAIN'; enabled: boolean }
  | {
      type: 'VISION_FRAME';
      active: DetectedObjectRecord[];
      decay: DetectedObjectRecord[];
      frameProcessingMs: number;
      fps: number;
      tensorCount: number | null;
      vehicleInView: boolean;
    }
  | { type: 'LUMINANCE'; value: number }
  | { type: 'SPEECH_ENGINE'; mode: SpeechEngineMode }
  | { type: 'AUDIO_UNLOCKED' }
  | { type: 'CLOUD_STATUS'; configured: boolean }
  | { type: 'INTERIM'; transcript: string }
  | { type: 'REJECTED'; transcript: string; reason: string; at: number }
  | { type: 'MIC'; status: MicStatus }
  | { type: 'NETWORK'; online: boolean }
  | { type: 'HAZARD_REFUSED'; reason: 'NO_VEHICLE' | 'COOLDOWN_OR_DISABLED'; at: number }
  | { type: 'SETTINGS'; voiceLanguage?: LanguageTag };

export function createInitialState(
  speechEngine: SpeechEngineMode,
  sessionStartTime: number,
  options: { voiceLanguage?: LanguageTag } = {},
): AppViewState {
  return {
    systemState: 'STATE_INITIALIZING',
    hardware: {
      cameraActive: false,
      microphoneActive: false,
      isCurtainEnabled: false,
      fps: 0,
      sceneLuminance: 255,
    },
    vision: { activeRingBuffer: [], decayRingBuffer: [], emergencyHazard: IDLE_HAZARD_STATE },
    audio: {
      mutex: {
        isMutedForOutput: false,
        playbackType: 'IDLE',
        playbackStartTimestamp: null,
        rearmTimerId: null,
        configuredRearmDelayMs: DRISHTI_CONFIG.AUDIO.POST_SPEECH_REARM_DELAY_MS,
      },
      activeSpeechSource: speechEngine,
      lastTranscript: '',
      lastResponse: '',
      lastLanguage: 'hi-IN',
    },
    telemetry: {
      lastQueryLatencyMs: 0,
      lastResolutionPath: 'EDGE_BUFFER',
      lastFrameProcessingMs: 0,
      sessionStartTime,
      totalSpokenDurationSec: 0,
    },
    ui: {
      speechEngine,
      audioUnlocked: false,
      cloudConfigured: false,
      pendingTranscript: null,
      lastIntentLabel: null,
      lastCloudError: null,
      initError: null,
      tensorCount: null,
      visionBackend: null,
      visionDetector: null,
      interimTranscript: '',
      lastRejected: null,
      mic: { mode: 'off', listening: false, error: null },
      online: true,
      vehicleInView: false,
      voiceLanguage: options.voiceLanguage ?? 'en-IN',
      lastSource: null,
      lastInputMethod: null,
      hazardRefused: null,
    },
  };
}

/** Resting state once nothing is happening: silent sentinel, or curtain if enabled. */
function baseState(s: AppViewState): SystemState {
  return s.hardware.isCurtainEnabled ? 'STATE_CURTAIN' : 'STATE_SILENT_IDLE';
}

function withSystem(s: AppViewState, systemState: SystemState): AppViewState {
  return s.systemState === systemState ? s : { ...s, systemState };
}

/**
 * Deterministic state machine (flow doc §3):
 *   INITIALIZING → SILENT_IDLE once camera + models are ready.
 *   SILENT_IDLE | CURTAIN | SPEAKING → PROCESSING on an accepted utterance (barge-in included).
 *   PROCESSING → SPEAKING when reply audio starts; → base if the reply is silent.
 *   SPEAKING → base after playback + 85 ms re-arm.
 *   any → EMERGENCY on a looming hazard; EMERGENCY is sticky until the hazard clears.
 * Emergency takes precedence over every other transition.
 */
export function appReducer(state: AppViewState, action: AppAction): AppViewState {
  const emergency = state.systemState === 'STATE_EMERGENCY';
  const initializing = state.systemState === 'STATE_INITIALIZING';

  switch (action.type) {
    case 'INIT_READY':
      return {
        ...state,
        systemState: initializing ? baseState(state) : state.systemState,
        ui: {
          ...state.ui,
          initError: null,
          visionBackend: action.backend,
          visionDetector: action.detector ?? null,
        },
      };

    case 'INIT_FAILED':
      // Stays in INITIALIZING with an error banner (flow doc §5: camera refusal).
      return { ...state, ui: { ...state.ui, initError: action.error } };

    case 'CAMERA_STATUS':
      return { ...state, hardware: { ...state.hardware, cameraActive: action.active } };

    case 'MIC_STATUS':
      return { ...state, hardware: { ...state.hardware, microphoneActive: action.active } };

    case 'SPEECH_INGESTED': {
      const next: AppViewState = {
        ...state,
        audio: {
          ...state.audio,
          lastTranscript: action.event.rawTranscript,
          lastLanguage: action.event.detectedLanguage,
          activeSpeechSource: action.event.source,
        },
        ui: {
          ...state.ui,
          pendingTranscript: action.event.rawTranscript,
          interimTranscript: '',
          lastRejected: null,
        },
      };
      return emergency || initializing ? next : withSystem(next, 'STATE_PROCESSING');
    }

    case 'QUERY_ANSWERED': {
      const a = action.answer;
      const next: AppViewState = {
        ...state,
        audio: {
          ...state.audio,
          lastTranscript: a.transcript,
          lastResponse: a.response,
          lastLanguage: a.language,
        },
        telemetry: {
          ...state.telemetry,
          lastQueryLatencyMs: a.latencyMs,
          lastResolutionPath: a.resolutionPath,
        },
        ui: {
          ...state.ui,
          pendingTranscript: null,
          lastIntentLabel: a.intent.intent,
          lastCloudError: a.cloudError ?? null,
          lastSource: a.source ?? null,
          lastInputMethod: a.inputMethod ?? null,
        },
      };
      // Silent replies (acknowledgements) go straight back to rest.
      if (a.response === '' && state.systemState === 'STATE_PROCESSING') {
        return withSystem(next, baseState(next));
      }
      return next;
    }

    case 'MUTEX': {
      const next: AppViewState = {
        ...state,
        audio: { ...state.audio, mutex: action.state },
        telemetry: { ...state.telemetry, totalSpokenDurationSec: action.totalSpokenSec },
      };
      if (emergency || initializing) return next;
      if (action.state.playbackType === 'SYNTHESIS_TTS') return withSystem(next, 'STATE_SPEAKING');
      if (!action.state.isMutedForOutput && state.systemState === 'STATE_SPEAKING') {
        return withSystem(next, baseState(next));
      }
      return next;
    }

    case 'HAZARD': {
      const next: AppViewState = {
        ...state,
        vision: { ...state.vision, emergencyHazard: action.state },
      };
      if (initializing) return next;
      if (action.state.isHazardActive) return withSystem(next, 'STATE_EMERGENCY');
      if (!emergency) return next;
      return withSystem(
        next,
        state.audio.mutex.isMutedForOutput ? 'STATE_SPEAKING' : baseState(next),
      );
    }

    case 'CURTAIN': {
      const next: AppViewState = {
        ...state,
        hardware: { ...state.hardware, isCurtainEnabled: action.enabled },
        vision: action.enabled
          ? { ...state.vision, activeRingBuffer: [], decayRingBuffer: [] }
          : state.vision,
      };
      const atRest =
        state.systemState === 'STATE_SILENT_IDLE' || state.systemState === 'STATE_CURTAIN';
      return atRest ? withSystem(next, baseState(next)) : next;
    }

    case 'VISION_FRAME':
      return {
        ...state,
        hardware: { ...state.hardware, fps: action.fps },
        vision: {
          ...state.vision,
          activeRingBuffer: action.active,
          decayRingBuffer: action.decay,
        },
        telemetry: { ...state.telemetry, lastFrameProcessingMs: action.frameProcessingMs },
        ui: {
          ...state.ui,
          tensorCount: action.tensorCount,
          vehicleInView: action.vehicleInView,
        },
      };

    case 'LUMINANCE':
      return { ...state, hardware: { ...state.hardware, sceneLuminance: action.value } };

    case 'SPEECH_ENGINE':
      return {
        ...state,
        audio: { ...state.audio, activeSpeechSource: action.mode },
        ui: { ...state.ui, speechEngine: action.mode },
      };

    case 'INTERIM':
      return state.ui.interimTranscript === action.transcript
        ? state
        : { ...state, ui: { ...state.ui, interimTranscript: action.transcript } };

    case 'REJECTED':
      return {
        ...state,
        ui: {
          ...state.ui,
          interimTranscript: '',
          lastRejected: { transcript: action.transcript, reason: action.reason, at: action.at },
        },
      };

    case 'MIC':
      return {
        ...state,
        hardware: { ...state.hardware, microphoneActive: action.status.listening },
        ui: { ...state.ui, mic: action.status },
      };

    case 'NETWORK':
      return state.ui.online === action.online
        ? state
        : { ...state, ui: { ...state.ui, online: action.online } };

    case 'HAZARD_REFUSED':
      return {
        ...state,
        ui: { ...state.ui, hazardRefused: { reason: action.reason, at: action.at } },
      };

    case 'SETTINGS':
      return {
        ...state,
        ui: {
          ...state.ui,
          voiceLanguage: action.voiceLanguage ?? state.ui.voiceLanguage,
        },
      };

    case 'CLOUD_STATUS':
      return state.ui.cloudConfigured === action.configured
        ? state
        : { ...state, ui: { ...state.ui, cloudConfigured: action.configured } };

    case 'AUDIO_UNLOCKED':
      return state.ui.audioUnlocked
        ? state
        : { ...state, ui: { ...state.ui, audioUnlocked: true } };
  }
}
