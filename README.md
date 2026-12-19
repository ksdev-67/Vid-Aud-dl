# VidAud

Download videos and audio from YouTube, Instagram and over a thousand other sites. VidAud shows the title, thumbnail and the **video size and audio size** of every quality before anything downloads.

By KS. Developer and owner: Kaviru Sadil.

```
public/    the web app / PWA (static files, no build step) -> vidaud-dl.pages.dev
website/   the official website (built from website-src/)  -> vidaud.pages.dev
backend/   the download server (Python, yt-dlp, ffmpeg)    -> any Docker host
dev/       a demo server with fake data, for trying the UI without yt-dlp
```

The website is one set of files that runs as a website, an installable phone/PC app (PWA), and can be wrapped as an Android APK or desktop app. Firebase **anonymous sign-in** gives every visitor a private account without a password, and **Firestore** keeps their history and settings.

## Why the backend isn't on Cloudflare Workers

yt-dlp needs a real operating system: ffmpeg to merge video and audio and make MP3s, a JavaScript runtime (Deno) for YouTube's challenges, and a process that can run for minutes. Cloudflare Workers on the free plan allow 10 ms of CPU per request, 128 MB of memory and no system programs, so yt-dlp cannot run there. The backend is therefore a small Python web server in a Docker image, which any free container host can run. Cloudflare can still sit in front of it as a proxy or custom domain.

## Setup in four steps

### 1. Put the backend online

The `backend/` folder is a ready Docker app (Starlette + yt-dlp + ffmpeg + Deno). Any host that runs a Docker image works. Render's own docs say a free service needs no payment method, but some accounts are asked for a card anyway. If yours is, use "Server inside the PC" below instead. The Render steps:

1. Put the contents of `backend/` in a GitHub repository (so `Dockerfile` is at the top), or put the whole project in one and set **Root Directory** to `backend` on Render.
2. On render.com choose **New → Web Service**, connect the repository, set **Language** to **Docker** and **Instance Type** to **Free**.
3. Under **Environment Variables** add `SECRET_KEY` (any long random text) and `MAX_CONCURRENT_JOBS` = `1` (the free plan has only 512 MB of memory). Set **Health Check Path** to `/api/health`.
4. Create the service. When the build finishes, open `https://<service-name>.onrender.com/api/health`; you should see `"ok": true`.

The free plan sleeps after about 15 minutes without traffic and takes about a minute to wake, and it is slow (0.1 CPU). Hugging Face Spaces now asks for a PRO subscription for Docker Spaces, so it is no longer a free option. Free tiers and their limits change, so check the current terms. Also check your host's rules about video downloaders before you deploy.

Environment variables are listed in `backend/README.md`. The defaults suit this project (Firebase project `ks-anymouse`, allowed site `vidaud.web.app`).

**Expect YouTube to block some cloud servers.** YouTube often refuses traffic from data-centre IP addresses. If fetching a video says "Sign in to confirm you're not a bot", give the server a `cookies.txt` from a throw-away Google account (`YTDLP_COOKIES`) or route it through a proxy (`YTDLP_PROXY`). See `backend/README.md`. Instagram usually needs cookies from a signed-in account for anything private.

### 2. Tell the website where the server is

Either edit `DEFAULT_API_BASE` in `public/js/config.js` to your server address, or leave it and type the address in the app under **Settings → Server** (the **Test** button checks it and reports ffmpeg, the JavaScript runtime and cookies).

### 3. Set up Firebase (project `ks-anymouse`)

