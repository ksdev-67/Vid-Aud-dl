"""Pure helpers that turn a yt-dlp info dict into what the VidAud UI shows.

Nothing in here touches the network or imports yt-dlp, so it is unit-tested
on its own (see tests/test_formats.py).

Size rules
----------
Every option carries `video_size`, `audio_size` and `total_size` in bytes so
the UI can always show the video and audio parts separately:

* a video-only stream is paired with the best compatible audio stream
  (m4a for MP4, opus/webm for WebM), so total = video + audio;
* a progressive stream already contains audio, so `audio_size` is None and
  `video_size` is the whole file;
* when a site gives no size, it is estimated from bitrate x duration and the
  option is flagged `estimated: true` (the UI prefixes it with "about").
"""
from __future__ import annotations

import re
from typing import Any
from urllib.parse import urlparse

MP4_EXTS = {"mp4", "m4v", "mov"}
AUDIO_EXTS = {"m4a", "mp3", "opus", "ogg", "aac", "flac", "wav", "weba", "oga"}
MP4_AUDIO_EXTS = ("m4a", "mp4", "aac")
WEBM_AUDIO_EXTS = ("webm", "opus", "weba", "ogg")
MP3_BITRATES = (320, 256, 192, 128)
MAX_AUDIO_OPTIONS = 6
MAX_SUBTITLE_TRACKS = 300

# Fields a user-supplied filename template may reference.
TEMPLATE_FIELDS = {
    "title", "id", "height", "width", "fps", "abr", "vbr", "tbr", "ext",
    "uploader", "channel", "upload_date", "duration_string", "resolution",
    "extractor", "playlist_index", "playlist_title", "format_id",
    "acodec", "vcodec",
}
DEFAULT_VIDEO_TEMPLATE = "%(title).150s [%(height)sp].%(ext)s"
DEFAULT_AUDIO_TEMPLATE = "%(title).150s [%(abr)skbps].%(ext)s"


# ---------------------------------------------------------------- platform
def _host_is(host: str, domain: str) -> bool:
    return host == domain or host.endswith("." + domain)


def platform_of(extractor: str | None, url: str | None) -> str:
    key = (extractor or "").lower()
    if "youtube" in key:
        return "youtube"
    if "instagram" in key:
        return "instagram"
    host = (urlparse(url or "").hostname or "").lower()
    if any(_host_is(host, d) for d in ("youtube.com", "youtu.be", "youtube-nocookie.com")):
        return "youtube"
    if any(_host_is(host, d) for d in ("instagram.com", "instagr.am")):
        return "instagram"
    return "other"


# ------------------------------------------------------------------- sizes
def _num(value: Any) -> float | None:
    try:
        n = float(value)
    except (TypeError, ValueError):
        return None
    return n if n > 0 else None


def stream_size(fmt: dict, duration: Any) -> tuple[int | None, bool]:
    """Return (bytes, estimated) for one stream."""
    exact = _num(fmt.get("filesize"))
    if exact:
        return int(exact), False
    approx = _num(fmt.get("filesize_approx"))
    if approx:
        return int(approx), True
    tbr = _num(fmt.get("tbr"))
    if not tbr:
        tbr = (_num(fmt.get("vbr")) or 0) + (_num(fmt.get("abr")) or 0) or None
    dur = _num(duration)
    if tbr and dur:
        return int(tbr * 125 * dur), True  # kbit/s -> bytes/s is x125
    return None, False


def _sum_sizes(*parts: tuple[int | None, bool]) -> tuple[int | None, bool]:
    known = [p for p in parts if p[0]]
    if not known:
        return None, False
    return sum(p[0] for p in known), any(p[1] for p in known)  # type: ignore[misc]


# ----------------------------------------------------------- stream kinds
def _codec_set(codec: Any) -> bool:
    return bool(codec) and str(codec).lower() != "none"


