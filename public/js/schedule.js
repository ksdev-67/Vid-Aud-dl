// Scheduled downloads. A scheduled item keeps the finished job request and the
// card details, and is handed to the queue when its time comes.
//
// Important limit: the timer lives in the page, so a scheduled download only
// starts while VidAud is open (in the browser, the installed app or the PC app).
// Items that come due while VidAud is closed or asleep are kept as "Missed"
// and wait in Queue > Scheduled for a click. The list is stored in this browser.
import { abs } from "./api.js";
import { isAndroid, nativeSchedule } from "./desktop.js";
import { icon } from "./icons.js";
import { bus } from "./state.js";
import { openModal, thumbImg, toast } from "./ui.js";
import { esc, formatBytes, lsGet, lsSet, sizeLabel, uid } from "./utils.js";

const KEY = "vidaud:scheduled";
const MAX_ITEMS = 20;
const MAX_AHEAD = 14 * 24 * 3600 * 1000;
const GRACE = 15 * 60 * 1000; // later than this and it is "missed" instead of starting by itself

let list = load();
let runner = null;
let timer = 0;

function load() {
  const raw = lsGet(KEY, []);
  if (!Array.isArray(raw)) return [];
  return raw.filter((x) =>
    x && typeof x.id === "string" && Number.isFinite(x.at) && x.job && typeof x.job.url === "string" && x.view && x.view.sizes);
}

function save() {
  lsSet(KEY, list);
  bus.emit("schedule:change");
  tellPhone();
}

/** Android app: the phone wakes VidAud at the scheduled time if the app was closed. */
function tellPhone() {
  if (!isAndroid) return;
  nativeSchedule(list.filter((x) => !x.missed).map((x) => ({ at: x.at, title: x.view?.title || "" })));
}

// ------------------------------------------------------------------ formats
const timeOf = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** "Today, 8:00 AM", "Tomorrow, 8:00 AM" or "Wed 19 Nov, 8:00 AM". */
export function formatWhen(ms) {
  const d = new Date(ms);
  const start = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(d) - start(new Date())) / 86400000);
  const day = days === 0 ? "Today" : days === 1 ? "Tomorrow"
    : d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
  return `${day}, ${timeOf(ms)}`;
}

/** "in 25 min", "in 2 h 10 min", "in 1 day 3 h". */
export function inText(ms) {
  const mins = Math.round((ms - Date.now()) / 60000);
  if (mins < 1) return "in under a minute";
  if (mins < 60) return `in ${mins} min`;
  const h = Math.floor(mins / 60);
  if (h < 24) return mins % 60 ? `in ${h} h ${mins % 60} min` : `in ${h} h`;
  const days = Math.floor(h / 24);
  return h % 24 ? `in ${days} ${days === 1 ? "day" : "days"} ${h % 24} h` : `in ${days} ${days === 1 ? "day" : "days"}`;
}

const pad = (n) => String(n).padStart(2, "0");
const toLocalInput = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

// -------------------------------------------------------------------- store
export const scheduledItems = () => list.slice().sort((a, b) => a.at - b.at);
export const pendingScheduleCount = () => list.filter((x) => !x.missed).length;

export function addScheduled({ job, view }, at) {
  if (list.length >= MAX_ITEMS) throw new Error(`You can schedule up to ${MAX_ITEMS} downloads at a time.`);
  list.push({ id: uid("s"), at, created: Date.now(), job, view, missed: false });
  save();
  check();
}

export function removeScheduled(id) {
  const before = list.length;
  list = list.filter((x) => x.id !== id);
  if (list.length !== before) save();
}

export function startScheduledNow(id) {
  const it = list.find((x) => x.id === id);
  if (it) run(it);
}

function run(it) {
  list = list.filter((x) => x.id !== it.id);
  save();
  if (!runner) return;
  try {
    runner({ job: it.job, view: it.view });
    toast(`Started: ${it.view.title}`, { type: "success", action: { label: "View queue", onClick: () => { location.hash = "#/queue"; } } });
  } catch (err) {
    toast(err?.message || "Could not start the scheduled download.", { type: "error" });
  }
}

