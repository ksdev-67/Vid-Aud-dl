// Settings store (localStorage, optionally mirrored to the cloud) and a tiny event bus.
import { lsGet, lsSet } from "./utils.js";

const KEY = "vidaud:settings";

export const SPONSOR_CATEGORIES = [
  ["sponsor", "Sponsors"],
  ["selfpromo", "Self-promotion"],
  ["interaction", "Subscribe reminders"],
  ["intro", "Intros"],
  ["outro", "Outros"],
  ["preview", "Previews and recaps"],
  ["music_offtopic", "Off-topic music"],
  ["filler", "Filler"],
];

export const DEFAULTS = {
  theme: "dark", // dark | light | system
  apiBase: "",
  railCollapsed: false,

  preset: "choose", // choose | best | smallest | audio
  container: "mp4", // preferred video container: mp4 | webm
  autoSave: true,
  concurrency: 2,
  allowPlaylist: false,
  embedThumbnail: false,
  embedMetadata: false,
  videoTemplate: "%(title).150s [%(height)sp].%(ext)s",
  audioTemplate: "%(title).150s [%(abr)skbps].%(ext)s",
  restrictFilenames: false,
  autoPaste: false,

  sponsorEnabled: false,
  sponsorAction: "mark", // mark | remove
  sponsorCategories: ["sponsor", "selfpromo", "interaction", "intro", "outro"],

  notifications: false,
  notifySound: true,
  notifyQueueAdded: false,
  notifyComplete: true,
  notifyError: true,
  notifyQueueDone: true,
};

// Keys that stay on this device even when cloud sync is on.
export const DEVICE_ONLY = new Set(["apiBase", "railCollapsed"]);

let data = { ...DEFAULTS };
const stored = lsGet(KEY, {}) || {};
for (const k of Object.keys(DEFAULTS)) if (k in stored) data[k] = stored[k];

const listeners = new Set();
let syncHandler = null;

export const settings = {
  get: (key) => data[key],
  all: () => ({ ...data }),

  set(patch) {
    const changed = {};
    for (const [k, v] of Object.entries(patch)) {
      if (k in DEFAULTS && JSON.stringify(data[k]) !== JSON.stringify(v)) {
        data[k] = v;
        changed[k] = v;
      }
    }
    if (!Object.keys(changed).length) return;
    lsSet(KEY, data);
    listeners.forEach((fn) => fn(changed, data));
    if (syncHandler) {
      const cloudPatch = Object.fromEntries(Object.entries(changed).filter(([k]) => !DEVICE_ONLY.has(k)));
      if (Object.keys(cloudPatch).length) syncHandler(cloudPatch);
    }
  },

  /** Apply settings that came from the cloud without sending them back. */
  mergeRemote(remote) {
    if (!remote || typeof remote !== "object") return;
    const changed = {};
    for (const [k, v] of Object.entries(remote)) {
      if (k in DEFAULTS && !DEVICE_ONLY.has(k) && JSON.stringify(data[k]) !== JSON.stringify(v)) {
        data[k] = v;
        changed[k] = v;
      }
    }
    if (!Object.keys(changed).length) return;
    lsSet(KEY, data);
    listeners.forEach((fn) => fn(changed, data));
  },

  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  setSyncHandler(fn) { syncHandler = fn; },
};

// ---- theme
const media = window.matchMedia ? window.matchMedia("(prefers-color-scheme: light)") : null;

export function resolvedTheme() {
  const t = settings.get("theme");
  if (t === "system") return media && media.matches ? "light" : "dark";
  return t === "light" ? "light" : "dark";
}

export function applyTheme() {
  const theme = resolvedTheme();
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "light" ? "#f2f4f9" : "#080b14");
}

media?.addEventListener?.("change", () => { if (settings.get("theme") === "system") applyTheme(); });
settings.subscribe((changed) => { if ("theme" in changed) applyTheme(); });

// ---- event bus
const target = new EventTarget();
export const bus = {
  on(name, fn) {
    const handler = (e) => fn(e.detail);
    target.addEventListener(name, handler);
    return () => target.removeEventListener(name, handler);
  },
  emit(name, detail) { target.dispatchEvent(new CustomEvent(name, { detail })); },
};
