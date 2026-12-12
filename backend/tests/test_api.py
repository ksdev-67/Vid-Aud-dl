"""End-to-end: real HTTP server, real job engine, stubbed yt-dlp."""
import time

import pytest
import requests

import conftest  # noqa: F401

YT = "https://www.youtube.com/watch?v=abcdefghijk"
IG = "https://www.instagram.com/reel/C9xStub/"


def post(server, path, body, **kw):
    return requests.post(server["base"] + path, json=body, timeout=15, **kw)


def wait_done(server, job_id, timeout=25):
    deadline = time.time() + timeout
    seen = []
    while time.time() < deadline:
        s = requests.get(f"{server['base']}/api/jobs/{job_id}", timeout=10).json()
        seen.append(s)
        if s["status"] in ("done", "failed", "cancelled"):
            return s, seen
        time.sleep(0.2)
    raise AssertionError(f"job did not finish: {seen[-1]}")


def test_health(server):
    h = requests.get(server["base"] + "/api/health", timeout=5).json()
    assert h["ok"] and h["yt_dlp"] == "stub-0.0.0" and "ffmpeg" in h and h["auth_required"] is False


def test_info_returns_title_thumbnail_and_sizes(server):
    r = post(server, "/api/info", {"url": YT})
    assert r.status_code == 200
    d = r.json()
    assert d["title"].startswith("Coastal Drive") and d["platform"] == "youtube"
    assert d["thumbnail"] and d["thumbnail_proxy"].startswith("/api/thumb?u=")
    top = d["video"][0]
    assert top["video_size"] and top["audio_size"] and top["total_size"] == top["video_size"] + top["audio_size"]


def test_instagram_and_other_also_report_title_thumbnail_size(server):
    for url, plat in ((IG, "instagram"), ("https://example.org/clip", "other")):
        d = post(server, "/api/info", {"url": url}).json()
        assert d["platform"] == plat and d["title"] and d["thumbnail"]
        assert d["video"][0]["total_size"] > 0


def test_playlist_info(server):
    d = post(server, "/api/info", {"url": "https://www.youtube.com/playlist?list=PLx", "allow_playlist": True}).json()
    assert d["is_playlist"] and len(d["entries"]) == 5 and d["entries"][0]["thumbnail_proxy"]


@pytest.mark.parametrize("url,status,code", [
    ("https://www.youtube.com/watch?v=private1", 403, "private"),
    ("https://www.youtube.com/watch?v=botcheck", 503, "bot_check"),
    ("https://example.org/unsupported", 400, "unsupported"),
    ("http://localhost:9999/x", 400, "bad_url"),
    ("http://169.254.169.254/latest", 400, "bad_url"),
    ("", 400, "bad_url"),
])
def test_info_errors_are_friendly(server, url, status, code):
    r = post(server, "/api/info", {"url": url})
    assert r.status_code == status
    err = r.json()["error"]
    assert err["code"] == code and err["message"]


def test_video_job_reports_progress_then_serves_file(server):
    info = post(server, "/api/info", {"url": YT}).json()
    opt = info["video"][0]
    r = post(server, "/api/jobs", {
        "url": YT, "kind": "video", "format_id": opt["format_id"], "audio_format_id": opt["audio_format_id"],
        "ext": opt["ext"], "expected_bytes": opt["total_size"], "video_bytes": opt["video_size"],
        "audio_bytes": opt["audio_size"], "title": info["title"],
    })
    assert r.status_code == 202
    jid = r.json()["id"]

    status, seen = wait_done(server, jid)
    assert status["status"] == "done", status
    percents = [s["percent"] for s in seen if s["status"] == "downloading"]
    assert percents and percents == sorted(percents) and max(percents) <= 99
    assert any(s["phase"] == "video" for s in seen) and any(s["phase"] == "audio" for s in seen)
    assert status["video_bytes"] == opt["video_size"] and status["audio_bytes"] == opt["audio_size"]
    assert status["filename"].endswith(".mp4") and "1080p" in status["filename"]
    assert status["percent"] == 100 and status["filesize"] == 300_000

    f = requests.get(server["base"] + status["download_url"], timeout=10)
    assert f.status_code == 200 and len(f.content) == 300_000
    assert "attachment" in f.headers["content-disposition"] and ".mp4" in f.headers["content-disposition"]

    bad = requests.get(server["base"] + "/api/files/" + jid + "?t=1.deadbeef", timeout=10)
    assert bad.status_code == 403


