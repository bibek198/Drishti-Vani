package `in`.drishtivani.app.hazard

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SpatialTrackerTest {
    private fun det(label: String, x: Double, y: Double = 100.0, w: Double = 80.0, h: Double = 60.0, score: Double = 0.9) =
        RawDetection(label, score, x, y, w, h)

    @Test
    fun `a moving box keeps one track via the constant-velocity prediction`() {
        val tracker = SpatialTracker()
        val ids = HashSet<String>()
        // 40 px per frame: after two frames the prediction carries the box along.
        for (i in 0 until 10) ids += tracker.ingestFrame(listOf(det("car", 50.0 + 40 * i)), 640, 480, i * 100L).single().trackId
        assertEquals(1, ids.size)
    }

    @Test
    fun `majority vote keeps the incumbent label through flicker`() {
        val tracker = SpatialTracker()
        var last = ""
        for (i in 0 until 8) {
            val label = if (i % 3 == 2) "truck" else "car"
            last = tracker.ingestFrame(listOf(det(label, 200.0)), 640, 480, i * 100L).single().label
        }
        assertEquals("car", last)
        assertEquals("car", SpatialTracker.majorityLabel(listOf(LabelVote("car", 0.5), LabelVote("truck", 0.5)), "car"))
        assertEquals("truck", SpatialTracker.majorityLabel(listOf(LabelVote("car", 0.5), LabelVote("truck", 0.5)), null))
    }

    @Test
    fun `low-confidence detections are dropped and far boxes start new tracks`() {
        val tracker = SpatialTracker()
        assertTrue(tracker.ingestFrame(listOf(det("car", 10.0, score = 0.2)), 640, 480, 0).isEmpty())
        val a = tracker.ingestFrame(listOf(det("car", 10.0)), 640, 480, 100).single()
        val b = tracker.ingestFrame(listOf(det("car", 500.0)), 640, 480, 200).single()
        assertNotEquals(a.trackId, b.trackId)
        assertEquals("fire_hydrant-3", tracker.ingestFrame(listOf(det("fire hydrant", 300.0, y = 400.0)), 640, 480, 300).single().trackId)
    }

    @Test
    fun `sector hysteresis holds a side inside the deadband`() {
        assertEquals(Sector.LEFT, SpatialMath.sectorWithHysteresis(0.30, null))
        assertEquals(Sector.CENTER, SpatialMath.sectorWithHysteresis(0.36, null))
        assertEquals(Sector.LEFT, SpatialMath.sectorWithHysteresis(0.36, Sector.LEFT))
        assertEquals(Sector.RIGHT, SpatialMath.sectorWithHysteresis(0.90, Sector.LEFT))
    }
}
