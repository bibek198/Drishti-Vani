package `in`.drishtivani.app.ask

import `in`.drishtivani.app.sos.SosConfirmGate
import `in`.drishtivani.app.sos.SosDecision
import `in`.drishtivani.app.triggers.VirtualTime
import `in`.drishtivani.app.triggers.VolumeKey
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AutoSubmitAndSosGateTest {
    @Test
    fun `submits 1_2 s after the last edit, once`() {
        val time = VirtualTime()
        val submitted = mutableListOf<String>()
        val d = AutoSubmitDebouncer(time) { submitted += it }
        d.onTextChanged("saamne")
        time.advance(800)
        d.onTextChanged("saamne kya hai ")
        time.advance(1199)
        assertTrue(submitted.isEmpty())
        time.advance(1)
        assertEquals(listOf("saamne kya hai"), submitted)
        d.onTextChanged("saamne kya hai bhai")
        time.advance(5000)
        assertEquals(1, submitted.size)
    }

    @Test
    fun `blank text never submits`() {
        val time = VirtualTime()
        val submitted = mutableListOf<String>()
        val d = AutoSubmitDebouncer(time) { submitted += it }
        d.onTextChanged("abc")
        d.onTextChanged("   ")
        time.advance(5000)
        assertTrue(submitted.isEmpty())
        assertFalse(d.hasSubmitted)
    }

    @Test
    fun `sos gate - volume up calls, volume down cancels, silence times out`() {
        val time = VirtualTime()
        val gate = SosConfirmGate(time)
        val decisions = mutableListOf<SosDecision>()

        assertFalse(gate.onVolumeKey(VolumeKey.UP)) // not open: ordinary volume key
        gate.open { decisions += it }
        time.advance(9000)
        assertTrue(gate.onVolumeKey(VolumeKey.UP))
        gate.open { decisions += it }
        assertTrue(gate.onVolumeKey(VolumeKey.DOWN))
        gate.open { decisions += it }
        time.advance(10_000)
        assertFalse(gate.isOpen)
        assertEquals(listOf(SosDecision.CALL, SosDecision.CANCELLED, SosDecision.TIMED_OUT), decisions)
    }
}
