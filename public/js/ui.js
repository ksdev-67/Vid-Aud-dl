// UI primitives: toasts, dialogs, modals, thumbnails.
import { icon } from "./icons.js";
import { esc } from "./utils.js";

const overlayRoot = () => document.getElementById("overlay-root");

// ------------------------------------------------------------------ toasts
export function toast(message, { type = "info", action = null, duration = 3800 } = {}) {
  const host = document.getElementById("toasts");
  if (!host) return;
  while (host.children.length >= 3) host.firstElementChild.remove();

  const el = document.createElement("div");
  el.className = `toast toast-${type}`;
  el.setAttribute("role", type === "error" ? "alert" : "status");
  const glyph = type === "error" ? "alert" : type === "success" ? "check" : "info";
  el.innerHTML = `<span class="toast-ic">${icon(glyph, { size: 18 })}</span><span class="toast-msg">${esc(message)}</span>${
    action ? `<button type="button" class="toast-action">${esc(action.label)}</button>` : ""
  }`;
  host.appendChild(el);

  const close = () => {
    if (!el.isConnected) return;
    el.classList.add("is-leaving");
    setTimeout(() => el.remove(), 220);
  };
  el.querySelector(".toast-action")?.addEventListener("click", () => { action.onClick?.(); close(); });
  setTimeout(close, type === "error" ? Math.max(duration, 6000) : duration);
  return close;
}

// ------------------------------------------------------------------ modals
let openCount = 0;

export function openModal({ html, className = "", label = "Dialog", onClose, dismissible = true }) {
  const previous = document.activeElement;
  const backdrop = document.createElement("div");
  backdrop.className = "backdrop";
  backdrop.innerHTML = `<div class="modal ${className}" role="dialog" aria-modal="true" aria-label="${esc(label)}" tabindex="-1">${html}</div>`;
  overlayRoot().appendChild(backdrop);
  const modal = backdrop.firstElementChild;
  document.documentElement.classList.add("modal-open");
  openCount++;

  let closed = false;
  const close = (result) => {
    if (closed) return;
    closed = true;
    document.removeEventListener("keydown", onKey, true);
    backdrop.classList.add("is-leaving");
    setTimeout(() => {
      backdrop.remove();
      if (--openCount <= 0) { openCount = 0; document.documentElement.classList.remove("modal-open"); }
      previous?.focus?.({ preventScroll: true });
    }, 180);
    onClose?.(result);
  };

  const focusables = () =>
    Array.from(modal.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'))
      .filter((n) => n.offsetParent !== null);

  function onKey(e) {
    if (e.key === "Escape" && dismissible) { e.stopPropagation(); close(false); return; }
    if (e.key !== "Tab") return;
    const items = focusables();
    if (!items.length) { e.preventDefault(); return; }
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  document.addEventListener("keydown", onKey, true);
  if (dismissible) {
    backdrop.addEventListener("mousedown", (e) => { if (e.target === backdrop) close(false); });
  }
  modal.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => close(false)));
  requestAnimationFrame(() => (focusables()[0] || modal).focus({ preventScroll: true }));
  return { el: modal, close };
}

export function confirmDialog({ title, message, confirmLabel = "Confirm", cancelLabel = "Cancel", danger = false }) {
  return new Promise((resolve) => {
    let answer = false;
    const { el, close } = openModal({
      label: title,
      className: "dialog",
      onClose: () => resolve(answer),
      html: `
        <h2 class="dialog-title">${esc(title)}</h2>
        <p class="dialog-msg">${esc(message)}</p>
        <div class="dialog-actions">
          <button type="button" class="btn btn-ghost" data-close>${esc(cancelLabel)}</button>
          <button type="button" class="btn ${danger ? "btn-danger-solid" : "btn-primary"}" data-ok>${esc(confirmLabel)}</button>
        </div>`,
    });
    el.querySelector("[data-ok]").addEventListener("click", () => { answer = true; close(true); });
  });
}

// -------------------------------------------------------------- thumbnails
/** <img> markup with a fallback chain handled by the global error listener. */
export function thumbImg({ primary, fallback, alt = "", cls = "" }) {
  if (!primary && !fallback) return `<span class="thumb-empty ${cls}">${icon("film", { size: 22 })}</span>`;
  const src = primary || fallback;
  const fb = primary && fallback && primary !== fallback ? ` data-fallback="${esc(fallback)}"` : "";
  return `<img class="thumb-img ${cls}" src="${esc(src)}"${fb} alt="${esc(alt)}" loading="lazy" decoding="async" referrerpolicy="no-referrer">`;
}

function onImageFailed(img) {
  if (img.dataset.fallback) {
    const next = img.dataset.fallback;
    delete img.dataset.fallback;
    img.src = next;
    return;
  }
  if (img.dataset.textFallback !== undefined) {
    const span = document.createElement("span");
    span.className = img.dataset.textFallbackClass || "";
    span.textContent = img.dataset.textFallback;
    img.replaceWith(span);
    return;
  }
  if (img.classList.contains("thumb-img")) {
    const holder = document.createElement("span");
    holder.className = `thumb-empty ${img.className.replace("thumb-img", "")}`;
    holder.innerHTML = icon("film", { size: 22 });
    img.replaceWith(holder);
  }
}

export function installThumbFallbacks() {
  document.addEventListener(
    "error",
    (e) => { if (e.target instanceof HTMLImageElement) onImageFailed(e.target); },
    true
  );
  // Images that already failed before this script ran (such as ks.png).
  document.querySelectorAll("img").forEach((img) => {
    if (img.complete && img.naturalWidth === 0 && img.getAttribute("src")) onImageFailed(img);
  });
}
