# Design rationale

Drishti-Vani is an assistive app first and a demo second. The interface has two audiences:
low-vision users, who need large text, high contrast and calm, predictable states, and
sighted evaluators, who need to see what the camera and the model are doing. Every choice
below serves one of them, and every text/surface pair is checked against WCAG 2.2 AAA by the
acceptance suite (`npm run e2e`) in dark, light and phone layouts.

## Tokens — "Retro Monochrome"

The look follows the team's design canvas _Drishti-Vani · Retro Monochrome UI_: a light dotted
ground, raised neumorphic cards, recessed tracks, gradient icon discs, a dark dot-matrix camera
screen, dot-matrix display type and a single red accent. All tokens are CSS custom properties in
`src/index.css`, mapped to Tailwind utilities. One light theme, plus **high contrast**
(`prefers-contrast: more` or Settings → Contrast), which swaps soft shadows for solid outlines.

### Colour

| Token               | Value                     | Use                                                                   |
| ------------------- | ------------------------- | --------------------------------------------------------------------- |
| ground              | `#E6E6E3` + 16px dot grid | Page                                                                  |
| card                | `#F4F4F1`                 | Raised cards (inset highlight + soft drop shadow)                     |
| recess              | `#E0E0DD`                 | Segmented tracks, input pill, metric pills                            |
| raised              | `#FCFCFA`                 | Selected segment, light discs                                         |
| ink                 | `#111111`                 | Primary text (≥ 13.2:1)                                               |
| ink-2               | `#3A3A38`                 | Secondary text (≥ 8.0:1; the canvas's `#5A5A57` darkened to meet AAA) |
| screen              | `#0E0E0E` + 14px dot grid | Camera screen, mic meter, dark discs                                  |
| screen-text / muted | `#EDEDED` / `#BDBDBD`     | Text on the dark screen (12.9:1 / 8.1:1)                              |
| red                 | `#D71921`                 | Dots, glows, outlines (never small text)                              |
| red-strong          | `#A51217`                 | Fills with white text (7.8:1), large red text                         |
| red-text            | `#7F0E12`                 | Small red text on light surfaces (7.4:1)                              |

### Type, shape, motion

- **Doto** (dot-matrix) for the wordmark, headings, the question and big states; **Space
  Mono** uppercase labels with 1.5–2px tracking; **Space Grotesk** for body and answers; Noto
  Sans Devanagari/Gujarati for Indic text (never uppercased).
- **Radii:** pill header 999px, cards 24–34px, tiles 22px, screen 26px.
- **Motion:** floating discs, blinking status dots, tile lift on hover, dot-matrix mic meter,
  fading Parda curtain; hazard flashes stay under 3 per second; everything is disabled by
  `prefers-reduced-motion`.
- **Focus:** a 2px ink ring on every interactive element (the Ask pill rings the whole field).

## Layout

- **Desktop (≥1024px):** 12-column grid, max 1280px. Camera 7 columns; answer, Ask field and
  test bench 5 columns. One page scroll, no nested scroll areas.
- **Phone (390px):** two-tier header (brand + settings; input mode + Parda), camera at 4:3,
  answer card directly below, test bench in a bottom sheet, sticky bottom bar with **Tests**,
  a large **Ask** button and **Parda**, inside safe-area insets.

## Components

| Component            | Purpose                                                                                                                                              |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Header               | Logo mark (eye whose iris is a sound wave), wordmark, speech-input segmented control, Parda switch, Settings                                         |
| HazardBanner         | Full-width high-contrast alert: icon + heading + spoken text + vehicle class                                                                         |
| StatusBanner         | Compact, dismissible issues (camera, microphone, offline, cloud key) with actions                                                                    |
| CameraViewport + HUD | Zone tints, active-zone highlight, corner brackets, ≥14px labels, skeleton, error card with Retry, sliding Parda curtain                             |
| AnswerCard           | The hero: live state, "You asked" with input attribution (via Wispr Flow / microphone / typed / test bench), the answer at 28–34px, latency and path |
| DictationField       | The visible Wispr Flow target ("Ask Drishti-Vani")                                                                                                   |
| TestBench            | Language segmented control, equal-height tiles with Edge / Cloud / Voice command / Safety badges, disabled-with-explanation states                   |
| ActionBar            | Phone thumb zone: Tests, Ask, Parda                                                                                                                  |
| SettingsSheet        | Wispr Flow (desktop/phone), reply language, theme, contrast                                                                                             |
| Toast                | Short event messages (e.g. "No vehicle in view")                                                                                                     |

## States

| State             | What the user sees and hears                                                                          |
| ----------------- | ----------------------------------------------------------------------------------------------------- |
| Starting          | Skeleton camera, "Initializing sensors & models", spinner                                             |
| Ready             | Breathing green dot, "Ready · dictate with Wispr Flow" or "Ready · tap Ask to speak"                  |
| Hearing           | Yellow waveform, "Hearing you…", the live words as they arrive                                        |
| Thinking          | Accent waveform, "Thinking…"                                                                          |
| Speaking          | Cyan waveform with pulse, the answer at hero size, "Speak or tap Ask to interrupt"                    |
| Didn't catch      | "Heard “…” — that's not a question I know" with example questions; no speech                          |
| Hazard            | Red banner + red screen frame + red box on the real vehicle, tone, voice, vibration                   |
| Parda on          | Curtain slides over the camera, "Camera hidden", announced to screen readers; mic keeps listening     |
| Camera error      | Calm card in the camera area with **Retry camera**, plus a dismissible banner offering the test bench |
| Cloud key missing | Banner "Cloud reading off"; cloud tiles disabled with "Needs a Gemini key"                            |
| Offline           | Banner "Offline"; cloud tiles disabled with "Offline"; spatial answers keep working                   |

## Checklist against the review

| #   | Problem               | Change                                                                                                       |
| --- | --------------------- | ------------------------------------------------------------------------------------------------------------ |
| 1   | Weak hierarchy        | Answer is the hero (28–34px bold); wordmark 20px; camera and tools visually secondary                        |
| 2   | Identical cards       | Surface scale 0–3, elevation e1–e3, radius scale, restrained accent                                          |
| 3   | Flat camera box       | Zone tints, active-zone highlight, corner brackets, ≥14px labels, skeleton, error card with Retry            |
| 4   | Shouting error banner | Compact dismissible banners with icon + text + actions (Retry camera / Continue with test bench)             |
| 5   | No visible modes      | Distinct states for ready, hearing, thinking, speaking, didn't-catch, hazard, cloud key, offline, Parda      |
| 6   | Test bench            | Badges, disabled-with-explanation, equal tile heights, no scroll-in-scroll, bottom sheet on phones           |
| 7   | Segmented controls    | Filled accent + check for the selected option, 48px targets, 16px sentence-case labels, Indic not uppercased |
| 8   | Mobile crowding       | Two-tier header, full wordmark, camera 4:3, answer below it, tools in a sheet, sticky Ask bar                |
| 9   | Parda switch          | Labelled switch with state text, sliding curtain, "Camera hidden", screen-reader announcement                |
| 10  | No identity           | Logo mark + wordmark, Inter + Noto Sans Devanagari/Gujarati                                                  |
