"""A tiny stand-in for yt-dlp used by the test-suite and the local UI demo.

It mimics only the parts VidAud calls: YoutubeDL.extract_info (with and
without download), progress/postprocessor hooks, output templates and the
error types. Put backend/tests/stubs first on PYTHONPATH to use it.
"""
import os
import time

from . import utils, version  # noqa: F401
from .utils import DownloadCancelled, DownloadError

STUB_HOST = os.environ.get("STUB_HOST", "http://127.0.0.1:7860")

# itag -> (height, ext, vcodec, filesize or None, tbr)
_VIDEO = {
    "137": (1080, "mp4", "avc1.640028", 62_914_560, 2400),
    "136": (720, "mp4", "avc1.4d401f", 31_457_280, 1200),
    "135": (480, "mp4", "avc1.4d401e", 16_777_216, 650),
    "134": (360, "mp4", "avc1.4d401e", 9_437_184, 380),
    "133": (240, "mp4", "avc1.4d4015", None, 220),
    "160": (144, "mp4", "avc1.4d400c", None, 110),
    "248": (1080, "webm", "vp09.00.40.08", 41_943_040, 1600),
    "247": (720, "webm", "vp09.00.31.08", 20_971_520, 800),
    "244": (480, "webm", "vp09.00.21.08", 10_485_760, 420),
    "243": (360, "webm", "vp09.00.21.08", 6_291_456, 250),
}
# itag -> (ext, acodec, abr, filesize)
_AUDIO = {
    "140": ("m4a", "mp4a.40.2", 129, 3_437_568),
    "139": ("m4a", "mp4a.40.5", 48, 1_310_720),
    "251": ("webm", "opus", 130, 3_670_016),
    "250": ("webm", "opus", 70, 1_966_080),
    "249": ("webm", "opus", 50, 1_433_600),
}


def _thumb(n):
    return f"{STUB_HOST}/stub/thumb/{n}.svg"


def _youtube(url, vid="dQw4stub01"):
    fmts = []
    for itag, (h, ext, vc, size, tbr) in _VIDEO.items():
        fmts.append({"format_id": itag, "ext": ext, "vcodec": vc, "acodec": "none", "height": h,
                     "width": int(h * 16 / 9), "fps": 30, "filesize": size, "tbr": tbr,
                     "protocol": "https", "format_note": f"{h}p"})
    for itag, (ext, ac, abr, size) in _AUDIO.items():
        fmts.append({"format_id": itag, "ext": ext, "vcodec": "none", "acodec": ac, "abr": abr,
                     "filesize": size, "tbr": abr, "protocol": "https", "format_note": "medium"})
    fmts.append({"format_id": "18", "ext": "mp4", "vcodec": "avc1.42001E", "acodec": "mp4a.40.2",
                 "height": 360, "width": 640, "fps": 30, "filesize": 13_000_000, "tbr": 480,
                 "protocol": "https", "abr": 96})
    fmts.append({"format_id": "sb0", "ext": "mhtml", "vcodec": "none", "acodec": "none",
                 "protocol": "mhtml", "format_note": "storyboard"})
    return {
        "id": vid, "title": "Coastal Drive at Golden Hour - 4K Cinematic Walkthrough",
        "uploader": "Northbound Films", "extractor_key": "Youtube", "extractor": "youtube",
        "webpage_url": f"https://www.youtube.com/watch?v={vid}", "thumbnail": _thumb(1),
        "duration": 212, "duration_string": "3:32", "formats": fmts,
        "subtitles": {"en": [{"ext": "vtt", "name": "English"}], "si": [{"ext": "vtt", "name": "Sinhala"}]},
        "automatic_captions": {"en": [{"ext": "vtt", "name": "English (auto-generated)"}],
                               "ta": [{"ext": "vtt", "name": "Tamil (auto-generated)"}]},
    }


def _instagram(url):
    fmts = [
        {"format_id": "http-1080", "ext": "mp4", "vcodec": "avc1.640028", "acodec": "mp4a.40.2",
         "height": 1920, "width": 1080, "fps": 30, "tbr": 2200, "protocol": "https"},
        {"format_id": "http-720", "ext": "mp4", "vcodec": "avc1.4d401f", "acodec": "mp4a.40.2",
         "height": 1280, "width": 720, "fps": 30, "tbr": 1100, "protocol": "https"},
        {"format_id": "http-480", "ext": "mp4", "vcodec": "avc1.4d401e", "acodec": "mp4a.40.2",
         "height": 854, "width": 480, "fps": 30, "tbr": 600, "protocol": "https"},
    ]
    return {"id": "C9xStub", "title": "Sunrise reel from the hills", "uploader": "hill.country.lk",
            "extractor_key": "Instagram", "extractor": "instagram", "webpage_url": url,
            "thumbnail": _thumb(2), "duration": 14, "formats": fmts}


