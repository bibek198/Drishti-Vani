package `in`.drishtivani.app.ask

import android.content.Context
import android.content.Intent
import android.util.Log
import `in`.drishtivani.app.settings.SettingsStore
import `in`.drishtivani.app.speech.AudioArbiter
import `in`.drishtivani.app.speech.Priority
import `in`.drishtivani.app.speech.Prompts
import `in`.drishtivani.app.speech.Utterance

/**
 * ASK (volume x3, earbud double-press): opens [AskActivity] over the lock screen. That screen
 * focuses a text field, says "Boliye", and has the accessibility service tap the Wispr Flow
 * bubble, so Wispr Flow (the only speech input) dictates into the field. After ~1.2 s without
 * edits the text comes back through [submit], goes to the [QueryHandler], and the answer is
 * spoken at ANSWER priority. No SpeechRecognizer anywhere.
 */
class AskController(
    private val context: Context,
    private val settings: SettingsStore,
    private val arbiter: AudioArbiter,
    private val queryHandler: QueryHandler,
    private val onError: () -> Unit,
) {
    /** Set by the open AskActivity so a new trigger or cancel can close it. */
    var closeActiveScreen: (() -> Unit)? = null

    val languageTag: String get() = settings.languageTag

    fun ask() {
        arbiter.bargeIn() // a reply in progress stops; the "Boliye" cue can still play
        try {
            context.startActivity(
                Intent(context, AskActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_NO_ANIMATION),
            )
        } catch (e: RuntimeException) {
            // Background activity starts are allowed while our accessibility service is bound;
            // without it Android may refuse, and the bubble could not be tapped anyway.
            Log.w(TAG, "Could not open the Ask screen", e)
            onError()
            say(Prompts.accessibilityOff(languageTag))
        }
    }

    /** The cue has been spoken and Wispr Flow is about to listen: hold non-urgent speech. */
    fun dictationStarted() {
        arbiter.setMicOpen(true)
    }

    /** Dictated text from AskActivity. */
    fun submit(text: String) {
        arbiter.setMicOpen(false)
        val lang = languageTag
        queryHandler.handle(Query(text, lang)) { answer ->
            arbiter.submit(Utterance(answer.text, Priority.ANSWER, answer.languageTag))
        }
    }

    /** The Ask screen closed without text (bubble missing, user left, timeout). */
    fun abandoned(reason: String?) {
        arbiter.setMicOpen(false)
        if (reason != null) {
            onError()
            say(reason)
        }
    }

    fun say(text: String, onEnd: ((Boolean) -> Unit)? = null) {
        arbiter.submit(Utterance(text, Priority.INFO, languageTag), onEnd)
    }

    fun repeatLast() {
        if (!arbiter.repeatLast()) say(Prompts.nothingToRepeat(languageTag))
    }

    fun cancel() {
        closeActiveScreen?.invoke()
        closeActiveScreen = null
        arbiter.setMicOpen(false)
    }

    private companion object {
        const val TAG = "AskController"
    }
}
