// Stroke icons (24px grid). Use icon("name") to get inline SVG markup.

const P = {
  youtube: '<rect x="2.5" y="5" width="19" height="14" rx="4.5"/><path d="M10 9.2l4.8 2.8-4.8 2.8z" fill="currentColor"/>',
  instagram: '<rect x="3" y="3" width="18" height="18" rx="5.5"/><circle cx="12" cy="12" r="4.1"/><circle cx="17.3" cy="6.7" r="1.1" fill="currentColor" stroke="none"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.8 2.6 4.2 5.6 4.2 9s-1.4 6.4-4.2 9c-2.8-2.6-4.2-5.6-4.2-9S9.2 5.6 12 3z"/>',
  download: '<path d="M12 4v11M7.5 10.8L12 15.3l4.5-4.5M5 19.5h14"/>',
  queue: '<path d="M4 6.5h11M4 11.5h11M4 16.5h6.5"/><path d="M18.5 11v8M15.8 16.5l2.7 2.7 2.7-2.7"/>',
  history: '<path d="M3.2 12a8.8 8.8 0 1 0 2.6-6.2L3.2 8.4"/><path d="M3.2 3.8v4.6h4.6M12 7.6V12l3.2 1.9"/>',
  settings: '<path d="M4 7.5h9.5M18 7.5h2M4 16.5h2M10.5 16.5H20"/><circle cx="15.7" cy="7.5" r="2.2"/><circle cx="8.3" cy="16.5" r="2.2"/>',
  paste: '<rect x="8" y="3" width="8" height="4.2" rx="1.6"/><path d="M16 5.2h1.4A2.6 2.6 0 0 1 20 7.8v10.6a2.6 2.6 0 0 1-2.6 2.6H6.6A2.6 2.6 0 0 1 4 18.4V7.8a2.6 2.6 0 0 1 2.6-2.6H8"/>',
  link: '<path d="M10 13.4a4.6 4.6 0 0 0 6.9.5l2.8-2.8a4.6 4.6 0 0 0-6.5-6.5l-1.6 1.6"/><path d="M14 10.6a4.6 4.6 0 0 0-6.9-.5l-2.8 2.8a4.6 4.6 0 0 0 6.5 6.5l1.6-1.6"/>',
  check: '<path d="M5 12.6l4.6 4.6L19 7.6"/>',
  x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  film: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9h18M3 15h18M8 4v16M16 4v16"/>',
  music: '<path d="M9 17.5V5.5l11-2v12"/><circle cx="6.5" cy="17.5" r="2.5"/><circle cx="17.5" cy="15.5" r="2.5"/>',
  captions: '<rect x="3" y="5" width="18" height="14" rx="3.2"/><path d="M7.5 11.5h3M13.5 11.5h3M7.5 15h5M15.5 15h1"/>',
  trash: '<path d="M4.5 7h15M10 11v6M14 11v6M6.5 7l.9 11.2A2 2 0 0 0 9.4 20h5.2a2 2 0 0 0 2-1.8L17.5 7M9 7V4.8A1.3 1.3 0 0 1 10.3 3.5h3.4A1.3 1.3 0 0 1 15 4.8V7"/>',
  copy: '<rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2.6"/><path d="M15.5 8.5V6.1A2.6 2.6 0 0 0 12.9 3.5H6.1A2.6 2.6 0 0 0 3.5 6.1v6.8a2.6 2.6 0 0 0 2.6 2.6h2.4"/>',
  share: '<circle cx="18" cy="5" r="2.6"/><circle cx="6" cy="12" r="2.6"/><circle cx="18" cy="19" r="2.6"/><path d="M8.3 10.7l7.4-4.3M8.3 13.3l7.4 4.3"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>',
  retry: '<path d="M19.5 12a7.5 7.5 0 1 1-2.4-5.5M19.5 4.5v4.8h-4.8"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.4 4.4"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2M6 6l1.4 1.4M16.6 16.6L18 18M6 18l1.4-1.4M16.6 7.4L18 6"/>',
  moon: '<path d="M20 14.6A8.4 8.4 0 0 1 9.4 4a8.4 8.4 0 1 0 10.6 10.6z"/>',
  monitor: '<rect x="3" y="4.5" width="18" height="12" rx="2.6"/><path d="M8.5 20h7M12 16.5V20"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.2a7.5 7.5 0 0 1 15 0"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.2M12 7.8h.01"/>',
  chevronDown: '<path d="M6 9.5l6 6 6-6"/>',
  chevronRight: '<path d="M9.5 6l6 6-6 6"/>',
  list: '<path d="M8.5 6h11.5M8.5 12h11.5M8.5 18h11.5M4 6h.01M4 12h.01M4 18h.01"/>',
  bolt: '<path d="M13 3L5.5 13.4h5.8L10.3 21 18 10.6h-5.8z"/>',
  shrink: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
  sidebar: '<rect x="3" y="4.5" width="18" height="15" rx="3"/><path d="M9.5 4.5v15"/>',
  play: '<path d="M8 5.6v12.8l10.5-6.4z" fill="currentColor"/>',
  pause: '<path d="M8.5 5.5v13M15.5 5.5v13"/>',
  drive: '<path d="M4 15V6.8A2.8 2.8 0 0 1 6.8 4h10.4A2.8 2.8 0 0 1 20 6.8V15"/><rect x="4" y="15" width="16" height="5" rx="2.2"/><path d="M8 17.5h.01"/>',
  server: '<rect x="3" y="4" width="18" height="6.5" rx="2.4"/><rect x="3" y="13.5" width="18" height="6.5" rx="2.4"/><path d="M7 7.2h.01M7 16.8h.01"/>',
  bell: '<path d="M6 16.8V11a6 6 0 1 1 12 0v5.8l1.6 2H4.4zM10 21.5h4"/>',
  alert: '<path d="M12 3.6l9.4 16.2H2.6z"/><path d="M12 10v4.6M12 17.4h.01"/>',
  terminal: '<rect x="3" y="4.5" width="18" height="15" rx="3"/><path d="M7.5 10l3 2.5-3 2.5M13 15h3.5"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  monitor: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5.2l3.2 1.8"/>',
  palette: '<path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.4 0 2-.9 2-1.8 0-1.4-1.1-1.5-1.1-2.7 0-1 .8-1.6 1.8-1.6h2.2A3.4 3.4 0 0 0 20.3 10 8.4 8.4 0 0 0 12 3.5z"/><path d="M7.7 11h.01M10.5 7.7h.01M14.5 7.7h.01"/>',
  sparkle: '<path d="M12 3.5l1.9 5.6 5.6 1.9-5.6 1.9L12 18.5l-1.9-5.6L4.5 11l5.6-1.9z"/>',
  grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.8"/>',
  cloud: '<path d="M7 18.5a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 10.5a4 4 0 0 1-.5 8z"/>',
  phone: '<rect x="7" y="2.8" width="10" height="18.4" rx="2.8"/><path d="M11 18.2h2"/>',
  scan: '<path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/><path d="M10.4 9.3v5.4l4.5-2.7z" fill="currentColor"/>',
  upload: '<path d="M12 15V4M7.5 8.2L12 3.7l4.5 4.5M5 19.5h14"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
};

export function icon(name, { size = 20, cls = "" } = {}) {
  const body = P[name];
  if (!body) return "";
  return `<svg class="ic ${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
}

/** The VidAud wordmark: Vid in white, Aud in dark blue. */
export function wordmark(cls = "") {
  return `<span class="wordmark ${cls}" role="img" aria-label="VidAud"><span class="wm-vid">Vid</span><span class="wm-aud">Aud</span></span>`;
}
