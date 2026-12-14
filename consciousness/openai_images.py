"""One controlled picture from the image endpoint of the configured base.

The request is fixed by the policy's image route: model, size and quality are
not chosen per call. The reply is returned as JPEG bytes with the provider's
reported usage and model, for the caller to settle and store. Failures are
adapter exceptions whose messages carry no URL, body, prompt or key.
"""
from __future__ import annotations

import base64
import binascii
from dataclasses import dataclass, field
import json

from consciousness.openai_compat_provider import (
    MalformedProviderResponse, ProviderNotConfigured, TransportRequest, _settings,
    urllib_transport,
)

OUTPUT_FORMAT = "jpeg"
OUTPUT_COMPRESSION = 70
_JPEG_MAGIC = b"\xff\xd8\xff"
# The reply is the picture in base64 beside a few counters. Text replies keep
# the adapter's 1 MiB bound; a picture needs more room than that.
MAX_REPLY_BYTES = 6 * 1024 * 1024


@dataclass(frozen=True)
class Picture:
    data: bytes | None = field(repr=False)
    usage: object = field(repr=False)
    reported_model: object = None


def build_request(route, prompt: str) -> dict:
    """The whole body. One picture, no stream, no per-user identifier."""
    return {"model": route.model, "prompt": prompt, "n": 1, "size": route.size,
            "quality": route.quality, "output_format": OUTPUT_FORMAT,
            "output_compression": OUTPUT_COMPRESSION}


def ready() -> bool:
    """Whether a base and a key are configured, asked before a call is counted."""
    settings = _settings()
    return settings.base is not None and not settings.key_invalid and bool(settings.api_key)


def prepare(route, prompt: str) -> TransportRequest:
    """Bind the route, the prompt and the configured key into one POST.

    The key and the base are read in one snapshot, and the base must still be
    the one the route's endpoint was checked against at startup: a key is never
    sent to a destination it was not configured beside. A prompt whose UTF-8
    length exceeds the route's input-token bound is refused unsent: a token is
    never shorter than a byte, so the byte length bounds the tokens counted.
    """
    from consciousness.model_policy import image_generations_url

    settings = _settings()
    if settings.base is None or settings.key_invalid or not settings.api_key:
        raise ProviderNotConfigured()
    if image_generations_url(settings.base.url) != route.endpoint:
        raise ProviderNotConfigured()
    if not isinstance(prompt, str) or not prompt or len(prompt.encode("utf-8")) > route.max_input_tokens:
        raise MalformedProviderResponse()
    body = json.dumps(build_request(route, prompt), ensure_ascii=False).encode("utf-8")
    return TransportRequest(
        method="POST", url=route.endpoint,
        headers=(("Authorization", f"Bearer {settings.api_key}"),
                 ("Content-Type", "application/json")),
        body=body, timeout=float(route.timeout_seconds))


def complete_jpeg(data: object) -> bool:
    """Whether ``data`` is a whole baseline or progressive JPEG, by its structure.

    Walks the segments from the start marker to the scan, requires a frame
    header on the way, and requires the end marker to close the file. It does
    not decode the picture.
    """
    if not isinstance(data, bytes) or not data.startswith(_JPEG_MAGIC) or not data.endswith(b"\xff\xd9"):
        return False
    position, framed = 2, False
    while position + 4 <= len(data):
        if data[position] != 0xFF:
            return False
        marker = data[position + 1]
        if marker == 0xFF:  # fill byte
            position += 1
            continue
        length = int.from_bytes(data[position + 2:position + 4], "big")
        if length < 2 or position + 2 + length > len(data):
            return False
        if marker == 0xDA:  # start of scan: entropy-coded data follows to the end marker
            return framed and position + 2 + length < len(data) - 2
        if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
            framed = True
        position += 2 + length
    return False


def _picture(reply: dict) -> bytes | None:
    try:
        item = reply["data"][0]["b64_json"]
        if not isinstance(item, str) or not item:
            return None
        data = base64.b64decode(item, validate=True)
    except (ValueError, KeyError, IndexError, TypeError, binascii.Error):
        return None
    return data if complete_jpeg(data) else None


def parse(raw: bytes) -> Picture:
    """Read the picture and, independently of it, the usage and model beside it.

    A reply can report what was billed and still carry no usable picture, so
    ``data`` is None then and the caller settles on the evidence. Only a reply
    with neither a picture nor any billing evidence is malformed outright.
    """
    try:
        reply = json.loads(raw)
    except ValueError:
        raise MalformedProviderResponse() from None
    if not isinstance(reply, dict):
        raise MalformedProviderResponse()
    data, usage, model = _picture(reply), reply.get("usage"), reply.get("model")
    if data is None and usage is None and model is None:
        raise MalformedProviderResponse()
    return Picture(data, usage, model)


def send(request: TransportRequest, transport=None) -> Picture:
    """One POST through the text adapter's transport: no retry, redirect or proxy."""
    if transport is None:
        _status, _headers, raw = urllib_transport(request, MAX_REPLY_BYTES)
    else:
        _status, _headers, raw = transport(request)
    return parse(raw)
