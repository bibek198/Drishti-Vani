package `in`.drishtivani.app.feedback

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.util.Log
import `in`.drishtivani.app.hazard.HazardTier
import java.util.concurrent.Executors
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/**
 * Hazard earcon panned toward the hazard side, the same shapes as the web app
 * (src/engine/audio/toneGenerator.ts earconFor): DANGER = two short ~1 kHz pulses,
 * CAUTION = one softer, lower pulse. Equal-power stereo pan, -1 (left) … +1 (right).
 * Synthesized PCM on a background thread; [play] returns at once and calls [onDone] after.
 */
class PannedEarcon {
    private val worker = Executors.newSingleThreadExecutor { r -> Thread(r, "drishti-earcon") }

    fun play(tier: HazardTier, pan: Double, onDone: () -> Unit) {
        worker.execute {
            try {
                playBlocking(EarconPcm.render(tier, pan))
            } catch (e: RuntimeException) {
                Log.w(TAG, "earcon failed", e)
            }
            onDone()
        }
    }

    private fun playBlocking(pcm: ShortArray) {
        val track = AudioTrack.Builder()
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ASSISTANCE_ACCESSIBILITY)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build(),
            )
            .setAudioFormat(
                AudioFormat.Builder()
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(EarconPcm.SAMPLE_RATE)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_STEREO)
                    .build(),
            )
            .setTransferMode(AudioTrack.MODE_STATIC)
            .setBufferSizeInBytes(pcm.size * 2)
            .build()
        try {
            track.write(pcm, 0, pcm.size)
            track.play()
            Thread.sleep(pcm.size / 2 * 1000L / EarconPcm.SAMPLE_RATE + 30)
            track.stop()
        } catch (e: InterruptedException) {
            Thread.currentThread().interrupt()
        } finally {
            track.release()
        }
    }

    fun close() {
        worker.shutdownNow()
    }

    private companion object {
        const val TAG = "PannedEarcon"
    }
}

/** Pure PCM synthesis (JVM-testable). Interleaved stereo 16-bit. */
object EarconPcm {
    const val SAMPLE_RATE = 22_050

    data class Shape(val frequencyHz: Double, val pulseMs: Int, val pulses: Int, val gapMs: Int, val gain: Double)

    fun shapeFor(tier: HazardTier): Shape = when (tier) {
        HazardTier.DANGER -> Shape(frequencyHz = 1000.0, pulseMs = 120, pulses = 2, gapMs = 80, gain = 0.8)
        HazardTier.CAUTION -> Shape(frequencyHz = 700.0, pulseMs = 160, pulses = 1, gapMs = 0, gain = 0.45)
    }

    /** Equal-power gains (left, right) for pan in -1…1. */
    fun panGains(pan: Double): Pair<Double, Double> {
        val p = if (pan.isFinite()) pan.coerceIn(-1.0, 1.0) else 0.0
        val angle = (p + 1) * PI / 4
        return cos(angle) to sin(angle)
    }

    fun render(tier: HazardTier, pan: Double): ShortArray {
        val s = shapeFor(tier)
        val (gl, gr) = panGains(pan)
        val pulseFrames = SAMPLE_RATE * s.pulseMs / 1000
        val gapFrames = SAMPLE_RATE * s.gapMs / 1000
        val total = s.pulses * pulseFrames + (s.pulses - 1) * gapFrames
        val out = ShortArray(total * 2)
        val ramp = SAMPLE_RATE * 8 / 1000 // 8 ms fade in/out: no clicks
        var frame = 0
        repeat(s.pulses) { p ->
            for (i in 0 until pulseFrames) {
                val env = minOf(1.0, i / ramp.toDouble(), (pulseFrames - i) / ramp.toDouble())
                val v = sin(2 * PI * s.frequencyHz * i / SAMPLE_RATE) * env * s.gain * Short.MAX_VALUE
                out[frame * 2] = (v * gl).toInt().toShort()
                out[frame * 2 + 1] = (v * gr).toInt().toShort()
                frame++
            }
            if (p < s.pulses - 1) frame += gapFrames
        }
        return out
    }
}
