# Drishti-Vani v2: Fixes, Final Workflow and Implementation Prompt

Audience: the engineers (or coding agent) building v2. This document has three parts:

1. **Why the current build fails.** Root causes, traced to specific code.
2. **The final v2 workflow.** The build pipeline, extended with memory, triggers and Indian context.
3. **The implementation prompt.** Paste it into a coding agent as-is.

---

## Part 1: Root causes in the current build

### 1.1 Weak object detection, especially for Indian objects

| Cause                                                                                                                                                                                                                                          | Where                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| COCO-SSD `lite_mobilenet_v2` is the weakest COCO-SSD variant: low recall on small, blurred or partly hidden objects.                                                                                                                           | [detector.ts](../src/engine/vision/detector.ts) `loadCocoSsdDetector` |
| It has only the 80 COCO classes. It has no auto-rickshaw, e-rickshaw, tempo, tractor, handcart, pothole, open drain or manhole, speed breaker, stairs, pole, divider or hawker cart. An auto shows up as "car" or "motorcycle", or not at all. | same                                                                  |
| `MAX_DETECTIONS_PER_FRAME: 5`: busy Indian streets have far more than 5 objects, so the vehicle that matters can be dropped.                                                                                                                   | [constants.ts](../src/config/constants.ts)                            |
| `MIN_DETECTION_CONFIDENCE: 0.6` is too high for a lite model. Real vehicles that are moving fast (and so blurred) often score 0.4–0.6 and are thrown away.                                                                                     | same                                                                  |
| Inference runs on the main thread at 4 FPS. A vehicle moving at 30 km/h covers more than 2 m between frames.                                                                                                                                   | `INFERENCE_INTERVAL_MS: 250`                                          |
| Frames are squashed to 640×480 whatever the camera's aspect ratio is, which distorts shapes and blurs text for OCR.                                                                                                                            | [frameCapture.ts](../src/engine/cloud/frameCapture.ts)                |

### 1.2 The alarm fires randomly but stays silent during real danger

| Cause                                                                                                                                                                                                                                                                                                                                                                                                                  | Effect                                  |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| **Absolute area rate** (`ΔA/Δt ≥ 0.12`) is used instead of time-to-collision. A distant vehicle approaching fast barely changes absolute area, so it is missed. A nearby parked car whose box jitters by ±5% crosses 0.12/s, so it triggers.                                                                                                                                                                           | Misses real danger, fires on false ones |
| **`CRITICAL_PROXIMITY_AREA > 0.4` fires on any big vehicle box in the centre**, even a parked or stationary car, or a car on a poster or TV.                                                                                                                                                                                                                                                                           | Random alarms                           |
| **Fires on a single frame.** EMA with α=0.6 over 2 samples is almost no smoothing, and there is no "N of M frames" persistence check.                                                                                                                                                                                                                                                                                  | Random alarms                           |
| **Label flicker bypasses the cooldown.** The tracker matches only same-label boxes ([spatialBuffer.ts](../src/engine/vision/spatialBuffer.ts)), so a car that flickers to "truck" becomes a new track with a different class. That satisfies the cooldown exception in `isSuppressed` ([looming.ts](../src/engine/vision/looming.ts)), and the alarm re-fires. COCO-SSD flips between car, truck and bus all the time. | Repeated alarms                         |
| **CENTER sector only.** A vehicle crossing from the left or right is ignored until it is already in front of the user.                                                                                                                                                                                                                                                                                                 | Misses real danger                      |
| **Vehicles only.** Stairs, drops, potholes, poles, head-height obstacles, dogs and cattle never alert.                                                                                                                                                                                                                                                                                                                 | Misses real danger                      |
| **Ego-motion is ignored.** When the user walks toward a parked car, its box grows, and the app announces "vehicle approaching".                                                                                                                                                                                                                                                                                        | Wrong message                           |
| **Tone and speech depend on a user gesture having unlocked audio.** On a chest-mounted phone the screen sleeps, the browser throttles or suspends the camera and rAF loop, and alerts stop. No Wake Lock is used.                                                                                                                                                                                                      | Silent during danger                    |

### 1.3 No memory

The spatial buffer forgets everything after 8 seconds (`DECAY_HORIZON_TTL_MS`) and is wiped by the privacy curtain. Positions are stored relative to the camera, so after the user turns, "bottle on your right" is wrong. Nothing persists across sessions: no places, no saved objects, no conversation history.

### 1.4 Input a blind user cannot operate

