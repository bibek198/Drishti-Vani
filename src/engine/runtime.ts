import {
  createEventBus,
  type DetectedObjectRecord,
  type DrishtiEventBus,
  type LanguageTag,
} from '../contracts';
import { isThreatClass } from '../config/constants';
import { createAudioPipeline, type AudioPipeline } from './audio/audioPipeline';
import { CloudVoice, createCacheStorageClipStore } from './audio/cloudVoice';
import { getVoicePreference } from './audio/voiceSettings';
import { wisprCue, wisprNotHeard, wisprNotReady, wisprUnreachable } from './audio/wisprCue';
import { OneShotCapture, WisprTranscriber } from './audio/wisprVoice';
import {
  createGeminiClientFromEnv,
  getOrCreateDeviceId,
  resolveApiBaseUrl,
  type GeminiClient,
} from './cloud/geminiClient';
import { captureFrameForUpload } from './cloud/frameCapture';
import { triggerHaptic } from './haptics';
import { BrowserGeoSource } from './memory/geo';
import { MemorySystem } from './memory/memorySystem';
import { createDefaultMemoryStorage } from './memory/storage';
import { createDefaultPrivacyGuard, getDefaultFaceRedactor } from './privacy';
import { cloudConsent } from './privacy/consent';
import { QueryEngine } from './queryEngine';
import { EmergencyCalloutSystem, likelyAlertPhrases } from './safety/emergencyCallout';
import { HazardEngine } from './safety/hazardEngine';
import { egoMotion } from './sensors/egoMotion';
import { MediaSessionTrigger } from './triggers/mediaSessionTrigger';
import { DeviceHeadingSource } from './sensors/heading';
import { EmergencyToneGenerator } from './audio/toneGenerator';
import { CameraController, CameraError, type CameraErrorCode } from './vision/camera';
import { DepthEstimator, exclusionBoxes } from './vision/depth/depthEstimator';
import {
  getDepthPreference,
  isTouchPhone,
  isDepthSensingEnabled,
  subscribeDepthPreference,
} from './vision/depth/depthSettings';
import {
  loadCocoSsdDetector,
  VisionSentinel,
  type DetectorKind,
  type LoadedDetector,
} from './vision/detector';
import { probeYoloModel, readDetectorPreference, selectDetector } from './vision/detectorSelection';
import { GuideController } from './navigation/guideController';
import { setActiveDetectorLabels } from './vision/labels';
import { LuminanceSampler } from './vision/luminance';
import { SpatialRingBuffer } from './vision/spatialBuffer';
import {
  pitchDegFromOrientation,
  plausibleHeightM,
  sampleDisparityMap,
  XrDepthProvider,
  type CpuDepthSample,
} from './vision/xr/xrDepth';
import { isXrDepthSupported, XrDepthSession, type XrPose } from './vision/xr/xrSession';
import { defaultYoloModelUrls, loadYoloDetector } from './vision/yoloDetector';
import { resumePerception, ScreenWakeLock } from './wakeLock';

/** Which Wispr Flow the user has: desktop (hotkey) or mobile (floating bubble). */
export type SpeechMode = 'WISPR_FLOW_DESKTOP' | 'WISPR_FLOW_MOBILE';
export type RuntimeErrorCode = CameraErrorCode | 'MODEL_LOAD_FAILED';

/** Status updates that do not travel on the domain event bus. */
export type RuntimeStatus =
  | { type: 'camera'; active: boolean }
  | { type: 'mic'; active: boolean }
  | { type: 'ready'; backend: string; detector: DetectorKind }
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
      /** A whitelisted vehicle (EMERGENCY.THREAT_CLASSES, e.g. car or auto) is in view. */
      vehicleInView: boolean;
    };

export interface DrishtiRuntimeOptions {
  speechMode: SpeechMode;
  /** Language for spoken cues (Wispr Flow detects the spoken language itself). */
  voiceLanguage: LanguageTag;
  onStatus: (status: RuntimeStatus) => void;
}

