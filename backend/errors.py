"""API errors and friendly messages for common yt-dlp failures."""
from __future__ import annotations

import re


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


_ANSI = re.compile(r"\x1b\[[0-9;]*m")

# (substrings that must all appear, status, code, message)
_RULES: list[tuple[tuple[str, ...], int, str, str]] = [
    (("not a bot",), 503, "bot_check",
     "YouTube is asking this server to prove it is not a bot. The server owner needs to add cookies or a proxy (see backend/README.md)."),
    (("sign in to confirm",), 503, "bot_check",
     "YouTube is asking this server to prove it is not a bot. The server owner needs to add cookies or a proxy (see backend/README.md)."),
    (("private video",), 403, "private", "This video is private."),
    (("members-only",), 403, "members_only", "This video is for channel members only."),
    (("confirm your age",), 403, "age_restricted", "This video is age-restricted and needs a signed-in account."),
    (("age-restricted",), 403, "age_restricted", "This video is age-restricted and needs a signed-in account."),
    (("login required",), 403, "login_required",
     "This post needs a signed-in account. Public posts and reels usually work; private ones cannot be downloaded."),
    (("rate-limit reached",), 429, "login_required",
     "Instagram is limiting this server. Try again in a few minutes, or ask the server owner to add cookies."),
    (("empty media response",), 403, "login_required",
     "Instagram returned nothing for this link. It may be private or need a signed-in account."),
    (("not available in your country",), 451, "geo_blocked", "This video is not available in the server's country."),
    (("geo restrict",), 451, "geo_blocked", "This video is not available in the server's country."),
    # Specific rules first: "requested format is not available" must win over
    # the generic "not available" below.
    (("requested format is not available",), 409, "format_unavailable",
     "That quality is no longer available. Fetch the link again and pick another."),
    (("unsupported url",), 400, "unsupported",
     "This link is not supported. If it is a normal web page, try the Others tab."),
    (("video unavailable",), 404, "unavailable", "This video is unavailable. It may have been removed."),
    (("has been removed",), 404, "unavailable", "This video has been removed."),
    (("not available",), 404, "unavailable", "This content is not available."),
    (("live event",), 409, "live", "Live streams cannot be downloaded until they finish."),
    (("premieres in",), 409, "live", "This video has not premiered yet."),
    (("http error 429",), 429, "rate_limited", "The site is rate-limiting this server. Try again in a few minutes."),
    (("too many requests",), 429, "rate_limited", "The site is rate-limiting this server. Try again in a few minutes."),
    (("timed out",), 504, "network", "The site took too long to respond. Try again."),
    (("ffmpeg",), 500, "ffmpeg_missing", "The server could not process the file (ffmpeg problem)."),
]


def clean_message(raw: str) -> str:
    text = _ANSI.sub("", str(raw or "")).strip()
    text = re.sub(r"^(ERROR:\s*)+", "", text)
    return text[:300]


def friendly_ytdlp_error(raw: str) -> tuple[int, str, str]:
    """Return (http_status, code, message) for a yt-dlp error string."""
    low = _ANSI.sub("", str(raw or "")).lower()
    for needles, status, code, message in _RULES:
        if all(n in low for n in needles):
            return status, code, message
    return 502, "extract_failed", clean_message(raw) or "Could not read this link."