The Ask button needs the user to find a spot on the screen. A web page **cannot read the hardware volume keys** (Android Chrome and iOS Safari never deliver them to web pages). So triple-pressing volume **requires a native Android app**. See §2.4.

### 1.5 Other problems found

- `gemini-1.5-flash` is retired. Move to the current Gemini Flash model.
- `VITE_GEMINI_API_KEY` is **embedded in the client bundle**, so anyone can extract it. Route calls through a small backend proxy.
- The VLM prompt gets only the question and the image. It does not get the tracked objects, the user's location or memory, or the previous turn, so follow-up questions ("and on its left?") fail.
- Speech uses Web Speech voices, which are poor or missing for Gujarati and most Indian languages on many phones. Only 3 languages are supported.

---

## Part 2: Final v2 workflow

### 2.1 Pipeline

```
 TRIGGERS (hands-free)                        SENSORS
 ├─ Volume-key triple press (Android native)  ├─ Chest camera (CameraX, 720p, 10–15 FPS)
 ├─ Earbud media button (single/double)       ├─ IMU: accelerometer, gyro, compass
 ├─ Wake word "Drishti" (on-device)           ├─ GPS / Wi-Fi location
 └─ Shake / back-tap (fallback)               └─ Microphone (ambient: horns, sirens)
                │                                          │
                ▼                                          ▼
 ┌──────────────────────────────────────────────────────────────────────┐
 │ PERCEPTION ENGINE (on-device, foreground service, screen-off safe)   │
 │  • Detector: YOLO11n / YOLOv8n fine-tuned on Indian classes (LiteRT  │
 │    int8, GPU/NNAPI delegate)                                         │
 │  • Tracker: ByteTrack (class-agnostic IDs; label = majority vote)    │
 │  • Depth: Depth-Anything-V2-Small at 2–3 FPS → metres + drop-offs    │
 │  • Ego-motion: IMU + optical flow → walking / still / turning        │
 │  • Scene: indoor/outdoor + room/place type every 2 s                 │
 └──────────────────────────────────────────────────────────────────────┘
                │
                ▼
 ┌──────────────────────────────────────────────────────────────────────┐
 │ SPATIAL SCENE REPRESENTATION (world-anchored)                        │
 │  objects{id, class, distance_m, bearing_deg (compass), velocity,     │
 │          TTC_s, first_seen, last_seen}   relationships(on/near/left) │
 └──────────────────────────────────────────────────────────────────────┘
        │                         │                          │
        ▼                         ▼                          ▼
 ┌───────────────┐   ┌───────────────────────────┐   ┌────────────────────────┐
 │ MEMORY        │   │ HAZARD DETECTION (fast)   │   │ ON-DEMAND Q&A (VLM)    │
 │ L1 working    │◄─►│ TTC + persistence + tiers │   │ frame + scene graph +  │
 │    (30 s)     │   │ runs every frame, never   │   │ memory + last 3 turns  │
 │ L2 session    │   │ waits for network         │   │ → backend proxy →      │
 │    (place)    │   │                           │   │ Gemini Flash           │
 │ L3 long-term  │   └───────────────────────────┘   │ offline: local answers │
 │    (IndexedDB/│              │                    └────────────────────────┘
 │     Room DB)  │              │                              │
 └───────────────┘              ▼                              ▼
 ┌──────────────────────────────────────────────────────────────────────┐
 │ AUDIO OUTPUT ARBITER  (DANGER > CAUTION > ANSWER > INFO)             │
 │  earcon <100 ms → stereo-panned to hazard side → short Indic TTS     │
 │  + haptic pattern.  Bone-conduction earphones recommended.           │
 └──────────────────────────────────────────────────────────────────────┘
```

### 2.2 Hazard engine (replaces area-rate looming)

1. **Time-to-collision from box scale.** Use `s = sqrt(area)` and `TTC = s / (ds/dt)`, computed by linear regression over the last 6–8 samples (not 2). Where depth is available, use `TTC = distance / closing_speed`.
2. **Compensate for ego-motion.** Subtract the user's own forward speed (from the IMU step rate, about 0.7 m per step). Then a stationary object the user walks toward becomes an **obstacle** alert ("pole ahead, 3 steps"), not a "vehicle approaching" alert.
3. **Require persistence.** An alert fires only when the condition holds in **at least 3 of the last 4 frames** on the **same track ID**.
4. **Corridor, not a centre strip.** The danger zone is the walking corridor projected forward, plus lateral entry: any object whose trajectory crosses the corridor within TTC < 3 s, approaching from the left or the right.
5. **Three tiers:**
   - **DANGER** (TTC < 2 s, or drop-off < 1.5 m): double 1 kHz tone + "Ruko! Baayein se bike!" + strong vibration. Pre-empts everything.
   - **CAUTION** (TTC 2–4 s, obstacle < 2 m, head-height object): single soft tone + short phrase.
   - **INFO**: only when the user asks.
