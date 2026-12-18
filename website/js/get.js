// The Get page: finds the newest release and fills in the two download cards.
import { latestRelease, platform, formatBytes, RELEASES_URL } from "./release.js";

const os = platform();
const card = (k) => document.getElementById(`card-${k}`);

// mark the card that fits this device, and put it first on a phone
if (os === "windows" || os === "android") {
  const c = card(os);
  c.classList.add("is-yours");
  c.querySelector(".gt-badge").hidden = false;
  if (os === "android") c.style.order = "-1";
} else {
  document.getElementById("otherOs").hidden = false;
}

const dateText = (d) => (d ? d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "");

latestRelease().then((r) => {
  for (const k of ["windows", "android"]) {
    const a = r[k];
    const meta = document.querySelector(`[data-meta="${k}"]`);
    const btn = document.querySelector(`a[data-dl="${k}"]`);
    if (!a) {
      meta.textContent = "Not in this release yet";
      btn.href = r.page || RELEASES_URL;
      continue;
    }
    btn.href = a.url;
    const size = formatBytes(a.size);
    const label = document.querySelector(`[data-label="${k}"]`);
    if (label && size) label.textContent = `${k === "windows" ? "Download for Windows" : "Download for Android"} (${size})`;
    meta.textContent = [`Version ${r.version}`, size, dateText(r.date)].filter(Boolean).join(" · ");
  }
  document.querySelectorAll("[data-version]").forEach((el) => { el.textContent = r.version; });
}).catch(() => {
  document.querySelectorAll("[data-meta]").forEach((el) => { el.textContent = "No published version found yet. The button opens the releases page."; });
  document.querySelectorAll("[data-version]").forEach((el) => { el.closest(".badge")?.remove(); });
});

// copy buttons for the direct links
document.querySelectorAll("[data-copy]").forEach((b) => {
  b.addEventListener("click", async () => {
    const text = document.getElementById(b.dataset.copy).textContent.trim();
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch { /* fall through */ }
    if (!ok) {
      const range = document.createRange(); range.selectNodeContents(document.getElementById(b.dataset.copy));
      const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
      try { ok = document.execCommand("copy"); } catch { /* ignore */ }
    }
    const old = b.innerHTML;
    b.textContent = ok ? "Copied" : "Press Ctrl+C";
    setTimeout(() => { b.innerHTML = old; }, 1600);
  });
});
