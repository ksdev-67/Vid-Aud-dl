// Settings: appearance, downloads, extras, notifications, server, account and About.
import { APP_VERSION, DEFAULT_API_BASE } from "./config.js";
import { cloud, getStats, historyStore, onCloud } from "./firebase.js";
import { apiBase, health, isConfigured, revealInFolder } from "./api.js";
import { deviceName, isAndroid, isDesktop } from "./desktop.js";
import { icon } from "./icons.js";
import { enableNotifications, notify } from "./notify.js";
import { canInstall, isInstalled, promptInstall } from "./pwa.js";
import { DEFAULTS, DEVICE_ONLY, SPONSOR_CATEGORIES, bus, settings } from "./state.js";
import { confirmDialog, toast } from "./ui.js";
import { FILENAME_PRESETS, copyText, debounce, esc, formatBytes, previewFilename } from "./utils.js";

const TABS = [
  ["appearance", "Appearance", "palette"],
  ["downloads", "Downloads", "download"],
  ["extras", "Extras", "sparkle"],
  ["notifications", "Notifications", "bell"],
  ["server", "Server", "server"],
  ["account", "Account", "user"],
  ["about", "About", "info"],
];

// ---------------------------------------------------------------- builders
const row = (title, desc, control, attrs = "") =>
  `<div class="s-row" ${attrs}><div class="s-text"><b>${esc(title)}</b>${desc ? `<p>${esc(desc)}</p>` : ""}</div><div class="s-control">${control}</div></div>`;

const toggle = (key, title, desc = "", attrs = "") =>
  row(title, desc, `<label class="switch"><input type="checkbox" data-set="${key}" ${settings.get(key) ? "checked" : ""} aria-label="${esc(title)}"><span class="switch-ui" aria-hidden="true"></span></label>`, attrs);

const choice = (key, title, desc, options, attrs = "") =>
  row(title, desc, `<div class="seg" role="group" aria-label="${esc(title)}">${options.map(([v, label]) =>
    `<button type="button" class="seg-btn" data-seg="${key}" data-value="${esc(String(v))}" aria-pressed="${String(settings.get(key)) === String(v)}"><span>${esc(label)}</span></button>`).join("")}</div>`, attrs);

const selectRow = (key, title, desc, options) =>
  row(title, desc, `<span class="select"><select data-set="${key}" aria-label="${esc(title)}">${options.map(([v, label]) =>
    `<option value="${esc(String(v))}" ${String(settings.get(key)) === String(v) ? "selected" : ""}>${esc(label)}</option>`).join("")}</select>${icon("chevronDown", { size: 16 })}</span>`);

const group = (title, body) => `<section class="s-group">${title ? `<h2>${esc(title)}</h2>` : ""}<div class="s-card">${body}</div></section>`;

// -------------------------------------------------------------------- tabs
function appearance() {
  const t = settings.get("theme");
  const card = (v, label) => `
    <button type="button" class="theme-card" data-theme-pick="${v}" aria-pressed="${t === v}">
      <span class="theme-prev theme-${v}" aria-hidden="true"><i class="seg-vid"></i><i class="seg-aud"></i></span>
      <span>${label}</span>
    </button>`;
  return `
    ${group("Theme", `<div class="theme-row" role="group" aria-label="Theme">${card("dark", "Dark")}${card("light", "Light")}${card("system", "Match device")}</div>`)}
    ${group("Layout", toggle("railCollapsed", "Compact sidebar", "Show only icons in the side menu on large screens. Ctrl+B toggles it."))}`;
}

