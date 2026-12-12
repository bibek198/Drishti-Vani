/**
 * Immutable behavioural thresholds, geometric boundaries and audio parameters.
 * Source of truth: Technical Requirement Document §3 (Configuration & Parameter Dictionary).
 */
export const DRISHTI_CONFIG = {
  // Vision & Camera Ingestion (FR-1.1, FR-1.2)
  VISION: {
    FRAME_WIDTH: 640, // Standard cloud frame (letterboxed, aspect preserved)
    FRAME_HEIGHT: 480,
    HIGH_RES_LONG_EDGE: 1280, // OCR-type cloud frames: long edge in px, aspect preserved
    CAMERA_IDEAL_WIDTH: 1280, // getUserMedia request (720p); browsers fall back gracefully
    CAMERA_IDEAL_HEIGHT: 720,
    CAMERA_IDEAL_FRAME_RATE: 30, // > max inference FPS so rVFC ticks never gate pacing
    // Adaptive inference rate (V2 spec §2.5 / Phase 2). The sentinel re-evaluates the policy
    // every POLICY_INTERVAL_MS; LOW_POWER wins over everything (battery < 20% or slow frames).
    ADAPTIVE_FPS: {
      WALKING: 12, // spec: 10–15 while walking
      STILL: 5,
      UNKNOWN: 10, // no motion signal yet: stay safe-fast
      LOW_POWER: 2,
      MIN: 1,
      MAX: 15,
      LOW_BATTERY_LEVEL: 0.2, // and not charging
      SLOW_FRAME_MS: 300, // frame-time EMA above this → LOW_POWER
      SLOW_FRAME_RECOVER_MS: 180, // hysteresis: leave LOW_POWER below this
      POLICY_INTERVAL_MS: 1000,
    },
    MAX_DETECTIONS_PER_FRAME: 20, // busy Indian streets have far more than 5 objects
    MIN_DETECTION_CONFIDENCE: 0.35, // Detection + tracking floor (blurred vehicles score 0.4–0.6)
    // Per-detector thresholds (runtime picks one set; see vision/detectorSelection.ts). COCO-SSD
    // uses the two values above. The India YOLO model is better calibrated (sigmoid scores,
    // trained on Indian streets), so it runs lower and keeps more boxes on crowded roads.
    DETECTOR_THRESHOLDS: {
      COCO_SSD: { MIN_CONFIDENCE: 0.35, MAX_DETECTIONS: 20 },
      YOLO: { MIN_CONFIDENCE: 0.3, MAX_DETECTIONS: 30 },
    },
    // Detector base selection (see detector.ts selectDetectorBase): measured weights are
    // lite_mobilenet_v2 ≈ 18 MB / mobilenet_v2 ≈ 67 MB (float32).
    FULL_MODEL_MIN_CORES: 8,
    FULL_MODEL_MIN_MEMORY_GB: 8, // navigator.deviceMemory is capped at 8 by Chrome
    FULL_MODEL_MAX_WARM_MS: 120, // full model slower than this after warm-up → fall back to lite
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

  // Hazard engine (v2 spec §2.2): TTC + persistence + corridor + ego-motion + tiers.
  EMERGENCY: {
    // ── Time-to-collision from box scale s = sqrt(area) ──
    TTC_MIN_SAMPLES: 4, // Least-squares fit needs at least this many samples
    // At ≤ 4 FPS (budget phones, software WebGL) 4 samples span > 1 s, longer than a fast
    // approach lasts: there the fit (2 parameters) runs on 3 samples instead.
    TTC_MIN_SAMPLES_LOW_FPS: 3,
    LOW_FPS_SAMPLE_INTERVAL_MS: 250, // mean gap between a track's samples above this = low FPS
    TTC_MAX_SAMPLES: 8, // ...and uses at most the last 8
    TTC_MAX_WINDOW_MS: 2500, // Samples older than this are not part of the fit
    TTC_MAX_GAP_MS: 1000, // A gap this long (occlusion) restarts the fit
    MIN_SCALE_GROWTH: 0.05, // Fitted relative growth across the window (rejects ±8% jitter)
    DANGER_TTC_SEC: 2.0, // TTC < 2 s → DANGER
    CAUTION_TTC_SEC: 4.0, // 2 s ≤ TTC < 4 s → CAUTION

    // ── Persistence: N of the last M frames on the same track ──
    PERSISTENCE_REQUIRED: 3,
    PERSISTENCE_WINDOW: 4,
    // At low FPS 3-of-4 frames takes > 1 s to confirm, eating the 2 s DANGER budget: 2 of 3.
    PERSISTENCE_REQUIRED_LOW_FPS: 2,
    PERSISTENCE_WINDOW_LOW_FPS: 3,

    // ── Walking corridor + lateral entry ──
    CAMERA_HFOV_DEG: 65, // Typical phone main camera, landscape frame
    CAMERA_VFOV_DEG: 50,
    CORRIDOR_HALF_WIDTH_M: 0.6, // Body half-width plus margin, projected forward
    CORRIDOR_MIN_HALF_WIDTH: 0.12, // Normalized floor (far objects)
    CORRIDOR_MAX_HALF_WIDTH: 0.5,
    LATERAL_MIN_SAMPLES: 3,
    LATERAL_ENTRY_HORIZON_SEC: 3.0, // Trajectory must cross the corridor within 3 s
    LATERAL_MIN_SPEED_MPS: 1.0, // World lateral speed (ego flow removed) to count as crossing
    LATERAL_MAX_DISTANCE_M: 8.0, // Crossings further away than this are not announced

    // ── Ego-motion gate (IMU step cadence) ──
    EGO_STEP_LENGTH_M: 0.7,
    EGO_STATIC_MAX_OBJECT_SPEED_MPS: 1.0, // Closing speed minus user speed ≤ this → static OBSTACLE
    EGO_STEP_THRESHOLD_MPS2: 1.0, // Dynamic acceleration peak that counts as a step
    EGO_STEP_REARM_MPS2: 0.2, // Must fall below this before the next step can count
    EGO_STEP_MIN_INTERVAL_MS: 250, // ≤ 4 steps / s
    EGO_WALK_WINDOW_MS: 3000, // Cadence window
    EGO_WALK_MIN_STEPS: 3, // Steps in the window to count as WALKING
    EGO_LAST_STEP_MAX_AGE_MS: 1500, // No step for this long → STILL
    EGO_SENSOR_STALE_MS: 1000, // No IMU sample for this long → UNKNOWN

    // ── Static obstacles and ground hazards (while walking) ──
    OBSTACLE_CAUTION_DISTANCE_M: 2.0, // Obstacle < 2 m in the corridor → CAUTION
    DROP_OFF_DANGER_DISTANCE_M: 1.5, // Drop-off < 1.5 m → DANGER
    MIN_APPROACH_SPEED_MPS: 0.3, // The user must actually be closing on an obstacle
    DEFAULT_OBJECT_HEIGHT_M: 1.5,
    /** Real-world height priors used for monocular distance: d ≈ H / (2·tan(VFOV/2)·h). */
    OBJECT_HEIGHT_M: {
      car: 1.5,
      truck: 3.2,
      bus: 3.2,
      auto_rickshaw: 1.7,
      e_rickshaw: 1.8,
      motorcycle_scooter: 1.2,
      bicycle: 1.1,
      cycle_rickshaw: 1.7,
      tractor: 2.5,
      handcart: 1.0,
      cow_buffalo: 1.5,
      horse: 1.6,
      dog: 0.6,
      person: 1.7,
      pole: 3.0,
      bollard: 0.9,
      fire_hydrant: 0.8,
      parking_meter: 1.3,
      bench: 0.9,
      stop_sign: 2.5,
      stairs_up: 0.8,
      stairs_down: 0.8,
      kerb_drop: 0.3,
      pothole: 0.3,
      open_drain_manhole: 0.3,
      speed_breaker: 0.2,
      water_logging: 0.3,
      debris: 0.6,
      low_branch_wire: 0.5,
      signboard_low: 0.8,
    } as Readonly<Record<string, number>>,

    // ── Hazard classes: canonical labels (vision/labels.ts), grouped as in classes.yaml ──
    // COCO-SSD names are normalized at ingest, so `cow` arrives as `cow_buffalo`, `motorcycle`
    // as `motorcycle_scooter`, `fire hydrant` as `fire_hydrant`.
    /** classes.yaml group `vehicle`. */
    VEHICLE_CLASSES: [
      'car',
      'bus',
      'truck',
      'auto_rickshaw',
      'e_rickshaw',
      'motorcycle_scooter',
      'bicycle',
      'cycle_rickshaw',
      'tractor',
      'handcart',
    ],
    /** classes.yaml group `animal`, plus COCO-only `horse` while COCO-SSD runs. */
    ANIMAL_CLASSES: ['cow_buffalo', 'dog', 'horse'],
    /** classes.yaml group `ground_hazard`. */
    GROUND_HAZARD_CLASSES: [
      'pothole',
      'open_drain_manhole',
      'speed_breaker',
      'stairs_up',
      'stairs_down',
      'kerb_drop',
      'water_logging',
      'debris',
    ],
    DROP_OFF_CLASSES: ['stairs_down', 'kerb_drop', 'open_drain_manhole', 'pothole'],
    /**
     * classes.yaml groups `street_furniture` + `head_height`, plus COCO-only street objects.
     * `traffic_light` is left out: its box is the signal head, mounted overhead.
     */
    OBSTACLE_CLASSES: [
      'pole',
      'bollard',
      'bench',
      'low_branch_wire',
      'signboard_low',
      'fire_hydrant',
      'parking_meter',
      'stop_sign',
    ],
    MIN_HAZARD_CONFIDENCE: 0.5, // Mean track confidence floor for speaking an alert

    // ── Cooldown + output ──
    COOLDOWN_MS: 3000, // Per track ID; a different track may pre-empt only with higher severity
    MAX_ALERT_WORDS: 5,
    PAN_SIDE: 0.8, // StereoPanner value for a LEFT / RIGHT hazard
    PAN_AHEAD_MAX: 0.3,
    CAUTION_VIBRATION: [120, 80, 120],
    TONE_FREQUENCY_HZ: 1000, // ~1 kHz earcon
    TONE_DURATION_MS: 150, // Single-pulse length (CAUTION; also legacy default)
    TONE_GAIN_PEAK: 0.85,
    TONE_RAMP_UP_MS: 15,
    TONE_RAMP_DOWN_MS: 30,
    DANGER_TONE_PULSE_MS: 110, // DANGER: two pulses...
    DANGER_TONE_GAP_MS: 70, // ...separated by this gap
    CAUTION_TONE_FREQUENCY_HZ: 800,
    CAUTION_TONE_GAIN_PEAK: 0.45, // Soft
    /** Vehicle whitelist for the HUD highlight and the evaluator hazard button (= vehicle group). */
    THREAT_CLASSES: [
      'car',
      'bus',
      'truck',
      'auto_rickshaw',
      'e_rickshaw',
      'motorcycle_scooter',
      'bicycle',
      'cycle_rickshaw',
      'tractor',
      'handcart',
    ],
  },

  // Monocular depth (v2 spec §2.2 items 1 + 5, Phase 2/3): Depth-Anything-V2-Small through
  // onnxruntime-web in a Web Worker, for metric distances and hazards the detector cannot name
  // (drop-offs, unlabelled and head-height obstacles). See src/engine/vision/depth/.
  DEPTH: {
    // ── Model (overridable at build time with VITE_DEPTH_MODEL_URL / VITE_DEPTH_MODEL_URL_WEBGPU
    //    so it can be self-hosted). Both take pixel_values float32 [1,3,H,W] (H, W multiples of
    //    14) and return predicted_depth float32 [1,H,W]: relative inverse depth (larger = nearer).
    /** Dynamic uint8 quantization, 27.3 MB. Used on the wasm backend. */
    MODEL_URL:
      'https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/main/onnx/model_quantized.onnx',
    /** 4-bit weights / fp16 activations, 19.1 MB. Used on WebGPU when the GPU has shader-f16. */
    MODEL_URL_WEBGPU:
      'https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/main/onnx/model_q4f16.onnx',
    MODEL_CACHE_NAME: 'drishti-depth-v1', // Cache Storage bucket (offline after first download)
    INPUT_LONG_EDGE: 252, // px, multiple of 14; 518 is native but ~4.5× slower (measured)
    PATCH_SIZE: 14,
    IMAGE_MEAN: [0.485, 0.456, 0.406],
    IMAGE_STD: [0.229, 0.224, 0.225],
    WASM_THREADS: 2, // Leave cores for the detector; threads need cross-origin isolation anyway

    // ── Scheduling ──
    TARGET_FPS: 2.5, // spec: 2–3 FPS, never blocking detection
    RESULT_TIMEOUT_MS: 5000, // A lost worker reply frees the in-flight slot after this
    OBSERVATION_MAX_AGE_MS: 1200, // Depth older than this is ignored by the hazard engine

    // ── Device gate: off on low-end devices unless the user turns it on ──
    MIN_CORES: 6,
    MIN_MEMORY_GB: 4, // navigator.deviceMemory; unknown memory (Safari / Firefox) is allowed

    // ── Chest-mounted camera geometry (FOV comes from EMERGENCY.CAMERA_HFOV/VFOV_DEG) ──
    CAMERA_HEIGHT_M: 1.2,
    CAMERA_PITCH_DEG: 20, // Downward tilt; at 20° a portrait frame sees the ground from ~0.9 m

    // ── Metric scale: metres = scale / relative inverse depth ──
    CALIB_MIN_CONFIDENCE: 0.5,
    CALIB_MIN_BOX_HEIGHT: 0.06, // Normalized; tiny boxes give poor height distances
    CALIB_EDGE_MARGIN: 0.01, // Boxes cut by the frame edge are not used
    CALIB_MIN_DISTANCE_M: 0.8,
    CALIB_MAX_DISTANCE_M: 25,
    SCALE_SMOOTHING: 0.3, // EMA weight of a new frame's (log) scale
    SCALE_MAX_JUMP: 2.5, // A frame scale this many times off the smoothed one is an outlier
    SCALE_MAX_AGE_MS: 10_000, // Object calibration older than this falls back to the ground plane

    // ── Depth-map analysis (walking corridor) ──
    GRID_COLUMNS: 28, // Column strips analysed across the frame
    GRID_ROWS: 96, // Row samples down the frame
    CORRIDOR_HALF_WIDTH_M: 0.5, // Lateral half-width of the body corridor
    DROP_MAX_RANGE_M: 4.0, // Ground beyond this is too coarse to judge
    DROP_EDGE_SPAN: 3, // Row samples a blurred edge may spread over
    DROP_JUMP_RATIO: 1.08, // Distance increase across the edge, relative to flat ground
    DROP_MIN_DEPTH_M: 0.08, // Far side must lie at least this far below the near ground
    DROP_MIN_GROUND_SAMPLES: 3, // Flat ground needed before the edge
    DROP_MIN_FAR_SAMPLES: 3,
    DROP_MIN_COLUMN_FRACTION: 0.35, // Share of corridor columns that must see the edge
    DROP_CAUTION_DISTANCE_M: 2.5, // DANGER below EMERGENCY.DROP_OFF_DANGER_DISTANCE_M (1.5)
    OBSTACLE_RANGE_M: 1.5, // Unlabelled obstacle within this → CAUTION
    OBSTACLE_MIN_HEIGHT_M: 0.3, // Above ground (lower things are the cane's job)
    OBSTACLE_MAX_HEIGHT_M: 2.1, // Above head height nothing matters
    OBSTACLE_MIN_FRACTION: 0.015, // Share of grid samples an obstacle must cover
    OBSTACLE_CLUSTER_DEPTH_M: 0.5, // Samples this far behind the nearest belong to it
    HEAD_MIN_CLEARANCE_M: 0.9, // Free space below the obstacle → head-height (cane misses it)
    HEAD_DANGER_DISTANCE_M: 1.0, // Head-height obstacle this close → DANGER
    MIN_CANDIDATE_CONFIDENCE: 0.3,
    /** Detector labels whose boxes are not re-reported as unlabelled obstacles. */
    EXCLUDE_LABELS: ['person'],

    // ── Hazard engine integration ──
    PERSISTENCE_REQUIRED: 2, // ...of the last PERSISTENCE_WINDOW depth frames (2–3 FPS)
    PERSISTENCE_WINDOW: 3,
    TTC_MIN_SAMPLES: 3, // Depth samples of a track needed for TTC = distance / closing speed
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

  // Cloud Multimodal Inspection, via the server/ proxy (POST /api/inspect). The Gemini model,
  // key, prompt and generation settings live on the server (GEMINI_MODEL, GEMINI_API_KEY).
  CLOUD: {
    JPEG_QUALITY: 0.8,
    TIMEOUT_MS: 5000, // v2 spec Phase 3: VLM call timeout
  },

  // Memory: L1 working / L2 place / L3 long-term, world bearings (v2 spec §2.3)
  MEMORY: {
    SPEAK_MIN_CONFIDENCE: 0.5, // Never speak objects below this (tracking runs lower)
    HORIZONTAL_FOV_DEG: 65, // Phone main camera, portrait, approx.
    AHEAD_HALF_ANGLE_DEG: 10, // |Δbearing| ≤ 10° = ahead (matches the 0.35/0.65 sectors)
    BEHIND_ANGLE_DEG: 120, // |Δbearing| > 120° = behind
    STEPS_CLOSE: 1, // Proximity band → rough distance in steps (1 step ≈ 0.7 m)
    STEPS_MID: 3,
    STEPS_FAR: 6,
    L1_TTL_MS: 30_000, // Working memory horizon
    L1_FRESH_MS: 3000, // Seen this recently = "is" (present tense), else "was"
    ROOM_EVAL_INTERVAL_MS: 2000, // Room-type inference cadence
    ROOM_CHANGE_CONFIRMATIONS: 3, // Consecutive evaluations before a place change
    ROOM_MIN_SCORE: 1.0, // Minimum anchor score to name a room
    STATIONARY_WINDOW_MS: 2000, // Stillness window for sitting / standing
    STATIONARY_MAX_HEADING_RANGE_DEG: 20,
    STATIONARY_MAX_DRIFT: 0.06, // Median centroid drift (normalized) over the window
    SEAT_MIN_BOTTOM: 0.85, // Seat box bottom edge at least this low in frame
    SEAT_MIN_AREA: 0.2, // …or this large
    NAMED_PLACE_RADIUS_M: 75, // GPS match radius (plus fix accuracy)
    LAYOUT_MATCH_MIN_JACCARD: 0.5, // Indoor fingerprint match without GPS
    SIGHTING_WRITE_INTERVAL_MS: 30_000, // L3 last-seen write throttle per label
    TEACH_MAX_AGE_MS: 3000, // Teach binds to a track seen within this window (speech latency)
    CONFIRM_TIMEOUT_MS: 15_000, // "Sab bhool jao" confirmation window
    CONVERSATION_TURNS: 3,
    FOLLOW_UP_MAX_ANGLE_DEG: 90, // "Uske left mein" search cone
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
