"""Optional product analytics (PostHog), off unless the operator turns it on.

Set both `NESTED_WORLDS_POSTHOG_KEY` (the project token, `phc_...`) and
`NESTED_WORLDS_POSTHOG_HOST` (the ingestion host, for example
`https://us.i.posthog.com`). With either one missing or malformed the module
stays off: nothing is sent, the browser is told analytics is off, and the page
security policy is unchanged. A bad value logs one warning and never stops
the boot.

What leaves the server is a closed list: the name of a chronicle event a
player authored, the place it happened at, the player's credential hash
(the same sha256(key)[:16] the chronicle stores as `actor_identity`), and,
for a player who registered through a group link, the group name the
operator gave that link. No speech, chat, answers, display names, invite
keys or addresses are sent, and rows written by the world's own agents are
skipped.

Sending never runs on a request thread. Events go to a bounded queue that one
daemon thread drains; when PostHog is slow or down the queue fills and new
events are dropped, so analytics can never hold up play.
"""
from __future__ import annotations

import hashlib
import json
import logging
import os
import queue
import re
import threading
import time
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timezone
from urllib.parse import urlparse

_log = logging.getLogger("nested_worlds.analytics")

KEY_ENV = "NESTED_WORLDS_POSTHOG_KEY"
HOST_ENV = "NESTED_WORLDS_POSTHOG_HOST"

_SDK_INFO = "enfolded-server/1"
_CAPTURE_PATH = "/i/v1/analytics/events"
_QUEUE_SIZE = 1000
_BATCH_SIZE = 50
_FLUSH_SECONDS = 5.0
_TIMEOUT_SECONDS = 5.0
_ATTEMPTS = 3
_RETRY_STATUS = frozenset({404, 408, 429, 500, 502, 503, 504})

# Chronicle event types a player authors, and the event name each one sends.
# The same list scripts/beta_metrics.py counts as human activity.
EVENTS = {
    "PLAYER_JOIN": "session started",
    "PLAYER_LEAVE": "session ended",
    "PLAYER_MOVE": "moved",
    "PLAYER_SPEAK": "spoke to place",
    "AGENT_VOICE": "spoke to traveler",
    "PUZZLE_ATTEMPT": "puzzle attempted",
    "PUZZLE_SOLVED": "puzzle solved",
    "PUZZLE_FAILED": "puzzle failed",
    "SCALE_ACT": "scale act",
    "INTERVENTION_COMMITTED": "act committed",
}
# On these rows data.agent names an ambient agent as the actor. AGENT_VOICE
# is the exception: there it names the traveler the player addressed.
_AGENT_TAGGED = frozenset({
    "SCALE_ACT", "INTERVENTION_COMMITTED", "PUZZLE_ATTEMPT",
    "PUZZLE_SOLVED", "PUZZLE_FAILED"})
_CREDENTIAL_HASH = re.compile(r"[0-9a-f]{16}\Z")
_KEY_SHAPE = re.compile(r"phc_[A-Za-z0-9]{20,100}\Z")

_lock = threading.Lock()
_key = ""
_host = ""
_queue: queue.Queue | None = None
_worker: threading.Thread | None = None


def _read_host(raw: str) -> str:
    """Return a bare https origin, or "" when the value is not one."""
    try:
        parsed = urlparse(raw.strip())
        number = parsed.port  # raises on a port that is not a number in range
    except ValueError:
        return ""
    if parsed.scheme != "https" or not parsed.hostname:
        return ""
    if parsed.username or parsed.password or parsed.path not in ("", "/"):
        return ""
    if parsed.query or parsed.fragment:
        return ""
    if not re.fullmatch(r"[a-z0-9.-]+", parsed.hostname) or "." not in parsed.hostname:
        return ""
    port = f":{number}" if number else ""
    return f"https://{parsed.hostname}{port}"


