// VidAud: boot, routing, shell behaviour.
import { cloud, initCloud, loadRemoteSettings, onCloud, saveRemoteSettings } from "./firebase.js";
import { initButtonPressMotion, setRollingText } from "./fx.js";
import { isAndroid, isDesktop } from "./desktop.js";
import { icon } from "./icons.js";
import { prefill, mountDownloader } from "./downloader.js";
import { mountQueuePage, enqueue } from "./queue.js";
import { canInstall, dismissInstall, installDismissed, isInstalled, isIos, promptInstall, registerServiceWorker } from "./pwa.js";
import { DEVICE_ONLY, applyTheme, bus, settings } from "./state.js";
import { startDueNow, startScheduler } from "./schedule.js";
import { installThumbFallbacks, toast } from "./ui.js";
import { countLabel, readUrlFile } from "./urlfile.js";
import { extractUrls, platformOfUrl } from "./utils.js";

applyTheme();
installThumbFallbacks();
registerServiceWorker();
initButtonPressMotion();
if (isDesktop) document.querySelectorAll("[data-web-only]").forEach((el) => el.remove()); // the app is already installed

const shell = document.getElementById("shell");
const view = document.getElementById("view");
const tabbar = document.getElementById("tabbar");

// ------------------------------------------------------------------ icons
document.querySelectorAll("[data-icon]").forEach((el) => {
  const size = el.classList.contains("rail-toggle") ? 20 : el.closest(".topbar") ? 22 : el.closest(".tabbar") ? 22 : 20;
  el.innerHTML = icon(el.dataset.icon, { size });
});

// ------------------------------------------------------------- side rail
const railToggle = document.getElementById("rail-toggle");
function setRail(collapsed) {
  shell.classList.toggle("is-collapsed", collapsed);
  railToggle.setAttribute("aria-label", collapsed ? "Expand sidebar" : "Collapse sidebar");
  railToggle.setAttribute("aria-expanded", String(!collapsed));
}
setRail(Boolean(settings.get("railCollapsed")));
railToggle.addEventListener("click", () => settings.set({ railCollapsed: !shell.classList.contains("is-collapsed") }));
settings.subscribe((changed) => { if ("railCollapsed" in changed) setRail(changed.railCollapsed); });

// ------------------------------------------------------------ queue badge
const badges = document.querySelectorAll("[data-queue-badge]");
let lastCount = 0;
bus.on("queue:count", (n) => {
  badges.forEach((b) => {
    b.hidden = n === 0;
    setRollingText(b, n);
    if (n > lastCount) { b.classList.remove("is-pop"); void b.offsetWidth; b.classList.add("is-pop"); }
  });
  lastCount = n;
});

// ----------------------------------------------------------------- routing
const TAB_ORDER = ["youtube", "instagram", "other", "queue", "history"];
const DOWNLOAD_PAGES = ["youtube", "instagram", "other", "generic"];
let dispose = null;

