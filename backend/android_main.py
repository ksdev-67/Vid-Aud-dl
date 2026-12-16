"""Starts VidAud's server inside the Android app.

The Kotlin side calls `start(...)` through Chaquopy, once, from a foreground service:

    Python.getInstance().getModule("android_main").callAttr("start", port, token, ...)

The server listens on 127.0.0.1 only, is protected by a per-launch token, needs no sign-in,
serves the app's own screens, and gives every finished file to Android's media store so the
gallery, music player and file manager can see it.
"""
from __future__ import annotations

import os
import sys
import threading
import time
import urllib.request
from pathlib import Path

UPDATE_EVERY = 12 * 3600  # seconds between yt-dlp update checks
LATEST_YTDLP = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp"

_server = None


def log(msg: str) -> None:
    print(f"[vidaud] {msg}", flush=True)


def _mime(path: Path, kind: str = "video") -> str:
    import mimetypes

    known = {".m4a": "audio/mp4", ".opus": "audio/ogg", ".mp3": "audio/mpeg", ".ogg": "audio/ogg",
             ".webm": "video/webm", ".mkv": "video/x-matroska", ".mp4": "video/mp4", ".srt": "application/x-subrip",
             ".zip": "application/zip"}
    mime = known.get(path.suffix.lower()) or mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    if kind in ("audio", "mp3") and mime.startswith("video/"):
        mime = "audio/" + mime.split("/", 1)[1]  # an audio-only .webm belongs in Music
    return mime


def _folder(mime: str) -> str:
    """Where in shared storage a file belongs. Android only lets each kind of file go in certain places."""
    if mime.startswith("audio/"):
        return "Music/VidAud"
    if mime.startswith("video/"):
        return "Movies/VidAud"
    return "Download/VidAud"


def _make_exporter(exporter, context):
    """Build the hook jobs.py calls with each finished file."""

    def on_saved(path: Path, kind: str = "video"):
        mime = _mime(path, kind)
        folder = _folder(mime)
        uri = exporter.export(context, str(path), path.name, mime, folder)
        if not uri:
            return None
        try:
            path.unlink()  # the copy in the media store is the file now
        except OSError:
            pass
        return str(uri), folder

    return on_saved


def _make_busy(busy, context):
    """Tells the app how many downloads are running. The app shows its notification only while that is above 0."""

    def on_busy(count) -> None:
        busy.update(context, int(count))

    return on_busy


def _prefer_ipv4() -> None:
    """Try IPv4 addresses first. Many phone networks have a broken IPv6 route; Python would then wait out the
    whole timeout on it before trying IPv4, which is what made some links take a long time to read."""
    import socket

    real = socket.getaddrinfo

    def getaddrinfo(*args, **kwargs):
        found = real(*args, **kwargs)
        return sorted(found, key=lambda item: item[0] != socket.AF_INET)  # stable: IPv4 first, IPv6 still works

    socket.getaddrinfo = getaddrinfo


def _warm_up() -> None:
    """Load yt-dlp's site readers now, while the person is still pasting a link, not on the first fetch.
    That load is most of the wait on a phone's very first link."""
    started = time.time()
    try:
        import yt_dlp
        import yt_dlp.extractor.extractors  # noqa: F401  (all the site readers)
        import yt_dlp.extractor.youtube  # noqa: F401

        yt_dlp.YoutubeDL({"quiet": True, "logger": None, "cachedir": False}).close()
        log(f"yt-dlp ready in {time.time() - started:.1f}s")
    except Exception as exc:  # only a head start; the first fetch loads it itself
        log(f"warm-up skipped ({exc})")


def update_ytdlp(data: Path) -> None:
    """Fetch the newest yt-dlp (a single pure-Python file) for the NEXT start."""
    stamp, target = data / "ytdlp-checked", data / "yt-dlp-update"
    try:
        if stamp.exists() and time.time() - stamp.stat().st_mtime < UPDATE_EVERY:
            return
        time.sleep(90)  # let the person's first links be read without this download competing for the network
        log("checking for a newer yt-dlp")
        tmp = target.with_suffix(".part")
        req = urllib.request.Request(LATEST_YTDLP, headers={"User-Agent": "VidAud"})
        with urllib.request.urlopen(req, timeout=60) as src, open(tmp, "wb") as out:
            out.write(src.read())
        import zipfile

        with zipfile.ZipFile(tmp) as z:  # must be a real yt-dlp bundle before it is ever used
            if "yt_dlp/version.py" not in z.namelist():
                raise ValueError("not a yt-dlp bundle")
        os.replace(tmp, target)
        stamp.write_text(str(time.time()))
        log("yt-dlp downloaded (applies on the next start)")
    except Exception as exc:  # offline or blocked: never matters for the running app
        log(f"yt-dlp update skipped: {exc}")


