"""Server settings, all overridable with environment variables."""
from __future__ import annotations

import os
import shutil
from pathlib import Path


def _int(name: str, default: int) -> int:
    try:
        return int(os.environ.get(name, default))
    except ValueError:
        return default


def _flag(name: str, default: bool) -> bool:
    raw = os.environ.get(name)
    if raw is None:
        return default
    return raw.strip().lower() not in ("0", "false", "no", "off", "")


APP_VERSION = "1.1.0"

# Desktop mode: the server runs inside the Windows app, on the user's own PC.
# It listens on 127.0.0.1 only, is protected by a per-launch token, needs no
# sign-in, and saves finished files straight into a folder on the PC.
DESKTOP = _flag("VIDAUD_DESKTOP", False)
DESKTOP_TOKEN = os.environ.get("VIDAUD_TOKEN") or None

DATA_DIR = Path(os.environ.get("DATA_DIR", "/tmp/vidaud"))
JOBS_DIR = DATA_DIR / "jobs"

# Who may call the API from a browser. "*" is fine for the APK/desktop wrappers.
ALLOWED_ORIGINS = [
    o.strip()
    for o in os.environ.get(
        "ALLOWED_ORIGINS",
        "https://vidaud.web.app,https://vidaud.firebaseapp.com,https://vidaud.pages.dev,"
        "http://localhost:5000,http://127.0.0.1:5000,http://localhost:5173",
    ).split(",")
    if o.strip()
]
if DESKTOP:
    # The page inside the desktop app is served from one of these origins.
    ALLOWED_ORIGINS = ["http://tauri.localhost", "https://tauri.localhost", "tauri://localhost"]
    # Only for development, to try the app's page from a normal browser tab.
    ALLOWED_ORIGINS += [o.strip() for o in os.environ.get("VIDAUD_EXTRA_ORIGINS", "").split(",") if o.strip()]

# Require a valid Firebase (anonymous) sign-in on every call.
REQUIRE_AUTH = _flag("REQUIRE_AUTH", not DESKTOP)

MAX_CONCURRENT_JOBS = max(1, _int("MAX_CONCURRENT_JOBS", 2))
MAX_ACTIVE_JOBS_PER_USER = max(1, _int("MAX_ACTIVE_JOBS_PER_USER", 6))
MAX_FILESIZE = _int("MAX_FILESIZE_MB", 50000 if DESKTOP else 1500) * 1024 * 1024
FILE_TTL = _int("FILE_TTL_MINUTES", 30) * 60
MAX_PLAYLIST_ITEMS = _int("MAX_PLAYLIST_ITEMS", 100)
INFO_CACHE_TTL = _int("INFO_CACHE_SECONDS", 600)
INFO_CONCURRENCY = max(1, _int("INFO_CONCURRENCY", 4))

# Per-identity request limits (requests per minute).
RATE_INFO_PER_MIN = _int("RATE_INFO_PER_MIN", 40)
RATE_JOBS_PER_MIN = _int("RATE_JOBS_PER_MIN", 15)

# Optional help against datacenter-IP blocking (see README).
PROXY = os.environ.get("YTDLP_PROXY") or None
COOKIES_FILE = Path(os.environ.get("YTDLP_COOKIES_FILE", str(DATA_DIR / "cookies.txt")))
COOKIES_ENV = os.environ.get("YTDLP_COOKIES")  # full cookies.txt content


def _default_save_dir() -> Path | None:
    if not DESKTOP:
        return None
    from desktop import downloads_dir  # local import: only needed in desktop mode

    return downloads_dir() / "VidAud"


# Where finished files go in desktop mode. None means "serve them to the browser".
SAVE_DIR: Path | None = Path(os.environ["VIDAUD_SAVE_DIR"]) if os.environ.get("VIDAUD_SAVE_DIR") else _default_save_dir()


def ffmpeg_available() -> bool:
    return shutil.which("ffmpeg") is not None


def js_runtime() -> str | None:
    for name in ("deno", "node", "bun"):
        if shutil.which(name):
            return name
    return None
