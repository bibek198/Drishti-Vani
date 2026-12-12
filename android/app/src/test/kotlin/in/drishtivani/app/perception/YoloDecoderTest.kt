package `in`.drishtivani.app.perception

import `in`.drishtivani.app.hazard.WalkingState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class YoloDecoderTest {
    private val labels = listOf("person", "car", "auto_rickshaw")

    /** Builds a channel-first [4 + nc, n] output from per-anchor (cx, cy, w, h, scores...). */
    private fun output(anchors: List<DoubleArray>): FloatArray {
        val ch = 4 + labels.size
        val n = anchors.size
        val out = FloatArray(ch * n)
        anchors.forEachIndexed { a, v -> for (c in 0 until ch) out[c * n + a] = v[c].toFloat() }
        return out
    }

    @Test
    fun `letterbox of a 1280x720 frame into 640`() {
        val lb = YoloDecoder.computeLetterbox(1280, 720, 640)
        assertEquals(0.5, lb.scale, 1e-12)
        assertEquals(640, lb.newWidth)
        assertEquals(360, lb.newHeight)
        assertEquals(0, lb.padX)
        assertEquals(140, lb.padY)
    }

    @Test
    fun `resolves both output layouts`() {
        assertEquals(YoloDecoder.OutputLayout(false, 8400), YoloDecoder.resolveOutputLayout(intArrayOf(1, 7, 8400), 3))
        assertEquals(YoloDecoder.OutputLayout(true, 8400), YoloDecoder.resolveOutputLayout(intArrayOf(1, 8400, 7), 3))
    }

    @Test
    fun `decodes normalized boxes, applies class-wise NMS and un-letterboxes`() {
        val lb = YoloDecoder.computeLetterbox(1280, 720, 640)
        // Two overlapping cars (one suppressed), an auto over the same spot (other class: kept),
        // and a low-score person (dropped). Normalized coordinates (ultralytics TFLite).
        val out = output(
            listOf(
                doubleArrayOf(0.5, 0.5, 0.2, 0.1, 0.0, 0.9, 0.1),
                doubleArrayOf(0.505, 0.5, 0.2, 0.1, 0.0, 0.8, 0.1),
                doubleArrayOf(0.5, 0.5, 0.2, 0.1, 0.0, 0.1, 0.7),
                doubleArrayOf(0.1, 0.4, 0.05, 0.1, 0.2, 0.0, 0.0),
            ),
        )
        val dets = YoloDecoder.decode(out, YoloDecoder.OutputLayout(false, 4), labels, lb, 1280, 720)
        assertEquals(listOf("car", "auto_rickshaw"), dets.map { it.label })
        val car = dets[0]
        // cx 320 px, w 128 px in the 640 input → x1 256 → (256 − 0) / 0.5 = 512 in the source.
        assertEquals(512.0, car.x, 1e-3)
        assertEquals(256.0, car.width, 1e-3)
        // cy 320, h 64 → y1 288 → (288 − 140) / 0.5 = 296.
        assertEquals(296.0, car.y, 1e-3)
        assertEquals(128.0, car.height, 1e-3)
    }

    @Test
    fun `pixel-format boxes are detected automatically`() {
        val lb = YoloDecoder.computeLetterbox(640, 640, 640)
        val out = output(listOf(doubleArrayOf(320.0, 320.0, 100.0, 50.0, 0.0, 0.0, 0.95)))
        val det = YoloDecoder.decode(out, YoloDecoder.OutputLayout(false, 1), labels, lb, 640, 640).single()
        assertEquals("auto_rickshaw", det.label)
        assertEquals(270.0, det.x, 1e-3)
        assertEquals(100.0, det.width, 1e-3)
    }

    @Test
    fun `labels parse one per line`() {
        assertEquals(listOf("person", "fire hydrant"), YoloDecoder.parseLabels("person\r\nfire hydrant\n\n"))
    }

    @Test
    fun `adaptive fps follows walking state, battery and slow frames`() {
        assertEquals(12, AdaptiveFpsPacer.chooseTargetFps(WalkingState.WALKING, false, false).fps)
        assertEquals(5, AdaptiveFpsPacer.chooseTargetFps(WalkingState.STILL, false, false).fps)
        assertEquals(10, AdaptiveFpsPacer.chooseTargetFps(WalkingState.UNKNOWN, false, false).fps)
        assertEquals(2, AdaptiveFpsPacer.chooseTargetFps(WalkingState.WALKING, true, false).fps)
        assertEquals(2, AdaptiveFpsPacer.chooseTargetFps(WalkingState.WALKING, false, true).fps)
        assertTrue(AdaptiveFpsPacer.isSlowFrames(false, 301.0))
        assertTrue(AdaptiveFpsPacer.isSlowFrames(true, 200.0))
        assertFalse(AdaptiveFpsPacer.isSlowFrames(true, 170.0))
    }

    @Test
    fun `pacer analyses about 12 of 30 camera frames per second while walking`() {
        val pacer = AdaptiveFpsPacer({ WalkingState.WALKING }, { false })
        var processed = 0
        var t = 0L
        val frames = 30 * 10
        repeat(frames) {
            if (pacer.shouldProcess(t)) processed++
            t += 33
        }
        // ~9.9 s of camera frames at 12 FPS.
        assertTrue("processed $processed", processed in 110..125)
    }
}
