// Finds the newest VidAud release. The downloads repository comes first; the main repository
// still holds older releases. Used by the home page (hero buttons) and the Get page.
export const DOWNLOADS_REPO = "ksdev-67/Vid-Aud-dl_Downloads";
export const MAIN_REPO = "ksdev-67/Vid-Aud-dl";
export const RELEASES_URL = `https://github.com/${DOWNLOADS_REPO}/releases`;
export const WEB_APP_URL = "https://vidaud.pages.dev/";

const latestFile = (name) => `https://github.com/${DOWNLOADS_REPO}/releases/latest/download/${name}`;
export const DIRECT = { windows: latestFile("VidAud-setup.exe"), android: latestFile("VidAud.apk") };

export function formatBytes(n) {
  if (!Number.isFinite(n) || n <= 0) return "";
  const mb = n / (1024 * 1024);
  return mb >= 100 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`;
}

async function releaseOf(repo) {
  const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { Accept: "application/vnd.github+json" } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const rel = await res.json();
  const assets = rel.assets || [];
  const pick = (a) => ({ url: a.browser_download_url, name: a.name, size: a.size });
  const exe = assets.find((a) => /setup\.exe$/i.test(a.name)) || assets.find((a) => /\.exe$/i.test(a.name));
  const apk = assets.find((a) => /\.apk$/i.test(a.name));
  return {
    version: String(rel.tag_name || "").replace(/^v/, ""),
    date: rel.published_at ? new Date(rel.published_at) : null,
    page: rel.html_url || RELEASES_URL,
    windows: exe && pick(exe),
    android: apk && pick(apk),
  };
}

let cached;
export function latestRelease() {
  if (!cached) {
    cached = (async () => {
      let last;
      for (const repo of [DOWNLOADS_REPO, MAIN_REPO]) {
        try {
          const r = await releaseOf(repo);
          if (r.windows || r.android) return r;
        } catch (e) { last = e; }
      }
      throw last || new Error("no release");
    })();
    cached.catch(() => { cached = null; });
  }
  return cached;
}

export const platform = () => {
  const ua = navigator.userAgent || "";
  if (/Android/i.test(ua)) return "android";
  if (/Windows/i.test(ua)) return "windows";
  if (/iPhone|iPad|iPod/i.test(ua)) return "ios";
  if (/Mac/i.test(ua)) return "mac";
  return "other";
};