function downloads() {
  const vt = settings.get("videoTemplate"), at = settings.get("audioTemplate");
  return `
    ${group("Quality", `
      ${selectRow("preset", "Quick choice", "What VidAud selects after it reads a link. You can always change it before downloading.", [["choose", "Best, and let me change it"], ["best", "Best quality"], ["smallest", "Smallest file"], ["audio", "Audio only"]])}
      ${choice("container", "Preferred video format", "Used when a quality is offered in more than one format.", [["mp4", "MP4"], ["webm", "WebM"]])}
    `)}
    ${group("Behaviour", `
      ${isDesktop ? "" : toggle("autoSave", "Save files automatically", "Start saving as soon as a download is ready. Turn off to press Save file yourself.")}
      ${choice("concurrency", "Downloads at once", "More at once is faster, but uses more of the server.", [[1, "1"], [2, "2"], [3, "3"], [4, "4"]])}
      ${toggle("allowPlaylist", "Open playlists", "When a link belongs to a playlist, list every video in it.")}
      ${toggle("autoPaste", "Paste from clipboard", "Fill the link box with a copied link when you open a download page.")}
    `)}
    ${group("Tags", `
      ${toggle("embedThumbnail", "Embed the thumbnail", "Adds the cover image inside the file.")}
      ${toggle("embedMetadata", "Embed title and artist", "Writes the title, channel and date into the file.")}
    `)}
    ${group("File names", `
      <div class="s-block">
        <label class="s-label" for="tpl-video">Video file name</label>
        <div class="tpl-row">
          <input id="tpl-video" class="input" data-set="videoTemplate" value="${esc(vt)}" spellcheck="false" autocomplete="off">
          <span class="select select-sm"><select data-preset-for="videoTemplate" aria-label="Video file name presets"><option value="">Presets</option>${FILENAME_PRESETS.video.map((p) => `<option value="${esc(p.value)}">${esc(p.label)}</option>`).join("")}</select>${icon("chevronDown", { size: 16 })}</span>
        </div>
        <p class="s-preview">Saved as <code data-preview="videoTemplate">${esc(previewFilename(vt, false))}</code></p>
      </div>
      <div class="s-block">
        <label class="s-label" for="tpl-audio">Audio file name</label>
        <div class="tpl-row">
          <input id="tpl-audio" class="input" data-set="audioTemplate" value="${esc(at)}" spellcheck="false" autocomplete="off">
          <span class="select select-sm"><select data-preset-for="audioTemplate" aria-label="Audio file name presets"><option value="">Presets</option>${FILENAME_PRESETS.audio.map((p) => `<option value="${esc(p.value)}">${esc(p.label)}</option>`).join("")}</select>${icon("chevronDown", { size: 16 })}</span>
        </div>
        <p class="s-preview">Saved as <code data-preview="audioTemplate">${esc(previewFilename(at, true))}</code></p>
      </div>
      ${toggle("restrictFilenames", "Plain file names", "Use only letters, numbers and underscores, which suits older devices and shared drives.")}
    `)}
    <div class="s-actions"><button type="button" class="btn btn-ghost btn-sm" data-act="reset-defaults">Reset settings</button></div>`;
}

function extras() {
  const cats = settings.get("sponsorCategories");
  return `
    ${group("Sponsor segments (YouTube)", `
      ${toggle("sponsorEnabled", "Handle sponsor segments", "Uses the community SponsorBlock database for YouTube videos.")}
      <div data-depends="sponsorEnabled">
        ${choice("sponsorAction", "What to do with them", "Marking keeps the video whole and adds chapters. Cutting removes the segments.", [["mark", "Mark as chapters"], ["remove", "Cut out"]])}
        <div class="s-block">
          <p class="s-label">Segments to handle</p>
          <div class="chips">
            ${SPONSOR_CATEGORIES.map(([k, label]) => `<label class="chip ${cats.includes(k) ? "is-on" : ""}"><input class="sr-only" type="checkbox" data-sponsor="${k}" ${cats.includes(k) ? "checked" : ""}><span class="check" aria-hidden="true">${icon("check", { size: 12 })}</span>${esc(label)}</label>`).join("")}
          </div>
        </div>
      </div>
    `)}
    <p class="muted s-foot">Subtitles are chosen per download, on the Subtitles tab of any video you fetch.</p>`;
}

