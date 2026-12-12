package `in`.drishtivani.app.triggers

enum class VolumeKey { UP, DOWN }

/**
 * Decodes volume-key presses into hands-free triggers.
 *
 * - Volume-down x3 within [Config.windowMs] -> [TriggerAction.ASK] (fires on the third press).
 * - Volume-up x3 within the window -> [TriggerAction.REPEAT_LAST].
 * - Volume-down held for [Config.holdMs] -> [TriggerAction.SOS].
 * - Anything else is an ordinary volume change: when the pattern window closes (and no key is
 *   still held) the buffered presses are reported through [Listener.onPassThrough], so the
 *   caller can apply them. Pattern presses are never passed through, so the volume ends where
 *   it started.
 * - Volume-up + volume-down held together is TalkBack's accessibility shortcut. The detector
 *   drops everything it buffered, never acts, and reports the chord's events as not consumed
 *   until both keys are released.
 *
 * Feed it press/release edges only (autorepeat downs for a key already held are ignored).
 * All calls and scheduled tasks must run on one thread.
 */
class PressPatternDetector(
    private val clock: Clock,
    private val scheduler: Scheduler,
    private val listener: Listener,
    private val config: Config = Config(),
) {
    data class Config(
        val windowMs: Long = 1200,
        val pressCount: Int = 3,
        val holdMs: Long = 3000,
    ) {
        init {
            require(windowMs > 0) { "windowMs must be positive" }
            require(pressCount >= 2) { "pressCount must be at least 2" }
            require(holdMs > 0) { "holdMs must be positive" }
        }
    }

    interface Listener {
        fun onTrigger(action: TriggerAction)

        /** Ordinary presses that matched no pattern; apply [presses] volume steps on [key]. */
        fun onPassThrough(key: VolumeKey, presses: Int)
    }

    private val held = LinkedHashSet<VolumeKey>()
    private var seqKey: VolumeKey? = null
    private var seqCount = 0
    private var seqStartMs = 0L
    private var windowTimer: Cancellable? = null
    private var holdTimer: Cancellable? = null
    private var windowClosed = false

    /** Set after an action or chord; cleared once every key is released. */
    private var lockedOut = false
    private var chord = false

    /** True while the vol-up + vol-down chord is in progress (for diagnostics/tests). */
    val isChordActive: Boolean get() = chord

    /** @return true if the caller should consume the key event. */
    fun onKeyDown(key: VolumeKey): Boolean {
        if (key in held) return !chord // autorepeat
        held += key
        if (chord) return false
        if (held.size > 1) {
            enterChord()
            return false
        }
        if (lockedOut) return true

        val now = clock.nowMs()
        // Guard against a late window timer: a stale sequence is flushed before this press counts.
        if (seqKey != null && now - seqStartMs > config.windowMs) flushPassThrough()
        if (seqKey != null && seqKey != key) flushPassThrough()

        if (seqKey == null) {
            seqKey = key
            seqCount = 0
            seqStartMs = now
            windowClosed = false
            windowTimer = scheduler.schedule(config.windowMs) { onWindowElapsed() }
        }
        seqCount++

        if (seqCount >= config.pressCount) {
            fire(if (key == VolumeKey.DOWN) TriggerAction.ASK else TriggerAction.REPEAT_LAST)
            return true
        }
        if (key == VolumeKey.DOWN) {
            holdTimer?.cancel()
            holdTimer = scheduler.schedule(config.holdMs) { onHoldElapsed() }
        }
        return true
    }

    /** @return true if the caller should consume the key event. */
    fun onKeyUp(key: VolumeKey): Boolean {
        if (key !in held) return !chord
        val consumed = !chord
        held -= key
        if (key == VolumeKey.DOWN) {
            holdTimer?.cancel()
            holdTimer = null
        }
        if (held.isEmpty()) {
            if (lockedOut) {
                lockedOut = false
                chord = false
            } else if (windowClosed) {
                flushPassThrough()
            }
        }
        return consumed
    }

    /** Drops all state without reporting anything (service stopping, detector disabled). */
    fun reset() {
        cancelTimers()
        clearSequence()
        held.clear()
        lockedOut = false
        chord = false
    }

    private fun onWindowElapsed() {
        windowTimer = null
        if (seqKey == null) return
        if (held.isNotEmpty()) {
            // A key is still down (maybe a vol-down hold heading for SOS): decide on release.
            windowClosed = true
        } else {
            flushPassThrough()
        }
    }

    private fun onHoldElapsed() {
        holdTimer = null
        if (VolumeKey.DOWN in held && !chord && !lockedOut) fire(TriggerAction.SOS)
    }

    private fun fire(action: TriggerAction) {
        cancelTimers()
        clearSequence()
        lockedOut = true
        listener.onTrigger(action)
    }

    private fun enterChord() {
        cancelTimers()
        clearSequence() // a chord is a shortcut, not a volume intent: nothing is passed through
        chord = true
        lockedOut = true
    }

    private fun flushPassThrough() {
        val key = seqKey
        val count = seqCount
        windowTimer?.cancel()
        windowTimer = null
        clearSequence()
        if (key != null && count > 0) listener.onPassThrough(key, count)
    }

    private fun clearSequence() {
        seqKey = null
        seqCount = 0
        windowClosed = false
    }

    private fun cancelTimers() {
        windowTimer?.cancel()
        windowTimer = null
        holdTimer?.cancel()
        holdTimer = null
    }
}