6. **Cooldown per track ID, not per label.** A label change on the same track can never re-fire the alarm. A different track with higher severity may still fire.
7. **Hazard classes:** vehicles (car, bus, truck, auto-rickshaw, e-rickshaw, motorcycle/scooter, bicycle, cycle-rickshaw, tractor, handcart), animals (cow, buffalo, dog), and ground hazards (pothole, open drain/manhole, speed breaker, stairs up/down, kerb/drop-off, water-logging, construction debris). Also head-height obstacles (branches, wires, signboards, truck tailboards), poles and bollards.
8. **Audio cue fusion (optional, Phase 3).** A horn or siren classifier (YAMNet) can raise a CAUTION to DANGER only when a vehicle track also exists. It never fires on sound alone, because Indian traffic honks constantly.

### 2.3 Memory model (answers "where am I, what's around me")

| Layer                  | Holds                                                                                                                                                                                                 | Lifetime                               | Example query                                                                        |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------ |
| **L1 Working**         | Every tracked object with a **world bearing** (compass-anchored) and distance                                                                                                                         | 30 s rolling                           | "Bottle kahan hai?" → "Aapke daayein, do kadam." Stays correct after the user turns. |
| **L2 Session / Place** | The current place: GPS for outdoors; for indoors, the room type plus visual place fingerprints (image embeddings). Includes the objects seen in this place and where the user is sitting or standing. | Until the user leaves the place        | "Main kahan baitha hoon?" → "Living room mein sofa par, TV saamne hai."              |
| **L3 Long-term**       | Named places ("my home", "office"), a saved layout of each place, user-labelled objects ("this is my medicine box"), known faces (opt-in), preferences, emergency contacts                            | Persistent and encrypted on the device | "Meri dawai ka dabba kahan rakha tha?" → "Kitchen shelf, kal shaam 7 baje."          |

- **Self-localisation:** each place stores where the user usually sits or stands, relative to anchors such as the sofa, door or window. On entry, the app matches the place's fingerprint and says where the user is, but only when asked or when the place changes.
- **Teach mode:** "Drishti, yeh mera chashma hai" saves an embedding and a label to L3.
- **Privacy:** all memory stays on the device. Faces and documents are blurred before any cloud call. Provide "Drishti, sab bhool jao" (forget everything), plus per-place delete. Follow DPDP Act 2023 (consent, purpose limitation, deletion on request).

### 2.4 Hands-free triggers

| Trigger                         | Action                                                              | Implementation                                                                                                                                                                                                                                                               |
| ------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Volume-down ×3 within 1.2 s** | Start listening (Ask)                                               | **Android native.** Use a foreground service with a `MediaSession` and a `VolumeProviderCompat`, which receives volume keys even with the screen off. Consume the presses and restore the volume. Fallback: an `AccessibilityService` with `FLAG_REQUEST_FILTER_KEY_EVENTS`. |
| Volume-up ×3                    | Repeat the last answer                                              | same                                                                                                                                                                                                                                                                         |
| Volume-down **hold 3 s**        | **SOS**: SMS live location to emergency contacts, offer to call 112 | same + `SmsManager` (works without mobile data)                                                                                                                                                                                                                              |
| Earbud play/pause ×2            | Ask                                                                 | `MediaSession` callbacks (also works on the web via the Media Session API, as the web-demo fallback)                                                                                                                                                                         |
| Wake word "Drishti"             | Ask                                                                 | On-device wake-word engine (Porcupine or openWakeWord). Off by default to save battery.                                                                                                                                                                                      |
| iOS                             | Ask                                                                 | No public volume-key API. Use Back Tap → Shortcut → App Intent, Siri ("Hey Siri, ask Drishti"), or the earbud button.                                                                                                                                                        |

Every trigger confirms with a short haptic and an earcon, so the user knows they were heard. The triggers must not conflict with TalkBack: the Vol-up + Vol-down chord is left to TalkBack.

### 2.5 India-specific requirements

