import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react';
import type { LanguageTag, SimulatorTriggerAction } from '../../contracts';
import {
  DrishtiRuntime,
  defaultSpeechMode,
  defaultVoiceLanguage,
  type RuntimeStatus,
  type SpeechMode,
} from '../../engine/runtime';
import {
  appReducer,
  createInitialState,
  type AppAction,
  type AppViewState,
} from '../state/appState';

function statusToAction(status: RuntimeStatus): AppAction {
  switch (status.type) {
    case 'camera':
      return { type: 'CAMERA_STATUS', active: status.active };
    case 'mic':
      return { type: 'MIC_STATUS', active: status.active };
    case 'ready':
      return { type: 'INIT_READY', backend: status.backend, detector: status.detector };
    case 'error':
      return { type: 'INIT_FAILED', error: status.code };
    case 'curtain':
      return { type: 'CURTAIN', enabled: status.enabled };
    case 'luminance':
      return { type: 'LUMINANCE', value: status.value };
    case 'audio-unlocked':
      return { type: 'AUDIO_UNLOCKED' };
    case 'cloud':
      return { type: 'CLOUD_STATUS', configured: status.configured };
    case 'network':
      return { type: 'NETWORK', online: status.online };
    case 'hazard-refused':
      return { type: 'HAZARD_REFUSED', reason: status.reason, at: Date.now() };
    case 'vision':
      return {
        type: 'VISION_FRAME',
        active: status.active,
        decay: status.decay,
        frameProcessingMs: status.frameProcessingMs,
        fps: status.fps,
        tensorCount: status.tensorCount,
        vehicleInView: status.vehicleInView,
      };
  }
}

export interface DrishtiActions {
  toggleCurtain: () => void;
  setSpeechEngine: (mode: SpeechMode) => void;
  setVoiceLanguage: (language: LanguageTag) => void;
  /** Ask: interrupts a reply and readies Wispr Flow (focus, earcon, spoken cue). */
  ask: () => void;
  retryCamera: () => void;
  injectQuery: (transcript: string, language?: LanguageTag) => void;
  /** Speaks app-owned text (e.g. the privacy notice) through the audio mutex. */
  speak: (text: string, language: LanguageTag) => Promise<string> | undefined;
  /** Hazard check on a real detected vehicle; false when none is in view. */
  checkHazard: () => boolean;
  triggerSimulator: (action: SimulatorTriggerAction) => void;
}

export interface DrishtiRuntimeHandle {
  state: AppViewState;
  videoRef: React.RefObject<HTMLVideoElement>;
  wisprRef: React.RefObject<HTMLInputElement>;
  runtimeRef: React.RefObject<DrishtiRuntime | null>;
  actions: DrishtiActions;
}