function notifications() {
  const supported = "Notification" in window;
  const perm = supported ? Notification.permission : "unsupported";
  const note = !supported ? "This browser does not support notifications."
    : perm === "denied" ? "Notifications are blocked for this site in your browser settings."
    : perm === "granted" ? "Notifications are allowed on this device." : "Your browser will ask for permission when you turn this on.";
  return `
    ${group("Alerts", `
      ${toggle("notifications", "Show notifications", note)}
      <div data-depends="notifications">
        ${toggle("notifyComplete", "When a download is ready")}
        ${toggle("notifyError", "When a download fails")}
        ${toggle("notifyQueueDone", "When the whole queue is finished")}
        ${toggle("notifyQueueAdded", "When something is added to the queue")}
        ${toggle("notifySound", "Play a short sound")}
      </div>
    `)}
    <div class="s-actions"><button type="button" class="btn btn-ghost btn-sm" data-act="test-notify">${icon("bell", { size: 16 })}Send a test</button></div>`;
}

// What the download server needs. `h` is the /api/health answer; undefined = not checked yet, null = unreachable.
const COMPONENTS = [
  {
    id: "ytdlp", icon: "terminal", name: "yt-dlp",
    about: "Reads links and fetches the video and audio.",
    found: (h) => (h.yt_dlp && h.yt_dlp !== "unknown" ? h.yt_dlp : ""),
    commands: [["Any system", 'pip install -U "yt-dlp[default]"']],
  },
  {
    id: "ffmpeg", icon: "film", name: "FFmpeg",
    about: "Merges video with audio and converts to MP3.",
    found: (h) => (h.ffmpeg ? "Installed" : ""),
    commands: [["Windows", "winget install Gyan.FFmpeg"], ["macOS", "brew install ffmpeg"], ["Linux", "sudo apt install ffmpeg"]],
  },
];

function componentsHtml(h) {
  return COMPONENTS.map((c) => {
    const found = h ? c.found(h) : "";
    const state = h === undefined ? "idle" : found ? "ok" : "bad";
    const badge = state === "ok" ? `<span class="tag tag-ok">${c.id === "ytdlp" ? `Found ${esc(found)}` : "Found"}</span>`
      : state === "bad" ? `<span class="tag tag-warn">${h === null ? "Unknown" : "Missing"}</span>`
      : `<span class="tag">Not checked</span>`;
    const cmds = state === "ok" ? "" : `
      <div class="dep-cmds">${c.commands.map(([os, cmd]) => `
        <div class="dep-cmd"><span>${esc(os)}</span><code>${esc(cmd)}</code>
          <button type="button" class="btn btn-quiet btn-sm" data-copy="${esc(cmd)}" aria-label="Copy the ${esc(os)} command for ${esc(c.name)}">${icon("copy", { size: 15 })}Copy</button></div>`).join("")}
      </div>`;
    return `
    <div class="dep dep-${state}" data-dep="${c.id}">
      <span class="dep-ic" aria-hidden="true">${icon(c.icon, { size: 20 })}</span>
      <div class="dep-main">
        <div class="dep-top"><b>${esc(c.name)}</b>${badge}</div>
        <p>${esc(c.about)}</p>
        ${h === null ? `<p class="muted">The server could not be reached, so VidAud cannot tell.</p>` : ""}
        ${cmds}
      </div>
    </div>`;
  }).join("");
}

function serverDesktop() {
  return `
    ${group("Built-in downloader", `
      <div class="s-block">
        <p class="s-help">VidAud runs its own downloader on this ${deviceName}. Links and files go straight between this ${deviceName} and the site you download from.</p>
        <label class="s-label">Saved files go to</label>
        <div class="tpl-row save-dir-row">
          <code class="save-dir" data-save-dir>…</code>
          ${isAndroid ? "" : `<button type="button" class="btn btn-primary btn-sm" data-act="open-save-folder">${icon("folder", { size: 16 })}Open folder</button>`}
        </div>
        <div class="s-result" data-server-result aria-live="polite"></div>
      </div>
    `)}
    ${group("Required components", `
      <div class="s-block">
        <p class="s-help">These come with VidAud. If one shows as missing, reinstall VidAud.</p>
        <div class="dep-list" data-deps>${componentsHtml(undefined)}</div>
        <div class="s-actions-inline"><button type="button" class="btn btn-ghost btn-sm" data-act="test-server">${icon("retry", { size: 16 })}Check again</button></div>
      </div>
    `)}`;
}

