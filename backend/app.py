"""VidAud API: link info, download jobs, file hand-off and thumbnail proxy.

Run locally:   uvicorn app:app --port 7860
"""
from __future__ import annotations

import hmac
import logging
import mimetypes
import shutil
import threading
import time
from contextlib import asynccontextmanager
from functools import wraps
from pathlib import Path

import requests
from starlette.applications import Starlette
from starlette.concurrency import run_in_threadpool
from starlette.middleware import Middleware
from starlette.middleware.cors import CORSMiddleware
from starlette.requests import Request
from starlette.responses import FileResponse, JSONResponse, Response
from starlette.routing import Mount, Route

import config
import yt_dlp
from desktop import open_path, reveal
from errors import ApiError
from extract import fetch_info, prepare_cookies
from jobs import JobManager, normalize_request
from security import (
    RateLimiter, client_ip, validate_public_url, verify_firebase_token,
    verify_file_token, verify_thumb,
)

log = logging.getLogger("vidaud")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

MANAGER = JobManager()
LIMITS = RateLimiter()
_started = time.time()


# ----------------------------------------------------------------- helpers
def api(fn):
    """Turn ApiError and unexpected failures into JSON responses (so CORS
    headers are still attached and the browser can read the message)."""

    @wraps(fn)
    async def wrapper(request: Request):
        try:
            return await fn(request)
        except ApiError as exc:
            return JSONResponse(
                {"ok": False, "error": {"code": exc.code, "message": exc.message}},
                status_code=exc.status,
            )
        except Exception:
            log.exception("Unhandled error in %s", fn.__name__)
            return JSONResponse(
                {"ok": False, "error": {"code": "server_error", "message": "Something went wrong on the server."}},
                status_code=500,
            )

    return wrapper


async def authenticate(request: Request) -> str:
    ip = client_ip(request.headers, request.client.host if request.client else "unknown")
    if config.DESKTOP_TOKEN:
        # Desktop app: only the app's own window knows the per-launch token. A web page
        # open in a browser cannot guess it, so it cannot use the server on this PC.
        sent = request.headers.get("x-vidaud-token", "")
        if not hmac.compare_digest(sent.encode(), config.DESKTOP_TOKEN.encode()):
            raise ApiError(401, "auth_required", "This server only answers the VidAud app.")
        return "local"
    if not config.REQUIRE_AUTH:
        return f"ip:{ip}"
    header = request.headers.get("authorization", "")
    if not header.lower().startswith("bearer ") or len(header) < 20:
        raise ApiError(401, "auth_required", "Sign-in is required. Reload the page and try again.")
    try:
        claims = await run_in_threadpool(verify_firebase_token, header[7:].strip())
    except Exception as exc:
        log.info("Token rejected: %s", exc)
        raise ApiError(401, "auth_invalid", "Your session expired. Reload the page and try again.")
    return f"uid:{claims.get('user_id') or claims.get('sub')}"


async def read_json(request: Request) -> dict:
    if int(request.headers.get("content-length") or 0) > 64 * 1024:
        raise ApiError(413, "too_large", "Request is too large.")
    try:
        body = await request.json()
    except Exception:
        raise ApiError(400, "bad_request", "Invalid JSON.")
    if not isinstance(body, dict):
        raise ApiError(400, "bad_request", "Invalid request.")
    return body


# ------------------------------------------------------------------ routes
async def root(request: Request):
    return JSONResponse({"name": "VidAud API", "version": config.APP_VERSION, "docs": "See backend/README.md"})


@api
async def health(request: Request):
    return JSONResponse({
        "ok": True,
        "version": config.APP_VERSION,
        "yt_dlp": getattr(getattr(yt_dlp, "version", None), "__version__", "unknown"),
        "ffmpeg": config.ffmpeg_available(),
        "js_runtime": config.js_runtime(),
        "auth_required": config.REQUIRE_AUTH,
        "desktop": config.DESKTOP,
        "android": config.ANDROID,
        "save_dir": str(config.SAVE_DIR) if config.SAVE_DIR else None,
        "cookies": config.COOKIES_FILE.is_file(),
        "proxy": bool(config.PROXY),
        "max_filesize": config.MAX_FILESIZE,
        "file_ttl_seconds": config.FILE_TTL,
        "uptime_seconds": int(time.time() - _started),
    })


@api
async def info(request: Request):
    ident = await authenticate(request)
    LIMITS.check("info", ident, config.RATE_INFO_PER_MIN, 60)
    body = await read_json(request)
    url = await run_in_threadpool(validate_public_url, body.get("url"))
    data = await run_in_threadpool(
        fetch_info, url, bool(body.get("allow_playlist")), body.get("generic") is True,
    )
    return JSONResponse(data)


@api
async def create_job(request: Request):
    ident = await authenticate(request)
    LIMITS.check("jobs", ident, config.RATE_JOBS_PER_MIN, 60)
    body = await read_json(request)
    url = await run_in_threadpool(validate_public_url, body.get("url"))
    req = normalize_request(body)
    job = MANAGER.create(ident, url, req)
    return JSONResponse({"ok": True, "id": job.id, **job.public()}, status_code=202)


@api
async def job_status(request: Request):
    ident = await authenticate(request)
    job = MANAGER.get(request.path_params["job_id"], ident)
    if not job:
        raise ApiError(404, "job_not_found", "This download is no longer on the server.")
    if request.method == "DELETE":
        MANAGER.cancel(job)
    return JSONResponse({"ok": True, **job.public()})


@api
async def job_log(request: Request):
    ident = await authenticate(request)
    job = MANAGER.get(request.path_params["job_id"], ident)
    if not job:
        raise ApiError(404, "job_not_found", "This download is no longer on the server.")
    return JSONResponse({"ok": True, "lines": list(job.log)})


