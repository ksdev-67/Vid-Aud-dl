#!/usr/bin/env bash
# Checks VidAud's notifications on the emulator (test build only):
#   - nothing is shown while nothing is going on
#   - a download in progress shows "Downloading N files", and it goes away when it ends
#   - a scheduled download that comes due while the app is not on screen shows "ready"
set -uo pipefail
PKG=app.ksdev.vidaud
fail=0
ok()  { echo "PASS $1"; }
bad() { echo "FAIL $1  [$2]"; fail=1; }
# Only notifications that are showing right now ("NotificationRecord"); removed ones are listed elsewhere.
posted() { adb shell dumpsys notification --noredact | tr -d '\r' | grep -A40 "NotificationRecord(.*pkg=$PKG" ; }
debug() { adb shell "am broadcast -n $PKG/.DebugReceiver $*" 2>&1 | tr -d '\r' | tail -1; }

# The app must be on screen and its downloader running before anything is pretended.
adb shell input keyevent KEYCODE_WAKEUP >/dev/null 2>&1 || true
adb shell am start -n $PKG/.MainActivity >/dev/null 2>&1
for _ in $(seq 1 40); do
  adb shell dumpsys activity activities | tr -d '\r' | grep -E "(mResumedActivity|topResumedActivity).*$PKG" >/dev/null && break
  sleep 1
done
sleep 5
adb shell dumpsys activity activities | tr -d '\r' | grep -E "(mResumedActivity|topResumedActivity)" | head -2

[ -z "$(posted)" ] && ok "no notification while idle" || bad "no notification while idle" "$(posted | head -5)"

debug --es do busy --ei n 2; sleep 5   # a notification only shows after 1.5 s of work
out="$(posted)"
case "$out" in *"Downloading 2 files"*) ok "download in progress is shown" ;; *) bad "download in progress is shown" "$(echo "$out" | head -8)" ;; esac
debug --es do busy --ei n 0; sleep 4
[ -z "$(posted)" ] && ok "notification is gone when the download ends" || bad "notification is gone when the download ends" "$(posted | head -5)"

# A scheduled download comes due while VidAud is not on screen.
adb shell input keyevent KEYCODE_HOME; sleep 2
due=$(( $(date +%s) * 1000 + 6000 ))
debug --es do schedule --es json "'[{\"at\":$due,\"title\":\"Test video\"}]'"
sleep 2
alarms="$(adb shell dumpsys alarm | tr -d '\r')"   # kept in a variable: "grep -q" would break the pipe under pipefail
case "$alarms" in *"$PKG"*) found=1 ;; *) found=0 ;; esac
[ "$found" = 1 ] && ok "alarm is set for the scheduled download" || bad "alarm is set for the scheduled download" "not in dumpsys alarm"
for _ in $(seq 1 12); do sleep 5; out="$(posted)"; case "$out" in *"scheduled download is ready"*) break ;; esac; done
case "$out" in *"scheduled download is ready"*) ok "\"ready\" shows when a scheduled download is due" ;; *) bad "\"ready\" shows when a scheduled download is due" "$(echo "$out" | head -8)" ;; esac
case "$out" in *"Test video"*) ok "it names the download" ;; *) bad "it names the download" "$(echo "$out" | head -8)" ;; esac
exit $fail
