/**
 * Domain contracts for Drishti-Vani.
 * Source of truth: drishti_vani_data_interface_schemas.md (v1.0).
 */

// ─────────────────────────────────────────────────────────────
// Shared primitives
// ─────────────────────────────────────────────────────────────

/**
 * The ten v2 languages (spec §2.5). The runtime list, script metadata and phrase fallback
 * rules live in src/engine/audio/language.ts (`LANGUAGE_TAGS`, `pickPhrase`).
 */
export type LanguageTag =
  'hi-IN' | 'gu-IN' | 'mr-IN' | 'ta-IN' | 'te-IN' | 'bn-IN' | 'kn-IN' | 'ml-IN' | 'pa-IN' | 'en-IN';

/** User setting: follow the language of each utterance, or always use one language. */
export type LanguagePreference = 'auto' | LanguageTag;

// ─────────────────────────────────────────────────────────────
// §2 Spatial & Vision Domain
// ─────────────────────────────────────────────────────────────

/**
 * Normalized 2D bounding box where coordinates represent ratios of viewport dimensions.
 * Range: [0.0, 1.0]
 */
export interface NormalizedBoundingBox {
  /** Top-left X normalized to frame width */
  x: number;
  /** Top-left Y normalized to frame height */
  y: number;
  /** Box width normalized to frame width */
  width: number;
  /** Box height normalized to frame height */
  height: number;
  /** Horizontal centroid: x + width / 2 */
  xCenter: number;
  /** Vertical centroid: y + height / 2 */
  yCenter: number;
  /** Normalized area: width * height */
  areaRatio: number;
}

export type SpatialSector = 'LEFT' | 'CENTER' | 'RIGHT';
export type ProximityTier = 'CLOSE' | 'MID' | 'FAR';

/** Spatial metadata derived from geometry. */
export interface SpatialClassification {
  sector: SpatialSector;
  proximity: ProximityTier;
  confidence: number;
}

export interface DetectedObjectRecord {
  /** Unique persistent tracking ID across frames */
  trackId: string;
  /** Standardized COCO-SSD label (e.g. 'bottle', 'chair', 'car', 'person') */
  label: string;
  /** Detection confidence score [0.0 - 1.0] */
  confidence: number;
  /** Geometric bounding box */
  bbox: NormalizedBoundingBox;
  /** Classified sector and proximity */
  spatial: SpatialClassification;
  /** Timestamp when detected (epoch ms) */
  timestamp: number;
}

/**
 * Temporal ring buffer state (spec name: `SpatialRingBuffer`).
 * Renamed to `SpatialRingBufferState` so the runtime class can own the `SpatialRingBuffer` name.
 */
export interface SpatialRingBufferState {
  /** Active Horizon detections: 0 to 3,000 ms */
  activeTracks: Map<string, DetectedObjectRecord>;
  /** Decay Horizon detections: 3,001 to 8,000 ms */
  decayTracks: Map<string, DetectedObjectRecord>;
  /** Timestamp of most recent frame tick */
  lastFrameTimestamp: number;
  /** Average scene luminance (0.0 to 255.0) */
  sceneLuminance: number;
  /** Low-light flag if sceneLuminance < 40.0 */
  isLowLight: boolean;
}

export interface LoomingVector {
  trackId: string;
  label: string;
  sector: SpatialSector;
  /** Area ratio at t0 */
  previousArea: number;
  /** Area ratio at t1 */
  currentArea: number;
  /** Time delta in milliseconds (t1 - t0) */
  deltaMs: number;
  /** Raw rate: (currentArea - previousArea) / (deltaMs / 1000) */
  expansionRatePerSec: number;
  /** EMA-smoothed expansion rate */
  smoothedExpansionRate: number;
}

