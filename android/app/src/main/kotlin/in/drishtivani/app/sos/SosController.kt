package `in`.drishtivani.app.sos

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.SystemClock
import android.util.Log
import androidx.core.content.ContextCompat
import `in`.drishtivani.app.settings.AppPermission
import `in`.drishtivani.app.settings.SettingsStore
import `in`.drishtivani.app.speech.AudioArbiter
import `in`.drishtivani.app.speech.Priority
import `in`.drishtivani.app.speech.Prompts
import `in`.drishtivani.app.speech.Utterance
import `in`.drishtivani.app.triggers.Scheduler
import `in`.drishtivani.app.triggers.VolumeKey

/**
 * SOS flow: locate -> SMS every saved contact -> "Madad ka message bhej diya. 112 call karne ke
 * liye volume up dabaiye." -> volume-up within 10 s calls 112; volume-down or silence cancels.
 *
 * No speech recognition: Wispr Flow is the app's only speech input and cannot be driven reliably
 * in an emergency, so the confirmation is a hardware key ([SosConfirmGate]). Single volume
 * presses reach [onVolumeKey] through TriggerRouter.volumeInterceptor, after the trigger
 * detector's 1.2 s pattern window. Prompts go through the arbiter at DANGER priority so a hazard
 * alert cannot talk over them. No path calls 112 without the volume-up press.
 */
class SosController(
    private val context: Context,
    private val settings: SettingsStore,
    private val arbiter: AudioArbiter,
    scheduler: Scheduler,
    private val onError: () -> Unit,
) {
    private val gate = SosConfirmGate(scheduler)
    private val location = LocationFetcher(context)
    private val sms = SmsSender(context)
    private val caller = EmergencyCaller(context)
    private var startedAtMs = NOT_RUNNING
    private var testMode = false

    /** True while the flow is between the trigger and the call decision (capped at a minute). */
    val isActive: Boolean
        get() = startedAtMs != NOT_RUNNING && SystemClock.elapsedRealtime() - startedAtMs < MAX_FLOW_MS

    /**
     * @param test from the settings "Test SOS" button: the SMS is marked as a test and 112 is
     *   never dialled, but every other step (location, SMS, prompt, volume-up confirm) runs for real.
     */
    fun start(test: Boolean = false) {
        // A second hold while the flow is running must not send a second round of SMS.
        if (isActive) return
        startedAtMs = SystemClock.elapsedRealtime()
        testMode = test
        arbiter.stopAll()
        val lang = settings.languageTag
        val contacts = settings.contacts

        if (contacts.isEmpty() || !AppPermission.SMS.isGranted(context)) {
            onError()
            if (contacts.isEmpty()) say(Prompts.noContacts(lang))
            else say(Prompts.missingPermission(lang, context.getString(AppPermission.SMS.label)))
            offerCall(smsSent = false)
            return
        }

        val sendWith = { fix: GeoFix? ->
            val body = SosMessage.build(fix, settings.userName)
            val sent = sms.send(contacts, if (testMode) "TEST, please ignore. $body" else body)
            Log.i(TAG, "SOS SMS handed off for $sent/${contacts.size} contacts (fix=${fix != null})")
            offerCall(smsSent = sent > 0)
        }
        if (AppPermission.LOCATION.isGranted(context) || hasCoarseLocation()) {
            location.fetch(onFix = sendWith)
        } else {
            sendWith(null)
        }
    }

    private fun offerCall(smsSent: Boolean) {
        val lang = settings.languageTag
        // The window opens when the prompt has finished (or was dropped), so the 10 s are the user's.
        arbiter.submit(Utterance(Prompts.sosSentOfferCall(lang, smsSent), Priority.DANGER, lang)) {
            gate.open(::onDecision)
        }
    }

    /** A single volume press while the confirmation window is open. @return true if consumed. */
    fun onVolumeKey(key: VolumeKey): Boolean = gate.onVolumeKey(key)

    val isAwaitingConfirmation: Boolean get() = gate.isOpen

    private fun onDecision(decision: SosDecision) {
        val lang = settings.languageTag
        Log.i(TAG, "112 decision: $decision (test=$testMode)")
        when (decision) {
            SosDecision.CALL -> {
                // Speak first: once the call connects, in-call audio takes over the speaker.
                if (testMode) {
                    say(Prompts.testNoCall(lang))
                } else {
                    arbiter.submit(Utterance(Prompts.calling112(lang), Priority.DANGER, lang)) { caller.call112() }
                }
            }
            SosDecision.CANCELLED, SosDecision.TIMED_OUT -> say(Prompts.notCalling(lang))
        }
        finish()
    }

    fun cancel() {
        gate.close()
        finish()
    }

    private fun say(text: String) {
        arbiter.submit(Utterance(text, Priority.DANGER, settings.languageTag))
    }

    private fun hasCoarseLocation() =
        ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED

    private fun finish() {
        startedAtMs = NOT_RUNNING
    }

    private companion object {
        const val TAG = "SosController"
        const val NOT_RUNNING = -1L
        const val MAX_FLOW_MS = 60_000L
    }
}