@api
async def file_download(request: Request):
    job_id = request.path_params["job_id"]
    if not verify_file_token(job_id, request.query_params.get("t", "")):
        raise ApiError(403, "bad_link", "This download link is not valid.")
    job = MANAGER.get(job_id)
    if not job or job.status != "done" or not job.path or not job.path.is_file():
        raise ApiError(404, "expired", "This file has expired. Add the download to the queue again.")
    media_type = mimetypes.guess_type(job.filename)[0] or "application/octet-stream"
    return FileResponse(
        job.path, filename=job.filename, media_type=media_type,
        headers={"Cache-Control": "no-store"},
    )


@api
async def open_folder(request: Request):
    """Desktop mode: show a saved file (or the save folder) in the file manager."""
    if not config.DESKTOP:
        raise ApiError(404, "not_found", "Not available.")
    ident = await authenticate(request)
    body = await read_json(request)
    target = config.SAVE_DIR
    target.mkdir(parents=True, exist_ok=True)
    job_id = body.get("job_id")
    if job_id:
        job = MANAGER.get(str(job_id), ident)
        if not job or not job.saved_path or not Path(job.saved_path).exists():
            raise ApiError(404, "job_not_found", "That file is no longer in the save folder.")
        target = Path(job.saved_path)
    await run_in_threadpool(reveal, target)
    return JSONResponse({"ok": True})


@api
async def open_file(request: Request):
    """Desktop mode: open a finished download in the default video or audio player."""
    if not config.DESKTOP:
        raise ApiError(404, "not_found", "Not available.")
    ident = await authenticate(request)
    body = await read_json(request)
    job = MANAGER.get(str(body.get("job_id") or ""), ident)
    if not job or not job.saved_path or not Path(job.saved_path).exists():
        raise ApiError(404, "job_not_found", "That file is no longer in the save folder.")
    opened = await run_in_threadpool(open_path, Path(job.saved_path))
    return JSONResponse({"ok": True, "opened": opened})


def _fetch_thumbnail(url: str) -> tuple[bytes, str]:
    headers = {"User-Agent": "Mozilla/5.0 (compatible; VidAud/1.0)"}
    current = url
    for _ in range(4):
        validate_public_url(current)
        with requests.get(current, headers=headers, timeout=10, stream=True, allow_redirects=False) as r:
            if r.is_redirect or r.status_code in (301, 302, 303, 307, 308):
                current = requests.compat.urljoin(current, r.headers.get("location", ""))
                continue
            ctype = r.headers.get("content-type", "").split(";")[0].strip().lower()
            if r.status_code != 200 or not ctype.startswith("image/"):
                raise ApiError(502, "thumb_failed", "Thumbnail unavailable.")
            data = b""
            for chunk in r.iter_content(65536):
                data += chunk
                if len(data) > 4 * 1024 * 1024:
                    raise ApiError(502, "thumb_failed", "Thumbnail too large.")
            return data, ctype
    raise ApiError(502, "thumb_failed", "Thumbnail unavailable.")


@api
async def thumb(request: Request):
    url = request.query_params.get("u", "")
    if not verify_thumb(url, request.query_params.get("s", "")):
        raise ApiError(403, "bad_link", "Invalid thumbnail link.")
    data, ctype = await run_in_threadpool(_fetch_thumbnail, url)
    return Response(
        data, media_type=ctype,
        headers={"Cache-Control": "public, max-age=86400", "Cross-Origin-Resource-Policy": "cross-origin"},
    )


# --------------------------------------------------------------- lifecycle
def _sweeper() -> None:
    while True:
        time.sleep(60)
        try:
            MANAGER.sweep()
        except Exception:
            log.exception("Sweep failed")


@asynccontextmanager
async def lifespan(app: Starlette):
    shutil.rmtree(config.JOBS_DIR, ignore_errors=True)  # leftovers from a previous run
    config.JOBS_DIR.mkdir(parents=True, exist_ok=True)
    prepare_cookies()
    threading.Thread(target=_sweeper, daemon=True, name="sweeper").start()
    log.info(
        "VidAud API %s ready (auth=%s, ffmpeg=%s, js=%s)",
        config.APP_VERSION, config.REQUIRE_AUTH, config.ffmpeg_available(), config.js_runtime(),
    )
    yield


routes = [
    Route("/", root),
    Route("/api/health", health),
    Route("/api/info", info, methods=["POST"]),
    Route("/api/jobs", create_job, methods=["POST"]),
    Route("/api/jobs/{job_id}", job_status, methods=["GET", "DELETE"]),
    Route("/api/jobs/{job_id}/log", job_log),
    Route("/api/files/{job_id}", file_download),
    Route("/api/thumb", thumb),
    Route("/api/open-folder", open_folder, methods=["POST"]),
    Route("/api/open-file", open_file, methods=["POST"]),
]

if config.STATIC_DIR:
    # Android: the app's own screens are served by the in-app server (last, so /api/... wins).
    from starlette.staticfiles import StaticFiles

    routes[:] = [r for r in routes if getattr(r, "path", None) != "/"]  # the app's index page replaces the JSON banner
    routes.append(Mount("/", app=StaticFiles(directory=str(config.STATIC_DIR), html=True), name="web"))

middleware = [
    Middleware(
        CORSMiddleware,
        allow_origins=config.ALLOWED_ORIGINS,
        allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-VidAud-Token"],
        expose_headers=["Content-Disposition", "Content-Length", "Accept-Ranges"],
        max_age=86400,
    )
]

app = Starlette(routes=routes, middleware=middleware, lifespan=lifespan)
