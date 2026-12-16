// The Windows and Android apps open this page with their own downloader running on the same
// device. The Windows app puts the downloader's address and a private key on
// `window.__VIDAUD_DESKTOP__`; the Android app offers the same through `window.VidAudNative.config()`.
// Both exist before any of this code runs. In a normal browser neither is there and nothing changes.
const native = typeof window !== "undefined" ? window.VidAudNative : null;
let info = typeof window !== "undefined" ? window.__VIDAUD_DESKTOP__ : null;
if (!info && native && typeof native.config === "function") {
  try { info = JSON.parse(native.config()); } catch { info = null; }
}

/** True inside the Windows or Android app (the built-in downloader). */
export const isDesktop = Boolean(info && info.url && info.token);
export const isAndroid = isDesktop && info.platform === "android";
export const desktop = isDesktop ? info : null;
/** "PC" or "phone", for wording. */
export const deviceName = isAndroid ? "phone" : "PC";

/** Android only: open a saved file in the video or music app. Resolves false if no app can play it. */
export const nativeOpen = async (uri) => Boolean(native?.openFile?.(uri));
/** Android only: the text on the clipboard (the browser's own clipboard access is blocked inside the app). */
export const nativePaste = async () => String(native?.paste?.() ?? "");
/** Android only: the share sheet for a saved file. */
export const nativeShare = async (uri) => Boolean(native?.shareFile?.(uri));

/** Android only: tells the phone which scheduled downloads are waiting, so it can say "ready" when one is due. */
export const nativeSchedule = (items) => { try { native?.setSchedule?.(JSON.stringify(items)); } catch { /* not in the app */ } };

/** The key is what stops a website in another tab (or another app) from using the downloader on this device. */
export const desktopHeaders = () => (isDesktop ? { "X-VidAud-Token": info.token } : {});

let ready = null;

/**
 * The downloader starts a moment after the window opens (a second or two, longer the very
 * first time antivirus scans it). Wait for it instead of showing an error.
 */
export function whenServerReady() {
  if (!isDesktop) return Promise.resolve();
  if (!ready) {
    ready = (async () => {
      const until = Date.now() + 60000;
      for (;;) {
        try {
          const res = await fetch(`${info.url}/api/health`, { cache: "no-store", headers: desktopHeaders() });
          if (res.ok) return;
        } catch { /* not listening yet */ }
        if (Date.now() > until) throw new Error("timeout");
        await new Promise((r) => setTimeout(r, 400));
      }
    })();
    ready.catch(() => { ready = null; }); // a later action may try again
  }
  return ready;
}