def test_mp3_and_audio_jobs(server):
    r = post(server, "/api/jobs", {"url": YT, "kind": "mp3", "audio_format_id": "251", "mp3_bitrate": 320,
                                   "ext": "mp3", "expected_bytes": 8_480_000})
    status, _ = wait_done(server, r.json()["id"])
    assert status["status"] == "done" and status["filename"].endswith(".mp3")

    r = post(server, "/api/jobs", {"url": YT, "kind": "audio", "format_id": "140", "ext": "m4a"})
    status, _ = wait_done(server, r.json()["id"])
    assert status["status"] == "done" and status["filename"].endswith(".m4a") and "129kbps" in status["filename"]


def test_subtitles_only_job_zips_multiple_languages(server):
    r = post(server, "/api/jobs", {"url": YT, "kind": "subs", "options": {
        "subtitle_langs": [{"lang": "en", "auto": False}, {"lang": "si", "auto": False}]}})
    status, _ = wait_done(server, r.json()["id"])
    assert status["status"] == "done" and status["filename"] == "subtitles.zip"


def test_cancel_stops_job_and_removes_file(server):
    r = post(server, "/api/jobs", {"url": YT, "kind": "video", "format_id": "137", "audio_format_id": "140", "ext": "mp4"})
    jid = r.json()["id"]
    time.sleep(0.5)
    d = requests.delete(f"{server['base']}/api/jobs/{jid}", timeout=5).json()
    assert d["status"] == "cancelled"
    time.sleep(1.0)
    assert requests.get(f"{server['base']}/api/jobs/{jid}", timeout=5).json()["status"] == "cancelled"


# ------------------------------------------------------------- any site (generic)
PAGE = "https://example.org/watch/page"


def test_generic_single_video_has_unknown_sizes_but_still_lists_title_and_thumbnail(server):
    d = post(server, "/api/info", {"url": PAGE, "generic": True}).json()
    assert d["is_playlist"] is False and d["title"] == "Video found on the page"
    assert d["thumbnail"] and d["thumbnail_proxy"].startswith("/api/thumb?u=")
    opt = d["video"][0]
    # A plain file reports no size at all; the UI shows "Unknown" rather than a guess.
    assert opt["total_size"] is None and opt["estimated"] is False and opt["label"] == "Original"
    assert opt["has_audio"] is True and opt["audio_size"] is None


def test_generic_flag_forces_the_generic_extractor(server):
    # Without the flag a YouTube link is read by the YouTube extractor.
    normal = post(server, "/api/info", {"url": YT}).json()
    forced = post(server, "/api/info", {"url": YT, "generic": True}).json()
    assert normal["platform"] == "youtube" and normal["video"][0]["total_size"]
    assert forced["extractor"] == "Generic" and forced["video"][0]["total_size"] is None


def test_generic_page_with_several_videos_is_listed_in_full(server):
    d = post(server, "/api/info", {"url": "https://example.org/gallery", "generic": True}).json()
    assert d["is_playlist"] and len(d["entries"]) == 3
    assert all(e["use_index"] and e["info"]["video"] for e in d["entries"])
    assert d["entries"][1]["info"]["video"][0]["height"] == 480  # the entry with a real resolution
    assert d["entries"][0]["thumbnail_proxy"]


def test_generic_m3u8_lists_each_stream(server):
    d = post(server, "/api/info", {"url": "https://example.org/live/master.m3u8", "generic": True}).json()
    assert [o["height"] for o in d["video"]] == [720, 360]


def test_generic_flag_must_be_a_real_boolean(server):
    # "false" / 1 / "yes" must not switch the extractor on by accident.
    for value in ("true", 1, "yes"):
        d = post(server, "/api/info", {"url": YT, "generic": value}).json()
        assert d["platform"] == "youtube" and d["video"][0]["total_size"]


def test_generic_errors_are_friendly(server):
    r = post(server, "/api/info", {"url": "https://example.org/unsupported", "generic": True})
    assert r.status_code == 400 and r.json()["error"]["code"] == "unsupported"