function server() {
  if (isDesktop) return serverDesktop();
  return `
    ${group("Download server", `
      <div class="s-block">
        <p class="s-help">VidAud's downloader runs on a server you host. Paste its address here; setup steps are in the README. On a PC you can run the server on the same computer and use http://127.0.0.1:7860.</p>
        <label class="s-label" for="api-base">Server address</label>
        <div class="tpl-row">
          <input id="api-base" class="input" data-set="apiBase" inputmode="url" spellcheck="false" autocomplete="off" autocapitalize="off" placeholder="${esc(DEFAULT_API_BASE)}" value="${esc(settings.get("apiBase"))}">
          <button type="button" class="btn btn-primary btn-sm" data-act="test-server">${icon("bolt", { size: 16 })}Test</button>
        </div>
        <div class="s-result" data-server-result aria-live="polite"></div>
      </div>
    `)}
    ${group("Required components", `
      <div class="s-block">
        <p class="s-help">These two programs run on the machine that hosts the server, not in this browser. Run the commands there if one is missing.</p>
        <div class="dep-list" data-deps>${componentsHtml(undefined)}</div>
        <div class="s-actions-inline"><button type="button" class="btn btn-ghost btn-sm" data-act="test-server">${icon("retry", { size: 16 })}Check again</button></div>
      </div>
    `)}
    <div class="s-actions"><button type="button" class="btn btn-quiet btn-sm" data-act="use-default">Use the built-in address</button></div>`;
}

function accountShell() {
  return `
    ${group("This account", `<div data-account-body><div class="s-block"><p class="muted">Loading…</p></div></div>`)}
    ${group("Your data", `
      ${row("Clear history and stats", "Removes your download history and counters from this account. Saved files are not touched.", `<button type="button" class="btn btn-ghost btn-sm btn-danger" data-act="wipe-history">${icon("trash", { size: 16 })}Clear</button>`)}
    `)}`;
}

function about() {
  const installable = canInstall();
  return `
    <section class="about">
      <div class="about-id">
        <img class="about-icon" src="mainimg.png" alt="" width="84" height="84" data-text-fallback="VA" data-text-fallback-class="about-icon about-icon-fallback">
        <div>
          <span class="wordmark about-wordmark" role="img" aria-label="VidAud"><span class="wm-vid">Vid</span><span class="wm-aud">Aud</span></span>
          <p class="muted">Version ${esc(APP_VERSION)}</p>
        </div>
      </div>
      <p class="about-lead">Download videos and audio from YouTube, Instagram and over a thousand other sites. Check the title, thumbnail and file sizes first.</p>
    </section>
    ${group("", `
      <div class="byline">
        <img class="byks-mark byks-lg" src="ks.png" alt="KS" width="48" height="48" data-text-fallback="KS" data-text-fallback-class="byks-mark byks-lg">
        <div class="byline-text"><b>By KS</b><span>Developer and owner: Kaviru Sadil</span></div>
      </div>
      ${isInstalled() ? row("Installed", "VidAud is running as an app on this device.", `<span class="tag">Installed</span>`)
        : row("Install the app", installable ? "Add VidAud to your home screen or desktop for a full-screen app." : "Use your browser's menu and choose Install or Add to Home Screen.", installable ? `<button type="button" class="btn btn-primary btn-sm" data-act="install">${icon("download", { size: 16 })}Install</button>` : "", 'data-install-row')}
    `)}
    <div class="only-pointer">${group("Shortcuts", `
      ${row("Focus the link box", "", `<kbd>Ctrl</kbd><kbd>K</kbd>`)}
      ${row("Collapse the sidebar", "", `<kbd>Ctrl</kbd><kbd>B</kbd>`)}
      ${row("Drop a link anywhere", "Drag a link onto the window and VidAud opens the right tab.", "")}
    `)}</div>
    <p class="muted s-foot">Only download content you own or have permission to save. VidAud is an independent tool and is not affiliated with YouTube, Instagram or any other site.</p>`;
}

const RENDER = { appearance, downloads, extras, notifications, server, account: accountShell, about };

