import {
  createEventBus,
  type DetectedObjectRecord,
  type DrishtiEventBus,
  type LanguageTag,
} from '../contracts';
import { isThreatClass } from '../config/constants';
import { createAudioPipeline, type AudioPipeline } from './audio/audioPipeline';
import { SpeechIngestionBridge } from './audio/speechIngestion';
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
  | { type: 'network'; online: boolean }
  | { type: 'hazard-refused'; reason: 'NO_VEHICLE' | 'COOLDOWN_OR_DISABLED' }
  | {
      type: 'vision';
      active: DetectedObjectRecord[];
      decay: DetectedObjectRecord[];
      frameProcessingMs: number;
      fps: number;
      tensorCount: number | null;
      /** A whitelisted vehicle (car/bus/truck/motorcycle/bicycle) is currently in view. */
      vehicleInView: boolean;
    };

export interface DrishtiRuntimeOptions {
  speechMode: SpeechMode;
  /** Web Speech: listen continuously (hands-free) instead of tap-to-ask. */
  handsFree: boolean;
  /** Recogniser locale for Web Speech. */
  voiceLanguage: LanguageTag;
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

/** Touch devices: tap-to-ask (Android continuous recognition is unreliable). Desktop: hands-free. */
export function defaultHandsFree(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
  return !window.matchMedia('(pointer: coarse)').matches;
}

/** Hinglish speakers are transcribed most usefully by en-IN on desktop; hi-IN on phones. */
export function defaultVoiceLanguage(): LanguageTag {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'en-IN';
  return window.matchMedia('(pointer: coarse)').matches ? 'hi-IN' : 'en-IN';
}

/** Largest whitelisted vehicle in view, preferring the CENTER corridor. */
export function nearestVehicle(
  active: readonly DetectedObjectRecord[],
): DetectedObjectRecord | null {
  const vehicles = active.filter((r) => isThreatClass(r.label));
  if (vehicles.length === 0) return null;
  const score = (r: DetectedObjectRecord): number =>
    (r.spatial.sector === 'CENTER' ? 10 : 0) + r.bbox.areaRatio;
  return vehicles.reduce((a, b) => (score(b) > score(a) ? b : a));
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
  private handsFree: boolean;
  private curtain = false;
  private readonly onOnline = (): void => {
    this.opts.onStatus({ type: 'network', online: true });
  };
  private readonly onOffline = (): void => {
    this.opts.onStatus({ type: 'network', online: false });
  };
  private audioUnlocked = false;
  private disposed = false;

  constructor(options: DrishtiRuntimeOptions) {
    this.opts = options;
    this.speechMode = options.speechMode;
    this.handsFree = options.handsFree;
    this.bus = createEventBus();
    this.buffer = new SpatialRingBuffer();
    this.gemini = createGeminiClientFromEnv();

    this.audio = createAudioPipeline(this.bus, {
      recognitionLanguage: options.voiceLanguage,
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
          this.checkVehicleHazard();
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
          vehicleInView: nearestVehicle(this.buffer.getActive(frame.timestamp)) !== null,
        });
      }),
    );

    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.onOnline);
      window.addEventListener('offline', this.onOffline);
      options.onStatus({ type: 'network', online: navigator.onLine });
    }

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

    this.sentinel?.stop();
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

  /** Re-requests the camera (after a permission change or plugging one in). */
  async retryCamera(): Promise<void> {
    const video = this.video;
    if (!video || this.isDisposed()) return;
    this.camera.stop();
    await this.start(video);
  }

  /** Binds the Wispr Flow dictation field. */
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

  setHandsFree(handsFree: boolean): void {
    this.handsFree = handsFree;
    this.applySpeechMode();
  }

  setVoiceLanguage(language: LanguageTag): void {
    this.audio.ingestion.setRecognitionLanguage(language);
  }

  /**
   * Tap-to-ask: interrupts a normal reply (barge-in) and opens one recognition session.
   * Returns false if the browser has no Web Speech support.
   */
  ask(): boolean {
    this.unlockAudio();
    if (!SpeechIngestionBridge.isWebSpeechSupported()) return false;
    const interrupted = this.audio.mutex.bargeIn();
    const open = (): void => {
      this.audio.ingestion.startSingleShot();
    };
    // Let the cancelled utterance flush before the mic opens (avoids hearing its tail).
    if (interrupted) globalThis.setTimeout(open, 120);
    else open();
    return true;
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

  /**
   * Evaluator hazard check: runs the alert on the nearest REAL detected vehicle only.
   * Refuses (and reports why) when no vehicle is in view.
   */
  checkVehicleHazard(): boolean {
    const vehicle = nearestVehicle(this.buffer.getActive());
    if (!vehicle) {
      this.opts.onStatus({ type: 'hazard-refused', reason: 'NO_VEHICLE' });
      return false;
    }
    const fired = this.emergency.checkDetectedVehicle(vehicle);
    if (!fired) this.opts.onStatus({ type: 'hazard-refused', reason: 'COOLDOWN_OR_DISABLED' });
    return fired;
  }

  getVideo(): HTMLVideoElement | null {
    return this.video;
  }

  getTensorCount(): number | null {
    return this.detector?.getTensorCount() ?? null;
  }

  dispose(): void {
    this.disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.onOnline);
      window.removeEventListener('offline', this.onOffline);
    }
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
    // Hands-free only in Web Speech mode; tap-to-ask opens single sessions via ask().
    if (this.speechMode === 'WEB_SPEECH_MOBILE' && this.handsFree && this.audioUnlocked) {
      if (!ingestion.startListening()) this.opts.onStatus({ type: 'mic', active: false });
    } else {
      ingestion.stopListening();
    }
  }
}
