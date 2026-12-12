package `in`.drishtivani.app.hazard

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt
import kotlin.math.tan

/*
 * Port of src/engine/safety/hazardEngine.ts (v2 spec §2.2). Pure Kotlin. Function and field
 * names follow the TS file so the two can be diffed side by side.
 */

/** One per-frame observation of a track. */
data class TrackSample(
    val t: Long,
    val x: Double,
    val y: Double,
    val width: Double,
    val height: Double,
    val xCenter: Double,
    val areaRatio: Double,
    val confidence: Double,
)

data class LinearFit(val slope: Double, val valueAtZero: Double)

data class TtcEstimate(
    /** Seconds to collision; +Infinity when not approaching (or growth is within jitter). */
    val ttcSec: Double,
    /** Fitted relative growth of s = sqrt(area) across the window (0.1 = +10 %). */
    val relativeGrowth: Double,
    /** (ds/dt) / s in 1/s (= 1 / TTC). */
    val scaleRatePerSec: Double,
    val samples: Int,
)

data class HazardAssessment(
    val trackId: String,
    val label: String,
    val group: HazardClassGroup,
    /** OBSTACLE when the closing rate is explained by the user's own walking. */
    val kind: HazardKind,
    val tier: HazardTier?,
    val reason: HazardReason?,
    /** Scale-based TTC (+Infinity when not approaching). */
    val ttcSec: Double,
    /** TTC actually used for the tier (lateral entry time for crossings). */
    val effectiveTtcSec: Double,
    val distanceM: Double,
    val closingSpeedMps: Double,
    /** Closing speed minus the user's walking speed. */
    val objectSpeedMps: Double,
    val egoSpeedMps: Double,
    val walkingState: WalkingState,
    val inCorridor: Boolean,
    /** Seconds until the box enters the corridor (0 = crossing it now), or null. */
    val lateralEntrySec: Double?,
    /** World lateral speed with ego-flow removed, m/s (+ = moving right). */
    val lateralSpeedMps: Double,
    val direction: HazardDirection,
    /** Earcon pan, -1 (left) … +1 (right). */
    val pan: Double,
    /** Distance in walking steps (>= 1). */
    val steps: Int,
    val meanConfidence: Double,
)

data class AssessContext(val walkingState: WalkingState, val egoSpeedMps: Double)

/** A firing decision: [assessment].tier is never null. */
data class HazardDecision(val record: TrackedRecord, val assessment: HazardAssessment) {
    val tier: HazardTier get() = assessment.tier!!
}

/** TS `EmergencyHazardState`, minus the UI-only looming vector. */
data class HazardState(
    val isHazardActive: Boolean = false,
    val hazardClass: String? = null,
    val alertTimestamp: Long? = null,
    val isCooldownLocked: Boolean = false,
    val dispatchedWarning: String? = null,
    val tier: HazardTier? = null,
    val kind: HazardKind? = null,
    val direction: HazardDirection? = null,
    val pan: Double? = null,
    val ttcSec: Double? = null,
    val distanceM: Double? = null,
    val trackId: String? = null,
)

object HazardMath {
    private fun deg(d: Double): Double = d * PI / 180

    /** Frame width in metres at 1 m distance: 2·tan(HFOV/2). */
    val H_SPAN: Double = 2 * tan(deg(HazardConfig.CAMERA_HFOV_DEG) / 2)

    /** Frame height in metres at 1 m distance: 2·tan(VFOV/2). */
    val V_SPAN: Double = 2 * tan(deg(HazardConfig.CAMERA_VFOV_DEG) / 2)

    /** Which hazard group a detector label belongs to, or null if it is never a hazard. */
    fun hazardClassGroup(label: String): HazardClassGroup? = when (label) {
        in HazardConfig.VEHICLE_CLASSES -> HazardClassGroup.VEHICLE
        in HazardConfig.ANIMAL_CLASSES -> HazardClassGroup.ANIMAL
        in HazardConfig.GROUND_HAZARD_CLASSES -> HazardClassGroup.GROUND
        in HazardConfig.OBSTACLE_CLASSES -> HazardClassGroup.OBSTACLE
        else -> null
    }

    fun isHazardClass(label: String) = hazardClassGroup(label) != null

    fun isDropOffClass(label: String) = label in HazardConfig.DROP_OFF_CLASSES

