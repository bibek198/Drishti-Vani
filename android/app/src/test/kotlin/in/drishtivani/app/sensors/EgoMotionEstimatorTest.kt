package `in`.drishtivani.app.sensors

import `in`.drishtivani.app.hazard.StaticEgoMotion
import `in`.drishtivani.app.hazard.WalkingState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.sin

/** Port of src/engine/sensors/egoMotion.test.ts, plus the step-detector path. */
class EgoMotionEstimatorTest {
    private val g = 9.81
    private val hz = 60

    /** Feeds [seconds] of 60 Hz accelerometer data with vertical bounce at [cadenceHz]. */
    private fun feed(ego: EgoMotionEstimator, seconds: Int, cadenceHz: Double, amplitude: Double = 2.5): Double {
        var t = 0.0
        for (i in 0 until seconds * hz) {
            t = (i * 1000.0) / hz
            val bounce = if (cadenceHz > 0) amplitude * sin(2 * PI * cadenceHz * (t / 1000)) else 0.0
            val noise = 0.05 * sin(i * 1.7)
            ego.ingestAccel(t, 0.2, g + bounce + noise, 0.3)
        }
        return t
    }

    private fun assertClose(expected: Double, actual: Double, digits: Int) {
        val tol = Math.pow(10.0, -digits.toDouble()) / 2
        assertTrue("expected $expected ± $tol, got $actual", abs(expected - actual) < tol)
    }

    @Test
    fun `is UNKNOWN without any sensor data`() {
        val ego = EgoMotionEstimator()
        assertEquals(WalkingState.UNKNOWN, ego.walkingStateAt(0.0))
        assertEquals(0.0, ego.speedMpsAt(0.0), 0.0)
    }

    @Test
    fun `detects walking and estimates speed as cadence times 0_7 m`() {
        val ego = EgoMotionEstimator()
        val end = feed(ego, 6, 1.8)
        assertEquals(WalkingState.WALKING, ego.walkingStateAt(end))
        assertClose(1.8, ego.cadenceHzAt(end), 1)
        assertClose(1.8 * 0.7, ego.speedMpsAt(end), 1)
    }

    @Test
    fun `reports STILL for a phone that is not bouncing, and UNKNOWN once the stream stops`() {
        val ego = EgoMotionEstimator()
        val end = feed(ego, 4, 0.0)
        assertEquals(WalkingState.STILL, ego.walkingStateAt(end))
        assertEquals(0.0, ego.speedMpsAt(end), 0.0)
        assertEquals(WalkingState.UNKNOWN, ego.walkingStateAt(end + 5000))
    }

    @Test
    fun `drops back to STILL shortly after the user stops walking`() {
        val ego = EgoMotionEstimator()
        feed(ego, 4, 2.0)
        for (i in 0 until 2 * hz) ego.ingestAccel(4000 + (i * 1000.0) / hz, 0.2, g, 0.3)
        assertEquals(WalkingState.STILL, ego.walkingStateAt(6000.0))
    }

    @Test
    fun `StaticEgoMotion reports speed only while WALKING`() {
        assertEquals(1.2, StaticEgoMotion(WalkingState.WALKING, 1.2).getSpeedMps(0), 0.0)
        assertEquals(0.0, StaticEgoMotion(WalkingState.STILL, 1.2).getSpeedMps(0), 0.0)
    }

    @Test
    fun `hardware step events give WALKING without accelerometer samples`() {
        val ego = EgoMotionEstimator()
        ego.stepSensorActive = true
        assertEquals(WalkingState.STILL, ego.walkingStateAt(0.0))
        var t = 0.0
        repeat(6) {
            ego.ingestStep(t)
            t += 500.0
        }
        val now = t - 400
        assertEquals(WalkingState.WALKING, ego.walkingStateAt(now))
        assertClose(2.0 * 0.7, ego.speedMpsAt(now), 3)
        assertEquals(WalkingState.STILL, ego.walkingStateAt(now + 2000))
    }
}
