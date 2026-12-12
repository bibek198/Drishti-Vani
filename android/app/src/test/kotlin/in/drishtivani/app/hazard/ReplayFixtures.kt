package `in`.drishtivani.app.hazard

import kotlin.math.PI
import kotlin.math.min
import kotlin.math.tan

/** Port of the parts of src/engine/safety/replayFixtures.ts the scenario tests use. */
object ReplayFixtures {
    const val W = 640
    const val H = 480
    private val H_SPAN = 2 * tan((HazardConfig.CAMERA_HFOV_DEG * PI) / 360)
    private val V_SPAN = 2 * tan((HazardConfig.CAMERA_VFOV_DEG * PI) / 360)

    /** Chest-mounted camera height above the ground. */
    private const val CAMERA_HEIGHT_M = 1.2

    /** Deterministic PRNG (mulberry32), bit-identical to the TS version. */
    fun seededRandom(seed: Int): () -> Double {
        var a = seed
        return {
            a += 0x6d2b79f5
            var t = a
            t = (t xor (t ushr 15)) * (t or 1)
            t = t xor (t + (t xor (t ushr 7)) * (t or 61))
            ((t xor (t ushr 14)).toLong() and 0xFFFFFFFFL).toDouble() / 4294967296.0
        }
    }

    data class WorldObject(
        val label: String,
        /** Forward distance from the camera, metres. */
        val distanceM: Double,
        /** Lateral offset, metres (+ = right). */
        val offsetM: Double,
        val widthM: Double,
        val heightM: Double,
        val score: Double = 0.85,
        /** Multiplies the box size. */
        val scale: Double = 1.0,
    )

    /** Projects a world object to a pixel box (bottom on the ground plane). */
    fun project(obj: WorldObject): RawDetection? {
        if (obj.distanceM <= 0.3) return null
        val k = obj.scale
        val w = (obj.widthM / (obj.distanceM * H_SPAN)) * k
        val h = (obj.heightM / (obj.distanceM * V_SPAN)) * k
        val xc = 0.5 + obj.offsetM / (obj.distanceM * H_SPAN)
        val bottom = min(1.0, 0.5 + CAMERA_HEIGHT_M / (obj.distanceM * V_SPAN))
        val x = xc - w / 2
        val y = bottom - h
        if (x + w <= 0 || x >= 1) return null // out of view
        return RawDetection(obj.label, obj.score, x * W, y * H, w * W, h * H)
    }
}