    /** Ordinary least squares v = a + b·τ over (τ, v) pairs. */
    fun leastSquares(tau: DoubleArray, v: DoubleArray): LinearFit {
        val n = tau.size
        if (n == 0) return LinearFit(0.0, 0.0)
        var st = 0.0
        var sv = 0.0
        for (i in 0 until n) {
            st += tau[i]
            sv += v[i]
        }
        val mt = st / n
        val mv = sv / n
        var num = 0.0
        var den = 0.0
        for (i in 0 until n) {
            num += (tau[i] - mt) * (v[i] - mv)
            den += (tau[i] - mt) * (tau[i] - mt)
        }
        val slope = if (den > 0) num / den else 0.0
        return LinearFit(slope, mv - slope * mt)
    }

    /**
     * The samples a fit may use: newest first backwards, at most TTC_MAX_SAMPLES, no older than
     * TTC_MAX_WINDOW_MS, stopping at an occlusion gap longer than TTC_MAX_GAP_MS.
     */
    fun fitWindow(samples: List<TrackSample>): List<TrackSample> {
        val out = ArrayDeque<TrackSample>()
        val newest = samples.lastOrNull() ?: return emptyList()
        var i = samples.size - 1
        while (i >= 0 && out.size < HazardConfig.TTC_MAX_SAMPLES) {
            val s = samples[i]
            if (newest.t - s.t > HazardConfig.TTC_MAX_WINDOW_MS) break
            val later = out.firstOrNull()
            if (later != null && later.t - s.t > HazardConfig.TTC_MAX_GAP_MS) break
            out.addFirst(s)
            i--
        }
        return out.toList()
    }

    /**
     * Time-to-collision from box scale: s = sqrt(area), TTC = s / (ds/dt). The fit is on
     * u = 1/s, which is exactly linear in time for an object closing at constant speed, so
     * TTC = u / (−du/dt) is unbiased. Growth below MIN_SCALE_GROWTH over the window is jitter.
     */
    fun estimateTtc(window: List<TrackSample>): TtcEstimate {
        val n = window.size
        val none = TtcEstimate(Double.POSITIVE_INFINITY, 0.0, 0.0, n)
        if (n < HazardConfig.TTC_MIN_SAMPLES) return none
        val newest = window.last()
        val oldest = window.first()
        val usable = window.filter { it.areaRatio > 0 }
        if (usable.size < HazardConfig.TTC_MIN_SAMPLES) return none
        val tau = DoubleArray(usable.size) { (usable[it].t - newest.t) / 1000.0 }
        val u = DoubleArray(usable.size) { 1 / sqrt(usable[it].areaRatio) }
        val (slope, valueAtZero) = leastSquares(tau, u)
        val spanSec = (newest.t - oldest.t) / 1000.0
        if (slope >= 0 || spanSec <= 0) return none
        if (valueAtZero <= 0) {
            // The fitted line already crossed zero: the object fills the view.
            return TtcEstimate(0.0, Double.POSITIVE_INFINITY, Double.POSITIVE_INFINITY, n)
        }
        val relativeGrowth = (-slope * spanSec) / valueAtZero
        if (relativeGrowth < HazardConfig.MIN_SCALE_GROWTH) return none.copy(relativeGrowth = relativeGrowth)
        val ttcSec = valueAtZero / -slope
        return TtcEstimate(ttcSec, relativeGrowth, 1 / ttcSec, n)
    }

    /** Horizontal image velocity of the box centre (normalized units / s), or 0 if too few. */
    fun estimateLateralVelocity(window: List<TrackSample>): Double {
        val newest = window.lastOrNull() ?: return 0.0
        if (window.size < HazardConfig.LATERAL_MIN_SAMPLES) return 0.0
        val tau = DoubleArray(window.size) { (window[it].t - newest.t) / 1000.0 }
        val x = DoubleArray(window.size) { window[it].xCenter }
        return leastSquares(tau, x).slope
    }

    /** Monocular distance from box height and a per-class real height prior. */
    fun estimateDistanceM(label: String, heightRatio: Double): Double {
        if (heightRatio <= 0) return Double.POSITIVE_INFINITY
        val realHeight = HazardConfig.OBJECT_HEIGHT_M[label] ?: HazardConfig.DEFAULT_OBJECT_HEIGHT_M
        return realHeight / (V_SPAN * heightRatio)
    }

    /** Normalized half-width of the walking corridor at distance d (wider when closer). */
    fun corridorHalfWidth(distanceM: Double): Double {
        val raw = if (distanceM.isFinite() && distanceM > 0) {
            HazardConfig.CORRIDOR_HALF_WIDTH_M / (distanceM * H_SPAN)
        } else {
            0.0
        }
        return min(HazardConfig.CORRIDOR_MAX_HALF_WIDTH, max(HazardConfig.CORRIDOR_MIN_HALF_WIDTH, raw))
    }