def stream_kind(fmt: dict) -> str | None:
    """'video' (has picture, maybe audio), 'video_only', 'audio' or None (skip)."""
    ext = str(fmt.get("ext") or "").lower()
    if ext == "mhtml" or fmt.get("protocol") == "mhtml":
        return None
    if "storyboard" in str(fmt.get("format_note") or "").lower():
        return None
    v, a = fmt.get("vcodec"), fmt.get("acodec")
    # Only an explicit "none" means "has no video / no audio". A missing value means "unknown"
    # (direct links to .mp4 files carry no codec information at all).
    v_none = v is not None and str(v).lower() == "none"
    a_none = a is not None and str(a).lower() == "none"
    if v_none and a_none:
        return None
    if v_none:
        return "audio"
    if a_none:
        return "video_only"
    # Codec info missing (common on direct files): judge by extension/height.
    if not _codec_set(v) and not _codec_set(a):
        if ext in AUDIO_EXTS and not fmt.get("height"):
            return "audio"
    return "video"


_VCODEC_NAMES = (
    ("avc1", "H.264"), ("h264", "H.264"), ("av01", "AV1"), ("vp09", "VP9"),
    ("vp9", "VP9"), ("hev1", "H.265"), ("hvc1", "H.265"), ("hevc", "H.265"),
    ("vp8", "VP8"),
)
_ACODEC_NAMES = (
    ("mp4a", "AAC"), ("aac", "AAC"), ("opus", "Opus"), ("vorbis", "Vorbis"),
    ("mp3", "MP3"), ("flac", "FLAC"), ("ec-3", "E-AC-3"), ("ac-3", "AC-3"),
)


def codec_name(codec: Any, table: tuple) -> str:
    c = str(codec or "").lower()
    for prefix, name in table:
        if c.startswith(prefix):
            return name
    return ""


def container_bucket(ext: Any) -> str:
    e = str(ext or "").lower()
    return "mp4" if e in MP4_EXTS else (e or "mp4")


def _codec_rank(vcodec: Any, bucket: str) -> int:
    c = str(vcodec or "").lower()
    order = (
        ("avc1", "h264", "av01", "hev1", "hvc1", "vp09", "vp9")
        if bucket == "mp4"
        else ("vp09", "vp9", "av01", "avc1", "h264")
    )
    for i, prefix in enumerate(order):
        if c.startswith(prefix):
            return i
    return len(order)


_INDEX_ID = re.compile(r"^\d+(?:[-_.]\d+)*$")


def _label_for_video(fmt: dict) -> str:
    height = fmt.get("height")
    if height:
        fps = _num(fmt.get("fps"))
        return f"{int(height)}p{int(round(fps))}" if fps and fps > 30 else f"{int(height)}p"
    for key in ("format_note", "resolution", "format_id"):
        val = fmt.get(key)
        if not val or str(val).lower() in ("unknown", "none"):
            continue
        # An index is not a name: direct files come out as "0", "1" and pages
        # with several videos as "1-0", "2-1".
        if key == "format_id" and _INDEX_ID.match(str(val).strip()):
            continue
        return str(val)[:14]
    return "Original"


# ----------------------------------------------------------- audio picking
def _audio_formats(info: dict) -> list[dict]:
    audios = [f for f in info.get("formats") or [] if stream_kind(f) == "audio"]
    lang = str(info.get("language") or "").split("-")[0].lower()
    if lang:
        wanted = [
            f for f in audios
            if not f.get("language") or str(f["language"]).split("-")[0].lower() == lang
        ]
        audios = wanted or audios
    return audios


def _best_audio(audios: list[dict], bucket: str, duration: Any) -> dict | None:
    if not audios:
        return None
    pref = MP4_AUDIO_EXTS if bucket == "mp4" else WEBM_AUDIO_EXTS if bucket == "webm" else ()
    pool = [a for a in audios if str(a.get("ext") or "").lower() in pref] or audios

    def score(a: dict) -> tuple:
        return (_num(a.get("abr")) or _num(a.get("tbr")) or 0, stream_size(a, duration)[0] or 0)

    return max(pool, key=score)