- **Languages:** Hindi, Gujarati, Marathi, Tamil, Telugu, Bengali, Kannada, Malayalam, Punjabi and Indian English, including code-mixed speech (Hinglish and similar). STT and TTS through Bhashini or Sarvam AI, or AI4Bharat IndicTTS/IndicConformer on the device. Web Speech voices are only a fallback.
- **Natural Indian phrasing:** count distance in steps ("teen kadam") and give direction as left/right/ahead. Offer clock-face directions as an option. Use landmarks ("mandir ke paas").
- **Currency mode:** an on-device classifier for every current ₹ note and coin, including old and new series and worn or folded notes. It can count a handful: "kul 370 rupaye".
- **Reading:** medicine strips (name, strength, expiry, MRP), bus route numbers in Devanagari or regional scripts, railway and metro displays, shop signs, and Aadhaar/PAN cards (read locally, never uploaded).
- **Low-end phones and patchy networks:** target a ₹10–15k Android phone with 4 GB RAM and Android 10+. The hazard pipeline must run fully offline. Cloud Q&A uses about 60 KB JPEGs, a 5 s timeout, and a spoken offline fallback.
- **Heat and battery:** adaptive FPS (15 when walking, 5 when still, 2 when the battery is below 20%), thermal-throttle monitoring, and about 4 hours of continuous use on a 5000 mAh battery.
- **Monsoon and night:** a low-light warning plus torch auto-assist, and water-logging/puddle detection.
- **Navigation (Phase 3):** walking directions from Mappls (MapmyIndia) or Google Maps, given as turn-by-turn landmark speech.

---

## Part 3: Phased plan and acceptance tests

| Phase                                          | Scope                                                                                                                                                        | Exit test                                                                                                                                         |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| **P0: Fix the alarm** (1 week)                 | TTC engine, persistence, per-track cooldown, class-agnostic tracker, ego-motion gate, Wake Lock, backend proxy for the API key, current Gemini model         | On 30 recorded Indian street clips: **recall ≥ 95%** on real approaching vehicles, **≤ 1 false alarm per 10 min** of walking past parked vehicles |
| **P1: Native Android + triggers** (2–3 weeks)  | Kotlin + CameraX + LiteRT. Foreground service, volume triple-press, SOS, earbud button                                                                       | Triple press starts listening with the screen off and locked, in 20 of 20 tries. Alerts still fire after 30 min of screen-off use                 |
| **P2: Indian detector** (3–4 weeks)            | Fine-tune YOLO11n on the IDD (India Driving Dataset) plus a custom set of more than 5k images: autos, e-rickshaws, cattle, potholes, drains, stairs, ₹ notes | **mAP50 ≥ 0.70** on the Indian validation set. Auto-rickshaw recall ≥ 90%. Runs at ≥ 10 FPS on the reference ₹12k phone                           |
| **P3: Memory + depth + languages** (3–4 weeks) | L1/L2/L3 memory, world bearings, teach mode, depth-based drop-offs, Indic STT/TTS, currency mode                                                             | "Where am I sitting?" is correct in ≥ 9 of 10 trials across 3 rooms. Stair-down is detected at ≥ 1.5 m in ≥ 95% of trials                         |
| **P4: Field trial**                            | 10–20 blind users through a partner organisation in Gujarat or Maharashtra                                                                                   | SUS ≥ 75. Zero missed DANGER events in logged walks                                                                                               |

---

## Part 4: Implementation prompt (paste into a coding agent)

