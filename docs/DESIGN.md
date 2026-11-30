# Design rationale

Drishti-Vani is an assistive app first and a demo second. The interface has two audiences:
low-vision users, who need large text, high contrast and calm, predictable states, and
sighted evaluators, who need to see what the camera and the model are doing. Every choice
below serves one of them, and every text/surface pair is checked against WCAG 2.2 AAA by the
acceptance suite (`npm run e2e`) in dark, light and phone layouts.

## Tokens

All tokens are CSS custom properties in `src/index.css`, mapped to Tailwind utilities. Three
themes switch by variables only: **dark** (default), **light** (`prefers-color-scheme: light` or
Settings), **high contrast** (`prefers-contrast: more` or Settings).

### Colour

| Token              | Dark                  | Light                 | Use                                                           |
| ------------------ | --------------------- | --------------------- | ------------------------------------------------------------- |
| `bg` / surface-0   | `#0B0F19`             | `#F6F7F9`             | Page                                                          |
| surface-1          | `#121826`             | `#FFFFFF`             | Cards                                                         |
| surface-2          | `#1A2233`             | `#EEF1F5`             | Raised controls, tracks                                       |
| surface-3          | `#232D42`             | `#FFFFFF`             | Sheets, popovers, toasts                                      |
| border / strong    | `#2A3446` / `#3D4A61` | `#D5DAE3` / `#AEB6C4` | Hairlines                                                     |
| text               | `#FFFFFF`             | `#0B0F19`             | Primary text (≥ 13.7:1)                                       |
| text-secondary     | `#C5CEDC`             | `#3B4556`             | Secondary text (≥ 8.5:1)                                      |
| accent (fill)      | `#FACC15`             | `#FACC15`             | Primary actions, selected state, with `#0B0F19` text (12.5:1) |
| accent-text        | `#FACC15`             | `#713F12`             | Accent used as text (≥ 7.6:1)                                 |
| success-text       | `#5EEAD4`             | `#134E4A`             | Ready / Parda states                                          |
| danger fill / deep | `#DC2626` / `#991B1B` | same                  | Hazard banner (white text 8.3:1 on deep)                      |
| danger-text        | `#FCA5A5`             | `#991B1B`             | Hazard copy on neutral surfaces                               |
| info-text          | `#93C5FD`             | `#1E40AF`             | Informational banners                                         |

High contrast replaces surfaces with pure black, borders with white and accent text with
`#FFE500`.

### Type, spacing, shape, motion

- **Fonts:** Inter for UI; Noto Sans Devanagari and Noto Sans Gujarati for Indic text (Google
  Fonts, `display=swap`, system fallbacks). Indic spans carry `lang` and are never uppercased
  or letter-spaced.
- **Type scale:** 12 / 14 / 16 / 20 / 24 / 32 / 40. Body ≥ 16px; the spoken answer is the hero
  at 28–34px; 14px only for metadata and badges.
- **Spacing:** 4 / 8 / 12 / 16 / 24 / 32 / 48. Desktop gutters 24px.
- **Radius:** 8 / 12 / 16 / 24 / pill.
- **Elevation:** e1 (cards), e2 (raised), e3 (sheets/toasts).
- **Motion:** 120 / 200 / 320 ms with `cubic-bezier(0.2, 0.8, 0.2, 1)`. Waveform while hearing,
  pulse while speaking, zone highlight, curtain slide. Hazard animation stays under 3
  alternations per second. `prefers-reduced-motion` disables all of it.
- **Focus:** one 3px ring on every interactive element.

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
| SettingsSheet        | Input mode, hands-free, voice language, theme, contrast                                                                                              |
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
