#!/usr/bin/env bash
# End-to-end test on Linux: real Electron and Chromium audio capture, a fake mic from a WAV
# file, a recording played as the call, a real whisper-server, the engine, and the brief.
#
# Needs: xvfb-run, espeak-ng, a built whisper-server and a ggml model.
#   WHISPER_SERVER_BIN=/path/to/whisper-server WHISPER_MODEL=/path/to/ggml-base.en.bin \
#     apps/desktop/test/e2e/run.sh [transcript] [seconds]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
app="$(cd "$here/../.." && pwd)"
root="$(cd "$app/../.." && pwd)"
transcript="${1:-$root/fixtures/transcripts/ai-onboarding.txt}"
seconds="${2:-170}"
out="$(mktemp -d)"
: "${WHISPER_SERVER_BIN:?set WHISPER_SERVER_BIN}" "${WHISPER_MODEL:?set WHISPER_MODEL}"

python3 -I "$here/make-audio.py" "$transcript" "$out" "$seconds"
(cd "$app" && npx tsup >/dev/null && npx vite build >/dev/null)
electron="$(cd "$app" && node -e 'process.stdout.write(require("electron"))')"
unset NODE_OPTIONS
(cd "$app" && JTBA_USER_DATA="$out/userdata" JTBA_WHISPER_BIN="$WHISPER_SERVER_BIN" JTBA_WHISPER_MODEL="$WHISPER_MODEL" \
  JTBA_SIMULATE_CALL="$out/call.wav" JTBA_FAKE_MIC_WAV="$out/mic.wav" JTBA_E2E_OUT="$out/result.json" \
  JTBA_TEMPLATE="${JTBA_TEMPLATE:-ai-delivery}" JTBA_E2E_SCREENSHOTS="$out/shots" JTBA_E2E_SCREENSHOT_AT_MS="${SHOT_AT_MS:-72000}" \
  timeout $((seconds + 240)) xvfb-run -a -s "-screen 0 1440x900x24" "$electron" . --no-sandbox --password-store=basic >"$out/electron.log" 2>&1)

python3 -I - "$out/result.json" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
assert "error" not in d, d.get("error")
segs = d["segments"]
me = [s for s in segs if s["isMe"]]
them = [s for s in segs if not s["isMe"]]
shown = [s for s in d["suggestions"] if s.get("shownAt")]
print(f"{len(them)} lines from the call, {len(me)} from the mic, {len(shown)} questions shown")
for s in shown:
    print("  asked:", s["text"])
assert len(them) >= 5 and len(me) >= 3, "too little transcribed"
assert shown, "no question was shown"
assert d["brief"] and "markdown" in d["brief"], "no brief"
print("E2E OK")
PY
echo "Output: $out"
