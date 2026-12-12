// Small shared helpers: formatting, URLs, storage, templates.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

export function uid(prefix = "") {
  const bytes = new Uint8Array(9);
  crypto.getRandomValues(bytes);
  return prefix + Array.from(bytes, (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 12);
}

export function debounce(fn, ms = 300) {
  let t;
  const wrapped = (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
  wrapped.flush = (...args) => { clearTimeout(t); fn(...args); };
  return wrapped;
}

// ---- storage (never throws: private windows and blocked storage are normal)
export function lsGet(key, fallback = null) {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch { return fallback; }
}
export function lsSet(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}
export function lsRemove(key) {
  try { localStorage.removeItem(key); } catch { /* ignore */ }
}

// ---- sizes and time
const UNITS = ["B", "KB", "MB", "GB", "TB"];

export function formatBytes(n) {
  if (!Number.isFinite(n) || n < 0) return "";
  if (n === 0) return "0 B";
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), UNITS.length - 1);
  const v = n / 1024 ** i;
  const decimals = i <= 1 ? 0 : i === 2 ? 1 : 2;
  return `${v.toFixed(decimals)} ${UNITS[i]}`;
}

/** "62.3 MB", "~5.8 MB" for estimates, "Unknown" when a site gives no size. */
export function sizeLabel(bytes, estimated = false) {
  if (!bytes) return "Unknown";
  return `${estimated ? "~" : ""}${formatBytes(bytes)}`;
}

export function formatSpeed(bps) {
  return bps > 0 ? `${formatBytes(bps)}/s` : "";
}

export function formatDuration(sec) {
  sec = Math.round(Number(sec) || 0);
  if (sec <= 0) return "";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

export function formatEta(sec) {
  if (sec == null || !Number.isFinite(sec) || sec < 0) return "";
  return sec < 1 ? "0:01" : formatDuration(sec);
}

export function relativeTime(ms) {
  const diff = Date.now() - ms;
  const min = Math.round(diff / 60000);
  if (min < 1) return "Just now";
  if (min < 60) return `${min} min ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr} hr ago`;
  const days = Math.round(hr / 24);
  if (days < 7) return `${days} day${days === 1 ? "" : "s"} ago`;
  return new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export function dayGroup(ms) {
  const d = new Date(ms);
  const today = new Date();
  const startOf = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOf(today) - startOf(d)) / 86400000);
  if (diffDays <= 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 7) return "This week";
  return d.toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

// ---- URLs
export function hostOf(url) {
  try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ""); } catch { return ""; }
}

export function isHttpUrl(value) {
  try {
    const u = new URL(String(value).trim());
    return u.protocol === "http:" || u.protocol === "https:";
  } catch { return false; }
}

export function platformOfUrl(url) {
  const host = hostOf(url);
  const is = (d) => host === d || host.endsWith("." + d);
  if (["youtube.com", "youtu.be", "youtube-nocookie.com"].some(is)) return "youtube";
  if (["instagram.com", "instagr.am"].some(is)) return "instagram";
  return host ? "other" : "";
}

/** Every http(s) link found in a block of text, de-duplicated, in order. */
export function extractUrls(text) {
  const found = String(text || "").match(/https?:\/\/[^\s<>"']+/gi) || [];
  const seen = new Set();
  return found
    .map((u) => u.replace(/[),.;]+$/, ""))
    .filter((u) => isHttpUrl(u) && !seen.has(u) && seen.add(u));
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.cssText = "position:fixed;opacity:0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { /* ignore */ }
    ta.remove();
    return ok;
  }
}

// ---- filename templates (preview only; the server applies the real one)
const PREVIEW_TOKENS = [
  ["%(title).150s", "Coastal Drive at Golden Hour"],
  ["%(title).200s", "Coastal Drive at Golden Hour"],
  ["%(title)s", "Coastal Drive at Golden Hour"],
  ["%(id)s", "dQw4stub01"],
  ["%(height)sp", "1080p"],
  ["%(height)s", "1080"],
  ["%(fps)s", "30"],
  ["%(abr)skbps", "129kbps"],
  ["%(abr)s", "129"],
  ["%(uploader)s", "Northbound Films"],
  ["%(channel)s", "Northbound Films"],
  ["%(upload_date)s", "20261114"],
  ["%(duration_string)s", "3:32"],
  ["%(resolution)s", "1920x1080"],
  ["%(extractor)s", "youtube"],
  ["%(playlist_index)s", "1"],
];

export function previewFilename(template, isAudio) {
  let out = String(template || "");
  for (const [token, sample] of PREVIEW_TOKENS) out = out.split(token).join(sample);
  out = out.replace(/%\(ext\)s/g, isAudio ? "m4a" : "mp4");
  out = out.replace(/%\([^)]*\)[#0-9.+ -]*[a-zA-Z]/g, "");
  return out.replace(/\s{2,}/g, " ").trim();
}

export const FILENAME_PRESETS = {
  video: [
    { value: "%(title).150s [%(height)sp].%(ext)s", label: "Title and quality" },
    { value: "%(title).150s.%(ext)s", label: "Title only" },
    { value: "%(title).120s [%(id)s].%(ext)s", label: "Title and video ID" },
    { value: "%(uploader)s - %(title).120s.%(ext)s", label: "Channel and title" },
  ],
  audio: [
    { value: "%(title).150s [%(abr)skbps].%(ext)s", label: "Title and bitrate" },
    { value: "%(title).150s.%(ext)s", label: "Title only" },
    { value: "%(uploader)s - %(title).120s.%(ext)s", label: "Artist and title" },
  ],
};
