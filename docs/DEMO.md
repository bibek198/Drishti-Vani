# Real-world testing and demo guide

How to test Drishti-Vani on real devices and record a demo that shows it working in the
world, not just in a browser tab.

- **Phone URL:** https://bibek198.github.io/Drishti-Vani/ (HTTPS, nothing to install)
- **Laptop:** `docker compose up --build` → http://localhost:3000

## 1. What you need

| Item                                         | Why                                                           | Notes                                                                                                                                                    |
| -------------------------------------------- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Android phone + Chrome**                   | Main test device                                              | Web Speech (`hi-IN`) and vibration both work. iPhone Safari has no vibration and less reliable speech recognition. A mid-range phone is the honest test. |
| **Mac + Chrome + webcam**                    | Desktop / Wispr Flow demo                                     | Run via Docker or `npm run dev`.                                                                                                                         |
| **Wispr Flow** (installed, signed in)        | Primary voice input on desktop                                | Dictation types into the app's hidden input; no Enter needed.                                                                                            |
| **One earbud or bone-conduction headphones** | Realistic for a blind user; stops the speaker feeding the mic | The app already blocks its own echo, but this keeps the room quiet.                                                                                      |
| **Small Bluetooth speaker** (filming only)   | So the audience hears replies                                 | Pair to the phone only while recording.                                                                                                                  |
| **Neck lanyard or chest phone mount**        | Hands-free, camera facing forward                             | Hold the phone at chest height, not waist.                                                                                                               |
| **Props**                                    | Things COCO-SSD recognises                                    | Water bottle, chair, cup, backpack, a laptop, a person walking in.                                                                                       |
| **₹100 / ₹500 note, medicine strip**         | Cloud reading demo                                            | Needs the Gemini key (below).                                                                                                                            |
| **Safe "vehicle"**                           | Emergency alert demo                                          | See section 4. Never real traffic.                                                                                                                       |
| **Second phone or camera**                   | Film the scene                                                | Combine with the phone's screen recording later.                                                                                                         |
| **Gemini key** (optional)                    | Currency / medicine reading                                   | Google AI Studio. Restrict it to `https://bibek198.github.io/*` and `http://localhost:3000/*`. Set `VITE_GEMINI_MODEL` to a current Flash model.         |

Turning the cloud on for the live site: repo **Settings → Secrets and variables → Actions**.
Add secret `VITE_GEMINI_API_KEY`, add variable `VITE_GEMINI_MODEL`, then push or re-run CI.
The key is readable in the public site, which is why the domain restriction matters. Without a
key the cloud buttons say **"key not set"**; that is fine to show.

## 2. First-run setup on the phone

1. Open the phone URL in Chrome. Allow **camera** and **microphone**.
2. Wait for the green **CAMERA ACTIVE • SILENT WATCHING** pill (first load downloads the model;
   later loads are fast). You feel one short buzz.
3. Tap anywhere once. This enables sound. In the header choose **Web Speech** (on phones it is
   in the second header row), then tap the big **Ask** button and speak. For continuous
   listening, open **Settings → Hands-free listening**. Pick **Settings → Voice language**
   to match how you speak (Hindi, Gujarati, or English + Hinglish).
4. Optional: collapse the **Simulator controls** panel to give the camera more room.

## 3. Test protocol (run before filming)

Do these in order. Each has an expected result; note anything different.

| #   | Do                                                                                 | Expect                                                                                                             |
| --- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| 1   | Walk for 2 minutes without speaking                                                | **Total silence.** No beeps, no narration.                                                                         |
| 2   | Face a chair and a bottle. Say _"Samne kya hai?"_                                  | Short Hindi summary (e.g. _"Kursi samne, bottle daayein."_). Boxes on screen match. Double buzz when it hears you. |
| 3   | Look at the bottle, turn away, wait 4 s. _"Bottle kahan hai?"_                     | _"4 second pehle bottle aapke … tha."_                                                                             |
| 4   | Stand facing a chair in the middle. _"Rasta saaf hai?"_                            | _"Rasta saaf nahi hai, samne kursi hai. … side se nikal sakte hain."_                                              |
| 5   | Same scene, Gujarati: _"Aagal rasto saaf che?"_; English: _"Is the path clear?"_   | Answer comes back in the same language.                                                                            |
| 6   | _"Parda lagao"_                                                                    | Screen goes black with a shield, long buzz, _"Parda laga diya, camera band."_                                      |
| 7   | _"Samne kya hai?"_ while the curtain is on                                         | _"Parda laga hai, camera band hai."_ (it cannot see)                                                               |
| 8   | _"Parda hatao"_                                                                    | Camera returns.                                                                                                    |
| 9   | Ask something, then talk over the reply                                            | Reply stops immediately; your new question is answered.                                                            |
| 10  | Emergency (section 4)                                                              | Beep + _"Rukiye! Samne gaadi aa rahi hai!"_, red screen, strong vibration. Only one alert per 3 s.                 |
| 11  | Clap, play a horn sound, chat nearby without asking anything                       | **No reply.**                                                                                                      |
| 12  | Dim the room. _"Rasta saaf hai?"_                                                  | _"Roshni bohot kam hai, camera light on karein."_, never "clear" in the dark.                                      |
| 13  | _"Theek hai"_ / _"Okay"_                                                           | Silence (acknowledgements are not questions).                                                                      |
| 14  | Hold up a note: _"Yeh note kitne ka hai?"_                                         | With key: denomination. Without key: _"Cloud seva abhi uplabdh nahi hai."_ and **KEY NOT SET** on screen.          |
| 15  | Desktop: open http://localhost:3000, dictate _"Bottle kahan hai?"_ with Wispr Flow | Same answers as the phone; transcript shows the query.                                                             |