/** The device can speak this language itself (no cloud voice needed for replies). */
function hasLocalVoice(language: LanguageTag): boolean {
  if (typeof speechSynthesis === 'undefined') return false;
  const voices = speechSynthesis.getVoices();
  // Voices load lazily on some browsers; until then assume only Hindi/English exist.
  if (voices.length === 0) return language === 'hi-IN' || language === 'en-IN';
  const want = language.toLowerCase();
  return voices.some((v) => v.lang.replace('_', '-').toLowerCase() === want);
}

/** Soft single blip for Ask: unlike the hazard earcons (1 kHz, pulsed). */
const ASK_EARCON = { frequencyHz: 660, durationMs: 90, pulses: 1 } as const;
/** One-tap Wispr: recording ended, the question is on its way. */
const SENT_EARCON = { frequencyHz: 440, durationMs: 70, pulses: 1 } as const;

const CAMERA_DENIED_TEXT = 'Camera permission nahi mili. Please settings check karein.';

// One model per page: survives React StrictMode double-mounts and runtime restarts.
// India YOLO when public/models/drishti-yolo/ holds a model (and ?detector= / localStorage
// 'dv.detector' allow it), COCO-SSD otherwise or if YOLO fails to load or warm up.
let detectorPromise: Promise<LoadedDetector> | null = null;
function getDetector(): Promise<LoadedDetector> {
  const urls = defaultYoloModelUrls();
  detectorPromise ??= selectDetector({
    preference: readDetectorPreference(),
    probeYolo: () => probeYoloModel(urls.modelUrl),
    loadYolo: () => loadYoloDetector(urls),
    loadCocoSsd: () => loadCocoSsdDetector(),
  }).catch((error: unknown) => {
    detectorPromise = null;
    throw error;
  });
  return detectorPromise;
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

/** Touch devices run the Wispr Flow mobile bubble; desktops the Wispr Flow hotkey app. */
export function defaultSpeechMode(): SpeechMode {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'WISPR_FLOW_DESKTOP';
  }
  return window.matchMedia('(pointer: coarse)').matches
    ? 'WISPR_FLOW_MOBILE'
    : 'WISPR_FLOW_DESKTOP';
}

/**
 * Composition root: owns every engine subsystem and their wiring.
 *
 *   camera → VisionSentinel → SpatialRingBuffer → bus 'vision:frame' → EmergencyCalloutSystem
 *   Wispr Flow / simulator → SpeechIngestionBridge → bus 'speech:ingested' → QueryEngine
 *   QueryEngine + EmergencyCalloutSystem → AudioMutexEngine (single audio owner)
 *
 * The runtime never speaks on its own except the one-time camera-permission fallback the
 * flow doc requires; everything else is a reply to a query or a verified hazard.
 */
/** Distance source for the UI chip. */
export type ArDepthState = 'unsupported' | 'available' | 'starting' | 'active';

export class DrishtiRuntime {
  readonly bus: DrishtiEventBus;
  readonly buffer: SpatialRingBuffer;
  readonly audio: AudioPipeline;
  /** v2 memory: L1 working, L2 place, L3 encrypted long-term, conversation. */
  readonly memory: MemorySystem;
  /** Guide mode: continuous panned ticks toward the free path or a target (opt-in). */
  readonly guide: GuideController;

