"""Starts the bundled downloader exactly the way the app does, then really uses it.

    python smoke_test.py <server folder>

Checks (all against the real yt-dlp and ffmpeg, over the internet):
  - the server starts and reports yt-dlp, ffmpeg and deno
  - it refuses requests that do not carry the app's key
  - a direct video link is read: title, formats, sizes
  - the video downloads and is saved in the save folder
  - the same link converts to MP3 (proves ffmpeg works)
"""
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

SERVER = Path(sys.argv[1]).resolve()
PORT = int(os.environ.get("SMOKE_PORT", "17860"))
KEY = "smoke-test-key"
BASE = f"http://127.0.0.1:{PORT}"
SAMPLE = os.environ.get("SMOKE_URL", "https://www.w3schools.com/html/mov_bbb.mp4")

work = Path(tempfile.mkdtemp(prefix="vidaud-smoke-"))
saved = work / "saved"
exe = SERVER / "python" / ("python.exe" if os.name == "nt" else "bin/python3")
env = dict(
    os.environ, PORT=str(PORT), VIDAUD_TOKEN=KEY, VIDAUD_BIN_DIR=str(SERVER / "bin"),
    VIDAUD_DATA_DIR=str(work / "data"), VIDAUD_SAVE_DIR=str(saved), VIDAUD_NO_UPDATE="1",
    PYTHONUTF8="1", PYTHONUNBUFFERED="1",
)
log = open(work / "server.log", "w", encoding="utf-8")
proc = subprocess.Popen([str(exe), str(SERVER / "app" / "desktop_main.py")], env=env, stdout=log, stderr=subprocess.STDOUT)

failures = []


def check(name, ok, detail=""):
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail and not ok else ""), flush=True)
    if not ok:
        failures.append(name)


def call(path, body=None, key=KEY, timeout=120):
    headers = {"Content-Type": "application/json"}
    if key:
        headers["X-VidAud-Token"] = key
    req = urllib.request.Request(BASE + path, data=json.dumps(body).encode() if body is not None else None,
                                 headers=headers, method="POST" if body is not None else "GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read() or b"{}")
        except Exception:
            return e.code, {}


def wait_job(job_id, limit=240):
    end = time.time() + limit
    while time.time() < end:
        _, s = call(f"/api/jobs/{job_id}")
        if s.get("status") in ("done", "failed", "cancelled"):
            return s
        time.sleep(1)
    return {"status": "timeout"}


try:
    health = None
    started = time.time()
    while time.time() - started < 120:
        if proc.poll() is not None:
            break
        try:
            s, health = call("/api/health")
            if s == 200:
                break
        except Exception:
            time.sleep(0.5)
    check("server starts", bool(health) and health.get("ok"), f"exit={proc.poll()}")
    if health:
        print(f"      startup took {time.time() - started:.1f}s; yt-dlp {health.get('yt_dlp')}, js runtime {health.get('js_runtime')}")
        check("desktop mode on", health.get("desktop") is True)
        check("yt-dlp present", bool(health.get("yt_dlp")) and health["yt_dlp"] != "unknown", str(health.get("yt_dlp")))
        check("ffmpeg found", health.get("ffmpeg") is True)
        check("deno found", health.get("js_runtime") == "deno", str(health.get("js_runtime")))
        check("saves into the chosen folder", Path(health.get("save_dir") or "") == saved, str(health.get("save_dir")))

        status, _ = call("/api/info", {"url": SAMPLE, "generic": True}, key=None)
        check("refuses requests without the key", status == 401, str(status))

        status, info = call("/api/info", {"url": SAMPLE, "generic": True})
        check("reads a direct video link", status == 200 and bool(info.get("title")), json.dumps(info)[:300])
        formats = info.get("video") or []
        check("lists formats", bool(formats), json.dumps(info)[:300])
        if formats:
            f = formats[0]
            print(f"      title: {info.get('title')!r}; first format: {f.get('label') or f.get('format_id')} {f.get('ext')} {f.get('total_size')}")
            body = {"url": SAMPLE, "generic": True, "kind": "video", "format_id": f.get("format_id"),
                    "ext": f.get("ext") or "mp4", "title": info.get("title") or "smoke"}
            status, job = call("/api/jobs", body)
            check("download accepted", status == 202, json.dumps(job)[:300])
            done = wait_job(job.get("id", ""))
            check("video download finishes", done.get("status") == "done", json.dumps(done)[:300])
            p = Path(done.get("saved_path") or "")
            check("video saved in the folder", p.is_file() and p.stat().st_size > 10_000 and saved in p.parents, str(p))

            status, job = call("/api/jobs", {"url": SAMPLE, "generic": True, "kind": "mp3", "mp3_bitrate": 128, "title": "smoke audio"})
            done = wait_job(job.get("id", ""))
            check("mp3 conversion finishes (ffmpeg)", done.get("status") == "done", json.dumps(done)[:300])
            p = Path(done.get("saved_path") or "")
            check("mp3 saved", p.suffix == ".mp3" and p.is_file() and p.stat().st_size > 1000, str(p))
finally:
    proc.terminate()
    try:
        proc.wait(timeout=10)
    except Exception:
        proc.kill()
    log.close()
    print("\n----- server log -----")
    print((work / "server.log").read_text(encoding="utf-8", errors="replace")[-4000:])

print(f"\n{'FAILED: ' + ', '.join(failures) if failures else 'All smoke checks passed'}")
sys.exit(1 if failures else 0)
