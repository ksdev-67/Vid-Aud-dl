// Client for the VidAud backend.
import { DEFAULT_API_BASE } from "./config.js";
import { settings } from "./state.js";
import { cloud, getToken } from "./firebase.js";
import { desktop, desktopHeaders, isDesktop, whenServerReady } from "./desktop.js";

export class ApiError extends Error {
  constructor(message, { code = "error", status = 0 } = {}) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

export function apiBase() {
  if (isDesktop) return desktop.url; // the downloader inside the app
  return (settings.get("apiBase") || DEFAULT_API_BASE).trim().replace(/\/+$/, "");
}

export function isConfigured() {
  const base = apiBase();
  return Boolean(base) && !/YOUR-SPACE-NAME/i.test(base);
}

/** Turn a server-relative path (thumbnails, files) into a full URL. */
export const abs = (path) => (!path ? "" : /^https?:|^data:/i.test(path) ? path : apiBase() + path);

async function request(path, { method = "GET", body, signal } = {}, retried = false) {
  if (!isConfigured()) {
    throw new ApiError("The download server is not set up yet. Open Settings, choose Server and add its address.", { code: "not_configured" });
  }
  const headers = { ...desktopHeaders() };
  if (isDesktop) {
    try { await whenServerReady(); } catch {
      throw new ApiError("The built-in downloader did not start. Close VidAud and open it again.", { code: "not_started" });
    }
  } else {
    const token = await getToken(retried);
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  if (body !== undefined) headers["Content-Type"] = "application/json";

  let res;
  try {
    res = await fetch(abs(path), {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    throw new ApiError(isDesktop
      ? "Can't reach the built-in downloader. Close VidAud and open it again."
      : "Can't reach the server. Check your connection, or the server address in Settings.", { code: "network" });
  }

  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }

  if (res.status === 401 && !retried && data?.error?.code === "auth_invalid") {
    return request(path, { method, body, signal }, true);
  }
  if (!res.ok || data?.ok === false) {
    const err = data?.error || {};
    let message = err.message || `The server returned an error (${res.status}).`;
    if (err.code === "auth_required" && cloud.error) message = cloud.error;
    throw new ApiError(message, { code: err.code || "error", status: res.status });
  }
  return data;
}

/** `generic` asks the server to read the page with yt-dlp's generic extractor
 *  (any page with a video tag, or a .mp4 / .m3u8 file). */
export const getInfo = (url, allowPlaylist, signal, { generic = false } = {}) =>
  request("/api/info", {
    method: "POST",
    body: { url, allow_playlist: Boolean(allowPlaylist), ...(generic ? { generic: true } : {}) },
    signal,
  });

export const createJob = (payload) => request("/api/jobs", { method: "POST", body: payload });
export const getJob = (id) => request(`/api/jobs/${encodeURIComponent(id)}`);
export const cancelJob = (id) => request(`/api/jobs/${encodeURIComponent(id)}`, { method: "DELETE" });
export const getJobLog = (id) => request(`/api/jobs/${encodeURIComponent(id)}/log`);

export async function health(base) {
  const root = (base || apiBase()).replace(/\/+$/, "");
  const res = await fetch(`${root}/api/health`, { cache: "no-store", headers: desktopHeaders() });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** Desktop app: show a saved file (or the whole save folder) in File Explorer. */
export const openSavedFile = (jobId) =>
  request("/api/open-file", { method: "POST", body: { job_id: jobId } });
export const revealInFolder = (jobId) =>
  request("/api/open-folder", { method: "POST", body: jobId ? { job_id: jobId } : {} });
