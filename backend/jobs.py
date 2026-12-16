"""Download jobs: validate the request, run yt-dlp in a worker, track progress."""
from __future__ import annotations

import re
import shutil
import threading
import time
import uuid
import zipfile
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import yt_dlp

import config
from errors import ApiError, friendly_ytdlp_error
from extract import cookie_copy
from formats import MP3_BITRATES, display_title, safe_template
from security import sign_file_token
from desktop import unique_path

try:  # present in every yt-dlp that has progress hooks worth using
    from yt_dlp.utils import DownloadCancelled
except ImportError:  # pragma: no cover
    class DownloadCancelled(Exception):  # type: ignore[no-redef]
        pass

KINDS = ("video", "audio", "mp3", "subs")
SPONSOR_CATEGORIES = {
    "sponsor", "selfpromo", "interaction", "intro", "outro", "preview",
    "music_offtopic", "filler",
}
TERMINAL = ("done", "failed", "cancelled")

_ID_RE = re.compile(r"^[\w\-.+:]{1,80}$")
_LANG_RE = re.compile(r"^[\w\-.]{1,24}$")
_ANSI = re.compile(r"\x1b\[[0-9;]*m")

SKIP_EXTS = {".part", ".ytdl", ".tmp", ".temp", ".json", ".jpg", ".jpeg", ".png", ".webp", ".description", ".zip"}
SUB_EXTS = {".srt", ".vtt", ".ass", ".lrc", ".ttml", ".srv1", ".srv2", ".srv3", ".json3"}


# --------------------------------------------------------- request checking
def _bool(v: Any) -> bool:
    return v is True or v == 1


def normalize_request(body: dict) -> dict:
    """Validate and whitelist what the browser sent."""
    if not isinstance(body, dict):
        raise ApiError(400, "bad_request", "Invalid request.")
    kind = body.get("kind")
    if kind not in KINDS:
        raise ApiError(400, "bad_request", "Unknown download type.")

    def ident(name: str) -> str | None:
        val = body.get(name)
        if val in (None, ""):
            return None
        if not isinstance(val, str) or not _ID_RE.match(val):
            raise ApiError(400, "bad_request", f"Invalid {name}.")
        return val

    opts_in = body.get("options") if isinstance(body.get("options"), dict) else {}
    langs = []
    for item in (opts_in.get("subtitle_langs") or [])[:20]:
        if isinstance(item, dict) and isinstance(item.get("lang"), str) and _LANG_RE.match(item["lang"]):
            langs.append({"lang": item["lang"], "auto": _bool(item.get("auto"))})

    sub_mode = opts_in.get("subtitle_mode")
    if sub_mode not in ("none", "embed", "only"):
        sub_mode = "none"
    if kind == "subs":
        sub_mode = "only"
    if sub_mode != "none" and not langs:
        raise ApiError(400, "bad_request", "Pick at least one subtitle language.")

    sb_in = opts_in.get("sponsorblock") if isinstance(opts_in.get("sponsorblock"), dict) else {}
    cats = [c for c in (sb_in.get("categories") or []) if c in SPONSOR_CATEGORIES]
    sponsorblock = {
        "enabled": _bool(sb_in.get("enabled")) and bool(cats),
        "action": "remove" if sb_in.get("action") == "remove" else "mark",
        "categories": cats,
    }

    bitrate = body.get("mp3_bitrate")
    if kind == "mp3":
        bitrate = int(bitrate) if str(bitrate).isdigit() else 192
        if bitrate not in MP3_BITRATES:
            bitrate = 192
    else:
        bitrate = None

    idx = body.get("playlist_index")
    playlist_index = int(idx) if str(idx).isdigit() and 0 < int(idx) <= 10000 else None

    def size(name: str) -> int:
        v = body.get(name)
        return int(v) if isinstance(v, (int, float)) and 0 < v < 1 << 42 else 0

    return {
        "kind": kind,
        "generic": body.get("generic") is True,
        "format_id": ident("format_id"),
        "audio_format_id": ident("audio_format_id"),
        "ext": str(body.get("ext") or "")[:8].lower(),
        "mp3_bitrate": bitrate,
        "playlist_index": playlist_index,
        "title": str(body.get("title") or "")[:300],
        "expected_bytes": size("expected_bytes"),
        "video_bytes": size("video_bytes"),
        "audio_bytes": size("audio_bytes"),
        "options": {
            "embed_thumbnail": _bool(opts_in.get("embed_thumbnail")),
            "embed_metadata": _bool(opts_in.get("embed_metadata")),
            "subtitle_mode": sub_mode,
            "subtitle_langs": langs,
            "sponsorblock": sponsorblock,
            "filename_template": str(opts_in.get("filename_template") or "")[:200],
            "restrict_filenames": _bool(opts_in.get("restrict_filenames")),
        },
    }