def _use_downloaded_ytdlp(data: Path) -> None:
    """A newer yt-dlp from an earlier run wins, if it loads and is newer than the bundled one."""
    bundle = data / "yt-dlp-update"
    if not bundle.is_file():
        return
    try:
        import importlib

        bundled = importlib.import_module("yt_dlp.version").__version__
        sys.path.insert(0, str(bundle))
        for name in [m for m in sys.modules if m == "yt_dlp" or m.startswith("yt_dlp.")]:
            del sys.modules[name]
        newer = importlib.import_module("yt_dlp.version").__version__
        if newer <= bundled:
            raise ImportError("not newer")
        importlib.import_module("yt_dlp")
        log(f"using downloaded yt-dlp {newer} (was {bundled})")
    except Exception as exc:
        log(f"keeping the bundled yt-dlp ({exc})")
        if str(bundle) in sys.path:
            sys.path.remove(str(bundle))
        for name in [m for m in sys.modules if m == "yt_dlp" or m.startswith("yt_dlp.")]:
            del sys.modules[name]


def start(port, token, files_dir, static_dir, native_lib_dir, version, exporter=None, context=None, busy=None) -> None:
    """Run the server on 127.0.0.1:port in a background thread and return."""
    global _server
    files, libs = Path(str(files_dir)), Path(str(native_lib_dir))
    data = files / "data"
    (data / "work").mkdir(parents=True, exist_ok=True)
    (files / "saved").mkdir(parents=True, exist_ok=True)

    env = os.environ
    env.update({
        "VIDAUD_DESKTOP": "1", "VIDAUD_ANDROID": "1", "VIDAUD_TOKEN": str(token),
        "DATA_DIR": str(data / "work"), "VIDAUD_SAVE_DIR": str(files / "saved"),
        "VIDAUD_STATIC_DIR": str(static_dir),
        "VIDAUD_EXTRA_ORIGINS": f"http://127.0.0.1:{int(port)}",
        "VIDAUD_CACHE_DIR": str(data / "ytdlp-cache"),
        "VIDAUD_SOCKET_TIMEOUT": "10",
    })
    for key, name in (("VIDAUD_QUICKJS", "libqjs.so"), ("VIDAUD_FFMPEG", "libffmpeg.so")):
        if (libs / name).is_file():
            env[key] = str(libs / name)
    here = str(Path(__file__).resolve().parent)
    if here not in sys.path:
        sys.path.insert(0, here)

    _use_downloaded_ytdlp(data)
    import config

    config.APP_VERSION = str(version)
    if exporter is not None and context is not None:
        config.ON_SAVED = _make_exporter(exporter, context)
    if busy is not None and context is not None:
        config.ON_BUSY = _make_busy(busy, context)
    _prefer_ipv4()

    import uvicorn

    from app import app

    cfg = uvicorn.Config(app, host="127.0.0.1", port=int(port), log_level="warning", log_config=None,
                         access_log=False)
    _server = uvicorn.Server(cfg)
    threading.Thread(target=_server.run, daemon=True, name="vidaud-server").start()
    threading.Thread(target=update_ytdlp, args=(data,), daemon=True, name="ytdlp-update").start()
    threading.Thread(target=_log_tools, daemon=True, name="tool-check").start()
    threading.Thread(target=_warm_up, daemon=True, name="warm-up").start()
    log(f"server starting on 127.0.0.1:{int(port)}")


def _log_tools() -> None:
    """Write what the app carries, and what yt-dlp makes of it, to the log. Helps when something does not work."""
    try:
        import config

        log(f"ffmpeg: {config.FFMPEG_PATH or 'not bundled'}; quickjs: {config.QUICKJS_PATH or 'not bundled'}")
        if config.QUICKJS_PATH:
            from yt_dlp.utils._jsruntime import QuickJsRuntime

            log(f"yt-dlp's view of QuickJS: {QuickJsRuntime(path=config.QUICKJS_PATH).info}")
    except Exception as exc:  # diagnostics only
        log(f"tool check skipped ({exc})")


def stop() -> None:
    if _server is not None:
        _server.should_exit = True
