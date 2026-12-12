package `in`.drishtivani.app.hazard

import `in`.drishtivani.app.hazard.ReplayFixtures.H
import `in`.drishtivani.app.hazard.ReplayFixtures.W
import `in`.drishtivani.app.hazard.ReplayFixtures.WorldObject
import `in`.drishtivani.app.hazard.ReplayFixtures.project
import `in`.drishtivani.app.hazard.ReplayFixtures.seededRandom
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs
import kotlin.math.sqrt

/**
 * Port of src/engine/safety/hazardEngine.test.ts with the same numbers, so the web and Android
 * engines are held to identical behaviour. Keep the two files in step.
 */
class HazardEngineTest {
    private val frameMs = 250L

    private fun car(distanceM: Double, offsetM: Double, scale: Double = 1.0) =
        WorldObject("car", distanceM, offsetM, widthM = 1.8, heightM = 1.5, scale = scale)

    private fun sample(t: Long, areaRatio: Double): TrackSample {
        val s = sqrt(areaRatio)
        return TrackSample(t, 0.5 - s / 2, 0.5 - s / 2, s, s, 0.5, areaRatio, 0.9)
    }

    /** vitest toBeCloseTo(expected, digits): |actual − expected| < 10^−digits / 2. */
    private fun assertCloseTo(expected: Double, actual: Double?, digits: Int) {
        assertNotNull(actual)
        val tol = Math.pow(10.0, -digits.toDouble()) / 2
        assertTrue("expected $expected ± $tol, got $actual", abs(expected - actual!!) < tol)
    }

    private class Frame(val t: Long, val objects: List<WorldObject>)

    private class RunResult(
        val engine: HazardEngine,
        val decisions: List<HazardDecision>,
        val records: List<List<TrackedRecord>>,
    )

    /** Runs world-object frames through the real tracker and the engine. */
    private fun runEngine(frames: List<Frame>, ego: EgoMotionProvider = StaticEgoMotion()): RunResult {
        val engine = HazardEngine(ego)
        val tracker = SpatialTracker()
        val decisions = mutableListOf<HazardDecision>()
        val records = mutableListOf<List<TrackedRecord>>()
        for (f in frames) {
            val dets = f.objects.mapNotNull(::project)
            val recs = tracker.ingestFrame(dets, W, H, f.t)
            records += recs
            val d = engine.evaluateFrame(recs, f.t)
            if (d != null) {
                engine.latch(d, "", f.t)
                decisions += d
            }
        }
        return RunResult(engine, decisions, records)
    }

    // ───────────────────────────── hazard kinematics ─────────────────────────────

    @Test
    fun `fits TTC = s over ds-dt across the window for a constant-speed approach`() {
        // u = 1/s ∝ distance; collision at t = 3.8 s, last sample at 2.0 s → TTC 1.8 s.
        val samples = listOf(0L, 250, 500, 750, 1000, 1250, 1500, 1750, 2000).map { t ->
            val s = 0.05 / (3.8 - t / 1000.0)
            sample(t, s * s)
        }
        assertCloseTo(1.8, HazardMath.estimateTtc(samples.takeLast(8)).ttcSec, 5)
    }

    @Test
    fun `needs at least 4 samples and rejects growth inside the jitter band`() {
        assertEquals(
            Double.POSITIVE_INFINITY,
            HazardMath.estimateTtc(listOf(sample(0, 0.1), sample(250, 0.2), sample(500, 0.3))).ttcSec,
            0.0,
        )
        val flat = listOf(0.1, 0.104, 0.098, 0.102, 0.1).mapIndexed { i, a -> sample(i * 250L, a) }
        assertEquals(Double.POSITIVE_INFINITY, HazardMath.estimateTtc(flat).ttcSec, 0.0)
    }

    @Test
    fun `classifies COCO and future Indian hazard classes from config`() {
        assertEquals(HazardClassGroup.VEHICLE, HazardMath.hazardClassGroup("truck"))
        assertEquals(HazardClassGroup.VEHICLE, HazardMath.hazardClassGroup("auto_rickshaw"))
        assertEquals(HazardClassGroup.ANIMAL, HazardMath.hazardClassGroup("cow"))
        assertEquals(HazardClassGroup.ANIMAL, HazardMath.hazardClassGroup("horse"))
        assertEquals(HazardClassGroup.GROUND, HazardMath.hazardClassGroup("stairs_down"))
        assertEquals(HazardClassGroup.GROUND, HazardMath.hazardClassGroup("pothole"))
        assertNull(HazardMath.hazardClassGroup("person"))
        assertNull(HazardMath.hazardClassGroup("bottle"))
    }

