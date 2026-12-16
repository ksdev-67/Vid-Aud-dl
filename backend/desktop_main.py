"""Starts the VidAud server inside the desktop app.

The Windows app runs this with its own bundled Python:

    python.exe desktop_main.py

It reads its settings from environment variables set by the app:
    PORT               port on 127.0.0.1 (the app picks a free one)
    VIDAUD_TOKEN       secret the app's window sends with every request
    VIDAUD_BIN_DIR     folder with ffmpeg, ffprobe and deno
    VIDAUD_DATA_DIR    folder for temporary files, logs and yt-dlp updates
    VIDAUD_PARENT_PID  the app's process id; the server stops when the app does
    VIDAUD_SAVE_DIR    optional, where finished files go (default: Downloads\\VidAud)
"""
from __future__ import annotations

import os
import subprocess
import sys
import threading
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
DATA = Path(os.environ.get("VIDAUD_DATA_DIR") or (Path.home() / ".vidaud"))
UPDATE_DIR = DATA / "pylib"
UPDATE_EVERY = 12 * 3600  # seconds between yt-dlp update checks


def log(msg: str) -> None:
    print(f"[vidaud] {msg}", flush=True)


def prepare_environment() -> None:
    os.environ.setdefault("VIDAUD_DESKTOP", "1")
    os.environ.setdefault("DATA_DIR", str(DATA / "work"))
    os.environ.setdefault("VIDAUD_CACHE_DIR", str(DATA / "ytdlp-cache"))  # what yt-dlp learns about a site is kept
    (DATA / "work").mkdir(parents=True, exist_ok=True)

    bin_dir = os.environ.get("VIDAUD_BIN_DIR")
    if bin_dir and Path(bin_dir).is_dir():
        os.environ["PATH"] = bin_dir + os.pathsep + os.environ.get("PATH", "")

    # A newer yt-dlp downloaded by an earlier run wins over the one that shipped with the app.
    if UPDATE_DIR.is_dir():
        sys.path.insert(0, str(UPDATE_DIR))
    sys.path.insert(0, str(HERE))


def watch_parent(pid: int) -> None:
    """Exit when the app that started us is gone, so no server is left running."""
    if os.name == "nt":
        import ctypes

        SYNCHRONIZE = 0x00100000
        handle = ctypes.windll.kernel32.OpenProcess(SYNCHRONIZE, False, pid)
        if not handle:
            os._exit(0)  # the app is already gone
        ctypes.windll.kernel32.WaitForSingleObject(handle, 0xFFFFFFFF)
        os._exit(0)
    while True:
        try:
            os.kill(pid, 0)
        except OSError:
            os._exit(0)
        time.sleep(2)


def update_ytdlp() -> None:
    """Fetch the newest yt-dlp for the NEXT start. Sites change often; this keeps downloads working."""
    stamp = DATA / "ytdlp-checked"
    try:
        if stamp.exists() and time.time() - stamp.stat().st_mtime < UPDATE_EVERY:
            return
        log("checking for a newer yt-dlp")
        cmd = [sys.executable, "-m", "pip", "install", "--upgrade", "--quiet", "--disable-pip-version-check",
               "--target", str(UPDATE_DIR), "yt-dlp[default]"]
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        done = subprocess.run(cmd, capture_output=True, text=True, timeout=300, creationflags=flags)
        if done.returncode == 0:
            stamp.parent.mkdir(parents=True, exist_ok=True)
            stamp.write_text(str(time.time()))
            log("yt-dlp is up to date (a newer version applies on the next start)")
        else:
            lines = (done.stderr or "").strip().splitlines()
            log("yt-dlp update skipped: " + (lines[-1] if lines else f"pip exit code {done.returncode}"))
    except Exception as exc:  # offline, antivirus, timeout: never matters for the running app
        log(f"yt-dlp update skipped: {exc}")


def warm_up() -> None:
    """Load yt-dlp's site readers now, so the first link is not slowed down by that."""
    started = time.time()
    try:
        import yt_dlp
        import yt_dlp.extractor.extractors  # noqa: F401
        import yt_dlp.extractor.youtube  # noqa: F401

        yt_dlp.YoutubeDL({"quiet": True, "logger": None, "cachedir": False}).close()
        log(f"yt-dlp ready in {time.time() - started:.1f}s")
    except Exception as exc:  # only a head start
        log(f"warm-up skipped ({exc})")


def main() -> None:
    prepare_environment()
    import uvicorn

    from app import app  # imported after the paths above are set up

    port = int(os.environ.get("PORT", "7860"))
    parent = os.environ.get("VIDAUD_PARENT_PID")
    if parent and parent.isdigit():
        threading.Thread(target=watch_parent, args=(int(parent),), daemon=True, name="parent-watch").start()
    threading.Thread(target=warm_up, daemon=True, name="warm-up").start()
    if os.environ.get("VIDAUD_NO_UPDATE") != "1":
        threading.Thread(target=update_ytdlp, daemon=True, name="ytdlp-update").start()

    log(f"starting on 127.0.0.1:{port}")
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning", log_config=None, access_log=False)


if __name__ == "__main__":
    main()
