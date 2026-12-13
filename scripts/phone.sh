#!/usr/bin/env bash
# Run the dev app on an Android phone over USB, for ARCore depth (WebXR needs a secure
# context; adb reverse makes the phone's localhost reach this computer, and localhost is
# secure, so no certificate is needed).
#
#   1. Phone: Settings → Developer options → USB debugging on; plug in; allow this computer.
#   2. Here: npm run dev:server   (other terminal, for cloud answers and the natural voice)
#   3. Here: npm run dev:phone
#   4. Phone Chrome: http://localhost:5173 (http, not https) → tap once → START GUIDE /
#      USE ARCORE DEPTH
#   Debug: chrome://inspect on this computer shows the phone's console.
set -euo pipefail
PORT="${PORT:-5173}"
if ! command -v adb >/dev/null 2>&1; then
  echo "adb not found. Install Android platform-tools (brew install android-platform-tools)." >&2
  exit 1
fi
if ! adb get-state >/dev/null 2>&1; then
  echo "No phone found. Plug it in with USB debugging on, then accept the prompt on the phone." >&2
  adb devices
  exit 1
fi
adb reverse "tcp:${PORT}" "tcp:${PORT}"
echo "Phone: open http://localhost:${PORT} in Chrome (http, not https)."
if lsof -nP -iTCP:"${PORT}" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "A dev server is already running on port ${PORT}; the phone now reaches it."
  exit 0
fi
exec npx vite --port "${PORT}" --strictPort
