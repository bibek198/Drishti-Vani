package `in`.drishtivani.app.ask

import `in`.drishtivani.app.triggers.Cancellable
import `in`.drishtivani.app.triggers.Scheduler

/**
 * Submits the dictated text once it has stopped changing for [idleMs] (Wispr Flow types into
 * our field; nobody presses Enter). Mirrors the web's idle commit, with a longer gap because
 * Wispr Flow may insert its text in more than one edit. Submits at most once per [reset].
 * Main thread only.
 */
class AutoSubmitDebouncer(
    private val scheduler: Scheduler,
    private val idleMs: Long = DEFAULT_IDLE_MS,
    private val onSubmit: (String) -> Unit,
) {
    private var pending: Cancellable? = null
    private var submitted = false
    private var latest = ""

    val hasSubmitted: Boolean get() = submitted

    fun onTextChanged(text: String) {
        if (submitted) return
        latest = text
        pending?.cancel()
        pending = null
        if (text.isBlank()) return
        pending = scheduler.schedule(idleMs) {
            pending = null
            if (!submitted && latest.isNotBlank()) {
                submitted = true
                onSubmit(latest.trim())
            }
        }
    }

    fun cancel() {
        pending?.cancel()
        pending = null
    }

    fun reset() {
        cancel()
        submitted = false
        latest = ""
    }

    companion object {
        const val DEFAULT_IDLE_MS = 1200L
    }
}