def setup() -> None:
    """Read the configuration once at boot. Never raises."""
    global _key, _host
    key = os.environ.get(KEY_ENV, "").strip()
    raw_host = os.environ.get(HOST_ENV, "").strip()
    with _lock:
        _key = _host = ""
        if not key and not raw_host:
            return
        host = _read_host(raw_host)
        if not _KEY_SHAPE.fullmatch(key) or not host:
            _log.warning(
                "Product analytics is off: %s must be a PostHog project token "
                "(phc_...) and %s an https ingestion host.", KEY_ENV, HOST_ENV)
            return
        _key, _host = key, host
    _log.info("Product analytics is on (%s)", host)


def start() -> None:
    """Boot step: read the settings and, when on, listen to the chronicle."""
    import persistence
    setup()
    persistence.set_mutation_listener(mutation_recorded if enabled() else None)


def enabled() -> bool:
    return bool(_key and _host)


def distinct_id(user_key: str) -> str:
    """The id both the browser and the server send for one invite key.

    The chronicle's frozen credential hash, so a PostHog person lines up with
    `actor_identity` without the key itself ever leaving the server.
    """
    if not user_key:
        return ""
    return hashlib.sha256(user_key.encode("utf-8")).hexdigest()[:16]


def _assets_host(host: str) -> str:
    """PostHog Cloud serves project configuration from a sibling host."""
    for region in ("us", "eu"):
        if host == f"https://{region}.i.posthog.com":
            return f"https://{region}-assets.i.posthog.com"
    return ""


def csp_connect_sources() -> str:
    """Extra connect-src entries for the app page; "" when analytics is off."""
    if not enabled():
        return ""
    assets = _assets_host(_host)
    return f" {_host}" + (f" {assets}" if assets else "")


def csp_worker_directive() -> str:
    """The session recorder packs its data in a worker it builds from a blob.

    Without this the page policy's `script-src 'self'` refuses that worker
    and no recording is made. "" when analytics is off, so the default policy
    is unchanged.
    """
    return " worker-src 'self' blob:;" if enabled() else ""


def client_config(user_key: str) -> dict:
    """What the browser needs to start. The project token is public by design."""
    identity = distinct_id(user_key)
    if not enabled() or not identity:
        return {"enabled": False}
    return {"enabled": True, "key": _key, "host": _host, "distinct_id": identity}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def capture(identity: str, event: str, properties: dict | None = None) -> None:
    """Queue one event. Drops it when analytics is off or the queue is full."""
    if not enabled() or not identity:
        return
    item = {
        "event": event,
        "uuid": str(uuid.uuid4()),
        "distinct_id": identity,
        "timestamp": _now(),
        "properties": dict(properties or {}, source="server"),
    }
    try:
        _ensure_worker().put_nowait(item)
    except queue.Full:
        pass


def invite_group_known(identity: str, group: str | None) -> None:
    """Record the group link a player joined through on their PostHog person.

    The group name is the operator's label for the link ("Marketing team"),
    not anything the player wrote. Sent as PostHog's `$set` event, which
    sets a person property and counts as no play event. Nothing is sent for
    a player who did not come through a group link.
    """
    if not group:
        return
    capture(identity, "$set", {"$set": {"invite_group": group}})


def mutation_recorded(mutation_type: str, actor_identity: str | None,
                      node_name: str | None, data: dict | None) -> None:
    """Chronicle listener: send the rows a player authored, and only their kind.

    Registered by `start` when analytics is on.
    """
    event = EVENTS.get(mutation_type)
    if event is None or not enabled():
        return
    if not actor_identity or not _CREDENTIAL_HASH.fullmatch(actor_identity):
        return
    data = data if isinstance(data, dict) else {}
    if mutation_type in _AGENT_TAGGED and data.get("agent"):
        return
    if mutation_type == "PUZZLE_SOLVED" and data.get("entangled_with") is not None:
        return  # the world resolving a twin, not a second solve
    properties = {"place": node_name} if isinstance(node_name, str) else {}
    capture(actor_identity, event, properties)