    fun panFor(direction: HazardDirection, xCenter: Double): Double = when (direction) {
        HazardDirection.LEFT -> -HazardConfig.PAN_SIDE
        HazardDirection.RIGHT -> HazardConfig.PAN_SIDE
        HazardDirection.AHEAD -> {
            val p = (xCenter - 0.5) * 2
            min(HazardConfig.PAN_AHEAD_MAX, max(-HazardConfig.PAN_AHEAD_MAX, p))
        }
    }

    /** JavaScript Math.round for the non-negative values used here (half rounds up). */
    private fun jsRound(v: Double): Int = Math.round(v).toInt()

    /** Pure assessment of one track's recent samples (no persistence, no cooldown). */
    fun assessTrack(record: TrackedRecord, samples: List<TrackSample>, ctx: AssessContext): HazardAssessment? {
        val group = hazardClassGroup(record.label) ?: return null
        val window = fitWindow(samples)
        val newest = window.lastOrNull() ?: return null

        val v = if (ctx.walkingState == WalkingState.WALKING) max(0.0, ctx.egoSpeedMps) else 0.0
        val ttcSec = estimateTtc(window).ttcSec
        val distanceM = estimateDistanceM(record.label, newest.height)
        val closingSpeedMps = when {
            ttcSec == 0.0 -> Double.POSITIVE_INFINITY
            ttcSec.isFinite() -> distanceM / ttcSec
            else -> 0.0
        }
        val objectSpeedMps = closingSpeedMps - v

        // Corridor (projected forward) and lateral motion with the user's own flow removed:
        // walking at v makes a static point drift outward at (x − 0.5)·v / d per second.
        val hw = corridorHalfWidth(distanceM)
        val corridorLeft = 0.5 - hw
        val corridorRight = 0.5 + hw
        val left = newest.x
        val right = newest.x + newest.width
        val inCorridor = left < corridorRight && right > corridorLeft
        val d = if (distanceM.isFinite()) distanceM else 0.0
        val egoFlow = if (d > 0) ((newest.xCenter - 0.5) * v) / d else 0.0
        val vxWorldImg = estimateLateralVelocity(window) - egoFlow
        val lateralSpeedMps = vxWorldImg * d * H_SPAN

        val movingCapable = group == HazardClassGroup.VEHICLE || group == HazardClassGroup.ANIMAL
        var lateralEntrySec: Double? = null
        if (movingCapable &&
            abs(lateralSpeedMps) >= HazardConfig.LATERAL_MIN_SPEED_MPS &&
            d > 0 &&
            d <= HazardConfig.LATERAL_MAX_DISTANCE_M
        ) {
            val t: Double? = when {
                inCorridor -> 0.0
                right <= corridorLeft && vxWorldImg > 0 -> (corridorLeft - right) / vxWorldImg
                left >= corridorRight && vxWorldImg < 0 -> (left - corridorRight) / -vxWorldImg
                else -> null
            }
            if (t != null && t <= HazardConfig.LATERAL_ENTRY_HORIZON_SEC) lateralEntrySec = t
        }

        val isStatic = ctx.walkingState == WalkingState.WALKING &&
            objectSpeedMps <= HazardConfig.EGO_STATIC_MAX_OBJECT_SPEED_MPS &&
            lateralEntrySec == null

        val kind: HazardKind
        var tier: HazardTier? = null
        var reason: HazardReason? = null
        var effectiveTtcSec = ttcSec

        if (group == HazardClassGroup.GROUND || group == HazardClassGroup.OBSTACLE || isStatic) {
            kind = if (group == HazardClassGroup.GROUND) HazardKind.GROUND else HazardKind.OBSTACLE
            val approaching = closingSpeedMps >= HazardConfig.MIN_APPROACH_SPEED_MPS
            if (inCorridor && approaching) {
                if (isDropOffClass(record.label) && distanceM < HazardConfig.DROP_OFF_DANGER_DISTANCE_M) {
                    tier = HazardTier.DANGER
                    reason = HazardReason.DROP_OFF
                } else if (distanceM < HazardConfig.OBSTACLE_CAUTION_DISTANCE_M) {
                    tier = HazardTier.CAUTION
                    reason = HazardReason.OBSTACLE
                }
            }
        } else {
            kind = if (group == HazardClassGroup.ANIMAL) HazardKind.ANIMAL else HazardKind.VEHICLE
            effectiveTtcSec = Double.POSITIVE_INFINITY
            if (inCorridor && ttcSec.isFinite()) {
                effectiveTtcSec = ttcSec
                reason = HazardReason.APPROACH
            }
            if (lateralEntrySec != null && lateralEntrySec < effectiveTtcSec) {
                effectiveTtcSec = lateralEntrySec
                reason = HazardReason.LATERAL
            }
            when {
                effectiveTtcSec < HazardConfig.DANGER_TTC_SEC -> tier = HazardTier.DANGER
                effectiveTtcSec < HazardConfig.CAUTION_TTC_SEC -> tier = HazardTier.CAUTION
                else -> reason = null
            }
        }

        val meanConfidence = window.sumOf { it.confidence } / window.size
        if (meanConfidence < HazardConfig.MIN_HAZARD_CONFIDENCE) {
            tier = null
            reason = null
        }

        val direction = if (reason == HazardReason.LATERAL) {
            if (lateralSpeedMps > 0) HazardDirection.LEFT else HazardDirection.RIGHT
        } else {
            sectorDirection(record.sector)
        }

        return HazardAssessment(
            trackId = record.trackId,
            label = record.label,
            group = group,
            kind = kind,
            tier = tier,
            reason = reason,
            ttcSec = ttcSec,
            effectiveTtcSec = effectiveTtcSec,
            distanceM = distanceM,
            closingSpeedMps = closingSpeedMps,
            objectSpeedMps = objectSpeedMps,
            egoSpeedMps = v,
            walkingState = ctx.walkingState,
            inCorridor = inCorridor,
            lateralEntrySec = lateralEntrySec,
            lateralSpeedMps = lateralSpeedMps,
            direction = direction,
            pan = panFor(direction, newest.xCenter),
            steps = if (distanceM.isFinite()) max(1, jsRound(distanceM / HazardConfig.EGO_STEP_LENGTH_M)) else 1,
            meanConfidence = meanConfidence,
        )
    }

