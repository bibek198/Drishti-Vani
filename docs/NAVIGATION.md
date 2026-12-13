# Guide mode: how Drishti-Vani helps you walk

Drishti-Vani stays silent by default. Guide mode is the one feature that makes sound continuously, and only after you turn it on ("guide karo", "rasta dikhao", "take me to the chair", or the **START GUIDE** button).

## What the research says

| Finding                                                                                                                                                                                                                          | Source                                                                                                                                                                                  | What we took from it                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Continuous stereo-panned tones beat spoken turn-by-turn prompts. In Harvard's _Mobilio_ trial (chest-worn phone, cane, open-ear audio), users had 41% fewer obstacle contacts and walked about 13% faster than with Google Maps. | Harvard SEAS news; _Improving outdoor navigation for people with blindness using an AI-driven smartphone application and personalized audio guidance_ (Nature BME, 2026)                | The main cue is sound, not speech. The pan shows the way to go; pitch and rate show what is ahead.                  |
| Blind and low-vision users want guidance that knows about obstacles and their position. Today's AI describers (Be My Eyes, Seeing AI) describe scenes well but are weak at real-time avoidance.                                  | _Investigating Use Cases of AI-Powered Scene Description Applications for Blind and Low Vision People_; _How Blind and Low-Vision Individuals Prefer LVLM-Generated Scene Descriptions_ | Guide mode steers you around what is ahead. It does not narrate the room.                                           |
| Audio beacons, a sound that seems to come from the destination, made wayfinding easier (Microsoft Soundscape).                                                                                                                   | _Spatialized audio environmental awareness for blind users_; _Impact of spatial auditory navigation on user experience_                                                                 | Target mode plays a beacon panned toward the target and keeps it fixed in place as you turn, using the compass.     |
| Horizontally spatialized sound works for early-blind and late-blind people alike.                                                                                                                                                | _Spatial navigation with horizontally spatialized sounds in early and late blind individuals_                                                                                           | The pan is the main signal. Stereo headphones or open-ear buds are recommended.                                     |
| Phones with ARCore can measure depth in the browser through WebXR (Depth Sensing and Hit Test). This needs an immersive-ar session.                                                                                              | W3C WebXR Depth Sensing Module; Android Developers, _Develop with WebXR_; Google ARCore WebXR comparison                                                                                | **USE ARCORE DEPTH** gives measured depth on supported Android phones. Other devices keep the camera-only estimate. |

## How it works

1. **Free path** ([freePath.ts](../src/engine/navigation/freePath.ts)). Each camera frame's detections are projected into 7 columns across the walking corridor, each with an estimated distance. The finder chooses the free gap closest to straight ahead:
   - **CLEAR**: nothing inside the corridor within 3 m.
   - **STEER**: an obstacle ahead, so the cue points to the nearest wide-enough gap.
   - **BLOCKED**: obstacles within 2 m everywhere. Stop and turn slowly.
2. **Cue** ([guideCue.ts](../src/engine/navigation/guideCue.ts)). A short Web Audio tick panned toward the chosen direction:
   - **Clear:** a quiet heartbeat about every 2 s.
   - **Steering:** ticks speed up as the obstacle gets closer, like a parking sensor.
   - **Blocked:** low, fast ticks.
   - **Target:** the beacon pitch.
3. **Speech only for events** ([guideController.ts](../src/engine/navigation/guideController.ts)). Drishti speaks one short sentence when the situation changes, e.g. "Kursi aage, thoda daayein chaliye.":
   - A change must hold for 2 frames before it is spoken.
   - At most one sentence every 4 s.
   - "Pahunch gaye" when you reach the target.
4. **Safety first.** A hazard alert (DANGER/CAUTION) mutes the ticks immediately and keeps them muted for 1.5 s after it ends. The privacy curtain stops guide mode.
5. **Targets.** "<thing> tak le chalo" and "take me to <thing>" use the on-device detector's labels (chair, person, bottle, bench, car…). For anything the camera model cannot find (a door, a window), Drishti says so and keeps guiding around obstacles.

## Voice commands

| Language         | Start                                           | To a target           | Stop                                       |
| ---------------- | ----------------------------------------------- | --------------------- | ------------------------------------------ |
| Hindi / Hinglish | guide karo, rasta dikhao, navigation chalu karo | kursi tak le chalo    | guide band karo; while guiding: ruko, bas  |
| Gujarati         | rasto batavo, guide chalu karo                  | khurshi sudhi lai jao | guide bandh karo; while guiding: ubha raho |
| English          | guide me, start guide                           | take me to the chair  | stop guide; while guiding: stop            |

## Limits (camera-only)

- **Distance is estimated, not measured.** It comes from box height and typical object sizes, which is only reliable from about 1.6 m away. Reaching a target therefore also counts when it fills most of the frame. ARCore depth replaces this on supported phones (see below).
- **It only knows about objects the detector recognises.** Without ARCore, walls, kerbs, steps and holes are missed unless optional monocular depth (Settings → Depth) is on. Keep using a cane.
- **Hold the phone at chest height, facing forward.** A lanyard or chest mount works best, as in the Mobilio study.

## ARCore depth (Android)

On an Android phone with ARCore, **USE ARCORE DEPTH** on the guide card starts a WebXR `immersive-ar` session ([xrSession.ts](../src/engine/vision/xr/xrSession.ts)). The page stays on screen through DOM overlay.

- **Measured distances.** Each frame (10 Hz) the depth buffer is sampled to a 48 × 64 grid of metres ([xrDepth.ts](../src/engine/vision/xr/xrDepth.ts)). The camera's tilt comes from the phone's pose and its height from the `local-floor` space, so the floor can be removed.
- **Guide columns.** Guide mode gets, for each column, the nearest surface between 0.25 m and 2 m above the floor, which includes walls and furniture the detector has no name for. Target distance is measured too, so "Pahunch gaye" fires at about 1.4 m.
- **Hazards.** The hazard engine reads measured box distances and the same drop-off / obstacle / head-height analysis as monocular depth, without the scale guesswork.
- **Camera.** ARCore owns the camera during the session. With camera-access, its image is copied into the same `<video>`, so detection, memory and cloud questions keep working. Without it, guide mode steers from depth alone.
- **Ending.** The privacy curtain, pressing back, or **STOP ARCORE** ends the session; the normal camera comes back.

Try it on a phone over USB: `npm run dev:phone` (see the README).

## Sources

- Harvard SEAS, _A smartphone navigation app for people with blindness and low vision_: https://seas.harvard.edu/news/smartphone-navigation-app-people-blindness-and-low-vision
- _Improving outdoor navigation for people with blindness using an AI-driven smartphone application and personalized audio guidance_: https://www.researchgate.net/publication/413575103
- W3C, _WebXR Depth Sensing Module_: https://www.w3.org/TR/webxr-depth-sensing-1/
- Android Developers, _Develop with WebXR_: https://developer.android.com/develop/xr/develop-with-webxr
- Google, _ARCore and WebXR comparison_: https://developers.google.com/ar/develop/webxr/arcore-comparison
