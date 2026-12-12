package `in`.drishtivani.app.service

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.util.Log

/**
 * Plays digital silence on a looping static AudioTrack. Android routes media buttons (and, on
 * many builds, volume keys) to the media session that most recently *played audio*, so a session
 * that only claims STATE_PLAYING can lose the keys to a music app. A static looped buffer costs
 * almost no CPU. Does not request audio focus, so it never pauses the user's music.
 */
class SilentAudioLoop {
    private var track: AudioTrack? = null

    fun start() {
        if (track != null) return
        val sampleRate = 8000
        val samples = ShortArray(sampleRate / 2) // 0.5 s of zeros, looped forever
        try {
            val t = AudioTrack.Builder()
                .setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_UNKNOWN)
                        .build(),
                )
                .setAudioFormat(
                    AudioFormat.Builder()
                        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                        .setSampleRate(sampleRate)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                        .build(),
                )
                .setTransferMode(AudioTrack.MODE_STATIC)
                .setBufferSizeInBytes(samples.size * 2)
                .build()
            t.write(samples, 0, samples.size)
            t.setLoopPoints(0, samples.size, -1)
            t.play()
            track = t
        } catch (e: RuntimeException) {
            Log.w(TAG, "Silent loop unavailable; media-button routing may be less reliable", e)
        }
    }

    fun stop() {
        track?.let {
            runCatching { it.stop() }
            it.release()
        }
        track = null
    }

    private companion object {
        const val TAG = "SilentAudioLoop"
    }
}
