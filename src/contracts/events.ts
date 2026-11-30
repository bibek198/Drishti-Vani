import type {
  AudioMutexState,
  CloudVLMErrorCode,
  DetectedObjectRecord,
  EmergencyHazardState,
  IntentPayload,
  LanguageTag,
  ResolutionPath,
  SimulatorTriggerAction,
  SpeechIngestionEvent,
  SystemState,
} from './schemas';

/** Payload map for every event that crosses subsystem boundaries. */
export interface DrishtiEventMap {
  'speech:ingested': SpeechIngestionEvent;
  'intent:resolved': IntentPayload;
  'vision:frame': {
    detections: readonly DetectedObjectRecord[];
    frameProcessingMs: number;
    timestamp: number;
  };
  'hazard:looming': EmergencyHazardState;
  'audio:mutex': AudioMutexState;
  'system:state': { previous: SystemState; next: SystemState };
  'curtain:toggled': { enabled: boolean };
  'simulator:trigger': SimulatorTriggerAction;
  'query:answered': QueryAnsweredEvent;
}

/** Outcome of one user query, for the transcript card and latency telemetry. */
export interface QueryAnsweredEvent {
  eventId: string;
  transcript: string;
  intent: IntentPayload;
  /** Spoken reply; empty string when the query deliberately produced silence. */
  response: string;
  language: LanguageTag;
  resolutionPath: ResolutionPath;
  /** Utterance end → reply handed to audio output. */
  latencyMs: number;
  cloudError?: CloudVLMErrorCode;
}

export type DrishtiEventName = keyof DrishtiEventMap;

type Listener<T> = (payload: T) => void;

/** Minimal, dependency-free, fully typed pub/sub bus. */
export class TypedEventBus<M extends object> {
  private readonly listeners = new Map<keyof M, Set<Listener<never>>>();

  on<K extends keyof M>(event: K, listener: Listener<M[K]>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener);
    return () => {
      this.off(event, listener);
    };
  }

  off<K extends keyof M>(event: K, listener: Listener<M[K]>): void {
    this.listeners.get(event)?.delete(listener);
  }

  emit<K extends keyof M>(event: K, payload: M[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const listener of [...set]) {
      try {
        (listener as Listener<M[K]>)(payload);
      } catch (error) {
        console.error(`[EventBus] listener for "${String(event)}" threw:`, error);
      }
    }
  }

  clear(): void {
    this.listeners.clear();
  }
}

export type DrishtiEventBus = TypedEventBus<DrishtiEventMap>;

export function createEventBus(): DrishtiEventBus {
  return new TypedEventBus<DrishtiEventMap>();
}