  private readonly opts: DrishtiRuntimeOptions;
  private readonly camera = new CameraController();
  private readonly gemini: GeminiClient;
  /** Sarvam voices via /api/tts plus the cached alert clips (device voices without a key). */
  private readonly voice: CloudVoice;
  private readonly emergency: EmergencyCalloutSystem;
  private readonly query: QueryEngine;
  /** Shared by memory (where things are) and guide mode (target beacon bearing). */
  private readonly heading = new DeviceHeadingSource();
  /** Guide ticks use their own Web Audio voice so hazard earcons can still cut in. */
  private readonly guideTone = new EmergencyToneGenerator();
  /** One-tap Wispr Flow on phones (needs WISPR_API_KEY on the server). */
  private readonly wispr: WisprTranscriber;
  private readonly capture = new OneShotCapture();
  private readonly unsubscribers: Array<() => void> = [];
  // Screen-off survival: keeps the screen awake and revives camera/audio/vision on return.
  private readonly wakeLock = new ScreenWakeLock({
    onResume: () => this.handleResume(),
  });
  // Hands-free Ask on the web build: earbud play/pause/next readies Wispr Flow.
  private readonly mediaTrigger = new MediaSessionTrigger({
    ask: () => {
      this.ask();
    },
  });
  private sentinel: VisionSentinel | null = null;
  // Hazard engine owned here so optional depth sensing can plug into it.
  private readonly hazardEngine = new HazardEngine({ ego: egoMotion });
  private depth: DepthEstimator | null = null;
  /** ARCore depth (WebXR) while a session runs; replaces the monocular estimator. */
  private readonly xrDepth = new XrDepthProvider();
  private xr: XrDepthSession | null = null;
  private xrStarting = false;
  private xrSupported = false;
  private unsubscribeDepthPreference: (() => void) | null = null;
  private detector: LoadedDetector | null = null;
  private video: HTMLVideoElement | null = null;
  private speechMode: SpeechMode;
  private voiceLanguage: LanguageTag;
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
    this.voiceLanguage = options.voiceLanguage;
    this.bus = createEventBus();
    this.buffer = new SpatialRingBuffer();
    this.gemini = createGeminiClientFromEnv();
    this.memory = new MemorySystem({
      heading: this.heading,
      geo: new BrowserGeoSource(),
      storage: createDefaultMemoryStorage(),
    });

    this.audio = createAudioPipeline(this.bus, {
      onListeningChange: (active) => {
        options.onStatus({ type: 'mic', active });
      },
      onRejected: (_event, reason) => {
        // Every Wispr Flow input is deliberate, so a rejected one buzzes.
        if (reason !== 'DUPLICATE') triggerHaptic('ERROR_REJECT');
      },
    });

    this.voice = new CloudVoice({
      baseUrl: resolveApiBaseUrl(import.meta.env.VITE_API_BASE_URL),
      getDeviceId: () => getOrCreateDeviceId(),
      hasLocalVoice,
      store: createCacheStorageClipStore(),
      isOnline: () => typeof navigator === 'undefined' || navigator.onLine,
      // Reply and alert text is sent to the TTS proxy only after cloud consent.
      hasConsent: () => cloudConsent.hasConsent(),
      // Sarvam Bulbul speaks every reply when configured (Settings → Voice), device as fallback.
      preferNatural: () => getVoicePreference() === 'natural',
    });
    this.audio.mutex.setVoice(this.voice);
    const apiBase = resolveApiBaseUrl(import.meta.env.VITE_API_BASE_URL);
    this.wispr = new WisprTranscriber({
      baseUrl: apiBase ?? '',
      getDeviceId: () => getOrCreateDeviceId(),
    });
    if (apiBase !== null && isTouchPhone()) void this.wispr.isAvailable();
    void this.voice.loadCache();

    this.guide = new GuideController({
      bus: this.bus,
      player: this.guideTone,
      heading: this.heading,
      speak: (text, language) => {
        void this.audio.mutex.speak(text, language);
      },
    });

    this.query = new QueryEngine({
      bus: this.bus,
      memory: this.buffer,
      speech: this.audio.mutex,
      cloud: this.gemini.isConfigured() ? this.gemini : null,
      // Faces are pixelated on the canvas before JPEG encoding (fails closed, see privacy/).
      // Reading modes pass { resolution: 'high' } through.
      captureFrame: (options) =>
        this.video
          ? captureFrameForUpload(this.video, options ?? {}, getDefaultFaceRedactor())
          : null,
      privacy: createDefaultPrivacyGuard(),
      isCurtainEnabled: () => this.curtain,
      setCurtainEnabled: (enabled) => {
        this.setCurtain(enabled);
      },
      memorySystem: this.memory,
      guide: this.guide,
    });

