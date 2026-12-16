// A category page: paste a link, fetch its details, choose a quality, download.
import { isAndroid, nativePaste } from "./desktop.js";
import { ApiError, abs, getInfo, isConfigured } from "./api.js";
import {
  bestAudio, bestVideo, buildJob, findOption, mp3Option, optionLabels, optionSizes, pickPreset,
} from "./choose.js";
import { CATEGORIES } from "./config.js";
import { icon } from "./icons.js";
import { createButtonFx, downloadButtonHtml } from "./fx.js";
import { enqueue } from "./queue.js";
import { addScheduled, formatWhen, openScheduleDialog } from "./schedule.js";
import { settings } from "./state.js";
import { thumbImg, toast } from "./ui.js";
import { bindDropZone, countLabel, dropZoneHtml } from "./urlfile.js";
import {
  esc, extractUrls, formatBytes, formatDuration, platformOfUrl, previewFilename, sizeLabel, hostOf,
} from "./utils.js";

const sessions = {}; // one per category, so results survive tab switches

const PLATFORM_NAME = { youtube: "YouTube", instagram: "Instagram", other: "Web" };

function session(cat) {
  return (sessions[cat] ||= {
    url: "", status: "idle", info: null, error: null, errorCode: "", tab: "video",
    sel: { video: null, audio: null }, subs: new Set(), embedSubs: false, preset: null,
    more: false, forcePlaylist: false, subFilter: "", sponsor: null, embedThumbnail: null, embedMetadata: null,
    controller: null,
  });
}

/** Fill a category's link box from outside (drag and drop) and fetch it on open. */
export function prefill(catId, text) {
  const s = session(catId);
  s.url = text;
  s.pendingFetch = true;
}