# ---------------------------------------------------------- yt-dlp options
def format_selector(req: dict) -> str | None:
    kind = req["kind"]
    if kind == "subs":
        return None
    if kind == "mp3":
        return req.get("audio_format_id") or "bestaudio/best"
    if kind == "audio":
        return req.get("format_id") or "bestaudio/best"
    video, audio = req.get("format_id"), req.get("audio_format_id")
    if not video:
        return "bestvideo*+bestaudio/best"
    return f"{video}+{audio}" if audio else video


def _use_display_titles(ydl) -> None:
    """Name Instagram files after the caption, the same way the app shows the title."""
    try:
        from yt_dlp.postprocessor.common import PostProcessor
    except Exception:  # not the real yt-dlp (tests)
        return

    class DisplayTitle(PostProcessor):
        def run(self, info):
            try:
                info["title"] = display_title(info, for_file=True)
            except Exception:
                pass
            return [], info

    ydl.add_post_processor(DisplayTitle(), when="pre_process")


def build_download_opts(req: dict, workdir: Path, *, logger, progress_hook, pp_hook, cookiefile=None) -> dict:
    kind, o = req["kind"], req["options"]
    template = safe_template(o["filename_template"], kind)

    opts: dict[str, Any] = {
        **config.tool_opts(),
        "outtmpl": str(workdir / template),
        "noplaylist": req["playlist_index"] is None,
        "quiet": True,
        "noprogress": True,
        "logger": logger,
        "progress_hooks": [progress_hook],
        "postprocessor_hooks": [pp_hook],
        "retries": 5,
        "fragment_retries": 5,
        "socket_timeout": 30,
        "concurrent_fragment_downloads": 4,
        "restrictfilenames": o["restrict_filenames"],
        "windowsfilenames": True,
        "overwrites": True,
        "max_filesize": config.MAX_FILESIZE,
        "cachedir": config.YTDLP_CACHE_DIR or False,
    }
    if req["playlist_index"]:
        opts["playlist_items"] = str(req["playlist_index"])
    if config.PROXY:
        opts["proxy"] = config.PROXY
    if cookiefile:
        opts["cookiefile"] = cookiefile

    fmt = format_selector(req)
    if fmt:
        opts["format"] = fmt
    if kind == "video" and req["audio_format_id"] and req["ext"] in ("mp4", "webm"):
        opts["merge_output_format"] = req["ext"]

    pps: list[dict] = []

    if kind == "mp3":
        pps.append({"key": "FFmpegExtractAudio", "preferredcodec": "mp3",
                    "preferredquality": str(req["mp3_bitrate"])})

    sub_mode = o["subtitle_mode"]
    if sub_mode != "none":
        langs = o["subtitle_langs"]
        opts["subtitleslangs"] = sorted({s["lang"] for s in langs})
        opts["writesubtitles"] = any(not s["auto"] for s in langs)
        opts["writeautomaticsub"] = any(s["auto"] for s in langs)
        if sub_mode == "only":
            opts["skip_download"] = True
            opts["subtitlesformat"] = "srt/vtt/best"
            pps.append({"key": "FFmpegSubtitlesConvertor", "format": "srt", "when": "before_dl"})
        else:
            opts["subtitlesformat"] = "srt/vtt/best"
            pps.append({"key": "FFmpegEmbedSubtitle"})

    sb = o["sponsorblock"]
    if sb["enabled"] and kind != "subs":
        cats = sorted(sb["categories"])
        pps.append({"key": "SponsorBlock", "categories": cats, "when": "after_filter"})
        pps.append({
            "key": "ModifyChapters",
            "remove_chapters_patterns": [],
            "remove_sponsor_segments": cats if sb["action"] == "remove" else [],
            "remove_ranges": [],
            "sponsorblock_chapter_title": "[SponsorBlock]: %(category_names)l",
            "force_keyframes": False,
        })

    if kind != "subs":
        if o["embed_metadata"] or (sb["enabled"] and sb["action"] == "mark"):
            pps.append({"key": "FFmpegMetadata", "add_chapters": True, "add_metadata": o["embed_metadata"]})
        thumb_ok = req["ext"] != "webm" and kind in ("video", "audio", "mp3")
        if o["embed_thumbnail"] and thumb_ok:
            opts["writethumbnail"] = True
            pps.append({"key": "FFmpegThumbnailsConvertor", "format": "jpg", "when": "before_dl"})
            pps.append({"key": "EmbedThumbnail", "already_have_thumbnail": False})

    if pps:
        opts["postprocessors"] = pps
    return opts


