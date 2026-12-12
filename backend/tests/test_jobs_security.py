import sys
import time
import types

import pytest

import conftest  # noqa: F401

import config
import jobs
import security
from errors import ApiError, friendly_ytdlp_error


# ----------------------------------------------------------- normalize / opts
def req(**kw):
    body = {"kind": "video", "format_id": "137", "audio_format_id": "140", "ext": "mp4"}
    body.update(kw)
    return jobs.normalize_request(body)


def build(r):
    from pathlib import Path
    return jobs.build_download_opts(r, Path("/tmp/x"), logger=None, progress_hook=lambda d: 0, pp_hook=lambda d: 0)


def test_video_merge_selector():
    o = build(req())
    assert o["format"] == "137+140"
    assert o["merge_output_format"] == "mp4"
    assert o["noplaylist"] is True
    assert o["outtmpl"].startswith("/tmp/x/")


def test_generic_flag_defaults_off_and_only_accepts_true():
    assert req()["generic"] is False
    assert req(generic=True)["generic"] is True
    for bad in ("true", 1, "yes", None, {}):
        assert req(generic=bad)["generic"] is False


def test_progressive_video_has_no_merge():
    o = build(req(format_id="18", audio_format_id=None))
    assert o["format"] == "18" and "merge_output_format" not in o


def test_mp3_uses_extract_audio():
    o = build(req(kind="mp3", format_id=None, audio_format_id="251", mp3_bitrate=256, ext="mp3"))
    assert o["format"] == "251"
    pp = o["postprocessors"][0]
    assert pp["key"] == "FFmpegExtractAudio" and pp["preferredquality"] == "256"


def test_bad_bitrate_falls_back():
    assert req(kind="mp3", mp3_bitrate=999)["mp3_bitrate"] == 192


def test_subtitles_only_skips_download():
    r = req(kind="subs", options={"subtitle_langs": [{"lang": "en", "auto": False}, {"lang": "ta", "auto": True}]})
    o = build(r)
    assert o["skip_download"] is True and o["writesubtitles"] and o["writeautomaticsub"]
    assert o["subtitleslangs"] == ["en", "ta"]


def test_subtitles_need_a_language():
    with pytest.raises(ApiError):
        req(options={"subtitle_mode": "embed", "subtitle_langs": []})


def test_embed_options_and_webm_thumbnail_rule():
    on = build(req(options={"embed_thumbnail": True, "embed_metadata": True}))
    keys = [p["key"] for p in on["postprocessors"]]
    assert keys == ["FFmpegMetadata", "FFmpegThumbnailsConvertor", "EmbedThumbnail"]
    webm = build(req(ext="webm", options={"embed_thumbnail": True}))
    assert "postprocessors" not in webm  # webm cannot hold cover art


def test_sponsorblock_categories_are_whitelisted():
    o = build(req(options={"sponsorblock": {"enabled": True, "action": "remove",
                                            "categories": ["sponsor", "evil", "intro"]}}))
    sb = next(p for p in o["postprocessors"] if p["key"] == "SponsorBlock")
    assert sb["categories"] == ["intro", "sponsor"]
    mc = next(p for p in o["postprocessors"] if p["key"] == "ModifyChapters")
    assert mc["remove_sponsor_segments"] == ["intro", "sponsor"]


@pytest.mark.parametrize("bad", [
    {"kind": "rm"}, {"kind": "video", "format_id": "137; rm -rf /"},
    {"kind": "video", "format_id": "a" * 200}, "nope", None,
])
def test_rejects_bad_requests(bad):
    with pytest.raises(ApiError):
        jobs.normalize_request(bad)


def test_template_cannot_escape_job_folder():
    o = build(req(options={"filename_template": "../../../etc/passwd-%(title)s"}))
    from pathlib import Path
    assert Path(o["outtmpl"]).parent == Path("/tmp/x")


