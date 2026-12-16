#!/usr/bin/env bash
# Copies the downloader (Python) and the app screens into the Android project.
# The build workflow runs this first; run it yourself before opening android/ in Android Studio.
set -euo pipefail
cd "$(dirname "$0")/.."

PY=android/app/src/main/python
WEB=android/app/src/main/assets/web
rm -rf "$PY" "$WEB"
mkdir -p "$PY" "$WEB"

# Only the server's own modules: no tests (they carry a fake yt-dlp) and no Windows-only entry point.
for f in backend/*.py; do
  case "$(basename "$f")" in desktop_main.py|__init__.py) continue ;; esac
  cp "$f" "$PY/"
done
cp -R public/. "$WEB/"
rm -f "$WEB/sw.js"  # no offline cache inside the app: the screens are already on the phone

# A phone never gets the side menu, not even when it is turned sideways or is a folding phone that is
# opened up: the screens' "small screen" rules (top bar + bottom tabs) are switched on at every width.
for css in "$WEB"/css/*.css; do
  sed -i \
    -e 's/@media (min-width: 900px) and (max-width: 1099px)/@media not all/g' \
    -e 's/(max-width: 899px)/(min-width: 0px)/g' \
    "$css"
done
if grep -q "max-width: 899px" "$WEB"/css/*.css; then echo "small-screen rules were not switched on" >&2; exit 1; fi
echo "python: $(ls "$PY" | wc -l) files, screens: $(find "$WEB" -type f | wc -l) files"
