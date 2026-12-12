package `in`.drishtivani.app.service

import android.content.Context
import android.media.AudioManager
import `in`.drishtivani.app.triggers.VolumeKey

/**
 * Applies pass-through presses (ones that matched no pattern) as real volume steps. Uses the
 * suggested stream so it changes whatever the user would expect (TalkBack/accessibility volume
 * while TalkBack speaks, otherwise media), and shows the system volume panel.
 */
class VolumeStepper(context: Context) {
    private val audio = context.getSystemService(AudioManager::class.java)

    fun apply(key: VolumeKey, presses: Int) {
        val direction = if (key == VolumeKey.UP) AudioManager.ADJUST_RAISE else AudioManager.ADJUST_LOWER
        repeat(presses) { i ->
            val flags = if (i == presses - 1) AudioManager.FLAG_SHOW_UI else 0
            audio?.adjustSuggestedStreamVolume(direction, AudioManager.USE_DEFAULT_STREAM_TYPE, flags)
        }
    }
}