# ------------------------------------------------------------- the options
def build_video_options(info: dict) -> list[dict]:
    duration = info.get("duration")
    formats = info.get("formats") or []
    audios = _audio_formats(info)

    best: dict[tuple, dict] = {}
    for f in formats:
        kind = stream_kind(f)
        if kind not in ("video", "video_only"):
            continue
        bucket = container_bucket(f.get("ext"))
        fps = _num(f.get("fps")) or 0
        key = (int(f.get("height") or 0), fps > 30, bucket, _label_for_video(f) if not f.get("height") else "")
        rank = (
            _codec_rank(f.get("vcodec"), bucket),
            0 if kind == "video" else 1,  # prefer a finished file over a merge
            -(_num(f.get("tbr")) or 0),
        )
        cur = best.get(key)
        if cur is None or rank < cur["_rank"]:
            best[key] = {"f": f, "kind": kind, "bucket": bucket, "_rank": rank}

    options: list[dict] = []
    for (height, _hi_fps, bucket, _lbl), entry in best.items():
        f, kind = entry["f"], entry["kind"]
        v_size = stream_size(f, duration)
        audio = None
        a_size: tuple[int | None, bool] = (None, False)
        if kind == "video_only":
            audio = _best_audio(audios, bucket, duration)
            if audio:
                a_size = stream_size(audio, duration)
        total = _sum_sizes(v_size, a_size)
        options.append({
            "key": f"v:{f.get('format_id')}",
            "format_id": str(f.get("format_id")),
            "audio_format_id": str(audio.get("format_id")) if audio else None,
            "height": int(height) if height else None,
            "width": int(f["width"]) if f.get("width") else None,
            "fps": int(round(_num(f.get("fps")) or 0)) or None,
            "label": _label_for_video(f),
            "ext": bucket,
            "vcodec": codec_name(f.get("vcodec"), _VCODEC_NAMES),
            "acodec": codec_name((audio or f).get("acodec"), _ACODEC_NAMES),
            "has_audio": kind == "video" or audio is not None,
            "video_size": v_size[0],
            "audio_size": a_size[0],
            "total_size": total[0],
            "estimated": bool(v_size[1] or a_size[1] or (not v_size[0] and total[1])),
        })

    options.sort(key=lambda o: (-(o["height"] or 0), -(o["fps"] or 0), 0 if o["ext"] == "mp4" else 1))
    return options


def build_audio_options(info: dict) -> list[dict]:
    duration = info.get("duration")
    seen: dict[tuple, dict] = {}
    for f in _audio_formats(info):
        abr = _num(f.get("abr")) or _num(f.get("tbr")) or 0
        ext = str(f.get("ext") or "").lower()
        key = (ext, int(round(abr)))
        size = stream_size(f, duration)
        cur = seen.get(key)
        if cur is None or (size[0] or 0) > (cur["size"] or 0):
            seen[key] = {
                "key": f"a:{f.get('format_id')}",
                "format_id": str(f.get("format_id")),
                "ext": ext or "m4a",
                "abr": int(round(abr)) or None,
                "acodec": codec_name(f.get("acodec"), _ACODEC_NAMES),
                "label": f"{int(round(abr))} kbps" if abr else "Audio",
                "size": size[0],
                "estimated": size[1],
            }
    out = sorted(seen.values(), key=lambda o: -(o["abr"] or 0))
    return out[:MAX_AUDIO_OPTIONS]


def build_mp3_options(info: dict) -> list[dict]:
    duration = _num(info.get("duration"))
    return [
        {
            "key": f"mp3-{b}",
            "bitrate": b,
            "label": f"MP3 {b} kbps",
            "size": int(duration * b * 125) if duration else None,
            "estimated": True,
        }
        for b in MP3_BITRATES
    ]


def build_subtitles(info: dict) -> list[dict]:
    tracks: list[dict] = []
    seen: set[tuple] = set()
    for auto, field in ((False, "subtitles"), (True, "automatic_captions")):
        for lang, fmts in (info.get(field) or {}).items():
            if not lang or lang == "live_chat" or (lang, auto) in seen:
                continue
            seen.add((lang, auto))
            name = ""
            if isinstance(fmts, list):
                for f in fmts:
                    if isinstance(f, dict) and f.get("name"):
                        name = str(f["name"])
                        break
            tracks.append({"lang": lang, "name": name or lang, "auto": auto})
    tracks.sort(key=lambda t: (t["auto"], t["name"].lower()))
    return tracks[:MAX_SUBTITLE_TRACKS]


def _best_audio_summary(info: dict) -> dict | None:
    opts = build_audio_options(info)
    if not opts:
        return None
    top = opts[0]
    return {k: top[k] for k in ("format_id", "ext", "abr", "size", "estimated")}