# -------------------------------------------------------------- the output
def pick_output(workdir: Path, info: dict | None, kind: str) -> Path | None:
    files = [p for p in workdir.iterdir() if p.is_file()]
    if kind == "subs":
        subs = sorted(p for p in files if p.suffix.lower() in SUB_EXTS)
        if not subs:
            return None
        if len(subs) == 1:
            return subs[0]
        bundle = workdir / "subtitles.zip"
        with zipfile.ZipFile(bundle, "w", zipfile.ZIP_DEFLATED) as zf:
            for p in subs:
                zf.write(p, p.name)
        return bundle

    reported: list[dict] = []
    if info:
        reported += info.get("requested_downloads") or []
        for entry in info.get("entries") or []:
            if isinstance(entry, dict):
                reported += entry.get("requested_downloads") or []
    for item in reported:
        path = Path(item.get("filepath") or item.get("_filename") or "")
        if path.is_file() and path.suffix.lower() not in SKIP_EXTS | SUB_EXTS:
            return path

    media = [p for p in files if p.suffix.lower() not in SKIP_EXTS | SUB_EXTS]
    return max(media, key=lambda p: p.stat().st_size) if media else None


# --------------------------------------------------------------------- jobs
def save_to_folder(path: Path) -> Path:
    """Desktop mode: move the finished file into the user's folder and return its new path."""
    folder = config.SAVE_DIR
    folder.mkdir(parents=True, exist_ok=True)
    dest = unique_path(folder, path.name)
    shutil.move(str(path), str(dest))
    return dest


class JobLogger:
    def __init__(self, job: "Job"):
        self.job = job

    def _add(self, msg: str) -> None:
        for line in _ANSI.sub("", str(msg)).splitlines():
            if line.strip():
                self.job.log.append(line.rstrip()[:400])

    def debug(self, msg): self._add(msg)
    def info(self, msg): self._add(msg)
    def warning(self, msg): self._add(f"WARNING: {msg}")
    def error(self, msg): self._add(f"ERROR: {msg}")