// ----------------------------------------------------------------- mounting
export function mountDownloader(root, catId) {
  const cat = CATEGORIES[catId];
  const s = session(catId);
  const generic = cat.generic === true;
  const fx = createButtonFx();
  let disposed = false;

  // Others and Any site share a switch, so the Any site page is one tap away on a phone too.
  const routeSwitch = cat.web ? `
    <div class="seg route-seg" role="group" aria-label="Kind of site">
      <a class="seg-btn" href="#/other" ${catId === "other" ? 'aria-current="page"' : ""}>${icon("globe", { size: 16 })}<span>Popular sites</span></a>
      <a class="seg-btn" href="#/generic" ${catId === "generic" ? 'aria-current="page"' : ""}>${icon("scan", { size: 16 })}<span>Any site</span></a>
    </div>` : "";
  // cat.notice.body is fixed text from config.js (it contains a <code> tag), so it is not escaped.
  const noticeHtml = cat.notice ? `
    <div class="notice notice-info" data-notice>
      <span class="notice-ic">${icon(cat.notice.icon, { size: 20 })}</span>
      <div class="notice-body"><b>${esc(cat.notice.title)}</b><p>${cat.notice.body}</p></div>
    </div>` : "";

  root.innerHTML = `
    <header class="page-head">
      <span class="page-badge cat-${cat.id}">${icon(cat.icon, { size: 22 })}</span>
      <div class="page-titles"><h1>${esc(cat.name)}</h1><p>${esc(cat.tagline)}</p></div>
    </header>
    ${routeSwitch}
    ${noticeHtml}

    <form class="composer" data-composer novalidate>
      <label class="field">
        <span class="field-ic">${icon("link", { size: 18 })}</span>
        <textarea name="url" rows="1" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false"
          placeholder="${esc(cat.placeholder)}" aria-label="${esc(cat.placeholder)}"></textarea>
        <button type="button" class="field-clear" data-clear aria-label="Clear" hidden>${icon("x", { size: 16 })}</button>
      </label>
      <div class="composer-actions">
        <button type="button" class="btn btn-ghost" data-paste>${icon("paste", { size: 18 })}<span>Paste</span></button>
        <button type="submit" class="btn btn-primary" data-fetch>${icon("search", { size: 18 })}<span>${esc(cat.fetchLabel || "Fetch")}</span></button>
      </div>
    </form>
    <div class="hint-slot" data-hint></div>
    <section class="stage" data-stage aria-live="polite"></section>`;

  const input = root.querySelector("textarea[name=url]");
  const clearBtn = root.querySelector("[data-clear]");
  const stage = root.querySelector("[data-stage]");
  const hintSlot = root.querySelector("[data-hint]");
  input.value = s.url;

  const autosize = () => {
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 132) + "px";
    clearBtn.hidden = !input.value;
  };

  // ---- composer
  input.addEventListener("input", () => { s.url = input.value; autosize(); renderHint(); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); fetchNow(); }
  });
  clearBtn.addEventListener("click", () => { input.value = ""; s.url = ""; autosize(); renderHint(); input.focus(); });
  root.querySelector("[data-composer]").addEventListener("submit", (e) => { e.preventDefault(); fetchNow(); });
  root.querySelector("[data-paste]").addEventListener("click", async () => {
    try {
      const text = isAndroid ? await nativePaste() : await navigator.clipboard.readText();
      if (!text.trim()) { toast("The clipboard is empty."); return; }
      input.value = text.trim();
      s.url = input.value;
      autosize(); renderHint();
      fetchNow();
    } catch {
      input.focus();
      toast("Your browser blocked clipboard access. Press Ctrl+V or long-press to paste.");
    }
  });

  function renderHint() {
    const urls = extractUrls(input.value);
    let html = "";
    if (urls.length > 1) {
      html = `<p class="hint">${icon("list", { size: 16 })}<span>${urls.length} links found. VidAud will fetch each one for you.</span></p>`;
    } else if (urls.length === 1) {
      const p = platformOfUrl(urls[0]);
      if (generic) {
        // Any site reads plain pages; YouTube and Instagram have their own tabs.
        if (p === "youtube" || p === "instagram") {
          html = `<p class="hint hint-warn">${icon("info", { size: 16 })}<span>This is a ${PLATFORM_NAME[p]} link. The ${PLATFORM_NAME[p]} tab reads it properly.</span><a href="#/${p}">Open ${PLATFORM_NAME[p]}</a></p>`;
        }
      } else if (p && catId !== "other" && p !== catId) {
        const target = p === "other" ? "other" : p;
        html = `<p class="hint hint-warn">${icon("info", { size: 16 })}<span>This looks like a ${p === "other" ? esc(hostOf(urls[0])) : PLATFORM_NAME[p]} link.</span><a href="#/${target}">Open ${p === "other" ? "Others" : PLATFORM_NAME[p]}</a></p>`;
      } else if (catId === "other" && p && p !== "other") {
        html = `<p class="hint">${icon("info", { size: 16 })}<span>This is a ${PLATFORM_NAME[p]} link. It works here, and the ${PLATFORM_NAME[p]} tab has the same options.</span></p>`;
      }
    }
    hintSlot.innerHTML = html;
  }

  // ---- fetching
  async function fetchNow(opts = {}) {
    const urls = extractUrls(input.value);
    if (!urls.length) {
      s.status = "error"; s.error = input.value.trim()
        ? "That doesn't look like a link. Links start with http:// or https://."
        : "Paste a link first."; s.errorCode = "bad_url";
      renderStage();
      return;
    }
    s.controller?.abort();
    const controller = (s.controller = new AbortController());
    s.status = "loading"; s.error = null; s.info = null;
    renderStage();
    // Most links read in a few seconds. If this one is slow, say so instead of looking stuck.
    const slowHint = setTimeout(() => {
      const line = controller === s.controller && s.status === "loading" ? stage.querySelector(".loading-text span") : null;
      if (line) line.textContent = "Still reading… the site is slow to answer. You can cancel and try again.";
    }, 8000);

    try {
      if (urls.length > 1) {
        s.info = {
          ok: true, is_batch: true, is_playlist: true, platform: catId, title: `${urls.length} links`, uploader: "", thumbnail: null,
          url: urls[0], entries: urls.map((u, i) => ({ index: i + 1, id: u, url: u, use_index: false, title: u, uploader: hostOf(u), thumbnail: null, duration: null, duration_string: "" })),
          video: [], audio: [], mp3: [], subtitles: [],
          generic,
        };
      } else {
        // A page can hold several videos, so Any site always reads it as a list.
        const allow = generic ? true : opts.playlist ?? (s.forcePlaylist || settings.get("allowPlaylist"));
        const info = await getInfo(urls[0], allow, controller.signal, { generic });
        info.requestedUrl = urls[0];
        info.generic = generic;
        (info.entries || []).forEach((e) => { if (e.info) e.info.generic = generic; });
        s.info = info;
      }
      if (controller !== s.controller) return;
      s.status = "ready";
      s.subs = new Set(); s.subFilter = "";
      s.sponsor = s.embedThumbnail = s.embedMetadata = null;
      s.embedSubs = false;
      if (!s.info.is_playlist) initSelection();
    } catch (err) {
      if (err?.name === "AbortError" || controller !== s.controller) return;
      s.status = "error";
      s.error = err instanceof ApiError ? err.message : "Something went wrong while reading that link.";
      s.errorCode = err.code || "";
    } finally {
      clearTimeout(slowHint);
    }
    renderStage();
  }

  function initSelection() {
    const info = s.info;
    const container = settings.get("container");
    s.sel = {
      video: bestVideo(info, container)?.key || null,
      audio: (bestAudio(info) || mp3Option(info))?.key || null,
    };
    const preset = settings.get("preset");
    s.preset = null;
    s.tab = info.video.length ? "video" : "audio";
    if (preset !== "choose" && !generic) applyPreset(preset); // Any site has no presets
  }

  function applyPreset(name) {
    const p = pickPreset(s.info, name, settings.get("container"));
    if (!p) return;
    s.preset = name;
    if (p.kind === "video") { s.tab = "video"; s.sel.video = p.option.key; }
    else { s.tab = "audio"; s.sel.audio = p.option.key; }
  }

  function current() {
    const info = s.info;
    if (s.tab === "subs") return { kind: "subs", option: null };
    if (s.tab === "video") return { kind: "video", option: findOption(info, "video", s.sel.video) };
    const key = s.sel.audio || "";
    const kind = key.startsWith("mp3-") ? "mp3" : "audio";
    return { kind, option: findOption(info, kind, key) };
  }

  // ---- stage rendering
  function renderStage() {
    if (disposed) return;
    if (s.status === "idle") {
      stage.innerHTML = idleHtml();
      bindDropZone(stage.querySelector("[data-dropzone]"), importUrls);
      return;
    }
    if (s.status === "loading") { stage.innerHTML = loadingHtml(); return; }
    if (s.status === "error") { stage.innerHTML = errorHtml(); return; }
    if (s.info?.is_playlist) { renderPlaylist(); return; }
    stage.innerHTML = resultHtml();
    fx.attach(stage.querySelector('[data-act="download"]'));
  }

  /** Links from a dropped file or dragged links go into the box and are fetched. */
  function importUrls(urls, { name = "" } = {}) {
    input.value = urls.join("\n");
    s.url = input.value;
    autosize(); renderHint();
    toast(name ? `${countLabel(urls.length)} loaded from ${name}.` : `${countLabel(urls.length)} added.`, { type: "success" });
    fetchNow();
  }

  function idleHtml() {
    return `
    <div class="idle">
      <div class="idle-art" aria-hidden="true"><i class="seg-vid"></i><i class="seg-aud"></i></div>
      <h2>${generic ? "Paste a page link to find its videos" : "Paste a link to get started"}</h2>
      <p>${generic
        ? "VidAud looks for video files on the page. File sizes show when the site reports them; many pages don't."
        : "VidAud reads the title, thumbnail and file sizes first, so you can choose the quality before anything downloads."}</p>
      <ul class="idle-points">
        <li><i class="dot-vid"></i><span><b>Video</b> sizes in white</span></li>
        <li><i class="dot-aud"></i><span><b>Audio</b> sizes in blue</span></li>
      </ul>
    </div>
    ${cat.dropZone ? dropZoneHtml() : ""}`;
  }

  function loadingHtml() {
    return `
    <div class="loading" role="status">
      <div class="duo" aria-hidden="true"><i class="seg-vid"></i><i class="seg-aud"></i></div>
      <div class="loading-text"><b>Reading the link…</b><span>Fetching the title, thumbnail and sizes</span></div>
      <button type="button" class="btn btn-quiet btn-sm" data-act="cancel-fetch">Cancel</button>
    </div>
    <div class="skeleton" aria-hidden="true">
      <div class="sk-thumb"></div>
      <div class="sk-lines"><i></i><i></i><i></i></div>
    </div>`;
  }

  function errorHtml() {
    const needsSetup = s.errorCode === "not_configured";
    return `
    <div class="notice notice-error" role="alert">
      <span class="notice-ic">${icon("alert", { size: 20 })}</span>
      <div class="notice-body">
        <b>${needsSetup ? "The download server isn't set up" : "Couldn't read that link"}</b>
        <p>${esc(s.error)}</p>
        <div class="notice-actions">
          ${needsSetup
            ? `<a class="btn btn-primary btn-sm" href="#/settings/server">Open server settings</a>`
            : s.errorCode !== "bad_url" ? `<button type="button" class="btn btn-ghost btn-sm" data-act="retry">${icon("retry", { size: 16 })}Try again</button>` : ""}
        </div>
      </div>
    </div>`;
  }

  function resultHtml() {
    const info = s.info;
    const platform = info.platform || catId;
    const counts = { video: info.video.length, audio: info.audio.length + info.mp3.length, subs: info.subtitles.length };
    const tabs = [["video", "Video", "film"], ["audio", "Audio", "music"], ["subs", "Subtitles", "captions"]].filter(([k]) => counts[k] > 0);
    const idx = Math.max(0, tabs.findIndex(([k]) => k === s.tab));
    const live = info.is_live;
    // Any site lists every format in one table instead of Video / Audio tabs.
    const hasFormats = generic ? info.video.length + info.audio.length > 0 : tabs.length > 0;

    return `
    <article class="result is-entering">
      <div class="result-head">
        <div class="result-thumb">
          ${thumbImg({
            primary: platform === "youtube" ? info.thumbnail : abs(info.thumbnail_proxy),
            fallback: platform === "youtube" ? abs(info.thumbnail_proxy) : info.thumbnail,
            alt: "",
          })}
          ${info.duration_string ? `<span class="duration">${esc(info.duration_string)}</span>` : ""}
        </div>
        <div class="result-meta">
          <h2 class="result-title">${esc(info.title)}</h2>
          <p class="result-sub">${info.uploader ? `<span>${esc(info.uploader)}</span>` : ""}<span class="tag">${esc(PLATFORM_NAME[platform] || "Web")}</span></p>
          ${live ? `<p class="notice-inline">${icon("info", { size: 16 })}Live streams can be downloaded once they have ended.</p>` : generic ? "" : presetHtml()}
        </div>
      </div>

      ${hasFormats ? `
      ${generic ? "" : `<div class="tabs" role="tablist" aria-label="Download type" style="--n:${tabs.length};--i:${idx}">
        ${tabs.map(([k, label, ic]) => `
          <button type="button" role="tab" class="tab" data-tab="${k}" aria-selected="${s.tab === k}">
            ${icon(ic, { size: 17 })}<span>${label}</span><em>${counts[k]}</em>
          </button>`).join("")}
        <span class="tab-ind" aria-hidden="true"></span>
      </div>`}
      <div class="panel" data-panel>${panelHtml()}</div>
      ${moreHtml()}
      <div class="actionbar" data-actionbar>${actionHtml()}</div>` : `
      <div class="notice notice-error"><span class="notice-ic">${icon("alert", { size: 20 })}</span><div class="notice-body"><b>${generic ? "No playable formats found" : "Nothing to download"}</b><p>${generic
        ? "This page has no video tag or .mp4 / .m3u8 file that VidAud can read. If the video only plays after you press play or sign in, it may not be reachable here."
        : "The site did not offer any downloadable video, audio or subtitles for this link."}</p></div></div>`}
    </article>`;
  }

  function presetHtml() {
    const items = [["best", "Best quality", "bolt"], ["smallest", "Smallest", "shrink"], ["audio", "Audio only", "music"]];
    return `<div class="seg" role="group" aria-label="Quick choice">
      ${items.map(([k, label, ic]) => `<button type="button" class="seg-btn" data-preset="${k}" aria-pressed="${s.preset === k}">${icon(ic, { size: 16 })}<span>${label}</span></button>`).join("")}
    </div>`;
  }

  // Any site: one table with Ext / Type / Resolution / Codec / Size, pick a row.
  function genericTableHtml() {
    const info = s.info;
    const rows = [
      ...info.video.map((o) => ({ kind: "video", o })),
      ...info.audio.map((o) => ({ kind: "audio", o })),
    ];
    const rowHtml = ({ kind, o }) => {
      const sz = optionSizes(kind, o);
      const lab = optionLabels(kind, o);
      const on = s.tab === kind && o.key === (kind === "video" ? s.sel.video : s.sel.audio);
      const res = kind === "video" ? (o.height ? `${o.height}p` : "Unknown") : "Audio only";
      return `
      <label class="grow ${on ? "is-selected" : ""}" data-kind="${kind}" data-key="${esc(o.key)}">
        <input class="sr-only" type="radio" name="gformat" value="${kind}|${esc(o.key)}" ${on ? "checked" : ""}>
        <span class="spec-mark" aria-hidden="true"></span>
        <span class="g-ext">${esc(lab.format || "?")}</span>
        <span class="g-type"><i class="${kind === "video" ? "dot-vid" : "dot-aud"}"></i>${kind === "video" ? "Video" : "Audio"}</span>
        <span class="g-res">${esc(res)}</span>
        <span class="g-codec">${esc((kind === "video" ? o.vcodec : o.acodec) || "Unknown")}</span>
        <span class="g-size">${sizeLabel(sz.total, sz.estimated)}</span>
      </label>`;
    };
    return `
      <div class="gtable" role="radiogroup" aria-label="Available formats">
        <div class="grow g-head" aria-hidden="true">
          <span></span><span class="g-ext">Ext</span><span class="g-type">Type</span><span class="g-res">Resolution</span><span class="g-codec">Codec</span><span class="g-size">Size</span>
        </div>
        ${rows.map(rowHtml).join("")}
      </div>
      <p class="muted g-note">Pages rarely say how big a video is, so sizes show Unknown unless the site reports them.</p>`;
  }

  function panelHtml() {
    if (generic) return genericTableHtml();
    if (s.tab === "video") return specList("video", s.info.video, s.sel.video);
    if (s.tab === "audio") {
      const audio = s.info.audio, mp3 = s.info.mp3;
      return `
        ${audio.length ? `<h3 class="group-title">Original audio</h3>${specList("audio", audio, s.sel.audio)}` : ""}
        ${mp3.length ? `<h3 class="group-title">Convert to MP3</h3>${specList("mp3", mp3, s.sel.audio)}` : ""}`;
    }
    return subsHtml();
  }

  function specList(kind, list, selectedKey) {
    const max = Math.max(1, ...list.map((o) => optionSizes(kind, o).total || 0));
    return `<div class="specs" role="radiogroup" aria-label="${kind === "video" ? "Video quality" : "Audio quality"}">
      ${list.map((o) => specRow(kind, o, max, o.key === selectedKey)).join("")}
    </div>`;
  }

  function specRow(kind, o, max, selected) {
    const sz = optionSizes(kind, o);
    const lab = optionLabels(kind, o);
    const known = Boolean(sz.total);
    const width = known ? Math.max(7, Math.round((sz.total / max) * 100)) : 100;
    let vFlex = 0, aFlex = 0;
    if (kind === "video") {
      if (sz.video && sz.audio) { vFlex = sz.video; aFlex = sz.audio; }
      else { vFlex = 1; }
    } else { aFlex = 1; }
    const tilde = sz.estimated;

    const sizes = kind === "video"
      ? `<span class="sz"><i class="dot-vid"></i>Video <b>${sizeLabel(sz.video || (sz.audio ? null : sz.total), tilde)}</b></span>
         <span class="sz"><i class="dot-aud"></i>Audio <b>${sz.audio ? sizeLabel(sz.audio, tilde) : o.has_audio ? "included" : "none"}</b></span>`
      : `<span class="sz"><i class="dot-aud"></i>Audio <b>${sizeLabel(sz.audio, tilde)}</b></span>`;

    const fps = kind === "video" && o.fps && o.fps > 30 ? `<small>${o.fps} fps</small>` : "";
    return `
    <label class="spec ${selected ? "is-selected" : ""}" data-key="${esc(o.key)}">
      <input class="sr-only" type="radio" name="spec-${kind}" value="${esc(o.key)}" ${selected ? "checked" : ""}>
      <span class="spec-mark" aria-hidden="true"></span>
      <span class="spec-title"><strong>${esc(lab.quality)}</strong>${fps}<span class="tag">${esc(lab.format)}</span>${lab.codecs ? `<span class="spec-codec">${esc(lab.codecs)}</span>` : ""}</span>
      <span class="spec-total">${known ? sizeLabel(sz.total, tilde) : "Unknown"}</span>
      <span class="spec-bar" aria-hidden="true"><i class="spec-fill ${known ? "" : "is-unknown"}" style="width:${width}%"><b class="seg-vid" style="flex:${vFlex}"></b><b class="seg-aud" style="flex:${aFlex}"></b></i></span>
      <span class="spec-sizes">${sizes}</span>
    </label>`;
  }

  function subsHtml() {
    const all = s.info.subtitles;
    const f = s.subFilter.trim().toLowerCase();
    const list = f ? all.filter((t) => t.name.toLowerCase().includes(f) || t.lang.toLowerCase().includes(f)) : all;
    const chosen = s.subs.size;
    return `
      <div class="subs-head">
        ${all.length > 10 ? `<label class="field field-sm"><span class="field-ic">${icon("search", { size: 16 })}</span><input type="search" data-subfilter placeholder="Find a language" value="${esc(s.subFilter)}" aria-label="Find a language"></label>` : `<p class="muted">Choose the languages to save as separate SRT files.</p>`}
        <span class="muted">${chosen} selected</span>
      </div>
      <div class="sub-grid">
        ${list.map((t) => {
          const id = `${t.lang}|${t.auto ? 1 : 0}`;
          return `<label class="sub-row ${s.subs.has(id) ? "is-selected" : ""}">
            <input class="sr-only" type="checkbox" value="${esc(id)}" ${s.subs.has(id) ? "checked" : ""}>
            <span class="check" aria-hidden="true">${icon("check", { size: 14 })}</span>
            <span class="sub-name">${esc(t.name)}</span>
            ${t.auto ? `<span class="tag">Auto</span>` : ""}
          </label>`;
        }).join("") || `<p class="muted">No language matches “${esc(s.subFilter)}”.</p>`}
      </div>`;
  }

  function moreHtml() {
    const info = s.info;
    const isYT = info.platform === "youtube";
    const cur = current();
    const eT = s.embedThumbnail ?? settings.get("embedThumbnail");
    const eM = s.embedMetadata ?? settings.get("embedMetadata");
    const sp = s.sponsor ?? settings.get("sponsorEnabled");
    const tpl = cur.kind === "video" ? settings.get("videoTemplate") : settings.get("audioTemplate");
    const file = previewFilename(tpl, cur.kind === "audio" || cur.kind === "mp3").replace(/Coastal Drive at Golden Hour/, info.title.slice(0, 60));
    return `
    <div class="more ${s.more ? "is-open" : ""}" data-more>
      <button type="button" class="more-toggle" data-act="toggle-more" aria-expanded="${s.more}">
        <span>More options</span>${icon("chevronDown", { size: 18 })}
      </button>
      <div class="more-body"><div class="more-inner">
        ${switchHtml("embedThumbnail", "Embed the thumbnail as cover art", eT)}
        ${switchHtml("embedMetadata", "Embed title and artist tags", eM)}
        ${info.subtitles.length ? switchHtml("embedSubs", `Embed selected subtitles in the video${s.subs.size ? ` (${s.subs.size})` : ""}`, s.embedSubs, !s.subs.size) : ""}
        ${isYT ? switchHtml("sponsor", settings.get("sponsorAction") === "remove" ? "Cut sponsor segments out" : "Mark sponsor segments as chapters", sp) : ""}
        <p class="file-preview"><span>Saved as</span><code>${esc(file)}</code></p>
      </div></div>
    </div>`;
  }

  function switchHtml(name, label, on, disabled = false) {
    return `<label class="switch ${disabled ? "is-disabled" : ""}"><input type="checkbox" data-opt="${name}" ${on ? "checked" : ""} ${disabled ? "disabled" : ""}><span class="switch-ui" aria-hidden="true"></span><span class="switch-label">${esc(label)}</span></label>`;
  }

  const scheduleButtonHtml = (disabled) =>
    `<button type="button" class="btn btn-ghost btn-lg btn-schedule" data-act="schedule" aria-label="Schedule download" title="Schedule download" ${disabled ? "disabled" : ""}>${icon("clock", { size: 19 })}<span>Schedule</span></button>`;

  function actionHtml() {
    const cur = current();
    if (cur.kind === "subs") {
      const n = s.subs.size;
      return `
        <div class="ab-info"><b>${n ? `${n} subtitle file${n === 1 ? "" : "s"}` : "No language chosen"}</b><span>SRT text files</span></div>
        ${scheduleButtonHtml(!n)}
        ${downloadButtonHtml("Download subtitles", { disabled: !n })}`;
    }
    const o = cur.option;
    if (!o) return `<div class="ab-info"><b>Choose a quality</b></div>`;
    const sz = optionSizes(cur.kind, o);
    const lab = optionLabels(cur.kind, o);
    const t = sz.estimated;
    let breakdown = "";
    if (cur.kind === "video") {
      breakdown = sz.audio
        ? `Video ${sizeLabel(sz.video, t)} + Audio ${sizeLabel(sz.audio, t)}`
        : o.has_audio ? `Video ${sizeLabel(sz.video || sz.total, t)}, audio included` : `Video ${sizeLabel(sz.video || sz.total, t)}, no audio`;
    } else breakdown = `Audio ${sizeLabel(sz.audio, t)}`;
    return `
      <div class="ab-info"><b>${esc(lab.quality)} ${esc(lab.format)}</b><span>${breakdown}</span></div>
      <div class="ab-total" title="Download size">${sz.total ? sizeLabel(sz.total, t) : "Size unknown"}</div>
      ${scheduleButtonHtml(s.info.is_live)}
      ${downloadButtonHtml("Download", { disabled: s.info.is_live })}`;
  }

  // The action bar is rebuilt whenever the choice changes; keep the button feedback on the new button.
  function paintBar() {
    const bar = stage.querySelector("[data-actionbar]");
    if (!bar) return;
    bar.innerHTML = actionHtml();
    fx.attach(bar.querySelector('[data-act="download"]'));
  }

  // ---- partial updates
  function refreshSelection() {
    const panel = stage.querySelector("[data-panel]");
    if (!panel) return;
    panel.querySelectorAll(".spec").forEach((row) => {
      const on = row.dataset.key === (s.tab === "video" ? s.sel.video : s.sel.audio);
      row.classList.toggle("is-selected", on);
      row.querySelector("input").checked = on;
    });
    panel.querySelectorAll(".grow[data-key]").forEach((row) => {
      const on = row.dataset.kind === s.tab && row.dataset.key === (s.tab === "video" ? s.sel.video : s.sel.audio);
      row.classList.toggle("is-selected", on);
      row.querySelector("input").checked = on;
    });
    stage.querySelectorAll("[data-preset]").forEach((b) => b.setAttribute("aria-pressed", String(s.preset === b.dataset.preset)));
    paintBar();
    const more = stage.querySelector("[data-more]");
    if (more) { const open = more.classList.contains("is-open"); more.outerHTML = moreHtml(); stage.querySelector("[data-more]").classList.toggle("is-open", open); }
  }

  function switchTab(tab) {
    if (s.tab === tab) return;
    s.tab = tab;
    const tabs = stage.querySelector(".tabs");
    const order = Array.from(tabs.querySelectorAll(".tab")).map((t) => t.dataset.tab);
    tabs.style.setProperty("--i", String(order.indexOf(tab)));
    tabs.querySelectorAll(".tab").forEach((t) => t.setAttribute("aria-selected", String(t.dataset.tab === tab)));
    const panel = stage.querySelector("[data-panel]");
    panel.classList.remove("is-swapping"); void panel.offsetWidth;
    panel.innerHTML = panelHtml();
    panel.classList.add("is-swapping");
    refreshSelection();
  }

  // ---- download and schedule
  /** The job and card for the current choice, or null if nothing is chosen. */
  function makeBuilt() {
    const cur = current();
    const info = s.info;
    if (cur.kind !== "subs" && !cur.option) return null;
    const subtitles = Array.from(s.subs).map((id) => { const [lang, auto] = id.split("|"); return { lang, auto: auto === "1" }; });
    const cfg = {
      ...settings.all(),
      embedThumbnail: s.embedThumbnail ?? settings.get("embedThumbnail"),
      embedMetadata: s.embedMetadata ?? settings.get("embedMetadata"),
      sponsorEnabled: s.sponsor ?? settings.get("sponsorEnabled"),
    };
    return buildJob({
      info, kind: cur.kind, option: cur.option, settings: cfg,
      extra: { subtitles, embedSubs: s.embedSubs && cur.kind !== "subs", url: info.requestedUrl || info.url },
    });
  }

  const viewQueue = { label: "View queue", onClick: () => { location.hash = "#/queue"; } };

  function download() {
    if (fx.isBusy()) return; // the last click is still being added; a second one would be a duplicate
    const op = fx.begin();
    if (!op) return;
    let built;
    try { built = makeBuilt(); } catch (err) { built = null; console.error(err); }
    if (!built) { op.fail(); toast("Choose a quality first.", { type: "error" }); return; }

    // Added = the server took the job. Failed = it could not be started.
    const item = enqueue(built, {
      accepted: () => op.succeed(),
      rejected: (err) => {
        op.fail();
        toast(`Could not start: ${err?.message || "the server did not accept it"}`, { type: "error", action: viewQueue });
      },
    });
    if (item.state === "queued") op.succeed(); // waiting for a free slot or paused; it is in the queue
    toast("Added to the queue", { type: "success", action: viewQueue });
  }

  async function schedule() {
    let built;
    try { built = makeBuilt(); } catch (err) { built = null; console.error(err); }
    if (!built) { toast("Choose a quality first.", { type: "error" }); return; }
    const at = await openScheduleDialog(built);
    if (!at) return;
    try {
      addScheduled(built, at);
      toast(`Scheduled for ${formatWhen(at)}`, { type: "success", action: viewQueue });
    } catch (err) {
      toast(err.message, { type: "error" });
    }
  }

  // ---- events
  stage.addEventListener("click", (e) => {
    const t = e.target.closest("[data-tab],[data-preset],[data-act]");
    if (!t) return;
    if (t.dataset.tab) return switchTab(t.dataset.tab);
    if (t.dataset.preset) { applyPreset(t.dataset.preset); const panel = stage.querySelector("[data-panel]"); const tabs = stage.querySelector(".tabs"); if (panel) { const order = Array.from(tabs.querySelectorAll(".tab")).map((x) => x.dataset.tab); tabs.style.setProperty("--i", String(order.indexOf(s.tab))); tabs.querySelectorAll(".tab").forEach((x) => x.setAttribute("aria-selected", String(x.dataset.tab === s.tab))); panel.innerHTML = panelHtml(); refreshSelection(); } return; }
    const act = t.dataset.act;
    if (act === "download") download();
    else if (act === "schedule") schedule();
    else if (act === "toggle-more") {
      s.more = !s.more;
      const more = stage.querySelector("[data-more]");
      more.classList.toggle("is-open", s.more);
      t.setAttribute("aria-expanded", String(s.more));
    } else if (act === "retry") fetchNow();
    else if (act === "cancel-fetch") { s.controller?.abort(); s.status = "idle"; renderStage(); }
  });

  stage.addEventListener("change", (e) => {
    const el = e.target;
    if (el.matches(".spec input")) {
      const key = el.value;
      if (s.tab === "video") s.sel.video = key; else s.sel.audio = key;
      s.preset = null;
      refreshSelection();
    } else if (el.matches(".grow input")) {
      // Any site: a row carries its own kind, so the choice sets the tab too.
      const [kind, ...rest] = el.value.split("|");
      const key = rest.join("|");
      if (kind === "video") s.sel.video = key; else s.sel.audio = key;
      s.tab = kind === "video" ? "video" : "audio";
      s.preset = null;
      refreshSelection();
    } else if (el.matches(".sub-row input")) {
      el.checked ? s.subs.add(el.value) : s.subs.delete(el.value);
      el.closest(".sub-row").classList.toggle("is-selected", el.checked);
      stage.querySelector(".subs-head .muted:last-child").textContent = `${s.subs.size} selected`;
      if (!s.subs.size) s.embedSubs = false;
      paintBar();
      const more = stage.querySelector("[data-more]");
      if (more) { const open = more.classList.contains("is-open"); more.outerHTML = moreHtml(); stage.querySelector("[data-more]").classList.toggle("is-open", open); }
    } else if (el.matches("[data-opt]")) {
      const name = el.dataset.opt;
      if (name === "embedSubs") s.embedSubs = el.checked;
      else if (name === "sponsor") s.sponsor = el.checked;
      else s[name] = el.checked;
    }
  });

  stage.addEventListener("input", (e) => {
    if (e.target.matches("[data-subfilter]")) {
      s.subFilter = e.target.value;
      const panel = stage.querySelector("[data-panel]");
      const pos = e.target.selectionStart;
      panel.innerHTML = subsHtml();
      const again = panel.querySelector("[data-subfilter]");
      if (again) { again.focus(); again.setSelectionRange(pos, pos); }
    }
  });

  // ---- playlists and batches
  async function renderPlaylist() {
    stage.innerHTML = `<div class="batch-host" data-batch></div>`;
    const { mountBatch } = await import("./batch.js");
    if (disposed) return;
    mountBatch(stage.querySelector("[data-batch]"), { info: s.info, catId });
  }

  autosize();
  renderHint();
  renderStage();

  if (s.pendingFetch) { s.pendingFetch = false; queueMicrotask(() => fetchNow()); }

  if (settings.get("autoPaste") && !s.url) {
    (isAndroid ? nativePaste() : navigator.clipboard?.readText?.()).then((text) => {
      const [first] = extractUrls(text || "");
      if (first && !input.value) { input.value = first; s.url = first; autosize(); renderHint(); fetchNow(); }
    }).catch(() => {});
  }
  if (!s.url && matchMedia("(hover: hover)").matches) input.focus({ preventScroll: true });

  return () => { disposed = true; };
}

export { formatBytes, formatDuration, isConfigured };