def _ensure_worker() -> queue.Queue:
    global _queue, _worker
    with _lock:
        if _queue is None:
            _queue = queue.Queue(maxsize=_QUEUE_SIZE)
        if _worker is None or not _worker.is_alive():
            _worker = threading.Thread(
                target=_drain, args=(_queue,), name="product-analytics", daemon=True)
            _worker.start()
        return _queue


def _drain(pending: queue.Queue) -> None:
    while True:
        batch = [pending.get()]
        deadline = time.monotonic() + _FLUSH_SECONDS
        while len(batch) < _BATCH_SIZE:
            try:
                batch.append(pending.get(timeout=max(0.0, deadline - time.monotonic())))
            except queue.Empty:
                break
        try:
            _send(batch)
        except Exception:  # analytics must never take the thread down
            _log.warning("Product analytics batch failed", exc_info=True)


def _retry_after(value: str | None, fallback: float) -> float:
    """Seconds PostHog asked us to wait, capped so the queue keeps moving."""
    try:
        return min(max(float(value), 0.0), 30.0)
    except (TypeError, ValueError):
        return fallback


def _unaccepted(batch: list[dict], answer: bytes) -> list[dict]:
    """Read a 200's per-event results: log what was dropped, return retries.

    The capture API answers `{"results": {uuid: {"result": ...}}}` with
    `ok`, `warning`, `drop` or `retry` for each event. An answer in any other
    shape is taken as accepted, since nothing in it asks for anything back.
    """
    try:
        results = json.loads(answer or b"{}").get("results")
    except (ValueError, AttributeError):
        return []
    if not isinstance(results, dict):
        return []
    verdict = {}
    for item in batch:
        entry = results.get(item["uuid"])
        verdict[item["uuid"]] = entry.get("result") if isinstance(entry, dict) else None
    dropped = sum(1 for result in verdict.values() if result == "drop")
    if dropped:
        _log.warning("Product analytics: PostHog dropped %d of %d events",
                     dropped, len(batch))
    return [item for item in batch if verdict[item["uuid"]] == "retry"]


def _send(batch: list[dict]) -> bool:
    """POST one batch to PostHog's capture API. True when it was accepted."""
    key, host = _key, _host
    if not key or not host:
        return False
    body = json.dumps({"created_at": _now(), "batch": batch}).encode("utf-8")
    request_id = str(uuid.uuid4())
    for attempt in range(1, _ATTEMPTS + 1):
        request = urllib.request.Request(
            host + _CAPTURE_PATH, data=body, method="POST",
            headers={
                "Authorization": f"Bearer {key}",
                "Content-Type": "application/json",
                "User-Agent": _SDK_INFO,
                "PostHog-Sdk-Info": _SDK_INFO,
                "PostHog-Request-Id": request_id,
                "PostHog-Attempt": str(attempt),
                "PostHog-Request-Timestamp": _now(),
            })
        wait = float(attempt)
        try:
            with urllib.request.urlopen(request, timeout=_TIMEOUT_SECONDS) as response:
                answer = response.read()
            again = _unaccepted(batch, answer)
            if not again:
                return True
            # Only the events PostHog asked for again go back, under the
            # same request id and their own uuids.
            batch = again
            body = json.dumps({"created_at": _now(), "batch": batch}).encode("utf-8")
        except urllib.error.HTTPError as exc:
            if exc.code not in _RETRY_STATUS:
                _log.warning("Product analytics refused a batch: HTTP %s", exc.code)
                return False
            wait = _retry_after(exc.headers.get("Retry-After"), wait)
        except (urllib.error.URLError, TimeoutError, OSError):
            pass
        if attempt < _ATTEMPTS:
            time.sleep(wait)
    _log.warning("Product analytics dropped a batch of %d after %d attempts",
                 len(batch), _ATTEMPTS)
    return False
