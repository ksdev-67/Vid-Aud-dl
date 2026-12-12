// Playlists, carousels and several pasted links: pick items, pick one quality, queue them all.
import { abs, getInfo } from "./api.js";
import { BATCH_TARGETS, buildJob, describe, pickTarget } from "./choose.js";
import { icon } from "./icons.js";
import { enqueue } from "./queue.js";
import { settings } from "./state.js";
import { thumbImg, toast } from "./ui.js";
import { esc, sizeLabel } from "./utils.js";

const POOL = 3;

export function mountBatch(host, { info, catId }) {
  const entries = info.entries || [];
  const generic = info.generic === true;
  // On an Any site page, a video the server found no formats for cannot be downloaded.
  const playable = (e) => !generic || info.is_batch || Boolean(e.info);
  const selected = new Set(entries.filter(playable).map((e) => e.index));
  const results = new Map(); // index -> { status, info, pick, message, queued }
  entries.filter((e) => !playable(e)).forEach((e) =>
    results.set(e.index, { status: "error", info: null, message: "No playable formats found", queued: false }));
  let target = settings.get("preset") === "audio" ? "audio" : "best";
  let busy = false;

  const kindWord = info.is_batch ? "links" : info.platform === "instagram" ? "items" : "videos";
  const total = info.playlist_count || entries.length;
  const headline = generic && !info.is_batch
    ? `${total} ${total === 1 ? "video" : "videos"} found on this page`
    : info.title;

  host.innerHTML = `
  <article class="result batch is-entering">
    <div class="batch-head">
      <div class="result-thumb batch-thumb">${thumbImg({
        primary: info.platform === "youtube" ? info.thumbnail : abs(info.thumbnail_proxy),
        fallback: info.platform === "youtube" ? abs(info.thumbnail_proxy) : info.thumbnail,
      })}</div>
      <div class="batch-meta">
        <h2 class="result-title">${esc(headline)}</h2>
        <p class="result-sub">${generic && !info.is_batch && info.title ? `<span>${esc(info.title)}</span>` : info.uploader ? `<span>${esc(info.uploader)}</span>` : ""}<span class="tag">${total} ${kindWord}</span></p>
      </div>
    </div>

    <div class="batch-controls">
      <label class="select-wrap">
        <span class="select-label">Quality for all</span>
        <span class="select">
          <select data-target aria-label="Quality for all items">
            ${BATCH_TARGETS.map((t) => `<option value="${t.value}" ${t.value === target ? "selected" : ""}>${esc(t.label)}</option>`).join("")}
          </select>
          ${icon("chevronDown", { size: 16 })}
        </span>
      </label>
      <div class="batch-tools">
        <button type="button" class="btn btn-quiet btn-sm" data-sel="all">Select all</button>
        <button type="button" class="btn btn-quiet btn-sm" data-sel="none">Clear</button>
        ${generic && !info.is_batch ? "" : `<button type="button" class="btn btn-ghost btn-sm" data-act="check">${icon("search", { size: 16 })}Check sizes</button>`}
      </div>
    </div>

    ${total > entries.length ? `<p class="muted batch-note">Showing the first ${entries.length} of ${total}.</p>` : ""}

    <ul class="b-list" data-list>
      ${entries.map(rowHtml).join("")}
    </ul>

    <div class="actionbar" data-actionbar></div>
  </article>`;

  const list = host.querySelector("[data-list]");
  const bar = host.querySelector("[data-actionbar]");

  function rowHtml(e) {
    const on = selected.has(e.index);
    const can = playable(e);
    return `
    <li class="b-item ${on ? "is-selected" : ""} ${can ? "" : "is-empty"}" data-i="${e.index}">
      <label class="b-check">
        <input class="sr-only" type="checkbox" ${on ? "checked" : ""} ${can ? "" : "disabled"} aria-label="Select ${esc(e.title)}">
        <span class="check" aria-hidden="true">${icon("check", { size: 14 })}</span>
      </label>
      <div class="b-thumb">${thumbImg({ primary: e.thumbnail && info.platform === "youtube" ? e.thumbnail : abs(e.thumbnail_proxy), fallback: e.thumbnail, alt: "" })}${e.duration_string ? `<span class="duration">${esc(e.duration_string)}</span>` : ""}</div>
      <div class="b-text">
        <p class="b-title">${esc(e.title)}</p>
        <p class="b-sub">${esc(e.uploader || "")}</p>
        <p class="b-status" data-status>${statusHtml(e)}</p>
      </div>
    </li>`;
  }

  function statusHtml(e) {
    const r = results.get(e.index);
    if (!r) return "";
    if (r.queued) return `<span class="st st-ok">${icon("check", { size: 14 })}Added to queue</span>`;
    if (r.status === "loading") return `<span class="st"><i class="spinner" aria-hidden="true"></i>Checking sizes…</span>`;
    if (r.status === "error") return `<span class="st st-bad">${icon("alert", { size: 14 })}${esc(r.message)}</span>`;
    if (r.status === "ok") {
      const pick = pickTarget(r.info, target, settings.get("container"));
      if (!pick) return `<span class="st st-bad">${icon("alert", { size: 14 })}Nothing to download at this quality</span>`;
      const { view } = buildJob({ info: r.info, kind: pick.kind, option: pick.option, settings: settings.all(), extra: { url: e.url } });
      const s = view.sizes;
      const t = s.estimated;
      const parts = view.kind === "video"
        ? `<span class="sz"><i class="dot-vid"></i>Video <b>${sizeLabel(s.video || (s.audio ? null : s.total), t)}</b></span><span class="sz"><i class="dot-aud"></i>Audio <b>${s.audio ? sizeLabel(s.audio, t) : "included"}</b></span>`
        : `<span class="sz"><i class="dot-aud"></i>Audio <b>${sizeLabel(s.audio, t)}</b></span>`;
      return `<span class="st"><b>${esc(describe(pick.kind, pick.option))}</b></span>${parts}<span class="sz sz-total">Total <b>${s.total ? sizeLabel(s.total, t) : "Unknown"}</b></span>`;
    }
    return "";
  }

  const updateRow = (e) => {
    const li = list.querySelector(`[data-i="${e.index}"]`);
    if (li) li.querySelector("[data-status]").innerHTML = statusHtml(e);
  };

  function renderBar() {
    const n = selected.size;
    bar.innerHTML = `
      <div class="ab-info"><b>${n} selected</b><span>${busy ? "Working through your list…" : generic && !info.is_batch ? `of ${entries.filter(playable).length}. The best format of each video is added` : `of ${entries.length}. Each item is checked before it joins the queue`}</span></div>
      <button type="button" class="btn btn-primary btn-lg" data-act="download" ${n && !busy ? "" : "disabled"}>${icon("download", { size: 19 })}<span>${busy ? "Adding…" : generic && n > 1 && n === entries.filter(playable).length ? "Download All" : n === 1 ? "Download 1" : `Download ${n}`}</span></button>`;
    bar.classList.add("actionbar-simple");
  }

  // ---- resolving each item
  async function resolve(e) {
    let r = results.get(e.index);
    if (r?.info) return r;
    r = { status: "loading", info: null, message: "", queued: false };
    results.set(e.index, r);
    updateRow(e);
    try {
      let one = e.info;
      if (!one && generic && !info.is_batch) throw new Error("No playable formats found");
      if (!one) one = await getInfo(e.url, false, undefined, { generic });
      one.generic = generic;
      if (one.is_playlist) throw new Error("This link is a playlist. Open it on its own to choose videos.");
      one.requestedUrl = e.url;
      r.info = one;
      r.status = "ok";
      // Better titles and thumbnails than the placeholders.
      if (info.is_batch) {
        const li = list.querySelector(`[data-i="${e.index}"]`);
        if (li) {
          li.querySelector(".b-title").textContent = one.title;
          li.querySelector(".b-sub").textContent = one.uploader || "";
          const th = li.querySelector(".b-thumb");
          th.innerHTML = thumbImg({
            primary: one.platform === "youtube" ? one.thumbnail : abs(one.thumbnail_proxy),
            fallback: one.platform === "youtube" ? abs(one.thumbnail_proxy) : one.thumbnail,
          }) + (one.duration_string ? `<span class="duration">${esc(one.duration_string)}</span>` : "");
        }
      }
    } catch (err) {
      r.status = "error";
      r.message = err.message || "Could not read this item.";
    }
    updateRow(e);
    return r;
  }

  async function pool(items, worker) {
    const queue = items.slice();
    await Promise.all(Array.from({ length: Math.min(POOL, queue.length) }, async () => {
      while (queue.length) await worker(queue.shift());
    }));
  }

  async function checkSizes() {
    const todo = entries.filter((e) => selected.has(e.index));
    if (!todo.length || busy) return;
    busy = true; renderBar();
    await pool(todo, resolve);
    busy = false; renderBar();
  }

  async function downloadSelected() {
    const todo = entries.filter((e) => selected.has(e.index) && !results.get(e.index)?.queued);
    if (!todo.length || busy) return;
    busy = true; renderBar();
    let added = 0, failed = 0;
    await pool(todo, async (e) => {
      const r = await resolve(e);
      if (r.status !== "ok") { failed++; return; }
      const pick = pickTarget(r.info, target, settings.get("container"));
      if (!pick) { r.status = "error"; r.message = "Nothing to download at this quality."; updateRow(e); failed++; return; }
      const built = buildJob({
        info: r.info, kind: pick.kind, option: pick.option, settings: settings.all(),
        extra: { url: e.url, playlistIndex: e.use_index ? e.index : undefined, generic },
      });
      enqueue(built);
      r.queued = true;
      selected.delete(e.index);
      const li = list.querySelector(`[data-i="${e.index}"]`);
      if (li) { li.classList.remove("is-selected"); li.querySelector("input").checked = false; }
      updateRow(e);
      added++;
    });
    busy = false; renderBar();
    if (added) toast(`${added} added to the queue${failed ? `, ${failed} could not be read` : ""}`, { type: failed ? "info" : "success", action: { label: "View queue", onClick: () => { location.hash = "#/queue"; } } });
    else if (failed) toast("None of those could be added. Check the messages on each item.", { type: "error" });
  }

  // ---- events
  host.addEventListener("change", (ev) => {
    const el = ev.target;
    if (el.matches("[data-target]")) {
      target = el.value;
      entries.forEach((e) => { if (results.get(e.index)?.status === "ok") updateRow(e); });
    } else if (el.matches(".b-check input")) {
      const i = Number(el.closest(".b-item").dataset.i);
      el.checked ? selected.add(i) : selected.delete(i);
      el.closest(".b-item").classList.toggle("is-selected", el.checked);
      renderBar();
    }
  });

  host.addEventListener("click", (ev) => {
    const t = ev.target.closest("[data-sel],[data-act]");
    if (!t) return;
    if (t.dataset.sel) {
      const all = t.dataset.sel === "all";
      selected.clear();
      if (all) entries.filter(playable).forEach((e) => selected.add(e.index));
      list.querySelectorAll(".b-item").forEach((li) => {
        const on = selected.has(Number(li.dataset.i));
        li.classList.toggle("is-selected", on);
        li.querySelector("input").checked = on;
      });
      renderBar();
    } else if (t.dataset.act === "download") downloadSelected();
    else if (t.dataset.act === "check") checkSizes();
  });

  renderBar();
  // Entries on an Any site page already carry their formats, so show each one's pick right away.
  if (generic && !info.is_batch) queueMicrotask(checkSizes);
}