```text
You are a senior mobile + computer-vision engineer. Upgrade "Drishti-Vani", an assistive app
for blind users in India, from its current React/TF.js web prototype (this repo) to a v2 that
is safe, hands-free, memory-aware and India-first. Read docs/V2-FIXES-AND-WORKFLOW.md fully
before writing code; it is the spec. Work in the phases below, committing after each, and do
not start a phase until the previous phase's acceptance tests pass.

CONTEXT: KNOWN DEFECTS IN THE CURRENT CODE (fix all of them)
1. src/engine/vision/looming.ts uses absolute area rate (ΔA/Δt ≥ 0.12) and a 40% area
   threshold. This fires on parked cars and box jitter, and misses distant fast vehicles.
   Replace it with time-to-collision: s = sqrt(area), TTC = s / (ds/dt), with ds/dt from a
   least-squares fit over the last 6–8 samples. When depth exists, use distance / closing
   speed.
2. Alerts fire on a single frame. Require the condition in ≥ 3 of the last 4 frames on the
   same track.
3. src/engine/vision/spatialBuffer.ts matches tracks only by identical label, so car↔truck
   flicker creates a new track that bypasses the cooldown in LoomingDetector.isSuppressed.
   Make tracking class-agnostic (ByteTrack-style IoU + Kalman), take the label by majority
   vote over the track's history, and apply the cooldown per track ID.
4. Hazards are CENTER-sector and vehicle-only. Use a walking corridor with lateral-entry
   prediction, and add the animal, ground-hazard and head-height classes listed in §2.2.
5. Ego-motion is ignored. Estimate walking speed from IMU step cadence. If an object's
   closing speed ≈ user speed, it is a static OBSTACLE ("pole ahead, 3 steps"), never
   "vehicle approaching".
6. Alerts die when the screen sleeps. Web demo: navigator.wakeLock + visibilitychange
   handling. Android: foreground service with a persistent notification.
7. VITE_GEMINI_API_KEY ships in the client bundle. Add a minimal backend proxy (Node or
   Cloud Function) with per-device rate limiting. Replace the retired gemini-1.5-flash with
   the current Gemini Flash model, and make the model name a server config value.
8. COCO-SSD lite (80 classes, max 5 boxes, min score 0.6, 4 FPS) is too weak. Raise the max
   boxes to 20 and drop the min score to 0.35 for tracking, but keep a 0.5 floor for
   speaking. Then replace the model entirely in Phase 2.
9. Frame capture squashes the aspect ratio. Letterbox instead, and send 1280px crops for
   OCR-type queries.

PHASE 0: HAZARD ENGINE REWRITE (keep the web app working)
- New module src/engine/safety/hazardEngine.ts implementing §2.2: TTC, persistence,
  corridor, ego-motion gate, DANGER/CAUTION tiers, per-track cooldown (3 s), severity
  pre-emption.
- Alert text: ≤ 5 words, with direction ("Ruko! Daayein se auto!"), in the user's chosen
  language. An earcon plays within 100 ms of the decision, stereo-panned to the hazard side
  (Web Audio StereoPannerNode).
- Unit tests: a parked car while the user walks toward it → OBSTACLE, not VEHICLE. Box
  jitter ±8% → no alert. A distant vehicle closing with TTC 1.8 s → DANGER. A label flip on
  the same track → no re-fire. Lateral crossing from the left → DANGER, panned left.
- Add an offline replay harness: run the engine on recorded JSON detection logs and on
  videos, and report recall and false alarms per minute.

PHASE 1: NATIVE ANDROID SHELL (Kotlin, minSdk 29)
- CameraX at 720p, LiteRT (TFLite) with GPU delegate and NNAPI fallback, and a
  foreground service (type camera|microphone) so perception and hazards keep running with
  the screen off.
- Volume keys: in the foreground service, an active MediaSessionCompat with
  VolumeProviderCompat. Triple-press volume-down within 1200 ms → Ask. Triple-press
  volume-up → repeat the last answer. Hold volume-down 3 s → SOS: SMS a maps link with
  live location to saved contacts via SmsManager (no data needed), then speak "112 call
  karun?" and dial on confirmation. Consume these presses so the volume does not change.
  Fallback: an AccessibilityService with FLAG_REQUEST_FILTER_KEY_EVENTS, with a clear
  user-facing explanation. Never intercept the Vol-up + Vol-down chord (TalkBack uses it).
- Earbud media button double-press → Ask. Optional on-device wake word "Drishti".
- Every trigger: haptic + earcon confirmation. The whole app must be fully usable with
  TalkBack on and with the screen off.
- Port the TS logic (hazard engine, intent router, response composer) to Kotlin, or share
  it via a single tested spec. Keep the web build as the judge/demo version, with the Media
  Session API standing in for volume keys.

PHASE 2: INDIA-TRAINED DETECTOR
- Fine-tune YOLO11n (fall back to YOLOv8n) on IDD (India Driving Dataset, IIIT-H) plus a
  custom pedestrian-eye-level dataset (≥ 5k images, chest height, Indian streets, homes,
  markets, railway stations). Classes: person, car, bus, truck, auto_rickshaw, e_rickshaw,
  motorcycle_scooter, bicycle, cycle_rickshaw, tractor, handcart, cow_buffalo, dog, pole,
  bollard, pothole, open_drain_manhole, speed_breaker, stairs_up, stairs_down, kerb_drop,
  water_logging, debris, low_branch_wire, signboard_low, door, chair, table, sofa, bed,
  bottle, glass_cup, plate, phone, keys, spectacles, bag, medicine_strip, currency_note,
  coin, plus the remaining useful COCO indoor classes.
- Export to int8 LiteRT. Targets: ≥ 10 FPS and < 120 ms latency on a ₹12k reference phone
  (4 GB RAM). mAP50 ≥ 0.70 on the held-out Indian validation set. Auto-rickshaw recall
  ≥ 90%.
- Run Depth-Anything-V2-Small (or MiDaS small) at 2–3 FPS for distance in metres and for
  drop-off / stair-down detection from ground-plane discontinuity.
- Adaptive FPS: 15 when walking, 5 when still, 2 when the battery is below 20% or the phone
  is thermally throttled.

PHASE 3: MEMORY, LOCATION, LANGUAGES, Q&A
- Memory per §2.3:
  L1 working memory (30 s), with world-anchored bearings from the rotation-vector sensor so
  directions stay right after the user turns.
  L2 place memory: GPS outdoors; indoors, room type plus image-embedding place fingerprints.
  It records where the user is sitting or standing relative to anchors (sofa, door, TV).
  L3 long-term: encrypted Room DB / IndexedDB holding named places, layouts, user-taught
  objects ("Drishti, yeh mera chashma hai"), opt-in known faces, preferences and contacts.
- Questions that must work: "Main kahan hoon?", "Main kahan baitha hoon?", "Mera phone
  kahan rakha tha?", "Saamne kya hai?", "Darwaza kis taraf hai?", "Yeh kitne ka note hai?",
  "Is dawai ki expiry kya hai?", "Kaun si bus aa rahi hai?". Follow-ups referring to the
  previous answer must also work.
- VLM call (via the proxy): send the frame, the current scene graph (objects with distance
  and bearing), the place context from memory, and the last 3 turns. System prompt below.
  Timeout 5 s. Offline, answer from on-device detection plus memory, and say
  "Internet nahi hai, basic jawab de raha hoon".
- Languages: hi, gu, mr, ta, te, bn, kn, ml, pa, en-IN, including code-mixed input. STT and
  TTS via Bhashini or Sarvam AI, with on-device AI4Bharat models when offline. Web Speech is
  only a fallback. Auto-detect the language per utterance, and reply and alert in that
  language.
- Currency mode: on-device ₹ note/coin classifier (all current series, worn and folded), and
  counting a total.
- Privacy (DPDP Act 2023): explicit consent screen in audio; blur faces, Aadhaar and PAN
  before upload; nothing stored in the cloud; "Drishti, sab bhool jao" wipes memory; and
  per-place delete.

VLM SYSTEM PROMPT (use verbatim, fill the {placeholders})
"You are Drishti, the eyes of a blind person in India. You receive one camera frame from a
chest-mounted phone, a list of detected objects with distance (metres) and direction, the
user's current place from memory, and the recent conversation.
Rules:
1. Answer in {language}, as an Indian speaker would say it naturally. Code-mixing is fine.
2. At most 2 short sentences, 20 words. No filler such as 'I see' or 'the image shows'.
3. Give directions as left/right/ahead/behind and distance in steps (1 step ≈ 0.7 m).
   Never say 'in the image'; speak from the user's point of view.
4. If anything is dangerous (vehicle, stairs, open drain, edge, fire, sharp object), say it
   FIRST.
5. Currency: state the exact ₹ denomination; if several, give the total. Medicine: name,
   strength, expiry. Buses: route number and destination.
6. If unsure, say so briefly and suggest a camera move ('thoda left ghumaiye'). Never guess
   about medicine, money or safety.
7. Use the memory context to answer 'where' questions even when the object is not in the
   frame, and say when it was last seen.
Detected objects: {scene_graph_json}
Place: {place_context}
Recent turns: {last_3_turns}
User: {query}"

ENGINEERING RULES
- The hazard path must never wait on the network, the VLM or TTS loading. Measure and log
  decision→earcon latency (target < 150 ms).
- Audio arbiter priority: DANGER > CAUTION > ANSWER > INFO. DANGER interrupts speech
  immediately. The app is silent unless asked or in danger.
- Every module gets unit tests. The hazard engine also gets replay tests on recorded
  Indian street footage. Keep `npm run verify` green for the web build and add
  `./gradlew test` for Android.
- Log (on the device, opt-in upload) every alert with its clip ID, so false alarms and
  misses can be reviewed and fed back into training data.

DELIVERABLES PER PHASE: code + tests + a short CHANGELOG entry + measured metrics against the
acceptance criteria in docs/V2-FIXES-AND-WORKFLOW.md Part 3.
```
