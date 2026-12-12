package `in`.drishtivani.app.settings

data class EmergencyContact(val name: String, val number: String)

/**
 * Stores contacts as one "name<TAB>number" line each, so SharedPreferences needs no JSON
 * library (org.json is not available in JVM unit tests).
 */
object EmergencyContactsCodec {
    const val MAX_CONTACTS = 5

    fun encode(contacts: List<EmergencyContact>): String =
        contacts.joinToString("\n") { "${clean(it.name)}\t${normaliseNumber(it.number)}" }

    fun decode(raw: String?): List<EmergencyContact> =
        raw.orEmpty().lineSequence()
            .mapNotNull { line ->
                val parts = line.split('\t')
                if (parts.size != 2) return@mapNotNull null
                val number = normaliseNumber(parts[1])
                if (!isDialable(number)) null else EmergencyContact(parts[0], number)
            }
            .toList()

    /** Adds or replaces (same number) a contact; returns null if the list is full or the number is bad. */
    fun add(existing: List<EmergencyContact>, contact: EmergencyContact): List<EmergencyContact>? {
        val number = normaliseNumber(contact.number)
        if (!isDialable(number)) return null
        val cleaned = EmergencyContact(clean(contact.name).ifBlank { number }, number)
        val without = existing.filterNot { normaliseNumber(it.number) == number }
        if (without.size >= MAX_CONTACTS) return null
        return without + cleaned
    }

    /** Keeps a leading + and digits only: "+91 98765-43210" -> "+919876543210". */
    fun normaliseNumber(number: String): String {
        val trimmed = number.trim()
        val digits = trimmed.filter { it.isDigit() }
        return if (trimmed.startsWith("+")) "+$digits" else digits
    }

    fun isDialable(normalised: String): Boolean = normalised.count { it.isDigit() } in 3..15

    private fun clean(name: String) = name.replace('\t', ' ').replace('\n', ' ').replace('\r', ' ').trim()
}
