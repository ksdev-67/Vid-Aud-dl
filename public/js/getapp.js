// "Get the app": the Windows installer and the Android app (both come from the newest release).
// The apps carry their own downloader, so they need no server. The website itself
// cannot download from YouTube and similar sites, which is why the apps exist.
import { DOWNLOADS_REPO, GITHUB_REPO } from "./config.js";
import { icon } from "./icons.js";
import { esc, formatBytes } from "./utils.js";

const RELEASES = `https://github.com/${DOWNLOADS_REPO}/releases/latest`;

async function releaseOf(repo) {
  const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
    headers: { Accept: "application/vnd.github+json" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const rel = await res.json();
  const assets = rel.assets || [];
  const pick = (a) => ({ url: a.browser_download_url, name: a.name, size: a.size });
  const exe = assets.find((a) => /setup\.exe$/i.test(a.name)) || assets.find((a) => /\.exe$/i.test(a.name));
  const apk = assets.find((a) => /\.apk$/i.test(a.name));
  return { version: String(rel.tag_name || "").replace(/^v/, ""), windows: exe && pick(exe), android: apk && pick(apk) };
}

// The downloads repository first; the main repository still holds older releases.
async function latestRelease() {
  let last;
  for (const repo of [DOWNLOADS_REPO, GITHUB_REPO]) {
    try {
      const r = await releaseOf(repo);
      if (r.windows || r.android) return r;
    } catch (e) { last = e; }
  }
  throw last || new Error("no release");
}

export function mountGetApp(root) {
  root.innerHTML = `
    <header class="page-head">
      <span class="page-badge">${icon("download", { size: 22 })}</span>
      <div class="page-titles"><h1>Get the app</h1><p>The apps download on your own device. There is no server to set up.</p></div>
    </header>

    <div class="get-grid">
      <section class="get-card" aria-labelledby="get-win">
        <div class="get-top">
          <span class="get-ic">${icon("monitor", { size: 22 })}</span>
          <div><h2 id="get-win">VidAud for Windows</h2><p data-win-meta>Windows 10 and 11, 64-bit</p></div>
        </div>
        <ul class="get-list">
          <li>${icon("check", { size: 16 })}Fetches titles, thumbnails and sizes on your PC</li>
          <li>${icon("check", { size: 16 })}Saves files straight into your Downloads folder</li>
          <li>${icon("check", { size: 16 })}Includes yt-dlp, FFmpeg and everything else it needs</li>
          <li>${icon("check", { size: 16 })}Keeps yt-dlp up to date when you are online</li>
        </ul>
        <a class="btn btn-primary" data-win-link href="${esc(RELEASES)}" target="_blank" rel="noopener">${icon("download", { size: 18 })}<span data-win-label>Download for Windows</span></a>
        <p class="get-note">Windows may say "Windows protected your PC" because the installer is not signed yet. Choose <b>More info</b>, then <b>Run anyway</b>.</p>
      </section>

      <section class="get-card" aria-labelledby="get-and" data-android-card>
        <div class="get-top">
          <span class="get-ic">${icon("phone", { size: 22 })}</span>
          <div><h2 id="get-and">VidAud for Android</h2><p data-and-meta>Android 10 and newer</p></div>
        </div>
        <ul class="get-list">
          <li>${icon("check", { size: 16 })}Fetches titles, thumbnails and sizes on your phone</li>
          <li>${icon("check", { size: 16 })}Saves videos to Movies and audio to Music</li>
          <li>${icon("check", { size: 16 })}Share a link from YouTube or Instagram straight to VidAud</li>
          <li>${icon("check", { size: 16 })}Keeps yt-dlp up to date when you are online</li>
        </ul>
        <a class="btn btn-primary" data-and-link href="${esc(RELEASES)}" target="_blank" rel="noopener">${icon("download", { size: 18 })}<span data-and-label>Download for Android</span></a>
        <p class="get-note">Open the downloaded file to install it. If your phone asks, allow installs from your browser. Play Protect may warn that the app is new: choose <b>Install anyway</b>.</p>
      </section>
    </div>

    <p class="get-why">${icon("info", { size: 16 })}<span>Why an app? A website is not allowed to read YouTube or Instagram pages, and it cannot run the tools that merge video and audio. The apps can, because they run on your own device.</span></p>`;

  // On a phone, the Android card comes first.
  if (/Android/i.test(navigator.userAgent)) root.querySelector("[data-android-card]").style.order = "-1";

  let alive = true;
  latestRelease().then((r) => {
    if (!alive) return;
    if (r.windows) {
      root.querySelector("[data-win-link]").href = r.windows.url;
      root.querySelector("[data-win-label]").textContent = `Download for Windows (${formatBytes(r.windows.size)})`;
      root.querySelector("[data-win-meta]").textContent = `Version ${r.version} · Windows 10 and 11, 64-bit`;
    }
    if (r.android) {
      root.querySelector("[data-and-link]").href = r.android.url;
      root.querySelector("[data-and-label]").textContent = `Download for Android (${formatBytes(r.android.size)})`;
      root.querySelector("[data-and-meta]").textContent = `Version ${r.version} · Android 10 and newer`;
    }
  }).catch(() => { /* keep the plain links to the releases page */ });

  return () => { alive = false; };
}
