# Drishti-Vani Android app

A native Android app in `android/` (Kotlin, Gradle KTS, minSdk 29, targetSdk 35, package
`in.drishtivani.app`). It provides what a web page cannot: hands-free triggers from the hardware
volume keys and the earbud button, which keep working with the screen off and locked, plus an
SOS flow that works with no mobile data. See spec §1.4, §2.4 and "Phase 1" in
`docs/V2-FIXES-AND-WORKFLOW.md`.

> `in` is a Kotlin keyword, so Kotlin sources write the package as `` `in`.drishtivani.app ``.

## Build

Requirements: JDK 17 or newer (AGP 8.7), Android SDK platform 35 (Android Studio Ladybug or
newer installs both).

```sh
cd android
# The wrapper JAR is not committed. Generate it once with a local Gradle 8.10+,
# or just open android/ in Android Studio, which does this for you.
gradle wrapper --gradle-version 8.10.2
./gradlew testDebugUnitTest   # JVM unit tests (triggers, arbiter, hazard engine, YOLO decode, Wispr bubble, SOS gate)
./gradlew assembleDebug       # app/build/outputs/apk/debug/app-debug.apk
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

`local.properties` (with `sdk.dir=...`) is created by Android Studio, or set `ANDROID_HOME`.

Cloud questions need the Drishti proxy (`server/`). Build with
`./gradlew assembleDebug -PdrishtiProxyUrl=https://your-proxy.example` (or put
`drishtiProxyUrl=...` in `android/gradle.properties`). Without it, Ask answers "Cloud abhi
uplabdh nahi hai". The hazard detector needs the LiteRT YOLO model in
`app/src/main/assets/` (see `LiteRtYoloDetector`); without it the app runs with hazard alerts
off and logs "Detector model missing".

## Architecture

| Area                   | Class                                                             | Notes                                                                                                                                                                                                                                                                                                                   |
| ---------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Foreground service     | `service/DrishtiService`                                          | `LifecycleService`, types `camera\|microphone\|location`, persistent notification with a Stop action. Owns everything below.                                                                                                                                                                                            |
| Volume keys (primary)  | `MediaSessionCompat` + `VolumeProviderCompat` in `DrishtiService` | Remote playback, so the system sends volume keys to `onAdjustVolume` even with the screen off. `VolumeKeyAdapter` turns ±1/0 into press/release edges.                                                                                                                                                                  |
| Volume keys (fallback) | `service/DrishtiAccessibilityService`                             | `FLAG_REQUEST_FILTER_KEY_EVENTS`. Filters keys only while `DrishtiService` runs, so with Drishti off the keys behave normally.                                                                                                                                                                                          |
| Pattern decoding       | `triggers/PressPatternDetector`                                   | Pure Kotlin, injectable `Clock` and `Scheduler`, fully unit-tested.                                                                                                                                                                                                                                                     |
| Earbud button          | `triggers/MediaButtonPatternDetector`                             | Double press within 600 ms gives Ask. Same MediaSession.                                                                                                                                                                                                                                                                |
| Feedback               | `feedback/TriggerFeedback`                                        | A distinct haptic and `ToneGenerator` earcon per action, on the accessibility stream.                                                                                                                                                                                                                                   |
| Speech out             | `speech/AudioArbiter` + `speech/Speaker`                          | One owner of the speaker: DANGER > CAUTION > ANSWER > INFO, TTL per item, mic gate. TTS is hi-IN with en-IN fallback.                                                                                                                                                                                                   |
| Speech in              | **Wispr Flow only**                                               | No `SpeechRecognizer` anywhere. `ask/AskActivity` focuses a text field and `DrishtiAccessibilityService` taps the Wispr Flow bubble (`ask/wispr/BubbleLocator`), so Wispr Flow dictates into the field.                                                                                                                 |
| Ask                    | `ask/AskController` → `ask/AskActivity` → `ask/ProxyQueryHandler` | Over the lock screen: "Boliye" → bubble tap → text auto-submits after 1.2 s idle (`AutoSubmitDebouncer`) → the proxy's `/api/inspect` answers with the current camera frame (`FrameGrabber`). A missing bubble or accessibility service is explained by voice.                                                          |
| SOS                    | `sos/SosController`                                               | `LocationFetcher` → `SmsSender` → "Madad ka message bhej diya. 112 call karne ke liye volume up dabaiye." → **volume-up within 10 s** calls 112, volume-down or silence cancels (`SosConfirmGate`) → `EmergencyCaller`.                                                                                                 |
| Perception             | `perception/CameraController` → `HazardPerceptionPipeline`        | CameraX 1280×720, keep-only-latest → `AdaptiveFpsPacer` (faster while walking, slower on power save) → `LiteRtYoloDetector` (`YoloDecoder`) → `hazard/SpatialTracker` → `hazard/HazardEngine` (port of the web engine: TTC, persistence, corridor, ego-motion from `sensors/EgoMotionSensor`) → `hazard/HazardCallout`. |
| Hazard output          | `feedback/PannedEarcon` + `TriggerFeedback.hazard`                | Stereo-panned earcon toward the hazard (DANGER two 1 kHz pulses, CAUTION one softer pulse), haptics, then the ≤ 5-word alert at DANGER/CAUTION priority.                                                                                                                                                                |
| Settings               | `SettingsActivity`, `AccessibilityExplainActivity`                | TalkBack-first: 64 dp targets, headings, a live region instead of toasts.                                                                                                                                                                                                                                               |

