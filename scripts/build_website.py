#!/usr/bin/env python3
"""Builds the official website: website-src/pages/*.html  ->  website/*.html

The pages use a few small macros so the menu, footer, icons and device frames are written once:

    {{head Title | Description | page.html [| extra.css]}}   <head> with meta tags and styles
    {{nav home}}                                              menu bar (home, features, get, docs, report)
    {{footer}}                                                footer
    {{icon name [| class]}}                                   icon from img/icons.svg
    {{win img/x.webp | Alt text [| eager]}}                   Windows window around a screenshot
    {{phone img/x.webp | Alt text [| eager]}}                phone frame around a screenshot
    {{site}}                                                  the site address (SITE below)

Run:  python3 scripts/build_website.py        (the output in website/ is committed)
"""
from __future__ import annotations

import re
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "website-src" / "pages"
OUT = ROOT / "website"

# The address of the official site (used in links, the sitemap and social cards).
SITE = "https://vidaud.pages.dev"
WEB_APP = "https://vidaud-dl.pages.dev/"
DOWNLOADS = "https://github.com/ksdev-67/Vid-Aud-dl_Downloads"

NAV = [("home", "index.html", "Home"), ("features", "features.html", "Features"), ("get", "get.html", "Get VidAud"),
       ("docs", "docs.html", "Docs"), ("report", "report.html", "Report")]


def icon(name: str, cls: str = "") -> str:
    c = f"ic {cls}".strip()
    return f'<svg class="{c}" aria-hidden="true" focusable="false"><use href="img/icons.svg#{name}"/></svg>'


def head(title: str, desc: str, page: str, extra: str = "") -> str:
    url = f"{SITE}/" if page == "index.html" else f"{SITE}/{page}"
    full = title if page == "index.html" else f"{title} | VidAud"
    css = '<link rel="stylesheet" href="css/site.css">' + "".join(f'\n<link rel="stylesheet" href="css/{x.strip()}">' for x in extra.split(",") if x.strip())
    return f"""<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>{full}</title>
<meta name="description" content="{desc}">
<link rel="canonical" href="{url}">
<meta name="theme-color" content="#070b18" media="(prefers-color-scheme: dark)">
<meta name="theme-color" content="#eef2fd" media="(prefers-color-scheme: light)">
<meta name="color-scheme" content="dark light">
<meta name="application-name" content="VidAud">
<meta name="author" content="KS">
<link rel="icon" type="image/png" href="img/icon-192.png">
<link rel="apple-touch-icon" href="img/icon-192.png">
<link rel="manifest" href="site.webmanifest">
<meta property="og:type" content="website">
<meta property="og:site_name" content="VidAud">
<meta property="og:title" content="{full}">
<meta property="og:description" content="{desc}">
<meta property="og:url" content="{url}">
<meta property="og:image" content="{SITE}/img/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="{full}">
<meta name="twitter:description" content="{desc}">
<meta name="twitter:image" content="{SITE}/img/og.png">
<link rel="preload" href="fonts/Inter-Regular.woff" as="font" type="font/woff" crossorigin>
<link rel="preload" href="fonts/Inter-ExtraBold.woff" as="font" type="font/woff" crossorigin>
{css}
<script>document.documentElement.classList.add("js")</script>"""


def nav(current: str) -> str:
    cur = ' aria-current="page"'
    links = "".join(f'<a href="{h}"{cur if k == current else ""}>{t}</a>' for k, h, t in NAV)
    # the "Get VidAud" button is left out on the Get VidAud page itself
    get_btn = "" if current == "get" else f'<a class="btn btn-sm" href="get.html">{icon("download")}Get VidAud</a>'
    return f"""<a class="skip" href="#main">Skip to content</a>
<div class="grid-tex" aria-hidden="true"></div>
<header class="site-nav" id="siteNav">
  <div class="nav-shell">
    <div class="nav-inner">
      <a class="brand" href="index.html" aria-label="VidAud home">
        <img src="img/icon-192.png" alt="" width="30" height="30">
        <span class="wordmark" aria-hidden="true"><span class="wm-vid">Vid</span><span class="wm-aud">Aud</span></span>
        <span class="by">by KS</span>
      </a>
      <nav class="nav-links" aria-label="Main">{links}</nav>
      <div class="nav-actions">
        {get_btn}
        <button class="menu-btn" id="menuBtn" type="button" aria-label="Menu" aria-expanded="false" aria-controls="mobileMenu">{icon("menu")}</button>
      </div>
    </div>
    <nav class="mobile-menu" id="mobileMenu" aria-label="Menu">{links}</nav>
  </div>
</header>"""


