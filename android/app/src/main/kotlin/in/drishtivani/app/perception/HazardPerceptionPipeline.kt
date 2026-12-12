package `in`.drishtivani.app.perception

import android.util.Log
import `in`.drishtivani.app.hazard.HazardCallout
import `in`.drishtivani.app.hazard.HazardConfig
import `in`.drishtivani.app.hazard.SpatialTracker
import java.util.concurrent.atomic.AtomicReference

/**
 * One-shot JPEG capture from the analysis stream, for the cloud question path. The next camera
 * frame after [request] is encoded upright at <= 1280 px on the analysis thread and handed to
 * the callback (on that thread). A newer request replaces an older one, which gets null.
 */
class FrameGrabber(private val bitmaps: FrameBitmaps = FrameBitmaps()) {
    private val pending = AtomicReference<((ByteArray?) -> Unit)?>(null)

    fun request(callback: (ByteArray?) -> Unit) {
        pending.getAndSet(callback)?.invoke(null)
    }

    /** Drops a pending request (timeout); its callback is not called. */
    fun cancel(callback: (ByteArray?) -> Unit) {
        pending.compareAndSet(callback, null)
    }

    fun offer(frame: FrameInput) {
        val callback = pending.getAndSet(null) ?: return
        val jpeg = try {
            bitmaps.jpeg(frame, HazardConfig.HIGH_RES_LONG_EDGE, HazardConfig.CLOUD_JPEG_QUALITY)
        } catch (e: RuntimeException) {
            Log.e("FrameGrabber", "JPEG encode failed", e)
            null
        }
        callback(jpeg)
    }
}

/**
 * Camera frame -> (adaptive FPS gate) -> detector -> tracker -> hazard engine -> alert sink.
 * Runs entirely on the CameraX analysis thread; nothing here needs the screen or the WebView.
 * Frame time is SystemClock.elapsedRealtime() (the same clock as the ego-motion sensor).
 */
class HazardPerceptionPipeline(
    private val detector: Detector,
    private val callout: HazardCallout,
    private val pacer: AdaptiveFpsPacer,
    private val grabber: FrameGrabber,
    private val clock: () -> Long,
    private val tracker: SpatialTracker = SpatialTracker(),
) : PerceptionPipeline {
    @Volatile
    var framesAnalysed: Long = 0
        private set

    override fun onFrame(frame: FrameInput) {
        grabber.offer(frame)
        if (!detector.isOperational || !callout.enabled) return
        val now = clock()
        if (!pacer.shouldProcess(now)) return
        val started = System.nanoTime()
        val result = detector.detect(frame)
        val records = tracker.ingestFrame(result.detections, result.width, result.height, now)
        callout.onFrame(records, now)
        pacer.recordFrameTime((System.nanoTime() - started) / 1e6)
        framesAnalysed++
        if (framesAnalysed % LOG_EVERY == 0L) {
            Log.d(TAG, "frames=$framesAnalysed fps=${pacer.decision} tracks=${tracker.size}")
        }
    }

    fun close() {
        detector.close()
    }

    private companion object {
        const val TAG = "HazardPipeline"
        const val LOG_EVERY = 120L
    }
}