class Job:
    def __init__(self, owner: str, url: str, req: dict):
        self.id = uuid.uuid4().hex[:16]
        self.owner = owner
        self.url = url
        self.req = req
        self.dir = config.JOBS_DIR / self.id
        self.created = time.time()
        self.finished: float | None = None
        self.status = "queued"
        self.phase = ""
        self.percent = 0.0
        self.progress_known = False
        self.downloaded = 0
        self.total = req["expected_bytes"]
        self.speed = 0.0
        self.eta: int | None = None
        self.error: str | None = None
        self.error_code: str | None = None
        self.limit_error: str | None = None
        self.path: Path | None = None
        self.saved_path: str | None = None  # desktop mode: where the file was saved on this PC
        self.saved_dir: str | None = None   # folder shown to the user (Android: "Movies/VidAud")
        self.filename = ""
        self.filesize = 0
        self.streams: dict[str, tuple[int, int]] = {}
        self.log: deque[str] = deque(maxlen=400)
        self.cancel = threading.Event()

    @property
    def terminal(self) -> bool:
        return self.status in TERMINAL

    def public(self) -> dict:
        data = {
            "id": self.id,
            "status": self.status,
            "phase": self.phase,
            "percent": round(self.percent, 1),
            "progress_known": self.progress_known,
            "downloaded_bytes": self.downloaded,
            "total_bytes": self.total,
            "video_bytes": self.req["video_bytes"],
            "audio_bytes": self.req["audio_bytes"],
            "speed": self.speed,
            "eta": self.eta,
            "filename": self.filename,
            "filesize": self.filesize,
            "error": self.error,
            "error_code": self.error_code,
        }
        if self.saved_path:
            data["saved_path"] = self.saved_path
            data["saved_dir"] = self.saved_dir or str(Path(self.saved_path).parent)
        if self.status == "done":
            remaining = max(0, int(self.finished + config.FILE_TTL - time.time())) if self.finished else 0
            data["download_url"] = f"/api/files/{self.id}?t={sign_file_token(self.id, remaining + 60)}"
            data["expires_in"] = remaining
        return data