# ------------------------------------------------------------------ security
@pytest.mark.parametrize("url", [
    "http://127.0.0.1/x", "http://localhost:8080/", "http://10.0.0.5/a", "http://169.254.169.254/latest/meta-data",
    "http://192.168.1.1/", "http://[::1]/", "file:///etc/passwd", "ftp://example.com/x", "javascript:alert(1)",
    "http://printer.local/", "", "http://[::ffff:127.0.0.1]/",
])
def test_url_guard_blocks_private_targets(url):
    with pytest.raises(ApiError):
        security.validate_public_url(url)


def test_url_guard_allows_public_ip():
    assert security.validate_public_url("https://8.8.8.8/watch") == "https://8.8.8.8/watch"


def test_file_tokens():
    t = security.sign_file_token("abc", 60)
    assert security.verify_file_token("abc", t)
    assert not security.verify_file_token("other", t)
    assert not security.verify_file_token("abc", "0." + t.split(".")[1])
    assert not security.verify_file_token("abc", "garbage")
    expired = security.sign_file_token("abc", -5)
    assert not security.verify_file_token("abc", expired)


def test_thumb_signature():
    u = "https://i.ytimg.com/vi/x/hq.jpg"
    assert security.verify_thumb(u, security.sign_thumb(u))
    assert not security.verify_thumb(u + "?x", security.sign_thumb(u))


def test_rate_limiter():
    rl = security.RateLimiter()
    for _ in range(3):
        rl.check("b", "me", 3, 60)
    with pytest.raises(ApiError) as e:
        rl.check("b", "me", 3, 60)
    assert e.value.status == 429
    rl.check("b", "someone-else", 3, 60)


def test_firebase_token_verification_is_cached(monkeypatch):
    calls = []

    def fake_verify(token, request, audience=None):
        calls.append((token, audience))
        if token == "bad":
            raise ValueError("bad token")
        return {"user_id": "u1", "exp": time.time() + 3600}

    mods = {}
    for name in ("google", "google.auth", "google.auth.transport", "google.auth.transport.requests",
                 "google.oauth2", "google.oauth2.id_token"):
        mods[name] = types.ModuleType(name)
    mods["google.auth.transport.requests"].Request = lambda: object()
    mods["google.oauth2.id_token"].verify_firebase_token = fake_verify
    mods["google.auth"].transport = mods["google.auth.transport"]
    mods["google.auth.transport"].requests = mods["google.auth.transport.requests"]
    mods["google.oauth2"].id_token = mods["google.oauth2.id_token"]
    mods["google"].auth, mods["google"].oauth2 = mods["google.auth"], mods["google.oauth2"]
    for k, v in mods.items():
        monkeypatch.setitem(sys.modules, k, v)
    monkeypatch.setattr(security, "_request", None)
    security._token_cache.clear()

    assert security.verify_firebase_token("good")["user_id"] == "u1"
    assert security.verify_firebase_token("good")["user_id"] == "u1"
    assert len(calls) == 1 and calls[0][1] == config.__dict__.get("X", security.FIREBASE_PROJECT_ID)
    with pytest.raises(ValueError):
        security.verify_firebase_token("bad")


# -------------------------------------------------------------------- errors
@pytest.mark.parametrize("raw,code,status", [
    ("ERROR: [youtube] x: Sign in to confirm you're not a bot", "bot_check", 503),
    ("ERROR: Private video. Sign in if you've been granted access", "private", 403),
    ("ERROR: Unsupported URL: http://x", "unsupported", 400),
    ("ERROR: [Instagram] x: Instagram sent an empty media response", "login_required", 403),
    ("ERROR: Requested format is not available", "format_unavailable", 409),
    ("ERROR: HTTP Error 429: Too Many Requests", "rate_limited", 429),
    ("ERROR: something odd happened", "extract_failed", 502),
])
def test_friendly_errors(raw, code, status):
    s, c, m = friendly_ytdlp_error(raw)
    assert (c, s) == (code, status) and m
