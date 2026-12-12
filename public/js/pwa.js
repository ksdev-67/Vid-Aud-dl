// Install prompt and service worker registration.
import { bus } from "./state.js";
import { lsGet, lsSet } from "./utils.js";
import { isDesktop } from "./desktop.js";

let deferred = null;

const DISMISS_KEY = "vidaud:install-dismissed";
const DISMISS_DAYS = 14;

/** iPhone and iPad Safari have no install prompt; people add the app from the Share menu. */
export const isIos = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

export function installDismissed() {
  const at = Number(lsGet(DISMISS_KEY, 0));
  return Boolean(at) && Date.now() - at < DISMISS_DAYS * 86400000;
}
export const dismissInstall = () => lsSet(DISMISS_KEY, Date.now());

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferred = e;
  bus.emit("install:available", true);
});

window.addEventListener("appinstalled", () => {
  deferred = null;
  bus.emit("install:available", false);
});

export const canInstall = () => Boolean(deferred);
export const isInstalled = () =>
  isDesktop || window.matchMedia?.("(display-mode: standalone)").matches || window.navigator.standalone === true;

export async function promptInstall() {
  if (!deferred) return "unavailable";
  deferred.prompt();
  const { outcome } = await deferred.userChoice;
  deferred = null;
  bus.emit("install:available", false);
  return outcome;
}

export function registerServiceWorker() {
  if (isDesktop || !("serviceWorker" in navigator)) return;
  if (location.protocol !== "https:" && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch((err) => console.warn("[vidaud] service worker failed", err));
  });
}
