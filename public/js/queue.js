// Download queue: starts server jobs, follows their progress, hands files over.
import { isAndroid, nativeOpen, nativeShare } from "./desktop.js";
import { abs, cancelJob, createJob, getJob, getJobLog, openSavedFile, revealInFolder } from "./api.js";
import { historyStore } from "./firebase.js";
import { icon } from "./icons.js";
import { bus, settings } from "./state.js";
import { notify } from "./notify.js";
import { mountScheduledSection } from "./schedule.js";
import { confirmDialog, openModal, thumbImg, toast } from "./ui.js";
import { esc, formatBytes, formatEta, formatSpeed, sizeLabel, uid } from "./utils.js";

export const items = [];
let paused = false;
let pageRoot = null;
let listEl = null;
const ACTIVE = new Set(["starting", "downloading", "processing"]);
const TERMINAL = new Set(["done", "failed", "cancelled"]);
const STATE_TEXT = {
  queued: "Waiting",
  starting: "Preparing",
  downloading: "Downloading",
  processing: "Merging",
  done: "Ready",
  failed: "Failed",
  cancelled: "Cancelled",
  expired: "Expired",
};

// ------------------------------------------------------------------ engine
/**
 * Adds a download. `hooks` is optional: accepted() runs when the server has
 * taken the job, rejected(err) if it could not be started. The Download
 * button uses them to show Added / Failed for what really happened.
 */
export function enqueue({ job, view }, hooks = null) {
  const item = {
    id: uid("q"),
    job,
    view,
    hooks,
    state: "queued",
    percent: 0,
    speed: 0,
    eta: null,
    downloaded: 0,
    total: view.sizes.total || 0,
    error: "",
    errorCode: "",
    jobId: null,
    downloadUrl: "",
    expiresAt: 0,
    filename: "",
    filesize: 0,
    savedAt: 0,
    fails: 0,
  };
  items.unshift(item);
  render({ added: item });
  announce();
  notify("added", "Added to queue", view.title);
  pump();
  return item;
}

function runningCount() {
  return items.filter((i) => ACTIVE.has(i.state)).length;
}

function pump() {
  if (paused) return;
  const limit = Math.max(1, Number(settings.get("concurrency")) || 2);
  // Oldest waiting first (items are newest-first, so walk backwards).
  for (let n = items.length - 1; n >= 0 && runningCount() < limit; n--) {
    if (items[n].state === "queued") start(items[n]);
  }
}

async function start(item) {
  setState(item, "starting");
  try {
    const res = await createJob(item.job);
    item.jobId = res.id;
    settleHook(item, "accepted");
    if (item.state !== "starting") { // cancelled while the request was in flight
      cancelJob(res.id).catch(() => {});
      return;
    }
    poll(item);
  } catch (err) {
    settleHook(item, "rejected", err);
    fail(item, err.message, err.code);
  }
}

// Each hook runs at most once, and a throwing hook never breaks the queue.
function settleHook(item, name, arg) {
  const hooks = item.hooks;
  item.hooks = null;
  try { hooks?.[name]?.(arg); } catch (err) { console.error(err); }
}

function poll(item) {
  const tick = async () => {
    if (!items.includes(item) || TERMINAL.has(item.state) || item.state === "queued") return;
    try {
      const s = await getJob(item.jobId);
      item.fails = 0;
      apply(item, s);
      if (!TERMINAL.has(item.state)) setTimeout(tick, 800);
    } catch (err) {
      if (err.code === "job_not_found") { fail(item, "The server restarted and lost this download. Try again.", err.code); return; }
      if (++item.fails >= 5) { fail(item, err.message, err.code); return; }
      setTimeout(tick, 1500);
    }
  };
  tick();
}

function apply(item, s) {
  item.percent = s.progress_known || s.status === "done" ? s.percent : item.percent;
  item.speed = s.speed || 0;
  item.eta = s.eta;
  item.downloaded = s.downloaded_bytes || 0;
  if (s.total_bytes) item.total = s.total_bytes;
  if (s.video_bytes || s.audio_bytes) {
    item.view.sizes = {
      ...item.view.sizes,
      video: s.video_bytes || item.view.sizes.video,
      audio: s.audio_bytes || item.view.sizes.audio,
    };
  }

  switch (s.status) {
    case "queued": setState(item, "starting"); break;
    case "starting": setState(item, "starting"); break;
    case "downloading": setState(item, "downloading"); break;
    case "processing": setState(item, "processing"); break;
    case "cancelled": setState(item, "cancelled"); break;
    case "failed": fail(item, s.error || "The download failed.", s.error_code); return;
    case "done": finish(item, s); return;
  }
  updateItem(item);
  announce();
}

