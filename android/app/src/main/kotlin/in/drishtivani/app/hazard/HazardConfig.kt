package `in`.drishtivani.app.hazard

/**
 * Mirror of `src/config/constants.ts` (DRISHTI_CONFIG.EMERGENCY plus the VISION, HAPTICS and
 * CLOUD values the native engines read). Keep the two in step: the scenario tests in
 * HazardEngineTest use the same numbers as src/engine/safety/hazardEngine.test.ts, so a drift
 * here shows up as a failing test on one platform only.
 */
object HazardConfig {
    // ── VISION (tracker) ──
    const val MIN_DETECTION_CONFIDENCE = 0.35
    const val SECTOR_LEFT_BOUNDARY = 0.35
    const val SECTOR_RIGHT_BOUNDARY = 0.65
    const val SECTOR_HYSTERESIS_DEADBAND = 0.03
    const val PROXIMITY_CLOSE_THRESHOLD = 0.25
    const val PROXIMITY_MID_THRESHOLD = 0.08
    const val ACTIVE_HORIZON_TTL_MS = 3000L
    const val DECAY_HORIZON_TTL_MS = 8000L
    const val TRACK_MATCH_MAX_DISTANCE = 0.15
    const val MAX_DETECTIONS_PER_FRAME = 20
    const val HIGH_RES_LONG_EDGE = 1280

    // ── VISION.ADAPTIVE_FPS ──
    const val FPS_WALKING = 12
    const val FPS_STILL = 5
    const val FPS_UNKNOWN = 10
    const val FPS_LOW_POWER = 2
    const val LOW_BATTERY_LEVEL = 0.2
    const val SLOW_FRAME_MS = 300.0
    const val SLOW_FRAME_RECOVER_MS = 180.0
    const val FPS_POLICY_INTERVAL_MS = 1000L

    // ── EMERGENCY: time-to-collision from box scale s = sqrt(area) ──
    const val TTC_MIN_SAMPLES = 4
    const val TTC_MAX_SAMPLES = 8
    const val TTC_MAX_WINDOW_MS = 2500L
    const val TTC_MAX_GAP_MS = 1000L
    const val MIN_SCALE_GROWTH = 0.05
    const val DANGER_TTC_SEC = 2.0
    const val CAUTION_TTC_SEC = 4.0

    // ── Persistence: N of the last M frames on the same track ──
    const val PERSISTENCE_REQUIRED = 3
    const val PERSISTENCE_WINDOW = 4

    // ── Walking corridor + lateral entry ──
    const val CAMERA_HFOV_DEG = 65.0
    const val CAMERA_VFOV_DEG = 50.0
    const val CORRIDOR_HALF_WIDTH_M = 0.6
    const val CORRIDOR_MIN_HALF_WIDTH = 0.12
    const val CORRIDOR_MAX_HALF_WIDTH = 0.5
    const val LATERAL_MIN_SAMPLES = 3
    const val LATERAL_ENTRY_HORIZON_SEC = 3.0
    const val LATERAL_MIN_SPEED_MPS = 1.0
    const val LATERAL_MAX_DISTANCE_M = 8.0

    // ── Ego-motion gate (IMU step cadence) ──
    const val EGO_STEP_LENGTH_M = 0.7
    const val EGO_STATIC_MAX_OBJECT_SPEED_MPS = 1.0
    const val EGO_STEP_THRESHOLD_MPS2 = 1.0
    const val EGO_STEP_REARM_MPS2 = 0.2
    const val EGO_STEP_MIN_INTERVAL_MS = 250.0
    const val EGO_WALK_WINDOW_MS = 3000.0
    const val EGO_WALK_MIN_STEPS = 3
    const val EGO_LAST_STEP_MAX_AGE_MS = 1500.0
    const val EGO_SENSOR_STALE_MS = 1000.0

