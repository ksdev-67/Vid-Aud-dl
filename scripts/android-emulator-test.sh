#!/usr/bin/env bash
# Runs inside the Android emulator job: install the test build, start it, use it, take a picture.
set -uo pipefail
APK="${1:?apk}"; shift
PORT=18123; KEY=ci-key
adb install -r "$APK" || exit 1
adb shell pm grant app.ksdev.vidaud android.permission.POST_NOTIFICATIONS || true
adb shell am start -n app.ksdev.vidaud/.MainActivity --ei vidaud_port $PORT --es vidaud_token $KEY
adb forward tcp:$PORT tcp:$PORT
python3 scripts/android_smoke.py "http://127.0.0.1:$PORT" "$KEY" "$@" | tee smoke.log
status=${PIPESTATUS[0]}
bash scripts/android-tools-test.sh x86_64 | tee tools.log
tools=${PIPESTATUS[0]}
[ "$status" -eq 0 ] && status=$tools
sleep 3
adb exec-out screencap -p > screenshot.png || true
adb logcat -d > logcat-full.txt || true
grep -E "python|vidaud|AndroidRuntime|FATAL|chromium.*ERROR" logcat-full.txt | tail -300 > logcat.txt || true
{ echo "--- Movies"; adb shell ls -la /sdcard/Movies/VidAud/ 2>&1; echo "--- Music"; adb shell ls -la /sdcard/Music/VidAud/ 2>&1; } > storage.txt
exit $status
