"""Generated scene pictures kept on this server's own disk.

A controlled image call returns the picture itself, not an address, so the
bytes are written beside the world database and served from ``/media/generated/``.
The name is a digest of the picture and the place key: it carries no player
data and cannot be guessed, and the route is public like the rest of ``/media/``
so a page can load it as an ordinary image.
"""
from __future__ import annotations

import hashlib
import os
from pathlib import Path
import re

import persistence

PREFIX = "/media/generated/"
STORE_LIMIT_BYTES = 256 * 1024 * 1024
MAX_PICTURE_BYTES = 4 * 1024 * 1024
_NAME = re.compile(r"[0-9a-f]{40}\.jpg")


def _root() -> Path:
    return Path(persistence._DB_PATH).parent / "scene-images"


def stored(url: object) -> bool:
    """Whether ``url`` names a picture that is still on disk."""
    if not isinstance(url, str) or not url.startswith(PREFIX):
        return False
    name = url[len(PREFIX):]
    return bool(_NAME.fullmatch(name)) and (_root() / name).is_file()


def has_room(size: int = MAX_PICTURE_BYTES) -> bool:
    """Whether the store can take another picture without passing its limit.

    Checked before a picture is paid for, so a full disk refuses the call
    instead of discarding its result.
    """
    root = _root()
    try:
        used = sum(entry.stat().st_size for entry in os.scandir(root) if entry.is_file())
    except FileNotFoundError:
        used = 0
    return used + size <= STORE_LIMIT_BYTES


def store(node_key: str, data: bytes) -> str:
    """Write one picture atomically and return the address it is served at."""
    if not isinstance(data, bytes) or not 0 < len(data) <= MAX_PICTURE_BYTES:
        raise ValueError("picture size")
    name = hashlib.sha256(node_key.encode("utf-8") + b"\0" + data).hexdigest()[:40] + ".jpg"
    root = _root()
    root.mkdir(parents=True, exist_ok=True)
    partial = root / (name + ".part")
    partial.write_bytes(data)
    os.replace(partial, root / name)
    return PREFIX + name


def handle(handler, path: str) -> bool:
    """Serve one stored picture; every other name under the prefix is absent."""
    if not path.startswith(PREFIX):
        return False
    name = path[len(PREFIX):]
    target = _root() / name
    if not _NAME.fullmatch(name) or not target.is_file():
        handler._send_error("no such scene", 404)
        return True
    from server import handlers
    body = target.read_bytes()
    handler.send_response(200)
    handler.send_header("Content-Type", "image/jpeg")
    handler.send_header("Content-Length", str(len(body)))
    # Named by its content, so it never changes under its name.
    handler.send_header("Cache-Control", handlers._IMMUTABLE_CACHE)
    handler._send_security_headers()
    handler.end_headers()
    handler.wfile.write(body)
    handler._resp_len = len(body)
    return True
