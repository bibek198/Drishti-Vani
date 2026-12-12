package `in`.drishtivani.app.ask

import android.app.Activity
import android.os.Bundle
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.util.TypedValue
import android.view.Gravity
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import `in`.drishtivani.app.R
import `in`.drishtivani.app.service.DrishtiAccessibilityService
import `in`.drishtivani.app.service.TriggerRouter
import `in`.drishtivani.app.speech.Prompts
import `in`.drishtivani.app.triggers.Cancellable
import `in`.drishtivani.app.triggers.HandlerScheduler

/**
 * The Ask screen, shown over the lock screen after the volume triple-press. Nothing to read or
 * tap: it focuses one large text field, says "Boliye", and the accessibility service taps the
 * Wispr Flow bubble so Wispr Flow starts dictating into the field. When the text has stopped
 * changing for ~1.2 s ([AutoSubmitDebouncer]) it is submitted and the screen closes.
 *
 * If the accessibility service is off or the bubble cannot be found, the user hears how to fix
 * it ([Prompts.accessibilityOff] / [Prompts.wisprUnavailable]); there is no other speech input.
 * The field stays usable for a sighted helper to type into.
 */
class AskActivity : Activity() {
    private val scheduler = HandlerScheduler()
    private lateinit var field: EditText
    private lateinit var debouncer: AutoSubmitDebouncer
    private var controller: AskController? = null
    private var started = false
    private var finished = false
    private var timeout: Cancellable? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setShowWhenLocked(true)
        setTurnScreenOn(true)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE)

        controller = TriggerRouter.ask
        if (controller == null) {
            finish() // service not running
            return
        }
        controller?.closeActiveScreen = { close(null) }

        debouncer = AutoSubmitDebouncer(scheduler) { text ->
            val c = controller
            closeQuietly()
            c?.submit(text)
        }
        field = EditText(this).apply {
            hint = getString(R.string.ask_hint)
            contentDescription = getString(R.string.ask_hint)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE
            imeOptions = EditorInfo.IME_ACTION_SEND
            gravity = Gravity.TOP or Gravity.START
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 28f)
            setPadding(48, 96, 48, 48)
            addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
                override fun afterTextChanged(s: Editable?) {
                    if (s?.isNotBlank() == true) timeout?.cancel()
                    debouncer.onTextChanged(s?.toString().orEmpty())
                }
            })
            setOnEditorActionListener { v, _, _ ->
                val text = v.text?.toString().orEmpty().trim()
                if (text.isNotEmpty()) {
                    val c = controller
                    closeQuietly()
                    c?.submit(text)
                }
                true
            }
        }
        setContentView(field)
    }

    override fun onResume() {
        super.onResume()
        val c = controller ?: return
        field.requestFocus()
        if (started) return
        started = true
        // Cue first (INFO speech is held once the mic is "open"), then tap the bubble.
        c.say(Prompts.speakNow(c.languageTag)) { startDictation() }
    }

    private fun startDictation() {
        val c = controller ?: return
        if (finished) return
        c.dictationStarted()
        val a11y = DrishtiAccessibilityService.instance
        if (a11y == null) {
            close(Prompts.accessibilityOff(c.languageTag))
            return
        }
        a11y.awaitBubble(BUBBLE_TIMEOUT_MS) { match ->
            if (finished) return@awaitBubble
            if (match == null || !a11y.tapBubble()) {
                close(Prompts.wisprUnavailable(c.languageTag))
                return@awaitBubble
            }
            timeout = scheduler.schedule(SILENCE_TIMEOUT_MS) {
                close(Prompts.didNotHear(c.languageTag))
            }
        }
    }

    /** Closes without a submission; [reason] is spoken (null = silent). */
    private fun close(reason: String?) {
        if (finished) return
        val c = controller
        closeQuietly()
        c?.abandoned(reason)
    }

    private fun closeQuietly() {
        if (finished) return
        finished = true
        timeout?.cancel()
        if (::debouncer.isInitialized) debouncer.cancel()
        controller?.closeActiveScreen = null
        controller = null
        finish()
    }

    override fun onDestroy() {
        if (!finished) close(null)
        super.onDestroy()
    }

    private companion object {
        /** Wispr Flow shows its bubble shortly after a text field gains focus. */
        const val BUBBLE_TIMEOUT_MS = 2500L
        /** Nothing dictated after the bubble tap. */
        const val SILENCE_TIMEOUT_MS = 20_000L
    }
}
