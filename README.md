# Drishti-Vani (दृष्टि-वाणी)

<p align="center">
  <a href="docs/media/drishti-vani-walk.mp4">
    <img src="docs/media/drishti-vani-walk.gif" width="720"
         alt="Dot-matrix animation: a figure with a white cane walks along a line while the word DRISHTI-VANI is spelled out below">
  </a>
  <br>
  <sub><a href="docs/media/drishti-vani-walk.mp4">Watch the video (MP4, 7 s)</a></sub>
</p>

**A silent-by-default visual co-pilot for blind and low-vision people in India.**

Drishti-Vani ("sight-speech") turns a phone camera into a quiet companion. It watches all the
time, remembers what it has seen, and speaks only in two situations:

1. **You ask something.** You get a short answer (at most 20 words) in the language you asked in.
2. **Something is about to hit you.** You hear a tone panned toward the danger, and an alert of
   at most 5 words.

Everything that keeps you safe runs on the phone. The cloud is optional, needs your consent, and
never receives faces or ID numbers.

- **Live app:** <https://bibek198.github.io/Drishti-Vani/>
- **Built for:** the Wispr Flow hackathon (voice input goes through Wispr Flow)
- **Demo guide:** [docs/DEMO.md](docs/DEMO.md)

---

## Contents

