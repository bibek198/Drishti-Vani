package `in`.drishtivani.app.speech

import `in`.drishtivani.app.triggers.VirtualTime
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class AudioArbiterTest {
    private class FakeOutput : SpeechOutput {
        val log = mutableListOf<String>()
        var lastId: String? = null
        override fun speak(id: String, utterance: Utterance) {
            lastId = id
            log += "speak ${utterance.priority}:${utterance.text}"
        }

        override fun stop() {
            log += "stop"
        }
    }

    private lateinit var time: VirtualTime
    private lateinit var out: FakeOutput
    private lateinit var arbiter: AudioArbiter

    private fun u(text: String, p: Priority) = Utterance(text, p, "hi-IN")

    private fun finishCurrent() = arbiter.onDone(out.lastId!!)

    @Before
    fun setUp() {
        time = VirtualTime()
        out = FakeOutput()
        arbiter = AudioArbiter(time, out)
    }

    @Test
    fun speaksImmediatelyWhenIdle() {
        assertTrue(arbiter.submit(u("hello", Priority.INFO)))
        assertEquals(listOf("speak INFO:hello"), out.log)
    }

    @Test
    fun dangerPreemptsAnswer() {
        arbiter.submit(u("answer", Priority.ANSWER))
        arbiter.submit(u("Ruko! Auto!", Priority.DANGER))
        assertEquals(listOf("speak ANSWER:answer", "stop", "speak DANGER:Ruko! Auto!"), out.log)
        assertEquals(Priority.DANGER, arbiter.currentPriority)
    }

    @Test
    fun fullPriorityOrderIsDangerCautionAnswerInfo() {
        assertTrue(Priority.DANGER.outranks(Priority.CAUTION))
        assertTrue(Priority.CAUTION.outranks(Priority.ANSWER))
        assertTrue(Priority.ANSWER.outranks(Priority.INFO))
        assertFalse(Priority.INFO.outranks(Priority.INFO))
    }

    @Test
    fun lowerPriorityWaitsAndQueueDrainsByPriority() {
        arbiter.submit(u("danger", Priority.DANGER))
        arbiter.submit(u("info", Priority.INFO))
        arbiter.submit(u("answer", Priority.ANSWER))
        arbiter.submit(u("caution", Priority.CAUTION))
        finishCurrent()
        finishCurrent()
        finishCurrent()
        assertEquals(
            listOf("speak DANGER:danger", "speak CAUTION:caution", "speak ANSWER:answer", "speak INFO:info"),
            out.log,
        )
    }

    @Test
    fun equalPriorityDoesNotInterrupt() {
        arbiter.submit(u("first", Priority.ANSWER))
        arbiter.submit(u("second", Priority.ANSWER))
        assertEquals(listOf("speak ANSWER:first"), out.log)
        finishCurrent()
        assertEquals("speak ANSWER:second", out.log.last())
    }

    @Test
    fun staleQueuedAlertIsDroppedNotSpokenLate() {
        arbiter.submit(u("long answer", Priority.ANSWER))
        arbiter.submit(u("old caution", Priority.CAUTION)) // pre-empts
        arbiter.submit(u("queued caution", Priority.CAUTION))
        time.advance(5_000)
        finishCurrent()
        assertEquals(listOf("speak ANSWER:long answer", "stop", "speak CAUTION:old caution"), out.log)
        assertNull(arbiter.currentPriority)
    }

    @Test
    fun duplicatesAreIgnored() {
        arbiter.submit(u("pole ahead", Priority.CAUTION))
        assertFalse(arbiter.submit(u("pole ahead", Priority.CAUTION)))
        assertEquals(0, arbiter.queuedCount)
    }

    @Test
    fun staleCompletionFromStoppedUtteranceIsIgnored() {
        arbiter.submit(u("answer", Priority.ANSWER))
        val answerId = out.lastId!!
        arbiter.submit(u("danger", Priority.DANGER))
        arbiter.submit(u("info", Priority.INFO))
        arbiter.onDone(answerId) // TTS reports the interrupted answer as stopped
        assertEquals(Priority.DANGER, arbiter.currentPriority)
        assertEquals(1, arbiter.queuedCount)
    }

    @Test
    fun micOpenSilencesEverythingButDanger() {
        arbiter.submit(u("answer", Priority.ANSWER))
        arbiter.setMicOpen(true)
        assertEquals("stop", out.log.last())
        arbiter.submit(u("info", Priority.INFO))
        assertEquals(listOf("speak ANSWER:answer", "stop"), out.log)
        arbiter.submit(u("danger", Priority.DANGER))
        assertEquals("speak DANGER:danger", out.log.last())
        finishCurrent()
        arbiter.setMicOpen(false)
        assertEquals("speak INFO:info", out.log.last())
    }

    @Test
    fun repeatLastReplaysTheLastAnswer() {
        assertFalse(arbiter.repeatLast())
        arbiter.submit(u("Saamne kursi hai", Priority.ANSWER))
        finishCurrent()
        arbiter.submit(u("some info", Priority.INFO))
        finishCurrent()
        assertTrue(arbiter.repeatLast())
        assertEquals("speak ANSWER:Saamne kursi hai", out.log.last())
    }

    @Test
    fun fullQueueEvictsWeakestOnlyForStrongerEntries() {
        val small = AudioArbiter(time, out, maxQueue = 2)
        small.submit(u("playing", Priority.DANGER))
        assertTrue(small.submit(u("i1", Priority.INFO)))
        assertTrue(small.submit(u("i2", Priority.INFO)))
        assertFalse(small.submit(u("i3", Priority.INFO)))
        assertTrue(small.submit(u("c1", Priority.CAUTION)))
        assertEquals(2, small.queuedCount)
    }

    @Test
    fun stopAllClearsQueueButKeepsLastAnswer() {
        arbiter.submit(u("answer", Priority.ANSWER))
        arbiter.submit(u("info", Priority.INFO))
        arbiter.stopAll()
        assertEquals(0, arbiter.queuedCount)
        assertNull(arbiter.currentPriority)
        assertEquals("answer", arbiter.lastAnswer?.text)
    }

    @Test
    fun blankTextIsRejected() {
        assertFalse(arbiter.submit(u("  ", Priority.ANSWER)))
        assertTrue(out.log.isEmpty())
    }

    @Test
    fun onEndReportsFinishedPreemptedAndRejected() {
        val ends = mutableListOf<String>()
        arbiter.submit(u("answer", Priority.ANSWER)) { ends += "answer:$it" }
        arbiter.submit(u("danger", Priority.DANGER)) { ends += "danger:$it" }
        arbiter.submit(u("danger", Priority.DANGER)) { ends += "dup:$it" }
        finishCurrent()
        assertEquals(listOf("answer:false", "dup:false", "danger:true"), ends)
    }

    @Test
    fun onEndFiresForExpiredAndClearedEntries() {
        val ends = mutableListOf<String>()
        arbiter.submit(u("playing", Priority.DANGER))
        arbiter.submit(u("caution", Priority.CAUTION)) { ends += "caution:$it" }
        arbiter.submit(u("info", Priority.INFO)) { ends += "info:$it" }
        time.advance(5_000)
        finishCurrent() // caution is stale (3 s TTL); info is still fresh and plays
        assertEquals(listOf("caution:false"), ends)
        arbiter.stopAll()
        assertEquals(listOf("caution:false", "info:false"), ends)
    }

    @Test
    fun onEndMayChainTheNextPrompt() {
        // The SOS flow speaks a question, then (on end) another prompt: re-entry must be safe.
        arbiter.submit(u("Madad ka message bhej diya", Priority.DANGER)) {
            arbiter.submit(u("112 call karun?", Priority.DANGER))
        }
        finishCurrent()
        assertEquals("speak DANGER:112 call karun?", out.log.last())
        assertEquals(Priority.DANGER, arbiter.currentPriority)
    }

    @Test
    fun preemptCallbackThatSubmitsDoesNotCorruptState() {
        arbiter.submit(u("answer", Priority.ANSWER)) { arbiter.submit(u("info after", Priority.INFO)) }
        arbiter.submit(u("danger", Priority.DANGER))
        assertEquals(Priority.DANGER, arbiter.currentPriority)
        assertEquals(1, arbiter.queuedCount)
        finishCurrent()
        assertEquals("speak INFO:info after", out.log.last())
    }

    @Test
    fun bargeInStopsAnAnswerButNeverDanger() {
        arbiter.submit(u("answer", Priority.ANSWER))
        arbiter.bargeIn()
        assertNull(arbiter.currentPriority)
        // The Ask cue still plays (the mic is not held open by barge-in).
        assertTrue(arbiter.submit(u("Boliye", Priority.INFO)))
        assertEquals(listOf("speak ANSWER:answer", "stop", "speak INFO:Boliye"), out.log)

        arbiter.submit(u("Ruko! Auto!", Priority.DANGER))
        arbiter.bargeIn()
        assertEquals(Priority.DANGER, arbiter.currentPriority)
    }
}