function finish(item, s) {
  item.percent = 100;
  item.filename = s.filename;
  item.filesize = s.filesize || item.total;
  item.total = item.filesize;
  item.downloadUrl = abs(s.download_url);
  // In the Windows app the downloader has already put the file in the user's folder.
  item.savedPath = s.saved_path || "";
  item.savedDir = s.saved_dir || "";
  item.expiresAt = item.savedPath ? 0 : Date.now() + (s.expires_in || 0) * 1000;
  setState(item, "done");
  updateItem(item);

  if (settings.get("autoSave") && !item.savedPath) saveFile(item);
  notify("done", "Download ready", item.view.title);
  recordHistory(item);
  announce();
  if (!items.some((i) => !TERMINAL.has(i.state))) notify("queueDone", "Queue finished", "All downloads are ready.");
  pump();
}

function fail(item, message, code = "") {
  item.error = message;
  item.errorCode = code;
  setState(item, "failed");
  updateItem(item);
  notify("error", "Download failed", `${item.view.title}: ${message}`);
  announce();
  pump();
}

function setState(item, state) {
  item.state = state;
  const el = elFor(item);
  if (el) el.dataset.state = state;
}

async function recordHistory(item) {
  const v = item.view;
  const entry = {
    url: v.sourceUrl,
    title: v.title,
    uploader: v.uploader,
    duration: v.duration,
    platform: v.platform,
    kind: v.kind,
    format: v.format,
    quality: v.quality,
    filesize: item.filesize,
    videoBytes: v.sizes.video || 0,
    audioBytes: v.sizes.audio || 0,
    estimated: !!v.sizes.estimated,
    thumbnail: v.platform === "youtube" ? v.thumbnail : "",
    thumbData: v.platform === "youtube" ? "" : await makeThumbData(v.thumbnailProxy || v.thumbnail),
  };
  historyStore.add(entry).catch((e) => console.warn("history add failed", e));
}

/** A small JPEG copy of the thumbnail, so history survives expiring CDN links. */
function makeThumbData(src) {
  return new Promise((resolve) => {
    if (!src) return resolve("");
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.referrerPolicy = "no-referrer";
    const timer = setTimeout(() => resolve(""), 6000);
    img.onload = () => {
      clearTimeout(timer);
      try {
        const w = 240, h = 135;
        const canvas = document.createElement("canvas");
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext("2d");
        const scale = Math.max(w / img.width, h / img.height);
        const dw = img.width * scale, dh = img.height * scale;
        ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
        resolve(canvas.toDataURL("image/jpeg", 0.7));
      } catch { resolve(""); }
    };
    img.onerror = () => { clearTimeout(timer); resolve(""); };
    img.src = abs(src);
  });
}

/** "Saved in Downloads\\VidAud" for a file the app saved on this PC, otherwise "Saved as name". */
function savedText(item) {
  if (!item.savedDir) return `Saved as ${item.filename}`;
  const win = item.savedDir.includes("\\");
  const parts = item.savedDir.split(/[\\/]/).filter(Boolean);
  return `Saved in ${parts.slice(-2).join(win ? "\\" : "/")}`;
}

export function saveFile(item) {
  if (!item.downloadUrl) return;
  const a = document.createElement("a");
  a.href = item.downloadUrl;
  a.download = item.filename || "";
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  item.savedAt = Date.now();
  updateItem(item);
}

export function cancelItem(item) {
  const wasQueued = item.state === "queued";
  if (item.jobId && !TERMINAL.has(item.state)) cancelJob(item.jobId).catch(() => {});
  setState(item, "cancelled");
  updateItem(item);
  announce();
  setTimeout(() => removeItem(item), wasQueued ? 120 : 700);
  pump();
}

export function retryItem(item) {
  item.state = "queued";
  item.percent = 0; item.speed = 0; item.eta = null; item.downloaded = 0;
  item.error = ""; item.errorCode = ""; item.jobId = null; item.downloadUrl = ""; item.fails = 0;
  item.savedPath = ""; item.savedDir = "";
  setState(item, "queued");
  updateItem(item);
  announce();
  pump();
}

export function removeItem(item) {
  const i = items.indexOf(item);
  if (i < 0) return;
  items.splice(i, 1);
  const el = elFor(item);
  if (el) {
    el.classList.add("is-leaving");
    setTimeout(() => { el.remove(); refreshEmpty(); }, 220);
  }
  announce();
}

export function clearFinished() {
  items.filter((i) => TERMINAL.has(i.state)).forEach(removeItem);
}

