// Docs: builds the contents, shows one article at a time, searches, and keeps the "on this page" list.
const articles = [...document.querySelectorAll("article.doc")];
const nav = document.getElementById("docsNav");
const side = document.getElementById("docsSide");
const toc = document.getElementById("docsToc");
const pager = document.getElementById("docsPager");
const byId = new Map(articles.map((a) => [a.id, a]));
const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// every h2 gets an id, so any section can be linked
articles.forEach((a) => a.querySelectorAll("h2").forEach((h) => { if (!h.id) h.id = `${a.id}-${slug(h.textContent)}`; }));

// ---- contents
const groups = [];
articles.forEach((a) => {
  const g = a.dataset.group;
  let grp = groups.find((x) => x.name === g);
  if (!grp) { grp = { name: g, items: [] }; groups.push(grp); }
  grp.items.push(a);
});
nav.innerHTML = groups.map((g) => `<div class="grp"><p class="grp-title">${g.name}</p>${g.items.map((a) => `<a href="#${a.id}" data-doc="${a.id}">${a.dataset.title}</a>`).join("")}</div>`).join("");

let current = null;
let spy = null;

function renderToc(article) {
  const hs = [...article.querySelectorAll("h2")];
  toc.innerHTML = hs.length > 1 ? `<p class="toc-title">On this page</p>${hs.map((h) => `<a href="#${h.id}" data-h="${h.id}">${h.textContent}</a>`).join("")}` : "";
  if (spy) spy.disconnect();
  if (!hs.length || !("IntersectionObserver" in window)) return;
  spy = new IntersectionObserver((entries) => {
    entries.forEach((en) => {
      if (!en.isIntersecting) return;
      toc.querySelectorAll("a").forEach((a) => a.removeAttribute("aria-current"));
      toc.querySelector(`a[data-h="${en.target.id}"]`)?.setAttribute("aria-current", "true");
    });
  }, { rootMargin: "-90px 0px -70% 0px" });
  hs.forEach((h) => spy.observe(h));
}

function renderPager(article) {
  const i = articles.indexOf(article);
  const p = articles[i - 1], n = articles[i + 1];
  pager.innerHTML = (p ? `<a class="prev" href="#${p.id}"><small>Previous</small><b>${p.dataset.title}</b></a>` : "") + (n ? `<a class="next" href="#${n.id}"><small>Next</small><b>${n.dataset.title}</b></a>` : "");
}

function show(article, target) {
  if (article !== current) {
    articles.forEach((a) => { a.hidden = a !== article; });
    current = article;
    nav.querySelectorAll("a").forEach((a) => a.setAttribute("aria-current", String(a.dataset.doc === article.id)));
    renderToc(article);
    renderPager(article);
    document.title = `${article.dataset.title} | VidAud docs`;
  }
  if (target && target !== article) {
    requestAnimationFrame(() => target.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }));
  } else {
    window.scrollTo({ top: 0 });
  }
}

function route() {
  const id = decodeURIComponent(location.hash.slice(1));
  const target = id ? document.getElementById(id) : null;
  const article = target ? target.closest("article.doc") : null;
  show(article || articles[0], article ? target : null);
  closeDrawer();
}
addEventListener("hashchange", route);

// ---- phone drawer
const menuBtn = document.getElementById("docsMenu");
let scrim = null;
function closeDrawer() { side.classList.remove("is-open"); menuBtn.setAttribute("aria-expanded", "false"); scrim?.remove(); scrim = null; }
menuBtn.addEventListener("click", () => {
  if (side.classList.contains("is-open")) return closeDrawer();
  side.classList.add("is-open"); menuBtn.setAttribute("aria-expanded", "true");
  scrim = document.createElement("div"); scrim.className = "docs-scrim"; scrim.addEventListener("click", closeDrawer); document.body.appendChild(scrim);
});

