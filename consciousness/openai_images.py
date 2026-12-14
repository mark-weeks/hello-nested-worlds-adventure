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
    data: bytes = field(repr=False)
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

    A prompt whose UTF-8 length exceeds the route's input-token bound is
    refused unsent: a token is never shorter than a byte, so the byte length
    is an upper bound on the tokens the provider will count.
    """
    settings = _settings()
    if settings.base is None or settings.key_invalid or not settings.api_key:
        raise ProviderNotConfigured()
    if not isinstance(prompt, str) or not prompt or len(prompt.encode("utf-8")) > route.max_input_tokens:
        raise MalformedProviderResponse()
    body = json.dumps(build_request(route, prompt), ensure_ascii=False).encode("utf-8")
    return TransportRequest(
        method="POST", url=route.endpoint,
        headers=(("Authorization", f"Bearer {settings.api_key}"),
                 ("Content-Type", "application/json")),
        body=body, timeout=float(route.timeout_seconds))


def parse(raw: bytes) -> Picture:
    """Read one base64 JPEG and the usage beside it; anything else is malformed."""
    try:
        reply = json.loads(raw)
        item = reply["data"][0]["b64_json"]
        if not isinstance(item, str) or not item:
            raise ValueError
        data = base64.b64decode(item, validate=True)
    except (ValueError, KeyError, IndexError, TypeError, binascii.Error):
        raise MalformedProviderResponse() from None
    if not data.startswith(_JPEG_MAGIC):
        raise MalformedProviderResponse()
    return Picture(data, reply.get("usage"), reply.get("model"))


def send(request: TransportRequest, transport=None) -> Picture:
    """One POST through the text adapter's transport: no retry, redirect or proxy."""
    if transport is None:
        _status, _headers, raw = urllib_transport(request, MAX_REPLY_BYTES)
    else:
        _status, _headers, raw = transport(request)
    return parse(raw)