export async function cancelAll() {
  const live = items.filter((i) => !TERMINAL.has(i.state));
  if (!live.length) return;
  const ok = await confirmDialog({
    title: "Cancel all downloads?",
    message: `${live.length} download${live.length === 1 ? "" : "s"} will stop and any partial files are deleted.`,
    confirmLabel: "Cancel all",
    cancelLabel: "Keep going",
    danger: true,
  });
  if (ok) live.forEach(cancelItem);
}

export const isPaused = () => paused;
export function setPaused(value) {
  paused = value;
  if (!paused) pump();
  bus.emit("queue:paused", paused);
  renderHeader();
}

function announce() {
  const active = items.filter((i) => !TERMINAL.has(i.state)).length;
  bus.emit("queue:count", active);
  const running = items.filter((i) => ACTIVE.has(i.state));
  if (running.length) {
    const avg = Math.round(running.reduce((n, i) => n + i.percent, 0) / running.length);
    document.title = `${avg}% · VidAud`;
  } else {
    document.title = active ? `(${active}) VidAud` : "VidAud";
  }
  renderHeader();
}

window.addEventListener("beforeunload", (e) => {
  if (items.some((i) => ACTIVE.has(i.state))) { e.preventDefault(); e.returnValue = ""; }
});

// ---------------------------------------------------------------- rendering
function elFor(item) {
  return listEl?.querySelector(`[data-id="${item.id}"]`) || null;
}

function trackParts(item) {
  const { video, audio, total } = item.view.sizes;
  const kind = item.view.kind;
  if (kind === "audio" || kind === "mp3") return { v: 0, a: 1 };
  if (video && audio) {
    const sum = video + audio;
    return { v: video / sum, a: audio / sum };
  }
  return { v: 1, a: 0, total };
}

function fills(item) {
  const parts = trackParts(item);
  const p = Math.min(1, item.percent / 100);
  if (parts.a === 0) return { v: p, a: 0 };
  if (parts.v === 0) return { v: 0, a: p };
  const vf = Math.min(1, p / parts.v);
  const af = Math.max(0, Math.min(1, (p - parts.v) / parts.a));
  return { v: vf, a: af };
}

function itemTemplate(item) {
  const v = item.view;
  const platName = v.platform === "youtube" ? "YouTube" : v.platform === "instagram" ? "Instagram" : "Web";
  return `
  <article class="q-item" data-id="${item.id}" data-state="${item.state}" data-kind="${v.kind}">
    <div class="q-thumb">${thumbImg({ primary: v.platform === "youtube" ? v.thumbnail : abs(v.thumbnailProxy), fallback: v.platform === "youtube" ? abs(v.thumbnailProxy) : v.thumbnail, alt: "" })}</div>
    <div class="q-head">
      <div class="q-top">
        <h3 class="q-title" title="${esc(v.title)}">${esc(v.title)}</h3>
        <span class="q-state"><span class="q-state-ic"></span><span class="q-state-txt"></span></span>
      </div>
      <p class="q-sub"><span class="tag">${platName}</span><span class="q-fmt">${esc([v.quality, v.format].filter(Boolean).join(" "))}</span></p>
    </div>
    <div class="q-body">
      <div class="q-track" role="progressbar" aria-label="Progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
        <span class="q-seg q-seg-vid"><i></i></span><span class="q-seg q-seg-aud"><i></i></span>
      </div>
      <div class="q-nums">
        <span class="q-num q-num-vid"><i class="dot-vid"></i>Video <b></b></span>
        <span class="q-num q-num-aud"><i class="dot-aud"></i>Audio <b></b></span>
        <span class="q-num q-num-total">Total <b></b></span>
      </div>
      <p class="q-live"><span class="q-progress-txt"></span><span class="q-speed"></span><span class="q-eta"></span></p>
      <p class="q-error" hidden></p>
      <div class="q-actions">
        <button type="button" class="btn btn-primary btn-sm" data-q="save">${icon("download", { size: 16 })}Save file</button>
        <button type="button" class="btn btn-ghost btn-sm" data-q="folder" hidden>${icon("folder", { size: 16 })}Show in folder</button>
        <button type="button" class="btn btn-ghost btn-sm" data-q="retry">${icon("retry", { size: 16 })}Try again</button>
        <button type="button" class="btn btn-ghost btn-sm" data-q="cancel">Cancel</button>
        <button type="button" class="btn btn-quiet btn-sm" data-q="log">${icon("terminal", { size: 16 })}Log</button>
        <button type="button" class="btn btn-quiet btn-sm" data-q="remove">${icon("x", { size: 16 })}Remove</button>
      </div>
    </div>
  </article>`;
}

