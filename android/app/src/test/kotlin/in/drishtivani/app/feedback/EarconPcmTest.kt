package `in`.drishtivani.app.feedback

import `in`.drishtivani.app.hazard.HazardTier
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

class EarconPcmTest {
    private fun energy(pcm: ShortArray, channel: Int): Double =
        pcm.filterIndexed { i, _ -> i % 2 == channel }.sumOf { abs(it.toDouble()) }

    @Test
    fun dangerIsTwoPulsesAndLongerThanCaution() {
        val danger = EarconPcm.render(HazardTier.DANGER, 0.0)
        val caution = EarconPcm.render(HazardTier.CAUTION, 0.0)
        val expectedDangerFrames = EarconPcm.SAMPLE_RATE * (2 * 120 + 80) / 1000
        assertEquals(expectedDangerFrames * 2, danger.size)
        assertTrue(danger.size > caution.size)
    }

    @Test
    fun panMovesEnergyToTheHazardSide() {
        val left = EarconPcm.render(HazardTier.DANGER, -1.0)
        assertTrue(energy(left, 0) > 100 * (energy(left, 1) + 1))
        val right = EarconPcm.render(HazardTier.DANGER, 1.0)
        assertTrue(energy(right, 1) > 100 * (energy(right, 0) + 1))
        val (l, r) = EarconPcm.panGains(0.0)
        assertEquals(l, r, 1e-9)
        assertEquals(1.0, l * l + r * r, 1e-9) // equal power
    }

    @Test
    fun nonFinitePanIsCentred() {
        val (l, r) = EarconPcm.panGains(Double.NaN)
        assertEquals(l, r, 1e-9)
    }
}
