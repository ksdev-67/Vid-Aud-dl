#!/bin/sh
# Sites change often and yt-dlp ships fixes within days, so pull the newest
# release every time the container starts. Set AUTO_UPDATE_YTDLP=0 to skip.
if [ "${AUTO_UPDATE_YTDLP:-1}" != "0" ]; then
  pip install --no-cache-dir --user -U "yt-dlp[default]" >/dev/null 2>&1 \
    && echo "yt-dlp updated" || echo "yt-dlp update skipped (offline?)"
fi

exec uvicorn app:app --host 0.0.0.0 --port "${PORT:-7860}" \
  --proxy-headers --forwarded-allow-ips='*'