In the [Firebase console](https://console.firebase.google.com/):

1. **Build → Authentication → Sign-in method → Anonymous → Enable.**
2. **Build → Firestore Database → Create database** (any region).
3. Add your site to **Authentication → Settings → Authorized domains** if you use another address (`vidaud.web.app` is added for you). For the Cloudflare Pages web app, add `vidaud-dl.pages.dev`.

Until Anonymous sign-in is enabled, the server (which requires sign-in by default) rejects requests, and the app shows a message saying what to switch on. If Firestore is missing, history is kept in the browser instead, and **Settings → Account** says why. For a quick test you can run the server with `REQUIRE_AUTH=0`.

### 4. Deploy the website

```bash
npm install -g firebase-tools
firebase login
firebase hosting:sites:create vidaud      # only if the "vidaud" site doesn't exist yet
firebase deploy --only hosting:vidaud
```

**Or put it on Cloudflare Pages** (free, no command line, redeploys on every push). In the Cloudflare dashboard open **Workers & Pages → Create → Pages → Connect to Git**, pick this repository, and use:

| Setting | Value |
|---|---|
| Project name | `vidaud-dl` (gives `vidaud-dl.pages.dev`) |
| Production branch | `main` |
| Framework preset | None |
| Build command | *(leave empty)* |
| Build output directory | `public` |

Then add `vidaud-dl.pages.dev` to Firebase **Authorized domains** (step 3). The web app is plain files, so there is nothing to build.

**The official website** is a second Cloudflare Pages project in the same repository: project name `vidaud` (gives `vidaud.pages.dev`), build command empty, build output directory `website`. Its pages are written in `website-src/pages/` and built with `python3 scripts/build_website.py`; commit the result in `website/`. The addresses of the site and the web app are the two lines at the top of that script.

**Firestore rules.** `firestore.rules` lets each person read and write only their own data. If `ks-anymouse` has no other rules, publish it as it is (`firebase deploy --only firestore:rules`). If the project already has rules, **do not deploy this file, because it replaces them**. Paste the two `match /users/...` blocks from it into your existing rules, inside `match /databases/{database}/documents { ... }`, and leave out the final `match /{document=**}` block.

## Phone and PC apps

- **Install from the browser.** Once the site is on HTTPS, VidAud shows an install bar (and **Settings → About → Install**). On iPhone and iPad it explains Share → Add to Home Screen instead, because Safari has no install prompt. The install bar needs `mainimg.png` in place (see below), because browsers refuse to offer installation without a valid app icon.
- **Windows app.** A real installer that carries its own downloader (see *Windows app* below). Needs no server.
- **Android APK.** Not built yet (see *Android* below).

## Your images

Both are in `public/`:

| File | Used for |
| --- | --- |
| `mainimg.png` (and `icon-192.png`) | The VidAud icon: browser tab, installed app icon, Settings → About. The Windows installer and app icons in `src-tauri/icons/` are made from the same artwork. |
| `ks.png` | The "By KS" mark in the side menu and About page. |

The interface itself shows the **Vid**Aud text wordmark, as designed.

## What's new in 1.1

- **Any site** (`#/generic`). Paste any page that has a video tag, or a link ending in `.mp4` or `.m3u8`. The result is a table of Ext, Type, Resolution, Codec and Size. Pages with several videos list them all, with **Download All**; an entry with nothing playable says so and is skipped. Reach it from the side menu on a PC, or from the *Popular sites | Any site* switch on **Others** on a phone. Most pages do not state a file size, so those rows say **Unknown** instead of guessing.
- **Drop a URL file** on YouTube, Instagram and Others. Drop (or pick) one `.txt`, `.csv`, `.xml` or `.md` file, or drag links onto the page, and every URL in it is loaded as a batch (up to 100 links, 1 MB).
- **Schedule** a download from the single-video screen. Pick a quick time or an exact one, up to 14 days ahead. Scheduled items wait under **Queue → Scheduled** with *Start now* and *Remove*.
  - **A scheduled download only starts while VidAud is open** (a browser tab, the installed app or the PC app). If VidAud was closed at that time, the item shows as *Missed* and waits for you. The page asks before you close it while something is scheduled.
- **Download button feedback.** The button shows *pending*, then *added* or *failed* according to what the server actually answered, ignores double clicks, and the Queue badge counts with a small roll animation.
- **Required components** in **Settings → Server**: yt-dlp and FFmpeg are checked on the server you connected to, with a copy button for the install command (`winget install Gyan.FFmpeg` on Windows).

## Windows app (no server)

The Windows app carries its own downloader, so nothing has to be hosted. It is the same web app, shown in a window, with a small server (Python, yt-dlp, FFmpeg and Deno) installed next to it.

- It listens on `127.0.0.1` only, on a random port, and the window sends a private key (new on every launch) with each request. A web page in a browser cannot use it.
- Finished files are saved straight into `Downloads\VidAud`. The Queue shows **Show in folder**.
- History and settings stay on the PC. There is no sign-in and no Firebase in the app.
- yt-dlp updates itself in the background when the PC is online (checked every 12 hours, used on the next start), because sites change often.
- The server writes `downloader.log` into the app's data folder (`%LOCALAPPDATA%\app.ksdev.vidaud\downloader`); open it if downloads fail.

### Building it on GitHub

`.github/workflows/windows.yml` does everything on a Windows machine:

1. `scripts/build-server-bundle.ps1` downloads a private Python, installs the server packages, FFmpeg and Deno into `src-tauri/server`.
2. `scripts/smoke_test.py` starts that downloader and really uses it: reads a video link, downloads it, converts it to MP3, and checks that requests without the key are refused.
3. The Windows app shell is built and packed into the installer (`VidAud_<version>_x64-setup.exe`).
4. The installer is installed silently, and the installed copy is tested again, including starting the real app and making sure the downloader stops when the app closes.

To get just an installer to try: **Actions → Windows app → Run workflow**, then open the finished run and download *VidAud-windows-installer*.

To publish both apps for the website's **Get the app** page, use the single **Release VidAud** workflow (next section).

The installer is not code-signed yet, so Windows shows "Windows protected your PC": choose **More info**, then **Run anyway**. The installer is one step: it shows a dark VidAud header and a progress bar, then opens the app. While the downloader starts, a small VidAud start-up window is shown, and the main window appears when it is ready.

`.github/workflows/website.yml` publishes `public/` to Firebase Hosting. Add the repository secret `FIREBASE_SERVICE_ACCOUNT` once, then run it from the Actions tab.

## Android app (no server)

The Android app is the same web app inside a WebView, with the downloader running inside the app (Python through Chaquopy, yt-dlp, FFmpeg and QuickJS). Nothing is hosted.

- The phone layout is always used: a bottom tab bar, no side menu.
- Files are saved to **Movies/VidAud** and **Music/VidAud** through MediaStore, so they show up in Gallery and music apps. **View** opens the file itself.
- Sharing a link from YouTube or Instagram to VidAud opens it on the right page.
- A notification (*Downloading N files*, with a Stop button) shows only while downloads are running. Nothing is shown while the app is idle or closed.
- A scheduled download shows *VidAud: a scheduled download is ready* at its time, only if the app is not open. Tap it to open VidAud, which then starts the download. Scheduled items still start from the page, so nothing downloads while the app is fully closed.
- The server starts as soon as the app opens (warm-up, cached extractors, IPv4 first, 10 second network timeout), and a slow site shows a *Still reading…* hint with a way to cancel.
- Two versions are built: `arm64-v8a` (every current phone, the release APK) and `x86_64` (the test build for the emulator).

### Building it on GitHub

`.github/workflows/android.yml` runs on every push that touches `android/` or `backend/`:

1. **Build FFmpeg and QuickJS** (`scripts/build-android-native.sh`, cached): FFmpeg 7.1 built as LGPL (no GPL or non-free parts) with LAME for MP3, and QuickJS-ng for YouTube's JavaScript.
2. **Build the APK** with Gradle (release for arm64, debug for x86_64).
3. **Test on an emulator**: the app is started, a link is read, a file is downloaded, MP3 conversion and the JavaScript runtime are checked, then the notification and schedule behaviour. Screenshots and logs are pushed to the `ci-logs` branch.
4. The release job is manual only.

The APK is signed with `android/vidaud-dev.keystore`. To use your own key, add the repository secrets `VIDAUD_KEYSTORE` (base64 of the keystore file), `VIDAUD_KEYSTORE_PASSWORD`, `VIDAUD_KEY_ALIAS` and `VIDAUD_KEY_PASSWORD`. Updates only install over an earlier APK if both were signed with the same key.

**YouTube on Android** depends on QuickJS solving YouTube's challenge. It is tested for startup only; YouTube blocks data-centre addresses, so a real phone is the only true test. Instagram, other sites and direct video links do not need it.

## Releasing both apps

**Actions → Release VidAud → Run workflow** (on a phone, open the page in your browser's *Desktop site* mode). Type the tag, for example `v1.2.0`, and run it. It builds the Windows installer and the Android APK in parallel, then publishes one release with both files.

The files always have the same names, so these links always give the newest version:

- `https://github.com/ksdev-67/Vid-Aud-dl_Downloads/releases/latest/download/VidAud-setup.exe`
- `https://github.com/ksdev-67/Vid-Aud-dl_Downloads/releases/latest/download/VidAud.apk`

**One-time setup for the downloads repository** (`ksdev-67/Vid-Aud-dl_Downloads`, public, with a README so it is not empty):

1. GitHub → your profile picture → Settings → Developer settings → Personal access tokens → *Fine-grained tokens* → Generate new token. Repository access: *Only select repositories* → `Vid-Aud-dl_Downloads`. Permissions → Repository permissions → *Contents: Read and write*.
2. In `Vid-Aud-dl` → Settings → Secrets and variables → Actions → New repository secret. Name `DOWNLOADS_TOKEN`, value the token.

Without that secret, the same workflow publishes the release on this repository instead. The website's **Get the app** page reads the newest release from the downloads repository first and from this repository second.

## Third-party software

VidAud uses and ships: **yt-dlp** (Unlicense), **FFmpeg** (a separate program the app starts; Android: LGPL build without GPL or non-free parts, configuration in `scripts/build-android-native.sh`; Windows: the GPL build from yt-dlp/FFmpeg-Builds, whose source is at ffmpeg.org and github.com/yt-dlp/FFmpeg-Builds), **LAME** (LGPL, MP3 encoding on Android), **QuickJS-ng** (MIT), **Deno** (MIT, Windows), **Python** (PSF), **Chaquopy** (MIT, Android) and **Tauri** (MIT or Apache-2.0, Windows). Their licences allow this use.

## Try it without yt-dlp

```bash
python3 dev/run_demo_backend.py            # the real API, with fake video data, on :7860
python3 -m http.server 5000 -d public      # the website on :5000
```

Open http://127.0.0.1:5000, go to **Settings → Server** and enter `http://127.0.0.1:7860`.

## Tests

```bash
cd backend && pip install pytest && python3 -m pytest -q    # 89 tests, no network or yt-dlp needed
```

## Design notes

- **White means video, blue means audio.** The same two colours run through the size bars, the progress bars and the totals, so a glance tells you what a download is made of.
- **Quality list, not a card grid.** Each quality is one ruled row with its video size, audio size and total, scaled against the largest option.
- **Buttons never turn blue.** Primary buttons are white (ink in the light theme), focus rings are neutral, tap highlight and text selection are neutralised, and presses are a small scale-down.
- Sizes shown with `~` are estimates the site did not state exactly.

## Responsible use

Only download content you own or have permission to save. VidAud is an independent tool and is not affiliated with YouTube, Instagram or any other site.
