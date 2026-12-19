---
title: VidAud Server
emoji: ⬇️
colorFrom: blue
colorTo: gray
sdk: docker
app_port: 7860
pinned: false
---

# VidAud server

The download API behind VidAud. Python 3.12, Starlette, yt-dlp, ffmpeg and Deno, in one Docker image.

This folder is a complete Docker app. It runs on Render, Cloud Run, a VPS or anywhere else Docker does. (The block above is the configuration for a Hugging Face Space; as of 2026 Hugging Face asks for a PRO subscription for Docker Spaces. It is harmless elsewhere.) To run it yourself:

```bash
docker build -t vidaud-server .
docker run -p 7860:7860 -e REQUIRE_AUTH=0 -e ALLOWED_ORIGINS='*' vidaud-server
curl http://127.0.0.1:7860/api/health
```

`REQUIRE_AUTH=0` is only for trying it out. In production leave it on so only signed-in VidAud users can use your server.

## API

| Method and path | What it does |
| --- | --- |
| `GET /api/health` | Status, versions, and whether ffmpeg, a JavaScript runtime, cookies and a proxy are present. |
| `POST /api/info` `{url, allow_playlist, generic}` | Title, thumbnail, and every video, audio, MP3 and subtitle option with **video size, audio size and total size**. Playlists and carousels come back as `entries`. |
| `POST /api/jobs` | Start a download. Returns `202` and a job id. |
| `GET /api/jobs/{id}` | Progress: percent, speed, ETA, bytes. |
| `GET /api/jobs/{id}/log` | The last log lines of a job. |
| `DELETE /api/jobs/{id}` | Cancel a job and delete its files. |
| `GET /api/files/{id}?t=…` | The finished file. The link is signed and expires. |
| `GET /api/thumb?u=…&s=…` | Signed thumbnail proxy, for sites that block hot-linking. |

`generic: true` (strictly the boolean `true`) forces yt-dlp's Generic extractor, which finds `<video>` tags and `.mp4` / `.m3u8` links on any page. A page with several videos comes back as `entries`, each with its own formats; an entry with no formats has no `info` and cannot be downloaded. Send the same `generic: true` in `POST /api/jobs` for the download. Plain files rarely report a size, so `total_size` is `null` and the app shows *Unknown*.

Sizes marked `estimated` are worked out from the bitrate and duration when a site does not state the exact size.

## Environment variables

| Variable | Default | Meaning |
| --- | --- | --- |
| `REQUIRE_AUTH` | `1` | Require a valid Firebase ID token on every call. |
| `FIREBASE_PROJECT_ID` | `ks-anymouse` | Project that issues the tokens. |
| `ALLOWED_ORIGINS` | `vidaud.web.app`, `vidaud.firebaseapp.com`, `vidaud-dl.pages.dev`, localhost | Comma-separated sites allowed to call the API. Use `*` for an Android or desktop wrapper. |
| `SECRET_KEY` | random per start | Signs file and thumbnail links. Set it if you run more than one instance. |
| `MAX_CONCURRENT_JOBS` | `2` | Downloads running at once on this server. |
| `MAX_ACTIVE_JOBS_PER_USER` | `6` | Queued plus running jobs per person. |
| `MAX_FILESIZE_MB` | `1500` | Largest file a job may produce. |
| `FILE_TTL_MINUTES` | `30` | How long finished files stay available. |
| `MAX_PLAYLIST_ITEMS` | `100` | Playlist entries listed per request. |
| `RATE_INFO_PER_MIN` / `RATE_JOBS_PER_MIN` | `40` / `15` | Per-person request limits. |
| `YTDLP_COOKIES` | none | Full contents of a Netscape `cookies.txt` (set it as a secret). |
| `YTDLP_COOKIES_FILE` | `$DATA_DIR/cookies.txt` | A cookies file on disk instead. |
| `YTDLP_PROXY` | none | For example `http://user:pass@host:port`. |
| `AUTO_UPDATE_YTDLP` | `1` | Update yt-dlp each time the container starts. Sites change often, so leave this on. |

## YouTube and data-centre IP addresses

YouTube regularly refuses requests that come from cloud providers. Symptoms: "Sign in to confirm you're not a bot" or HTTP 403 errors on a server that worked yesterday. Two ways to deal with it:

1. **Cookies.** Export `cookies.txt` from a browser signed in to a throw-away Google account (not your main one) and set it as the `YTDLP_COOKIES` secret. Cookies expire and may need refreshing.
2. **A proxy** on a residential or otherwise trusted IP, set as `YTDLP_PROXY`.

Instagram needs cookies from a signed-in account for private or age-restricted posts, and sometimes for public ones.

## Safety built in

- Every call needs a Firebase sign-in (when `REQUIRE_AUTH=1`), and each person only sees their own jobs.
- Links are checked before the server touches them: http(s) only, and addresses that resolve to private, loopback or link-local networks are refused. The thumbnail proxy re-checks every redirect it follows.
- File names come from a whitelist of safe templates, so a template can't write outside the job folder.
- Per-person rate limits, a size cap, a cap on playlist length, and automatic deletion of finished files.
- The server never stores downloads beyond `FILE_TTL_MINUTES` and wipes its work folder on start.

## Tests

```bash
pip install pytest starlette uvicorn requests google-auth
python3 -m pytest -q
```

The tests start the real server and replace yt-dlp with a small stand-in (`tests/stubs/yt_dlp`), so they need no network. They cover size logic for YouTube, Instagram and generic sites (including multi-video pages and unnamed format ids), the job lifecycle (progress, cancel, expiry), authentication, rate limits, CORS and the URL safety checks.