    fun sectorDirection(sector: Sector): HazardDirection = when (sector) {
        Sector.LEFT -> HazardDirection.LEFT
        Sector.RIGHT -> HazardDirection.RIGHT
        Sector.CENTER -> HazardDirection.AHEAD
    }
}

/**
 * v2 hazard engine (spec §2.2). Per frame and per track:
 *   1. TTC from a least-squares fit of box scale over the last <= 8 samples
 *   2. ego-motion gate: closing explained by the user's walking -> static OBSTACLE
 *   3. walking corridor + lateral entry (crossing from the left / right within 3 s)
 *   4. tiers: DANGER TTC < 2 s (or drop-off < 1.5 m); CAUTION TTC 2–4 s or obstacle < 2 m
 *   5. persistence: the condition must hold in >= 3 of the last 4 frames of the same track
 *   6. cooldown per track ID (3 s): a label change on the same track never re-fires; within
 *      3 s of any alert, a different track fires only with strictly higher severity
 *
 * Not thread-safe: call from one thread (the camera analysis thread).
 */
class HazardEngine(private var ego: EgoMotionProvider = UNKNOWN_EGO) {
    private class TrackMemory(var lastSeenAt: Long) {
        val samples = ArrayList<TrackSample>()

        /** Condition results for the last PERSISTENCE_WINDOW frames (newest last). */
        val persistence = ArrayDeque<Boolean>()
        var lastEvaluatedAt = Long.MIN_VALUE
        var assessment: HazardAssessment? = null
        var lastFiredAt: Long? = null
        var lastFiredTier: HazardTier? = null
    }

    private data class LastAlert(val timestamp: Long, val trackId: String, val tier: HazardTier)

    private val tracks = LinkedHashMap<String, TrackMemory>()
    private var lastAlert: LastAlert? = null
    private var hazard = HazardState()

    fun setEgoMotion(provider: EgoMotionProvider) {
        ego = provider
    }

    /**
     * Integrates one frame of tracked records and returns the alert to fire now, if any.
     * Idempotent per (track, timestamp): evaluating the same frame twice changes nothing.
     */
    fun evaluateFrame(records: List<TrackedRecord>, now: Long): HazardDecision? {
        val ctx = AssessContext(ego.getWalkingState(now), ego.getSpeedMps(now))
        var best: HazardDecision? = null

        for (record in records) {
            if (!HazardMath.isHazardClass(record.label)) continue
            val mem = observe(record)
            if (mem.lastEvaluatedAt != record.timestamp) {
                mem.lastEvaluatedAt = record.timestamp
                mem.assessment = HazardMath.assessTrack(record, mem.samples, ctx)
                mem.persistence.addLast(mem.assessment?.tier != null)
                if (mem.persistence.size > HazardConfig.PERSISTENCE_WINDOW) mem.persistence.removeFirst()
            }
            val a = mem.assessment ?: continue
            if (a.tier == null) continue
            val held = mem.persistence.count { it }
            if (held < HazardConfig.PERSISTENCE_REQUIRED) continue
            val candidate = HazardDecision(record, a)
            if (best == null || outranks(candidate.assessment, best.assessment)) best = candidate
        }

        prune(now)
        val decision = best ?: return null
        return if (isSuppressed(decision, now)) null else decision
    }