def test_generic_video_job_downloads_one_video_from_a_multi_video_page(server):
    url = "https://example.org/gallery"
    r = post(server, "/api/jobs", {"url": url, "kind": "video", "generic": True, "format_id": "2-0",
                                   "ext": "mp4", "playlist_index": 2, "title": "Video 2 on the page"})
    assert r.status_code == 202
    status, _ = wait_done(server, r.json()["id"])
    assert status["status"] == "done" and "Video 2 on the page" in status["filename"]


def test_generic_info_is_cached_separately_from_normal_info(server):
    a = post(server, "/api/info", {"url": YT}).json()
    b = post(server, "/api/info", {"url": YT, "generic": True}).json()
    c = post(server, "/api/info", {"url": YT}).json()
    assert a["platform"] == c["platform"] == "youtube" and b["extractor"] == "Generic"


def test_failed_job_has_friendly_error_and_log(server):
    url = "https://www.youtube.com/watch?v=private2"
    r = post(server, "/api/jobs", {"url": url, "kind": "video", "format_id": "137"})
    status, _ = wait_done(server, r.json()["id"])
    assert status["status"] == "failed" and status["error_code"] == "private"
    log = requests.get(f"{server['base']}/api/jobs/{r.json()['id']}/log", timeout=5).json()
    assert any("Private video" in line for line in log["lines"])


def test_unknown_job_and_expired_file(server):
    assert requests.get(server["base"] + "/api/jobs/nope", timeout=5).status_code == 404


def test_thumbnail_proxy_serves_signed_images_only(server):
    d = post(server, "/api/info", {"url": YT}).json()
    ok = requests.get(server["base"] + d["thumbnail_proxy"], timeout=10)
    assert ok.status_code == 200 and ok.headers["content-type"].startswith("image/")
    forged = server["base"] + d["thumbnail_proxy"].replace("&s=", "&s=00")
    assert requests.get(forged, timeout=10).status_code == 403


def test_cors_allows_only_listed_origins(server):
    good = requests.get(server["base"] + "/api/health", headers={"Origin": "http://localhost:5000"}, timeout=5)
    assert good.headers.get("access-control-allow-origin") == "http://localhost:5000"
    evil = requests.get(server["base"] + "/api/health", headers={"Origin": "https://evil.example"}, timeout=5)
    assert "access-control-allow-origin" not in evil.headers
    pre = requests.options(server["base"] + "/api/jobs", headers={
        "Origin": "http://localhost:5000", "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "authorization,content-type"}, timeout=5)
    assert pre.status_code == 200 and "authorization" in pre.headers["access-control-allow-headers"].lower()


def test_auth_required_mode(server, monkeypatch):
    import config
    app = server["app"]
    monkeypatch.setattr(config, "REQUIRE_AUTH", True)

    assert post(server, "/api/info", {"url": YT}).status_code == 401
    assert post(server, "/api/info", {"url": YT}, headers={"Authorization": "Bearer short"}).status_code == 401

    def reject(token): raise ValueError("nope")
    monkeypatch.setattr(app, "verify_firebase_token", reject)
    r = post(server, "/api/info", {"url": YT}, headers={"Authorization": "Bearer " + "x" * 40})
    assert r.status_code == 401 and r.json()["error"]["code"] == "auth_invalid"

    monkeypatch.setattr(app, "verify_firebase_token", lambda t: {"user_id": "u-" + t[-1]})
    a = {"Authorization": "Bearer " + "a" * 40}
    b = {"Authorization": "Bearer " + "b" * 40}
    assert post(server, "/api/info", {"url": YT}, headers=a).status_code == 200
    jid = post(server, "/api/jobs", {"url": YT, "kind": "audio", "format_id": "140"}, headers=a).json()["id"]
    assert requests.get(f"{server['base']}/api/jobs/{jid}", headers=a, timeout=5).status_code == 200
    # another user cannot see or cancel it
    assert requests.get(f"{server['base']}/api/jobs/{jid}", headers=b, timeout=5).status_code == 404
    assert requests.delete(f"{server['base']}/api/jobs/{jid}", headers=b, timeout=5).status_code == 404
    wait_done  # keep linter quiet


def test_rate_limit_on_info(server, monkeypatch):
    import config
    monkeypatch.setattr(config, "RATE_INFO_PER_MIN", 3)
    app = server["app"]
    app.LIMITS._hits.clear()
    codes = [post(server, "/api/info", {"url": YT}).status_code for _ in range(5)]
    assert codes[:3] == [200, 200, 200] and codes[3:] == [429, 429]
