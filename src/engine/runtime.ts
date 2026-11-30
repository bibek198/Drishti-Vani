import {
  createEventBus,
  type DetectedObjectRecord,
  type DrishtiEventBus,
  type LanguageTag,
} from '../contracts';
import { createAudioPipeline, type AudioPipeline } from './audio/audioPipeline';
import { createGeminiClientFromEnv, type GeminiClient } from './cloud/geminiClient';
import { captureFrameAsJpeg } from './cloud/frameCapture';
import { triggerHaptic } from './haptics';
import { QueryEngine } from './queryEngine';
import { EmergencyCalloutSystem } from './safety/emergencyCallout';
import { CameraController, CameraError, type CameraErrorCode } from './vision/camera';
import { loadCocoSsdDetector, VisionSentinel, type LoadedDetector } from './vision/detector';
import { LuminanceSampler } from './vision/luminance';
import { SpatialRingBuffer } from './vision/spatialBuffer';

export type SpeechMode = 'WISPR_FLOW_DESKTOP' | 'WEB_SPEECH_MOBILE';
export type RuntimeErrorCode = CameraErrorCode | 'MODEL_LOAD_FAILED';

/** Status updates that do not travel on the domain event bus. */
export type RuntimeStatus =
  | { type: 'camera'; active: boolean }
  | { type: 'mic'; active: boolean }
  | { type: 'ready'; backend: string }
  | { type: 'error'; code: RuntimeErrorCode }
  | { type: 'curtain'; enabled: boolean }
  | { type: 'luminance'; value: number }
  | { type: 'audio-unlocked' }
  | { type: 'cloud'; configured: boolean }
  | {
      type: 'vision';
      active: DetectedObjectRecord[];
      decay: DetectedObjectRecord[];
      frameProcessingMs: number;
      fps: number;
      tensorCount: number | null;
    };

export interface DrishtiRuntimeOptions {
  speechMode: SpeechMode;
  onStatus: (status: RuntimeStatus) => void;
}

const CAMERA_DENIED_TEXT = 'Camera permission nahi mili. Please settings check karein.';

// One model per page: survives React StrictMode double-mounts and runtime restarts.
let detectorPromise: Promise<LoadedDetector> | null = null;
function getDetector(): Promise<LoadedDetector> {
  detectorPromise ??= loadCocoSsdDetector().catch((error: unknown) => {
    detectorPromise = null;
    throw error;
  });
  return detectorPromise;
}

/** Picks the input tier: touch devices use Web Speech, desktops use the Wispr Flow bridge. */
export function defaultSpeechMode(): SpeechMode {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'WISPR_FLOW_DESKTOP';
  }
  return window.matchMedia('(pointer: coarse)').matches
    ? 'WEB_SPEECH_MOBILE'
    : 'WISPR_FLOW_DESKTOP';
}

/**
 * Composition root: owns every engine subsystem and their wiring.
 *
 *   camera → VisionSentinel → SpatialRingBuffer → bus 'vision:frame' → EmergencyCalloutSystem
 *   Wispr / Web Speech / simulator → SpeechIngestionBridge → bus 'speech:ingested' → QueryEngine
 *   QueryEngine + EmergencyCalloutSystem → AudioMutexEngine (single audio owner)
 *
 * The runtime never speaks on its own except the one-time camera-permission fallback the
 * flow doc requires; everything else is a reply to a query or a verified hazard.
 */
export class DrishtiRuntime {
  readonly bus: DrishtiEventBus;
  readonly buffer: SpatialRingBuffer;
  readonly audio: AudioPipeline;

  private readonly opts: DrishtiRuntimeOptions;
  private readonly camera = new CameraController();
  private readonly gemini: GeminiClient;
  private readonly emergency: EmergencyCalloutSystem;
  private readonly query: QueryEngine;
  private readonly unsubscribers: Array<() => void> = [];
  private sentinel: VisionSentinel | null = null;
  private detector: LoadedDetector | null = null;
  private video: HTMLVideoElement | null = null;
  private speechMode: SpeechMode;
  private curtain = false;
  private audioUnlocked = false;
  private disposed = false;