// ---- copy buttons on code blocks
document.querySelectorAll(".doc pre").forEach((pre) => {
  const b = document.createElement("button");
  b.type = "button"; b.className = "copy-btn"; b.textContent = "Copy";
  b.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(pre.innerText.replace(/^Copy\n?/, "").trim()); b.textContent = "Copied"; } catch { b.textContent = "Press Ctrl+C"; }
    setTimeout(() => { b.textContent = "Copy"; }, 1500);
  });
  pre.appendChild(b);
});

// ---- search
const box = document.getElementById("docsSearch");
const input = document.getElementById("docsQuery");
const list = document.getElementById("docsResults");
const index = articles.map((a) => ({ id: a.id, title: a.dataset.title, group: a.dataset.group, text: a.innerText.replace(/\s+/g, " "), sections: [...a.querySelectorAll("h2")].map((h) => ({ id: h.id, t: h.textContent })) }));
let sel = 0;

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
function hi(text, words) {
  let out = esc(text);
  words.forEach((w) => { if (w.length > 1) out = out.replace(new RegExp(`(${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "ig"), "<mark>$1</mark>"); });
  return out;
}
function search(q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) { list.innerHTML = ""; return; }
  const hits = [];
  index.forEach((d) => {
    const hay = d.text.toLowerCase(), title = d.title.toLowerCase();
    if (!words.every((w) => hay.includes(w) || title.includes(w))) return;
    const score = words.reduce((s, w) => s + (title.includes(w) ? 10 : 0) + (hay.split(w).length - 1), 0);
    const pos = hay.indexOf(words[0]);
    const snip = pos < 0 ? d.text.slice(0, 110) : (pos > 40 ? "…" : "") + d.text.slice(Math.max(0, pos - 40), pos + 90) + "…";
    const sec = d.sections.find((s) => words.every((w) => s.t.toLowerCase().includes(w)));
    hits.push({ d, score, snip, sec });
  });
  hits.sort((a, b) => b.score - a.score);
  sel = 0;
  list.innerHTML = hits.length
    ? hits.slice(0, 8).map((h, i) => `<li role="option"><a href="#${h.sec ? h.sec.id : h.d.id}" aria-selected="${i === 0}"><small>${esc(h.d.group)}</small>${hi(h.d.title, words)}${h.sec ? ` &middot; ${hi(h.sec.t, words)}` : ""}<span>${hi(h.snip, words)}</span></a></li>`).join("")
    : `<li class="docs-empty">Nothing found for "${esc(q)}". Try a shorter word.</li>`;
}
function openSearch() { box.hidden = false; input.value = ""; list.innerHTML = ""; input.focus(); }
function closeSearch() { box.hidden = true; }
document.getElementById("docsSearchBtn").addEventListener("click", openSearch);
document.getElementById("docsClose").addEventListener("click", closeSearch);
box.addEventListener("click", (e) => { if (e.target === box) closeSearch(); });
list.addEventListener("click", (e) => { if (e.target.closest("a")) closeSearch(); });
input.addEventListener("input", () => search(input.value.trim()));
input.addEventListener("keydown", (e) => {
  const links = [...list.querySelectorAll("a")];
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    if (!links.length) return;
    sel = (sel + (e.key === "ArrowDown" ? 1 : links.length - 1)) % links.length;
    links.forEach((a, i) => a.setAttribute("aria-selected", String(i === sel)));
    links[sel].scrollIntoView({ block: "nearest" });
  } else if (e.key === "Enter" && links[sel]) { e.preventDefault(); location.hash = links[sel].getAttribute("href"); closeSearch(); }
});
addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); box.hidden ? openSearch() : closeSearch(); }
  else if (e.key === "Escape") { if (!box.hidden) closeSearch(); else closeDrawer(); }
  else if (e.key === "/" && box.hidden && !/input|textarea|select/i.test(document.activeElement.tagName)) { e.preventDefault(); openSearch(); }
});

route();
