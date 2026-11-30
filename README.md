# Drishti-Vani (दृष्टि-वाणी)

A silence-by-default visual co-pilot for blind and low-vision users in India.

The phone camera watches silently and keeps a short spatial memory of what it sees. The app
speaks **only** when asked a question (≤ 20 words, in the language of the question) or when a
vehicle is closing in fast (880 Hz tone + ≤ 6-word alert). It returns to silence 85 ms after
every reply.

- **Voice in:** Wispr Flow desktop dictation, the browser Web Speech API (`hi-IN`), or the
  evaluator test bench. All three go through one acoustic gate.
- **Languages:** Hindi, Gujarati and English, in Romanized, Devanagari or Gujarati script,
  including code-mixed speech.
- **Vision:** COCO-SSD (lite MobileNet v2) on WebGL at ≤ 4 FPS, entirely on-device.
- **Cloud (optional):** Gemini Flash for reading currency notes and medicine strips.

## Run with Docker (one command)

```bash
docker compose up --build
```

Open **http://localhost:3000**. No `.env` file or API key is needed. Camera and microphone
work because `localhost` is a secure context; allow both when Chrome asks, then tap once to
enable voice. Features that need the optional Gemini key show **"key not set"**.

Live build: **https://bibek198.github.io/Drishti-Vani/** (HTTPS, works directly on phones).
Real-device testing and demo guide: [docs/DEMO.md](docs/DEMO.md).

## Quick start (development)

```bash
npm install
cp .env.example .env.local   # optional: add VITE_GEMINI_API_KEY
npm run dev                  # http://localhost:5173
```

Camera and microphone require a secure context: `localhost` or HTTPS. Browsers block audio
until the first tap or keypress; Wispr Flow typing counts as a keypress.

| Variable              | Purpose                                                                                                                    |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `VITE_GEMINI_API_KEY` | Enables the cloud inspection path (currency, medicine, "what is this")                                                     |
| `VITE_GEMINI_MODEL`   | Model override; defaults to `gemini-1.5-flash` per the spec. Set this to a current Flash model if that version is retired. |

For Docker, put the same variables in a `.env` file (or export them) before
`docker compose up --build`; they are passed as build arguments.

Without a key, spatial queries and emergency alerts still work fully on-device. Cloud queries
reply with a short spoken "cloud unavailable" message.

## Using it

**Three ways to ask** (all answered the same way, in the language you used):

1. **Wispr Flow (desktop):** click the **Ask Drishti-Vani** field, hold your Wispr Flow hotkey
   and speak. Wispr Flow types your words into the field and the app answers; the answer is
   labelled **via Wispr Flow**.
2. **Ask button / microphone:** tap **Ask** (phone bottom bar) and speak once. Or turn on
   **Hands-free listening** in Settings to listen continuously (Web Speech mode).
3. **Type** into the Ask field and press Enter.

Pick the recogniser language in **Settings → Voice language** (Hindi, Gujarati, or English +
Hinglish). Transcripts in Devanagari or Gujarati script are understood too.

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

| Check | Criterion                                                                      |
| ----- | ------------------------------------------------------------------------------ |
| AC1   | Silence invariant: no speech or tone while idle with live detections           |
| AC2   | Emergency override: 880 Hz tone < 200 ms, 10 / 10 trials, alert ≤ 6 words      |
| AC3   | Every reply ≤ 20 words, across all presets in all three languages              |
| AC4   | Echo immunity: 20 cycles with the app's own speech fed back into the mic       |
| AC5   | Acoustic gating: low-confidence and anchorless noise produce no reply          |
| AC6   | Privacy curtain: < 50 ms, video track disabled, confirmed by voice             |
| AC7   | HUD dividers rendered at 35 % and 65 % of the canvas width                     |
| REARM | Mic re-arms 85 ± 10 ms after playback                                          |
| LAT   | Edge query to speech start ≤ 150 ms                                            |
| A11Y  | axe-core WCAG 2.2 AA plus AAA contrast, in idle, emergency and curtain states  |
| MEM   | Tensor count flat during continuous inference (`E2E_SOAK_MS=300000` for 5 min) |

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
- Optional cloud path: add a repository **secret** `VITE_GEMINI_API_KEY` and, if needed, a
  repository **variable** `VITE_GEMINI_MODEL`. ⚠️ `VITE_*` values are embedded in the public
  JavaScript bundle, so anyone can read the key from the deployed site. Use a key restricted to
  `https://bibek198.github.io/*` in Google Cloud, or leave it unset (the app still answers spatial
  queries and raises emergency alerts on-device).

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
    vision/                Camera, COCO-SSD sentinel, spatial ring buffer, looming maths
    safety/                Emergency call-out system
    cloud/                 Gemini client and frame capture
    queryEngine.ts         Query → intent → edge / cloud / command → speech
    runtime.ts             Composition root wiring every subsystem
  ui/                      Accessible UI, state machine reducer, evaluator HUD, test bench
e2e/acceptance.mjs         Acceptance suite
```
