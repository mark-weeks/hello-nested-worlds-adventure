"""Generated scene pictures kept on this server's own disk.

A controlled image call returns the picture itself, not an address, so the
bytes are written beside the world database and served from ``/media/generated/``.
The name is a digest of the picture and the place key: it carries no player
data and cannot be guessed, and the route is public like the rest of ``/media/``
so a page can load it as an ordinary image.
"""
from __future__ import annotations

from contextlib import contextmanager
import hashlib
import os
from pathlib import Path
import re
import threading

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


_lock = threading.Lock()
_held_bytes = 0
_making: dict[str, threading.Lock] = {}
_waiting: dict[str, int] = {}


def _used() -> int:
    total = 0
    try:
        entries = list(os.scandir(_root()))
    except FileNotFoundError:
        return 0
    for entry in entries:
        try:
            if entry.is_file():
                total += entry.stat().st_size
        except FileNotFoundError:
            continue  # renamed or removed while the folder was read
    return total


def has_room(size: int = MAX_PICTURE_BYTES) -> bool:
    """Whether the store, with the pictures now being made, can take another."""
    with _lock:
        return _used() + _held_bytes + size <= STORE_LIMIT_BYTES


@contextmanager
def room(size: int = MAX_PICTURE_BYTES):
    """Hold space for one picture while it is paid for and written.

    Yields False when the store, counting every picture in flight, has no
    room: the caller then refuses before a call is paid for. The hold is
    given back whether the picture was written or the call failed.
    """
    global _held_bytes
    with _lock:
        granted = _used() + _held_bytes + size <= STORE_LIMIT_BYTES
        if granted:
            _held_bytes += size
    try:
        yield granted
    finally:
        if granted:
            with _lock:
                _held_bytes -= size


@contextmanager
def making(node_key: str):
    """One maker at a time for a picture key; later callers wait, then recheck the cache."""
    with _lock:
        gate = _making.setdefault(node_key, threading.Lock())
        _waiting[node_key] = _waiting.get(node_key, 0) + 1
    try:
        with gate:
            yield
    finally:
        with _lock:
            _waiting[node_key] -= 1
            if not _waiting[node_key]:
                del _waiting[node_key]
                del _making[node_key]


def store(node_key: str, data: bytes) -> str:
    """Write one picture atomically and return the address it is served at."""
    from consciousness.openai_images import complete_jpeg
    if not isinstance(data, bytes) or len(data) > MAX_PICTURE_BYTES or not complete_jpeg(data):
        raise ValueError("picture")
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
