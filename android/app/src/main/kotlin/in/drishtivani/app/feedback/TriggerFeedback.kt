package `in`.drishtivani.app.feedback

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.ToneGenerator
import android.os.Build
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.util.Log
import `in`.drishtivani.app.triggers.TriggerAction

/**
 * "You were heard": a short haptic plus an earcon for every trigger, distinct per action so the
 * user can tell Ask, Repeat and SOS apart without speech. Works with the screen off.
 */
class TriggerFeedback(context: Context) {
    private val vibrator: Vibrator? =
        if (Build.VERSION.SDK_INT >= 31) {
            context.getSystemService(VibratorManager::class.java)?.defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            context.getSystemService(Vibrator::class.java)
        }

    // STREAM_ACCESSIBILITY follows TalkBack's volume, so earcons stay audible when media is low.
    private val tones: ToneGenerator? = try {
        ToneGenerator(AudioManager.STREAM_ACCESSIBILITY, 90)
    } catch (e: RuntimeException) {
        Log.w(TAG, "ToneGenerator unavailable", e)
        null
    }

    fun confirm(action: TriggerAction) {
        when (action) {
            TriggerAction.ASK -> {
                vibrate(longArrayOf(0, 60))
                tones?.startTone(ToneGenerator.TONE_PROP_BEEP, 120)
            }
            TriggerAction.REPEAT_LAST -> {
                vibrate(longArrayOf(0, 40, 80, 40))
                tones?.startTone(ToneGenerator.TONE_PROP_ACK, 160)
            }
            TriggerAction.SOS -> {
                vibrate(longArrayOf(0, 400, 150, 400))
                tones?.startTone(ToneGenerator.TONE_CDMA_ALERT_CALL_GUARD, 600)
            }
        }
    }

    /** Low double tone: something failed (no permission, no recognizer, nothing heard). */
    fun error() {
        vibrate(longArrayOf(0, 150, 100, 150))
        tones?.startTone(ToneGenerator.TONE_PROP_NACK, 250)
    }

    /** Hazard alert vibration (pattern from the hazard engine: strong for DANGER). */
    fun hazard(pattern: LongArray) {
        vibrate(pattern)
    }

    fun release() {
        tones?.release()
    }

    private fun vibrate(pattern: LongArray) {
        val v = vibrator ?: return
        if (!v.hasVibrator()) return
        val effect = VibrationEffect.createWaveform(pattern, -1)
        if (Build.VERSION.SDK_INT >= 33) {
            v.vibrate(effect, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_ACCESSIBILITY))
        } else {
            @Suppress("DEPRECATION")
            v.vibrate(
                effect,
                AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANCE_ACCESSIBILITY).build(),
            )
        }
    }

    private companion object {
        const val TAG = "TriggerFeedback"
    }
}
