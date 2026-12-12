package `in`.drishtivani.app.hazard

/** A verified hazard to announce: earcon (tier + pan), spoken text and vibration. */
data class HazardAlert(
    val text: String,
    /** Alert language actually used for [text]: hi-IN, gu-IN or en-IN. */
    val languageTag: String,
    val tier: HazardTier,
    val kind: HazardKind,
    val direction: HazardDirection,
    /** -1 (left) … +1 (right). */
    val pan: Double,
    val trackId: String,
    val label: String,
    /** Strong for DANGER (HAPTICS.EMERGENCY_ALARM), light for CAUTION. */
    val vibration: LongArray,
)

/** Where alerts go (production: AudioArbiter with a panned earcon, plus haptics). */
fun interface HazardAlertSink {
    fun onHazard(alert: HazardAlert)
}

/**
 * The platform-neutral part of src/engine/safety/emergencyCallout.ts (EmergencyCalloutSystem):
 * runs the hazard engine on each frame and, on a decision, composes the alert in the user's
 * language, hands it to the sink and latches the per-track cooldown. The web version also emits
 * bus events and a cooldown-cleared timer for its UI; the Android app has no such UI.
 *
 * Not thread-safe: call [onFrame] from the analysis thread.
 */
class HazardCallout(
    private val engine: HazardEngine,
    private val languageTag: () -> String,
    private val sink: HazardAlertSink,
) {
    @Volatile
    var enabled: Boolean = true
        set(value) {
            field = value
            if (!value) engine.reset()
        }

    /** Evaluates one frame of tracked detections. Returns true if an alert fired. */
    fun onFrame(records: List<TrackedRecord>, timestamp: Long): Boolean {
        if (!enabled) return false
        val decision = engine.evaluateFrame(records, timestamp) ?: return false
        dispatch(decision, timestamp)
        return true
    }

    fun state(now: Long): HazardState = engine.getState(now)

    fun reset() = engine.reset()

    private fun dispatch(decision: HazardDecision, now: Long) {
        val language = AlertText.alertLanguage(languageTag())
        val a = decision.assessment
        val warning = AlertText.compose(a, language)
        check(AlertText.countWords(warning) <= HazardConfig.MAX_ALERT_WORDS) {
            "Emergency alert exceeds word cap: \"$warning\""
        }
        val tier = decision.tier
        sink.onHazard(
            HazardAlert(
                text = warning,
                languageTag = language,
                tier = tier,
                kind = a.kind,
                direction = a.direction,
                pan = a.pan,
                trackId = decision.record.trackId,
                label = decision.record.label,
                vibration = if (tier == HazardTier.DANGER) HazardConfig.EMERGENCY_ALARM_VIBRATION else HazardConfig.CAUTION_VIBRATION,
            ),
        )
        engine.latch(decision, warning, now)
    }
}