function stateIcon(state) {
  if (state === "done") return icon("check", { size: 16 });
  if (state === "failed") return icon("alert", { size: 16 });
  if (state === "cancelled") return icon("x", { size: 16 });
  return "";
}

function updateItem(item) {
  const el = elFor(item);
  if (!el) return;
  const v = item.view;
  const expired = item.state === "done" && item.expiresAt && Date.now() > item.expiresAt;
  const shown = expired ? "expired" : item.state;
  el.dataset.state = shown;
  el.querySelector(".q-state-txt").textContent = STATE_TEXT[shown] || shown;
  el.querySelector(".q-state-ic").innerHTML = stateIcon(item.state);

  // Two-track progress: video part fills first, then audio.
  const parts = trackParts(item);
  const f = fills(item);
  const segV = el.querySelector(".q-seg-vid");
  const segA = el.querySelector(".q-seg-aud");
  segV.style.flexGrow = String(parts.v || 0);
  segA.style.flexGrow = String(parts.a || 0);
  segV.hidden = parts.v === 0;
  segA.hidden = parts.a === 0;
  segV.firstElementChild.style.width = `${(f.v * 100).toFixed(1)}%`;
  segA.firstElementChild.style.width = `${(f.a * 100).toFixed(1)}%`;
  const bar = el.querySelector(".q-track");
  bar.setAttribute("aria-valuenow", String(Math.round(item.percent)));
  bar.classList.toggle("is-indeterminate", item.state === "starting" || (item.state === "downloading" && item.percent === 0));

  // Always show the video and audio sizes.
  const s = v.sizes;
  const tilde = s.estimated ? "~" : "";
  const vNum = el.querySelector(".q-num-vid");
  const aNum = el.querySelector(".q-num-aud");
  vNum.hidden = v.kind === "audio" || v.kind === "mp3";
  aNum.hidden = false;
  vNum.querySelector("b").textContent = s.video ? `${tilde}${formatBytes(s.video)}` : s.total && !s.audio ? "(audio included)" : "Unknown";
  if (s.video && !s.audio && v.kind === "video") vNum.querySelector("b").textContent = `${tilde}${formatBytes(s.video)}`;
  const progressive = v.kind === "video" && !s.audio;
  aNum.querySelector("b").textContent = progressive ? "included" : s.audio ? `${tilde}${formatBytes(s.audio)}` : "Unknown";
  const total = item.state === "done" ? item.filesize : s.total || item.total;
  el.querySelector(".q-num-total b").textContent = total ? `${item.state === "done" ? "" : tilde}${formatBytes(total)}` : "Unknown";

  // Live line
  const live = ACTIVE.has(item.state);
  el.querySelector(".q-progress-txt").textContent =
    live && item.total ? `${formatBytes(item.downloaded)} of ${formatBytes(item.total)}` :
    item.state === "done" ? (expired ? "The file is no longer on the server" : savedText(item)) : "";
  el.querySelector(".q-progress-txt").title = item.savedPath || "";
  el.querySelector(".q-speed").textContent = live ? formatSpeed(item.speed) : "";
  el.querySelector(".q-eta").textContent = live && item.eta != null ? `${formatEta(item.eta)} left` : "";

  const err = el.querySelector(".q-error");
  err.hidden = item.state !== "failed";
  err.textContent = item.error;

  const show = (q, on) => { const b = el.querySelector(`[data-q="${q}"]`); if (b) b.hidden = !on; };
  show("save", item.state === "done" && !expired);
  const saveBtn = el.querySelector('[data-q="save"]');
  if (saveBtn) {
    const label = item.savedPath ? "View" : "Save file";
    const ic = item.savedPath ? "play" : "download";
    if (saveBtn.dataset.label !== label) {
      saveBtn.dataset.label = label;
      saveBtn.innerHTML = `${icon(ic, { size: 16 })}${label}`;
    }
  }
  show("folder", item.state === "done" && !!item.savedPath);
  const folderBtn = el.querySelector('[data-q="folder"]');
  if (folderBtn && folderBtn.dataset.ready !== "1") {
    folderBtn.dataset.ready = "1";
    folderBtn.innerHTML = isAndroid ? `${icon("share", { size: 16 })}Share` : `${icon("folder", { size: 16 })}Show in folder`;
  }
  show("retry", item.state === "failed" || expired);
  show("cancel", !TERMINAL.has(item.state));
  show("log", !!item.jobId);
  show("remove", TERMINAL.has(item.state));
}

function refreshEmpty() {
  const empty = pageRoot?.querySelector("[data-empty]");
  if (empty) empty.hidden = items.length > 0;
}

