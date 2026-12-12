// The Windows app opens this page with its own downloader running on the same PC.
// The app puts the downloader's address and a private key on `window.__VIDAUD_DESKTOP__`
// before any of this code runs. In a normal browser it is not there and nothing changes.
const info = typeof window !== "undefined" ? window.__VIDAUD_DESKTOP__ : null;

export const isDesktop = Boolean(info && info.url && info.token);
export const desktop = isDesktop ? info : null;

/** The key is what stops a website in another tab from using the downloader on this PC. */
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