- [What it does](#what-it-does)
- [Architecture](#architecture)
  - [System overview](#system-overview)
  - [Repository map (GitDiagram)](#repository-map-gitdiagram)
  - [Perception and hazard pipeline](#perception-and-hazard-pipeline)
  - [Asking a question](#asking-a-question)
  - [Query routing](#query-routing)
  - [Who gets to speak: the acoustic mutex](#who-gets-to-speak-the-acoustic-mutex)
  - [Memory](#memory)
  - [Guide mode and ARCore depth](#guide-mode-and-arcore-depth)
  - [Privacy path to the cloud](#privacy-path-to-the-cloud)
  - [Cloud proxy](#cloud-proxy)
  - [Native Android app](#native-android-app)
- [Run it](#run-it)
- [Using it](#using-it)
- [Configuration](#configuration)
- [Scripts](#scripts)
- [Testing and verification](#testing-and-verification)
- [Deployment](#deployment)
- [Project layout](#project-layout)
- [Further reading](#further-reading)

---

## What it does

| Area             | What you get                                                                                                                                                                                                                                                                                                                                                  |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Voice in**     | Wispr Flow: the desktop hotkey, or the Wispr Flow keyboard / bubble on phones. One-tap voice on phones records a short clip and transcribes it on the proxy: Wispr Flow API when `WISPR_API_KEY` is set, otherwise Sarvam speech-to-text (`SARVAM_API_KEY`), otherwise it falls back to the Wispr Flow keyboard. Every input passes the same acoustic gate.   |
| **Voice out**    | Natural Sarvam Bulbul voices through the proxy (Settings → Reply voice), or the device voice. Hazard alerts never wait for the network.                                                                                                                                                                                                                       |
| **Languages**    | Hindi, Gujarati, Marathi, Tamil, Telugu, Bengali, Kannada, Malayalam, Punjabi and English, in Romanized or native script, including code-mixed speech.                                                                                                                                                                                                        |
| **Vision**       | COCO-SSD on WebGL, fully on-device, with an adaptive frame rate (faster when walking, slower when still or on low battery). Distances come from a camera model that uses the real frame size and everyday object heights. An India-trained YOLO11n model ships in `public/models/drishti-yolo/` and is opt-in (`?detector=yolo`) until it has been evaluated. |
| **Hazards**      | Time-to-collision per tracked object, a walking corridor, and step-based ego-motion, so a parked car you walk past stays quiet. DANGER below 2 s, CAUTION below 4 s. Optional depth (Depth-Anything-V2 in a worker, or ARCore depth) adds drop-offs, obstacles and head-height hazards.                                                                       |
| **Memory**       | "Where are my keys?", teaching objects, naming places. Each memory records what it was next to ("Woh fridge ke daayein tha"). A memory box under the answer lists everything with a live direction, steps and age. Stored encrypted on the device.                                                                                                            |
| **Guide mode**   | "Guide karo", "kursi tak le chalo" or START GUIDE: soft stereo ticks point to the clearest way past obstacles and get faster as things get closer, plus a beacon toward a target. On ARCore phones, distances are measured (WebXR depth).                                                                                                                     |
| **Conversation** | Greetings, thanks, "kaise ho", the time and the date are answered on the device, even offline. Any other question gets a short, polite cloud answer.                                                                                                                                                                                                          |
| **Reading**      | Currency notes, medicine strips and bus boards, through Gemini, with structured answers.                                                                                                                                                                                                                                                                      |
| **Privacy**      | Cloud use needs a spoken "haan". Faces are blurred before upload. Aadhaar, PAN and card numbers are detected on the phone and never sent. A privacy curtain turns the camera off by voice.                                                                                                                                                                    |

---

## Architecture

### System overview

The browser app does all the safety work. The small Node proxy exists only so that API keys never
reach the browser.

```mermaid
flowchart LR
    user(("Blind or<br/>low-vision user"))

    subgraph phone["Phone or laptop browser (all safety-critical work)"]
        direction TB
        cam["Camera<br/>getUserMedia / WebXR"]
        vision["Vision<br/>COCO-SSD · YOLO · depth"]
        hazard["Hazard engine<br/>TTC · corridor · ego-motion"]
        mem["Memory<br/>working · place · long-term"]
        query["Query engine<br/>intent router · small talk"]
        guide["Guide mode<br/>free path · beacon"]
        mutex["Acoustic mutex<br/>one voice at a time"]
        out["Speaker / earbuds<br/>tones · speech · haptics"]
        cam --> vision --> hazard
        vision --> mem
        vision --> guide
        query --> mem
        hazard --> mutex
        query --> mutex
        guide --> mutex
        mutex --> out
    end

    wispr["Wispr Flow<br/>(desktop app / keyboard)"]

    subgraph proxy["server/ proxy (Node 24, keys live here)"]
        api["/api/inspect · /api/transcribe<br/>/api/tts · /api/health"]
    end

    gemini[("Gemini<br/>Flash-Lite")]
    sarvam[("Sarvam<br/>STT · Bulbul TTS")]
    wisprApi[("Wispr Flow API")]

    user -- speaks --> wispr -- types text --> query
    user -. one-tap voice .-> query
    out -- hears --> user
    query -- "consent + redacted frame" --> api
    mutex -. natural voice .-> api
    api --> gemini
    api --> sarvam
    api -.-> wisprApi
```

### Repository map (GitDiagram)

This map of the code was generated by [GitDiagram](https://gitdiagram.com/bibek198/Drishti-Vani)
from the repository. Nodes link to their source files.

```mermaid
flowchart TD

subgraph group_ui_core["UI and runtime bridge"]
  node_app_shell["Web app shell<br/>[App.tsx]"]
  node_runtime_bridge["Runtime hook"]
  node_contracts_core["Event contracts<br/>[schemas.ts]"]
  node_config_constants["Behaviour configuration<br/>[constants.ts]"]
end

subgraph group_perception_safety["Perception and hazard safety"]
  node_vision_detection["Camera vision model<br/>[cameraModel.ts]"]
  node_spatial_buffer["Spatial track buffer<br/>[spatialBuffer.ts]"]
  node_hazard_engine_web["Web hazard engine<br/>[hazardEngine.ts]"]
  node_depth_estimation["Optional depth estimation<br/>[depthEstimator.ts]"]
end

subgraph group_voice_query["Speech input and querying"]
  node_speech_ingestion["Wispr speech ingestion<br/>[speechIngestion.ts]"]
  node_acoustic_mutex["Acoustic gate and mutex<br/>[acousticMutex.ts]"]
  node_language_support["Language detection<br/>[language.ts]"]
  node_brevity_support["Brevity limits<br/>[brevity.ts]"]
  node_response_composer["Response composer"]
  node_query_engine["Query engine<br/>[queryEngine.ts]"]
end

subgraph group_memory_guide["Memory, guidance and privacy"]
  node_memory_system[("Spatial memory system<br/>[memorySystem.ts]")]
  node_memory_phrases["Memory phrasing<br/>[memoryPhrases.ts]"]
  node_guide_navigation["Guide navigation controller<br/>[guideController.ts]"]
  node_privacy_guard["Privacy guard<br/>[privacyGuard.ts]"]
end

subgraph group_cloud_proxy["Optional cloud proxy"]
  node_gemini_client["Browser Gemini client<br/>[geminiClient.ts]"]
  node_cloud_proxy["Cloud inspection proxy<br/>[app.ts]"]
end

subgraph group_android_native["Native Android service"]
  node_android_service["Android foreground service<br/>[DrishtiService.kt]"]
  node_android_perception["Android perception pipeline"]
  node_android_hazard["Android hazard engine<br/>[HazardEngine.kt]"]
  node_android_audio["Android audio arbiter<br/>[AudioArbiter.kt]"]
  node_android_triggers["Press pattern triggers"]
  node_android_ask_proxy["Android proxy query handler"]
  node_android_sos["Android SOS controller<br/>[SosController.kt]"]
end

node_blind_user(("Blind or low-vision user"))
node_wispr_service(("Wispr Flow service"))
node_sarvam_service(("Sarvam voice services"))
node_gemini_service(("Gemini service"))

node_blind_user -.->|"opens and asks"| node_app_shell
node_blind_user -.->|"speaks via Wispr"| node_speech_ingestion
node_blind_user -.->|"triggered by keys"| node_android_service
node_app_shell -->|"uses runtime"| node_runtime_bridge
node_runtime_bridge -->|"uses event types"| node_contracts_core
node_speech_ingestion -->|"gated by"| node_acoustic_mutex
node_speech_ingestion -->|"detects language"| node_language_support
node_speech_ingestion -->|"ingested speech"| node_query_engine
node_acoustic_mutex -->|"limits words"| node_brevity_support
node_query_engine -->|"speaks through"| node_acoustic_mutex
node_query_engine -->|"composes replies"| node_response_composer
node_query_engine -->|"uses language"| node_language_support
node_query_engine -->|"queries memory"| node_memory_system
node_query_engine -->|"phrases memory"| node_memory_phrases
node_query_engine -->|"checks privacy"| node_privacy_guard
node_query_engine -.->|"handles guide"| node_guide_navigation
node_query_engine -->|"asks cloud"| node_gemini_client
node_guide_navigation -->|"reads camera"| node_vision_detection
node_hazard_engine_web -->|"tracks detections"| node_vision_detection
node_hazard_engine_web -->|"uses thresholds"| node_config_constants
node_gemini_client -->|"sanitizes answers"| node_response_composer
node_gemini_client -->|"counts words"| node_brevity_support
node_gemini_client -->|"posts inspect"| node_cloud_proxy
node_cloud_proxy -->|"calls Gemini"| node_gemini_service
node_cloud_proxy -->|"transcribes audio"| node_wispr_service
node_cloud_proxy -->|"speech services"| node_sarvam_service
node_android_service -->|"starts pipeline"| node_android_perception
node_android_service -->|"starts hazards"| node_android_hazard
node_android_service -->|"arbitrates audio"| node_android_audio
node_android_service -->|"listens triggers"| node_android_triggers
node_android_service -->|"routes questions"| node_android_ask_proxy
node_android_service -->|"starts SOS"| node_android_sos
node_android_perception -.->|"feeds tracks"| node_android_hazard
node_android_sos -->|"speaks prompts"| node_android_audio
node_android_ask_proxy -->|"posts inspect"| node_cloud_proxy

click node_app_shell "https://github.com/bibek198/drishti-vani/blob/main/src/ui/App.tsx"
click node_runtime_bridge "https://github.com/bibek198/drishti-vani/blob/main/src/ui/hooks/useDrishtiRuntime.ts"
click node_contracts_core "https://github.com/bibek198/drishti-vani/blob/main/src/contracts/schemas.ts"
click node_config_constants "https://github.com/bibek198/drishti-vani/blob/main/src/config/constants.ts"
click node_vision_detection "https://github.com/bibek198/drishti-vani/blob/main/src/engine/vision/cameraModel.ts"
click node_spatial_buffer "https://github.com/bibek198/drishti-vani/blob/main/src/engine/vision/spatialBuffer.ts"
click node_hazard_engine_web "https://github.com/bibek198/drishti-vani/blob/main/src/engine/safety/hazardEngine.ts"
click node_depth_estimation "https://github.com/bibek198/drishti-vani/blob/main/src/engine/vision/depth/depthEstimator.ts"
click node_speech_ingestion "https://github.com/bibek198/drishti-vani/blob/main/src/engine/audio/speechIngestion.ts"
click node_acoustic_mutex "https://github.com/bibek198/drishti-vani/blob/main/src/engine/audio/acousticMutex.ts"
click node_language_support "https://github.com/bibek198/drishti-vani/blob/main/src/engine/audio/language.ts"
click node_brevity_support "https://github.com/bibek198/drishti-vani/blob/main/src/engine/audio/brevity.ts"
click node_response_composer "https://github.com/bibek198/drishti-vani/blob/main/src/engine/audio/responseComposer.ts"
click node_query_engine "https://github.com/bibek198/drishti-vani/blob/main/src/engine/queryEngine.ts"
click node_memory_system "https://github.com/bibek198/drishti-vani/blob/main/src/engine/memory/memorySystem.ts"
click node_memory_phrases "https://github.com/bibek198/drishti-vani/blob/main/src/engine/memory/memoryPhrases.ts"
click node_guide_navigation "https://github.com/bibek198/drishti-vani/blob/main/src/engine/navigation/guideController.ts"
click node_privacy_guard "https://github.com/bibek198/drishti-vani/blob/main/src/engine/privacy/privacyGuard.ts"
click node_gemini_client "https://github.com/bibek198/drishti-vani/blob/main/src/engine/cloud/geminiClient.ts"
click node_cloud_proxy "https://github.com/bibek198/drishti-vani/blob/main/server/src/app.ts"
click node_android_service "https://github.com/bibek198/drishti-vani/blob/main/android/app/src/main/kotlin/in/drishtivani/app/service/DrishtiService.kt"
click node_android_perception "https://github.com/bibek198/drishti-vani/blob/main/android/app/src/main/kotlin/in/drishtivani/app/perception/HazardPerceptionPipeline.kt"
click node_android_hazard "https://github.com/bibek198/drishti-vani/blob/main/android/app/src/main/kotlin/in/drishtivani/app/hazard/HazardEngine.kt"
click node_android_audio "https://github.com/bibek198/drishti-vani/blob/main/android/app/src/main/kotlin/in/drishtivani/app/speech/AudioArbiter.kt"
click node_android_triggers "https://github.com/bibek198/drishti-vani/blob/main/android/app/src/main/kotlin/in/drishtivani/app/triggers/PressPatternDetector.kt"
click node_android_ask_proxy "https://github.com/bibek198/drishti-vani/blob/main/android/app/src/main/kotlin/in/drishtivani/app/ask/ProxyQueryHandler.kt"
click node_android_sos "https://github.com/bibek198/drishti-vani/blob/main/android/app/src/main/kotlin/in/drishtivani/app/sos/SosController.kt"

classDef toneNeutral fill:#f8fafc,stroke:#334155,stroke-width:1.5px,color:#0f172a
classDef toneBlue fill:#dbeafe,stroke:#2563eb,stroke-width:1.5px,color:#172554
classDef toneAmber fill:#fef3c7,stroke:#d97706,stroke-width:1.5px,color:#78350f
classDef toneMint fill:#dcfce7,stroke:#16a34a,stroke-width:1.5px,color:#14532d
classDef toneRose fill:#ffe4e6,stroke:#e11d48,stroke-width:1.5px,color:#881337
classDef toneIndigo fill:#e0e7ff,stroke:#4f46e5,stroke-width:1.5px,color:#312e81
classDef toneTeal fill:#ccfbf1,stroke:#0f766e,stroke-width:1.5px,color:#134e4a
class node_app_shell,node_runtime_bridge,node_contracts_core,node_config_constants,node_blind_user toneBlue
class node_vision_detection,node_spatial_buffer,node_hazard_engine_web,node_depth_estimation toneAmber
class node_speech_ingestion,node_acoustic_mutex,node_language_support,node_brevity_support,node_response_composer,node_query_engine toneMint
class node_memory_system,node_memory_phrases,node_guide_navigation,node_privacy_guard toneRose
class node_gemini_client,node_cloud_proxy,node_wispr_service,node_sarvam_service,node_gemini_service toneIndigo
class node_android_service,node_android_perception,node_android_hazard,node_android_audio,node_android_triggers,node_android_ask_proxy,node_android_sos toneTeal
```

### Perception and hazard pipeline

Every camera frame flows through this loop on the device. Nothing here touches the network, so
alerts keep working offline.

```mermaid
flowchart TD
    frame["Camera frame<br/>(camera.ts or WebXR camera image)"]
    lum["Luminance sampler<br/>low-light check every 1 s"]
    det["Object detector<br/>COCO-SSD (default) or YOLO11n<br/>TF.js, inside tf.tidy()"]
    filt["Detection filter<br/>score and size thresholds"]
    cam["Camera model<br/>real FOV from frame size,<br/>object height priors → metres, steps"]
    buf["Spatial ring buffer<br/>track IDs, 3 s active / 8 s recall"]
    depth["Depth (optional)<br/>Depth-Anything-V2 worker<br/>or ARCore depth via WebXR"]
    ego["Ego-motion<br/>step detector + compass"]
    hz["Hazard engine<br/>least-squares TTC per track,<br/>walking corridor, looming"]
    sev{"Severity"}
    danger["DANGER (TTC under 2 s)<br/>1 kHz double pulse, panned,<br/>≤ 5-word alert, vibration"]
    caution["CAUTION (2–4 s)<br/>soft 800 Hz tone"]
    quiet["No alert<br/>(silence is the default)"]
    fps["Adaptive FPS policy<br/>walking / still / low power"]

    frame --> lum
    frame --> det --> filt --> cam --> buf --> hz
    depth -. measured distance .-> hz
    ego --> hz
    hz --> sev
    sev -- "< 2 s" --> danger
    sev -- "2–4 s" --> caution
    sev -- "otherwise" --> quiet
    ego --> fps -. sets detector rate .-> det
```

Key thresholds live in [`src/config/constants.ts`](src/config/constants.ts): `DANGER_TTC_SEC: 2.0`,
`CAUTION_TTC_SEC: 4.0`, `TTC_MIN_SAMPLES: 4`, `TTC_MAX_WINDOW_MS: 2500`, `COOLDOWN_MS: 3000` per
track, `MAX_ALERT_WORDS: 5`. The replay harness (`npm run replay`) checks the engine against
recorded approach and pass-by fixtures: every real approach must alert, and nothing else may.

### Asking a question

There are three ways to ask. All three end in the same acoustic gate and query engine.

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant W as Wispr Flow<br/>(app / keyboard)
    participant A as Drishti-Vani<br/>(browser)
    participant P as server/ proxy
    participant S as Speech-to-text<br/>(Wispr API or Sarvam)
    participant G as Gemini

    alt Desktop: Wispr Flow hotkey
        U->>W: hold hotkey and speak
        W->>A: types the text into the Ask field
    else Phone: one tap (proxy has a speech key)
        U->>A: tap Ask, blip, speak
        A->>A: record 16 kHz PCM in an AudioWorklet,<br/>stop on ~1 s of silence or a second tap
        A->>P: POST /api/transcribe (WAV)
        P->>S: Wispr Flow API if WISPR_API_KEY,<br/>else Sarvam STT
        S-->>P: transcript
        P-->>A: { text, language }
    else Phone without a speech key
        U->>W: speak through the Wispr Flow keyboard / bubble
        W->>A: types the text, keyboard closes
    end

    A->>A: acoustic gate → intent router
    alt answered on the device
        A->>A: memory, small talk, clearance, commands
    else needs the cloud (and consent was given)
        A->>A: blur faces, screen ID numbers
        A->>P: POST /api/inspect
        P->>G: prompt + frame + scene graph + last turns
        G-->>P: answer
        P-->>A: spokenAnswer (≤ 20 words)
    end
    A-->>U: speaks (Sarvam Bulbul via /api/tts, or device voice)
```

### Query routing

The intent router ([`intentRouter.ts`](src/engine/audio/intentRouter.ts)) maps each utterance to
one intent and one of three route targets.

```mermaid
flowchart LR
    q["Utterance<br/>(any of 10 languages,<br/>Romanized or native script)"]
    gate{"Acoustic gate<br/>confidence, length,<br/>echo of our own speech"}
    drop["Ignored<br/>(noise, horns, own echo)"]
    router["Intent router"]

    subgraph edge["EDGE_SPATIAL_BUFFER (on device)"]
        find["FIND_OBJECT<br/>'Bottle kahan hai?'"]
        scene["SCENE_SUMMARY<br/>'Samne kya hai?'"]
        clear["CLEARANCE_CHECK<br/>'Rasta saaf hai?'"]
        talk["Small talk<br/>'Hello', 'Shukriya', time, date"]
    end

    subgraph cmd["INTERNAL_COMMAND"]
        priv["PRIVACY_TOGGLE<br/>'Parda lagao / hatao'"]
        nav["NAVIGATION_GUIDE<br/>'Guide karo', 'Ruko'"]
    end

    subgraph cloud["CLOUD_GEMINI_VLM (consent needed)"]
        ident["IDENTIFY_ITEM<br/>'Note kitne ka hai?', 'Dawa padho'"]
        chat["GENERAL_CHAT<br/>any other question"]
    end

    q --> gate
    gate -- rejected --> drop
    gate -- passed --> router
    router --> edge
    router --> cmd
    router --> cloud
    edge --> reply["Response composer<br/>≤ 20 words, user's language"]
    cmd --> reply
    cloud --> reply
```

### Who gets to speak: the acoustic mutex

Only one sound plays at a time. Hazard alerts always win, and the microphone is muted while the
app speaks so it never answers its own voice.

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> Speaking: reply (NORMAL)
    Idle --> Alerting: hazard (EMERGENCY)
    Speaking --> Alerting: hazard pre-empts the reply
    Speaking --> Rearming: playback ended
    Alerting --> Rearming: alert ended
    Alerting --> Alerting: NORMAL replies wait
    Rearming --> Idle: mic re-armed after ~85 ms
    note right of Speaking
        mic muted (echo immunity)
        replies capped at 20 words
    end note
    note right of Alerting
        tone first, then ≤ 5 words
        per-track cooldown 3 s
    end note
```

### Memory

```mermaid
flowchart LR
    obs["Detections<br/>+ heading + steps"]
    wm["Working memory<br/>what is around right now"]
    rel["Relations<br/>left-of / right-of / next-to / on"]
    pm["Place memory<br/>named places, room inference"]
    ltm[("Long-term memory<br/>encrypted IndexedDB")]
    box["Memory box (UI)<br/>live arrow, steps, age, Forget"]
    q["'Chashma kahan hai?'<br/>'Kya yaad hai?'"]
    ans["'Sofa ke paas — 3 kadam left,<br/>10 min pehle'"]

    obs --> wm --> rel --> ltm
    obs --> pm --> ltm
    ltm --> box
    q --> ltm
    ltm -- "re-projected to your current heading" --> ans
```

Positions are stored as a world bearing plus steps, and are always spoken relative to the way you
face now.

### Guide mode and ARCore depth

```mermaid
flowchart TD
    start["'Guide karo' / START GUIDE"]
    src{"Distance source"}
    camOnly["Camera estimate<br/>(box size + object priors)"]
    xr["ARCore depth via WebXR<br/>immersive-ar + depth-sensing<br/>+ DOM overlay"]
    occ["Occupancy by column<br/>(7 vertical columns)"]
    free["Free-path finder<br/>clearest heading nearest straight ahead"]
    cue["Guide cue (Web Audio)<br/>stereo tick panned to the clear side,<br/>faster as obstacles get closer"]
    beacon["Target beacon<br/>'darwaza / kursi dhundo',<br/>held to a world bearing"]
    speech["Short speech only on change<br/>(at most one line per 4 s)"]
    hz["Hazard engine"]

    start --> src
    src -- "no ARCore" --> camOnly --> occ
    src -- "USE ARCORE DEPTH" --> xr --> occ
    occ --> free --> cue
    free --> speech
    start --> beacon --> cue
    hz -- "always pre-empts" --> cue
```

The design follows research on audio guidance for blind walkers: continuous panned tones beat
spoken turn-by-turn prompts, and audio beacons improve usability. Sources and details:
[docs/NAVIGATION.md](docs/NAVIGATION.md).

### Privacy path to the cloud

```mermaid
flowchart LR
    ask["Cloud intent"] --> consent{"Consent given?<br/>('haan')"}
    consent -- no --> prompt["Spoken: this needs the cloud,<br/>say 'haan' to allow"]
    consent -- yes --> kind{"Document-like question?<br/>(card, letter, form)"}
    kind -- yes --> ocr["Local OCR + sensitive-text screen<br/>(Aadhaar, PAN, card numbers)"]
    ocr -- "ID found" --> refuse["Not uploaded;<br/>spoken refusal"]
    ocr -- clean --> blur
    kind -- no --> blur["Face redaction<br/>(blur before upload)"]
    blur --> send["POST /api/inspect<br/>JPEG ≤ 2 MB"]
```

With the privacy curtain on or the camera off, open questions still work in chat mode with no
image. What stays on the phone and what may leave it: [docs/PRIVACY.md](docs/PRIVACY.md).

### Cloud proxy

[`server/`](server/) is a dependency-free Node 24 service (TypeScript run directly). It holds
every key, builds the prompts, rate-limits requests, and times out slow upstreams.

| Route                             | Purpose                                                                                             |
| --------------------------------- | --------------------------------------------------------------------------------------------------- |
| `GET /api/health`, `GET /healthz` | Status: whether Gemini, TTS and Wispr are configured, and which speech-to-text engine is active     |
| `POST /api/inspect`               | Gemini answer. Modes: `general`, `chat` (image optional), `currency`, `medicine`, `bus`, `document` |
| `POST /api/transcribe`            | 16 kHz WAV → text. Wispr Flow API if `WISPR_API_KEY`, else Sarvam STT, else 503                     |
| `POST /api/transcribe/warmup`     | Warms the speech-to-text path before the user speaks                                                |
| `POST /api/tts`                   | Sarvam Bulbul speech for a reply                                                                    |

Every request needs an `X-Device-Id` header (8–128 characters of `A–Z a–z 0–9 _ -`), which the
rate limiter keys on. The proxy builds the prompt from the tracked objects, the place from memory
and the last 3 turns that the client sends; it accepts JPEG frames up to 2 MB.

### Native Android app

[`android/`](android/) is a Kotlin app for what a web page cannot do: hands-free triggers from the
volume keys and the earbud button that keep working with the screen off and locked, and an SOS
flow that works without mobile data. The repository map above shows its parts (foreground
service, press-pattern triggers, audio arbiter, LiteRT YOLO perception, hazard engine, proxy
questions, SOS). Build and permission details: [docs/ANDROID.md](docs/ANDROID.md).

The on-device detector needs `drishti_yolo_int8.tflite` in the app's assets. It is not in the
repository yet, so the app's on-device hazard alerts are off until it is added.

---

## Run it

### Docker (one command, no keys needed)

```bash
docker compose up --build
```

Open **http://localhost:3000**. The home page comes first (tap once to get past the intro);
**Open the app** goes to `#/app`, and only then does the camera start. Allow camera and microphone
when Chrome asks, then tap once to enable voice. Without keys, cloud questions answer with a short
spoken "cloud unavailable"; everything on-device still works.

To enable the cloud, put keys in `.env` next to `docker-compose.yml` (see
[Configuration](#configuration)). Only the `server` container receives them; nginx forwards
`/api` to it.

### Development

```bash
npm install
npm run dev            # http://localhost:5173
npm run dev:server     # optional, second terminal: proxy on :8787 (needs Node 24)
curl http://localhost:8787/api/health
```

Camera and microphone need a secure context: `localhost` or HTTPS. Browsers block audio until the
first tap or key press (Wispr Flow typing counts).

### On an Android phone over USB (ARCore depth)

WebXR needs a secure page. `adb reverse` makes `localhost` on the phone reach your computer, so
no certificate is needed:

1. On the phone: Developer options → USB debugging, plug in, allow this computer.
2. `npm run dev:server` (cloud answers, natural voice, one-tap speech-to-text).
3. `npm run dev:phone`, then open **http://localhost:5173/#/app** in Chrome on the phone
   (http, not https). If `npm run dev` is already running, the script just connects the phone.
4. Tap once, then **START GUIDE** and **USE ARCORE DEPTH**. The chip should read
   "Distance: ARCore depth (measured) ✓". `chrome://inspect` on the computer shows the console.

The live site (HTTPS) also offers ARCore depth on supported phones.

---

## Using it

**Asking:**

1. Press **Ask** (phone bottom bar), **Alt+A**, or an earbud button. You hear a short blip.
2. **Desktop:** hold your Wispr Flow hotkey and speak.
   **Phone, one tap:** just speak after the blip; it sends about a second after you stop (tap
   Ask again to send at once). The button reads "LISTENING · TAP TO SEND".
   **Phone without a speech key on the proxy:** speak through the Wispr Flow keyboard or bubble.
3. A sighted helper can also type into the Ask field and press Enter.

| Ask                                                     | Intent          | Answered by        |
| ------------------------------------------------------- | --------------- | ------------------ |
| _Bottle kahan hai?_ / _Bottle kyan che?_ / _बॉटल कहां है_ | Find object     | On-device memory   |
| _Samne kya hai?_ / _What is in front of me?_            | Scene summary   | On-device memory   |
| _Rasta saaf hai?_ / _Is the path clear?_                | Clearance check | On-device memory   |
| _Hello_ / _Shukriya_ / _Kitne baje hain?_               | Small talk      | On device, offline |
| _Kya yaad hai?_                                         | Memory recall   | On-device memory   |
| _Guide karo_ / _Kursi tak le chalo_ / _Ruko_            | Guide mode      | On device          |
| _Yeh note kitne ka hai?_ / _Dawa padho_                 | Identify item   | Gemini (cloud)     |
| _Aaj kya khaana banau?_ / _Tell me a joke_              | General chat    | Gemini (cloud)     |
| _Parda lagao_ / _Parda hatao_                           | Privacy curtain | Internal command   |
| _Theek hai_, _Okay_                                     | Acknowledgement | Silence            |

**Hazard alerts come only from real detections:** a car, bus, truck, motorcycle or bicycle in your
path that approaches quickly. The test bench's hazard check stays disabled until a vehicle is in
view, and then runs the real alert on it.

Choose **Desktop / Phone**, the **reply language** and the **reply voice** in Settings.

---

## Configuration

Server variables (in `.env`, read only by `server/`; never `VITE_*`):

| Variable                | Default                                       | Purpose                                                       |
| ----------------------- | --------------------------------------------- | ------------------------------------------------------------- |
| `GEMINI_API_KEY`        | (none)                                        | Gemini key. Without it `/api/inspect` answers 503             |
| `GEMINI_MODEL`          | `gemini-3.5-flash-lite`                       | Model id                                                      |
| `SARVAM_API_KEY`        | (none)                                        | Sarvam Bulbul voice and Sarvam speech-to-text                 |
| `SARVAM_TTS_MODEL`      | `bulbul:v3`                                   | Reply voice model                                             |
| `SARVAM_TTS_SPEAKER`    | (model default)                               | Reply voice speaker                                           |
| `SARVAM_STT_MODEL`      | `saarika:v2.5`                                | Speech-to-text model for one-tap voice                        |
| `WISPR_API_KEY`         | (none)                                        | Wispr Flow API for one-tap voice (used before Sarvam STT)     |
| `ALLOWED_ORIGINS`       | `http://localhost:5173,http://localhost:3000` | CORS origins, needed only when app and proxy are cross-origin |
| `RATE_LIMIT_PER_MINUTE` | `20`                                          | Requests per device per minute                                |
| `UPSTREAM_TIMEOUT_MS`   | `5000`                                        | Gemini timeout                                                |
| `PORT`                  | `8787`                                        | Listen port                                                   |
| `TRUST_PROXY`           | off                                           | Use `X-Forwarded-For` for the per-IP limit (behind nginx)     |

Client variable:

| Variable            | Purpose                                                                              |
| ------------------- | ------------------------------------------------------------------------------------ |
| `VITE_API_BASE_URL` | Proxy origin. Empty (default) = same origin. `off` = cloud disabled (static hosting) |

URL option: `?detector=yolo` selects the India-trained YOLO model.

---

## Scripts

| Script                      | Purpose                                                                                                  |
| --------------------------- | -------------------------------------------------------------------------------------------------------- |
| `npm run dev`               | Vite dev server on :5173                                                                                 |
| `npm run dev:server`        | Proxy on :8787, reloads on change, reads `.env`                                                          |
| `npm run dev:phone`         | Connect an Android phone over USB (`adb reverse`)                                                        |
| `npm run build`             | Strict type-check and production build to `dist/`                                                        |
| `npm run preview`           | Serve `dist/`                                                                                            |
| `npm run test`              | Unit tests (Vitest), web and server                                                                      |
| `npm run e2e`               | Acceptance suite in headless Chrome against the production build                                         |
| `npm run replay`            | Hazard engine against recorded fixtures (recall and false alarms)                                        |
| `npm run verify`            | Everything CI's verify job runs: typecheck, lint (0 warnings), Prettier, tests, build, attribution check |
| `npm run check:attribution` | Commit and file attribution policy check                                                                 |

---

## Testing and verification

```mermaid
flowchart LR
    push["Push / pull request to main"] --> policy["policy<br/>Conventional Commits,<br/>attribution check"]
    push --> verify["verify<br/>typecheck · lint · Prettier ·<br/>unit tests · build"]
    push --> acc["acceptance<br/>headless Chrome,<br/>instrumented camera + audio"]
    push --> docker["docker<br/>compose up with no .env,<br/>port 3000 serves the app"]
    policy --> pages
    verify --> pages
    acc --> pages
    docker --> pages
    pages["pages-build → pages-deploy<br/>(main only)"] --> live["bibek198.github.io/Drishti-Vani"]
```

The acceptance suite ([`e2e/acceptance.mjs`](e2e/acceptance.mjs)) drives the real production
build with an instrumented camera, speech synthesis, speech recognition and Web Audio:

| Check  | Criterion                                                                        |
| ------ | -------------------------------------------------------------------------------- |
| AC1    | Silence: no speech or tone while idle with live detections                       |
| AC2    | Emergency override: alert tone < 200 ms, 10 / 10 looming trials, alert ≤ 6 words |
| AC3    | Every reply ≤ 20 words, across all presets and languages                         |
| AC4    | Echo immunity: 20 cycles with the app's own speech fed back into the mic         |
| AC5    | Acoustic gate: low-confidence speech and noise (horns, taps, hums) get no reply  |
| CHAT   | "Hello" gets a polite on-device reply; an open question gets exactly one reply   |
| MEMBOX | Memory box lists seen objects with directions; "Kya yaad hai?" recalls them      |
| GUIDE  | "Guide karo" starts panned ticks with one spoken line; "ruko" stops them         |
| AC6    | Privacy curtain: < 50 ms, video track disabled, confirmed by voice               |
| AC7    | HUD dividers at 35 % and 65 % of the canvas width                                |
| REARM  | Mic re-arms 85 ± 10 ms after playback                                            |
| LAT    | On-device query to speech start ≤ 150 ms                                         |
| A11Y   | axe-core WCAG 2.2 AA plus AAA contrast, in idle, emergency and curtain states    |
| MEM    | Tensor count flat during continuous inference (`E2E_SOAK_MS=300000` for 5 min)   |

GPU-less CI runners detect at 1–2 FPS, so CI reports AC2 and LAT as advisory; run them locally
with a GPU (`E2E_PORT=4391 npm run e2e`). Real-device checks that automation cannot cover: actual
voices and pronunciation, sustained FPS and heat on a mid-range phone, and live Wispr Flow
dictation.

---

## Deployment

### GitHub Pages (continuous deployment)

Every push to `main` that passes policy, verify, acceptance and docker is built and deployed to
<https://bibek198.github.io/Drishti-Vani/>.

- One-time setup: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
- The build is served from `/<repo>/`; CI passes that path to Vite as `DRISHTI_BASE_PATH`, and the
  acceptance job tests the bundle under the same path.
- Pages is static, so the cloud path is off there (`VITE_API_BASE_URL=off`). To enable it, deploy
  `server/` to any Node 24 host or container, add the Pages origin to `ALLOWED_ORIGINS`, and set
  the repository variable `VITE_API_BASE_URL` to the proxy origin.

### Any static host

```bash
DRISHTI_BASE_PATH=/ npm run build   # or the subpath the host serves from
# upload dist/
```

- HTTPS is required for camera and microphone anywhere except `localhost`.
- The COCO-SSD model is fetched from Google's TF.js model storage on first load and then cached,
  so the device needs network access the first time.

---

## Project layout

```
src/
  config/constants.ts        Every threshold from the technical spec (DRISHTI_CONFIG)
  contracts/                 Domain schemas and the typed event bus
  engine/
    runtime.ts               Composition root: wires every subsystem
    queryEngine.ts           Utterance → intent → edge / cloud / command → speech
    audio/                   Ingestion, acoustic gate and mutex, intent router, small talk,
                             response composer, tones, Sarvam voice, one-tap voice capture
    vision/                  Camera, camera model, detectors (COCO-SSD, YOLO), filtering,
                             spatial ring buffer, luminance
      depth/                 Depth-Anything-V2 worker and depth hazards
      xr/                    WebXR session and ARCore depth sampling
    safety/                  Hazard engine (TTC, corridor, ego-motion), call-outs, replay
    navigation/              Guide mode: free path, panned cue, beacon, guide intents
    memory/                  Working, place, relations and long-term memory (encrypted)
    privacy/                 Consent, face redaction, local OCR, sensitive-text screen
    reading/                 Currency, medicine and bus reading
    sensors/                 Step detector, ego-motion, compass heading
    cloud/                   Proxy client and frame capture
    triggers/                Earbud / media-session button
  ui/
    home/                    Dot-matrix home page (#/)
    App.tsx                  The app (#/app)
    components/              Action bar, answer card, memory panel, guide panel, settings …
    state/, hud/, simulator/ State machine, evaluator HUD, test bench presets
server/                      Cloud proxy: Gemini, Sarvam STT/TTS, Wispr Flow API, rate limits
e2e/acceptance.mjs           Acceptance suite
scripts/                     Phone setup, replay harness, attribution check
android/                     Native Android app (Kotlin)
training/                    YOLO training, export and evaluation pipeline
public/models/drishti-yolo/  India-trained YOLO11n (TF.js)
docs/                        Design, privacy, navigation, Android, demo
```

---

## Further reading

| Document                                                       | What it covers                                               |
| -------------------------------------------------------------- | ------------------------------------------------------------ |
| [docs/DESIGN.md](docs/DESIGN.md)                               | Visual design tokens, layout, components and states          |
| [docs/NAVIGATION.md](docs/NAVIGATION.md)                       | Guide mode, the research behind it, ARCore depth             |
| [docs/PRIVACY.md](docs/PRIVACY.md)                             | What stays on the phone and what may leave it                |
| [docs/ANDROID.md](docs/ANDROID.md)                             | Native app: build, architecture, permissions, test checklist |
| [docs/DEMO.md](docs/DEMO.md)                                   | Real-device setup, test protocol and recording the demo      |
| [docs/V2-FIXES-AND-WORKFLOW.md](docs/V2-FIXES-AND-WORKFLOW.md) | v2 root causes, workflow and phased plan                     |
| [training/README.md](training/README.md)                       | Training and exporting the India YOLO model                  |
