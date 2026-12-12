package `in`.drishtivani.app.settings

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class EmergencyContactsCodecTest {
    @Test
    fun roundTrip() {
        val contacts = listOf(EmergencyContact("Maa", "+91 98765-43210"), EmergencyContact("Bhai\tX", "09876543210"))
        val decoded = EmergencyContactsCodec.decode(EmergencyContactsCodec.encode(contacts))
        assertEquals(
            listOf(EmergencyContact("Maa", "+919876543210"), EmergencyContact("Bhai X", "09876543210")),
            decoded,
        )
    }

    @Test
    fun decodeSkipsGarbage() {
        assertEquals(emptyList<EmergencyContact>(), EmergencyContactsCodec.decode(null))
        assertEquals(1, EmergencyContactsCodec.decode("bad line\nA\t12345\nB\t1").size)
    }

    @Test
    fun addReplacesSameNumberAndCapsAtFive() {
        var list = emptyList<EmergencyContact>()
        for (i in 1..5) list = EmergencyContactsCodec.add(list, EmergencyContact("C$i", "98765000$i"))!!
        assertNull(EmergencyContactsCodec.add(list, EmergencyContact("C6", "9876500006")))
        val replaced = EmergencyContactsCodec.add(list, EmergencyContact("New", "98765 0003"))!!
        assertEquals(5, replaced.size)
        assertEquals("New", replaced.last().name)
    }

    @Test
    fun blankNameFallsBackToNumberAndBadNumberIsRejected() {
        assertEquals("112", EmergencyContactsCodec.add(emptyList(), EmergencyContact(" ", "112"))!!.single().name)
        assertNull(EmergencyContactsCodec.add(emptyList(), EmergencyContact("x", "ab")))
    }
}
