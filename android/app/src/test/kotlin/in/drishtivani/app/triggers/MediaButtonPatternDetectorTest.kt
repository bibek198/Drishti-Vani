package `in`.drishtivani.app.triggers

import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test

class MediaButtonPatternDetectorTest {
    private lateinit var time: VirtualTime
    private lateinit var events: MutableList<String>
    private lateinit var detector: MediaButtonPatternDetector

    @Before
    fun setUp() {
        time = VirtualTime()
        events = mutableListOf()
        detector = MediaButtonPatternDetector(time, time, { events += "ASK" }, { events += "SINGLE" })
    }

    @Test
    fun doublePressAsksImmediately() {
        detector.onPress()
        time.advance(250)
        detector.onPress()
        assertEquals(listOf("ASK"), events)
        time.advance(1000)
        assertEquals(listOf("ASK"), events)
    }

    @Test
    fun singlePressReportedAfterWindow() {
        detector.onPress()
        time.advance(599)
        assertEquals(emptyList<String>(), events)
        time.advance(1)
        assertEquals(listOf("SINGLE"), events)
    }

    @Test
    fun slowPressesAreTwoSingles() {
        detector.onPress()
        time.advance(700)
        detector.onPress()
        time.advance(700)
        assertEquals(listOf("SINGLE", "SINGLE"), events)
    }

    @Test
    fun tripleTapIsStillOneAsk() {
        repeat(3) { detector.onPress(); time.advance(150) }
        time.advance(1000)
        assertEquals(listOf("ASK"), events)
    }
}
