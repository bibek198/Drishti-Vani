package `in`.drishtivani.app.triggers

/** What a hands-free trigger asks the app to do. */
enum class TriggerAction {
    /** Open a listening session and answer the question. */
    ASK,

    /** Speak the last answer again. */
    REPEAT_LAST,

    /** Send the emergency SMS and offer to call 112. */
    SOS,
}

/** Receives decoded triggers. Implemented by DrishtiService; the accessibility service forwards to it. */
fun interface TriggerSink {
    fun onTrigger(action: TriggerAction, source: TriggerSource)
}

enum class TriggerSource { MEDIA_SESSION_VOLUME, ACCESSIBILITY_VOLUME, MEDIA_BUTTON, SETTINGS_TEST }