# --------------------------------------------------------------- thumbnails
def pick_thumbnail(info: dict) -> str | None:
    thumb = info.get("thumbnail")
    if thumb:
        return str(thumb)
    thumbs = [t for t in info.get("thumbnails") or [] if isinstance(t, dict) and t.get("url")]
    if not thumbs:
        return None
    # Prefer the widest one under 1280px so cards stay light.
    sized = [t for t in thumbs if t.get("width")]
    if sized:
        ok = [t for t in sized if t["width"] <= 1280] or sized
        return str(max(ok, key=lambda t: t["width"])["url"])
    return str(thumbs[-1]["url"])


# ------------------------------------------------------------------ titles
# Instagram rarely has a real title. yt-dlp then gives "Video by <user>", "Post by <user>",
# the bare post id, or "Video 1" for carousel items. The caption is what people recognise.
_IG_PLACEHOLDER = re.compile(
    r"^(?:(?:video|reel|post|photo|image|story|clip)(?:\s*\d+)?(?:\s+by\s+.*)?|instagram)$", re.I
)
_IG_PAGE_TITLE = re.compile(r"^.+?\s+on\s+Instagram:\s*[\"\u201c](?P<cap>.*?)[\"\u201d]?\s*$", re.S | re.I)
_TRAILING_TAGS = re.compile(r"(?:\s*[#@][\w.]+)+\s*$")


def _caption_line(text: str, limit: int, ellipsis: bool) -> str:
    """First useful line of a caption, tidied and cut at a word."""
    line = next((ln.strip() for ln in str(text or "").splitlines() if ln.strip()), "")
    line = re.sub(r"\s+", " ", line)
    line = _TRAILING_TAGS.sub("", line).strip() or line
    if len(line) > limit:
        line = (line[:limit].rsplit(" ", 1)[0] or line[:limit]).rstrip(" ,.;:-\u2013\u2014")
        if ellipsis:
            line += "\u2026"
    return line


def display_title(info: dict, *, parent: dict | None = None, index: int | None = None,
                  for_file: bool = False) -> str:
    """The title to show (and to use in file names). Only Instagram placeholders are replaced."""
    title = str(info.get("title") or info.get("fulltitle") or "").strip()
    platform = platform_of(info.get("extractor_key") or info.get("extractor"),
                           info.get("webpage_url") or (parent or {}).get("webpage_url"))
    if platform != "instagram":
        return title or "Untitled"

    ident = str(info.get("id") or "")
    caption = ""
    page = _IG_PAGE_TITLE.match(title)
    if page and page.group("cap").strip():          # Name on Instagram: "caption"
        caption = page.group("cap")
    elif title and title != ident and not _IG_PLACEHOLDER.match(title):
        return _caption_line(title, 120, not for_file) or title  # a real title: keep it
    if not caption:
        caption = str(info.get("description") or (parent or {}).get("description") or "")
    text = _caption_line(caption, 100, not for_file)
    if text:
        return f"{text} ({index})" if index and parent is not None and not info.get("description") else text
    who = str(info.get("uploader") or info.get("channel") or info.get("uploader_id")
              or (parent or {}).get("uploader") or "").strip()
    if title and _IG_PLACEHOLDER.match(title) and " by " in title.lower():
        return title
    return f"Instagram post by {who}" if who else "Instagram post"


# ------------------------------------------------------------------- info
def _duration_string(seconds: Any) -> str:
    s = _num(seconds)
    if not s:
        return ""
    s = int(s)
    h, rem = divmod(s, 3600)
    m, sec = divmod(rem, 60)
    return f"{h}:{m:02d}:{sec:02d}" if h else f"{m}:{sec:02d}"


def build_single(info: dict, url: str) -> dict:
    """Options for one playable item."""
    platform = platform_of(info.get("extractor_key") or info.get("extractor"), url)
    return {
        "id": info.get("id"),
        "url": info.get("webpage_url") or url,
        "extractor": info.get("extractor_key") or info.get("extractor"),
        "platform": platform,
        "title": display_title(info),
        "uploader": info.get("uploader") or info.get("channel") or info.get("uploader_id") or "",
        "thumbnail": pick_thumbnail(info),
        "duration": info.get("duration"),
        "duration_string": info.get("duration_string") or _duration_string(info.get("duration")),
        "is_live": bool(info.get("is_live")),
        "video": build_video_options(info),
        "audio": build_audio_options(info),
        "mp3": build_mp3_options(info),
        "subtitles": build_subtitles(info),
        "best_audio": _best_audio_summary(info),
    }


