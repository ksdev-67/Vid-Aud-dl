// Shared behaviour: the scroll-linked menu bar, the phone menu, scroll reveal and the screenshot viewer.
import { latestRelease, platform, RELEASES_URL, formatBytes } from "./release.js";

const root = document.documentElement;
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---- menu bar: full-width at the top, a floating pill once you scroll
const nav = document.getElementById("siteNav");
if (nav) {
  // --p (0 = full-width bar, 1 = floating pill) eases towards the scroll position, so even a quick jump
  // glides instead of snapping. It is time-based, so it feels the same at 60 and 120 Hz.
  const target = () => Math.min(1, Math.max(0, window.scrollY / 150));
  let cur = target(), running = false, last = 0;
  const paint = () => nav.style.setProperty("--p", cur.toFixed(4));
  const step = (now) => {
    const dt = Math.min(64, now - last || 16);
    last = now;
    const goal = target();
    cur += (goal - cur) * (1 - Math.exp(-dt / 110));
    if (Math.abs(goal - cur) < 0.001) { cur = goal; running = false; } else { requestAnimationFrame(step); }
    paint();
  };
  const kick = () => {
    if (reduce) { cur = target(); paint(); return; }
    if (!running) { running = true; last = performance.now(); requestAnimationFrame(step); }
  };
  addEventListener("scroll", kick, { passive: true });
  paint();
}

// ---- phone menu
const btn = document.getElementById("menuBtn");
const menu = document.getElementById("mobileMenu");
if (btn && menu) {
  const set = (open) => { menu.classList.toggle("is-open", open); btn.setAttribute("aria-expanded", String(open)); };
  btn.addEventListener("click", () => set(!menu.classList.contains("is-open")));
  menu.addEventListener("click", (e) => { if (e.target.closest("a")) set(false); });
  addEventListener("keydown", (e) => { if (e.key === "Escape") set(false); });
  addEventListener("click", (e) => { if (!e.target.closest(".nav-shell")) set(false); });
}

// ---- reveal on scroll (only when scripts run; reduced motion shows everything)
if ("IntersectionObserver" in window && !reduce) {
  root.classList.add("reveal-on");
  const io = new IntersectionObserver((entries) => {
    entries.forEach((en) => { if (en.isIntersecting) { en.target.classList.add("in"); io.unobserve(en.target); } });
  }, { rootMargin: "0px 0px -8% 0px", threshold: 0.08 });
  document.querySelectorAll(".reveal").forEach((el) => io.observe(el));
}

// ---- screenshot viewer: tabs for the device, thumbnails for the screens
document.querySelectorAll("[data-gallery]").forEach((gal) => {
  const tabs = [...gal.querySelectorAll('[role="tab"]')];
  const panels = [...gal.querySelectorAll('[role="tabpanel"]')];
  const select = (tab) => {
    tabs.forEach((t) => t.setAttribute("aria-selected", String(t === tab)));
    panels.forEach((p) => { p.hidden = p.id !== tab.getAttribute("aria-controls"); });
  };
  tabs.forEach((t) => t.addEventListener("click", () => select(t)));
  tabs.forEach((t, i) => t.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const n = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
    n.focus(); select(n);
  }));
  panels.forEach((panel) => {
    const figs = [...panel.querySelectorAll("figure")];
    const bar = panel.querySelector(".thumbs");
    if (!bar || figs.length < 2) return;
    const show = (i) => {
      figs.forEach((f, k) => { f.hidden = k !== i; });
      [...bar.children].forEach((b, k) => b.setAttribute("aria-pressed", String(k === i)));
    };
    figs.forEach((f, i) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "thumb"; b.textContent = f.dataset.label || `Screen ${i + 1}`;
      b.addEventListener("click", () => show(i));
      bar.appendChild(b);
    });
    show(0);
  });
  // phones open on the Android tab
  const wanted = platform() === "android" ? tabs.find((t) => t.dataset.device === "android") : tabs[0];
  select(wanted || tabs[0]);
});

// ---- the right download button first, and the real version number once it is known
const dl = document.querySelectorAll("[data-dl]");
if (dl.length) {
  const os = platform();
  dl.forEach((a) => { a.href = RELEASES_URL; }); // until a release is found, the releases page
  latestRelease().then((r) => {
    document.querySelectorAll("[data-version]").forEach((el) => { el.textContent = r.version; });
    document.querySelectorAll("[data-announce]").forEach((el) => { el.textContent = `VidAud ${r.version} is out`; });
    document.querySelectorAll('[data-dl="windows"]').forEach((a) => { if (r.windows) a.href = r.windows.url; });
    document.querySelectorAll('[data-dl="android"]').forEach((a) => { if (r.android) a.href = r.android.url; });
    document.querySelectorAll('[data-size="windows"]').forEach((el) => { if (r.windows) el.textContent = formatBytes(r.windows.size); });
    document.querySelectorAll('[data-size="android"]').forEach((el) => { if (r.android) el.textContent = formatBytes(r.android.size); });
  }).catch(() => {});
  // the button for this device is the white one and comes first
  document.querySelectorAll("[data-primary-os]").forEach((group) => {
    const first = os === "android" ? "android" : "windows";
    group.querySelectorAll("[data-dl]").forEach((a) => {
      const primary = a.dataset.dl === first;
      a.classList.toggle("btn-ghost", !primary);
      a.style.order = primary ? "-1" : "0";
    });
  });
}
