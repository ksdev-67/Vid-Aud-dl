// The report form: writes a clear Markdown report and opens a prefilled GitHub issue.
const REPO = "https://github.com/ksdev-67/Vid-Aud-dl_Downloads";
const $ = (id) => document.getElementById(id);
const tabs = [...document.querySelectorAll("[data-type]")];
let type = new URLSearchParams(location.search).get("type") === "feature" ? "feature" : "bug";

const COPY = {
  bug: { title: "Report a bug", lead: "Tell us what happened. The more detail, the faster it gets fixed.", what: "What happened?", ph: "What did you do, and what did VidAud do?" },
  feature: { title: "Suggest a feature", lead: "Tell us what you would like VidAud to do.", what: "Why would it help?", ph: "Who needs this, and what does it let you do?" },
};

function build() {
  const v = (id) => $(id).value.trim();
  const app = v("f-app");
  const lines = [];
  if (type === "bug") {
    lines.push("### What happened", v("f-what") || "_Not filled in yet._", "");
    if (v("f-steps")) lines.push("### Steps to repeat it", v("f-steps"), "");
    if (v("f-url")) lines.push("### The link", v("f-url"), "");
    lines.push("### Where", `- VidAud: ${app}`);
    if (v("f-version")) lines.push(`- Version: ${v("f-version")}`);
    if (v("f-device")) lines.push(`- Device: ${v("f-device")}`);
    if (v("f-log")) lines.push("", "### Log", "```", v("f-log"), "```");
  } else {
    lines.push("### What I would like", v("f-idea") || "_Not filled in yet._", "", "### Why it would help", v("f-what") || "_Not filled in yet._", "", "### Where", `- VidAud: ${app}`);
  }
  const body = lines.join("\n");
  const first = type === "bug" ? v("f-what") : v("f-idea");
  const short = first.replace(/\s+/g, " ").slice(0, 70) || (type === "bug" ? "Problem with VidAud" : "Idea for VidAud");
  const title = `${type === "bug" ? "Bug" : "Feature"}: ${short}`;
  return { title, body };
}

function render() {
  const c = COPY[type];
  $("repTitle").textContent = c.title;
  $("repLead").textContent = c.lead;
  $("l-what").firstChild.textContent = c.what + " ";
  $("f-what").placeholder = c.ph;
  document.querySelectorAll("[data-only]").forEach((el) => { el.hidden = el.dataset.only !== type; });
  tabs.forEach((t) => t.setAttribute("aria-selected", String(t.dataset.type === type)));
  const { title, body } = build();
  $("repPreview").textContent = `${title}\n\n${body}`;
}

function valid() {
  const field = type === "bug" ? $("f-what") : $("f-idea");
  const ok = field.value.trim().length >= 5;
  field.setAttribute("aria-invalid", String(!ok));
  const err = $("f-what-err");
  err.hidden = ok || type !== "bug";
  if (!ok && type === "bug") err.textContent = "Please tell us what happened, in a few words at least.";
  if (!ok) field.focus();
  return ok;
}

tabs.forEach((t) => t.addEventListener("click", () => { type = t.dataset.type; history.replaceState(null, "", `?type=${type}`); render(); }));
$("repForm").addEventListener("input", render);

$("repOpen").addEventListener("click", () => {
  if (!valid()) return;
  let { title, body } = build();
  const MAX = 6000; // GitHub rejects very long addresses
  if (body.length > MAX) body = body.slice(0, MAX) + "\n\n_(Cut short. Use Copy report for the full text.)_";
  const url = `${REPO}/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
  window.open(url, "_blank", "noopener");
});

$("repCopy").addEventListener("click", async () => {
  if (!valid()) return;
  const { title, body } = build();
  const text = `${title}\n\n${body}`;
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch { /* fall back */ }
  if (!ok) {
    const pre = $("repPreview"); const r = document.createRange(); r.selectNodeContents(pre);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    try { ok = document.execCommand("copy"); } catch { /* ignore */ }
  }
  const b = $("repCopy"); const old = b.innerHTML;
  b.textContent = ok ? "Copied" : "Press Ctrl+C to copy";
  setTimeout(() => { b.innerHTML = old; }, 1700);
});

render();
