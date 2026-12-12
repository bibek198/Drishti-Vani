package `in`.drishtivani.app.triggers

/** Deterministic clock + scheduler: time moves only when a test calls [advance]. */
class VirtualTime : Clock, Scheduler {
    private data class Task(val dueMs: Long, val seq: Long, val action: () -> Unit) {
        var cancelled = false
    }

    private var now = 0L
    private var seq = 0L
    private val tasks = mutableListOf<Task>()

    override fun nowMs(): Long = now

    override fun schedule(delayMs: Long, task: () -> Unit): Cancellable {
        val t = Task(now + delayMs, seq++, task)
        tasks += t
        return Cancellable { t.cancelled = true }
    }

    /** Moves time forward by [ms], running due tasks in order at their due time. */
    fun advance(ms: Long) {
        val target = now + ms
        while (true) {
            val next = tasks.filter { !it.cancelled && it.dueMs <= target }
                .minWithOrNull(compareBy<Task>({ it.dueMs }, { it.seq })) ?: break
            tasks.remove(next)
            now = next.dueMs
            next.action()
        }
        tasks.removeAll { it.cancelled }
        now = target
    }

    val pendingTasks: Int get() = tasks.count { !it.cancelled }
}
