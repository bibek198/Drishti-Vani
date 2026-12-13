# Drishti-Vani (दृष्टि-वाणी)

A silence-by-default visual co-pilot for blind and low-vision users in India.

The phone camera watches silently and keeps a short spatial memory of what it sees. The app
speaks **only** when asked a question (≤ 20 words, in the language of the question) or when a
hazard is about to reach you: a DANGER double pulse at 1 kHz (or a softer CAUTION tone),
panned toward the hazard, plus an alert of at most 5 words.

- **Voice in:** Wispr Flow only: the desktop hotkey, one-tap Wispr Flow on phones (Wispr Flow
  API through the proxy, `WISPR_API_KEY`), or the Wispr Flow keyboard / bubble, plus the evaluator test
  bench. There is no other speech recognition. Both go through one acoustic gate.
- **Voice out:** natural Sarvam Bulbul voices through the proxy (`SARVAM_API_KEY`, Settings →
  Reply voice), or the device voice. Hazard alerts never wait on the network.
- **Languages:** Hindi, Gujarati, Marathi, Tamil, Telugu, Bengali, Kannada, Malayalam, Punjabi
  and English, in Romanized or native script, including code-mixed speech.
- **Vision:** COCO-SSD on WebGL, entirely on-device, with adaptive frame rate (12 FPS walking,
  5 still, 2 on low battery). An India-trained YOLO11n model ships in
  `public/models/drishti-yolo/` but is **opt-in** (`?detector=yolo`) until it is evaluated:
  it currently detects only `auto_rickshaw` among its India classes.
- **Hazards:** time-to-collision per track, a walking corridor and step-based ego-motion, so a
  parked car you walk past stays quiet. Optional depth (Depth-Anything-V2, Settings → Depth)
  adds drop-offs, obstacles and head-height hazards.
- **Memory:** "where are my keys", teaching objects, naming places; encrypted on the device.
  Each memory records what it was next to ("Woh fridge ke daayein tha"). A memory box under
  the answer lists everything with a live direction, steps and age, with Forget per item.
  "Kya yaad hai?" reads it out.
- **Guide mode** (opt-in: "guide karo", "kursi tak le chalo", or START GUIDE): soft stereo
  ticks point to the clearest way past obstacles, faster as things get closer, plus a beacon
  toward a target. It speaks only when the situation changes; hazard alerts always win. On
  ARCore phones, **USE ARCORE DEPTH** switches to measured distances (WebXR depth). See
  [docs/NAVIGATION.md](docs/NAVIGATION.md) for the research behind it.
- **Privacy:** cloud use needs consent ("haan"); faces are blurred before upload; Aadhaar, PAN
  and card numbers are detected on the phone and never sent.
- **Conversation:** greetings, thanks, "kaise ho", the time and date are answered politely on
  the device, even offline. Any other question ("aaj kya khaana banau?", "tell me a joke")
  gets a short, polite cloud answer, with the camera frame as context when it helps.
- **Cloud (optional):** Gemini Flash-Lite for open questions and for reading currency notes,
  medicine strips and bus boards.

## Run with Docker (one command)

```bash
docker compose up --build
```