def _entry_url(entry: dict, parent_url: str) -> str:
    url = entry.get("webpage_url") or entry.get("url") or ""
    if str(url).startswith(("http://", "https://")):
        return str(url)
    ie = str(entry.get("ie_key") or entry.get("extractor_key") or "").lower()
    if entry.get("id") and "youtube" in ie:
        return f"https://www.youtube.com/watch?v={entry['id']}"
    return parent_url


def build_info(raw: dict, url: str, max_entries: int = 100) -> dict:
    """Top-level payload for POST /api/info."""
    if raw.get("_type") == "playlist" or raw.get("entries") is not None:
        entries = []
        for idx, e in enumerate(list(raw.get("entries") or [])[:max_entries], start=1):
            if not isinstance(e, dict):
                continue
            full = bool(e.get("formats"))  # nested items (e.g. Instagram carousel)
            item = {
                "index": idx,
                "id": e.get("id"),
                "url": _entry_url(e, url),
                "use_index": full,
                "title": display_title(e, parent=raw, index=idx) if platform_of(
                    e.get("extractor_key") or e.get("extractor") or raw.get("extractor_key") or raw.get("extractor"), url
                ) == "instagram" else (e.get("title") or f"Item {idx}"),
                "uploader": e.get("uploader") or e.get("channel") or "",
                "thumbnail": pick_thumbnail(e),
                "duration": e.get("duration"),
                "duration_string": _duration_string(e.get("duration")),
            }
            if full:
                item["info"] = build_single(e, _entry_url(e, url))
            entries.append(item)
        platform = platform_of(raw.get("extractor_key") or raw.get("extractor"), url)
        return {
            "ok": True,
            "is_playlist": True,
            "url": url,
            "platform": platform,
            "title": display_title(raw) if platform == "instagram" else (raw.get("title") or "Playlist"),
            "uploader": raw.get("uploader") or raw.get("channel") or "",
            "thumbnail": pick_thumbnail(raw) or next((e["thumbnail"] for e in entries if e["thumbnail"]), None),
            "playlist_count": raw.get("playlist_count") or len(entries),
            "entries": entries,
            "video": [], "audio": [], "mp3": [], "subtitles": [],
        }
    single = build_single(raw, url)
    single.update({"ok": True, "is_playlist": False, "entries": []})
    return single


# --------------------------------------------------- filename template guard
_TOKEN = re.compile(r"%\(([^)]*)\)([#0\- +]*)(\d*)(?:\.(\d+))?([a-zA-Z])")


def safe_template(template: str | None, kind: str = "video") -> str:
    """Whitelist a user-supplied yt-dlp output template.

    Unknown fields are dropped, path separators are neutralised and the result
    always ends in `.%(ext)s`, so a template can never escape the job folder.
    """
    default = DEFAULT_AUDIO_TEMPLATE if kind in ("audio", "mp3") else DEFAULT_VIDEO_TEMPLATE
    tpl = str(template or "").strip()
    if not tpl:
        return default

    out: list[str] = []
    pos = 0
    for m in _TOKEN.finditer(tpl):
        out.append(tpl[pos:m.start()].replace("%", "%%"))
        field, flags, width, prec, conv = m.groups()
        if field in TEMPLATE_FIELDS and conv in ("s", "d"):
            spec = f"{flags}{width}" + (f".{prec}" if prec else "")
            out.append(f"%({field}){spec}{conv}")
        pos = m.end()
    out.append(tpl[pos:].replace("%", "%%"))

    cleaned = "".join(out)
    cleaned = re.sub(r"[\\/\x00-\x1f]", "_", cleaned)
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip(" .")
    if cleaned.endswith(".%(ext)s"):
        cleaned = cleaned[: -len(".%(ext)s")]
    cleaned = cleaned.strip(" .")
    if not cleaned or not re.search(r"%\(\w+\)", cleaned):
        return default
    return (cleaned[:180] + ".%(ext)s")
