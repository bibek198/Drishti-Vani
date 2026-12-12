package `in`.drishtivani.app.sos

import java.util.Locale

/** A location fix reduced to what the SMS needs (keeps this file free of android.*). */
data class GeoFix(val latitude: Double, val longitude: Double, val accuracyMeters: Float?, val ageMs: Long)

/**
 * Builds the emergency SMS. Plain ASCII on purpose: a Unicode (Devanagari) SMS drops to 70
 * characters per part and some feature phones show it as boxes; ASCII fits in one 160-char part
 * so it arrives quickly even on a weak 2G signal.
 */
object SosMessage {
    fun mapsLink(fix: GeoFix): String =
        String.format(Locale.ROOT, "https://maps.google.com/?q=%.6f,%.6f", fix.latitude, fix.longitude)

    fun build(fix: GeoFix?, userName: String? = null): String {
        val who = userName?.takeIf { it.isNotBlank() }?.let { "${it.trim()} needs help" } ?: "I need help"
        if (fix == null) return "SOS from Drishti-Vani: $who. Location not available. Please call me."
        val accuracy = fix.accuracyMeters?.let { " (+/-${it.toInt()} m)" } ?: ""
        val age = if (fix.ageMs > 2 * 60_000) " ${fix.ageMs / 60_000} min old" else ""
        return "SOS from Drishti-Vani: $who. My location$accuracy$age: ${mapsLink(fix)} Please call me."
    }
}
