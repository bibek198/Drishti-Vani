package `in`.drishtivani.app.triggers

import android.os.Handler
import android.os.Looper
import android.os.SystemClock

/** [Scheduler] and [Clock] backed by a [Handler]; defaults to the main looper. */
class HandlerScheduler(private val handler: Handler = Handler(Looper.getMainLooper())) : Scheduler, Clock {
    override fun nowMs(): Long = SystemClock.uptimeMillis()

    override fun schedule(delayMs: Long, task: () -> Unit): Cancellable {
        val runnable = Runnable { task() }
        handler.postDelayed(runnable, delayMs)
        return Cancellable { handler.removeCallbacks(runnable) }
    }
}