  constructor(options: DrishtiRuntimeOptions) {
    this.opts = options;
    this.speechMode = options.speechMode;
    this.bus = createEventBus();
    this.buffer = new SpatialRingBuffer();
    this.gemini = createGeminiClientFromEnv();

    this.audio = createAudioPipeline(this.bus, {
      recognitionLanguage: 'hi-IN',
      onListeningChange: (active) => {
        options.onStatus({ type: 'mic', active });
      },
      onRejected: (event, reason) => {
        // Buzz only for deliberate inputs; street noise on the open mic must stay silent.
        const deliberate = event.source !== 'WEB_SPEECH_MOBILE';
        if (deliberate && reason !== 'DUPLICATE' && reason !== 'MUTED')
          triggerHaptic('ERROR_REJECT');
      },
    });

    this.query = new QueryEngine({
      bus: this.bus,
      memory: this.buffer,
      speech: this.audio.mutex,
      cloud: this.gemini.isConfigured() ? this.gemini : null,
      captureFrame: () => (this.video ? captureFrameAsJpeg(this.video) : null),
      isCurtainEnabled: () => this.curtain,
      setCurtainEnabled: (enabled) => {
        this.setCurtain(enabled);
      },
    });

    this.emergency = new EmergencyCalloutSystem({
      bus: this.bus,
      audio: this.audio.mutex,
      getAreaHistory: (id) => this.buffer.getAreaHistory(id),
      getLanguage: () => this.query.getLastLanguage(),
    });

    this.unsubscribers.push(
      this.bus.on('speech:ingested', () => {
        triggerHaptic('QUERY_CAPTURED');
      }),
      // Evaluator test bench: the same pipelines as speech, never a separate demo path.
      this.bus.on('simulator:trigger', (action) => {
        if (action.actionId === 'TRIGGER_EMERGENCY_SIM') {
          this.emergency.simulate(action.mockDataPayload?.mockLabel ?? 'car');
        } else {
          this.audio.ingestion.injectSimulated(action.simulatedTranscript, action.targetLanguage);
        }
      }),
      this.bus.on('vision:frame', (frame) => {
        // UI only: skip the React + HUD repaint while the mic re-arm timer is pending so it
        // fires on time. Hazard evaluation (a separate subscriber) still sees every frame.
        if (this.audio.mutex.getState().rearmTimerId !== null) return;
        const stats = this.sentinel?.getStats();
        options.onStatus({
          type: 'vision',
          active: this.buffer.getActive(frame.timestamp),
          decay: this.buffer.getDecay(frame.timestamp),
          frameProcessingMs: frame.frameProcessingMs,
          fps: stats?.fps ?? 0,
          tensorCount: this.detector?.getTensorCount() ?? null,
        });
      }),
    );

    this.query.start();
    this.emergency.start();
  }

  /** Starts camera and vision. Resolves once the sentinel is running (or failed). */
  async start(video: HTMLVideoElement): Promise<void> {
    this.video = video;
    this.opts.onStatus({ type: 'cloud', configured: this.gemini.isConfigured() });
    try {
      await this.camera.start(video);
      if (this.isDisposed()) return;
      this.camera.setCurtain(this.curtain);
      this.opts.onStatus({ type: 'camera', active: true });
    } catch (error) {
      if (this.isDisposed()) return;
      const code: RuntimeErrorCode = error instanceof CameraError ? error.code : 'UNKNOWN';
      this.opts.onStatus({ type: 'error', code });
      if (code === 'PERMISSION_DENIED') void this.audio.mutex.speak(CAMERA_DENIED_TEXT, 'hi-IN');
      return;
    }

    try {
      this.detector = await getDetector();
    } catch (error) {
      console.error('[Runtime] COCO-SSD failed to load:', error);
      if (!this.isDisposed()) this.opts.onStatus({ type: 'error', code: 'MODEL_LOAD_FAILED' });
      return;
    }
    if (this.isDisposed()) return;

    this.sentinel = new VisionSentinel({
      model: this.detector.model,
      buffer: this.buffer,
      bus: this.bus,
      luminanceSampler: new LuminanceSampler(),
      // Keep the main thread free while the mic re-arm timer is pending (85 ± 10 ms budget).
      shouldDefer: () => this.audio.mutex.getState().rearmTimerId !== null,
      onLuminance: (value) => {
        this.opts.onStatus({ type: 'luminance', value });
      },
    });
    this.sentinel.setSuspended(this.curtain);
    this.sentinel.start(video);
    this.applySpeechMode();
    this.opts.onStatus({ type: 'ready', backend: this.detector.backend });
    triggerHaptic('SYSTEM_READY');
  }