    this.emergency = new EmergencyCalloutSystem({
      bus: this.bus,
      audio: this.audio.mutex,
      // Alerts follow the language the user last spoke; before any query, the language setting.
      getLanguage: () => this.query.getLastQueryLanguage() ?? this.voiceLanguage,
      // IMU walking state: closing explained by the user's own steps → OBSTACLE, not vehicle.
      ego: egoMotion,
      engine: this.hazardEngine,
    });
    egoMotion.attach();
    void isXrDepthSupported().then((supported) => {
      this.xrSupported = supported;
      // ARCore phones get measured depth on demand; 'auto' then skips the heavy model.
      if (supported) this.applyDepthSensing();
    });
    this.unsubscribeDepthPreference = subscribeDepthPreference(() => {
      this.applyDepthSensing();
    });

    this.unsubscribers.push(
      // Alert clips are fetched only with consent: cache them as soon as it is given.
      cloudConsent.subscribe(() => {
        if (cloudConsent.hasConsent()) this.prewarmAlertClips();
      }),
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
      void this.wakeLock.enable();
      // Memory listens to vision frames; compass + coarse location start with the camera.
      this.memory.start(this.bus);
      this.memory.setCurtain(this.curtain);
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
      console.error('[Runtime] Object detector failed to load:', error);
      if (!this.isDisposed()) this.opts.onStatus({ type: 'error', code: 'MODEL_LOAD_FAILED' });
      return;
    }
    if (this.isDisposed()) return;
    const detectorKind = this.detector.kind ?? 'coco-ssd';
    // Route FIND_OBJECT on-device only for classes this detector can actually see.
    setActiveDetectorLabels(this.detector.classNames ?? null);
    if (this.detector.thresholds) {
      this.buffer.setMinDetectionConfidence(this.detector.thresholds.minScore);
    }

