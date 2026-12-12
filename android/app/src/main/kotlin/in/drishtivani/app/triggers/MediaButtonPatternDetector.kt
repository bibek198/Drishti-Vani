package `in`.drishtivani.app.triggers

/**
 * Earbud / headset button: two presses within [windowMs] -> [onDoublePress] (Ask).
 * A lone press is reported through [onSinglePress] once the window closes; extra presses after a
 * double are ignored until the window ends, so a nervous triple tap still means one Ask.
 */
class MediaButtonPatternDetector(
    private val clock: Clock,
    private val scheduler: Scheduler,
    private val onDoublePress: () -> Unit,
    private val onSinglePress: () -> Unit = {},
    private val windowMs: Long = 600,
) {
    private var firstPressMs = 0L
    private var count = 0
    private var timer: Cancellable? = null

    /** Call on ACTION_DOWN with repeatCount == 0 only. */
    fun onPress() {
        val now = clock.nowMs()
        if (count > 0 && now - firstPressMs > windowMs) finishWindow()
        if (count == 0) {
            firstPressMs = now
            timer = scheduler.schedule(windowMs) { finishWindow() }
        }
        count++
        if (count == 2) onDoublePress()
    }

    fun reset() {
        timer?.cancel()
        timer = null
        count = 0
    }

    private fun finishWindow() {
        val presses = count
        reset()
        if (presses == 1) onSinglePress()
    }
}
