"""Request safety: URL guard, signed links, Firebase token check, rate limits."""
from __future__ import annotations

import hashlib
import hmac
import ipaddress
import os
import secrets
import socket
import threading
import time
from collections import deque
from urllib.parse import urlparse

from errors import ApiError

SECRET = (os.environ.get("SECRET_KEY") or secrets.token_urlsafe(32)).encode()
FIREBASE_PROJECT_ID = os.environ.get("FIREBASE_PROJECT_ID", "ks-anymouse")

_BLOCKED_SUFFIXES = (".local", ".internal", ".localhost", ".lan", ".home.arpa")


# --------------------------------------------------------------- URL guard
def _addr_is_public(addr: str) -> bool:
    ip = ipaddress.ip_address(addr)
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    return not (
        ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast
        or ip.is_reserved or ip.is_unspecified
    )


def validate_public_url(url: str) -> str:
    """Accept only http(s) links that resolve to public addresses.

    Stops the server being used to reach localhost, the cloud metadata
    address or the host's private network.
    """
    url = (url or "").strip()
    if not url or len(url) > 2048:
        raise ApiError(400, "bad_url", "Paste a link first.")
    parts = urlparse(url)
    if parts.scheme not in ("http", "https"):
        raise ApiError(400, "bad_url", "Only http and https links are supported.")
    host = (parts.hostname or "").lower()
    if not host or host == "localhost" or host.endswith(_BLOCKED_SUFFIXES):
        raise ApiError(400, "bad_url", "That address is not allowed.")
    try:
        infos = socket.getaddrinfo(host, parts.port or (443 if parts.scheme == "https" else 80))
    except socket.gaierror:
        raise ApiError(400, "bad_url", "That address could not be found.")
    for info in infos:
        if not _addr_is_public(info[4][0]):
            raise ApiError(400, "bad_url", "That address is not allowed.")
    return url


# ----------------------------------------------------------- signed values
def _sig(message: str) -> str:
    return hmac.new(SECRET, message.encode(), hashlib.sha256).hexdigest()[:32]


def sign_file_token(job_id: str, ttl: int) -> str:
    exp = int(time.time()) + ttl
    return f"{exp}.{_sig(f'file:{job_id}:{exp}')}"


def verify_file_token(job_id: str, token: str) -> bool:
    try:
        exp_s, sig = token.split(".", 1)
        exp = int(exp_s)
    except (ValueError, AttributeError):
        return False
    return exp >= time.time() and hmac.compare_digest(sig, _sig(f"file:{job_id}:{exp}"))


def sign_thumb(url: str) -> str:
    return _sig(f"thumb:{url}")


def verify_thumb(url: str, sig: str) -> bool:
    return hmac.compare_digest(sig or "", sign_thumb(url))


# ---------------------------------------------------------- Firebase token
_token_cache: dict[str, tuple[float, dict]] = {}
_token_lock = threading.Lock()
_request = None


def verify_firebase_token(token: str) -> dict:
    """Verify a Firebase ID token (anonymous users included).

    Results are cached until the token's own expiry so Google's public keys
    are not fetched on every request.
    """
    now = time.time()
    with _token_lock:
        hit = _token_cache.get(token)
        if hit and hit[0] > now:
            return hit[1]

    global _request
    from google.auth.transport import requests as grequests
    from google.oauth2 import id_token

    if _request is None:
        _request = grequests.Request()
    claims = id_token.verify_firebase_token(token, _request, audience=FIREBASE_PROJECT_ID)
    if not claims:
        raise ValueError("invalid token")

    expires = min(float(claims.get("exp", now + 300)), now + 3000)
    with _token_lock:
        if len(_token_cache) > 2000:
            _token_cache.clear()
        _token_cache[token] = (expires, claims)
    return claims


def client_ip(headers, fallback: str = "unknown") -> str:
    fwd = headers.get("x-forwarded-for", "")
    return fwd.split(",")[0].strip() or fallback


# ------------------------------------------------------------- rate limits
class RateLimiter:
    """Sliding-window counter keyed by (bucket, identity)."""

    def __init__(self) -> None:
        self._hits: dict[tuple[str, str], deque] = {}
        self._lock = threading.Lock()

    def check(self, bucket: str, ident: str, limit: int, window: float) -> None:
        now = time.monotonic()
        with self._lock:
            q = self._hits.setdefault((bucket, ident), deque())
            while q and q[0] <= now - window:
                q.popleft()
            if len(q) >= limit:
                retry = int(window - (now - q[0])) + 1
                raise ApiError(429, "rate_limited", f"Too many requests. Try again in {retry}s.")
            q.append(now)
            if len(self._hits) > 5000:
                for key in [k for k, v in self._hits.items() if not v or v[-1] <= now - window]:
                    self._hits.pop(key, None)