/** Owns the runtime lifecycle and mirrors engine events into the reducer. */
export function useDrishtiRuntime(): DrishtiRuntimeHandle {
  const [state, dispatch] = useReducer(appReducer, undefined, () =>
    createInitialState(defaultSpeechMode(), Date.now(), { voiceLanguage: defaultVoiceLanguage() }),
  );
  const videoRef = useRef<HTMLVideoElement>(null);
  const wisprRef = useRef<HTMLInputElement>(null);
  const runtimeRef = useRef<DrishtiRuntime | null>(null);
  const initial = useRef({
    speechMode: state.ui.speechEngine,
    voiceLanguage: state.ui.voiceLanguage,
  });

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const runtime = new DrishtiRuntime({
      ...initial.current,
      onStatus: (status) => {
        dispatch(statusToAction(status));
      },
    });
    runtimeRef.current = runtime;
    const { bus, audio } = runtime;

    const unsubscribers = [
      bus.on('speech:ingested', (event) => {
        dispatch({ type: 'SPEECH_INGESTED', event });
      }),
      bus.on('speech:interim', (event) => {
        dispatch({ type: 'INTERIM', transcript: event.transcript });
      }),
      bus.on('speech:rejected', (event) => {
        dispatch({
          type: 'REJECTED',
          transcript: event.transcript,
          reason: event.reason,
          at: event.timestamp,
        });
      }),
      bus.on('mic:status', (status) => {
        dispatch({ type: 'MIC', status });
      }),
      bus.on('query:answered', (answer) => {
        dispatch({ type: 'QUERY_ANSWERED', answer });
      }),
      bus.on('hazard:looming', (hazard) => {
        dispatch({ type: 'HAZARD', state: hazard });
      }),
      audio.mutex.subscribe((mutex) => {
        dispatch({
          type: 'MUTEX',
          state: mutex,
          totalSpokenSec: audio.mutex.getTotalSpokenSeconds(),
        });
      }),
    ];
    const detachWispr = wisprRef.current ? runtime.attachWisprInput(wisprRef.current) : null;

    // Autoplay policy: the first tap, keypress or dictation into the Ask field unlocks audio.
    const unlock = (): void => {
      runtime.unlockAudio();
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
      window.removeEventListener('input', unlock, true);
    };
    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('keydown', unlock, true);
    window.addEventListener('input', unlock, true);

    // Ask from the keyboard: Alt+A anywhere (also inside the Wispr field). Physical key code, so
    // it works on any keyboard layout and on macOS where Option+A types "å".
    const onAskShortcut = (event: KeyboardEvent): void => {
      if (event.altKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyA') {
        event.preventDefault();
        runtime.ask();
      }
    };
    window.addEventListener('keydown', onAskShortcut);

    void runtime.start(video);

    return () => {
      window.removeEventListener('keydown', onAskShortcut);
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
      window.removeEventListener('input', unlock, true);
      detachWispr?.();
      unsubscribers.forEach((u) => {
        u();
      });
      runtime.dispose();
      runtimeRef.current = null;
    };
  }, []);

  const toggleCurtain = useCallback(() => {
    const runtime = runtimeRef.current;
    if (runtime) runtime.setCurtain(!runtime.isCurtainEnabled());
  }, []);

  const setSpeechEngine = useCallback((mode: SpeechMode) => {
    runtimeRef.current?.setSpeechMode(mode);
    dispatch({ type: 'SPEECH_ENGINE', mode });
  }, []);

  const setVoiceLanguage = useCallback((voiceLanguage: LanguageTag) => {
    runtimeRef.current?.setVoiceLanguage(voiceLanguage);
    dispatch({ type: 'SETTINGS', voiceLanguage });
  }, []);

  const ask = useCallback(() => {
    runtimeRef.current?.ask();
  }, []);

  const retryCamera = useCallback(() => {
    void runtimeRef.current?.retryCamera();
  }, []);

  const injectQuery = useCallback((transcript: string, language?: LanguageTag) => {
    runtimeRef.current?.injectQuery(transcript, language);
  }, []);

  const speak = useCallback(
    (text: string, language: LanguageTag) => runtimeRef.current?.audio.mutex.speak(text, language),
    [],
  );

  const checkHazard = useCallback(() => runtimeRef.current?.checkVehicleHazard() ?? false, []);

  const triggerSimulator = useCallback((action: SimulatorTriggerAction) => {
    runtimeRef.current?.bus.emit('simulator:trigger', action);
  }, []);

  const actions = useMemo<DrishtiActions>(
    () => ({
      toggleCurtain,
      setSpeechEngine,
      setVoiceLanguage,
      ask,
      retryCamera,
      injectQuery,
      speak,
      checkHazard,
      triggerSimulator,
    }),
    [
      toggleCurtain,
      setSpeechEngine,
      setVoiceLanguage,
      ask,
      retryCamera,
      injectQuery,
      speak,
      checkHazard,
      triggerSimulator,
    ],
  );

  return { state, videoRef, wisprRef, runtimeRef, actions };
}
