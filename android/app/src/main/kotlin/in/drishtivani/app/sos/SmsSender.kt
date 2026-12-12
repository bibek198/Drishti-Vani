package `in`.drishtivani.app.sos

import android.content.Context
import android.os.Build
import android.telephony.SmsManager
import android.util.Log
import `in`.drishtivani.app.settings.EmergencyContact

/**
 * Sends the SOS text over the cellular SMS channel, which works with no mobile data.
 * Caller must hold SEND_SMS. Returns how many contacts the message was handed off for.
 */
class SmsSender(private val context: Context) {
    fun send(contacts: List<EmergencyContact>, text: String): Int {
        val sms: SmsManager = if (Build.VERSION.SDK_INT >= 31) {
            context.getSystemService(SmsManager::class.java)
        } else {
            @Suppress("DEPRECATION")
            SmsManager.getDefault()
        } ?: return 0
        val parts = sms.divideMessage(text)
        var sent = 0
        for (contact in contacts) {
            try {
                if (parts.size == 1) {
                    sms.sendTextMessage(contact.number, null, text, null, null)
                } else {
                    sms.sendMultipartTextMessage(contact.number, null, parts, null, null)
                }
                sent++
            } catch (e: RuntimeException) {
                // SecurityException (permission revoked) or IllegalArgumentException (bad number).
                Log.e(TAG, "SOS SMS to ${contact.name} failed", e)
            }
        }
        return sent
    }

    private companion object {
        const val TAG = "SmsSender"
    }
}