function renderHeader() {
  if (!pageRoot) return;
  const count = pageRoot.querySelector("[data-count]");
  const live = items.filter((i) => !TERMINAL.has(i.state)).length;
  if (count) count.textContent = live ? `${live} in progress` : items.length ? "All finished" : "";
  const pauseBtn = pageRoot.querySelector('[data-qa="pause"]');
  if (pauseBtn) pauseBtn.innerHTML = paused ? `${icon("play", { size: 16 })}Resume` : `${icon("pause", { size: 16 })}Pause`;
}

function render({ added } = {}) {
  if (!listEl) return;
  if (added) {
    const tpl = document.createElement("template");
    tpl.innerHTML = itemTemplate(added).trim();
    const el = tpl.content.firstElementChild;
    el.classList.add("is-new");
    listEl.prepend(el);
    updateItem(added);
  }
  refreshEmpty();
  renderHeader();
}

export function mountQueuePage(root) {
  pageRoot = root;
  root.innerHTML = `
    <header class="page-head">
      <span class="page-badge">${icon("queue", { size: 22 })}</span>
      <div class="page-titles"><h1>Queue</h1><p data-count>Your downloads appear here.</p></div>
      <div class="head-actions">
        <button type="button" class="btn btn-ghost btn-sm" data-qa="pause">${icon("pause", { size: 16 })}Pause</button>
        <button type="button" class="btn btn-ghost btn-sm" data-qa="clear">Clear finished</button>
        <button type="button" class="btn btn-ghost btn-sm btn-danger" data-qa="cancel-all">Cancel all</button>
      </div>
    </header>
    <div class="sched-host" data-sched hidden></div>
    <div class="q-list" data-list></div>
    <div class="empty" data-empty>
      <div class="empty-art" aria-hidden="true"><i class="seg-vid"></i><i class="seg-aud"></i></div>
      <h2>No downloads yet</h2>
      <p>Fetch a link, choose a quality and press Download. Progress, sizes and the finished file show up here.</p>
    </div>`;
  listEl = root.querySelector("[data-list]");
  for (const item of items.slice().reverse()) {
    const tpl = document.createElement("template");
    tpl.innerHTML = itemTemplate(item).trim();
    listEl.prepend(tpl.content.firstElementChild);
    updateItem(item);
  }
  refreshEmpty();
  renderHeader();

  root.addEventListener("click", async (e) => {
    const qa = e.target.closest("[data-qa]")?.dataset.qa;
    if (qa === "pause") { setPaused(!paused); return; }
    if (qa === "clear") { clearFinished(); return; }
    if (qa === "cancel-all") { cancelAll(); return; }

    const btn = e.target.closest("[data-q]");
    if (!btn) return;
    const id = btn.closest(".q-item")?.dataset.id;
    const item = items.find((i) => i.id === id);
    if (!item) return;
    const act = btn.dataset.q;
    if (act === "save") {
      if (item.savedPath && isAndroid) {
        nativeOpen(item.savedPath).then((ok) => { if (!ok) toast("No app on this phone can play this file.", { type: "error" }); });
      } else if (item.savedPath) openSavedFile(item.jobId).catch((err) => toast(err?.message || "Could not open the file.", { type: "error" }));
      else saveFile(item);
    }
    else if (act === "folder" && isAndroid) nativeShare(item.savedPath);
    else if (act === "folder") revealInFolder(item.jobId).catch((err) => toast(err?.message || "Could not open the folder.", { type: "error" }));
    else if (act === "retry") retryItem(item);
    else if (act === "cancel") cancelItem(item);
    else if (act === "remove") removeItem(item);
    else if (act === "log") showLog(item);
  });

  // Keep "expired" honest even when nothing else is happening.
  const timer = setInterval(() => items.filter((i) => i.state === "done").forEach(updateItem), 15000);
  const disposeScheduled = mountScheduledSection(root.querySelector("[data-sched]"));
  return () => {
    clearInterval(timer);
    disposeScheduled();
    if (pageRoot === root) { pageRoot = null; listEl = null; }
  };
}

async function showLog(item) {
  const modal = openModal({
    label: "Download log",
    className: "log-modal",
    html: `<div class="modal-head"><h2>Download log</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon("x")}</button></div>
           <pre class="log-pre" tabindex="0">Loading…</pre>`,
  });
  const pre = modal.el.querySelector(".log-pre");
  try {
    const { lines } = await getJobLog(item.jobId);
    pre.textContent = lines.length ? lines.join("\n") : "The server has not logged anything for this download yet.";
  } catch (err) {
    pre.textContent = err.message;
  }
}

export { sizeLabel };
