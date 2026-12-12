// "Get the app": the Windows installer (and the Android app, once it exists).
// The apps carry their own downloader, so they need no server. The website itself
// cannot download from YouTube and similar sites, which is why the apps exist.
import { GITHUB_REPO } from "./config.js";
import { icon } from "./icons.js";
import { esc, formatBytes } from "./utils.js";

const RELEASES = `https://github.com/${GITHUB_REPO}/releases/latest`;

async function latestWindowsInstaller() {
  const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, {
    headers: { Accept: "application/vnd.github+json" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const rel = await res.json();
  const asset = (rel.assets || []).find((a) => /setup\.exe$/i.test(a.name)) || (rel.assets || []).find((a) => /\.exe$/i.test(a.name));
  if (!asset) throw new Error("no installer");
  return { url: asset.browser_download_url, name: asset.name, size: asset.size, version: String(rel.tag_name || "").replace(/^v/, "") };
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

      <section class="get-card is-soon" aria-labelledby="get-and">
        <div class="get-top">
          <span class="get-ic">${icon("phone", { size: 22 })}</span>
          <div><h2 id="get-and">VidAud for Android</h2><p>Coming next</p></div>
        </div>
        <p class="get-soon">The Android app is being built the same way: it carries its own downloader and works without a server. This page will show the download here when it is ready.</p>
        <button type="button" class="btn btn-ghost" disabled>Not available yet</button>
      </section>
    </div>

    <p class="get-why">${icon("info", { size: 16 })}<span>Why an app? A website is not allowed to read YouTube or Instagram pages, and it cannot run the tools that merge video and audio. The apps can, because they run on your own device.</span></p>`;

  let alive = true;
  latestWindowsInstaller().then((r) => {
    if (!alive) return;
    root.querySelector("[data-win-link]").href = r.url;
    root.querySelector("[data-win-label]").textContent = `Download for Windows (${formatBytes(r.size)})`;
    root.querySelector("[data-win-meta]").textContent = `Version ${r.version} · Windows 10 and 11, 64-bit`;
  }).catch(() => { /* keep the plain link to the releases page */ });

  return () => { alive = false; };
}
