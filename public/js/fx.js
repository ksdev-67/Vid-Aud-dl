// Small motion helpers: the Download button's pending / added / failed
// feedback, rolling counter text, and a press effect that also works on touch.
import { icon } from "./icons.js";
import { esc } from "./utils.js";

const reduced = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

// ------------------------------------------------------------ download button
const MIN_PENDING = 380;   // long enough to be seen, short enough not to nag
const SUCCESS_HOLD = 1300;
const ERROR_HOLD = 1900;

const GLYPH = {
  idle: () => icon("download", { size: 19 }),
  pending: () => '<i class="spinner" aria-hidden="true"></i>',
  success: () => icon("check", { size: 19 }),
  error: () => icon("alert", { size: 19 }),
};
const WORDS = { pending: "Adding…", success: "Added", error: "Failed" };

/** The markup of a Download button that createButtonFx() can drive. */
export function downloadButtonHtml(label, { disabled = false } = {}) {
  return `<button type="button" class="btn btn-primary btn-lg dl-btn" data-act="download" data-fx="idle" data-idle-label="${esc(label)}" ${disabled ? "disabled" : ""}>
    <span class="fx-ic" aria-hidden="true">${GLYPH.idle()}</span><span class="fx-label">${esc(label)}</span></button>`;
}

/**
 * One controller per page. The action bar is re-rendered when the selection
 * changes, so call attach(button) after each render and the current state is
 * painted onto the new button.
 *
 *   const op = fx.begin();        // null while the last click is still pending
 *   op.succeed() / op.fail(err)   // call when the queue reports back
 */
export function createButtonFx() {
  let btn = null;
  let state = "idle";
  let pending = false;
  let token = 0;
  let holdTimer = 0;

  const paint = () => {
    if (!btn?.isConnected) return;
    const ic = btn.querySelector(".fx-ic");
    const label = btn.querySelector(".fx-label");
    if (!ic || !label) return;
    btn.dataset.fx = state;
    btn.setAttribute("aria-busy", String(state === "pending"));
    ic.innerHTML = GLYPH[state]();
    const text = state === "idle" ? btn.dataset.idleLabel || "Download" : WORDS[state];
    if (label.textContent !== text) {
      label.textContent = text;
      label.classList.remove("is-swapping");
      void label.offsetWidth;
      if (!reduced()) label.classList.add("is-swapping");
    }
  };

  const set = (next) => { state = next; paint(); };

  return {
    attach(el) { btn = el || null; paint(); },
    isBusy: () => pending,
    begin() {
      if (pending) return null;
      pending = true;
      clearTimeout(holdTimer);
      const mine = ++token;
      const t0 = performance.now();
      let settled = false;
      set("pending");
      const settle = (next, hold) => {
        if (settled || mine !== token) return;
        settled = true;
        const wait = Math.max(0, MIN_PENDING - (performance.now() - t0));
        setTimeout(() => {
          if (mine !== token) return;
          pending = false;
          set(next);
          holdTimer = setTimeout(() => { if (mine === token) set("idle"); }, hold);
        }, wait);
      };
      return { succeed: () => settle("success", SUCCESS_HOLD), fail: () => settle("error", ERROR_HOLD) };
    },
  };
}

// ------------------------------------------------------------- rolling text
/** Change a counter's text with a short roll up (bigger) or down (smaller). */
export function setRollingText(el, value) {
  if (!el) return;
  const next = String(value);
  const prev = el.dataset.roll;
  if (prev === next) return;
  el.dataset.roll = next;
  clearTimeout(el._rollTimer);
  el.classList.remove("is-rolling-up", "is-rolling-down");
  if (prev === undefined || reduced()) { el.textContent = next; return; }
  const up = Number(next) >= Number(prev);
  el.innerHTML = `<span class="roll-old" aria-hidden="true">${esc(prev)}</span><span class="roll-new">${esc(next)}</span>`;
  void el.offsetWidth;
  el.classList.add(up ? "is-rolling-up" : "is-rolling-down");
  el._rollTimer = setTimeout(() => {
    el.textContent = next;
    el.classList.remove("is-rolling-up", "is-rolling-down");
  }, 340);
}

// ------------------------------------------------------------- press motion
const PRESSABLE = ".btn, .icon-btn, .seg-btn, .tab, .tab-link, .nav-link, .drop-zone, .chip";

/** Adds data-pressed on pointer down so buttons dip on touch screens too
 *  (:active is unreliable on iOS), and holds it for a beat so quick taps show. */
export function initButtonPressMotion() {
  if (initButtonPressMotion.done) return;
  initButtonPressMotion.done = true;
  const held = new Map();
  const release = (el) => {
    const since = held.get(el);
    if (since === undefined) return;
    held.delete(el);
    setTimeout(() => el.removeAttribute("data-pressed"), Math.max(0, 90 - (performance.now() - since)));
  };
  document.addEventListener("pointerdown", (e) => {
    const el = e.target.closest?.(PRESSABLE);
    if (!el || el.disabled || el.getAttribute("aria-disabled") === "true") return;
    el.setAttribute("data-pressed", "");
    held.set(el, performance.now());
  }, { passive: true });
  const up = () => held.forEach((_, el) => release(el));
  document.addEventListener("pointerup", up, { passive: true });
  document.addEventListener("pointercancel", up, { passive: true });
  document.addEventListener("dragstart", up, { passive: true });
}