function check() {
  const now = Date.now();
  let missed = 0;
  let changed = false;
  for (const it of list.slice()) {
    if (it.missed || it.at > now) continue;
    if (now - it.at > GRACE) { it.missed = true; missed++; changed = true; continue; }
    run(it);
  }
  if (changed) save();
  return missed;
}

/** The person tapped the phone's "ready" notification: start everything that is due, even if it is long overdue. */
export function startDueNow() {
  const now = Date.now();
  const due = list.filter((x) => x.at <= now);
  due.forEach((it) => run(it));
  return due.length;
}

/** Called once from app.js with the queue's enqueue function. */
export function startScheduler(run_, { dueNow = false } = {}) {
  runner = run_;
  tellPhone();
  if (dueNow) startDueNow();
  const missed = check();
  if (missed) {
    toast(missed === 1 ? "A scheduled download was due while VidAud was closed." : `${missed} scheduled downloads were due while VidAud was closed.`, {
      type: "info", duration: 7000,
      action: { label: "View", onClick: () => { location.hash = "#/queue"; } },
    });
  }
  clearInterval(timer);
  timer = setInterval(check, 3000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); });
}

// Closing the page cancels the timer, so say so before it happens.
window.addEventListener("beforeunload", (e) => {
  if (pendingScheduleCount() > 0) { e.preventDefault(); e.returnValue = ""; }
});

// ------------------------------------------------------------------- dialog
const describeBuilt = ({ view }) =>
  [[view.quality, view.format].filter(Boolean).join(" "), sizeLabel(view.sizes.total, view.sizes.estimated)].filter(Boolean).join(" · ");

/** Ask when to start. Resolves to a time in ms, or null if cancelled. */
export function openScheduleDialog(built) {
  return new Promise((resolve) => {
    let answer = null;
    const now = Date.now();
    const soon = Math.ceil((now + 3600e3) / 300e3) * 300e3;

    const at = (h, m = 0, addDays = 0) => {
      const d = new Date();
      d.setDate(d.getDate() + addDays);
      d.setHours(h, m, 0, 0);
      return d.getTime();
    };
    const quick = [
      ["In 30 min", now + 30 * 60e3],
      ["In 1 hour", now + 3600e3],
      ["In 3 hours", now + 3 * 3600e3],
      ...(new Date().getHours() < 21 ? [["Tonight, 11 PM", at(23)]] : []),
      ["Tomorrow, 8 AM", at(8, 0, 1)],
    ];

    const { el, close } = openModal({
      label: "Schedule download",
      className: "dialog schedule-modal",
      onClose: () => resolve(answer),
      html: `
        <div class="modal-head"><h2>Schedule this download</h2>
          <button type="button" class="icon-btn" data-close aria-label="Close">${icon("x")}</button></div>
        <div class="sch-item"><b>${esc(built.view.title)}</b><span>${esc(describeBuilt(built))}</span></div>
        <div class="sch-quick" role="group" aria-label="Quick times">
          ${quick.map(([label, ms]) => `<button type="button" class="chip" data-at="${ms}" aria-pressed="false">${esc(label)}</button>`).join("")}
        </div>
        <label class="s-label" for="sch-when">Start at</label>
        <input id="sch-when" class="input" type="datetime-local" min="${toLocalInput(now + 60e3)}" max="${toLocalInput(now + MAX_AHEAD)}" value="${toLocalInput(soon)}">
        <p class="sch-when" data-when aria-live="polite"></p>
        <p class="sch-note">${icon("info", { size: 16 })}<span>VidAud starts it at that time while VidAud is open. If it is closed or asleep then, the download waits for you under Queue, Scheduled.</span></p>
        <div class="dialog-actions">
          <button type="button" class="btn btn-ghost" data-close>Cancel</button>
          <button type="button" class="btn btn-primary" data-ok>${icon("clock", { size: 18 })}Schedule</button>
        </div>`,
    });

    const input = el.querySelector("#sch-when");
    const label = el.querySelector("[data-when]");
    const ok = el.querySelector("[data-ok]");

    const read = () => {
      const ms = input.value ? new Date(input.value).getTime() : NaN;
      if (!Number.isFinite(ms)) return { error: "Pick a date and time." };
      if (ms < Date.now() + 30e3) return { error: "Pick a time in the future." };
      if (ms > Date.now() + MAX_AHEAD) return { error: "Pick a time within the next 14 days." };
      return { ms };
    };
    const refresh = () => {
      const r = read();
      ok.disabled = !r.ms;
      label.classList.toggle("is-bad", !r.ms);
      label.textContent = r.ms ? `Starts ${formatWhen(r.ms)} (${inText(r.ms)})` : r.error;
      el.querySelectorAll("[data-at]").forEach((c) => {
        const same = r.ms && Math.abs(Number(c.dataset.at) - r.ms) < 60e3;
        c.setAttribute("aria-pressed", String(!!same));
      });
    };

    el.querySelector(".sch-quick").addEventListener("click", (e) => {
      const chip = e.target.closest("[data-at]");
      if (!chip) return;
      input.value = toLocalInput(Number(chip.dataset.at));
      refresh();
    });
    input.addEventListener("input", refresh);
    input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !ok.disabled) ok.click(); });
    ok.addEventListener("click", () => {
      const r = read();
      if (!r.ms) { refresh(); return; }
      answer = r.ms;
      close(true);
    });
    refresh();
  });
}

