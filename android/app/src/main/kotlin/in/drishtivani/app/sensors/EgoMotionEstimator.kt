package `in`.drishtivani.app.sensors

import `in`.drishtivani.app.hazard.EgoMotionProvider
import `in`.drishtivani.app.hazard.HazardConfig
import `in`.drishtivani.app.hazard.WalkingState
import kotlin.math.sqrt

/**
 * Walking state and speed from the IMU (v2 spec §2.2 item 2). Pure Kotlin; the Android wiring is
 * in [EgoMotionSensor]. Two inputs:
 *
 *  - [ingestStep]: hardware step events (Sensor.TYPE_STEP_DETECTOR). Preferred: low power and
 *    already filtered by the sensor hub.
 *  - [ingestAccel]: raw accelerometer samples (m/s², gravity included). A port of the web's
 *    EgoMotionEstimator (src/engine/sensors/egoMotion.ts): |a| minus a slow gravity baseline,
 *    lightly smoothed; a step is a rising crossing of +1.0 m/s² preceded by a fall below
 *    +0.2 m/s², at most 4 steps per second.
 *
 * Cadence is measured over the last 3 s; speed = cadence × 0.7 m.
 *   WALKING  ≥ 3 steps in the last 3 s and the last step ≤ 1.5 s ago
 *   STILL    sensor alive but not walking
 *   UNKNOWN  no sensor, or the accelerometer stream stopped (> 1 s without a sample)
 *
 * The step detector only reports steps, so with it "alive" means registered ([stepSensorActive]).
 * Thread-safe: sensors write on the main thread, the analysis thread reads.
 */
class EgoMotionEstimator(private val stepLengthM: Double = HazardConfig.EGO_STEP_LENGTH_M) : EgoMotionProvider {
    private var baseline: Double? = null
    private var signal = 0.0
    private var armed = true
    private val steps = ArrayDeque<Double>()
    private var lastSampleAt: Double? = null

    /** True while a hardware step detector is registered (no staleness check then). */
    @get:Synchronized @set:Synchronized
    var stepSensorActive: Boolean = false

    /** Feeds one accelerometer sample; [timestampMs] is monotonic milliseconds. */
    @Synchronized
    fun ingestAccel(timestampMs: Double, x: Double, y: Double, z: Double) {
        val magnitude = sqrt(x * x + y * y + z * z)
        if (!magnitude.isFinite()) return
        val last = lastSampleAt
        if (last != null && timestampMs - last > HazardConfig.EGO_SENSOR_STALE_MS) {
            // Stream resumed after a pause: restart the filters so a stale baseline cannot
            // produce a phantom step.
            baseline = null
        }
        lastSampleAt = timestampMs
        val base = baseline
        if (base == null) {
            baseline = magnitude
            signal = 0.0
            armed = true
            return
        }
        val newBase = base + BASELINE_ALPHA * (magnitude - base)
        baseline = newBase
        signal += SIGNAL_ALPHA * (magnitude - newBase - signal)

        if (armed && signal >= HazardConfig.EGO_STEP_THRESHOLD_MPS2) {
            val lastStep = steps.lastOrNull()
            if (lastStep == null || timestampMs - lastStep >= HazardConfig.EGO_STEP_MIN_INTERVAL_MS) {
                steps.addLast(timestampMs)
                armed = false
            }
        } else if (!armed && signal <= HazardConfig.EGO_STEP_REARM_MPS2) {
            armed = true
        }
        trim(timestampMs)
    }

    /** One hardware step event at [timestampMs]. */
    @Synchronized
    fun ingestStep(timestampMs: Double) {
        val lastStep = steps.lastOrNull()
        // Some step counters deliver bursts; keep the same 4 steps/s ceiling as the web filter.
        if (lastStep == null || timestampMs - lastStep >= HazardConfig.EGO_STEP_MIN_INTERVAL_MS) steps.addLast(timestampMs)
        trim(timestampMs)
    }

    @Synchronized
    fun walkingStateAt(now: Double): WalkingState {
        if (!stepSensorActive) {
            val last = lastSampleAt
            if (last == null || now - last > HazardConfig.EGO_SENSOR_STALE_MS) return WalkingState.UNKNOWN
        }
        val recent = recentSteps(now)
        val lastStep = recent.lastOrNull()
        return if (recent.size >= HazardConfig.EGO_WALK_MIN_STEPS &&
            lastStep != null &&
            now - lastStep <= HazardConfig.EGO_LAST_STEP_MAX_AGE_MS
        ) {
            WalkingState.WALKING
        } else {
            WalkingState.STILL
        }
    }

    /** Steps per second over the cadence window (0 when fewer than 2 steps). */
    @Synchronized
    fun cadenceHzAt(now: Double): Double {
        val recent = recentSteps(now)
        if (recent.size < 2) return 0.0
        val first = recent.first()
        val last = recent.last()
        if (last <= first) return 0.0
        return (recent.size - 1) / ((last - first) / 1000)
    }

    @Synchronized
    fun speedMpsAt(now: Double): Double =
        if (walkingStateAt(now) != WalkingState.WALKING) 0.0 else cadenceHzAt(now) * stepLengthM

    override fun getWalkingState(nowMs: Long): WalkingState = walkingStateAt(nowMs.toDouble())

    override fun getSpeedMps(nowMs: Long): Double = speedMpsAt(nowMs.toDouble())

    @Synchronized
    fun reset() {
        baseline = null
        signal = 0.0
        armed = true
        steps.clear()
        lastSampleAt = null
    }

    private fun trim(now: Double) {
        val cutoff = now - HazardConfig.EGO_WALK_WINDOW_MS
        while (steps.isNotEmpty() && steps.first() < cutoff) steps.removeFirst()
    }

    private fun recentSteps(now: Double): List<Double> {
        val cutoff = now - HazardConfig.EGO_WALK_WINDOW_MS
        return steps.filter { it >= cutoff && it <= now }
    }

    private companion object {
        /** Slow gravity baseline (≈ 1 s time constant at 60 Hz). */
        const val BASELINE_ALPHA = 0.02

        /** Short smoothing of the dynamic signal to remove sensor noise. */
        const val SIGNAL_ALPHA = 0.35
    }
}