  /** Binds the hidden, always-focused Wispr Flow dictation field. */
  attachWisprInput(element: HTMLInputElement | HTMLTextAreaElement): () => void {
    return this.audio.ingestion.attachWisprInput(element);
  }

  /**
   * Must run inside a user gesture: resumes Web Audio, primes speech synthesis, and starts
   * Web Speech on mobile (mic permission prompts need activation on some browsers).
   */
  unlockAudio(): void {
    if (this.audioUnlocked) return;
    this.audioUnlocked = true;
    void this.audio.tone.unlock();
    if (typeof speechSynthesis !== 'undefined') {
      // A zero-length utterance satisfies iOS's "first speak() inside a gesture" rule silently.
      speechSynthesis.speak(new SpeechSynthesisUtterance(''));
    }
    this.applySpeechMode();
    this.opts.onStatus({ type: 'audio-unlocked' });
  }

  setSpeechMode(mode: SpeechMode): void {
    this.speechMode = mode;
    this.applySpeechMode();
  }

  getSpeechMode(): SpeechMode {
    return this.speechMode;
  }

  /** Privacy curtain: black frames, no inference, no memory, no hazard checks; mic stays on. */
  setCurtain(enabled: boolean): void {
    if (this.curtain === enabled) return;
    this.curtain = enabled;
    this.camera.setCurtain(enabled);
    this.sentinel?.setSuspended(enabled);
    this.emergency.setEnabled(!enabled);
    if (enabled) this.buffer.clear();
    this.bus.emit('curtain:toggled', { enabled });
    this.opts.onStatus({ type: 'curtain', enabled });
    triggerHaptic('PRIVACY_TOGGLE');
  }

  isCurtainEnabled(): boolean {
    return this.curtain;
  }

  /** Evaluator test bench: inject a query as if spoken. */
  injectQuery(transcript: string, language?: LanguageTag): void {
    this.audio.ingestion.injectSimulated(transcript, language);
  }

  /** Evaluator test bench: drive the real emergency dispatch path. */
  simulateHazard(): boolean {
    return this.emergency.simulate();
  }

  getVideo(): HTMLVideoElement | null {
    return this.video;
  }

  getTensorCount(): number | null {
    return this.detector?.getTensorCount() ?? null;
  }

  dispose(): void {
    this.disposed = true;
    this.unsubscribers.forEach((u) => {
      u();
    });
    this.query.stop();
    this.emergency.stop();
    this.sentinel?.stop(); // model is shared across runtimes; do not dispose it here
    this.sentinel = null;
    this.camera.stop();
    this.audio.dispose();
    this.bus.clear();
    this.video = null;
  }

  /** Method (not field) read: the flag can flip while start() is awaiting camera / model. */
  private isDisposed(): boolean {
    return this.disposed;
  }

  private applySpeechMode(): void {
    const ingestion = this.audio.ingestion;
    if (this.speechMode === 'WEB_SPEECH_MOBILE' && this.audioUnlocked) {
      if (!ingestion.startListening()) this.opts.onStatus({ type: 'mic', active: false });
    } else {
      ingestion.stopListening();
    }
  }
}
