package `in`.drishtivani.app.perception

import `in`.drishtivani.app.hazard.RawDetection
import java.io.Closeable
import java.nio.ByteBuffer

/**
 * Perception interfaces, kept free of CameraX / LiteRT types so the pure engines (tracker,
 * hazard engine, decoder) stay JVM-testable.
 */

/**
 * One camera frame, RGBA_8888 (CameraX ImageAnalysis.OUTPUT_IMAGE_FORMAT_RGBA_8888), borrowed for
 * the duration of the call. [width] / [height] are the sensor-oriented buffer size; rotate by
 * [rotationDegrees] clockwise to get the upright image.
 */
class FrameInput(
    val width: Int,
    val height: Int,
    val rotationDegrees: Int,
    val timestampNs: Long,
    val rgba: ByteBuffer,
    /** Bytes per row, >= width * 4. */
    val rowStride: Int,
) {
    val uprightWidth: Int get() = if (rotationDegrees % 180 == 0) width else height
    val uprightHeight: Int get() = if (rotationDegrees % 180 == 0) height else width
}

/** Detections in pixel coordinates of the upright frame of size [width] × [height]. */
data class DetectionFrame(val detections: List<RawDetection>, val width: Int, val height: Int)

/** Object detector. Called on the analysis thread only. */
interface Detector : Closeable {
    /** False for the no-op stand-in used when the model asset is missing. */
    val isOperational: Boolean

    fun detect(frame: FrameInput): DetectionFrame

    override fun close() = Unit
}

/** Used when the model asset is missing or fails to load: no detections, so no hazard alerts. */
class NoOpDetector : Detector {
    override val isOperational: Boolean = false

    override fun detect(frame: FrameInput): DetectionFrame =
        DetectionFrame(emptyList(), frame.uprightWidth, frame.uprightHeight)
}

/** Consumes camera frames. Called on the analysis executor, never the main thread. */
fun interface PerceptionPipeline {
    fun onFrame(frame: FrameInput)
}
