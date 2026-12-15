"""The phone app's setup, runnable on a computer: the in-app server serves the screens, needs a key,
and gives finished files to a fake media store. Uses a *fake* yt-dlp, so nothing real is downloaded.

    python3 dev/run_android_demo.py       # open http://127.0.0.1:17900/ (the key is printed)
"""
import os
import sys
import shutil
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))
sys.path.insert(0, str(ROOT / "backend" / "tests" / "stubs"))

PORT = int(os.environ.get("PORT", "17900"))
TOKEN = os.environ.get("VIDAUD_TOKEN", "demo-key")
WORK = Path(os.environ.get("DEMO_DIR") or tempfile.mkdtemp(prefix="vidaud-phone-"))
os.environ.update({
    "VIDAUD_DESKTOP": "1", "VIDAUD_ANDROID": "1", "VIDAUD_TOKEN": TOKEN,
    "DATA_DIR": str(WORK / "work"), "VIDAUD_SAVE_DIR": str(WORK / "saved"),
    "VIDAUD_STATIC_DIR": os.environ.get("VIDAUD_STATIC_DIR", str(ROOT / "public")),
    "STUB_HOST": f"http://127.0.0.1:{PORT}",
})
(WORK / "gallery").mkdir(parents=True, exist_ok=True)

import socket  # noqa: E402
import types  # noqa: E402
import ipaddress  # noqa: E402

import uvicorn  # noqa: E402
from starlette.responses import Response  # noqa: E402
from starlette.routing import Route  # noqa: E402

import security  # noqa: E402

_real = socket.getaddrinfo


def _gai(host, port, *a, **kw):
    try:
        ipaddress.ip_address(host)
        return _real(host, port, *a, **kw)
    except ValueError:
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", port or 443))]


security.socket = types.SimpleNamespace(gaierror=socket.gaierror, getaddrinfo=_gai)

import config  # noqa: E402
import app as app_module  # noqa: E402

_validate = security.validate_public_url
app_module.validate_public_url = lambda u: u if str(u).startswith("http://127.0.0.1") else _validate(u)

PALETTE = ["#1d2b64", "#2f54eb", "#0f766e", "#7c2d12", "#4c1d95"]


async def demo_thumb(request):
    n = int(request.path_params["n"]) % len(PALETTE)
    a, b = PALETTE[n], PALETTE[(n + 2) % len(PALETTE)]
    svg = ('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><defs>'
           f'<linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="{a}"/><stop offset="1" stop-color="{b}"/></linearGradient></defs>'
           '<rect width="640" height="360" fill="url(#g)"/><circle cx="470" cy="110" r="46" fill="#fff" fill-opacity=".85"/>'
           '<path d="M0 300 L150 190 L260 270 L390 160 L520 280 L640 210 V360 H0Z" fill="#000" fill-opacity=".35"/></svg>')
    return Response(svg, media_type="image/svg+xml")


app_module.app.router.routes.insert(0, Route("/stub/thumb/{n:int}.svg", demo_thumb))

_count = [0]


def fake_store(path, kind="video"):
    """What MediaExporter does on the phone: publish the file and give back a content:// address."""
    audio = path.suffix.lower() in (".m4a", ".mp3", ".opus")
    folder = "Music/VidAud" if audio else "Movies/VidAud"
    dest = WORK / "gallery" / folder / path.name
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy(path, dest)
    path.unlink()
    _count[0] += 1
    return f"content://media/external/{folder.split('/')[0].lower()}/{_count[0]}", folder


config.ON_SAVED = fake_store

if __name__ == "__main__":
    print(f"VidAud phone demo on http://127.0.0.1:{PORT}/  (key: {TOKEN})", flush=True)
    uvicorn.run(app_module.app, host="127.0.0.1", port=PORT, log_level="warning")