// ------------------------------------------------------- Queue page section
/** Renders the "Scheduled" list into `host` and keeps it current. Returns a dispose function. */
export function mountScheduledSection(host) {
  const draw = () => {
    const items = scheduledItems();
    host.hidden = items.length === 0;
    if (!items.length) { host.innerHTML = ""; return; }
    host.innerHTML = `
      <section class="sched" aria-label="Scheduled downloads">
        <h2 class="sched-title">${icon("clock", { size: 18 })}Scheduled<span class="tag">${items.length}</span></h2>
        <ul class="sched-list">
          ${items.map((it) => {
            const v = it.view;
            const thumb = thumbImg({ primary: v.platform === "youtube" ? v.thumbnail : abs(v.thumbnailProxy), fallback: v.platform === "youtube" ? abs(v.thumbnailProxy) : v.thumbnail });
            const fmt = [[v.quality, v.format].filter(Boolean).join(" "), v.sizes.total ? `${v.sizes.estimated ? "~" : ""}${formatBytes(v.sizes.total)}` : "Size unknown"].filter(Boolean).join(" · ");
            return `
            <li class="sched-item ${it.missed ? "is-missed" : ""}" data-sid="${esc(it.id)}">
              <div class="sched-thumb">${thumb}</div>
              <div class="sched-main">
                <b class="sched-name" title="${esc(v.title)}">${esc(v.title)}</b>
                <span class="sched-fmt">${esc(fmt)}</span>
                <span class="sched-when">${it.missed
                  ? `<span class="tag tag-warn">Missed</span>It was due ${esc(formatWhen(it.at))}`
                  : `${icon("calendar", { size: 15 })}${esc(formatWhen(it.at))} <em>${esc(inText(it.at))}</em>`}</span>
              </div>
              <div class="sched-actions">
                <button type="button" class="btn btn-ghost btn-sm" data-sa="now">${icon("play", { size: 15 })}Start now</button>
                <button type="button" class="btn btn-quiet btn-sm" data-sa="remove">${icon("x", { size: 15 })}Remove</button>
              </div>
            </li>`;
          }).join("")}
        </ul>
      </section>`;
  };

  const onClick = (e) => {
    const btn = e.target.closest("[data-sa]");
    if (!btn) return;
    const id = btn.closest("[data-sid]")?.dataset.sid;
    if (btn.dataset.sa === "now") startScheduledNow(id);
    else if (btn.dataset.sa === "remove") { removeScheduled(id); toast("Scheduled download removed.", { type: "info" }); }
  };
  host.addEventListener("click", onClick);
  const off = bus.on("schedule:change", draw);
  const tick = setInterval(draw, 20000); // keeps "in 12 min" honest
  draw();
  return () => { clearInterval(tick); host.removeEventListener("click", onClick); if (typeof off === "function") off(); };
}