    /** Latest assessment of a track (for logs / debugging). */
    fun getAssessment(trackId: String): HazardAssessment? = tracks[trackId]?.assessment

    /** Engages the per-track cooldown for a dispatched alert and returns the hazard state. */
    fun latch(decision: HazardDecision, warning: String, now: Long): HazardState {
        val a = decision.assessment
        val tier = decision.tier
        tracks[decision.record.trackId]?.let {
            it.lastFiredAt = now
            it.lastFiredTier = tier
        }
        lastAlert = LastAlert(now, decision.record.trackId, tier)
        hazard = HazardState(
            isHazardActive = true,
            hazardClass = decision.record.label,
            alertTimestamp = now,
            isCooldownLocked = true,
            dispatchedWarning = warning,
            tier = tier,
            kind = a.kind,
            direction = a.direction,
            pan = a.pan,
            ttcSec = a.effectiveTtcSec.takeIf { it.isFinite() },
            distanceM = a.distanceM.takeIf { it.isFinite() },
            trackId = decision.record.trackId,
        )
        return hazard
    }

    /** Hazard state as of [now]: active and cooldown-locked for 3,000 ms after an alert. */
    fun getState(now: Long): HazardState {
        val ts = hazard.alertTimestamp ?: return hazard
        val locked = now - ts < HazardConfig.COOLDOWN_MS
        if (locked == hazard.isCooldownLocked) return hazard
        hazard = hazard.copy(isCooldownLocked = locked, isHazardActive = locked)
        return hazard
    }

    /** True within 3 s of any alert. */
    fun isCooldownActive(now: Long): Boolean {
        val last = lastAlert ?: return false
        return now - last.timestamp < HazardConfig.COOLDOWN_MS
    }

    /** Forget all tracks and latches (camera restart, perception off). */
    fun reset() {
        tracks.clear()
        lastAlert = null
        hazard = HazardState()
    }

    private fun observe(record: TrackedRecord): TrackMemory {
        val mem = tracks.getOrPut(record.trackId) { TrackMemory(record.timestamp) }
        val last = mem.samples.lastOrNull()
        if (last == null || last.t < record.timestamp) {
            val b = record.bbox
            mem.samples += TrackSample(record.timestamp, b.x, b.y, b.width, b.height, b.xCenter, b.areaRatio, record.confidence)
            if (mem.samples.size > HazardConfig.TTC_MAX_SAMPLES * 2) mem.samples.removeAt(0)
            mem.lastSeenAt = record.timestamp
        }
        return mem
    }

    private fun isSuppressed(decision: HazardDecision, now: Long): Boolean {
        val trackId = decision.record.trackId
        val rank = decision.tier.rank
        val mem = tracks[trackId]
        val firedAt = mem?.lastFiredAt
        val firedTier = mem?.lastFiredTier
        if (firedAt != null && firedTier != null && now - firedAt < HazardConfig.COOLDOWN_MS && rank <= firedTier.rank) {
            return true // same track (whatever its label now): only an escalation may re-fire
        }
        val last = lastAlert ?: return false
        return last.trackId != trackId && now - last.timestamp < HazardConfig.COOLDOWN_MS && rank <= last.tier.rank
    }

    private fun prune(now: Long) {
        val cutoff = now - HazardConfig.DECAY_HORIZON_TTL_MS
        tracks.entries.removeAll { it.value.lastSeenAt < cutoff }
    }

    companion object {
        val UNKNOWN_EGO: EgoMotionProvider = StaticEgoMotion(WalkingState.UNKNOWN)

        private fun outranks(a: HazardAssessment, b: HazardAssessment): Boolean {
            val ra = a.tier!!.rank
            val rb = b.tier!!.rank
            if (ra != rb) return ra > rb
            return a.effectiveTtcSec < b.effectiveTtcSec ||
                (a.effectiveTtcSec == b.effectiveTtcSec && a.distanceM < b.distanceM)
        }
    }
}
