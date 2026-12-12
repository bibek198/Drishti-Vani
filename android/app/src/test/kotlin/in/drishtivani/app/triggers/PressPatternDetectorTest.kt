package `in`.drishtivani.app.triggers

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class PressPatternDetectorTest {
    private lateinit var time: VirtualTime
    private lateinit var events: MutableList<String>
    private lateinit var detector: PressPatternDetector

    @Before
    fun setUp() {
        time = VirtualTime()
        events = mutableListOf()
        detector = PressPatternDetector(time, time, object : PressPatternDetector.Listener {
            override fun onTrigger(action: TriggerAction) {
                events += action.name
            }

            override fun onPassThrough(key: VolumeKey, presses: Int) {
                events += "PASS ${key.name} x$presses"
            }
        })
    }

    /** Press, hold for [holdMs], release, then wait [gapMs]. */
    private fun tap(key: VolumeKey, holdMs: Long = 80, gapMs: Long = 150) {
        detector.onKeyDown(key)
        time.advance(holdMs)
        detector.onKeyUp(key)
        time.advance(gapMs)
    }

    @Test
    fun tripleVolumeDownWithinWindowAsks() {
        tap(VolumeKey.DOWN)
        tap(VolumeKey.DOWN)
        tap(VolumeKey.DOWN)
        time.advance(5000)
        assertEquals(listOf("ASK"), events)
    }

    @Test
    fun askFiresOnThirdPressNotOnRelease() {
        tap(VolumeKey.DOWN)
        tap(VolumeKey.DOWN)
        detector.onKeyDown(VolumeKey.DOWN)
        assertEquals(listOf("ASK"), events)
    }

    @Test
    fun tripleVolumeUpRepeatsLast() {
        repeat(3) { tap(VolumeKey.UP) }
        time.advance(5000)
        assertEquals(listOf("REPEAT_LAST"), events)
    }

    @Test
    fun thirdPressExactlyAtWindowEdgeStillCounts() {
        detector.onKeyDown(VolumeKey.DOWN); time.advance(50); detector.onKeyUp(VolumeKey.DOWN)
        time.advance(550)
        detector.onKeyDown(VolumeKey.DOWN); time.advance(50); detector.onKeyUp(VolumeKey.DOWN)
        time.advance(549)
        detector.onKeyDown(VolumeKey.DOWN) // t = 1199
        assertEquals(listOf("ASK"), events)
    }

    @Test
    fun threePressesSpreadBeyondWindowAreOrdinaryVolumeChanges() {
        tap(VolumeKey.DOWN, gapMs = 600)
        tap(VolumeKey.DOWN, gapMs = 600) // window (1200 ms) closes here
        tap(VolumeKey.DOWN)
        time.advance(5000)
        assertEquals(listOf("PASS DOWN x2", "PASS DOWN x1"), events)
    }

    @Test
    fun singlePressPassesThroughOnlyAfterWindow() {
        tap(VolumeKey.UP)
        assertTrue(events.isEmpty())
        time.advance(1200)
        assertEquals(listOf("PASS UP x1"), events)
    }

    @Test
    fun doublePressPassesThroughAsTwoSteps() {
        tap(VolumeKey.DOWN)
        tap(VolumeKey.DOWN)
        time.advance(2000)
        assertEquals(listOf("PASS DOWN x2"), events)
    }

    @Test
    fun patternPressesAreConsumedAndNeverPassedThrough() {
        val consumed = mutableListOf<Boolean>()
        repeat(3) {
            consumed += detector.onKeyDown(VolumeKey.DOWN)
            time.advance(60)
            consumed += detector.onKeyUp(VolumeKey.DOWN)
            time.advance(120)
        }
        time.advance(5000)
        assertTrue(consumed.all { it })
        assertEquals(listOf("ASK"), events)
    }

    @Test
    fun holdVolumeDownThreeSecondsSendsSos() {
        detector.onKeyDown(VolumeKey.DOWN)
        time.advance(2999)
        assertTrue(events.isEmpty())
        time.advance(1)
        assertEquals(listOf("SOS"), events)
        time.advance(4000)
        detector.onKeyUp(VolumeKey.DOWN)
        time.advance(4000)
        assertEquals("release after SOS must not pass through", listOf("SOS"), events)
    }

    @Test
    fun shortHoldIsOneOrdinaryPressReportedOnRelease() {
        detector.onKeyDown(VolumeKey.DOWN)
        time.advance(2000) // window closed while held: wait for release
        assertTrue(events.isEmpty())
        detector.onKeyUp(VolumeKey.DOWN)
        assertEquals(listOf("PASS DOWN x1"), events)
        time.advance(5000)
        assertEquals(listOf("PASS DOWN x1"), events)
    }

    @Test
    fun holdingVolumeUpNeverSendsSos() {
        detector.onKeyDown(VolumeKey.UP)
        time.advance(10_000)
        detector.onKeyUp(VolumeKey.UP)
        assertEquals(listOf("PASS UP x1"), events)
    }

    @Test
    fun autorepeatDownsWhileHeldAreIgnored() {
        detector.onKeyDown(VolumeKey.DOWN)
        repeat(20) {
            time.advance(50)
            assertTrue(detector.onKeyDown(VolumeKey.DOWN))
        }
        time.advance(2000)
        assertEquals(listOf("SOS"), events)
    }

    @Test
    fun holdOnSecondPressOfSequenceStillSendsSos() {
        tap(VolumeKey.DOWN)
        detector.onKeyDown(VolumeKey.DOWN)
        time.advance(3000)
        detector.onKeyUp(VolumeKey.DOWN)
        time.advance(3000)
        assertEquals(listOf("SOS"), events)
    }

    @Test
    fun holdingThirdPressAfterAskDoesNotAlsoSendSos() {
        tap(VolumeKey.DOWN)
        tap(VolumeKey.DOWN)
        detector.onKeyDown(VolumeKey.DOWN)
        time.advance(5000)
        detector.onKeyUp(VolumeKey.DOWN)
        assertEquals(listOf("ASK"), events)
    }

    @Test
    fun chordIsNeverActedOnAndNotConsumed() {
        assertTrue(detector.onKeyDown(VolumeKey.DOWN))
        time.advance(100)
        assertFalse(detector.onKeyDown(VolumeKey.UP))
        assertTrue(detector.isChordActive)
        time.advance(5000) // TalkBack shortcut hold: no SOS even though vol-down is held > 3 s
        assertFalse(detector.onKeyUp(VolumeKey.UP))
        assertFalse(detector.onKeyUp(VolumeKey.DOWN))
        time.advance(5000)
        assertTrue(events.isEmpty())
        assertFalse(detector.isChordActive)
    }

    @Test
    fun chordStartedWithVolumeUpIsIgnored() {
        detector.onKeyDown(VolumeKey.UP)
        detector.onKeyDown(VolumeKey.DOWN)
        time.advance(4000)
        detector.onKeyUp(VolumeKey.DOWN)
        detector.onKeyUp(VolumeKey.UP)
        time.advance(4000)
        assertTrue(events.isEmpty())
    }

    @Test
    fun chordDiscardsBufferedPressesInsteadOfCompletingPattern() {
        tap(VolumeKey.DOWN)
        tap(VolumeKey.DOWN)
        detector.onKeyDown(VolumeKey.UP)
        detector.onKeyDown(VolumeKey.DOWN) // chord
        detector.onKeyUp(VolumeKey.DOWN)
        detector.onKeyUp(VolumeKey.UP)
        time.advance(5000)
        assertTrue(events.isEmpty())
    }

    @Test
    fun chordCancelsAnSosHoldInProgress() {
        detector.onKeyDown(VolumeKey.DOWN)
        time.advance(2500)
        detector.onKeyDown(VolumeKey.UP)
        time.advance(1000)
        assertTrue(events.isEmpty())
    }

    @Test
    fun detectorWorksNormallyAfterChordReleased() {
        detector.onKeyDown(VolumeKey.DOWN)
        detector.onKeyDown(VolumeKey.UP)
        detector.onKeyUp(VolumeKey.DOWN)
        detector.onKeyUp(VolumeKey.UP)
        time.advance(300)
        repeat(3) { tap(VolumeKey.DOWN) }
        assertEquals(listOf("ASK"), events)
    }

    @Test
    fun switchingKeysFlushesPreviousPressesImmediately() {
        tap(VolumeKey.DOWN)
        tap(VolumeKey.DOWN)
        tap(VolumeKey.UP)
        assertEquals(listOf("PASS DOWN x2"), events)
        tap(VolumeKey.UP)
        tap(VolumeKey.UP)
        assertEquals(listOf("PASS DOWN x2", "REPEAT_LAST"), events)
    }

    @Test
    fun mixedKeysNeverFormATriple() {
        tap(VolumeKey.DOWN)
        tap(VolumeKey.UP)
        tap(VolumeKey.DOWN)
        time.advance(3000)
        assertEquals(listOf("PASS DOWN x1", "PASS UP x1", "PASS DOWN x1"), events)
    }

    @Test
    fun sixFastPressesGiveOneAskThenAFreshSequence() {
        repeat(6) { tap(VolumeKey.DOWN, holdMs = 40, gapMs = 60) }
        time.advance(3000)
        assertEquals(listOf("ASK", "ASK"), events)
    }

    @Test
    fun fourPressesGiveAskThenOnePassThrough() {
        repeat(4) { tap(VolumeKey.DOWN) }
        time.advance(3000)
        assertEquals(listOf("ASK", "PASS DOWN x1"), events)
    }

    @Test
    fun lateTimerDoesNotLetStalePressesCountTowardsTriple() {
        // A scheduler that never fires simulates a badly delayed main thread.
        val stuck = Scheduler { _, _ -> Cancellable {} }
        val log = mutableListOf<String>()
        val d = PressPatternDetector(time, stuck, object : PressPatternDetector.Listener {
            override fun onTrigger(action: TriggerAction) { log += action.name }
            override fun onPassThrough(key: VolumeKey, presses: Int) { log += "PASS x$presses" }
        })
        d.onKeyDown(VolumeKey.DOWN); d.onKeyUp(VolumeKey.DOWN)
        time.advance(100)
        d.onKeyDown(VolumeKey.DOWN); d.onKeyUp(VolumeKey.DOWN)
        time.advance(1500)
        d.onKeyDown(VolumeKey.DOWN); d.onKeyUp(VolumeKey.DOWN)
        assertEquals(listOf("PASS x2"), log)
    }

    @Test
    fun strayKeyUpIsHarmless() {
        assertTrue(detector.onKeyUp(VolumeKey.DOWN))
        time.advance(2000)
        assertTrue(events.isEmpty())
    }

    @Test
    fun resetDropsEverythingSilently() {
        tap(VolumeKey.DOWN)
        detector.onKeyDown(VolumeKey.DOWN)
        detector.reset()
        time.advance(5000)
        assertTrue(events.isEmpty())
        assertEquals(0, time.pendingTasks)
    }

    @Test
    fun customConfigIsHonoured() {
        val log = mutableListOf<String>()
        val d = PressPatternDetector(time, time, object : PressPatternDetector.Listener {
            override fun onTrigger(action: TriggerAction) { log += action.name }
            override fun onPassThrough(key: VolumeKey, presses: Int) { log += "PASS" }
        }, PressPatternDetector.Config(windowMs = 800, pressCount = 2, holdMs = 1000))
        d.onKeyDown(VolumeKey.DOWN); d.onKeyUp(VolumeKey.DOWN)
        time.advance(200)
        d.onKeyDown(VolumeKey.DOWN)
        assertEquals(listOf("ASK"), log)
    }

    @Test(expected = IllegalArgumentException::class)
    fun configRejectsSinglePressPattern() {
        PressPatternDetector.Config(pressCount = 1)
    }
}