def _other(url):
    fmts = [
        {"format_id": "hd", "ext": "mp4", "vcodec": "h264", "acodec": "aac", "height": 720,
         "tbr": 1500, "protocol": "https", "format_note": "HD"},
        {"format_id": "sd", "ext": "mp4", "vcodec": "h264", "acodec": "aac", "height": 360,
         "tbr": 500, "protocol": "https", "format_note": "SD"},
    ]
    return {"id": "x7stub", "title": "Short clip from another site", "uploader": "someone",
            "extractor_key": "Generic", "extractor": "generic", "webpage_url": url,
            "thumbnail": _thumb(3), "duration": 95, "formats": fmts}


def _playlist(url):
    entries = []
    for i in range(1, 6):
        entries.append({"_type": "url", "ie_key": "Youtube", "id": f"plstub0{i}",
                        "url": f"https://www.youtube.com/watch?v=plstub0{i}",
                        "title": f"Episode {i}: field notes from the road", "duration": 180 + i * 37,
                        "uploader": "Northbound Films", "thumbnail": _thumb(i)})
    return {"_type": "playlist", "id": "PLstub", "title": "Road Notes - Season 1",
            "uploader": "Northbound Films", "extractor_key": "YoutubeTab", "extractor": "youtube:tab",
            "webpage_url": url, "entries": entries, "playlist_count": 5}


def _generic(url):
    """What yt-dlp's generic extractor returns for a page with a video tag."""
    low = url.lower().split("?")[0]
    if "gallery" in low:  # several videos on one page, each with its own formats
        entries = []
        for i in range(1, 4):
            fmts = [{"format_id": f"{i}-0", "ext": "mp4", "vcodec": "h264", "acodec": "aac", "protocol": "https"}]
            if i == 2:
                fmts.append({"format_id": "2-1", "ext": "mp4", "vcodec": "h264", "acodec": "aac",
                             "height": 480, "width": 854, "protocol": "https"})
            entries.append({"id": f"clip{i}", "title": f"Video {i} on the page", "formats": fmts,
                            "extractor_key": "Generic", "thumbnail": _thumb(i)})
        if "empty" in low:  # one video tag with nothing playable in it
            entries.append({"id": "clip4", "title": "Video 4 on the page", "formats": [], "extractor_key": "Generic"})
        return {"_type": "playlist", "id": "gallery", "title": "Gallery page", "extractor_key": "Generic",
                "extractor": "generic", "webpage_url": url, "entries": entries}
    if low.endswith(".m3u8"):
        fmts = [
            {"format_id": "hls-720", "ext": "mp4", "vcodec": "avc1.4d401f", "acodec": "mp4a.40.2",
             "height": 720, "width": 1280, "protocol": "m3u8_native"},
            {"format_id": "hls-360", "ext": "mp4", "vcodec": "avc1.4d401e", "acodec": "mp4a.40.2",
             "height": 360, "width": 640, "protocol": "m3u8_native"},
        ]
    else:  # a plain file: no height, no size, no bitrate
        fmts = [{"format_id": "0", "ext": "mp4", "vcodec": "h264", "acodec": "aac", "protocol": "https"}]
    return {"id": "pagevideo", "title": "Video found on the page", "extractor_key": "Generic",
            "extractor": "generic", "webpage_url": url, "thumbnail": _thumb(4), "formats": fmts}


def _fail_if_needed(url):
    low = url.lower()
    if "private" in low:
        raise DownloadError("ERROR: [youtube] abc: Private video. Sign in if you've been granted access to this video")
    if "botcheck" in low:
        raise DownloadError("ERROR: [youtube] abc: Sign in to confirm you're not a bot")
    if "unsupported" in low:
        raise DownloadError("ERROR: Unsupported URL: " + url)