/** v2 hazard tiers (spec §2.2): DANGER pre-empts everything; CAUTION is a soft warning. */
export type HazardTier = 'DANGER' | 'CAUTION';
/** What kind of hazard fired. OBSTACLE = static thing the user is walking into. */
export type HazardKind = 'VEHICLE' | 'ANIMAL' | 'GROUND' | 'OBSTACLE';
/** Side the hazard is on / comes from, from the user's point of view. */
export type HazardDirection = 'LEFT' | 'AHEAD' | 'RIGHT';

export interface EmergencyHazardState {
  isHazardActive: boolean;
  hazardClass: string | null;
  loomingVector: LoomingVector | null;
  /** Timestamp when alert was triggered */
  alertTimestamp: number | null;
  /** True if currently in 3,000 ms suppression window */
  isCooldownLocked: boolean;
  /** Spoken emergency text dispatched */
  dispatchedWarning: string | null;
  /** v2 hazard engine details (optional, additive). */
  tier?: HazardTier | null;
  kind?: HazardKind | null;
  direction?: HazardDirection | null;
  /** Stereo pan of the earcon, -1 (left) … +1 (right). */
  pan?: number | null;
  /** Estimated time to collision in seconds (null when not approaching). */
  ttcSec?: number | null;
  /** Monocular distance estimate in metres. */
  distanceM?: number | null;
}

// ─────────────────────────────────────────────────────────────
// §3 Speech Ingestion & Intent Router
// ─────────────────────────────────────────────────────────────

export type SpeechSourceType =
  'WISPR_FLOW_DESKTOP' | 'WISPR_FLOW_MOBILE' | 'EVALUATOR_HUD_SIMULATOR';

/** How the words were produced (for UI attribution, e.g. "via Wispr Flow"). */
export type InputMethod = 'DICTATION' | 'TYPED' | 'SIMULATOR';

export interface SpeechIngestionEvent {
  /** Unique ingestion transaction ID */
  eventId: string;
  /** Unsanitized transcript from speech recognizer */
  rawTranscript: string;
  /** Lowercased, trimmed and normalized string */
  cleanedTranscript: string;
  /** Speech recognition confidence [0.0 - 1.0] */
  confidence: number;
  /** Ingestion source pipeline */
  source: SpeechSourceType;
  /** Detected or active language tag */
  detectedLanguage: LanguageTag;
  /** Timestamp when utterance finished (epoch ms) */
  timestamp: number;
  /** Optional attribution: Wispr Flow dictation vs typing vs browser speech. */
  inputMethod?: InputMethod;
}

export type RecognizedIntentType =
  | 'FIND_OBJECT' // "Bottle kahan hai?", "Where is my phone?"
  | 'SCENE_SUMMARY' // "Samne kya hai?", "What is in front of me?"
  | 'CLEARANCE_CHECK' // "Rasta saaf hai?", "Is the path clear?"
  | 'IDENTIFY_ITEM' // "Yeh kya hai?", "Note kitne ka hai?", "Dawa padho"
  | 'PRIVACY_TOGGLE' // "Parda lagao", "Parda hatao", "Privacy mode"
  | 'GENERAL_CHAT' // "Hello", "Aaj mausam kaisa hai?", any other question (polite cloud answer)
  | 'NAVIGATION_GUIDE' // "Guide karo", "Darwaze tak le chalo", "Guide band karo"
  | 'UNKNOWN_FALLBACK'; // Unparsable or below acoustic threshold

export type RouteTarget = 'EDGE_SPATIAL_BUFFER' | 'CLOUD_GEMINI_VLM' | 'INTERNAL_COMMAND';

export interface IntentPayload {
  intent: RecognizedIntentType;
  /** Target object class if intent === 'FIND_OBJECT' */
  targetEntity?: string;
  /** Target language for natural language synthesis */
  language: LanguageTag;
  /** Original query string */
  rawQuery: string;
  /** Acoustic validation flag */
  isAcousticallyValid: boolean;
  /** Selected resolution engine */
  routeTarget: RouteTarget;
}