// -------------------------------------------------------------------- mount
export function mountSettings(root, sub) {
  let tab = RENDER[sub] ? sub : "appearance";
  const offs = [];

  root.innerHTML = `
    <header class="page-head">
      <span class="page-badge">${icon("settings", { size: 22 })}</span>
      <div class="page-titles"><h1>Settings</h1><p>Changes save as you make them</p></div>
    </header>
    <div class="s-tabs" role="tablist" aria-label="Settings sections" data-tabs>
      ${TABS.map(([id, label, ic]) => `<button type="button" role="tab" class="s-tab" data-tab="${id}" aria-selected="${id === tab}">${icon(ic, { size: 17 })}<span>${label}</span></button>`).join("")}
    </div>
    <div class="s-body" data-body></div>`;

  const body = root.querySelector("[data-body]");
  const tabs = root.querySelector("[data-tabs]");

  function show(id, replace = true) {
    tab = id;
    tabs.querySelectorAll(".s-tab").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === id)));
    body.classList.remove("is-swapping"); void body.offsetWidth;
    body.innerHTML = RENDER[id]();
    body.classList.add("is-swapping");
    applyDepends();
    if (replace) history.replaceState(null, "", `#/settings/${id}`);
    const active = tabs.querySelector('[aria-selected="true"]');
    active?.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
    if (id === "account") loadAccount();
    if (id === "server" && isConfigured()) checkComponents();
  }

  // Quietly asks the server what it has, so the component cards are filled in on open.
  async function checkComponents() {
    try {
      const h = await health(apiBase());
      if (tab === "server") paintComponents(h);
    } catch {
      if (tab === "server") paintComponents(null);
    }
  }

  function applyDepends() {
    body.querySelectorAll("[data-depends]").forEach((el) => { el.classList.toggle("is-off", !settings.get(el.dataset.depends)); el.inert = !settings.get(el.dataset.depends); });
  }

  // ---- generic controls
  const updatePreview = (key) => {
    const el = body.querySelector(`[data-preview="${key}"]`);
    if (el) el.textContent = previewFilename(settings.get(key), key === "audioTemplate");
  };
  const saveText = debounce((key, value) => { settings.set({ [key]: value }); }, 350);

  body.addEventListener("input", (e) => {
    const el = e.target;
    if (el.matches('input[data-set]')) {
      const key = el.dataset.set;
      if (key === "apiBase") { saveText(key, el.value.trim()); return; }
      if (key.endsWith("Template")) {
        const v = el.value;
        const el2 = body.querySelector(`[data-preview="${key}"]`);
        if (el2) el2.textContent = previewFilename(v, key === "audioTemplate");
        saveText(key, v);
      }
    }
  });

  body.addEventListener("change", async (e) => {
    const el = e.target;
    if (el.matches('input[type="checkbox"][data-set]')) {
      const key = el.dataset.set;
      if (key === "notifications" && el.checked) {
        const perm = await enableNotifications();
        if (perm !== "granted") {
          el.checked = false;
          toast(perm === "denied" ? "Notifications are blocked in your browser settings for this site." : "Notifications are not available here.", { type: "error" });
          return;
        }
      }
      settings.set({ [key]: el.checked });
      applyDepends();
    } else if (el.matches("select[data-set]")) {
      settings.set({ [el.dataset.set]: el.value });
    } else if (el.matches("[data-preset-for]")) {
      if (!el.value) return;
      const key = el.dataset.presetFor;
      settings.set({ [key]: el.value });
      const input = body.querySelector(`input[data-set="${key}"]`);
      if (input) input.value = el.value;
      updatePreview(key);
      el.value = "";
    } else if (el.matches("[data-sponsor]")) {
      const set = new Set(settings.get("sponsorCategories"));
      el.checked ? set.add(el.dataset.sponsor) : set.delete(el.dataset.sponsor);
      settings.set({ sponsorCategories: Array.from(set) });
      el.closest(".chip").classList.toggle("is-on", el.checked);
    }
  });

  root.addEventListener("click", async (e) => {
    const tabBtn = e.target.closest("[data-tab]");
    if (tabBtn) { show(tabBtn.dataset.tab); return; }

    const seg = e.target.closest("[data-seg]");
    if (seg) {
      const key = seg.dataset.seg;
      let value = seg.dataset.value;
      if (key === "concurrency") value = Number(value);
      settings.set({ [key]: value });
      seg.parentElement.querySelectorAll("[data-seg]").forEach((b) => b.setAttribute("aria-pressed", String(b === seg)));
      return;
    }
    const theme = e.target.closest("[data-theme-pick]");
    if (theme) {
      settings.set({ theme: theme.dataset.themePick });
      body.querySelectorAll("[data-theme-pick]").forEach((b) => b.setAttribute("aria-pressed", String(b === theme)));
      return;
    }

    const copy = e.target.closest("[data-copy]");
    if (copy) {
      toast((await copyText(copy.dataset.copy)) ? "Command copied." : "Could not copy. Select the command and copy it.", { type: "success" });
      return;
    }
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (!act) return;
    if (act === "test-server") testServer();
    else if (act === "open-save-folder") {
      revealInFolder().catch((err) => toast(err?.message || "Could not open the folder.", { type: "error" }));
    } else if (act === "use-default") {
      settings.set({ apiBase: "" });
      const input = body.querySelector('[data-set="apiBase"]');
      if (input) input.value = "";
      toast(isConfigured() ? "Using the built-in server address." : "The built-in address is still a placeholder. Enter your own server address.", { type: isConfigured() ? "success" : "info" });
    } else if (act === "test-notify") {
      if (!settings.get("notifications")) { toast("Turn on notifications first.", { type: "info" }); return; }
      notify("done", "VidAud test", "Notifications are working.");
      toast("Test sent.", { type: "success" });
    } else if (act === "reset-defaults") {
      const ok = await confirmDialog({ title: "Reset settings?", message: "Every setting on this page goes back to its default. Your history is not affected.", confirmLabel: "Reset" });
      if (!ok) return;
      const keep = Object.fromEntries(Array.from(DEVICE_ONLY).map((k) => [k, settings.get(k)]));
      settings.set({ ...DEFAULTS, ...keep });
      show(tab, false);
      toast("Settings reset.", { type: "success" });
    } else if (act === "install") {
      const res = await promptInstall();
      if (res === "accepted") toast("VidAud was added to your device.", { type: "success" });
    } else if (act === "copy-uid") {
      toast((await copyText(cloud.uid || "")) ? "Account ID copied." : "Could not copy.", { type: "success" });
    } else if (act === "wipe-history") {
      const ok = await confirmDialog({ title: "Clear history and stats?", message: "Your download history and counters are removed from this account. Saved files are not touched.", confirmLabel: "Clear", danger: true });
      if (!ok) return;
      try { await historyStore.clear(); toast("History and stats cleared.", { type: "success" }); loadAccount(); }
      catch { toast("Could not clear your data.", { type: "error" }); }
    }
  });

  const paintComponents = (h) => {
    const dir = body.querySelector("[data-save-dir]");
    if (dir) dir.textContent = isAndroid ? "Videos: Movies/VidAud. Audio: Music/VidAud." : (h?.save_dir || "Downloads\\VidAud");
    const deps = body.querySelector("[data-deps]");
    if (deps) deps.innerHTML = componentsHtml(h);
  };

  async function testServer() {
    const out = body.querySelector("[data-server-result]");
    const input = body.querySelector('[data-set="apiBase"]');
    const value = (input?.value || "").trim();
    if (value !== settings.get("apiBase")) settings.set({ apiBase: value });
    if (!isConfigured()) { out.innerHTML = `<p class="res res-bad">${icon("alert", { size: 16 })}Enter your server address first.</p>`; paintComponents(undefined); return; }
    out.innerHTML = `<p class="res"><i class="spinner" aria-hidden="true"></i>Contacting ${esc(apiBase())}…</p>`;
    try {
      const h = await health(apiBase());
      paintComponents(h);
      const yes = (v) => (v ? "Yes" : "No");
      out.innerHTML = `
        <p class="res res-ok">${icon("check", { size: 16 })}Connected. The server is ready.</p>
        <dl class="kv">
          <div><dt>Server version</dt><dd>${esc(h.version)}</dd></div>
          <div><dt>yt-dlp</dt><dd>${esc(h.yt_dlp)}</dd></div>
          <div><dt>ffmpeg (merging, MP3)</dt><dd>${yes(h.ffmpeg)}</dd></div>
          <div><dt>YouTube script runtime</dt><dd>${esc(h.js_runtime || "Not found")}</dd></div>
          <div><dt>Needs sign-in</dt><dd>${yes(h.auth_required)}</dd></div>
          <div><dt>Cookies loaded</dt><dd>${yes(h.cookies)}</dd></div>
          <div><dt>Proxy</dt><dd>${yes(h.proxy)}</dd></div>
          <div><dt>Largest file</dt><dd>${formatBytes(h.max_filesize)}</dd></div>
          <div><dt>Files kept for</dt><dd>${Math.round(h.file_ttl_seconds / 60)} minutes</dd></div>
        </dl>
        ${!h.ffmpeg ? `<p class="res res-bad">${icon("alert", { size: 16 })}ffmpeg is missing, so merged video and MP3 will fail.</p>` : ""}
        ${!h.js_runtime ? `<p class="res res-bad">${icon("alert", { size: 16 })}No JavaScript runtime found. YouTube downloads may fail until Deno or Node is installed on the server.</p>` : ""}`;
    } catch (err) {
      paintComponents(null);
      out.innerHTML = `<p class="res res-bad">${icon("alert", { size: 16 })}Could not reach that address. Check it, and that the server is running and allows this site.</p>`;
    }
  }

  async function loadAccount() {
    const target = body.querySelector("[data-account-body]");
    if (!target) return;
    const stats = await getStats().catch(() => ({ downloads: 0, bytes: 0 }));
    if (!body.contains(target)) return;
    const online = cloud.state === "online";
    const status = cloud.state === "online"
      ? `<span class="tag tag-ok">Synced</span>` : cloud.state === "connecting" ? `<span class="tag">Connecting</span>` : `<span class="tag ${isDesktop ? "" : "tag-warn"}">This device only</span>`;
    const created = cloud.createdAtMs ? new Date(cloud.createdAtMs).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" }) : "";
    target.innerHTML = `
      ${row("Sync", online ? "Your history and settings follow you on any device that uses this account." : (isDesktop ? `History and settings are saved on this ${deviceName}.` : "History and settings are saved in this browser only."), status)}
      ${cloud.error && !online ? `<div class="s-block"><p class="res res-bad">${icon("alert", { size: 16 })}${esc(cloud.error)}</p></div>` : ""}
      ${row("Account ID", "An anonymous ID, with no name or email attached.", cloud.uid ? `<span class="uid">${esc(cloud.uid.slice(0, 8))}…${esc(cloud.uid.slice(-4))}</span><button type="button" class="icon-btn" data-act="copy-uid" aria-label="Copy account ID">${icon("copy", { size: 18 })}</button>` : `<span class="muted">Not signed in</span>`)}
      ${created ? row("Created", "", `<span class="s-value">${esc(created)}</span>`) : ""}
      ${row("Downloads", "", `<span class="s-value">${stats.downloads.toLocaleString()}</span>`)}
      ${row("Total saved", "", `<span class="s-value">${stats.bytes ? formatBytes(stats.bytes) : "0 B"}</span>`)}`;
  }

  offs.push(onCloud(() => { if (tab === "account") loadAccount(); }));
  offs.push(bus.on("install:available", () => { if (tab === "about") show("about", false); }));
  offs.push(settings.subscribe((changed) => {
    // Another tab or the cloud changed something: reflect it without rebuilding the page.
    if (changed && ("theme" in changed)) {
      body.querySelectorAll("[data-theme-pick]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.themePick === settings.get("theme"))));
    }
  }));

  show(tab, false);
  return () => offs.forEach((off) => { try { off(); } catch { /* ignore */ } });
}
