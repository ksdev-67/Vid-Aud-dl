"""Runs android_main.start() like the phone app does, with a fake media store. Used by test_android.py."""
import os
import shutil
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE / "stubs"))  # the yt-dlp stand-in

import ipaddress  # noqa: E402
import socket  # noqa: E402
import types  # noqa: E402

import android_main  # noqa: E402
import security  # noqa: E402

# The sandbox has no DNS: named hosts resolve to a public address, IP literals keep real behaviour.
_real = socket.getaddrinfo


def _fake(host, port, *a, **kw):
    try:
        ipaddress.ip_address(host)
        return _real(host, port, *a, **kw)
    except ValueError:
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", port or 443))]


security.socket = types.SimpleNamespace(gaierror=socket.gaierror, getaddrinfo=_fake)


class FakeStore:
    """Stands in for the Kotlin MediaExporter: 'publishes' a file into a folder and returns a content:// address."""

    def __init__(self, gallery):
        self.gallery, self.count = Path(gallery), 0

    def export(self, context, path, name, mime, folder):
        self.count += 1
        dest = self.gallery / folder / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(path, dest)
        return f"content://media/external/{folder.split('/')[0].lower()}/{self.count}"


port, token, files, static, libs, gallery = sys.argv[1:7]
android_main.start(port, token, files, static, libs, "9.9.9", exporter=FakeStore(gallery), context=object())
while True:
    time.sleep(1)
