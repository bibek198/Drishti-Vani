import type { DrishtiEventBus } from '../../contracts';
import { AudioMutexEngine } from './acousticMutex';
import { SpeechIngestionBridge, type SpeechIngestionBridgeOptions } from './speechIngestion';
import { EmergencyToneGenerator } from './toneGenerator';

export interface AudioPipeline {
  mutex: AudioMutexEngine;
  ingestion: SpeechIngestionBridge;
  tone: EmergencyToneGenerator;
  dispose: () => void;
}

/**
 * Wires the audio subsystem together:
 *  - the ingestion bridge is the mutex's microphone (paused on output, re-armed after 85 ms)
 *  - mutex state is mirrored onto the bus as `audio:mutex`
 *  - an accepted utterance during a normal reply triggers vocal barge-in, before any
 *    bus subscriber (e.g. the intent router) can start the next reply
 */
export function createAudioPipeline(
  bus: DrishtiEventBus,
  ingestionOptions: Omit<SpeechIngestionBridgeOptions, 'bus'> = {},
): AudioPipeline {
  const tone = new EmergencyToneGenerator();
  const mutex = new AudioMutexEngine({ tone });
  const ingestion = new SpeechIngestionBridge({
    ...ingestionOptions,
    bus,
    onBeforeEmit: (event) => {
      mutex.bargeIn();
      ingestionOptions.onBeforeEmit?.(event);
    },
  });
  mutex.attachMicrophone(ingestion);

  const unsubscribeMutex = mutex.subscribe((state) => {
    bus.emit('audio:mutex', state);
  });

  return {
    mutex,
    ingestion,
    tone,
    dispose: () => {
      unsubscribeMutex();
      ingestion.dispose();
      mutex.dispose();
      void tone.dispose();
    },
  };
}