def _info_for(url):
    _fail_if_needed(url)
    low = url.lower()
    if "list=" in low and "watch?v=" not in low or "/playlist" in low:
        return _playlist(url)
    if "carousel" in low:
        a = _instagram(url)
        return {"_type": "playlist", "id": "car", "title": "Carousel post", "extractor_key": "Instagram",
                "entries": [dict(a, id="c1", title="Slide 1"), dict(a, id="c2", title="Slide 2")]}
    if "instagram.com" in low:
        return _instagram(url)
    if "youtube.com" in low or "youtu.be" in low:
        vid = low.split("v=")[-1].split("&")[0] if "v=" in low else "dQw4stub01"
        return _youtube(url, vid[:11] or "dQw4stub01")
    return _other(url)


class _Fields(dict):
    def __missing__(self, key):
        return "NA"


class YoutubeDL:
    def __init__(self, params=None):
        self.params = params or {}

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    @staticmethod
    def sanitize_info(info, remove_private_keys=False):
        return info

    # ------------------------------------------------------------ extract
    def extract_info(self, url, download=True, ie_key=None, **_):
        if ie_key == "Generic":
            _fail_if_needed(url)
            info = _generic(url)
        else:
            info = _info_for(url)
        if not download:
            return info
        return self._download(url, info)

    def _download(self, url, info):
        p = self.params
        hooks = p.get("progress_hooks", [])
        pp_hooks = p.get("postprocessor_hooks", [])
        out_dir = os.path.dirname(p["outtmpl"])
        selector = p.get("format") or "bestvideo*+bestaudio/best"

        if "playlist_items" in p and info.get("_type") == "playlist":
            info = info["entries"][int(p["playlist_items"]) - 1]
        if "slow" in url.lower():
            time.sleep(0.0)

        streams = []
        for part in selector.split("+"):
            if part in _VIDEO:
                h, ext, vc, size, tbr = _VIDEO[part]
                streams.append((part, size or int(tbr * 125 * 212), vc, "none", ext, h, None))
            elif part in _AUDIO:
                ext, ac, abr, size = _AUDIO[part]
                streams.append((part, size, "none", ac, ext, None, abr))
            else:
                streams.append((part, 8_000_000, "avc1", "mp4a", "mp4", 720, 128))

        if p.get("skip_download"):
            ext = "srt"
            stem = _title_for(info)
            for lang in p.get("subtitleslangs", ["en"]):
                with open(os.path.join(out_dir, f"{stem}.{lang}.{ext}"), "w", encoding="utf-8") as fh:
                    fh.write("1\n00:00:00,000 --> 00:00:02,000\nHello from the stub\n")
            return info

        for sid, size, vc, ac, ext, h, abr in streams:
            for i in range(1, 11):
                d = {"status": "downloading", "downloaded_bytes": int(size * i / 10),
                     "total_bytes": size, "speed": 4_000_000.0, "eta": 10 - i,
                     "filename": f"{sid}.part", "info_dict": {"format_id": sid, "vcodec": vc, "acodec": ac}}
                for hook in hooks:
                    hook(d)
                time.sleep(float(os.environ.get("STUB_DELAY", "0.12")))
            for hook in hooks:
                hook({"status": "finished", "downloaded_bytes": size, "total_bytes": size,
                      "filename": sid, "info_dict": {"format_id": sid, "vcodec": vc, "acodec": ac}})

        for pp in p.get("postprocessors", []):
            for hook in pp_hooks:
                hook({"status": "started", "postprocessor": pp["key"], "info_dict": {}})
            time.sleep(0.2)

        last = streams[-1]
        first_video = next((s for s in streams if s[2] != "none"), None)
        kind_ext = "mp3" if any(pp["key"] == "FFmpegExtractAudio" for pp in p.get("postprocessors", [])) else (
            "mp4" if first_video and len(streams) > 1 else last[4])
        if "merge_output_format" in p:
            kind_ext = p["merge_output_format"]
        fields = _Fields(title=_title_for(info), id=info.get("id", "id"), ext=kind_ext,
                         height=(first_video[5] if first_video else "NA"),
                         abr=(last[6] or "NA"), fps=30)
        template = p["outtmpl"]
        path = template % fields
        with open(path, "wb") as fh:
            fh.write(os.urandom(300_000))
        info = dict(info, requested_downloads=[{"filepath": path}])
        return info


def _title_for(info):
    return str(info.get("title", "video")).replace("/", "_")
