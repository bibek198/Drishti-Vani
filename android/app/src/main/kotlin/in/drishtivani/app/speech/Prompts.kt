package `in`.drishtivani.app.speech

/**
 * Fixed spoken prompts. Hindi voices are given Devanagari (a hi-IN voice mispronounces
 * romanised Hinglish); every other language falls back to Indian-English-friendly Hinglish.
 */
object Prompts {
    private fun isHindi(languageTag: String) = languageTag.startsWith("hi")

    /** After the SOS SMS: confirm 112 with volume-up (no speech recognition). */
    fun sosSentOfferCall(languageTag: String, smsSent: Boolean): String = when {
        smsSent && isHindi(languageTag) -> "मदद का मैसेज भेज दिया। 112 कॉल करने के लिए volume up दबाइए।"
        smsSent -> "Madad ka message bhej diya. 112 call karne ke liye volume up dabaiye."
        isHindi(languageTag) -> "मैसेज नहीं भेज पाया। 112 कॉल करने के लिए volume up दबाइए।"
        else -> "Message nahi bhej paaya. 112 call karne ke liye volume up dabaiye."
    }

    fun calling112(languageTag: String) =
        if (isHindi(languageTag)) "112 कॉल कर रहा हूँ।" else "112 call kar raha hoon."

    fun testNoCall(languageTag: String) =
        if (isHindi(languageTag)) "टेस्ट पूरा हुआ। असली SOS में अब 112 कॉल होता।" else "Test poora hua. Asli SOS mein ab 112 call hota."

    fun notCalling(languageTag: String) =
        if (isHindi(languageTag)) "ठीक है, कॉल नहीं किया।" else "Theek hai, call nahi kiya."

    fun noContacts(languageTag: String) =
        if (isHindi(languageTag)) "कोई इमरजेंसी कॉन्टैक्ट सेव नहीं है।" else "Koi emergency contact save nahi hai."

    fun didNotHear(languageTag: String) =
        if (isHindi(languageTag)) "कुछ सुनाई नहीं दिया। फिर से कोशिश कीजिए।" else "Kuch sunai nahi diya. Phir se koshish kijiye."

    fun nothingToRepeat(languageTag: String) =
        if (isHindi(languageTag)) "अभी तक कोई जवाब नहीं है।" else "Abhi tak koi jawab nahi hai."

    fun missingPermission(languageTag: String, what: String) =
        if (isHindi(languageTag)) "$what की अनुमति नहीं है। ऐप खोलकर अनुमति दीजिए।"
        else "$what ki anumati nahi hai. App kholkar anumati dijiye."

    /** Cue spoken right before Drishti taps the Wispr Flow bubble. */
    fun speakNow(languageTag: String) = if (isHindi(languageTag)) "बोलिए" else "Boliye"

    /** Wispr Flow missing, signed out, or its bubble not found. There is no other speech input. */
    fun wisprUnavailable(languageTag: String) =
        if (isHindi(languageTag)) "Wispr Flow चालू नहीं है। Settings में Wispr Flow bubble on करें।"
        else "Wispr Flow chalu nahi hai. Settings mein Wispr Flow bubble on karein."

    /** Drishti's own accessibility service is needed to tap the Wispr Flow bubble. */
    fun accessibilityOff(languageTag: String) =
        if (isHindi(languageTag)) "Drishti accessibility चालू नहीं है। Settings में Drishti accessibility on करें।"
        else "Drishti accessibility chalu nahi hai. Settings mein Drishti accessibility on karein."

    /** Shown once at service start when the LiteRT model asset is absent (no hazard alerts). */
    const val DETECTOR_MODEL_MISSING = "Detector model missing"
}
