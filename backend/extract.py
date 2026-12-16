"""Read-only extraction: title, thumbnail, formats and sizes for a link."""
from __future__ import annotations

import os
import shutil
import tempfile
import threading
import time
from urllib.parse import quote

import yt_dlp

import config
from errors import ApiError, friendly_ytdlp_error
from formats import build_info
from security import sign_thumb

_cache: dict[tuple, tuple[float, dict]] = {}
_cache_lock = threading.Lock()
_gate = threading.BoundedSemaphore(config.INFO_CONCURRENCY)


class _QuietLogger:
    def debug(self, msg): pass
    def info(self, msg): pass
    def warning(self, msg): pass
    def error(self, msg): pass


def prepare_cookies() -> None:
    """Write YTDLP_COOKIES (if provided) to disk once at startup."""
    if config.COOKIES_ENV:
        config.COOKIES_FILE.parent.mkdir(parents=True, exist_ok=True)
        config.COOKIES_FILE.write_text(config.COOKIES_ENV, encoding="utf-8")
        try:
            os.chmod(config.COOKIES_FILE, 0o600)
        except OSError:
            pass


def cookie_copy(dest_dir: str) -> str | None:
    """yt-dlp rewrites its cookie file, so every call gets its own copy."""
    if not config.COOKIES_FILE.is_file():
        return None
    dest = os.path.join(dest_dir, f"cookies-{os.getpid()}-{threading.get_ident()}-{time.time_ns()}.txt")
    shutil.copyfile(config.COOKIES_FILE, dest)
    return dest


def thumb_proxy(url: str | None) -> str | None:
    if not url:
        return None
    return f"/api/thumb?u={quote(url, safe='')}&s={sign_thumb(url)}"


def _add_proxies(payload: dict) -> dict:
    payload["thumbnail_proxy"] = thumb_proxy(payload.get("thumbnail"))
    for entry in payload.get("entries") or []:
        entry["thumbnail_proxy"] = thumb_proxy(entry.get("thumbnail"))
        if entry.get("info"):
            entry["info"]["thumbnail_proxy"] = entry["thumbnail_proxy"]
    return payload


def fetch_info(url: str, allow_playlist: bool, generic: bool = False) -> dict:
    """Read a link. With generic=True only yt-dlp's generic extractor is used,
    which finds a <video> tag or a direct .mp4 / .m3u8 file on any page. A page
    can hold several videos, so those are always listed in full."""
    generic = bool(generic)
    key = (url, bool(allow_playlist) or generic, generic)
    now = time.time()
    with _cache_lock:
        hit = _cache.get(key)
        if hit and now - hit[0] < config.INFO_CACHE_TTL:
            return hit[1]

    config.DATA_DIR.mkdir(parents=True, exist_ok=True)
    work = tempfile.mkdtemp(prefix="info-", dir=config.DATA_DIR)
    try:
        opts = {
            **config.tool_opts(),
            "quiet": True,
            "no_warnings": True,
            "noprogress": True,
            "skip_download": True,
            "noplaylist": not (allow_playlist or generic),
            # Playlist entries stay light (no per-video format lookup); single
            # videos are unaffected and still return every format. Generic
            # pages need each video's formats, so nothing is flattened there.
            "extract_flat": False if generic else "in_playlist",
            "playlistend": config.MAX_PLAYLIST_ITEMS,
            "socket_timeout": config.SOCKET_TIMEOUT,
            "retries": 2,
            "cachedir": config.YTDLP_CACHE_DIR or False,
            "logger": _QuietLogger(),
        }
        if config.PROXY:
            opts["proxy"] = config.PROXY
        cookies = cookie_copy(work)
        if cookies:
            opts["cookiefile"] = cookies

        with _gate:
            try:
                with yt_dlp.YoutubeDL(opts) as ydl:
                    raw = ydl.extract_info(url, download=False, ie_key="Generic" if generic else None)
                    raw = ydl.sanitize_info(raw) if raw else raw
            except yt_dlp.utils.DownloadError as exc:
                status, code, message = friendly_ytdlp_error(str(exc))
                raise ApiError(status, code, message) from exc
    finally:
        shutil.rmtree(work, ignore_errors=True)

    if not raw:
        raise ApiError(502, "extract_failed", "Could not read this link.")

    payload = _add_proxies(build_info(raw, url, config.MAX_PLAYLIST_ITEMS))
    payload["limits"] = {
        "max_filesize": config.MAX_FILESIZE,
        "ttl_seconds": config.FILE_TTL,
    }
    with _cache_lock:
        if len(_cache) > 300:
            _cache.clear()
        _cache[key] = (now, payload)
    return payload