    this.sentinel?.stop();
    this.sentinel = new VisionSentinel({
      model: this.detector.model,
      ...(this.detector.thresholds ? { thresholds: this.detector.thresholds } : {}),
      buffer: this.buffer,
      bus: this.bus,
      luminanceSampler: new LuminanceSampler(),
      // Keep the main thread free while the mic re-arm timer is pending (85 ± 10 ms budget).
      shouldDefer: () => this.audio.mutex.getState().rearmTimerId !== null,
      // Adaptive FPS: faster while walking, slower when still (IMU step detection).
      getWalkingState: () => egoMotion.getWalkingState(),
      onLuminance: (value) => {
        this.opts.onStatus({ type: 'luminance', value });
      },
    });
    this.sentinel.setSuspended(this.curtain);
    this.sentinel.start(video);
    this.applyDepthSensing();
    this.prewarmAlertClips();
    this.opts.onStatus({ type: 'ready', backend: this.detector.backend, detector: detectorKind });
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
    return this.audio.ingestion.attachWisprInput(element, { source: this.speechMode });
  }

  /**
   * Must run inside a user gesture: resumes Web Audio, primes speech synthesis and asks for
   * motion-sensor permission.
   */
  unlockAudio(): void {
    void this.wakeLock.acquire(); // some browsers only grant the lock inside a gesture
    if (this.audioUnlocked) return;
    this.audioUnlocked = true;
    void this.audio.tone.unlock();
    void this.guideTone.unlock();
    // iOS 13+ only delivers devicemotion after a permission prompt from a user gesture.
    void egoMotion.requestPermission().then((granted) => {
      if (granted) egoMotion.attach();
    });
    void this.memory.requestSensorPermission();
    void this.mediaTrigger.start(); // needs a user gesture (autoplay policy)
    if (typeof speechSynthesis !== 'undefined') {
      // A zero-length utterance satisfies iOS's "first speak() inside a gesture" rule silently.
      speechSynthesis.speak(new SpeechSynthesisUtterance(''));
    }
    this.opts.onStatus({ type: 'audio-unlocked' });
  }

  /** Guide button: starts free guiding in the user's language (inside a user gesture). */
  startGuide(): void {
    this.unlockAudio();
    if (this.curtain) return;
    this.guide.start(this.query.getLastQueryLanguage() ?? this.voiceLanguage);
  }

  stopGuide(): void {
    this.guide.stop();
  }

  /** Where distances come from: ARCore depth, or the camera-only estimate. */
  getArDepthState(): ArDepthState {
    if (this.xr) return 'active';
    if (this.xrStarting) return 'starting';
    return this.xrSupported ? 'available' : 'unsupported';
  }

  /**
   * Starts ARCore depth (must run inside a user gesture). ARCore owns the camera during the
   * session: its camera image (camera-access) feeds the same <video>, so detection, memory
   * and cloud capture keep working. Resolves false when the session could not start.
   */
  async startArDepth(overlayRoot: Element): Promise<boolean> {
    if (this.xr || this.xrStarting || this.curtain || !this.xrSupported || this.isDisposed()) {
      return false;
    }
    this.unlockAudio();
    this.xrStarting = true;
    const canvas = document.createElement('canvas');
    let session: XrDepthSession;
    try {
      session = await XrDepthSession.start({
        overlayRoot,
        cameraCanvas: canvas,
        callbacks: {
          onDepth: (info, portrait, pose) => {
            this.onXrDepth(info, portrait, pose);
          },
          onEnd: () => {
            void this.onXrEnded();
          },
        },
      });
    } catch (error) {
      console.warn('[Runtime] ARCore depth did not start:', error);
      return false;
    } finally {
      this.xrStarting = false;
    }
    // Method reads: the curtain or a dispose may have happened while the session started.
    if (this.isDisposed() || this.isCurtainEnabled()) {
      await session.end();
      return false;
    }
    this.xr = session;
    this.stopDepthSensing(); // measured depth replaces the monocular estimate
    this.xrDepth.setSuspended(false);
    this.hazardEngine.setDepthProvider(this.xrDepth);
    this.guide.setDepthSource({
      columns: (now) => this.xrDepth.getColumnDepth(now),
      boxDistance: (record, now) =>
        this.xrDepth.getObservation(now)?.distanceInBox(record.bbox) ?? null,
    });
    const video = this.video;
    if (video) {
      this.camera.stop();
      video.srcObject = canvas.captureStream(15);
      void video.play().catch(() => undefined);
      this.sentinel?.start(video);
    }
    return true;
  }

  /** Ends ARCore depth; the phone camera and the camera-only estimate come back. */
  async stopArDepth(): Promise<void> {
    await this.xr?.end();
  }

  private onXrDepth(info: CpuDepthSample, portrait: boolean, pose: XrPose): void {
    const map = sampleDisparityMap(info, portrait, Date.now());
    const heightM = plausibleHeightM(pose.floorY);
    this.xrDepth.setExcludedBoxes(exclusionBoxes(this.buffer.getActive()));
    this.xrDepth.update(map, {
      pitchDeg: pitchDegFromOrientation(pose.orientation),
      ...(heightM !== null ? { heightM } : {}),
    });
    // Without camera-access there are no vision frames: steer from depth alone.
    if (this.xr?.cameraFrames === 0) this.guide.onFrame([]);
  }

  private async onXrEnded(): Promise<void> {
    this.xr = null;
    this.xrDepth.clear();
    this.guide.setDepthSource(null);
    this.hazardEngine.setDepthProvider(null);
    const video = this.video;
    if (this.isDisposed() || !video) return;
    video.srcObject = null;
    try {
      await this.camera.start(video);
      if (this.isDisposed()) {
        this.camera.stop();
        return;
      }
      this.camera.setCurtain(this.curtain);
      this.sentinel?.start(video);
      this.opts.onStatus({ type: 'camera', active: true });
    } catch {
      this.opts.onStatus({ type: 'camera', active: false });
    }
    this.applyDepthSensing();
  }

  setSpeechMode(mode: SpeechMode): void {
    this.speechMode = mode;
  }

  setVoiceLanguage(language: LanguageTag): void {
    this.voiceLanguage = language;
    this.prewarmAlertClips();
  }

  /** Background: cache natural-voice clips of likely alerts so they play instantly later. */
  private prewarmAlertClips(): void {
    const language = this.voiceLanguage;
    void this.voice.prewarm(likelyAlertPhrases(language).map((text) => ({ text, language })));
  }

  /**
   * Ask (volume triple-press on Android, earbud button, Space/shortcut, the Ask button):
   * interrupts a normal reply, focuses the Wispr Flow dictation field, plays a short earcon
   * and speaks how to talk ("Wispr Flow hotkey dabakar boliye"). Wispr Flow does the
   * listening; its text arrives through the dictation field. Returns false when no field is
   * attached yet (the user hears that Wispr Flow is not ready).
   */
  ask(): boolean {
    this.unlockAudio();
    this.audio.mutex.bargeIn();
    // Second tap while listening: send now.
    if (this.capture.active) {
      this.capture.finishNow();
      return true;
    }
    if (this.canAskOneTap()) {
      void this.askOneTap();
      return true;
    }
    return this.askWithDictationField();
  }

  /** Phones with the Wispr Flow API on the server: tap, speak, sent on silence. */
  private canAskOneTap(): boolean {
    return isTouchPhone() && OneShotCapture.isSupported() && this.wispr.isKnownAvailable();
  }

  private async askOneTap(): Promise<void> {
    const language = this.query.getLastQueryLanguage() ?? this.voiceLanguage;
    this.wispr.warmUp();
    triggerHaptic('QUERY_CAPTURED');
    await this.audio.tone.play(ASK_EARCON).catch(() => undefined);
    // Let the earcon fade so it is not recorded as speech.
    await new Promise((r) => setTimeout(r, 120));
    this.audio.ingestion.reportListening(true);
    const outcome = await this.capture.record();
    this.audio.ingestion.reportListening(false);
    if (this.isDisposed()) return;
    if (outcome.kind === 'CANCELLED') return;
    if (outcome.kind === 'MIC_ERROR') {
      console.warn('[Runtime] one-tap Wispr: microphone', outcome.message);
      this.askWithDictationField();
      return;
    }
    if (outcome.kind === 'NO_SPEECH') {
      const cue = wisprNotHeard(language);
      void this.audio.mutex.speak(cue.text, cue.language);
      return;
    }
    void this.audio.tone.play(SENT_EARCON).catch(() => undefined);
    const result = await this.wispr.transcribe(outcome.wavBase64, language);
    if (this.isDisposed()) return;
    if (result.ok) {
      if (result.text === '') {
        const cue = wisprNotHeard(language);
        void this.audio.mutex.speak(cue.text, cue.language);
        return;
      }
      this.audio.ingestion.ingest(result.text, 'WISPR_FLOW_MOBILE', 1, undefined, 'DICTATION');
      return;
    }
    triggerHaptic('ERROR_REJECT');
    if (result.reason === 'NOT_CONFIGURED') {
      this.askWithDictationField(); // the key went away: back to the Wispr keyboard
      return;
    }
    const cue = wisprUnreachable(language);
    void this.audio.mutex.speak(cue.text, cue.language);
  }

  /** Wispr Flow through the dictation field (desktop hotkey, or the Wispr keyboard on phones). */
  private askWithDictationField(): boolean {
    const ready = this.audio.ingestion.focusDictation();
    triggerHaptic(ready ? 'QUERY_CAPTURED' : 'ERROR_REJECT');
    const device = this.speechMode === 'WISPR_FLOW_MOBILE' ? 'mobile' : 'desktop';
    const cue = ready ? wisprCue(device, this.voiceLanguage) : wisprNotReady(this.voiceLanguage);
    void this.audio.tone
      .play(ASK_EARCON)
      .catch(() => undefined)
      .then(() => this.audio.mutex.speak(cue.text, cue.language));
    return ready;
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
    this.depth?.setSuspended(enabled);
    this.xrDepth.setSuspended(enabled);
    // The curtain means no camera at all: end the ARCore session too.
    if (enabled) void this.xr?.end();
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
    void this.wakeLock.disable();
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.onOnline);
      window.removeEventListener('offline', this.onOffline);
    }
    this.unsubscribers.forEach((u) => {
      u();
    });
    this.query.stop();
    this.guide.dispose();
    void this.guideTone.dispose();
    this.emergency.stop();
    egoMotion.detach();
    this.memory.stop();
    this.mediaTrigger.stop();
    this.sentinel?.stop(); // model is shared across runtimes; do not dispose it here
    this.sentinel = null;
    this.unsubscribeDepthPreference?.();
    this.stopDepthSensing();
    void this.xr?.end();
    this.camera.stop();
    this.audio.dispose();
    this.bus.clear();
    this.video = null;
  }

  /**
   * Page visible again after the screen slept: restart a dead camera track, re-resume the
   * AudioContext (if the user had unlocked it) and re-arm the vision scheduler.
   */
  private async handleResume(): Promise<void> {
    const video = this.video;
    // During an ARCore session the camera belongs to ARCore; nothing to restart here.
    if (this.isDisposed() || !video || this.xr) return;
    const report = await resumePerception({
      ensureCameraPlaying: () => this.camera.ensurePlaying(),
      restartCamera: async () => {
        await this.camera.start(video);
        if (this.isDisposed()) this.camera.stop();
        else this.camera.setCurtain(this.curtain);
      },
      resumeAudio: () => (this.audioUnlocked ? this.audio.tone.unlock() : undefined),
      restartSentinel: () => {
        if (!this.isDisposed()) this.sentinel?.start(video);
      },
    });
    if (this.isDisposed()) return;
    if (report.cameraRestarted || report.cameraFailed) {
      this.opts.onStatus({ type: 'camera', active: this.camera.isActive() });
    }
  }

  /**
   * Depth sensing (optional, battery-heavy): runs when the user turns it on, or on 'auto' when
   * the device is capable. Feeds drop-off / obstacle candidates and metric distances to the
   * hazard engine; vision and alerts work the same without it.
   */
  private applyDepthSensing(): void {
    const video = this.video;
    if (!video || this.isDisposed() || !this.sentinel || this.xr) return;
    // On 'auto', an ARCore phone uses ARCore depth (USE ARCORE DEPTH) instead of running the
    // monocular model next to the detector, which slows detection a lot on phones.
    const enabled =
      isDepthSensingEnabled() && !(getDepthPreference() === 'auto' && this.xrSupported);
    if (enabled && !this.depth) {
      const depth = new DepthEstimator({
        getDetections: () => this.buffer.getActive(),
        // Same rule as vision: keep the main thread free during the mic re-arm window.
        shouldPause: () => this.audio.mutex.getState().rearmTimerId !== null,
        onError: (message, fatal) => {
          console.warn('[Runtime] depth sensing:', message);
          if (fatal) this.stopDepthSensing();
        },
      });
      depth.setSuspended(this.curtain);
      depth.start(video);
      this.depth = depth;
      this.hazardEngine.setDepthProvider(depth);
    } else if (!enabled && this.depth) {
      this.stopDepthSensing();
    }
  }

  private stopDepthSensing(): void {
    this.hazardEngine.setDepthProvider(null);
    this.depth?.dispose();
    this.depth = null;
  }

  /** Method (not field) read: the flag can flip while start() is awaiting camera / model. */
  private isDisposed(): boolean {
    return this.disposed;
  }
}
