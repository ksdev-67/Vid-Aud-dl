"""Desktop mode: per-launch token, files saved into the user's folder, show-in-folder."""
import time

import requests

import conftest  # noqa: F401

import config
import desktop
from desktop import unique_path

YT = "https://www.youtube.com/watch?v=abcdefghijk"
TOKEN = "t0k3n-for-tests"


def start_job(server, headers):
    body = {"url": YT, "kind": "video", "format_id": "137", "audio_format_id": "140", "ext": "mp4", "title": "Coastal"}
    return requests.post(server["base"] + "/api/jobs", json=body, headers=headers, timeout=15)


def wait_done(server, job_id, headers, timeout=25):
    end = time.time() + timeout
    while time.time() < end:
        s = requests.get(f"{server['base']}/api/jobs/{job_id}", headers=headers, timeout=10).json()
        if s["status"] in ("done", "failed", "cancelled"):
            return s
        time.sleep(0.2)
    raise AssertionError("job did not finish")


def desktop_on(monkeypatch, tmp_path):
    monkeypatch.setattr(config, "DESKTOP", True)
    monkeypatch.setattr(config, "DESKTOP_TOKEN", TOKEN)
    monkeypatch.setattr(config, "SAVE_DIR", tmp_path / "Saved")


def test_token_is_required_and_checked(server, monkeypatch, tmp_path):
    desktop_on(monkeypatch, tmp_path)
    url = server["base"] + "/api/info"
    body = {"url": YT}
    assert requests.post(url, json=body, timeout=10).status_code == 401
    assert requests.post(url, json=body, headers={"X-VidAud-Token": "wrong"}, timeout=10).status_code == 401
    # a website cannot send the token: the preflight for the custom header is refused
    pre = requests.options(url, headers={
        "Origin": "https://evil.example", "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "x-vidaud-token,content-type"}, timeout=10)
    assert pre.headers.get("access-control-allow-origin") != "https://evil.example"
    ok = requests.post(url, json=body, headers={"X-VidAud-Token": TOKEN}, timeout=10)
    assert ok.status_code == 200 and ok.json()["title"]


def test_app_window_origin_is_allowed(server):
    # the configured list is what the app's own window uses
    import importlib
    import os
    os.environ["VIDAUD_DESKTOP"] = "1"
    try:
        fresh = importlib.reload(config)
        assert "http://tauri.localhost" in fresh.ALLOWED_ORIGINS and "tauri://localhost" in fresh.ALLOWED_ORIGINS
        assert fresh.REQUIRE_AUTH is False
    finally:
        os.environ.pop("VIDAUD_DESKTOP", None)
        importlib.reload(config)


def test_finished_file_is_saved_in_the_folder(server, monkeypatch, tmp_path):
    desktop_on(monkeypatch, tmp_path)
    h = {"X-VidAud-Token": TOKEN}
    job = start_job(server, h).json()
    done = wait_done(server, job["id"], h)
    assert done["status"] == "done", done
    saved = tmp_path / "Saved" / done["filename"]
    assert done["saved_path"] == str(saved) and saved.is_file() and saved.stat().st_size > 0
    assert done["saved_dir"] == str(tmp_path / "Saved")

    # a second download with the same name gets "(1)" instead of replacing the first
    job2 = start_job(server, h).json()
    done2 = wait_done(server, job2["id"], h)
    assert done2["saved_path"] != done["saved_path"] and "(1)" in done2["filename"]


def test_show_in_folder(server, monkeypatch, tmp_path):
    desktop_on(monkeypatch, tmp_path)
    h = {"X-VidAud-Token": TOKEN}
    shown = []
    monkeypatch.setattr(server["app"], "reveal", lambda p: shown.append(p))
    job = start_job(server, h).json()
    done = wait_done(server, job["id"], h)

    r = requests.post(server["base"] + "/api/open-folder", json={"job_id": job["id"]}, headers=h, timeout=10)
    assert r.status_code == 200 and shown[-1].name == done["filename"]
    r = requests.post(server["base"] + "/api/open-folder", json={}, headers=h, timeout=10)
    assert r.status_code == 200 and shown[-1] == tmp_path / "Saved"
    # needs the token, and only knows about this app's own jobs
    assert requests.post(server["base"] + "/api/open-folder", json={}, timeout=10).status_code == 401
    assert requests.post(server["base"] + "/api/open-folder", json={"job_id": "nope"}, headers=h, timeout=10).status_code == 404


def test_view_opens_the_file_itself(server, monkeypatch, tmp_path):
    desktop_on(monkeypatch, tmp_path)
    h = {"X-VidAud-Token": TOKEN}
    opened = []
    monkeypatch.setattr(server["app"], "open_path", lambda p: opened.append(p) or True)
    job = start_job(server, h).json()
    done = wait_done(server, job["id"], h)

    r = requests.post(server["base"] + "/api/open-file", json={"job_id": job["id"]}, headers=h, timeout=10)
    assert r.status_code == 200 and r.json() == {"ok": True, "opened": True}
    assert opened[-1].name == done["filename"]
    assert requests.post(server["base"] + "/api/open-file", json={"job_id": job["id"]}, timeout=10).status_code == 401
    assert requests.post(server["base"] + "/api/open-file", json={"job_id": "nope"}, headers=h, timeout=10).status_code == 404
    assert requests.post(server["base"] + "/api/open-file", json={}, headers=h, timeout=10).status_code == 404


def test_open_path_only_plays_media(monkeypatch, tmp_path):
    started, revealed = [], []
    monkeypatch.setattr(desktop.subprocess, "Popen", lambda cmd, *a, **k: started.append(cmd))
    monkeypatch.setattr(desktop, "reveal", lambda p: revealed.append(p))
    video, program = tmp_path / "clip.MP4", tmp_path / "setup.exe"
    video.write_bytes(b"1"); program.write_bytes(b"1")
    assert desktop.open_path(video) is True and started and str(video) in started[-1]
    started.clear()
    assert desktop.open_path(program) is False and not started and revealed == [program]  # never run a program
    assert desktop.open_path(tmp_path / "missing.mp4") is False


def test_not_available_outside_desktop_mode(server):
    assert requests.post(server["base"] + "/api/open-folder", json={}, timeout=10).status_code == 404
    assert requests.post(server["base"] + "/api/open-file", json={"job_id": "x"}, timeout=10).status_code == 404


def test_normal_mode_still_serves_the_file(server):
    s = requests.post(server["base"] + "/api/jobs", json={"url": YT, "kind": "video", "format_id": "137",
                      "audio_format_id": "140", "ext": "mp4"}, timeout=10).json()
    done = wait_done(server, s["id"], {})
    assert done["status"] == "done" and "saved_path" not in done and done["download_url"]


def test_unique_path(tmp_path):
    (tmp_path / "a.mp4").write_bytes(b"1")
    (tmp_path / "a (1).mp4").write_bytes(b"1")
    assert unique_path(tmp_path, "a.mp4").name == "a (2).mp4"
    assert unique_path(tmp_path, "b.mp4").name == "b.mp4"


def test_busy_hook_counts_running_downloads(server, monkeypatch, tmp_path):
    """The Android app shows its notification only while this number is above zero."""
    desktop_on(monkeypatch, tmp_path)
    seen = []
    monkeypatch.setattr(config, "ON_BUSY", seen.append)
    h = {"X-VidAud-Token": TOKEN}
    job = start_job(server, h).json()
    assert wait_done(server, job["id"], h)["status"] == "done"
    end = time.time() + 5
    while time.time() < end and (not seen or seen[-1] != 0):
        time.sleep(0.1)
    assert seen and seen[0] >= 1 and seen[-1] == 0, seen