Open **http://localhost:3000**: the home page comes first (tap once to get past the intro), and
**Open the app** opens the app at `#/app` (the camera starts only then). No `.env` file or API key is needed. Camera and microphone
work because `localhost` is a secure context; allow both when Chrome asks, then tap once to
enable voice. Without a Gemini key, cloud questions (currency, medicine) answer with a short
spoken "cloud unavailable". To enable them, see [Cloud inspection proxy](#cloud-inspection-proxy).

Live build: **https://bibek198.github.io/Drishti-Vani/** (HTTPS, works directly on phones).
Real-device testing and demo guide: [docs/DEMO.md](docs/DEMO.md).

## Quick start (development)

```bash
npm install
npm run dev                  # http://localhost:5173
npm run dev:server           # optional, second terminal: cloud proxy on :8787
```

Camera and microphone require a secure context: `localhost` or HTTPS. Browsers block audio
until the first tap or keypress; Wispr Flow typing counts as a keypress.

Without the proxy or a key, spatial queries and emergency alerts still work fully on-device.
Cloud queries reply with a short spoken "cloud unavailable" message.

## Run on an Android phone (ARCore depth)

WebXR needs a secure page. Over USB, `adb reverse` makes `localhost` on the phone reach this
computer, so no certificate is needed:

1. On the phone, turn on Developer options → USB debugging, plug it in and allow this computer.
2. `npm run dev:server` (optional: cloud answers and the natural voice).
3. `npm run dev:phone`, then open **http://localhost:5173** (http, not https) in Chrome on
   the phone. If `npm run dev` is already running, the script just connects the phone to it.
4. Tap once, then **START GUIDE** and **USE ARCORE DEPTH** on the guide card. The chip should
   read "Distance: ARCore depth (measured) ✓". `chrome://inspect` on the computer shows the
   phone's console.

The live site (HTTPS) also offers ARCore depth on supported phones.

## Cloud inspection proxy

Cloud questions ("Yeh note kitne ka hai?", "Dawa padho") go to a small Node service in
[`server/`](server/), never straight to Google. The Gemini key lives only on that server; the
browser bundle contains no key and no Google endpoint.

```
browser ──POST /api/inspect──▶ server/ (key, model, prompt, rate limit) ──▶ Gemini
```

**Run it locally**

```bash
echo "GEMINI_API_KEY=your-key" > .env   # server-side only; never VITE_*
npm run dev:server                        # http://localhost:8787 (needs Node 24)
npm run dev                               # Vite proxies /api to :8787
curl http://localhost:8787/api/health     # {"status":"ok","configured":true,...}
```

**Docker:** `docker compose up --build` starts the app and a `server` container. Put
`GEMINI_API_KEY` in `.env` next to `docker-compose.yml`; only `server` receives it, and nginx
forwards `/api` to it.

| Server variable         | Default                                               | Purpose                                                       |
| ----------------------- | ----------------------------------------------------- | ------------------------------------------------------------- |
| `GEMINI_API_KEY`        | (none)                                                | Gemini key. Without it `/api/inspect` answers 503             |
| `GEMINI_MODEL`          | `gemini-3.5-flash-lite` (fast enough for the 5 s cap) | Model id; change it when Google retires a version             |
| `ALLOWED_ORIGINS`       | `http://localhost:5173,http://localhost:3000`         | CORS origins, needed only when app and proxy are cross-origin |
| `RATE_LIMIT_PER_MINUTE` | `20`                                                  | Requests per device (the `X-Device-Id` header) per minute     |
| `UPSTREAM_TIMEOUT_MS`   | `5000`                                                | Gemini timeout                                                |
| `PORT`                  | `8787`                                                | Listen port                                                   |
| `TRUST_PROXY`           | off                                                   | Use `X-Forwarded-For` for the per-IP limit (behind nginx)     |

| Client variable     | Purpose                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------ |
| `VITE_API_BASE_URL` | Proxy origin. Empty (default) = same origin. `off` = cloud path disabled (static hosting). |

The proxy builds the VLM prompt from the v2 spec, filled with the tracked objects, the place
from memory and the last 3 turns that the client sends. It accepts JPEG frames up to 2 MB and
needs no npm dependencies; Node 24 runs its TypeScript directly. Tests: `npx vitest run server`.

## Using it

**Asking** (Wispr Flow is required; it is the only voice input):

1. Press **Ask** (phone bottom bar), **Alt+A**, or an earbud button. You hear a short blip and
   "Wispr Flow hotkey dabakar boliye" (desktop) or "Wispr Flow bubble se boliye" (phone).
2. **Desktop:** hold your Wispr Flow hotkey and speak. **Phone with `WISPR_API_KEY` on the
   server (one-tap):** after the blip just speak; the question is sent by itself about a second
   after you stop (tap Ask again to send at once). The audio goes through the proxy to the Wispr
   Flow API; no keyboard opens and nothing is stored. **Phone without the key:** speak through
   the Wispr Flow keyboard or bubble; the keyboard closes after each question. Wispr Flow types into the Ask field and the app answers (labelled **via Wispr Flow**).
   In the Android app the volume triple-press does all of this, including tapping the bubble.
3. A sighted helper can also type into the Ask field and press Enter.

Choose **Desktop / Phone** and the **reply language** (ten languages) in Settings. Answers
follow the language you speak.

| Ask                                                     | Intent          | Answered by      |
| ------------------------------------------------------- | --------------- | ---------------- |
| _Bottle kahan hai?_ / _Bottle kyan che?_ / _बॉटल कहां है_ | Find object     | On-device memory |
| _Samne kya hai?_ / _What is in front of me?_            | Scene summary   | On-device memory |
| _Rasta saaf hai?_ / _Is the path clear?_                | Clearance check | On-device memory |
| _Yeh note kitne ka hai?_ / _Dawa padho_                 | Identify item   | Gemini (cloud)   |
| _Parda lagao_ / _Parda hatao_                           | Privacy curtain | Internal command |
| _Theek hai_, _Okay_                                     | Acknowledgement | Silence          |

If the app hears something that isn't a question, it shows "Heard “…” — that's not a question I
know" instead of staying silent.

**Hazard alerts come only from real detections:** a car, bus, truck, motorcycle or bicycle in
the centre that approaches quickly. The test bench's hazard check is disabled until a vehicle
is in view, and then runs the real alert on that vehicle.

Design rationale and the state catalogue: [docs/DESIGN.md](docs/DESIGN.md).

## Scripts

| Script                      | Purpose                                                          |
| --------------------------- | ---------------------------------------------------------------- |
| `npm run dev`               | Dev server                                                       |
| `npm run dev:phone`         | Dev server on an Android phone over USB (ARCore depth)           |
| `npm run build`             | Strict type-check and production build to `dist/`                |
| `npm run preview`           | Serve `dist/` locally                                            |
| `npm run test`              | Unit tests (Vitest)                                              |
| `npm run e2e`               | Acceptance suite in headless Chrome against the production build |
| `npm run verify`            | Everything CI's verify job runs, locally                         |
| `npm run check:attribution` | Commit and file attribution policy check                         |

## Verification

CI runs on every push and pull request to `main`:

1. **policy:** commit message attribution policy and Conventional Commit subjects
2. **verify:** strict typecheck, lint with zero warnings, Prettier, unit tests, build
3. **acceptance:** `npm run e2e`, which serves the production build and drives headless Chrome
   with an instrumented camera, speech synthesis, speech recognition and Web Audio
4. **docker:** `docker compose up --build` with no `.env`, then checks that port 3000 serves the app
5. **pages-build / pages-deploy:** on `main`, after all of the above, publishes to GitHub Pages

The acceptance suite maps to PRD §9 and TRD §9.2:

| Check  | Criterion                                                                         |
| ------ | --------------------------------------------------------------------------------- |
| AC1    | Silence invariant: no speech or tone while idle with live detections              |
| AC2    | Emergency override: 880 Hz tone < 200 ms, 10 / 10 trials, alert ≤ 6 words         |
| AC3    | Every reply ≤ 20 words, across all presets in all three languages                 |
| AC4    | Echo immunity: 20 cycles with the app's own speech fed back into the mic          |
| AC5    | Acoustic gating: low-confidence speech and noise (horns, taps, hums) get no reply |
| CHAT   | "Hello" gets a polite on-device reply; an open question gets exactly one reply    |
| MEMBOX | Memory box lists seen objects with directions; "Kya yaad hai?" recalls them       |
| GUIDE  | "Guide karo" starts panned ticks with one spoken line; "ruko" stops them          |
| AC6    | Privacy curtain: < 50 ms, video track disabled, confirmed by voice                |
| AC7    | HUD dividers rendered at 35 % and 65 % of the canvas width                        |
| REARM  | Mic re-arms 85 ± 10 ms after playback                                             |
| LAT    | Edge query to speech start ≤ 150 ms                                               |
| A11Y   | axe-core WCAG 2.2 AA plus AAA contrast, in idle, emergency and curtain states     |
| MEM    | Tensor count flat during continuous inference (`E2E_SOAK_MS=300000` for 5 min)    |

Real-device checks that automation cannot cover: actual TTS voices and pronunciation,
sustained FPS and thermals on a mid-range phone, and live Wispr Flow dictation.

## Deployment

### GitHub Pages (continuous deployment)

Every push to `main` that passes **policy**, **verify** and **acceptance** is built and deployed
to GitHub Pages by the same CI workflow: <https://bibek198.github.io/Drishti-Vani/>.

One-time setup: **Settings → Pages → Build and deployment → Source: GitHub Actions**.

- The build is served from `/<repo>/`. CI passes that path to Vite through `DRISHTI_BASE_PATH`,
  and the acceptance job tests the bundle under the same subpath.
- Pages is HTTPS, which camera and microphone require, so the URL works directly on phones.
- Pages is static, so the cloud path is off by default there (`VITE_API_BASE_URL=off`). To
  enable it, deploy `server/` somewhere (any Node 24 host or container), add its origin to the
  server's `ALLOWED_ORIGINS`, and set the repository **variable** `VITE_API_BASE_URL` to the
  proxy origin. The app still answers spatial queries and raises emergency alerts on-device.

### Any static host

```bash
DRISHTI_BASE_PATH=/ npm run build   # or the subpath the host serves from
# upload dist/
```

- **HTTPS is required** for camera and microphone on anything other than `localhost`.
- **The model is fetched at runtime** from Google's TF.js model storage on first load, then
  cached by the browser. The demo device needs network access the first time.
- For phone demos on a local network, `npm run dev -- --host` serves on your LAN IP. Camera
  access then needs HTTPS (for example a tunnelling service) because the LAN IP is not a
  secure context.

## Project layout

```
src/
  config/constants.ts      DRISHTI_CONFIG: every threshold from the technical spec
  contracts/               Domain schemas and the typed event bus
  engine/
    audio/                 Acoustic mutex, tone, ingestion bridge, gate, intent router, NLG
    vision/                Camera, detectors (COCO-SSD, YOLO), tracking ring buffer, depth
    safety/                Hazard engine (TTC, corridor, ego-motion), call-outs, replay
    memory/                Working, place and long-term memory (encrypted IndexedDB)
    privacy/               Consent, face redaction, local OCR, sensitive-text screen
    reading/               Currency, medicine and bus reading
    sensors/               Step detector and compass
    cloud/                 Inspection proxy client and frame capture
    queryEngine.ts         Query → intent → edge / cloud / command → speech
    runtime.ts             Composition root wiring every subsystem
  ui/                      Accessible UI, state machine reducer, evaluator HUD, test bench
server/                    Cloud inspection proxy (Gemini key, prompt, rate limit)
e2e/acceptance.mjs         Acceptance suite
android/                   Native Android app (experimental; not built in CI yet)
training/                  YOLO training, export and evaluation pipeline
```
