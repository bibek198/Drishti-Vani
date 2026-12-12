package `in`.drishtivani.app.sos

import android.annotation.SuppressLint
import android.content.Context
import android.location.Location
import android.location.LocationManager
import android.os.Build
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.core.content.ContextCompat
import java.util.function.Consumer

/**
 * Best-effort location for SOS using the platform LocationManager (no Play Services needed, so it
 * works on de-Googled and low-end phones). Asks GPS and network for a fresh fix and returns the
 * first one, or the freshest last-known fix when [timeoutMs] runs out. Calls back on main.
 */
class LocationFetcher(context: Context) {
    private val lm = context.getSystemService(LocationManager::class.java)
    private val main = Handler(Looper.getMainLooper())
    private val executor = ContextCompat.getMainExecutor(context)

    /** Caller must hold ACCESS_FINE_LOCATION or ACCESS_COARSE_LOCATION. */
    @SuppressLint("MissingPermission")
    fun fetch(timeoutMs: Long = 10_000, onFix: (GeoFix?) -> Unit) {
        if (lm == null) return onFix(null)
        val providers = listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
            .filter { runCatching { lm.isProviderEnabled(it) }.getOrDefault(false) }
        var done = false
        val signals = mutableListOf<CancellationSignal>()
        val legacyListeners = mutableListOf<android.location.LocationListener>()

        fun finish(location: Location?) {
            if (done) return
            done = true
            signals.forEach { it.cancel() }
            legacyListeners.forEach { lm.removeUpdates(it) }
            onFix((location ?: lastKnown())?.toGeoFix())
        }

        if (providers.isEmpty()) return finish(null)
        for (provider in providers) {
            if (Build.VERSION.SDK_INT >= 30) {
                val signal = CancellationSignal()
                signals += signal
                lm.getCurrentLocation(provider, signal, executor, Consumer { loc -> if (loc != null) finish(loc) })
            } else {
                val listener = object : android.location.LocationListener {
                    override fun onLocationChanged(location: Location) = finish(location)

                    @Deprecated("Deprecated in Java")
                    override fun onStatusChanged(provider: String?, status: Int, extras: android.os.Bundle?) = Unit
                    override fun onProviderEnabled(provider: String) = Unit
                    override fun onProviderDisabled(provider: String) = Unit
                }
                legacyListeners += listener
                @Suppress("DEPRECATION")
                lm.requestSingleUpdate(provider, listener, Looper.getMainLooper())
            }
        }
        main.postDelayed({ finish(null) }, timeoutMs)
    }

    @SuppressLint("MissingPermission")
    private fun lastKnown(): Location? =
        lm?.getProviders(true).orEmpty()
            .mapNotNull { runCatching { lm?.getLastKnownLocation(it) }.getOrNull() }
            .maxByOrNull { it.elapsedRealtimeNanos }

    private fun Location.toGeoFix() = GeoFix(
        latitude = latitude,
        longitude = longitude,
        accuracyMeters = if (hasAccuracy()) accuracy else null,
        ageMs = (SystemClock.elapsedRealtimeNanos() - elapsedRealtimeNanos) / 1_000_000,
    )
}