// ─────────────────────────────────────────────────────────────
// §4 Cloud Multimodal API (Gemini 1.5 Flash)
// ─────────────────────────────────────────────────────────────

export interface GeminiTextPart {
  text: string;
}

export interface GeminiInlineDataPart {
  inlineData: {
    mimeType: 'image/jpeg';
    /** Base64-encoded JPEG image string (no data: prefix) */
    data: string;
  };
}

export type GeminiRequestPart = GeminiTextPart | GeminiInlineDataPart;

export interface GeminiGenerationConfig {
  temperature?: number;
  maxOutputTokens?: number;
  topP?: number;
}

/** Upstream request payload (Client → Gemini generateContent). */
export interface GeminiInspectionRequest {
  contents: Array<{ parts: GeminiRequestPart[] }>;
  generationConfig?: GeminiGenerationConfig;
}

/** Minimal subset of the Gemini generateContent response consumed by the client. */
export interface GeminiGenerateContentResponse {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string }> };
    finishReason?: string;
  }>;
  promptFeedback?: { blockReason?: string };
}

export type CloudVLMErrorCode = 'NETWORK_TIMEOUT' | 'API_KEY_INVALID' | 'VLM_REFUSAL';

/** Downstream normalized response. */
export interface CloudVLMResponse {
  /** Extracted clean text response */
  spokenAnswer: string;
  /** Enforced word count (must be <= 20) */
  wordCount: number;
  /** Query language matched */
  language: LanguageTag;
  /** Latency breakdown */
  timing: {
    frameCaptureMs: number;
    networkRoundtripMs: number;
    totalLatencyMs: number;
  };
  /** Error status if call failed */
  error?: {
    code: CloudVLMErrorCode;
    fallbackSpokenText: string;
  };
}

// ─────────────────────────────────────────────────────────────
// §5 Audio Subsystem & Speech Output
// ─────────────────────────────────────────────────────────────

export interface AudioSpriteItem {
  id: string;
  /** Path to audio asset */
  src: string;
  /** Language tag */
  language: LanguageTag;
  /** Exact spoken transcript */
  transcript: string;
  /** Duration in milliseconds */
  durationMs: number;
}

export interface AudioSpriteCatalog {
  hi: {
    sectors: Record<SpatialSector, AudioSpriteItem>;
    proximities: Record<ProximityTier, AudioSpriteItem>;
    clearance: {
      clear: AudioSpriteItem;
      blocked: AudioSpriteItem;
    };
    alerts: {
      notFound: AudioSpriteItem;
      lowLight: AudioSpriteItem;
      emergencyVehicle: AudioSpriteItem;
      curtainEnabled: AudioSpriteItem;
      curtainDisabled: AudioSpriteItem;
    };
  };
  gu: {
    sectors: Record<SpatialSector, AudioSpriteItem>;
    proximities: Record<ProximityTier, AudioSpriteItem>;
    clearance: {
      clear: AudioSpriteItem;
      blocked: AudioSpriteItem;
    };
    alerts: {
      notFound: AudioSpriteItem;
      emergencyVehicle: AudioSpriteItem;
    };
  };
}

export type PlaybackType = 'EMERGENCY_TONE' | 'AUDIO_SPRITE' | 'SYNTHESIS_TTS' | 'IDLE';

export interface AudioMutexState {
  /** Hard flag: true when synthesis or tone is playing */
  isMutedForOutput: boolean;
  /** Active playback type */
  playbackType: PlaybackType;
  /** Timestamp playback started */
  playbackStartTimestamp: number | null;
  /** Re-arm settle timer ID */
  rearmTimerId: number | null;
  /** Latency from playback end to mic active (target: 85 ms) */
  configuredRearmDelayMs: number;
}

