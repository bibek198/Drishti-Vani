package `in`.drishtivani.app.triggers

/**
 * Turns VolumeProviderCompat.onAdjustVolume(direction) calls into press/release edges.
 *
 * AOSP's MediaSessionService dispatches a volume key to the active remote session as
 * ADJUST_RAISE (+1) / ADJUST_LOWER (-1) on every ACTION_DOWN (including autorepeat while held)
 * and as direction 0 on ACTION_UP. Direction 0 carries no key, so it releases every held key;
 * that is safe because two held keys means the chord, which the detector already ignores.
 */
class VolumeKeyAdapter(private val detector: PressPatternDetector) {
    private val held = LinkedHashSet<VolumeKey>()

    fun onAdjustVolume(direction: Int) {
        when {
            direction > 0 -> press(VolumeKey.UP)
            direction < 0 -> press(VolumeKey.DOWN)
            else -> releaseAll()
        }
    }

    fun reset() {
        held.clear()
    }

    private fun press(key: VolumeKey) {
        if (held.add(key)) detector.onKeyDown(key) // repeats of a held key are dropped here
    }

    private fun releaseAll() {
        val keys = held.toList()
        held.clear()
        keys.forEach { detector.onKeyUp(it) }
    }
}
