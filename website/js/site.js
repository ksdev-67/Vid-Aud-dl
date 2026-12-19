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

// ---- cards: glide up and tilt gently towards the cursor (mouse only, same easing as the menu bar)
if (!reduce && matchMedia("(hover: hover) and (pointer: fine)").matches) {
  const SEL = ".feature, .card.glass, .privacy-item, .platform-tile, .method, .cl-card, .gt-card";
  const cards = new Map(); // element -> { x, y, h (current), tx, ty, th (target) }
  let current = null, raf = 0, last = 0;
  const rest = (el) => { el.style.transform = ""; el.style.transition = ""; el.style.willChange = ""; cards.delete(el); };
  const frame = (now) => {
    const dt = Math.min(64, now - last || 16);
    last = now;
    const k = 1 - Math.exp(-dt / 110);
    for (const [el, s] of cards) {
      s.x += (s.tx - s.x) * k; s.y += (s.ty - s.y) * k; s.h += (s.th - s.h) * k;
      if (s.th === 0 && s.h < 0.003) { rest(el); continue; }
      const m = s.max * s.h;
      el.style.transform = `perspective(1100px) translate3d(0, ${(-5 * s.h).toFixed(2)}px, 0) rotateX(${(-s.y * m).toFixed(3)}deg) rotateY(${(s.x * m).toFixed(3)}deg) scale(${(1 + 0.012 * s.h).toFixed(4)})`;
    }
    raf = cards.size ? requestAnimationFrame(frame) : 0;
  };
  const wake = () => { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } };
  const leave = () => { if (current) { const s = cards.get(current); if (s) s.th = 0; current = null; wake(); } };
  document.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse") return;
    const el = e.target instanceof Element ? e.target.closest(SEL) : null;
    if (el !== current) {
      leave();
      current = el;
      if (el) {
        let s = cards.get(el);
        if (!s) {
          s = { x: 0, y: 0, h: 0, tx: 0, ty: 0, th: 1, max: 4 };
          cards.set(el, s);
          el.style.transition = "opacity .6s, background-color .2s, border-color .2s, box-shadow .3s"; // no CSS transition on transform: the loop eases it
          el.style.willChange = "transform";
        }
        s.th = 1;
      }
    }
    if (el) {
      const r = el.getBoundingClientRect(), s = cards.get(el);
      s.tx = ((e.clientX - r.left) / r.width) * 2 - 1;
      s.ty = ((e.clientY - r.top) / r.height) * 2 - 1;
      s.max = Math.max(1.2, Math.min(5, 1800 / r.width));
      wake();
    }
  }, { passive: true });
  document.documentElement.addEventListener("mouseleave", leave);
  addEventListener("blur", leave);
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
