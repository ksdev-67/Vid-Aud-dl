"""Uses the downloader inside a running VidAud Android app, over the internet, like a person would.

    python3 android_smoke.py <base url> <key> [--ffmpeg] [--js]

Checks: it answers, refuses requests without the key, reads a direct video link, downloads it and
hands it to the phone's media store (Movies), and with --ffmpeg also converts to MP3 (Music).
A YouTube check is informational: GitHub's servers are sometimes blocked by YouTube.
"""
import json
import sys
import time
import urllib.error
import urllib.request

BASE, KEY = sys.argv[1].rstrip("/"), sys.argv[2]
WANT_FFMPEG, WANT_JS = "--ffmpeg" in sys.argv, "--js" in sys.argv
SAMPLE = "https://www.w3schools.com/html/mov_bbb.mp4"
YOUTUBE = "https://www.youtube.com/watch?v=jNQXAC9IVRw"
failures = []


def check(name, ok, detail=""):
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail and not ok else ""), flush=True)
    if not ok:
        failures.append(name)


def call(path, body=None, key=KEY, timeout=180):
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


def wait_job(job_id, limit=300):
    end = time.time() + limit
    while time.time() < end:
        _, s = call(f"/api/jobs/{job_id}")
        if s.get("status") in ("done", "failed", "cancelled"):
            return s
        time.sleep(1.5)
    return {"status": "timeout"}


health, started = None, time.time()
while time.time() - started < 240:  # the first start unpacks Python and can take a while
    try:
        status, health = call("/api/health", key=None)
        if status == 200:
            break
    except Exception:
        time.sleep(1)
check("the downloader starts", bool(health) and health.get("ok"))
if not health:
    sys.exit(1)
print(f"      up after {time.time() - started:.0f}s: yt-dlp {health.get('yt_dlp')}, ffmpeg {health.get('ffmpeg')}, js runtime {health.get('js_runtime')}")
check("android mode on", health.get("android") is True and health.get("desktop") is True)
check("yt-dlp is there", bool(health.get("yt_dlp")) and health["yt_dlp"] != "unknown", str(health.get("yt_dlp")))
if WANT_FFMPEG:
    check("ffmpeg found", health.get("ffmpeg") is True)
if WANT_JS:
    check("JavaScript runtime found", health.get("js_runtime") == "quickjs", str(health.get("js_runtime")))

status, _ = call("/api/info", {"url": SAMPLE, "generic": True}, key=None)
check("refuses requests without the key", status == 401, str(status))
status, _ = call("/api/info", {"url": SAMPLE, "generic": True}, key="wrong")
check("refuses a wrong key", status == 401, str(status))

# The emulator's network can need a moment after boot: retry while the name is "not found".
for _attempt in range(6):
    status, info = call("/api/info", {"url": SAMPLE, "generic": True})
    if status == 200 or "could not be found" not in json.dumps(info):
        break
    print(f"      network not ready yet (try {_attempt + 1}), waiting 10 s")
    time.sleep(10)
check("reads a direct video link (HTTPS works)", status == 200 and bool(info.get("title")), json.dumps(info)[:300])
formats = info.get("video") or []
check("lists formats", bool(formats), json.dumps(info)[:300])
if formats:
    f = formats[0]
    status, job = call("/api/jobs", {"url": SAMPLE, "generic": True, "kind": "video", "format_id": f.get("format_id"),
                                     "ext": f.get("ext") or "mp4", "title": info.get("title") or "smoke"})
    check("download accepted", status == 202, json.dumps(job)[:300])
    done = wait_job(job.get("id", ""))
    check("video download finishes", done.get("status") == "done", json.dumps(done)[:400])
    check("video is in the phone's Movies folder", str(done.get("saved_path", "")).startswith("content://media/")
          and done.get("saved_dir") == "Movies/VidAud", json.dumps(done)[:400])

    if WANT_FFMPEG:
        status, job = call("/api/jobs", {"url": SAMPLE, "generic": True, "kind": "mp3", "mp3_bitrate": 128, "title": "smoke audio"})
        done = wait_job(job.get("id", ""))
        check("mp3 conversion finishes (ffmpeg)", done.get("status") == "done", json.dumps(done)[:400])
        check("mp3 is in the phone's Music folder", done.get("saved_dir") == "Music/VidAud", json.dumps(done)[:400])

# YouTube: informational only. GitHub's servers are often blocked by YouTube ("prove you are not a bot"),
# which says nothing about a real phone. The JavaScript runtime itself is checked by android-tools-test.sh.
status, yt = call("/api/info", {"url": YOUTUBE}, timeout=240)
ok = status == 200 and bool(yt.get("title"))
print(f"INFO YouTube link read: {ok}  {yt.get('title') or json.dumps(yt)[:200]}")

print(f"\n{'FAILED: ' + ', '.join(failures) if failures else 'All checks passed'}")
sys.exit(1 if failures else 0)