class JobManager:
    def __init__(self) -> None:
        self.jobs: dict[str, Job] = {}
        self.lock = threading.Lock()
        self.pool = ThreadPoolExecutor(max_workers=config.MAX_CONCURRENT_JOBS, thread_name_prefix="job")

    # -- lifecycle
    def create(self, owner: str, url: str, req: dict) -> Job:
        with self.lock:
            active = sum(1 for j in self.jobs.values() if j.owner == owner and not j.terminal)
            if active >= config.MAX_ACTIVE_JOBS_PER_USER:
                raise ApiError(429, "too_many_jobs", "Too many downloads are running. Wait for one to finish.")
            job = Job(owner, url, req)
            self.jobs[job.id] = job
        job.dir.mkdir(parents=True, exist_ok=True)
        self.pool.submit(self._run, job)
        self._notify_busy()
        return job

    def active_count(self) -> int:
        with self.lock:
            return sum(1 for j in self.jobs.values() if not j.terminal)

    def _notify_busy(self) -> None:
        """Tell the Android app how many downloads are running, so it shows its notification only then."""
        hook = config.ON_BUSY
        if hook is None:
            return
        try:
            hook(self.active_count())
        except Exception:  # the notification must never break a download
            pass

    def get(self, job_id: str, owner: str | None = None) -> Job | None:
        job = self.jobs.get(job_id)
        if job and owner is not None and job.owner != owner:
            return None
        return job

    def cancel(self, job: Job) -> None:
        job.cancel.set()
        if not job.terminal:
            job.status = "cancelled"
            job.finished = time.time()
        self._notify_busy()

    # -- worker
    def _run(self, job: Job) -> None:
        if job.cancel.is_set():
            self._cleanup(job)
            self._notify_busy()
            return
        job.status = "starting"
        cookiefile = None
        try:
            cookiefile = cookie_copy(str(config.JOBS_DIR))
            opts = build_download_opts(
                job.req, job.dir,
                logger=JobLogger(job),
                progress_hook=lambda d: self._on_progress(job, d),
                pp_hook=lambda d: self._on_postprocess(job, d),
                cookiefile=cookiefile,
            )
            with yt_dlp.YoutubeDL(opts) as ydl:
                _use_display_titles(ydl)
                # "Any site" links skip the site-specific extractors and only
                # look for a video tag or a direct .mp4 / .m3u8 file.
                info = ydl.extract_info(job.url, download=True, ie_key="Generic" if job.req["generic"] else None)
            if job.cancel.is_set():
                raise DownloadCancelled("cancelled")

            path = pick_output(job.dir, info, job.req["kind"])
            if path is None:
                larger = any("larger than max-filesize" in line for line in job.log)
                if larger:
                    mb = config.MAX_FILESIZE // (1024 * 1024)
                    raise ApiError(413, "too_large", f"This file is larger than the {mb} MB server limit.")
                raise ApiError(502, "no_output", "The download finished but produced no file.")
            size = path.stat().st_size
            if size > config.MAX_FILESIZE:
                mb = config.MAX_FILESIZE // (1024 * 1024)
                raise ApiError(413, "too_large", f"This file is larger than the {mb} MB server limit.")

            job.path, job.filename, job.filesize = path, path.name, size
            if config.SAVE_DIR and not job.cancel.is_set():
                try:
                    job.path = save_to_folder(path)
                    job.filename, job.saved_path = job.path.name, str(job.path)
                    if config.ON_SAVED:  # Android: move it into Movies / Music so other apps can play it
                        shown = config.ON_SAVED(job.path, job.req["kind"])
                        if shown:
                            job.saved_path, job.saved_dir = shown
                except OSError as exc:  # keep the file served by the API instead
                    job.log.append(f"WARNING: could not save to {config.SAVE_DIR}: {exc}")
            job.percent, job.progress_known, job.speed, job.eta = 100.0, True, 0.0, 0
            job.downloaded = job.total = size
            if not job.cancel.is_set():
                job.finished = time.time()
                job.status = "done"
        except DownloadCancelled:
            if job.limit_error:
                job.status, job.error, job.error_code = "failed", job.limit_error, "too_large"
            else:
                job.status = "cancelled"
        except ApiError as exc:
            job.status, job.error, job.error_code = "failed", exc.message, exc.code
        except Exception as exc:  # yt-dlp raises many types; report them all the same way
            _status, code, message = friendly_ytdlp_error(str(exc))
            job.status, job.error, job.error_code = "failed", message, code
            job.log.append(f"ERROR: {exc}")
        finally:
            job.finished = time.time()
            if cookiefile:
                Path(cookiefile).unlink(missing_ok=True)
            if job.cancel.is_set():
                job.status = "cancelled"
                self._cleanup(job)
            self._notify_busy()

    # -- hooks
    def _on_progress(self, job: Job, d: dict) -> None:
        if job.cancel.is_set():
            raise DownloadCancelled("cancelled")
        status = d.get("status")
        if status not in ("downloading", "finished"):
            return
        info = d.get("info_dict") or {}
        sid = str(info.get("format_id") or d.get("filename") or "0")
        done = int(d.get("downloaded_bytes") or 0)
        total = int(d.get("total_bytes") or d.get("total_bytes_estimate") or 0)
        if status == "finished":
            total = max(total, done)
            done = total
        job.streams[sid] = (done, total)

        agg_done = sum(s[0] for s in job.streams.values())
        agg_total = sum(s[1] for s in job.streams.values())
        if agg_done > config.MAX_FILESIZE:
            mb = config.MAX_FILESIZE // (1024 * 1024)
            job.limit_error = f"This file is larger than the {mb} MB server limit."
            raise DownloadCancelled("limit")

        expected = max(job.req["expected_bytes"], agg_total)
        job.status = "downloading"
        job.phase = "audio" if str(info.get("vcodec")).lower() == "none" else "video"
        job.downloaded = agg_done
        job.total = expected
        job.progress_known = expected > 0
        job.percent = min(99.0, agg_done * 100.0 / expected) if expected else 0.0
        job.speed = float(d.get("speed") or 0)
        job.eta = int(max(0, expected - agg_done) / job.speed) if job.speed and expected else None

    def _on_postprocess(self, job: Job, d: dict) -> None:
        if job.cancel.is_set():
            return
        if d.get("status") == "started":
            job.status = "processing"
            job.phase = str(d.get("postprocessor") or "processing")
            job.percent = max(job.percent, 99.0)
            job.speed, job.eta = 0.0, None

    # -- housekeeping
    def _cleanup(self, job: Job) -> None:
        shutil.rmtree(job.dir, ignore_errors=True)
        job.path = None

    def sweep(self) -> None:
        now = time.time()
        for job in list(self.jobs.values()):
            if job.terminal and job.finished and now - job.finished > config.FILE_TTL:
                self._cleanup(job)
                self.jobs.pop(job.id, None)
            elif not job.terminal and now - job.created > 3 * 3600:
                self.cancel(job)
