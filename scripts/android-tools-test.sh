#!/usr/bin/env bash
# Runs the programs that are bundled in the app (FFmpeg, FFprobe, QuickJS) ON the emulator, as the app
# itself, and checks that they work. Needs the debug build installed (run-as only works on those).
set -uo pipefail
PKG=app.ksdev.vidaud
ABI="${1:-x86_64}"
base="$(adb shell pm path "$PKG" | head -1 | tr -d '\r' | sed 's/^package://; s#/[^/]*$##')"
LIB="$base/lib/$ABI"
fail=0
ok()  { echo "PASS $1"; }
bad() { echo "FAIL $1  [$2]"; fail=1; }
run() { adb shell run-as "$PKG" "$@" 2>&1 | tr -d '\r'; }
# runsh '<commands>': a shell line run as the app (quoted so redirects happen inside the app, not on the outer shell)
runsh() { adb shell "run-as $PKG sh -c '$1'" 2>&1 | tr -d '\r'; }

echo "programs in $LIB:"; adb shell ls -la "$LIB" 2>&1 | tr -d '\r'

# ---- QuickJS
out="$(run "$LIB/libqjs.so" --help | head -2)"; echo "$out"
case "$out" in *QuickJS*) ok "QuickJS starts" ;; *) bad "QuickJS starts" "$out" ;; esac
printf 'console.log(6*7)\n' | adb shell "run-as $PKG sh -c 'cat > files/t.js'" >/dev/null
out="$(run "$LIB/libqjs.so" --script files/t.js)"
[ "$out" = "42" ] && ok "QuickJS runs a script" || bad "QuickJS runs a script" "$out"

# ---- FFmpeg
ver="$(run "$LIB/libffmpeg.so" -hide_banner -version)"; echo "$ver" | head -3
case "$ver" in *"ffmpeg version"*) ok "FFmpeg starts" ;; *) bad "FFmpeg starts" "$ver" ;; esac
case "$ver" in *"--enable-gpl"*|*"--enable-nonfree"*) bad "FFmpeg is the LGPL build" "$ver" ;; *) ok "FFmpeg is the LGPL build" ;; esac
enc="$(run "$LIB/libffmpeg.so" -hide_banner -encoders)"
case "$enc" in *libmp3lame*) ok "MP3 encoder present" ;; *) bad "MP3 encoder present" "$enc" ;; esac

FF="$LIB/libffmpeg.so"
src="-f s16le -ar 44100 -ac 2 -t 2 -i /dev/zero"
out="$(run "$FF" -y -hide_banner -loglevel error $src -c:a libmp3lame -b:a 128k files/t.mp3)"
size="$(runsh 'wc -c < files/t.mp3' | tr -d ' ')"
[ "${size:-0}" -gt 20000 ] 2>/dev/null && ok "makes an MP3 ($size bytes)" || bad "makes an MP3" "$out size=$size"

out="$(run "$LIB/libffprobe.so" -v error -show_entries stream=codec_name -of default=nw=1 files/t.mp3)"
case "$out" in *codec_name=mp3*) ok "FFprobe reads it" ;; *) bad "FFprobe reads it" "$out" ;; esac

out="$(run "$FF" -y -hide_banner -loglevel error $src -c:a aac -b:a 128k files/t.m4a)"
size="$(runsh 'wc -c < files/t.m4a' | tr -d ' ')"
[ "${size:-0}" -gt 5000 ] 2>/dev/null && ok "makes an AAC file ($size bytes)" || bad "makes an AAC file" "$out size=$size"

out="$(run "$FF" -y -hide_banner -loglevel error -i files/t.m4a -i files/t.mp3 -map 0 -map 1 -c copy files/merged.mkv)"
n="$(run "$LIB/libffprobe.so" -v error -show_entries stream=index -of csv=p=0 files/merged.mkv | wc -l | tr -d ' ')"
[ "$n" = "2" ] && ok "joins two files without re-encoding" || bad "joins two files without re-encoding" "$out streams=$n"

out="$(run "$FF" -y -hide_banner -loglevel error -i files/t.m4a -c copy -movflags +faststart files/t.mp4)"
[ -z "$out" ] && ok "writes an MP4 container" || bad "writes an MP4 container" "$out"

runsh 'rm -f files/t.js files/t.mp3 files/t.m4a files/t.mp4 files/merged.mkv' >/dev/null
exit $fail
