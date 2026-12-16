// Import links from a file (TXT, CSV, XML, MD) or from dragged links.
// The drop zone lives on the YouTube, Instagram and Others pages; a file
// dropped anywhere else in the window is handled by app.js with the same code.
import { icon } from "./icons.js";
import { toast } from "./ui.js";
import { extractUrls } from "./utils.js";

export const ALLOWED_EXTENSIONS = [".txt", ".csv", ".xml", ".md"];
export const MAX_FILE_BYTES = 1024 * 1024;
export const MAX_LINKS = 100;

const extOf = (name) => {
  const m = /\.[a-z0-9]+$/i.exec(String(name || ""));
  return m ? m[0].toLowerCase() : "";
};

// A CSV row, honouring "quoted, cells". Good enough for a list of links.
function csvCells(line) {
  const cells = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') { cur += '"'; i++; } else quoted = !quoted;
    } else if ((ch === "," || ch === ";" || ch === "\t") && !quoted) {
      cells.push(cur); cur = "";
    } else cur += ch;
  }
  cells.push(cur);
  return cells;
}

const decodeXml = (s) =>
  s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, " $1 ")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** Links found in text, one per row or scattered through it. */
export function urlsFromText(text, ext = ".txt") {
  let src = String(text || "").replace(/^﻿/, "");
  if (ext === ".csv") src = src.split(/\r?\n/).flatMap(csvCells).join("\n");
  if (ext === ".xml") src = decodeXml(src);
  // A row that starts with www. still counts as a link.
  src = src.replace(/(^|[\s,;(<>"'])(www\.[^\s<>"',;]+)/gi, "$1https://$2");
  return extractUrls(src);
}

/** Read one file and return its links. Throws an Error with a message that is fit to show. */
export async function readUrlFile(file) {
  const ext = extOf(file?.name);
  if (!ALLOWED_EXTENSIONS.includes(ext)) throw new Error("Only TXT, CSV, XML and MD files are supported.");
  if (!file.size) throw new Error("The dropped file is empty.");
  if (file.size > MAX_FILE_BYTES) throw new Error("That file is too large. Use a file under 1 MB.");
  const text = await file.text();
  if (!text.trim()) throw new Error("The dropped file is empty.");
  const all = urlsFromText(text, ext);
  if (!all.length) throw new Error("No URLs were found in that file.");
  return { urls: all.slice(0, MAX_LINKS), truncated: all.length > MAX_LINKS, name: file.name };
}

/** Links from dragged text or a dragged link. */
export function urlsFromDataTransfer(dt) {
  const raw = dt?.getData?.("text/uri-list") || dt?.getData?.("text/plain") || "";
  return urlsFromText(raw).slice(0, MAX_LINKS);
}

export const countLabel = (n) => `${n} ${n === 1 ? "link" : "links"}`;

export function dropZoneHtml() {
  // A phone has nothing to drop onto: it picks a file instead.
  const touch = typeof matchMedia === "function" && matchMedia("(hover: none)").matches;
  const heading = touch ? "Choose a file with links" : "Drop a URL file or drag &amp; drop links here";
  return `
    <div class="drop-zone" data-dropzone role="button" tabindex="0" aria-label="Choose a file with links, or drop one here">
      <span class="drop-ic" aria-hidden="true">${icon("upload", { size: 22 })}</span>
      <span class="drop-text">
        <b>${heading}</b>
        <span>TXT · CSV · XML · MD · pasted URL list — one URL per row</span>
      </span>
      <input type="file" accept=".txt,.csv,.xml,.md,text/plain,text/csv,text/xml,text/markdown" hidden tabindex="-1" aria-hidden="true">
    </div>`;
}

/** Wire one drop zone. `onUrls(urls, { name, truncated })` gets the links. */
export function bindDropZone(zone, onUrls) {
  if (!zone) return;
  const input = zone.querySelector('input[type="file"]');

  const take = async (files) => {
    if (files.length > 1) { toast("Please drop only one file.", { type: "error" }); return; }
    try {
      const res = await readUrlFile(files[0]);
      if (res.truncated) toast(`Only the first ${MAX_LINKS} links were used.`, { type: "info" });
      onUrls(res.urls, { name: res.name, truncated: res.truncated });
    } catch (err) {
      toast(err.message || "That file could not be read.", { type: "error" });
    }
  };

  zone.addEventListener("click", (e) => { if (e.target !== input) input.click(); });
  zone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); input.click(); }
  });
  input.addEventListener("change", () => {
    const files = Array.from(input.files || []);
    input.value = "";
    if (files.length) take(files);
  });

  const over = (on) => zone.classList.toggle("is-over", on);
  zone.addEventListener("dragenter", (e) => { e.preventDefault(); over(true); });
  zone.addEventListener("dragover", (e) => {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    over(true);
  });
  zone.addEventListener("dragleave", (e) => { if (!zone.contains(e.relatedTarget)) over(false); });
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    e.stopPropagation(); // keeps the window-level drop handler from running as well
    over(false);
    const files = Array.from(e.dataTransfer?.files || []);
    if (files.length) { take(files); return; }
    const urls = urlsFromDataTransfer(e.dataTransfer);
    if (urls.length) onUrls(urls, { name: "", truncated: false });
    else toast("No URLs were found in what you dropped.", { type: "error" });
  });
}