def footer() -> str:
    return f"""<footer class="site-footer">
  <div class="wrap">
    <div class="footer-top">
      <div class="footer-brand">
        <a class="wordmark" href="index.html" aria-label="VidAud home"><span class="wm-vid">Vid</span><span class="wm-aud">Aud</span></a>
        <p>Download videos and audio, and see the size before you start.</p>
        <div class="byks"><img src="img/ks.png" alt="" width="30" height="30"><span><b>By KS</b><span>Kaviru Sadil</span></span></div>
      </div>
      <nav class="footer-links" aria-label="Footer">
        <div class="fl-col"><b>VidAud</b><a href="index.html">Home</a><a href="features.html">Features</a><a href="get.html">Get VidAud</a></div>
        <div class="fl-col"><b>Help</b><a href="docs.html">Docs</a><a href="docs.html#troubleshooting">Troubleshooting</a><a href="report.html">Report a bug</a></div>
        <div class="fl-col"><b>Links</b><a href="{WEB_APP}" target="_blank" rel="noopener">Web app</a><a href="{DOWNLOADS}/releases" target="_blank" rel="noopener">All releases</a><a href="{DOWNLOADS}/issues" target="_blank" rel="noopener">Issues on GitHub</a></div>
      </nav>
    </div>
    <div class="footer-rule"></div>
    <p class="footer-legal"><b>Use it responsibly.</b> VidAud is a general-purpose tool for saving media. You are responsible for following the law, the terms of the websites you use and the rights of the people who made the videos. Save what you have the right to save, such as your own uploads, free-to-download media and files you are allowed to keep for personal use.</p>
    <p class="footer-copy">&copy; {date.today().year} KS. VidAud is made by Kaviru Sadil. YouTube, Instagram and the other names on this site belong to their owners; VidAud is not affiliated with them.</p>
  </div>
</footer>
<script type="module" src="js/site.js"></script>"""


def frame(kind: str, src: str, alt: str, eager: bool = False) -> str:
    load = 'loading="eager" fetchpriority="high" decoding="async"' if eager else 'loading="lazy" decoding="async"'
    if kind == "win":
        ctl = ('<span class="win-ctl" aria-hidden="true"><i><svg viewBox="0 0 10 10"><path d="M0 5h10"/></svg></i>'
               '<i><svg viewBox="0 0 10 10"><rect x=".5" y=".5" width="9" height="9"/></svg></i>'
               '<i><svg viewBox="0 0 10 10"><path d="M0 0l10 10M10 0 0 10"/></svg></i></span>')
        return (f'<div class="win"><div class="win-bar"><img src="img/icon-192.png" alt="" width="16" height="16"><span>VidAud</span>{ctl}</div>'
                f'<img class="shot" src="{src}" alt="{alt}" width="1600" height="1000" {load}></div>')
    return (f'<div class="phone"><img class="shot" src="{src}" alt="{alt}" width="786" height="1704" {load}></div>')


MACRO = re.compile(r"\{\{\s*(\w+)(?:\s+(.*?))?\s*\}\}", re.S)


def expand(text: str, page: str) -> str:
    def sub(m: re.Match) -> str:
        name, raw = m.group(1), (m.group(2) or "")
        args = [a.strip() for a in raw.split("|")]
        if name == "head":
            return head(args[0], args[1], args[2] if len(args) > 2 else page, args[3] if len(args) > 3 else "")
        if name == "nav":
            return nav(raw.strip())
        if name == "footer":
            return footer()
        if name == "icon":
            return icon(args[0], args[1] if len(args) > 1 else "")
        if name in ("win", "phone"):
            return frame(name, args[0], args[1], len(args) > 2 and args[2] == "eager")
        if name == "site":
            return SITE
        if name == "webapp":
            return WEB_APP
        if name == "downloads":
            return DOWNLOADS
        raise SystemExit(f"{page}: unknown macro {{{{{name}}}}}")
    return MACRO.sub(sub, text)


def main() -> int:
    pages = sorted(SRC.glob("*.html"))
    if not pages:
        print("no pages found in", SRC)
        return 1
    for src in pages:
        html = expand(src.read_text(encoding="utf-8"), src.name)
        (OUT / src.name).write_text(html, encoding="utf-8")
        print("built", src.name, f"{len(html) // 1024} KB")
    urls = [("index.html", "1.0"), ("features.html", "0.8"), ("get.html", "0.9"), ("docs.html", "0.7"), ("report.html", "0.4")]
    today = date.today().isoformat()
    rows = "".join(
        f"  <url>\n    <loc>{SITE}/{'' if p == 'index.html' else p}</loc>\n    <lastmod>{today}</lastmod>\n    <priority>{pr}</priority>\n  </url>\n"
        for p, pr in urls)
    (OUT / "sitemap.xml").write_text(f'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n{rows}</urlset>\n', encoding="utf-8")
    (OUT / "robots.txt").write_text(f"User-agent: *\nAllow: /\n\nSitemap: {SITE}/sitemap.xml\n", encoding="utf-8")
    print("wrote sitemap.xml and robots.txt for", SITE)
    return 0


if __name__ == "__main__":
    sys.exit(main())
