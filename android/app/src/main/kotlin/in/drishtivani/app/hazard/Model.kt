package `in`.drishtivani.app.hazard

/*
 * Plain data types shared by the tracker and the hazard engine. Pure Kotlin (no android.*), so
 * everything in this package runs in JVM unit tests. Numbers are Double, like JavaScript's, so
 * the scenario tests produce the same values as the TS engine.
 */

/** Detector output in pixel space of the upright frame: [x, y] is the top-left corner. */
data class RawDetection(
    val label: String,
    val score: Double,
    val x: Double,
    val y: Double,
    val width: Double,
    val height: Double,
)

/** Frame-relative box, every field in [0, 1]. */
data class NormalizedBox(
    val x: Double,
    val y: Double,
    val width: Double,
    val height: Double,
    val xCenter: Double,
    val yCenter: Double,
    val areaRatio: Double,
)

enum class Sector { LEFT, CENTER, RIGHT }

enum class Proximity { CLOSE, MID, FAR }

/** One tracked object in one frame (TS `DetectedObjectRecord`). */
data class TrackedRecord(
    val trackId: String,
    val label: String,
    val confidence: Double,
    val bbox: NormalizedBox,
    val sector: Sector,
    val proximity: Proximity,
    /** Epoch or monotonic ms; only differences matter. */
    val timestamp: Long,
)

enum class HazardTier(val rank: Int) { CAUTION(1), DANGER(2) }

enum class HazardKind { VEHICLE, ANIMAL, GROUND, OBSTACLE }

enum class HazardDirection { LEFT, AHEAD, RIGHT }

enum class HazardClassGroup { VEHICLE, ANIMAL, GROUND, OBSTACLE }

enum class HazardReason { APPROACH, LATERAL, OBSTACLE, DROP_OFF }

enum class WalkingState { WALKING, STILL, UNKNOWN }

/** What the hazard engine needs to know about the user's own motion. */
interface EgoMotionProvider {
    fun getWalkingState(nowMs: Long): WalkingState

    /** Forward walking speed in m/s (0 unless WALKING). */
    fun getSpeedMps(nowMs: Long): Double
}

/** Fixed ego-motion, for replay logs and tests. */
class StaticEgoMotion(
    var state: WalkingState = WalkingState.UNKNOWN,
    var speedMps: Double = 0.0,
) : EgoMotionProvider {
    override fun getWalkingState(nowMs: Long): WalkingState = state
    override fun getSpeedMps(nowMs: Long): Double = if (state == WalkingState.WALKING) speedMps else 0.0
}