export interface EmergencyToneConfig {
  oscillatorType: 'sine' | 'square' | 'triangle';
  /** Dominant frequency in Hz (~1 kHz earcon) */
  frequencyHz: number;
  /** Tone duration in milliseconds */
  durationMs: number;
  /** Audio gain ramping */
  gain: {
    initial: number; // 0.0
    peak: number; // 0.85
    rampUpMs: number; // 15 ms
    rampDownMs: number; // 30 ms
  };
  /** Stereo pan -1 (left) … +1 (right); 0 / absent = centre. */
  pan?: number;
  /** Number of pulses (DANGER = 2); each pulse lasts `durationMs`. */
  pulses?: number;
  /** Silence between pulses in milliseconds. */
  pulseGapMs?: number;
}

// ─────────────────────────────────────────────────────────────
// §6 Sighted Evaluator HUD & Simulation
// ─────────────────────────────────────────────────────────────

export interface HUDRenderedBox {
  trackId: string;
  label: string;
  sector: SpatialSector;
  proximity: ProximityTier;
  boxPixels: [x: number, y: number, width: number, height: number];
  isThreat: boolean;
  color: string;
}

export interface EvaluatorHUDState {
  canvasWidth: number;
  canvasHeight: number;
  /** Sector divider positions */
  sectorDividers: {
    leftX: number; // 0.35 * canvasWidth
    rightX: number; // 0.65 * canvasWidth
  };
  /** Active bounding boxes to render */
  renderedBoxes: HUDRenderedBox[];
  /** Camera privacy curtain overlay state */
  isCurtainActive: boolean;
  /** Emergency flashing border state */
  isEmergencyAlertActive: boolean;
}

export type SimulatorActionId =
  | 'TRIGGER_FIND_BOTTLE'
  | 'TRIGGER_CLEARANCE_CHECK'
  | 'TRIGGER_SCENE_SUMMARY'
  | 'TRIGGER_CURRENCY_CHECK'
  | 'TRIGGER_MEDICINE_OCR'
  | 'TRIGGER_EMERGENCY_SIM'
  | 'TRIGGER_PRIVACY_TOGGLE';

export interface SimulatorTriggerAction {
  actionId: SimulatorActionId;
  label: string;
  simulatedTranscript: string;
  targetLanguage: LanguageTag;
  associatedIntent: RecognizedIntentType;
  /** Optional mock detection override */
  mockDataPayload?: {
    mockLabel?: string;
    mockSector?: SpatialSector;
    mockProximity?: ProximityTier;
  };
}

// ─────────────────────────────────────────────────────────────
// §7 Global Application State (Store Contract)
// ─────────────────────────────────────────────────────────────

export type SystemState =
  | 'STATE_INITIALIZING'
  | 'STATE_SILENT_IDLE'
  | 'STATE_PROCESSING'
  | 'STATE_SPEAKING'
  | 'STATE_EMERGENCY'
  | 'STATE_CURTAIN';

export type ResolutionPath = 'EDGE_BUFFER' | 'GEMINI_VLM' | 'SIMULATOR';

export interface DrishtiVaniAppState {
  // Operational lifecycle
  systemState: SystemState;

  // Hardware status
  hardware: {
    cameraActive: boolean;
    microphoneActive: boolean;
    isCurtainEnabled: boolean;
    fps: number;
    sceneLuminance: number;
  };

  // Vision memory
  vision: {
    activeRingBuffer: DetectedObjectRecord[];
    decayRingBuffer: DetectedObjectRecord[];
    emergencyHazard: EmergencyHazardState;
  };

  // Audio & speech
  audio: {
    mutex: AudioMutexState;
    activeSpeechSource: SpeechSourceType;
    lastTranscript: string;
    lastResponse: string;
    lastLanguage: LanguageTag;
  };

  // Live benchmarking telemetry
  telemetry: {
    lastQueryLatencyMs: number;
    lastResolutionPath: ResolutionPath;
    lastFrameProcessingMs: number;
    sessionStartTime: number;
    /** Ear-time budget tracker (target < 45 s / 10 min) */
    totalSpokenDurationSec: number;
  };
}