    @Test
    fun `estimates distance from height priors and widens the corridor when close`() {
        val det = project(car(5.0, 0.0))
        assertNotNull(det)
        assertCloseTo(5.0, HazardMath.estimateDistanceM("car", det!!.height / H), 5)
        assertTrue(HazardMath.corridorHalfWidth(1.0) > HazardMath.corridorHalfWidth(10.0))
    }

    // ───────────────────────────── required v2 scenarios ─────────────────────────────

    @Test
    fun `parked car while the user walks toward it gives OBSTACLE, never VEHICLE`() {
        val frames = mutableListOf<Frame>()
        var t = 0L
        while (t <= 3500) {
            frames += Frame(t, listOf(car(6 - (1.4 * t) / 1000, 0.0)))
            t += frameMs
        }
        val walking = runEngine(frames, StaticEgoMotion(WalkingState.WALKING, 1.4))
        assertTrue(walking.decisions.isNotEmpty())
        for (d in walking.decisions) {
            assertEquals(HazardKind.OBSTACLE, d.assessment.kind)
            assertEquals(HazardTier.CAUTION, d.assessment.tier)
        }
        val first = walking.decisions.first()
        assertTrue(first.assessment.distanceM < 2)
        val text = AlertText.compose(first.assessment, "en-IN")
        assertTrue(text, Regex("^Car ahead, \\d steps?\\.$").matches(text))
        assertFalse(text, text.contains("approach", ignoreCase = true))
        val hi = AlertText.compose(first.assessment, "hi-IN")
        assertTrue(hi, Regex("^Gaadi saamne, \\w+ kadam\\.$").matches(hi))

        // Without the IMU the same clip looks like an approaching vehicle: the gate matters.
        val unknown = runEngine(frames, StaticEgoMotion(WalkingState.UNKNOWN))
        assertTrue(unknown.decisions.any { it.assessment.kind == HazardKind.VEHICLE })
    }

    @Test
    fun `plus-minus 8 percent box jitter on a parked car gives no alert`() {
        val rand = seededRandom(3)
        val randomJitter = mutableListOf<Frame>()
        val alternating = mutableListOf<Frame>()
        for (i in 0 until 160) {
            val t = i * frameMs
            val k = sqrt(1 + (rand() * 2 - 1) * 0.08)
            randomJitter += Frame(t, listOf(car(3.0, 0.0, scale = k)))
            // Worst case: −8 %, −8 %, +8 %, +8 % … ramps inside the fit window.
            val a = sqrt(if (i % 4 < 2) 0.92 else 1.08)
            alternating += Frame(t, listOf(car(3.0, 0.0, scale = a)))
        }
        assertEquals(0, runEngine(randomJitter, StaticEgoMotion(WalkingState.STILL)).decisions.size)
        assertEquals(0, runEngine(randomJitter, StaticEgoMotion(WalkingState.UNKNOWN)).decisions.size)
        assertEquals(0, runEngine(alternating, StaticEgoMotion(WalkingState.UNKNOWN)).decisions.size)
    }

    @Test
    fun `distant vehicle closing with TTC 1_8 s gives DANGER`() {
        // Car 30 m away at 10 m/s: true TTC at t is (30 − 10·t) / 10.
        val frames = mutableListOf<Frame>()
        var t = 0L
        while (t <= 1200) {
            frames += Frame(t, listOf(car(30 - (10.0 * t) / 1000, 0.0)))
            t += 200
        }
        val run = runEngine(frames)
        val last = run.records.last().first()
        val a = run.engine.getAssessment(last.trackId)
        assertCloseTo(1.8, a?.ttcSec, 3)
        assertEquals(HazardTier.DANGER, a?.tier)
        assertEquals(HazardKind.VEHICLE, a?.kind)
        assertEquals(HazardTier.DANGER, run.decisions.last().assessment.tier)
        // The car is still tiny (< 2 % of the frame): area-rate rules would have missed it.
        assertTrue(last.bbox.areaRatio < 0.02)
    }

    // ───────────────────────────── call-out system with the engine ─────────────────────────────

    private class Call(val text: String, val tier: HazardTier, val pan: Double)

    private class Harness(language: String) {
        val tracker = SpatialTracker()
        val calls = mutableListOf<Call>()
        val callout = HazardCallout(HazardEngine(), { language }) { alert ->
            calls += Call(alert.text, alert.tier, alert.pan)
        }

        fun frame(dets: List<RawDetection>, t: Long): List<TrackedRecord> {
            val records = tracker.ingestFrame(dets, W, H, t)
            callout.onFrame(records, t)
            return records
        }
    }

