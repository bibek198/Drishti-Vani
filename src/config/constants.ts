/**
 * Immutable behavioural thresholds, geometric boundaries and audio parameters.
 * Source of truth: Technical Requirement Document §3 (Configuration & Parameter Dictionary).
 */
export const DRISHTI_CONFIG = {
  // Vision & Camera Ingestion (FR-1.1, FR-1.2)
  VISION: {
    FRAME_WIDTH: 640,
    FRAME_HEIGHT: 480,
    TARGET_FPS: 4.0, // 250 ms period
    INFERENCE_INTERVAL_MS: 250,
    MAX_DETECTIONS_PER_FRAME: 5,
    MIN_DETECTION_CONFIDENCE: 0.6, // Reject visual noise
    SECTOR_LEFT_BOUNDARY: 0.35, // xCenter < 0.35 = LEFT
    SECTOR_RIGHT_BOUNDARY: 0.65, // xCenter > 0.65 = RIGHT
    SECTOR_HYSTERESIS_DEADBAND: 0.03, // 3% deadband to prevent boundary flicker
    PROXIMITY_CLOSE_THRESHOLD: 0.25, // Area ratio > 25% = CLOSE
    PROXIMITY_MID_THRESHOLD: 0.08, // 8% <= Area ratio <= 25% = MID
    ACTIVE_HORIZON_TTL_MS: 3000, // Active spatial memory window
    DECAY_HORIZON_TTL_MS: 8000, // Historical recall window
    TRACK_MATCH_MAX_DISTANCE: 0.15, // Euclidean centroid match radius (TRD §4.2)
    LUMINANCE_SAMPLE_INTERVAL_MS: 1000, // Low-light check frequency
    LUMINANCE_SAMPLE_WIDTH: 32,
    LUMINANCE_SAMPLE_HEIGHT: 24,
    LUMINANCE_LOW_THRESHOLD: 40.0, // Trigger low-light spoken warning
  },

  // Emergency Collision & Looming Detection (FR-4.1 - FR-4.3)
  EMERGENCY: {
    LOOMING_EXPANSION_RATE_THRESHOLD: 0.12, // dArea/dt >= 0.12 / sec
    CRITICAL_PROXIMITY_AREA: 0.4, // Area ratio > 40% in center
    MIN_HAZARD_CONFIDENCE: 0.7, // Stricter confidence floor for alerts
    EMA_ALPHA: 0.6, // R̄k = 0.6·Rk + 0.4·R̄k-1
    COOLDOWN_MS: 3000, // Suppression window between alarms
    MAX_ALERT_WORDS: 6,
    TONE_FREQUENCY_HZ: 880, // High-pitch alert tone (A5)
    TONE_DURATION_MS: 150, // Alarm beep length
    TONE_GAIN_PEAK: 0.85,
    TONE_RAMP_UP_MS: 15,
    TONE_RAMP_DOWN_MS: 30,
    THREAT_CLASSES: ['car', 'truck', 'bus', 'motorcycle', 'bicycle'],
  },

  // Speech Ingestion & Audio Restraint (FR-2.2, FR-3.1 - FR-3.5)
  AUDIO: {
    MIN_SPEECH_CONFIDENCE: 0.65, // Drop background street chatter
    MIN_UTTERANCE_CHAR_LENGTH: 3, // Drop transient grunts/cane clicks
    MAX_RESPONSE_WORDS: 20, // Strict brevity ceiling
    POST_SPEECH_REARM_DELAY_MS: 85, // Within 80-100 ms specification
  },

  // Haptic patterns for navigator.vibrate (UI brief §5)
  HAPTICS: {
    SYSTEM_READY: [50], // Short subtle confirmation
    QUERY_CAPTURED: [40, 40, 40], // Double buzz confirming mic capture
    EMERGENCY_ALARM: [200, 100, 200, 100, 300], // High-intensity urgency pattern
    PRIVACY_TOGGLE: [150], // Distinct long confirmation
    ERROR_REJECT: [80, 50, 80], // Rejected deliberate query
  },

  // Cloud Multimodal Inspection (Gemini 1.5 Flash)
  CLOUD: {
    GEMINI_MODEL: 'gemini-1.5-flash',
    TEMPERATURE: 0.2,
    MAX_OUTPUT_TOKENS: 60,
    TOP_P: 0.8,
    JPEG_QUALITY: 0.8,
  },

  // High-Contrast UI & Sighted Evaluator HUD (FR-5.1 - FR-5.4)
  DISPLAY: {
    COLOR_BG: '#0B0F19',
    COLOR_SURFACE_ALT: '#1E293B',
    COLOR_BORDER: '#334155',
    COLOR_ACCENT: '#FACC15',
    COLOR_TEXT: '#FFFFFF',
    COLOR_MUTED: '#B4C0D0', // AAA on both surface and surface-alt (spec #94A3B8 is 5.7:1 on cards)
    COLOR_ALERT: '#EF4444',
    COLOR_PROXIMITY: '#F97316',
    COLOR_SENTINEL: '#10B981',
    COLOR_SPEAKING: '#06B6D4',
    COLOR_SECTOR_LINE: 'rgba(250, 204, 21, 0.65)',
    FONT_MIN_SIZE_PX: 20,
  },
} as const;

export type ThreatClass = (typeof DRISHTI_CONFIG.EMERGENCY.THREAT_CLASSES)[number];

export function isThreatClass(label: string): label is ThreatClass {
  return (DRISHTI_CONFIG.EMERGENCY.THREAT_CLASSES as readonly string[]).includes(label);
}
