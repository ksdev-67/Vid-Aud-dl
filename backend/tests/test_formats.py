import conftest  # noqa: F401  (sets sys.path)

import yt_dlp
from formats import (
    build_info, display_title, platform_of, safe_template, stream_size, DEFAULT_VIDEO_TEMPLATE,
)


def yt_info():
    return build_info(yt_dlp._youtube("https://www.youtube.com/watch?v=abc"), "https://www.youtube.com/watch?v=abc")


def by_label(options, label, ext):
    return next(o for o in options if o["label"] == label and o["ext"] == ext)


def test_platform_detection():
    assert platform_of("Youtube", "") == "youtube"
    assert platform_of(None, "https://youtu.be/xyz") == "youtube"
    assert platform_of(None, "https://www.instagram.com/reel/abc/") == "instagram"
    assert platform_of(None, "https://notyoutube.com/watch") == "other"
    assert platform_of("Generic", "https://example.com/v") == "other"


def test_video_only_is_paired_with_compatible_audio_and_sizes_add_up():
    info = yt_info()
    mp4 = by_label(info["video"], "1080p", "mp4")
    assert mp4["format_id"] == "137"
    assert mp4["audio_format_id"] == "140"  # m4a goes with mp4
    assert mp4["video_size"] == 62_914_560
    assert mp4["audio_size"] == 3_437_568
    assert mp4["total_size"] == 62_914_560 + 3_437_568
    assert mp4["estimated"] is False
    assert mp4["has_audio"] is True

    webm = by_label(info["video"], "1080p", "webm")
    assert webm["audio_format_id"] == "251"  # opus goes with webm
    assert webm["total_size"] == 41_943_040 + 3_670_016


def test_missing_size_is_estimated_from_bitrate_and_duration():
    info = yt_info()
    low = by_label(info["video"], "240p", "mp4")
    assert low["estimated"] is True
    assert low["video_size"] == int(220 * 125 * 212)
    assert low["total_size"] == low["video_size"] + 3_437_568


def test_progressive_stream_has_no_separate_audio_part():
    info = yt_info()
    p360 = by_label(info["video"], "360p", "mp4")
    assert p360["format_id"] == "18"  # finished file beats a merge
    assert p360["audio_format_id"] is None
    assert p360["audio_size"] is None
    assert p360["video_size"] == p360["total_size"] == 13_000_000
    assert p360["has_audio"] is True


def test_storyboards_are_skipped_and_order_is_high_to_low():
    info = yt_info()
    assert all(o["format_id"] != "sb0" for o in info["video"])
    heights = [o["height"] for o in info["video"]]
    assert heights == sorted(heights, reverse=True)
    assert info["video"][0]["label"] == "1080p" and info["video"][0]["ext"] == "mp4"


def test_audio_and_mp3_options():
    info = yt_info()
    abrs = [a["abr"] for a in info["audio"]]
    assert abrs == sorted(abrs, reverse=True)
    assert {a["ext"] for a in info["audio"]} == {"m4a", "webm"}
    assert all(a["size"] for a in info["audio"])
    mp3 = {m["bitrate"]: m for m in info["mp3"]}
    assert mp3[320]["size"] == 212 * 320 * 125
    assert all(m["estimated"] for m in mp3.values())
    assert info["best_audio"]["format_id"] == "251"


def test_subtitles_manual_first_then_auto():
    subs = yt_info()["subtitles"]
    assert [s["auto"] for s in subs] == [False, False, True, True]
    assert subs[0]["lang"] == "en" and subs[0]["name"] == "English"


def test_instagram_progressive_sizes_are_estimates():
    raw = yt_dlp._instagram("https://www.instagram.com/reel/abc/")
    info = build_info(raw, raw["webpage_url"])
    assert info["platform"] == "instagram"
    top = info["video"][0]
    assert top["estimated"] and top["video_size"] == int(2200 * 125 * 14)
    assert top["audio_size"] is None
    assert info["audio"] == []


def test_generic_site_labels_by_height():
    raw = yt_dlp._other("https://example.com/watch/1")
    info = build_info(raw, raw["webpage_url"])
    assert [o["label"] for o in info["video"]] == ["720p", "360p"]


def test_index_like_format_ids_are_not_shown_as_names():
    from formats import _label_for_video
    for fid in ("0", "3", "1-0", "2-1", "4_2", "5.0"):
        assert _label_for_video({"format_id": fid}) == "Original"
    # real names still win
    assert _label_for_video({"format_id": "hls-720"}) == "hls-720"
    assert _label_for_video({"format_id": "1-0", "height": 480}) == "480p"


