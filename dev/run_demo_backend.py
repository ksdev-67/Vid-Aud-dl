"""Run the real VidAud API against a *fake* yt-dlp, so the web app can be tried
without downloading anything real (no network, no yt-dlp, no Firebase login).

    python3 dev/run_demo_backend.py            # API on http://127.0.0.1:7860
    python3 -m http.server 5000 -d public      # web app on http://localhost:5000

In the app, open Settings -> Server and point it at http://127.0.0.1:7860.
Never deploy this: it disables sign-in and the private-address guard for the
demo thumbnails.
"""
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BACKEND = ROOT / "backend"
sys.path.insert(0, str(BACKEND))
sys.path.insert(0, str(BACKEND / "tests" / "stubs"))  # `import yt_dlp` -> the stub

PORT = int(os.environ.get("PORT", "7860"))
os.environ.setdefault("REQUIRE_AUTH", "0")
os.environ.setdefault("ALLOWED_ORIGINS", "*")
os.environ.setdefault("DATA_DIR", str(ROOT / ".demo-data"))
os.environ["STUB_HOST"] = f"http://127.0.0.1:{PORT}"

import socket  # noqa: E402
import types  # noqa: E402

import uvicorn  # noqa: E402
from starlette.responses import Response  # noqa: E402
from starlette.routing import Route  # noqa: E402

import security  # noqa: E402

# No DNS needed for the demo: named hosts count as public.
_real_gai = socket.getaddrinfo


def _gai(host, port, *a, **kw):
    import ipaddress
    try:
        ipaddress.ip_address(host)
        return _real_gai(host, port, *a, **kw)
    except ValueError:
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", port or 443))]


security.socket = types.SimpleNamespace(gaierror=socket.gaierror, getaddrinfo=_gai)

import app as app_module  # noqa: E402

_real_validate = security.validate_public_url
app_module.validate_public_url = lambda u: u if str(u).startswith("http://127.0.0.1") else _real_validate(u)

PALETTE = ["#1d2b64", "#2f54eb", "#0f766e", "#7c2d12", "#4c1d95"]


async def demo_thumb(request):
    n = int(request.path_params["n"]) % len(PALETTE)
    a, b = PALETTE[n], PALETTE[(n + 2) % len(PALETTE)]
    svg = (
        '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">'
        f'<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="{a}"/>'
        f'<stop offset="1" stop-color="{b}"/></linearGradient></defs>'
        '<rect width="640" height="360" fill="url(#g)"/>'
        '<circle cx="470" cy="110" r="46" fill="#fff" fill-opacity=".85"/>'
        '<path d="M0 300 L150 190 L260 270 L390 160 L520 280 L640 210 V360 H0Z" fill="#000" fill-opacity=".35"/>'
        "</svg>"
    )
    return Response(svg, media_type="image/svg+xml")


app_module.app.router.routes.append(Route("/stub/thumb/{n:int}.svg", demo_thumb))

if __name__ == "__main__":
    print(f"VidAud demo API on http://127.0.0.1:{PORT} (fake yt-dlp, no sign-in)")
    uvicorn.run(app_module.app, host="127.0.0.1", port=PORT, log_level="warning")
