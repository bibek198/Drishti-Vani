package `in`.drishtivani.app.speech

import `in`.drishtivani.app.triggers.Clock

/** Speech priority. A higher priority interrupts a lower one; DANGER is never held back. */
enum class Priority(val defaultTtlMs: Long) {
    INFO(10_000),
    ANSWER(60_000),
    CAUTION(3_000),
    DANGER(2_000),
    ;

    fun outranks(other: Priority): Boolean = ordinal > other.ordinal
}

data class Utterance(
    val text: String,
    val priority: Priority,
    val languageTag: String,
    /** A queued utterance older than this is dropped instead of spoken late. */
    val ttlMs: Long = priority.defaultTtlMs,
)

/** The speech engine the arbiter drives (Android TextToSpeech in production). */
interface SpeechOutput {
    fun speak(id: String, utterance: Utterance)

    /** Stop whatever is playing. Must not report the stopped id as a fresh completion of a new one. */
    fun stop()
}

/**
 * Single owner of the speaker: DANGER > CAUTION > ANSWER > INFO.
 *
 * - A higher-priority utterance pre-empts the one playing (which is dropped, not resumed).
 * - Equal or lower priority waits in a small queue, ordered by priority then arrival; stale
 *   entries (older than their TTL) are discarded, duplicates are ignored.
 * - While the microphone is open only DANGER is spoken, so the app does not answer itself.
 * - The last ANSWER is kept for REPEAT_LAST.
 *
 * Not thread-safe: call from the main thread. [onDone] must be called by the output when an
 * utterance finishes, fails or is stopped.
 */
class AudioArbiter(
    private val clock: Clock,
    private val output: SpeechOutput,
    private val maxQueue: Int = 4,
) {
    private class Entry(
        val id: String,
        val utterance: Utterance,
        val enqueuedMs: Long,
        val seq: Long,
        val onEnd: ((spoken: Boolean) -> Unit)?,
    )

    private var nextSeq = 0L
    private var current: Entry? = null
    private val queue = mutableListOf<Entry>()
    private var micOpen = false

    /** End callbacks run only after the arbiter's state is consistent, so they may re-enter it. */
    private val pendingEnds = ArrayDeque<Pair<(Boolean) -> Unit, Boolean>>()

    var lastAnswer: Utterance? = null
        private set

    val currentPriority: Priority? get() = current?.utterance?.priority
    val queuedCount: Int get() = queue.size

    /**
     * @param onEnd called exactly once: with true when the utterance finished playing, false if it
     *   was rejected, pre-empted, expired or cleared. Lets a flow (SOS) continue after a prompt.
     * @return false if the utterance was dropped as blank, a duplicate or for lack of room.
     */
    fun submit(utterance: Utterance, onEnd: ((spoken: Boolean) -> Unit)? = null): Boolean {
        val accepted = when {
            utterance.text.isBlank() -> false
            else -> {
                if (utterance.priority == Priority.ANSWER) lastAnswer = utterance
                !isDuplicate(utterance) && admit(Entry("u$nextSeq", utterance, clock.nowMs(), nextSeq++, onEnd))
            }
        }
        if (!accepted) onEnd?.let { pendingEnds.addLast(it to false) }
        flushEnds()
        return accepted
    }

    /** Speak the last answer again (REPEAT_LAST). @return false if there is none yet. */
    fun repeatLast(): Boolean {
        val answer = lastAnswer ?: return false
        return submit(answer.copy(ttlMs = Priority.ANSWER.defaultTtlMs))
    }

    /** Called by the output when utterance [id] ended for any reason. */
    fun onDone(id: String) {
        val playing = current ?: return
        if (playing.id != id) return
        current = null
        ended(playing, spoken = true)
        playNext()
        flushEnds()
    }

    /**
     * Mic open: stop non-DANGER speech now and hold new non-DANGER speech until it closes.
     * Held utterances keep their TTL, so short-lived alerts expire rather than play late.
     */
    fun setMicOpen(open: Boolean) {
        micOpen = open
        val playing = current
        if (open && playing != null && playing.utterance.priority != Priority.DANGER) interruptCurrent()
        if (!open && current == null) playNext()
        flushEnds()
    }

    /** Ask pressed: stop a non-DANGER utterance now, without holding back what comes next. */
    fun bargeIn() {
        val playing = current
        if (playing != null && playing.utterance.priority != Priority.DANGER) interruptCurrent()
        if (current == null) playNext()
        flushEnds()
    }

    /** Silence everything and forget the queue (lastAnswer is kept). */
    fun stopAll() {
        queue.forEach { ended(it, spoken = false) }
        queue.clear()
        interruptCurrent()
        flushEnds()
    }

    private fun admit(entry: Entry): Boolean {
        val playing = current
        return when {
            !canSpeakNow(entry.utterance.priority) -> enqueue(entry)
            playing == null -> {
                play(entry)
                true
            }
            entry.utterance.priority.outranks(playing.utterance.priority) -> {
                interruptCurrent()
                play(entry)
                true
            }
            else -> enqueue(entry)
        }
    }

    private fun canSpeakNow(priority: Priority) = !micOpen || priority == Priority.DANGER

    private fun isDuplicate(u: Utterance): Boolean {
        val same = { e: Entry -> e.utterance.text == u.text && e.utterance.priority == u.priority }
        return current?.let(same) == true || queue.any(same)
    }

    private fun enqueue(entry: Entry): Boolean {
        dropStale()
        if (queue.size >= maxQueue) {
            val weakest = queue.minWithOrNull(compareBy<Entry>({ it.utterance.priority.ordinal }, { -it.seq }))
            if (weakest == null || !entry.utterance.priority.outranks(weakest.utterance.priority)) return false
            queue.remove(weakest)
            ended(weakest, spoken = false)
        }
        queue += entry
        return true
    }

    private fun playNext() {
        dropStale()
        val next = queue
            .filter { canSpeakNow(it.utterance.priority) }
            .minWithOrNull(compareBy<Entry>({ -it.utterance.priority.ordinal }, { it.seq }))
            ?: return
        queue.remove(next)
        play(next)
    }

    private fun play(entry: Entry) {
        current = entry
        output.speak(entry.id, entry.utterance)
    }

    private fun interruptCurrent() {
        val playing = current ?: return
        current = null
        output.stop()
        ended(playing, spoken = false)
    }

    private fun dropStale() {
        val now = clock.nowMs()
        val stale = queue.filter { now - it.enqueuedMs > it.utterance.ttlMs }
        queue.removeAll(stale)
        stale.forEach { ended(it, spoken = false) }
    }

    private fun ended(entry: Entry, spoken: Boolean) {
        entry.onEnd?.let { pendingEnds.addLast(it to spoken) }
    }

    private fun flushEnds() {
        while (pendingEnds.isNotEmpty()) {
            val (callback, spoken) = pendingEnds.removeFirst()
            callback(spoken)
        }
    }
}
