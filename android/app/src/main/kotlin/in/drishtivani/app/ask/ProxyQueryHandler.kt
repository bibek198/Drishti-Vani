package `in`.drishtivani.app.ask

import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.util.Log
import `in`.drishtivani.app.perception.FrameGrabber
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import java.util.concurrent.Executors

/**
 * Answers a Wispr Flow question with the current camera frame through the Drishti proxy's
 * POST /api/inspect (the same server the web app uses; the Gemini key lives there). The frame
 * comes from [FrameGrabber] (next analysis frame, JPEG). Network work runs on a background
 * thread; [handle]'s reply is always delivered once, on the main thread.
 *
 * Failure (no proxy URL, no camera frame, offline, timeout, server error) speaks a short
 * "cloud unavailable" line instead of staying silent.
 */
class ProxyQueryHandler(
    private val baseUrl: () -> String,
    private val deviceId: () -> String,
    private val grabber: FrameGrabber,
    private val frameTimeoutMs: Long = FRAME_TIMEOUT_MS,
    private val requestTimeoutMs: Int = REQUEST_TIMEOUT_MS,
) : QueryHandler {
    private val main = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor { r -> Thread(r, "drishti-proxy") }

    override fun handle(query: Query, reply: (Answer) -> Unit) {
        var done = false
        val answer = { text: String ->
            main.post {
                if (!done) {
                    done = true
                    reply(Answer(text, query.languageTag))
                }
            }
        }
        val base = baseUrl().trim().trimEnd('/')
        if (base.isEmpty()) {
            answer(unavailable(query.languageTag))
            return
        }
        lateinit var onFrame: (ByteArray?) -> Unit
        val frameTimeout = Runnable {
            grabber.cancel(onFrame)
            answer(noCamera(query.languageTag))
        }
        onFrame = { jpeg ->
            main.removeCallbacks(frameTimeout)
            if (jpeg == null) {
                answer(noCamera(query.languageTag))
            } else {
                io.execute { answer(post(base, query, jpeg) ?: unavailable(query.languageTag)) }
            }
        }
        main.postDelayed(frameTimeout, frameTimeoutMs)
        grabber.request(onFrame)
    }

    /** @return the spoken answer, or null on any failure. Background thread. */
    private fun post(base: String, query: Query, jpeg: ByteArray): String? {
        val body = JSONObject()
            .put("imageBase64", Base64.encodeToString(jpeg, Base64.NO_WRAP))
            .put("query", query.transcript.take(MAX_QUERY_CHARS))
            .put("language", query.languageTag)
            .toString()
        val conn = (URL("$base/api/inspect").openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = requestTimeoutMs
            readTimeout = requestTimeoutMs
            doOutput = true
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty("X-Device-Id", deviceId())
        }
        return try {
            conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            if (conn.responseCode != HttpURLConnection.HTTP_OK) {
                Log.w(TAG, "proxy HTTP ${conn.responseCode}")
                return null
            }
            val text = conn.inputStream.bufferedReader().use { it.readText() }
            parseSpokenAnswer(text)
        } catch (e: Exception) {
            Log.w(TAG, "proxy call failed: ${e.javaClass.simpleName}")
            null
        } finally {
            conn.disconnect()
        }
    }

    fun close() {
        io.shutdownNow()
        main.removeCallbacksAndMessages(null)
    }

    companion object {
        private const val TAG = "ProxyQueryHandler"
        const val FRAME_TIMEOUT_MS = 1500L
        const val REQUEST_TIMEOUT_MS = 8000
        const val MAX_QUERY_CHARS = 500

        /** Extracts `spokenAnswer` from the proxy's JSON; null when missing or blank. */
        fun parseSpokenAnswer(json: String): String? = try {
            JSONObject(json).optString("spokenAnswer").trim().ifEmpty { null }
        } catch (e: Exception) {
            null
        }

        fun unavailable(languageTag: String): String = when {
            languageTag.startsWith("en") -> "Cloud is unavailable right now."
            languageTag.startsWith("gu") -> "Cloud haju malatu nathi."
            else -> "Cloud abhi uplabdh nahi hai."
        }

        fun noCamera(languageTag: String): String = when {
            languageTag.startsWith("en") -> "Camera is not ready."
            languageTag.startsWith("gu") -> "Camera taiyaar nathi."
            else -> "Camera taiyaar nahi hai."
        }

        /** Anonymous per-install id for the proxy's rate limiter (same rule as the web app). */
        fun newDeviceId(): String = "android-" + UUID.randomUUID().toString().replace("-", "")
    }
}