def test_direct_file_without_codec_information_is_a_video():
    # yt-dlp reports a plain .mp4 link with no vcodec/acodec keys at all
    from formats import build_video_options, stream_kind
    fmt = {"format_id": "0", "url": "https://example.com/clip.mp4", "ext": "mp4"}
    assert stream_kind(fmt) == "video"
    assert stream_kind({**fmt, "vcodec": None, "acodec": None}) == "video"
    assert stream_kind({"format_id": "1", "url": "https://example.com/a.mp3", "ext": "mp3"}) == "audio"
    assert stream_kind({**fmt, "vcodec": "none", "acodec": "none"}) is None
    opts = build_video_options({"formats": [fmt], "duration": None})
    assert len(opts) == 1 and opts[0]["label"] == "Original" and opts[0]["ext"] == "mp4" and opts[0]["has_audio"]


def test_playlist_entries():
    raw = yt_dlp._playlist("https://www.youtube.com/playlist?list=PLx")
    info = build_info(raw, "https://www.youtube.com/playlist?list=PLx")
    assert info["is_playlist"] and info["playlist_count"] == 5
    assert info["entries"][0]["url"].startswith("https://www.youtube.com/watch?v=")
    assert info["entries"][0]["use_index"] is False
    assert info["video"] == []


def test_nested_entries_carry_their_own_options():
    raw = yt_dlp._info_for("https://www.instagram.com/p/carousel/")
    info = build_info(raw, "https://www.instagram.com/p/carousel/")
    assert info["entries"][1]["use_index"] is True
    assert info["entries"][1]["info"]["video"][0]["label"].endswith("p")


def test_stream_size_priorities():
    assert stream_size({"filesize": 10, "filesize_approx": 20}, 100) == (10, False)
    assert stream_size({"filesize_approx": 20}, 100) == (20, True)
    assert stream_size({"tbr": 8}, 10) == (10_000, True)
    assert stream_size({"vbr": 4, "abr": 4}, 10) == (10_000, True)
    assert stream_size({}, 10) == (None, False)


def test_safe_template_blocks_paths_and_unknown_fields():
    assert safe_template("", "video") == DEFAULT_VIDEO_TEMPLATE
    assert safe_template("%(title)s.%(ext)s") == "%(title)s.%(ext)s"
    out = safe_template("../../etc/%(title)s/%(uploader)s")
    assert "/" not in out and ".." not in out.replace("...", "") or out.count("/") == 0
    assert out.endswith(".%(ext)s")
    assert "%(__class__)" not in safe_template("%(__class__)s %(title)s")
    assert "%(filepath)" not in safe_template("%(filepath)s %(title)s")
    assert safe_template("100% %(title)s").startswith("100%% ")
    assert safe_template("no tokens here") == DEFAULT_VIDEO_TEMPLATE
    assert safe_template("%(title).50s [%(height)sp]").startswith("%(title).50s [%(height)sp]")


IG = {"extractor_key": "Instagram", "webpage_url": "https://www.instagram.com/reel/abc/", "id": "C9xStub"}


def test_instagram_title_uses_the_caption_not_video_by_user():
    got = display_title({**IG, "title": "Video by hill.country.lk",
                         "description": "Sunrise from the hills\n\nmore words here #lk #sunrise"})
    assert got == "Sunrise from the hills"
    assert display_title({**IG, "title": "C9xStub", "description": "Tea estate at dawn #travel"}) == "Tea estate at dawn"
    page = display_title({**IG, "title": 'hill on Instagram: "Golden hour at the estate"'})
    assert page == "Golden hour at the estate"


def test_instagram_title_long_caption_is_cut_at_a_word():
    caption = "A very long caption " * 12
    shown = display_title({**IG, "title": "Video by x", "description": caption})
    assert shown.endswith("\u2026") and len(shown) <= 101 and "  " not in shown
    assert not display_title({**IG, "title": "Video by x", "description": caption}, for_file=True).endswith("\u2026")


def test_instagram_title_fallbacks_and_real_titles_are_kept():
    assert display_title({**IG, "title": "Video by hill"}) == "Video by hill"
    assert display_title({**IG, "title": "", "uploader": "hill"}) == "Instagram post by hill"
    assert display_title({**IG, "title": "Instagram"}) == "Instagram post"
    assert display_title({**IG, "title": "Sunrise reel from the hills"}) == "Sunrise reel from the hills"
    # other sites are never touched
    assert display_title({"title": "Video by someone", "extractor_key": "Youtube", "description": "x"}) == "Video by someone"
    assert display_title({"title": "", "extractor_key": "Generic"}) == "Untitled"


def test_instagram_carousel_items_share_the_post_caption():
    parent = {**IG, "description": "Weekend trip\n#friends"}
    raw = {"_type": "playlist", "title": "Post by hill", "description": "Weekend trip\n#friends",
           "extractor_key": "Instagram", "webpage_url": IG["webpage_url"],
           "entries": [{"id": "1", "title": "Video 1", "extractor_key": "Instagram"},
                       {"id": "2", "title": "Video 2", "extractor_key": "Instagram"}]}
    out = build_info(raw, IG["webpage_url"])
    assert out["title"] == "Weekend trip"
    assert [e["title"] for e in out["entries"]] == ["Weekend trip (1)", "Weekend trip (2)"]
    assert parent  # sample reused above
