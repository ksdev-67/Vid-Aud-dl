"""Android mode: the in-app server serves the app's screens, needs the token, and hands files to the media store."""
import os
import socket
import subprocess
import sys
import time
from pathlib import Path

import pytest
import requests

import conftest  # noqa: F401

HERE = Path(__file__).resolve().parent
TOKEN = "android-test-token"
YT = "https://www.youtube.com/watch?v=abcdefghijk"


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture(scope="module")
def phone(tmp_path_factory):
    root = tmp_path_factory.mktemp("phone")
    static, files, libs, gallery = root / "web", root / "files", root / "lib", root / "gallery"
    for d in (static, files, libs, gallery):
        d.mkdir()
    (static / "index.html").write_text("<!doctype html><title>VidAud</title><p>hello</p>")
    (static / "app.js").write_text("console.log('ok')")
    (libs / "libffmpeg.so").write_bytes(b"x")  # presence is enough for the tool detection
    port = free_port()
    env = {**os.environ, "STUB_HOST": f"http://127.0.0.1:{port}"}
    proc = subprocess.Popen(
        [sys.executable, str(HERE / "android_runner.py"), str(port), TOKEN, str(files), str(static), str(libs), str(gallery)],
        env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    base = f"http://127.0.0.1:{port}"
    end = time.time() + 40
    while time.time() < end:
        try:
            if requests.get(base + "/", timeout=1).status_code == 200:
                break
        except requests.ConnectionError:
            time.sleep(0.2)
    else:
        proc.kill()
        raise AssertionError("server did not start: " + (proc.stdout.read() or ""))
    yield {"base": base, "gallery": gallery, "files": files, "h": {"X-VidAud-Token": TOKEN}}
    proc.kill()


def test_serves_the_app_screens_without_a_key(phone):
    r = requests.get(phone["base"] + "/", timeout=5)
    assert r.status_code == 200 and "<title>VidAud</title>" in r.text
    assert requests.get(phone["base"] + "/app.js", timeout=5).status_code == 200


def test_api_needs_the_key_and_reports_android(phone):
    assert requests.post(phone["base"] + "/api/info", json={"url": YT}, timeout=5).status_code == 401
    assert requests.post(phone["base"] + "/api/info", json={"url": YT}, headers={"X-VidAud-Token": "nope"}, timeout=5).status_code == 401
    assert requests.post(phone["base"] + "/api/info", json={"url": YT}, headers=phone["h"], timeout=10).status_code == 200
    h = requests.get(phone["base"] + "/api/health", headers=phone["h"], timeout=5).json()
    assert h["android"] is True and h["desktop"] is True and h["version"] == "9.9.9" and h["ffmpeg"] is True


def finish(phone, body):
    r = requests.post(phone["base"] + "/api/jobs", json=body, headers=phone["h"], timeout=15)
    assert r.status_code in (200, 201, 202), r.text
    jid, end = r.json()["id"], time.time() + 30
    while time.time() < end:
        s = requests.get(f"{phone['base']}/api/jobs/{jid}", headers=phone["h"], timeout=10).json()
        if s["status"] in ("done", "failed", "cancelled"):
            return s
        time.sleep(0.2)
    raise AssertionError("job did not finish")


def test_finished_video_goes_to_movies(phone):
    done = finish(phone, {"url": YT, "kind": "video", "format_id": "137", "audio_format_id": "140", "ext": "mp4", "title": "Coastal"})
    assert done["status"] == "done", done
    assert done["saved_path"].startswith("content://media/external/movies/") and done["saved_dir"] == "Movies/VidAud"
    assert any(p.is_file() for p in (phone["gallery"] / "Movies" / "VidAud").iterdir())
    assert not list((phone["files"] / "saved").iterdir())  # no second copy kept inside the app


def test_finished_audio_goes_to_music(phone):
    done = finish(phone, {"url": YT, "kind": "audio", "format_id": "140", "ext": "m4a", "title": "Coastal"})
    assert done["status"] == "done", done
    assert done["saved_dir"] == "Music/VidAud" and done["saved_path"].startswith("content://media/external/music/")
