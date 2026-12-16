#!/usr/bin/env bash
# Runs inside the Android emulator job: install the test build, start it, use it, take a picture.
set -uo pipefail
APK="${1:?apk}"; shift
PORT=18123; KEY=ci-key
adb install -r "$APK" || exit 1
adb shell pm grant app.ksdev.vidaud android.permission.POST_NOTIFICATIONS || true
adb shell am start -n app.ksdev.vidaud/.MainActivity --ei vidaud_port $PORT --es vidaud_token $KEY
adb forward tcp:$PORT tcp:$PORT
# While the smoke test downloads, watch for the "Downloading" notification (informational: it can be brief).
rm -f seen-downloading.flag
( while true; do
    n="$(adb shell dumpsys notification --noredact 2>/dev/null)"; case "$n" in *"android.title="*Downloading*) echo seen > seen-downloading.flag ;; esac
    sleep 0.5
  done ) &
watcher=$!
python3 scripts/android_smoke.py "http://127.0.0.1:$PORT" "$KEY" "$@" | tee smoke.log
status=${PIPESTATUS[0]}
kill $watcher 2>/dev/null
[ -f seen-downloading.flag ] && echo "INFO a Downloading notification was shown during the downloads" | tee -a smoke.log \
  || echo "INFO no Downloading notification was caught during the downloads (they may be too short)" | tee -a smoke.log
sleep 3
shown="$(adb shell dumpsys notification --noredact | tr -d '\r' | grep "NotificationRecord(.*pkg=app.ksdev.vidaud")"
if [ -n "$shown" ]; then echo "FAIL a VidAud notification is still showing after the downloads finished" | tee -a smoke.log; status=1
else echo "PASS no notification after the downloads finish" | tee -a smoke.log; fi
bash scripts/android-tools-test.sh x86_64 | tee tools.log
tools=${PIPESTATUS[0]}
[ "$status" -eq 0 ] && status=$tools
sleep 3
adb exec-out screencap -p > screenshot.png || true
bash scripts/android-notify-test.sh | tee notify.log
notify=${PIPESTATUS[0]}
[ "$status" -eq 0 ] && status=$notify
adb logcat -d > logcat-full.txt || true
grep -E "python|vidaud|AndroidRuntime|FATAL|chromium.*ERROR" logcat-full.txt | tail -300 > logcat.txt || true
{ echo "--- Movies"; adb shell ls -la /sdcard/Movies/VidAud/ 2>&1; echo "--- Music"; adb shell ls -la /sdcard/Music/VidAud/ 2>&1; } > storage.txt
exit $status