### Trigger rules (PressPatternDetector)

- Volume-down pressed 3 times within 1200 ms: **Ask**. Fires on the third press.
- Volume-up pressed 3 times within 1200 ms: **Repeat the last answer**.
- Volume-down held for 3 s: **SOS**.
- Any other presses are ordinary volume changes. They are applied when the 1200 ms window
  closes, or on release if a key is still held. Pattern presses are consumed and never applied,
  so the volume ends where it started.
- Volume-up and volume-down held together (TalkBack's accessibility shortcut) is never acted on.
  Buffered presses are dropped, any SOS hold is cancelled, and in the accessibility path the
  chord's events are passed on unconsumed.
- After any action, every key must be released before a new pattern starts. So holding the
  third press does not also send SOS.

Known trade-off: while Drishti runs, single volume presses take effect up to 1.2 s late, and
holding a key does not ramp the volume (each hold counts as one step).

## Permissions and why

| Permission                                                                    | Why                                                                                 | When requested                                   |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------ |
| `RECORD_AUDIO`                                                                | Foreground-service type only; Drishti never records (Wispr Flow hears the question) | Settings → Allow permissions (required to start) |
| `CAMERA`                                                                      | Hazard perception with the screen off                                               | Settings                                         |
| `ACCESS_FINE_LOCATION` / `ACCESS_COARSE_LOCATION`                             | Location link in the SOS SMS                                                        | Settings                                         |
| `SEND_SMS`                                                                    | SOS SMS to saved contacts. Works without data                                       | Settings                                         |
| `CALL_PHONE`                                                                  | Call 112, only after the volume-up confirmation                                     | Settings                                         |
| `POST_NOTIFICATIONS` (13+)                                                    | The persistent service notification with Stop                                       | Settings                                         |
| `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_CAMERA`, `_MICROPHONE`, `_LOCATION` | Run the service with those types (install-time)                                     | —                                                |
| `VIBRATE`                                                                     | Trigger haptics (install-time)                                                      | —                                                |
| `BIND_ACCESSIBILITY_SERVICE` (on the service)                                 | Optional volume-key fallback, enabled by the user in system settings                | Via the explanation screen                       |

Not requested: `READ_CONTACTS` (the phone picker grants one-row access),
`ACCESS_BACKGROUND_LOCATION` (the service is started from the foreground with type `location`),
and `INTERNET` (nothing in Phase 1 uses the network; add it when cloud Q&A is ported).

Accessible permission handling:

- One dialog explains every missing permission in plain language before the system prompts
  appear.
- Results are announced through a polite live region.
- If Android stops showing the prompt, an "Open app settings" button appears.
- A trigger that lacks a permission plays the error earcon and says which permission is missing.
- The service starts only the foreground types whose permissions are granted. Android 14
  otherwise throws. It refuses to start without the microphone.

## Play Store policy notes

- **Foreground service types (Android 14+):** declare `camera`, `microphone` and `location`.
  The Play Console form needs a justification for each, and a video. Use "assistive app for
  blind users: continuous hazard detection from the camera, a hands-free voice question, and
  location for SOS while the screen is off". Each type is used only while its feature is
  active, and the service is started only from a visible activity.
- **Accessibility service:** the declaration sets `isAccessibilityTool="true"`. That is allowed
  for apps whose main purpose is helping people with disabilities, which exempts it from the
  prominent-disclosure consent flow required of non-tools. Even so, the app shows
  `AccessibilityExplainActivity` before sending the user to settings. The service uses only
  key-event filtering (no event types, `canRetrieveWindowContent="false"`). The
  Permissions Declaration Form must state that it reads volume keys only.
- **SMS and Call Log permissions policy:** `SEND_SMS` is a restricted permission. Drishti is not
  the default SMS handler, so it needs an exception. Apply under "Safety and emergency: sending
  emergency/SOS messages" in the Permissions Declaration Form. The app sends SMS only during a
  user-triggered SOS (a 3 s hold or Test SOS), and only to contacts the user saved.
- **`CALL_PHONE`:** used only after the user presses volume-up to confirm 112. Not restricted,
  but describe it in the privacy policy.
- **`RECORD_AUDIO`:** only for the foreground-service type "microphone"; Drishti never records.
  Consider moving to type `mediaPlayback` (the app runs a MediaSession) and dropping it.
- **Accessibility service:** besides volume keys, it reads **only Wispr Flow's windows**, only
  during Ask, to tap the bubble. Declare this in the accessibility disclosure, and check that
  automating Wispr Flow's bubble is allowed by Wispr Flow's terms.
- **Data safety:** location goes only into the SOS SMS. Ask sends the question text and one
  camera frame to your Drishti proxy (then Gemini); nothing is stored.

## Manual test checklist (Phase 1 exit test)

Setup: a real phone running Android 10 or newer, a SIM card, TalkBack on, one emergency contact
saved, all permissions allowed, and Drishti started from settings.

1. [ ] **Triple press, screen off and locked, 20 of 20.** Lock the phone and wait for the screen
       to go off. Press volume-down 3 times quickly. Expect the Ask earcon and haptic, "Boliye",
       and the Wispr Flow bubble starting by itself. Say "saamne kya hai"; about 1.2 s after you
       stop, hear a cloud answer about the scene. Repeat 20 times. If the bubble is not tapped,
       expect the spoken fix-it line (Wispr Flow off / Drishti accessibility off).
2. [ ] **Volume restored.** Before and after the 20 tries, the media and accessibility volumes
       are unchanged.
3. [ ] **Single presses still work.** One volume-up press raises the volume once, after about
       1.2 s. Two presses raise it two steps.
4. [ ] **Repeat.** Volume-up 3 times repeats the last answer. With no answer yet, it says
       "अभी तक कोई जवाब नहीं है".
5. [ ] **TalkBack chord untouched.** Hold volume-up and volume-down together for 3 s. TalkBack
       toggles as usual, Drishti does nothing, and there is no SOS.
6. [ ] **SOS.** Hold volume-down for 3 s with the screen off. Expect the SOS haptic and tone,
       then within about 10 s the contact receives an SMS with a working Google Maps link. Repeat
       in airplane mode with only the cellular radio on (no data): the SMS is still sent.
7. [ ] **112 prompt.** After SOS, hear the prompt to press volume-up. Press volume-down, or
       wait 10 s: no call. (Only on a test line, or use Test SOS, which never dials: press
       volume-up and hear the test message instead of a call.)
8. [ ] **Test SOS button.** The contact gets an SMS marked "TEST, please ignore". There is no
       call even after volume-up.
9. [ ] **Earbud.** With wired or Bluetooth earbuds, a double press asks. A single press does
       nothing harmful.
10. [ ] **30 minutes screen-off.** Leave the phone locked for 30 min with the service running.
        The triple press still works, the notification is still shown, and the camera still runs
        (logcat `HazardPipeline` keeps logging frames, and a car approaching still alerts).
11. [ ] **Stop.** "Stop Drishti" in the notification stops the service. Volume keys behave
        normally again, including with the accessibility fallback enabled.
12. [ ] **TalkBack walk-through.** Every control on both screens is reachable by swiping, has a
        spoken label, and the headings are navigable.

## Not done yet

- The Kotlin code has not been compiled in this repository's environment (no Android SDK).
  Build it in Android Studio and run `./gradlew testDebugUnitTest` first.
- The Wispr Flow package id (`com.wispr.flowapp`) and bubble heuristics in `BubbleLocator`
  must be checked against the installed Wispr Flow app; the bubble may not show over the
  lock screen, in which case the user must unlock first.
- Ask answers come from the cloud only; the on-device intent router and memory are not ported.
- Alert phrases are composed in hi/gu/en (the web app speaks ten languages).
- Indic TTS: the Android app uses the device TTS; the web app's Sarvam voices are not wired here.
- No boot auto-start: Android forbids camera and microphone access from a foreground service
  started at boot. The service resumes when the settings screen opens if it was left on.

## Assumption to verify on devices

AOSP `MediaSessionService` dispatches volume keys to the active remote session as ±1 on every
key-down, including autorepeat while held, and as 0 on key-up. `VolumeKeyAdapter` relies on the
0 to detect release. Some OEM builds route volume keys differently, especially on Android 12+.
On those phones, use the accessibility fallback; checklist item 1 shows which path a phone
needs. The silent `AudioTrack` loop keeps Drishti the most recent audio player, which Android
uses to route media buttons.
