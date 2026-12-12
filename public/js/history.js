// History: everything this account has downloaded, grouped by day.
import { cloud, historyStore, onCloud } from "./firebase.js";
import { prefill } from "./downloader.js";
import { icon } from "./icons.js";
import { bus } from "./state.js";
import { confirmDialog, thumbImg, toast } from "./ui.js";
import { copyText, dayGroup, esc, relativeTime, sizeLabel } from "./utils.js";

const PLATFORMS = [["all", "All"], ["youtube", "YouTube"], ["instagram", "Instagram"], ["other", "Others"]];
const PLATFORM_NAME = { youtube: "YouTube", instagram: "Instagram", other: "Web" };

export function mountHistory(root) {
  let entries = null; // null = still loading
  let loadError = null;
  let query = "";
  let platform = "all";
  let selecting = false;
  const picked = new Set();
  let unsub = () => {};
  let lastState = cloud.state;

  root.innerHTML = `
    <header class="page-head">
      <span class="page-badge">${icon("history", { size: 22 })}</span>
      <div class="page-titles"><h1>History</h1><p data-sync></p></div>
      <div class="head-actions">
        <button type="button" class="btn btn-ghost btn-sm" data-act="select">${icon("check", { size: 16 })}Select</button>
        <button type="button" class="btn btn-ghost btn-sm btn-danger" data-act="clear">${icon("trash", { size: 16 })}Clear all</button>
      </div>
    </header>

    <div class="h-toolbar">
      <label class="field field-sm">
        <span class="field-ic">${icon("search", { size: 16 })}</span>
        <input type="search" data-search placeholder="Search your downloads" aria-label="Search your downloads" autocomplete="off">
      </label>
      <div class="seg seg-flat" role="group" aria-label="Filter by site">
        ${PLATFORMS.map(([k, label]) => `<button type="button" class="seg-btn" data-platform="${k}" aria-pressed="${k === platform}"><span>${label}</span></button>`).join("")}
      </div>
    </div>

    <div class="select-bar" data-selectbar hidden>
      <span data-selcount>0 selected</span>
      <div>
        <button type="button" class="btn btn-quiet btn-sm" data-act="select-all">Select all</button>
        <button type="button" class="btn btn-danger-solid btn-sm" data-act="delete-selected">${icon("trash", { size: 16 })}Delete</button>
        <button type="button" class="btn btn-ghost btn-sm" data-act="select">Done</button>
      </div>
    </div>

    <div data-body aria-live="polite"></div>`;

  const body = root.querySelector("[data-body]");
  const syncEl = root.querySelector("[data-sync]");
  const selectBar = root.querySelector("[data-selectbar]");

  function renderSync() {
    if (cloud.state === "online") syncEl.textContent = "Synced to your account";
    else if (cloud.state === "connecting") syncEl.textContent = "Connecting to your account…";
    else syncEl.textContent = "Saved on this device only";
  }

  function subscribe() {
    unsub();
    entries = null; loadError = null;
    unsub = historyStore.subscribe((list, err) => {
      entries = list || [];
      loadError = err ? "Your cloud history could not be loaded. Check that the Firestore rules are deployed." : null;
      render();
    });
  }

  const visible = () => {
    const q = query.trim().toLowerCase();
    return (entries || []).filter((e) =>
      (platform === "all" || (e.platform || "other") === platform) &&
      (!q || `${e.title} ${e.uploader || ""} ${e.url}`.toLowerCase().includes(q)));
  };

  function render() {
    renderSync();
    root.querySelector('[data-act="clear"]').hidden = !(entries && entries.length);
    root.querySelector('[data-act="select"]').hidden = !(entries && entries.length);
    selectBar.hidden = !selecting;
    root.querySelector("[data-selcount]").textContent = `${picked.size} selected`;
    root.querySelector('[data-act="delete-selected"]').disabled = picked.size === 0;

    if (entries === null) { body.innerHTML = skeleton(); return; }
    if (loadError) { body.innerHTML = noticeHtml(loadError); return; }
    if (!entries.length) {
      body.innerHTML = `
        <div class="empty">
          <div class="empty-art" aria-hidden="true"><i class="seg-vid"></i><i class="seg-aud"></i></div>
          <h2>Nothing downloaded yet</h2>
          <p>Videos and audio you download are listed here with their size, so you can find or fetch them again.</p>
          <a class="btn btn-primary" href="#/youtube">Start a download</a>
        </div>`;
      return;
    }
    const list = visible();
    if (!list.length) {
      body.innerHTML = `<div class="empty empty-sm"><h2>No matches</h2><p>Nothing in your history matches that search or filter.</p></div>`;
      return;
    }
    const groups = new Map();
    for (const e of list) {
      const g = dayGroup(e.createdAtMs || Date.now());
      (groups.get(g) || groups.set(g, []).get(g)).push(e);
    }
    body.innerHTML = Array.from(groups, ([label, items]) => `
      <section class="h-group">
        <h2 class="h-day">${esc(label)}</h2>
        <ul class="h-list">${items.map(itemHtml).join("")}</ul>
      </section>`).join("");
  }

  function skeleton() {
    return `<div class="h-list">${Array.from({ length: 3 }, () => `<div class="h-item h-skel"><div class="h-thumb sk-thumb"></div><div class="sk-lines"><i></i><i></i></div></div>`).join("")}</div>`;
  }
  const noticeHtml = (msg) => `<div class="notice notice-error" role="alert"><span class="notice-ic">${icon("alert", { size: 20 })}</span><div class="notice-body"><b>History unavailable</b><p>${esc(msg)}</p></div></div>`;

  function itemHtml(e) {
    const kind = e.kind || "video";
    const tilde = e.estimated;
    const isAudio = kind === "audio" || kind === "mp3";
    const sizes = kind === "subs" ? "" : `
      ${isAudio ? "" : `<span class="sz"><i class="dot-vid"></i>Video <b>${e.videoBytes ? sizeLabel(e.videoBytes, tilde) : e.filesize && !e.audioBytes ? sizeLabel(e.filesize, tilde) : "Unknown"}</b></span>`}
      <span class="sz"><i class="dot-aud"></i>Audio <b>${e.audioBytes ? sizeLabel(e.audioBytes, tilde) : isAudio ? sizeLabel(e.filesize, tilde) : "included"}</b></span>
      <span class="sz sz-total">Total <b>${e.filesize ? sizeLabel(e.filesize) : "Unknown"}</b></span>`;
    const thumb = e.thumbData || e.thumbnail;
    const on = picked.has(e.id);
    return `
    <li class="h-item ${on ? "is-selected" : ""}" data-id="${esc(e.id)}">
      ${selecting ? `<label class="b-check"><input class="sr-only" type="checkbox" ${on ? "checked" : ""} aria-label="Select ${esc(e.title)}"><span class="check" aria-hidden="true">${icon("check", { size: 14 })}</span></label>` : ""}
      <div class="h-thumb">${thumbImg({ primary: thumb, alt: "" })}</div>
      <div class="h-main">
        <p class="h-title" title="${esc(e.title)}">${esc(e.title)}</p>
        <p class="h-sub"><span class="tag">${esc(PLATFORM_NAME[e.platform] || "Web")}</span><span>${esc([e.quality, e.format].filter(Boolean).join(" "))}</span><span class="h-time">${esc(relativeTime(e.createdAtMs || Date.now()))}</span></p>
        <p class="h-sizes">${sizes}</p>
      </div>
      ${selecting ? "" : `
      <div class="h-actions">
        <button type="button" class="btn btn-ghost btn-sm" data-h="again">${icon("retry", { size: 16 })}<span>Download again</span></button>
        <button type="button" class="icon-btn" data-h="copy" aria-label="Copy link" title="Copy link">${icon("copy", { size: 18 })}</button>
        <a class="icon-btn" href="${esc(e.url)}" target="_blank" rel="noopener noreferrer" aria-label="Open original page" title="Open original page">${icon("external", { size: 18 })}</a>
        <button type="button" class="icon-btn" data-h="delete" aria-label="Remove from history" title="Remove from history">${icon("trash", { size: 18 })}</button>
      </div>`}
    </li>`;
  }

  // ---- events
  root.addEventListener("input", (ev) => {
    if (ev.target.matches("[data-search]")) { query = ev.target.value; render(); }
  });

  root.addEventListener("change", (ev) => {
    if (!ev.target.matches(".b-check input")) return;
    const id = ev.target.closest(".h-item").dataset.id;
    ev.target.checked ? picked.add(id) : picked.delete(id);
    ev.target.closest(".h-item").classList.toggle("is-selected", ev.target.checked);
    root.querySelector("[data-selcount]").textContent = `${picked.size} selected`;
    root.querySelector('[data-act="delete-selected"]').disabled = picked.size === 0;
  });

  root.addEventListener("click", async (ev) => {
    const plat = ev.target.closest("[data-platform]");
    if (plat) {
      platform = plat.dataset.platform;
      root.querySelectorAll("[data-platform]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.platform === platform)));
      render();
      return;
    }
    const act = ev.target.closest("[data-act]")?.dataset.act;
    if (act === "select") { selecting = !selecting; picked.clear(); render(); return; }
    if (act === "select-all") { visible().forEach((e) => picked.add(e.id)); render(); return; }
    if (act === "delete-selected") {
      const ids = Array.from(picked);
      if (!ids.length) return;
      const ok = await confirmDialog({
        title: `Delete ${ids.length} ${ids.length === 1 ? "item" : "items"}?`,
        message: "They are removed from your history. Files you already saved stay where they are.",
        confirmLabel: "Delete", danger: true,
      });
      if (!ok) return;
      await historyStore.remove(ids).catch(() => toast("Could not delete those items.", { type: "error" }));
      picked.clear(); selecting = false; render();
      return;
    }
    if (act === "clear") {
      const ok = await confirmDialog({
        title: "Clear all history?",
        message: "Every entry is removed from this account. Files you already saved stay where they are.",
        confirmLabel: "Clear all", danger: true,
      });
      if (!ok) return;
      try { await historyStore.clear(); toast("History cleared.", { type: "success" }); }
      catch { toast("Could not clear history.", { type: "error" }); }
      return;
    }

    const h = ev.target.closest("[data-h]");
    if (!h) return;
    const id = h.closest(".h-item").dataset.id;
    const entry = (entries || []).find((e) => e.id === id);
    if (!entry) return;
    if (h.dataset.h === "again") {
      const cat = entry.platform === "youtube" || entry.platform === "instagram" ? entry.platform : "other";
      prefill(cat, entry.url);
      location.hash = `#/${cat}`;
    } else if (h.dataset.h === "copy") {
      toast((await copyText(entry.url)) ? "Link copied." : "Could not copy the link.", { type: "success" });
    } else if (h.dataset.h === "delete") {
      historyStore.remove([id]).catch(() => toast("Could not remove that item.", { type: "error" }));
    }
  });

  const offCloud = onCloud((c) => {
    if (c.state !== lastState) { lastState = c.state; subscribe(); }
    renderSync();
  });
  const offBus = bus.on("history:changed", () => {});

  subscribe();
  render();

  return () => { unsub(); offCloud(); offBus(); };
}
