package `in`.drishtivani.app.speech

import android.content.Context
import android.media.AudioAttributes
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Log
import java.util.Locale

/**
 * Android TextToSpeech behind [SpeechOutput]. Picks the utterance's language, falling back from
 * hi-IN (or any Indic tag the engine lacks) to en-IN, then to the engine default.
 * Completion callbacks arrive on a TTS binder thread and are re-posted to the main thread.
 */
class Speaker(context: Context, private val onDone: (String) -> Unit) : SpeechOutput {
    private val main = Handler(Looper.getMainLooper())
    private var ready = false
    private val pending = mutableListOf<Pair<String, Utterance>>()
    private var currentLocale: Locale? = null

    private val tts: TextToSpeech = TextToSpeech(context.applicationContext) { status ->
        main.post { onInit(status) }
    }

    init {
        tts.setAudioAttributes(
            AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ASSISTANCE_ACCESSIBILITY)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build(),
        )
        tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String) = Unit
            override fun onDone(utteranceId: String) = post(utteranceId)

            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String) = post(utteranceId)
            override fun onError(utteranceId: String, errorCode: Int) = post(utteranceId)
            override fun onStop(utteranceId: String, interrupted: Boolean) = post(utteranceId)
        })
    }

    private fun post(id: String) {
        main.post { onDone(id) }
    }

    private fun onInit(status: Int) {
        if (status != TextToSpeech.SUCCESS) {
            Log.e(TAG, "TextToSpeech init failed: $status")
            pending.forEach { onDone(it.first) }
            pending.clear()
            return
        }
        ready = true
        pending.forEach { (id, u) -> speak(id, u) }
        pending.clear()
    }

    override fun speak(id: String, utterance: Utterance) {
        if (!ready) {
            pending += id to utterance
            return
        }
        selectLanguage(utterance.languageTag)
        val params = Bundle()
        val result = tts.speak(utterance.text, TextToSpeech.QUEUE_FLUSH, params, id)
        if (result != TextToSpeech.SUCCESS) post(id)
    }

    override fun stop() {
        pending.clear()
        if (ready) tts.stop()
    }

    fun shutdown() {
        tts.stop()
        tts.shutdown()
    }

    private fun selectLanguage(tag: String) {
        for (locale in listOf(Locale.forLanguageTag(tag), Locale.forLanguageTag("en-IN"))) {
            if (locale == currentLocale) return
            val availability = tts.isLanguageAvailable(locale)
            if (availability >= TextToSpeech.LANG_AVAILABLE) {
                tts.language = locale
                currentLocale = locale
                return
            }
        }
        Log.w(TAG, "No voice for $tag or en-IN; using engine default")
    }

    private companion object {
        const val TAG = "Speaker"
    }
}
