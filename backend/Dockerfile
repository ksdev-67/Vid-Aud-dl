FROM python:3.12-slim

# ffmpeg merges video + audio and converts to MP3.
# deno runs the JavaScript challenges YouTube now requires (used by yt-dlp).
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY --from=denoland/deno:bin /deno /usr/local/bin/deno

# Hugging Face Spaces runs containers as uid 1000.
RUN useradd -m -u 1000 app
USER app
ENV PATH="/home/app/.local/bin:${PATH}" \
    PYTHONUNBUFFERED=1 \
    DATA_DIR=/tmp/vidaud \
    PORT=7860
WORKDIR /home/app/backend

COPY --chown=app:app requirements.txt .
RUN pip install --no-cache-dir --user -r requirements.txt

COPY --chown=app:app . .
RUN chmod +x entrypoint.sh

EXPOSE 7860
CMD ["./entrypoint.sh"]