function parseHash() {
  const [name, sub = ""] = location.hash.replace(/^#\/?/, "").split("?")[0].split("/");
  return { name: name || "youtube", sub };
}

async function route() {
  const { name, sub } = parseHash();
  const known = [...TAB_ORDER, "generic", "settings", ...(isDesktop ? [] : ["get"])];
  const current = known.includes(name) ? name : "youtube";
  if (current !== name) { history.replaceState(null, "", "#/youtube"); }

  try { dispose?.(); } catch (e) { console.warn(e); }
  dispose = null;

  // The phone tab bar has five slots, so Any site shares the Others tab (they have a switch on the page).
  const tabKey = current === "generic" ? "other" : current;
  document.querySelectorAll("[data-route]").forEach((a) => {
    const key = a.closest("#tabbar") ? tabKey : current;
    if (a.dataset.route === key) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  });
  const idx = TAB_ORDER.indexOf(tabKey);
  if (idx >= 0) { tabbar.style.setProperty("--i", String(idx)); tabbar.removeAttribute("data-none"); }
  else tabbar.setAttribute("data-none", "");

  const page = document.createElement("div");
  page.className = "page";
  view.classList.remove("is-entering"); void view.offsetWidth;
  view.replaceChildren(page);
  view.classList.add("is-entering");
  window.scrollTo({ top: 0 });

  const titles = { youtube: "YouTube", instagram: "Instagram", other: "Others", generic: "Any site", get: "Get the app", queue: "Queue", history: "History", settings: "Settings" };
  document.title = `${titles[current]} · VidAud`;

  try {
    if (DOWNLOAD_PAGES.includes(current)) {
      dispose = mountDownloader(page, current);
    } else if (current === "queue") {
      dispose = mountQueuePage(page);
    } else if (current === "history") {
      const { mountHistory } = await import("./history.js");
      if (view.firstElementChild === page) dispose = mountHistory(page);
    } else if (current === "get") {
      const { mountGetApp } = await import("./getapp.js");
      if (view.firstElementChild === page) dispose = mountGetApp(page);
    } else if (current === "settings") {
      const { mountSettings } = await import("./settings.js");
      if (view.firstElementChild === page) dispose = mountSettings(page, sub);
    }
  } catch (err) {
    console.error(err);
    page.innerHTML = `<div class="notice notice-error" role="alert"><span class="notice-ic">${icon("alert", { size: 20 })}</span><div class="notice-body"><b>This page didn't load</b><p>Check your connection and reload the page.</p></div></div>`;
  }
}

// Android: a link shared to VidAud (from YouTube, Instagram, the browser...) opens on the right page.
function openSharedLink(text) {
  const [link] = extractUrls(text || "");
  if (!link) return;
  const cat = platformOfUrl(link) || "other";
  prefill(cat, link);
  if (location.hash === `#/${cat}`) route(); else location.hash = `#/${cat}`;
}
window.vidaudShared = openSharedLink;
if (isAndroid) {
  const shared = new URLSearchParams(location.search).get("shared");
  if (shared) { history.replaceState(null, "", location.pathname + location.hash); openSharedLink(shared); }
}

window.addEventListener("hashchange", route);
route();

// ---------------------------------------------------------- cloud + sync
let synced = false;
onCloud((c) => {
  if (c.state !== "online" || c.createdAtMs == null || synced) return;
  synced = true;
  const remote = loadRemoteSettings();
  if (remote) settings.mergeRemote(remote);
  else {
    const all = settings.all();
    DEVICE_ONLY.forEach((k) => delete all[k]);
    saveRemoteSettings(all);
  }
  settings.setSyncHandler(saveRemoteSettings);
});
initCloud();

// Scheduled downloads start from here once the queue exists.
// On the phone, tapping the "scheduled download is ready" notification opens the app with ?due=1.
const openedForDue = isAndroid && new URLSearchParams(location.search).has("due");
if (openedForDue) history.replaceState(null, "", location.pathname + location.hash);
window.vidaudDue = startDueNow;
startScheduler(enqueue, { dueNow: openedForDue });

// ---------------------------------------------------------- install pop-up
const installBar = document.getElementById("install-bar");

function renderInstallBar() {
  const ios = isIos();
  const show = !isInstalled() && !installDismissed() && (canInstall() || ios);
  if (!show) { installBar.hidden = true; installBar.innerHTML = ""; return; }
  if (!installBar.hidden) return;
  installBar.innerHTML = `
    <div class="install-inner">
      <span class="install-ic">${icon("download", { size: 20 })}</span>
      <div class="install-text">
        <b>Install VidAud</b>
        <span>${canInstall()
          ? "Open it like an app, full screen, from your home screen or desktop."
          : "Tap the Share button, then Add to Home Screen, to open it like an app."}</span>
      </div>
      <div class="install-actions">
        <button type="button" class="btn btn-quiet btn-sm" data-install="dismiss">${canInstall() ? "Not now" : "Got it"}</button>
        ${canInstall() ? `<button type="button" class="btn btn-primary btn-sm" data-install="go">Install</button>` : ""}
      </div>
    </div>`;
  installBar.hidden = false;
}

installBar.addEventListener("click", async (e) => {
  const act = e.target.closest("[data-install]")?.dataset.install;
  if (act === "dismiss") { dismissInstall(); renderInstallBar(); }
  else if (act === "go") {
    const result = await promptInstall();
    if (result === "accepted") toast("VidAud is being added to your device.", { type: "success" });
    if (result === "accepted" || result === "dismissed") dismissInstall(); // either way, don't ask again right now
    renderInstallBar();
  }
});
bus.on("install:available", renderInstallBar);
setTimeout(renderInstallBar, 2500); // gives the browser time to offer installation first

// ------------------------------------------------- shortcuts, drop, network
document.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const key = e.key.toLowerCase();
  if (key === "k") {
    e.preventDefault();
    const input = document.querySelector("textarea[name=url]");
    if (input) { input.focus(); input.select(); } else location.hash = "#/youtube";
  } else if (key === "b") {
    e.preventDefault();
    settings.set({ railCollapsed: !shell.classList.contains("is-collapsed") });
  }
});

// Files and links can be dropped anywhere. Without this, the browser would open a dropped file and leave VidAud.
["dragenter", "dragover"].forEach((t) => window.addEventListener(t, (e) => {
  if (e.dataTransfer && Array.from(e.dataTransfer.types || []).some((x) => x === "Files" || x === "text/uri-list" || x === "text/plain")) e.preventDefault();
}));
function openWith(target, urls) {
  prefill(target, urls.join("\n"));
  if (location.hash === `#/${target}`) route(); else location.hash = `#/${target}`;
}
window.addEventListener("drop", async (e) => {
  const files = Array.from(e.dataTransfer?.files || []);
  if (files.length) {
    e.preventDefault();
    if (files.length > 1) { toast("Please drop only one file.", { type: "error" }); return; }
    try {
      const { urls, name } = await readUrlFile(files[0]);
      const here = parseHash().name;
      openWith(DOWNLOAD_PAGES.includes(here) ? here : "other", urls);
      toast(`${countLabel(urls.length)} loaded from ${name}.`, { type: "success" });
    } catch (err) {
      toast(err.message || "That file could not be read.", { type: "error" });
    }
    return;
  }
  const text = e.dataTransfer?.getData("text/uri-list") || e.dataTransfer?.getData("text/plain") || "";
  const urls = extractUrls(text);
  if (!urls.length) return;
  e.preventDefault();
  const p = platformOfUrl(urls[0]);
  // On the Any site page, ordinary links stay there.
  const target = parseHash().name === "generic" && (!p || p === "other") ? "generic" : p || "other";
  openWith(target, urls);
});

window.addEventListener("offline", () => toast("You're offline. Fetching and downloading will resume when you reconnect.", { type: "error" }));
window.addEventListener("online", () => toast("Back online.", { type: "success" }));

export { cloud };