If speech is not recognised, check the badge says **ON**, speak a little closer, and include a
question word (_kya, kahan, rasta, where, what_). Background chatter without those words is
ignored on purpose.

## 4. Emergency alert, safely

The alert fires for a car, truck, bus, motorcycle or bicycle in the **centre** of the frame whose
box grows quickly. Options, safest first:

1. **Video on a screen:** play a dash-cam or street clip of a car driving straight at the camera,
   full-screen on a laptop or TV. Hold the phone 30–50 cm from the screen, centred. The detector
   sees the car and the box grows as it approaches.
2. **Bicycle in a closed space:** someone walks a bicycle steadily toward the phone in a corridor
   or empty parking area, with a spotter. No riding at speed toward a person.
3. **Hazard check button:** only enabled while a real vehicle is detected (e.g. the car video
   is on screen); it then runs the alert on that vehicle. It never fires with nothing in view.

Never test with real traffic or with a blindfolded person near vehicles.

## 5. Recording the demo

- Start the phone's **screen recorder with internal audio** so the HUD and spoken replies are
  captured cleanly.
- Film the scene from a second phone at the same time (shows the real corridor, the lanyard,
  the user speaking).
- Edit as picture-in-picture: scene full-frame, phone screen in a corner.
- Record in a quiet place first, then repeat one segment in a noisy place to show gating.

### Suggested storyboard (about 2.5 minutes)

| Time      | Scene                                                                                                                                      |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 0:00–0:15 | **Problem:** assistive apps narrate constantly; blind users need quiet and safety.                                                         |
| 0:15–0:35 | **Silent walk:** corridor, phone on lanyard, nothing spoken for 15 s.                                                                      |
| 0:35–1:05 | **Path check:** _"Samne rasta saaf hai?"_ → blocked + detour. Show the transcript latency.                                                 |
| 1:05–1:35 | **Memory + languages:** bottle recall after turning away; a Gujarati question.                                                             |
| 1:35–2:00 | **Emergency:** car video or bicycle → beep, alert, red screen.                                                                             |
| 2:00–2:15 | **Privacy:** _"Parda lagao"_ → screen black, voice confirms.                                                                               |
| 2:15–2:35 | **Desktop + Wispr Flow:** code-mixed dictation; the evaluator HUD and test bench.                                                          |
| 2:35–2:50 | **Numbers:** 85 ms mic re-arm, 0 echo self-triggers in 20 cycles, no memory growth over 5 minutes, WCAG AAA contrast (from `npm run e2e`). |

## 6. Troubleshooting

| Symptom                    | Fix                                                                                                  |
| -------------------------- | ---------------------------------------------------------------------------------------------------- |
| Stuck on "INITIALIZING"    | Allow camera in site settings; first load needs internet for the model.                              |
| "CAMERA NEEDS HTTPS"       | Use the GitHub Pages URL or `localhost`, not a LAN IP.                                               |
| No sound                   | Tap the screen once; check the phone is not on silent; Bluetooth speaker connected.                  |
| Badge says WEB SPEECH: OFF | Tap the badge twice (off/on), or reload and allow the microphone.                                    |
| Answers twice              | Only one input should run: Wispr Flow on desktop, Web Speech on the phone.                           |
| Low FPS (see HUD strip)    | Close other apps; keep the phone cool; good lighting helps detection.                                |
| Port 3000 busy (Docker)    | Stop whatever uses it, or change the left side of `ports` in `docker-compose.yml`, e.g. `3100:3000`. |
