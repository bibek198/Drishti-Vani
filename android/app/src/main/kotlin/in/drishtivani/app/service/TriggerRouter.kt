package `in`.drishtivani.app.service

import `in`.drishtivani.app.ask.AskController
import `in`.drishtivani.app.triggers.TriggerSink
import `in`.drishtivani.app.triggers.VolumeKey

/**
 * Process-wide link from trigger sources (MediaSession, accessibility service, settings test
 * button, AskActivity) to the running [DrishtiService]. Main thread only.
 */
object TriggerRouter {
    @Volatile
    var sink: TriggerSink? = null
        private set

    /**
     * Gets single volume presses (after the pattern window) before they change the volume:
     * the SOS 112 confirmation and "done speaking" during Ask. Returns true if it used the key.
     */
    @Volatile
    var volumeInterceptor: ((VolumeKey) -> Boolean)? = null
        private set

    /** The Ask flow, for AskActivity. */
    @Volatile
    var ask: AskController? = null
        private set

    val isServiceRunning: Boolean get() = sink != null

    fun attach(s: TriggerSink, interceptor: (VolumeKey) -> Boolean, askController: AskController) {
        sink = s
        volumeInterceptor = interceptor
        ask = askController
    }

    fun detach(s: TriggerSink) {
        if (sink === s) {
            sink = null
            volumeInterceptor = null
            ask = null
        }
    }
}
