package `in`.drishtivani.app.triggers

import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test

class VolumeKeyAdapterTest {
    private lateinit var time: VirtualTime
    private lateinit var events: MutableList<String>
    private lateinit var adapter: VolumeKeyAdapter

    @Before
    fun setUp() {
        time = VirtualTime()
        events = mutableListOf()
        val detector = PressPatternDetector(time, time, object : PressPatternDetector.Listener {
            override fun onTrigger(action: TriggerAction) { events += action.name }
            override fun onPassThrough(key: VolumeKey, presses: Int) { events += "PASS ${key.name} x$presses" }
        })
        adapter = VolumeKeyAdapter(detector)
    }

    private fun press(direction: Int) {
        adapter.onAdjustVolume(direction)
        time.advance(70)
        adapter.onAdjustVolume(0)
        time.advance(150)
    }

    @Test
    fun lowerLowerLowerAsks() {
        repeat(3) { press(-1) }
        assertEquals(listOf("ASK"), events)
    }

    @Test
    fun raiseThreeTimesRepeats() {
        repeat(3) { press(1) }
        assertEquals(listOf("REPEAT_LAST"), events)
    }

    @Test
    fun autorepeatWhileHeldBecomesAHoldAndSendsSos() {
        adapter.onAdjustVolume(-1)
        time.advance(500)
        repeat(60) { adapter.onAdjustVolume(-1); time.advance(50) }
        assertEquals(listOf("SOS"), events)
        adapter.onAdjustVolume(0)
        time.advance(3000)
        assertEquals(listOf("SOS"), events)
    }

    @Test
    fun chordThenReleaseIsIgnored() {
        adapter.onAdjustVolume(-1)
        adapter.onAdjustVolume(1)
        time.advance(4000)
        adapter.onAdjustVolume(0)
        adapter.onAdjustVolume(0)
        time.advance(3000)
        assertEquals(emptyList<String>(), events)
    }

    @Test
    fun singleRaisePassesThrough() {
        press(1)
        time.advance(1500)
        assertEquals(listOf("PASS UP x1"), events)
    }
}
