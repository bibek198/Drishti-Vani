import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react';
import type { LanguageTag, SimulatorTriggerAction } from '../../contracts';
import { SpeechIngestionBridge } from '../../engine/audio/speechIngestion';
import {
  DrishtiRuntime,
  defaultSpeechMode,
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
      return { type: 'INIT_READY', backend: status.backend };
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
    case 'vision':
      return {
        type: 'VISION_FRAME',
        active: status.active,
        decay: status.decay,
        frameProcessingMs: status.frameProcessingMs,
        fps: status.fps,
        tensorCount: status.tensorCount,
      };
  }
}

export interface DrishtiActions {
  toggleCurtain: () => void;
  setSpeechEngine: (mode: SpeechMode) => void;
  injectQuery: (transcript: string, language?: LanguageTag) => void;
  simulateHazard: () => boolean;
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
    createInitialState(
      defaultSpeechMode(),
      SpeechIngestionBridge.isWebSpeechSupported(),
      Date.now(),
    ),
  );
  const videoRef = useRef<HTMLVideoElement>(null);
  const wisprRef = useRef<HTMLInputElement>(null);
  const runtimeRef = useRef<DrishtiRuntime | null>(null);
  const initialSpeechMode = useRef(state.ui.speechEngine);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const runtime = new DrishtiRuntime({
      speechMode: initialSpeechMode.current,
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

    // Autoplay policy: the first tap or keypress (including Wispr Flow typing) unlocks audio.
    const unlock = (): void => {
      runtime.unlockAudio();
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
    };
    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('keydown', unlock, true);

    void runtime.start(video);

    return () => {
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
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

  const injectQuery = useCallback((transcript: string, language?: LanguageTag) => {
    runtimeRef.current?.injectQuery(transcript, language);
  }, []);

  const simulateHazard = useCallback(() => runtimeRef.current?.simulateHazard() ?? false, []);

  const triggerSimulator = useCallback((action: SimulatorTriggerAction) => {
    runtimeRef.current?.bus.emit('simulator:trigger', action);
  }, []);

  const actions = useMemo<DrishtiActions>(
    () => ({ toggleCurtain, setSpeechEngine, injectQuery, simulateHazard, triggerSimulator }),
    [toggleCurtain, setSpeechEngine, injectQuery, simulateHazard, triggerSimulator],
  );

  return { state, videoRef, wisprRef, runtimeRef, actions };
}
