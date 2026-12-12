package `in`.drishtivani.app.sos

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.telecom.TelecomManager
import android.util.Log
import androidx.core.content.ContextCompat

/**
 * Calls 112. TelecomManager.placeCall works from a background service (Android 10+ blocks
 * background activity starts, so a bare ACTION_CALL intent from the service would be dropped).
 * Without CALL_PHONE it falls back to an ACTION_DIAL screen, which only works if an activity of
 * ours is visible.
 */
class EmergencyCaller(private val context: Context) {
    /** @return true if a call was placed (not just a dialer shown). */
    @SuppressLint("MissingPermission") // checked just below
    fun call112(): Boolean {
        val uri = Uri.fromParts("tel", EMERGENCY_NUMBER, null)
        val granted = ContextCompat.checkSelfPermission(context, Manifest.permission.CALL_PHONE) ==
            PackageManager.PERMISSION_GRANTED
        if (granted) {
            try {
                context.getSystemService(TelecomManager::class.java)?.placeCall(uri, null)
                    ?: context.startActivity(Intent(Intent.ACTION_CALL, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                return true
            } catch (e: SecurityException) {
                Log.e(TAG, "placeCall refused", e)
            }
        }
        runCatching {
            context.startActivity(Intent(Intent.ACTION_DIAL, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }.onFailure { Log.e(TAG, "dialer unavailable", it) }
        return false
    }

    companion object {
        const val EMERGENCY_NUMBER = "112"
        private const val TAG = "EmergencyCaller"
    }
}
