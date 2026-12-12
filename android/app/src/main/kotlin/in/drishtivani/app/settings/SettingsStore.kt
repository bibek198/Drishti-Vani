package `in`.drishtivani.app.settings

import android.content.Context
import androidx.core.content.edit
import `in`.drishtivani.app.BuildConfig
import `in`.drishtivani.app.ask.ProxyQueryHandler

/** User settings in SharedPreferences. Small and synchronous; read on the main thread. */
class SettingsStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("drishti_settings", Context.MODE_PRIVATE)

    var contacts: List<EmergencyContact>
        get() = EmergencyContactsCodec.decode(prefs.getString(KEY_CONTACTS, null))
        set(value) = prefs.edit { putString(KEY_CONTACTS, EmergencyContactsCodec.encode(value)) }

    /** BCP-47 tag for speech recognition and TTS, e.g. "hi-IN". */
    var languageTag: String
        get() = prefs.getString(KEY_LANGUAGE, DEFAULT_LANGUAGE) ?: DEFAULT_LANGUAGE
        set(value) = prefs.edit { putString(KEY_LANGUAGE, value) }

    var userName: String
        get() = prefs.getString(KEY_USER_NAME, "") ?: ""
        set(value) = prefs.edit { putString(KEY_USER_NAME, value.trim()) }

    /** Whether the user wants the service running (restored when the settings screen opens). */
    var serviceWanted: Boolean
        get() = prefs.getBoolean(KEY_SERVICE_WANTED, false)
        set(value) = prefs.edit { putBoolean(KEY_SERVICE_WANTED, value) }

    /** Drishti proxy base URL for cloud questions; defaults to the build-time PROXY_URL. */
    var proxyUrl: String
        get() = prefs.getString(KEY_PROXY_URL, null) ?: BuildConfig.PROXY_URL
        set(value) = prefs.edit { putString(KEY_PROXY_URL, value.trim()) }

    /** Anonymous per-install id for the proxy's rate limiter. */
    val deviceId: String
        get() = prefs.getString(KEY_DEVICE_ID, null)
            ?: ProxyQueryHandler.newDeviceId().also { id -> prefs.edit { putString(KEY_DEVICE_ID, id) } }

    var cameraPerception: Boolean
        get() = prefs.getBoolean(KEY_CAMERA, true)
        set(value) = prefs.edit { putBoolean(KEY_CAMERA, value) }

    companion object {
        const val DEFAULT_LANGUAGE = "hi-IN"

        /** Languages offered in settings: tag to label (labels in their own script for TalkBack). */
        val LANGUAGES = linkedMapOf(
            "hi-IN" to "हिन्दी (Hindi)",
            "en-IN" to "English (India)",
            "gu-IN" to "ગુજરાતી (Gujarati)",
            "mr-IN" to "मराठी (Marathi)",
            "ta-IN" to "தமிழ் (Tamil)",
            "te-IN" to "తెలుగు (Telugu)",
            "bn-IN" to "বাংলা (Bengali)",
            "kn-IN" to "ಕನ್ನಡ (Kannada)",
            "ml-IN" to "മലയാളം (Malayalam)",
            "pa-IN" to "ਪੰਜਾਬੀ (Punjabi)",
        )

        private const val KEY_CONTACTS = "emergency_contacts"
        private const val KEY_LANGUAGE = "language_tag"
        private const val KEY_USER_NAME = "user_name"
        private const val KEY_SERVICE_WANTED = "service_wanted"
        private const val KEY_CAMERA = "camera_perception"
        private const val KEY_PROXY_URL = "proxy_url"
        private const val KEY_DEVICE_ID = "device_id"
    }
}
