package `in`.drishtivani.app.triggers

/** Monotonic milliseconds. Production uses SystemClock.uptimeMillis; tests use a virtual clock. */
fun interface Clock {
    fun nowMs(): Long
}

/** Handle for a scheduled task. Cancelling twice, or after it ran, is a no-op. */
fun interface Cancellable {
    fun cancel()
}

/**
 * Runs a task after a delay on the same thread that delivers key events, so the detectors need
 * no locking. Production: [HandlerScheduler] on the main looper.
 */
fun interface Scheduler {
    fun schedule(delayMs: Long, task: () -> Unit): Cancellable
}
