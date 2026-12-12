package `in`.drishtivani.app.perception

import `in`.drishtivani.app.hazard.HazardConfig
import `in`.drishtivani.app.hazard.WalkingState
import kotlin.math.min

enum class FpsReason { LOW_BATTERY, SLOW_FRAMES, WALKING, STILL, UNKNOWN }

data class FpsDecision(val fps: Int, val reason: FpsReason)

/**
 * Adaptive inference rate (spec §2.5), mirroring chooseTargetFps / isSlowFrames in
 * src/engine/vision/detector.ts: walking 12, still 5, unknown 10, and 2 when the battery is low
 * (below 20 % and not charging) or frames are too slow to keep up (thermal throttling shows up
 * as slow frames).
 *
 * The camera delivers ~30 frames/s; [shouldProcess] picks the frames to analyse. Due times
 * advance by exactly one interval with half a camera tick of slack, so 12 FPS on a 30 Hz camera
 * averages 12, not 10. Pure; not thread-safe (analysis thread only).
 */
class AdaptiveFpsPacer(
    private val walkingState: (nowMs: Long) -> WalkingState,
    private val batteryLow: () -> Boolean,
) {
    private var frameMsEma = 0.0
    private var slow = false
    private var lastPolicyAt = Long.MIN_VALUE
    private var nextDueAt = Long.MIN_VALUE
    private var lastTickAt = Long.MIN_VALUE
    private var tickPeriodEma = 33.0

    var decision: FpsDecision = FpsDecision(HazardConfig.FPS_UNKNOWN, FpsReason.UNKNOWN)
        private set

    private val intervalMs: Long get() = 1000L / decision.fps

    /** Called for every camera frame; true when this one should be analysed. */
    fun shouldProcess(now: Long): Boolean {
        if (lastTickAt != Long.MIN_VALUE) {
            val dt = (now - lastTickAt).toDouble()
            if (dt in 1.0..1000.0) tickPeriodEma += TICK_ALPHA * (dt - tickPeriodEma)
        }
        lastTickAt = now
        if (lastPolicyAt == Long.MIN_VALUE || now - lastPolicyAt >= HazardConfig.FPS_POLICY_INTERVAL_MS) {
            lastPolicyAt = now
            decision = chooseTargetFps(walkingState(now), batteryLow(), slow)
        }
        val slack = min(tickPeriodEma / 2, intervalMs / 2.0)
        if (nextDueAt != Long.MIN_VALUE && now < nextDueAt - slack) return false
        // Fell behind (slow inference, first frame): restart the cadence from now.
        val base = if (nextDueAt != Long.MIN_VALUE && nextDueAt >= now - intervalMs) nextDueAt else now
        nextDueAt = base + intervalMs
        return true
    }

    /** Wall time one analysed frame took (detector + tracker + hazards). */
    fun recordFrameTime(ms: Double) {
        frameMsEma = if (frameMsEma == 0.0) ms else frameMsEma + FRAME_ALPHA * (ms - frameMsEma)
        slow = isSlowFrames(slow, frameMsEma)
    }

    companion object {
        private const val FRAME_ALPHA = 0.2
        private const val TICK_ALPHA = 0.1

        fun chooseTargetFps(walking: WalkingState, batteryLow: Boolean, slowFrames: Boolean): FpsDecision = when {
            batteryLow -> FpsDecision(HazardConfig.FPS_LOW_POWER, FpsReason.LOW_BATTERY)
            slowFrames -> FpsDecision(HazardConfig.FPS_LOW_POWER, FpsReason.SLOW_FRAMES)
            walking == WalkingState.WALKING -> FpsDecision(HazardConfig.FPS_WALKING, FpsReason.WALKING)
            walking == WalkingState.STILL -> FpsDecision(HazardConfig.FPS_STILL, FpsReason.STILL)
            else -> FpsDecision(HazardConfig.FPS_UNKNOWN, FpsReason.UNKNOWN)
        }

        /** Slow-frame detector with hysteresis, so the rate does not oscillate at the threshold. */
        fun isSlowFrames(wasSlow: Boolean, frameMsEma: Double): Boolean =
            if (wasSlow) frameMsEma > HazardConfig.SLOW_FRAME_RECOVER_MS else frameMsEma > HazardConfig.SLOW_FRAME_MS
    }
}
