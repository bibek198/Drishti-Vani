package `in`.drishtivani.app.service

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.AccessibilityServiceInfo
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.KeyEvent
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import `in`.drishtivani.app.ask.wispr.AccessibilityUiNode
import `in`.drishtivani.app.ask.wispr.BubbleLocator
import `in`.drishtivani.app.ask.wispr.BubbleMatch
import `in`.drishtivani.app.triggers.HandlerScheduler
import `in`.drishtivani.app.triggers.PressPatternDetector
import `in`.drishtivani.app.triggers.TriggerAction
import `in`.drishtivani.app.triggers.TriggerSource
import `in`.drishtivani.app.triggers.VolumeKey

/**
 * Two jobs:
 *
 * 1. Volume-key fallback for phones whose system does not route volume keys to our
 *    MediaSession. With FLAG_REQUEST_FILTER_KEY_EVENTS it sees volume keys first, runs the same
 *    [PressPatternDetector] and forwards triggers to [DrishtiService]. It filters only while the
 *    service runs and lets the vol-up + vol-down chord through to TalkBack.
 *
 * 2. Wispr Flow bubble tap (the app's only speech input). Wispr Flow has no API to start
 *    dictation, so during Ask this service finds the "Flow Bubble" in Wispr Flow's window
 *    ([BubbleLocator]) and clicks it: ACTION_CLICK on the node, else a tap gesture at its bounds.
 *    Window content is read only on request from the Ask flow, and only Wispr Flow windows
 *    (package [BubbleLocator.WISPR_PACKAGE]) are inspected; nothing is stored or sent anywhere.
 */
class DrishtiAccessibilityService : AccessibilityService() {
    private lateinit var detector: PressPatternDetector
    private lateinit var stepper: VolumeStepper
    private val main = Handler(Looper.getMainLooper())

    override fun onServiceConnected() {
        super.onServiceConnected()
        serviceInfo = serviceInfo.apply {
            flags = flags or
                AccessibilityServiceInfo.FLAG_REQUEST_FILTER_KEY_EVENTS or
                AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS or
                AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS
        }
        stepper = VolumeStepper(this)
        val scheduler = HandlerScheduler()
        detector = PressPatternDetector(scheduler, scheduler, object : PressPatternDetector.Listener {
            override fun onTrigger(action: TriggerAction) {
                TriggerRouter.sink?.onTrigger(action, TriggerSource.ACCESSIBILITY_VOLUME)
            }

            override fun onPassThrough(key: VolumeKey, presses: Int) {
                // SOS confirmation or "done speaking" during Ask take single presses first.
                if (TriggerRouter.volumeInterceptor?.invoke(key) == true) return
                stepper.apply(key, presses)
            }
        })
        instance = this
    }

    override fun onKeyEvent(event: KeyEvent): Boolean {
        if (!::detector.isInitialized) return false
        val key = when (event.keyCode) {
            KeyEvent.KEYCODE_VOLUME_UP -> VolumeKey.UP
            KeyEvent.KEYCODE_VOLUME_DOWN -> VolumeKey.DOWN
            else -> return false
        }
        if (!TriggerRouter.isServiceRunning) {
            detector.reset()
            return false // Drishti is off: the keys behave exactly as normal
        }
        return when (event.action) {
            KeyEvent.ACTION_DOWN -> detector.onKeyDown(key) // autorepeats are ignored by the detector
            KeyEvent.ACTION_UP -> detector.onKeyUp(key)
            else -> false
        }
    }

    // ───────────────────────────── Wispr Flow bubble ─────────────────────────────

    /** Current Wispr Flow bubble, or null. Main thread. */
    fun locateBubble(): BubbleMatch? {
        val roots = try {
            windows.mapNotNull { w ->
                val root = w.root ?: return@mapNotNull null
                val pkg = root.packageName?.toString()
                if (!BubbleLocator.isWisprPackage(pkg)) return@mapNotNull null
                AccessibilityUiNode(root, pkg)
            }
        } catch (e: RuntimeException) {
            Log.w(TAG, "getWindows failed", e)
            emptyList()
        }
        return BubbleLocator.locate(roots)
    }

    /**
     * Polls for the bubble every [POLL_MS] for up to [timeoutMs] (Wispr Flow shows it a moment
     * after a text field gains focus). Calls [onResult] once, on the main thread.
     */
    fun awaitBubble(timeoutMs: Long, onResult: (BubbleMatch?) -> Unit) {
        val deadline = SystemClock.uptimeMillis() + timeoutMs
        val poll = object : Runnable {
            override fun run() {
                val match = locateBubble()
                when {
                    match != null -> {
                        Log.i(TAG, "Wispr Flow bubble found: ${match.reason} (score ${match.score})")
                        onResult(match)
                    }
                    SystemClock.uptimeMillis() >= deadline -> {
                        Log.w(TAG, "Wispr Flow bubble not found within $timeoutMs ms")
                        onResult(null)
                    }
                    else -> main.postDelayed(this, POLL_MS)
                }
            }
        }
        main.post(poll)
    }

    /**
     * Taps the bubble: re-locates it (the node may be stale), tries ACTION_CLICK, then a 60 ms
     * tap gesture at its centre. @return false if no bubble or both attempts failed.
     */
    fun tapBubble(): Boolean {
        val match = locateBubble() ?: return false
        val target = (match.clickTarget ?: match.node) as? AccessibilityUiNode
        if (target != null && target.isClickable && target.info.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
            Log.i(TAG, "Wispr Flow bubble clicked (${match.reason})")
            return true
        }
        val b = match.node.bounds
        if (b.isEmpty) return false
        val path = Path().apply { moveTo(b.centerX.toFloat(), b.centerY.toFloat()) }
        val gesture = GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0, TAP_MS))
            .build()
        val dispatched = dispatchGesture(gesture, null, null)
        Log.i(TAG, "Wispr Flow bubble tap gesture at (${b.centerX}, ${b.centerY}): $dispatched")
        return dispatched
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) = Unit

    override fun onInterrupt() {
        if (::detector.isInitialized) detector.reset()
    }

    override fun onUnbind(intent: android.content.Intent?): Boolean {
        if (instance === this) instance = null
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        main.removeCallbacksAndMessages(null)
        if (::detector.isInitialized) detector.reset()
        super.onDestroy()
    }

    companion object {
        private const val TAG = "DrishtiA11y"
        private const val POLL_MS = 150L
        private const val TAP_MS = 60L

        /** The connected service, or null when the user has not enabled it. Main thread. */
        @Volatile
        var instance: DrishtiAccessibilityService? = null
            private set
    }
}