    // ── Static obstacles and ground hazards (while walking) ──
    const val OBSTACLE_CAUTION_DISTANCE_M = 2.0
    const val DROP_OFF_DANGER_DISTANCE_M = 1.5
    const val MIN_APPROACH_SPEED_MPS = 0.3
    const val DEFAULT_OBJECT_HEIGHT_M = 1.5

    /** Real-world height priors for monocular distance: d = H / (2·tan(VFOV/2)·h). */
    val OBJECT_HEIGHT_M: Map<String, Double> = mapOf(
        "car" to 1.5,
        "truck" to 3.2,
        "bus" to 3.2,
        "motorcycle" to 1.2,
        "bicycle" to 1.1,
        "auto_rickshaw" to 1.7,
        "e_rickshaw" to 1.8,
        "motorcycle_scooter" to 1.2,
        "cycle_rickshaw" to 1.7,
        "tractor" to 2.5,
        "handcart" to 1.0,
        "cow" to 1.5,
        "cow_buffalo" to 1.5,
        "horse" to 1.6,
        "dog" to 0.6,
        "person" to 1.7,
        "pole" to 3.0,
        "bollard" to 0.9,
        "fire hydrant" to 0.8,
        "parking meter" to 1.3,
        "bench" to 0.9,
        "stop sign" to 2.5,
        "stairs_up" to 0.8,
        "stairs_down" to 0.8,
        "kerb_drop" to 0.3,
        "pothole" to 0.3,
        "open_drain_manhole" to 0.3,
        "speed_breaker" to 0.2,
        "water_logging" to 0.3,
        "debris" to 0.6,
        "low_branch_wire" to 0.5,
        "signboard_low" to 0.8,
    )

    // ── Hazard classes (COCO now, Indian detector classes from v2 spec Phase 2) ──
    val VEHICLE_CLASSES: List<String> = listOf(
        "car", "truck", "bus", "motorcycle", "bicycle", "auto_rickshaw", "e_rickshaw",
        "motorcycle_scooter", "cycle_rickshaw", "tractor", "handcart",
    )
    val ANIMAL_CLASSES: List<String> = listOf("cow", "cow_buffalo", "dog", "horse")
    val GROUND_HAZARD_CLASSES: List<String> = listOf(
        "pothole", "open_drain_manhole", "speed_breaker", "stairs_up", "stairs_down", "kerb_drop",
        "water_logging", "debris",
    )
    val DROP_OFF_CLASSES: List<String> = listOf("stairs_down", "kerb_drop", "open_drain_manhole", "pothole")
    val OBSTACLE_CLASSES: List<String> = listOf(
        "pole", "bollard", "fire hydrant", "parking meter", "bench", "stop sign", "low_branch_wire",
        "signboard_low",
    )
    const val MIN_HAZARD_CONFIDENCE = 0.5

    // ── Cooldown + output ──
    const val COOLDOWN_MS = 3000L
    const val MAX_ALERT_WORDS = 5
    const val PAN_SIDE = 0.8
    const val PAN_AHEAD_MAX = 0.3
    val CAUTION_VIBRATION: LongArray get() = longArrayOf(120, 80, 120)
    const val TONE_FREQUENCY_HZ = 1000.0
    const val TONE_DURATION_MS = 150
    const val TONE_GAIN_PEAK = 0.85
    const val TONE_RAMP_UP_MS = 15
    const val TONE_RAMP_DOWN_MS = 30
    const val DANGER_TONE_PULSE_MS = 110
    const val DANGER_TONE_GAP_MS = 70
    const val CAUTION_TONE_FREQUENCY_HZ = 800.0
    const val CAUTION_TONE_GAIN_PEAK = 0.45

    // ── HAPTICS ──
    /** DRISHTI_CONFIG.HAPTICS.EMERGENCY_ALARM (on/off alternating, starting with "on"). */
    val EMERGENCY_ALARM_VIBRATION: LongArray get() = longArrayOf(200, 100, 200, 100, 300)

    // ── CLOUD ──
    const val CLOUD_JPEG_QUALITY = 80
    const val CLOUD_TIMEOUT_MS = 5000L
}
