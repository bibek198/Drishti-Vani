package `in`.drishtivani.app.sos

import `in`.drishtivani.app.triggers.Cancellable
import `in`.drishtivani.app.triggers.Scheduler
import `in`.drishtivani.app.triggers.VolumeKey

enum class SosDecision { CALL, CANCELLED, TIMED_OUT }

/**
 * The 112 confirmation without speech recognition: after the prompt "112 call karne ke liye
 * volume up dabaiye", one volume-up press within [windowMs] confirms; volume-down cancels;
 * silence times out (no call). Each [open] yields exactly one decision. Main thread only.
 */
class SosConfirmGate(
    private val scheduler: Scheduler,
    private val windowMs: Long = DEFAULT_WINDOW_MS,
) {
    private var timer: Cancellable? = null
    private var onDecision: ((SosDecision) -> Unit)? = null

    val isOpen: Boolean get() = onDecision != null

    fun open(onDecision: (SosDecision) -> Unit) {
        close()
        this.onDecision = onDecision
        timer = scheduler.schedule(windowMs) { decide(SosDecision.TIMED_OUT) }
    }

    /** @return true if the key was used for the decision (and must not change the volume). */
    fun onVolumeKey(key: VolumeKey): Boolean {
        if (!isOpen) return false
        decide(if (key == VolumeKey.UP) SosDecision.CALL else SosDecision.CANCELLED)
        return true
    }

    /** Abandons the window without a decision callback. */
    fun close() {
        timer?.cancel()
        timer = null
        onDecision = null
    }

    private fun decide(decision: SosDecision) {
        val callback = onDecision ?: return
        close()
        callback(decision)
    }

    companion object {
        const val DEFAULT_WINDOW_MS = 10_000L
    }
}
