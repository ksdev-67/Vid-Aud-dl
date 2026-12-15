"""Helpers that only matter when the server runs inside the desktop app."""
from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path


def downloads_dir() -> Path:
    """The user's Downloads folder (follows a redirected folder on Windows)."""
    if os.name == "nt":
        try:
            import ctypes
            from ctypes import wintypes

            class GUID(ctypes.Structure):
                _fields_ = [("a", wintypes.DWORD), ("b", wintypes.WORD), ("c", wintypes.WORD), ("d", ctypes.c_ubyte * 8)]

            # FOLDERID_Downloads = {374DE290-123F-4565-9164-39C4925E467B}
            fid = GUID(0x374DE290, 0x123F, 0x4565, (ctypes.c_ubyte * 8)(0x91, 0x64, 0x39, 0xC4, 0x92, 0x5E, 0x46, 0x7B))
            out = ctypes.c_wchar_p()
            if ctypes.windll.shell32.SHGetKnownFolderPath(ctypes.byref(fid), 0, None, ctypes.byref(out)) == 0:
                path = Path(out.value)
                ctypes.windll.ole32.CoTaskMemFree(out)
                return path
        except Exception:
            pass
    return Path.home() / "Downloads"


def unique_path(folder: Path, name: str) -> Path:
    """`name`, or `name (1)`, `name (2)`... when a file of that name already exists."""
    target = folder / name
    if not target.exists():
        return target
    stem, suffix = target.stem, target.suffix
    for n in range(1, 10000):
        candidate = folder / f"{stem} ({n}){suffix}"
        if not candidate.exists():
            return candidate
    raise OSError("Could not find a free file name.")


def reveal(path: Path) -> None:
    """Show a file (or open a folder) in the system file manager."""
    if sys.platform == "win32":
        if path.is_file():
            subprocess.Popen(["explorer", f"/select,{path}"])
        else:
            os.startfile(str(path))  # type: ignore[attr-defined]
    elif sys.platform == "darwin":
        subprocess.Popen(["open", "-R", str(path)] if path.is_file() else ["open", str(path)])
    else:
        subprocess.Popen(["xdg-open", str(path.parent if path.is_file() else path)])


# Only things a media player or viewer handles are opened directly. Anything else
# (a program, a script, a shortcut...) is shown in the folder instead of being run.
MEDIA_EXTS = {
    ".mp4", ".m4v", ".mkv", ".webm", ".mov", ".avi", ".flv", ".3gp", ".ts", ".mpg", ".mpeg", ".ogv",
    ".mp3", ".m4a", ".aac", ".opus", ".ogg", ".oga", ".flac", ".wav", ".wma", ".weba",
    ".jpg", ".jpeg", ".png", ".webp", ".gif",
}


def open_path(path: Path) -> bool:
    """Open a saved media file in the default player. Returns False when it was only revealed."""
    if path.suffix.lower() not in MEDIA_EXTS or not path.is_file():
        reveal(path)
        return False
    if sys.platform == "win32":
        os.startfile(str(path))  # type: ignore[attr-defined]
    elif sys.platform == "darwin":
        subprocess.Popen(["open", str(path)])
    else:
        subprocess.Popen(["xdg-open", str(path)])
    return True
