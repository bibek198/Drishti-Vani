package `in`.drishtivani.app.sos

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SosMessageTest {
    private val fix = GeoFix(23.0225, 72.5714, 12.7f, 5_000)

    @Test
    fun mapsLinkUsesSixDecimalsAndDotSeparator() {
        assertEquals("https://maps.google.com/?q=23.022500,72.571400", SosMessage.mapsLink(fix))
    }

    @Test
    fun messageWithFixContainsLinkAndAccuracy() {
        val msg = SosMessage.build(fix, "Ravi")
        assertTrue(msg, msg.startsWith("SOS from Drishti-Vani: Ravi needs help."))
        assertTrue(msg, msg.contains("(+/-12 m)"))
        assertTrue(msg, msg.contains(SosMessage.mapsLink(fix)))
    }

    @Test
    fun messageFitsInOneAsciiSmsPart() {
        val msg = SosMessage.build(fix.copy(latitude = -23.123456, longitude = -172.123456, ageMs = 30 * 60_000))
        assertTrue("length ${msg.length}", msg.length <= 160)
        assertTrue(msg.all { it.code < 128 })
    }

    @Test
    fun oldFixIsLabelledWithItsAge() {
        assertTrue(SosMessage.build(fix.copy(ageMs = 7 * 60_000)).contains("7 min old"))
    }

    @Test
    fun missingFixStillSendsAHelpMessage() {
        assertEquals(
            "SOS from Drishti-Vani: I need help. Location not available. Please call me.",
            SosMessage.build(null),
        )
    }
}
