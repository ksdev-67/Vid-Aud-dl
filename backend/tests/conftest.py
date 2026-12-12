"""Runs the real VidAud server (Starlette + uvicorn) against the yt-dlp stub."""
import os
import socket
import sys
import tempfile
import threading
import time
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parent.parent
STUBS = Path(__file__).resolve().parent / "stubs"

# Stub first, so `import yt_dlp` resolves to it; backend modules next.
sys.path.insert(0, str(BACKEND))
sys.path.insert(0, str(STUBS))

_tmp = tempfile.mkdtemp(prefix="vidaud-test-")
os.environ.setdefault("DATA_DIR", _tmp)
os.environ["REQUIRE_AUTH"] = "0"
os.environ["FILE_TTL_MINUTES"] = "1"
os.environ["ALLOWED_ORIGINS"] = "http://localhost:5000"


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture(scope="session")
def server():
    import uvicorn
    from starlette.responses import Response
    from starlette.routing import Route

    import security

    port = _free_port()
    os.environ["STUB_HOST"] = f"http://127.0.0.1:{port}"
    import yt_dlp
    yt_dlp.STUB_HOST = os.environ["STUB_HOST"]

    # The sandbox has no DNS. Named hosts resolve to a public address; IP
    # literals, localhost and *.local keep their real behaviour so the
    # private-address checks still run for real.
    import ipaddress
    import types

    real_gai = socket.getaddrinfo

    def fake_gai(host, port, *a, **kw):
        try:
            ipaddress.ip_address(host)
            return real_gai(host, port, *a, **kw)
        except ValueError:
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", port or 443))]

    security.socket = types.SimpleNamespace(gaierror=socket.gaierror, getaddrinfo=fake_gai)

    import app as app_module

    # Only the app's own copy is relaxed (for the stub thumbnail on 127.0.0.1);
    # security.validate_public_url itself stays untouched for the unit tests.
    real = security.validate_public_url
    app_module.validate_public_url = lambda u: u if str(u).startswith("http://127.0.0.1") else real(u)

    async def stub_thumb(request):
        svg = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#234"/></svg>'
        return Response(svg, media_type="image/svg+xml")

    app_module.app.router.routes.append(Route("/stub/thumb/{n}.svg", stub_thumb))

    config = uvicorn.Config(app_module.app, host="127.0.0.1", port=port, log_level="warning")
    srv = uvicorn.Server(config)
    thread = threading.Thread(target=srv.run, daemon=True)
    thread.start()
    for _ in range(100):
        if srv.started:
            break
        time.sleep(0.05)
    assert srv.started, "server did not start"
    yield {"base": f"http://127.0.0.1:{port}", "app": app_module}
    srv.should_exit = True
    thread.join(timeout=5)
