package `in`.drishtivani.app.hazard

/**
 * Port of composeAlertText() from src/engine/safety/emergencyCallout.ts: the ≤ 5-word alert in
 * Romanized hi / gu or en, exactly as the web app phrases it.
 */
object AlertText {
    const val HI = "hi-IN"
    const val GU = "gu-IN"
    const val EN = "en-IN"

    /** Spoken class names per language (Romanized, as Indian TTS voices read them). */
    private val CLASS_WORDS: Map<String, Map<String, String>> = mapOf(
        "car" to words("gaadi", "gaadi", "car"),
        "truck" to words("truck", "truck", "truck"),
        "bus" to words("bus", "bus", "bus"),
        "motorcycle" to words("bike", "bike", "bike"),
        "motorcycle_scooter" to words("bike", "bike", "bike"),
        "bicycle" to words("cycle", "cycle", "cycle"),
        "auto_rickshaw" to words("auto", "auto", "auto"),
        "e_rickshaw" to words("e-rickshaw", "e-rickshaw", "e-rickshaw"),
        "cycle_rickshaw" to words("rickshaw", "rickshaw", "rickshaw"),
        "tractor" to words("tractor", "tractor", "tractor"),
        "handcart" to words("thela", "laari", "cart"),
        "cow" to words("gaay", "gaay", "cow"),
        "cow_buffalo" to words("gaay", "gaay", "cow"),
        "dog" to words("kutta", "kutro", "dog"),
        "horse" to words("ghoda", "ghodo", "horse"),
        "pothole" to words("gaddha", "khaado", "pothole"),
        "open_drain_manhole" to words("naala", "gatar", "drain"),
        "speed_breaker" to words("breaker", "breaker", "breaker"),
        "stairs_up" to words("seedhi", "pagathiya", "stairs"),
        "stairs_down" to words("seedhi", "pagathiya", "stairs"),
        "kerb_drop" to words("kinara", "kinaro", "kerb"),
        "water_logging" to words("paani", "paani", "water"),
        "debris" to words("malba", "kachro", "debris"),
        "pole" to words("khamba", "thambhlo", "pole"),
        "bollard" to words("khamba", "thambhlo", "bollard"),
        "fire hydrant" to words("hydrant", "hydrant", "hydrant"),
        "parking meter" to words("meter", "meter", "meter"),
        "bench" to words("bench", "bench", "bench"),
        "stop sign" to words("board", "board", "signboard"),
        "low_branch_wire" to words("daali", "daali", "branch"),
        "signboard_low" to words("board", "board", "signboard"),
    )

    private fun words(hi: String, gu: String, en: String) = mapOf(HI to hi, GU to gu, EN to en)

    /** "From the left" etc. Hindi uses "se", Gujarati "thi". */
    private val FROM_DIR: Map<String, Map<HazardDirection, String>> = mapOf(
        HI to mapOf(HazardDirection.LEFT to "Baayein", HazardDirection.RIGHT to "Daayein", HazardDirection.AHEAD to "Saamne"),
        GU to mapOf(HazardDirection.LEFT to "Daabi", HazardDirection.RIGHT to "Jamni", HazardDirection.AHEAD to "Saame"),
        EN to mapOf(HazardDirection.LEFT to "left", HazardDirection.RIGHT to "right", HazardDirection.AHEAD to "ahead"),
    )

    private val NUMBER_WORDS: Map<String, List<String>> = mapOf(
        HI to listOf("", "ek", "do", "teen", "chaar", "paanch", "chhah", "saat", "aath", "nau"),
        GU to listOf("", "ek", "be", "tran", "chaar", "paanch", "chha", "saat", "aath", "nav"),
        EN to emptyList(),
    )

    /**
     * The alert language for a settings language tag. The web engine phrases alerts in hi, gu
     * and en only; other Indian languages get the Romanized Hindi phrasing (Prompts.kt does the
     * same for its fixed prompts).
     */
    fun alertLanguage(languageTag: String): String = when {
        languageTag.startsWith("gu") -> GU
        languageTag.startsWith("en") -> EN
        else -> HI
    }

    fun spokenClass(label: String, language: String): String =
        CLASS_WORDS[label]?.get(language) ?: label.trim().replace(Regex("[\\s_]+"), "-")

    private fun capitalize(w: String) = if (w.isEmpty()) w else w.substring(0, 1).uppercase() + w.substring(1)

    private fun stepsPhrase(steps: Int, language: String): String {
        val n = maxOf(1, steps)
        val word = NUMBER_WORDS[language]?.getOrNull(n) ?: n.toString()
        return when (language) {
            HI -> "$word kadam"
            GU -> "$word pagla"
            else -> "$n ${if (n == 1) "step" else "steps"}"
        }
    }

    /**
     *   DANGER   "Ruko! Daayein se auto!"   "Ubha raho! Daabi thi bike!"   "Stop! Car from left!"
     *   CAUTION  "Dhyaan! Saamne se bus."   "Careful! Bus ahead."
     *   OBSTACLE "Khamba saamne, teen kadam."   "Pole ahead, 3 steps."  (never "approaching")
     */
    fun compose(
        tier: HazardTier,
        kind: HazardKind,
        label: String,
        direction: HazardDirection,
        steps: Int,
        reason: HazardReason?,
        languageTag: String,
    ): String {
        val language = alertLanguage(languageTag)
        val cls = spokenClass(label, language)
        val dir = FROM_DIR.getValue(language).getValue(direction)
        val ahead = direction == HazardDirection.AHEAD

        val isStaticThing = kind == HazardKind.OBSTACLE || (kind == HazardKind.GROUND && reason != HazardReason.DROP_OFF)
        if (isStaticThing) {
            val where = if (language == EN) dir else dir.lowercase()
            return "${capitalize(cls)} $where, ${stepsPhrase(steps, language)}."
        }

        if (kind == HazardKind.GROUND) {
            // Drop-off: no "from", it is not moving.
            return when (language) {
                HI -> "Ruko! $dir $cls!"
                GU -> "Ubha raho! $dir $cls!"
                else -> if (ahead) "Stop! ${capitalize(cls)} ahead!" else "Stop! ${capitalize(cls)} on $dir!"
            }
        }

        val danger = tier == HazardTier.DANGER
        return when (language) {
            HI -> if (danger) "Ruko! $dir se $cls!" else "Dhyaan! $dir se $cls."
            GU -> if (danger) "Ubha raho! $dir thi $cls!" else "Dhyaan! $dir thi $cls."
            else -> {
                val head = if (danger) "Stop!" else "Careful!"
                val end = if (danger) "!" else "."
                if (ahead) "$head ${capitalize(cls)} ahead$end" else "$head ${capitalize(cls)} from $dir$end"
            }
        }
    }

    fun compose(a: HazardAssessment, languageTag: String): String =
        compose(a.tier ?: HazardTier.CAUTION, a.kind, a.label, a.direction, a.steps, a.reason, languageTag)

    fun countWords(text: String): Int {
        val trimmed = text.trim()
        return if (trimmed.isEmpty()) 0 else trimmed.split(Regex("\\s+")).size
    }
}