    @Test
    fun `label flip on the same track keeps one track ID and never re-fires`() {
        val h = Harness("en-IN")
        val ids = HashSet<String>()
        var i = 0
        var t = 0L
        while (t <= 2400) {
            val det = project(car(25 - (9.0 * t) / 1000, 0.0))
            if (det != null) {
                val flipped = det.copy(label = if (i % 2 == 0) "car" else "truck") // COCO-SSD flicker every frame
                for (r in h.frame(listOf(flipped), t)) ids += r.trackId
            }
            i++
            t += 200
        }
        assertEquals(1, ids.size)
        assertEquals(1, h.calls.count { it.tier == HazardTier.DANGER })
        assertTrue(h.calls.size <= 2) // at most CAUTION → DANGER escalation
    }

    @Test
    fun `lateral crossing from the left gives DANGER, panned left`() {
        val h = Harness("en-IN")
        var t = 0L
        while (t <= 2000) {
            val det = project(WorldObject("motorcycle", 5.0, -3.2 + (3.0 * t) / 1000, widthM = 1.9, heightM = 1.2))
            h.frame(listOfNotNull(det), t)
            t += frameMs
        }
        assertEquals(1, h.calls.size)
        assertEquals(HazardTier.DANGER, h.calls[0].tier)
        assertTrue(h.calls[0].pan < 0)
        assertEquals("Stop! Bike from left!", h.calls[0].text)
    }

    @Test
    fun `a higher-severity different track may pre-empt a CAUTION cooldown`() {
        val h = Harness("hi-IN")
        var t = 0L
        while (t <= 2600) {
            val slow = project(car(12 - (2.5 * t) / 1000, 0.2))
            val crossing = if (t >= 1400) {
                project(WorldObject("motorcycle", 4.0, 3 - (4.0 * (t - 1400)) / 1000, widthM = 1.9, heightM = 1.2))
            } else {
                null
            }
            h.frame(listOfNotNull(slow, crossing), t)
            t += 200
        }
        assertEquals(HazardTier.CAUTION, h.calls.firstOrNull()?.tier)
        val danger = h.calls.firstOrNull { it.tier == HazardTier.DANGER }
        assertEquals("Ruko! Daayein se bike!", danger?.text)
        assertTrue((danger?.pan ?: 0.0) > 0)
        assertEquals(1, h.calls.count { it.text.contains("gaadi") }) // car never re-fires
    }

    // ───────────────────────────── Android-only extras ─────────────────────────────

    @Test
    fun `mulberry32 matches the JavaScript reference values`() {
        // Reference: the first outputs of mulberry32(3) with JavaScript semantics (Math.imul,
        // >>> 0), so the jitter scenario sees the same boxes on both platforms.
        val rand = seededRandom(3)
        assertEquals(0.7202267837710679, rand(), 1e-15)
        assertEquals(0.03866216051392257, rand(), 1e-15)
        assertEquals(0.4561921926215291, rand(), 1e-15)
    }

    @Test
    fun `alert phrasing covers drop-offs, Gujarati and other languages`() {
        assertEquals(
            "Ruko! Saamne seedhi!",
            AlertText.compose(HazardTier.DANGER, HazardKind.GROUND, "stairs_down", HazardDirection.AHEAD, 2, HazardReason.DROP_OFF, "hi-IN"),
        )
        assertEquals(
            "Stop! Kerb on left!",
            AlertText.compose(HazardTier.DANGER, HazardKind.GROUND, "kerb_drop", HazardDirection.LEFT, 1, HazardReason.DROP_OFF, "en-IN"),
        )
        assertEquals(
            "Ubha raho! Daabi thi auto!",
            AlertText.compose(HazardTier.DANGER, HazardKind.VEHICLE, "auto_rickshaw", HazardDirection.LEFT, 5, HazardReason.LATERAL, "gu-IN"),
        )
        assertEquals(
            "Khamba saamne, teen kadam.",
            AlertText.compose(HazardTier.CAUTION, HazardKind.OBSTACLE, "pole", HazardDirection.AHEAD, 3, HazardReason.OBSTACLE, "hi-IN"),
        )
        assertEquals(
            "Careful! Bus ahead.",
            AlertText.compose(HazardTier.CAUTION, HazardKind.VEHICLE, "bus", HazardDirection.AHEAD, 9, HazardReason.APPROACH, "en-IN"),
        )
        // Languages the web engine does not phrase fall back to Romanized Hindi.
        assertEquals("hi-IN", AlertText.alertLanguage("ta-IN"))
    }
}
