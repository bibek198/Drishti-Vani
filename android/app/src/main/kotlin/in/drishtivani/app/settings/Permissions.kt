package `in`.drishtivani.app.settings

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.annotation.StringRes
import androidx.core.content.ContextCompat
import `in`.drishtivani.app.R

/** Runtime permissions the app asks for, each with the spoken reason shown before the request. */
enum class AppPermission(val permission: String, @StringRes val reason: Int, @StringRes val label: Int) {
    MICROPHONE(Manifest.permission.RECORD_AUDIO, R.string.perm_reason_mic, R.string.perm_label_mic),
    CAMERA(Manifest.permission.CAMERA, R.string.perm_reason_camera, R.string.perm_label_camera),
    LOCATION(Manifest.permission.ACCESS_FINE_LOCATION, R.string.perm_reason_location, R.string.perm_label_location),
    SMS(Manifest.permission.SEND_SMS, R.string.perm_reason_sms, R.string.perm_label_sms),
    PHONE(Manifest.permission.CALL_PHONE, R.string.perm_reason_phone, R.string.perm_label_phone),
    NOTIFICATIONS("android.permission.POST_NOTIFICATIONS", R.string.perm_reason_notifications, R.string.perm_label_notifications),

    /** Step detector for walking speed (Android 10+); without it the accelerometer is used. */
    ACTIVITY(Manifest.permission.ACTIVITY_RECOGNITION, R.string.perm_reason_activity, R.string.perm_label_activity),
    ;

    val applies: Boolean get() = this != NOTIFICATIONS || Build.VERSION.SDK_INT >= 33

    fun isGranted(context: Context): Boolean =
        !applies || ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED

    companion object {
        fun missing(context: Context): List<AppPermission> = entries.filter { it.applies && !it.isGranted(context) }

        /** Location also needs COARSE in the request so the user can pick "approximate". */
        fun requestStrings(perms: List<AppPermission>): Array<String> =
            perms.flatMap {
                if (it == LOCATION) listOf(it.permission, Manifest.permission.ACCESS_COARSE_LOCATION) else listOf(it.permission)
            }.toTypedArray()

        fun appSettingsIntent(context: Context): Intent =
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
}
