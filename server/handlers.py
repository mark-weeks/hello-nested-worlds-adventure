"""HTTP request dispatch for the nested-worlds server."""
from __future__ import annotations

import gzip
import hashlib
import json
import logging
import mimetypes
import secrets
import socket
import sqlite3
import time
import unicodedata
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from typing import Any, Mapping
from urllib.parse import parse_qs, quote, urlparse

import causality
import persistence
from causality import CausalityBus, EventKind
from causality.delivery import accept_event, accept_verb
from consciousness import honesty, model_dispatch, runtime
from agents import identities
from agents.agent import Agent
from agents.personas import by_name as persona_by_name, for_name as persona_for_name
from multiverse import naming, store, wrap
from multiverse.generator import BREADTH_ENVELOPE
from multiverse.node import SpatialNode
from multiverse.utils import (
    apply_property_overrides, apply_ripple_scores, build_distance_map,
    count_nodes, find_node,
)
from multiverse.verbs import (
    verb_for_level,
)
from puzzles import boards as puzzle_boards
from puzzles import gates, PuzzleKind
from puzzles.augury import augury_rules
from puzzles.engine import PuzzleEngine
from puzzles.judge import feedback as puzzle_feedback, is_correct
from server import guard, imageprompt, moderation, observability, participation, product_analytics
from server.rooms import (
    agent_enter, agent_leave, agent_move, agent_persona, broadcast, company_at, get_room,
    puzzle_attempt, refresh_puzzle_session, will_store_guess,
)
from server.world_mechanics import (
    check_constellation as _check_constellation,
    constellation_fields as _constellation_fields,
    entangled_twin as _entangled_twin,
    node_addresses as _node_addresses,
    resolve_entangled_twin as _resolve_entangled_twin,
    resolve_node as _resolve_node,
    served_children as _served_children,
)
from server.websocket import handle_websocket


_STATIC_DIR   = Path(__file__).parent.parent / "static"
_FRONTEND_DIR = _STATIC_DIR / "app"
_log = logging.getLogger("nested_worlds")
_MAX_BODY = 64 * 1024  # 64 KB
# What a reader would not see: format characters (U+200B, U+2060, U+FEFF,
# soft hyphen, bidi marks …), controls, bare combining marks, and every kind
# of space. str.strip() clears only the spaces, so a line of U+200B alone
# used to pass the empty check and be spoken. Hangul fillers and the blank
# braille cell are letters or a symbol, so the category test keeps a line
# made only of them; the denylist treats that line as empty too. The check
# decides emptiness only; the characters themselves stay in the line — an
# emoji joiner, a Persian ZWNJ or a Thai word break is the player's text,
# not noise.
_INVISIBLE_CATEGORIES = frozenset({"Cf", "Cc", "Mn", "Me", "Zs", "Zl", "Zp"})
_INVISIBLE_CHARACTERS = frozenset({
    "\u115f",  # HANGUL CHOSEONG FILLER
    "\u3164",  # HANGUL FILLER
    "\uffa0",  # HALFWIDTH HANGUL FILLER
    "\u2800",  # BRAILLE PATTERN BLANK
})


def _has_visible_text(text: str) -> bool:
    return any(
        ch not in _INVISIBLE_CHARACTERS
        and unicodedata.category(ch) not in _INVISIBLE_CATEGORIES
        for ch in text
    )


# ── World rebuild ──────────────────────────────────────────────────────────

def _flatten_qs(qs: Mapping[str, list[str]]) -> dict[str, str]:
    return {k: v[0] for k, v in qs.items() if v}


def _build_world(params: Mapping[str, Any]) -> tuple[SpatialNode, int, int]:
    """Generate a world tree from params dict (scalar values).

    Caller is responsible for catching ValueError on bad ints / generator
    arguments. `guard.validate_world_params` clamps depth so a request
    can't ask for a runaway tree. Breadth params, once client inputs, are
    accepted for URL compatibility and ignored: the world's shape is the
    canonical BREADTH_BY_LEVEL profile — the same seed must be the same
    world for every participant, or persisted history fragments.
    """
    guard.validate_world_params(params)
    seed  = guard.world_seed(params.get("seed"))
    depth = int(params.get("depth",  6))
    root = store.world_tree(seed=seed, max_depth=depth)
    # Hydrate the world's durable evolution onto the stored tree:
    # persisted causal pressure, then the property overlay written by
    # causal-event effects (multiverse/effects.py) — so the world every
    # participant sees carries what has happened in it.
    apply_ripple_scores(root, persistence.load_ripple_scores(seed))
    apply_property_overrides(root, persistence.load_node_property_overrides(seed))
    return root, seed, depth


def _place_depth(node: SpatialNode) -> int:
    """The place's depth: the length of its address (ADR-041 D3), or 1 for
    a node that carries none."""
    return len(naming.node_address(node) or "") or 1


def _with_child_ring(seed: int, node: SpatialNode) -> SpatialNode:
    """The place plus its immediate children, when the world has any.

    A view cut at the place — either because the client asked for less,
    or because the place is the deepest level they loaded — has no
    children. ``stage_cascade`` would then queue only the upward hop, and
    a constellation container would omit its nested progress. One more
    level is that first ring. The world's leaf level has no children in
    any view.
    """
    if node.children or _place_depth(node) >= guard.MAX_DEPTH:
        return node
    # One indexed child read would attach bare born rows: no parent link,
    # ripple, or property overlay. This rebuild is the same hydrated tree
    # the rest of the request already uses, for a horizon leaf and for a
    # place one level below the view.
    deeper, _, _ = _build_world({
        "seed": seed,
        "depth": min(_place_depth(node) + 1, guard.MAX_DEPTH),
    })
    found = find_node(deeper, node.name)
    return found if found is not None else node


def _puzzle_target(root: SpatialNode, seed: int, node_name: str) -> SpatialNode | None:
    """The place a puzzle request names, or None when the world has none.

    An empty name is the root. A name inside the client's view resolves
    from that tree. Whether a place exists is the store's answer — the same
    one /speak and /node give — never a function of how deep one client
    looked. The place is then given one level of children when it is
    shallower than the world's leaf, so the first cascade ring and a
    constellation's nested progress do not depend on the client's depth.
    GET /puzzle and POST /puzzle/attempt describe and judge the same
    question whatever depth the client loaded.
    """
    if not node_name:
        return _with_child_ring(seed, root)
    target = find_node(root, node_name)
    if target is not None:
        return _with_child_ring(seed, target)
    resolved = _resolve_node(seed, node_name)
    if resolved is None:
        return None
    # Same one-level rebuild as ``_with_child_ring`` (hydrated tree, not
    # bare child rows). The place was not in the client's view at all.
    deeper, _, _ = _build_world({
        "seed": seed,
        "depth": min(_place_depth(resolved) + 1, guard.MAX_DEPTH),
    })
    return find_node(deeper, node_name)


# Every server-owned agent identity is world canon: the wandering cast
# (ADR-004 §7) and the Scout and Observer walkers (agents/identities.py).
# Their chronicle rows must be unimpersonatable, so no player may claim them.
# Held as `persistence.name_key` keys, so a check compares the key of the
# name it is given: case, trim and Unicode compatibility forms all fold,
# and invisible default-ignorable characters are dropped.
_RESERVED_PLAYER_NAMES = frozenset(
    persistence.name_key(n) for n in identities.SERVER_IDENTITIES)


def _has_utf8_form(text: str) -> bool:
    """False for text no UTF-8 column can store: a lone surrogate.

    JSON lets a body spell one (an escaped "\\ud800"), and binding it to a
    SQLite parameter raises UnicodeEncodeError, which reached the client as
    a 500. A name like that is the client's mistake, never a server error.
    """
    try:
        text.encode("utf-8")
    except UnicodeEncodeError:
        return False
    return True

# How long a second watcher waits for the live observer walk. The turn is
# held only while the walk is computed, never while it streams, so the wait
# is short and a slow reader cannot keep the turn.
_OBSERVE_WAIT_SEC = 2.0

# The pause between the Observer's presence moves. The walk itself has no I/O,
# so without it a deep walk would put dozens of frames into every player's
# bounded outbox (rooms.OUTBOX_LIMIT) faster than their writer threads drain
# them, and a full outbox evicts the player. At most one move per visited node
# (40), so a walk holds its turn for well under a second.
_OBSERVE_STEP_SEC = 0.01


# A moderation hold the voice never got past, as a voice outcome. The classifier
# failing or giving no usable verdict is a failure (`screen`); no provider slot
# within the classify timeout is `busy`, the same failure a voice call records;
# moderation's own budget, per-user cap and disable switch are limits under the
# existing names. A content decline (`block`) is policy, not an outage, and is
# not recorded.
_SCREEN_HOLD_REASONS = {
    "error": "screen", "undecided": "screen", "busy": "busy",
    "budget": "budget", "user_cap": "action_cap", "disabled": "disabled",
    "control_stop": "control_stop",
}


def _screen_voice_line(message: str, user_key: str | None, surface: str,
                       recorded: bool, honest: bool) -> tuple[Any, bool]:
    """Screen a /speak or /agent/voice line; return ``(verdict, recorded)``.

    A sincere identity question is owed its authored answer whatever the
    classifier does (AGENTS.md "No voice pretends to be human"). When the
    hosted every-line screen cannot judge a locally clean one — classifier
    unreachable or undecided, a cap or the spend ceiling — the screen
    allows it as ``unshared``: it is answered without being recorded, so
    nothing unclassified is kept or shown to anyone else. One screen, one
    moderation action, at most one classify attempt. A decline stays a
    decline.
    """
    verdict = moderation.screen(message, user_key=user_key, surface=surface,
                                shared=recorded, private_fallback=honest)
    if getattr(verdict, "outcome", None) == "unshared":
        recorded = False
    return verdict, recorded


def _record_screen_hold(surface: str, verdict: Any) -> None:
    reason = _SCREEN_HOLD_REASONS.get(verdict.outcome)
    if reason:
        observability.voice_outcome(surface, reason)


def _limit_reason(exc: BaseException) -> str:
    """The voice-outcome reason for a refused-before-the-provider call."""
    return "action_cap" if isinstance(exc, runtime.ModelActionLimited) else "budget"


def _asks_identity(message: str, ai_off: bool, own_names: tuple[str, ...] = ()) -> bool:
    """Whether this line takes the authored "I am an AI" answer.

    True when the whole line is a sincere identity question
    (``honesty.is_identity_question``); a line that also asks for anything
    else takes the route's normal path, and so does one put by name to a
    speaker other than this one. ``own_names`` are this speaker's own: the
    voiced agent's name for ``/agent/voice``, none for a place, so
    "Tessera, are you human?" is answered by Tessera alone. The answer
    still passes the route's place lookup and moderation screen, and the
    per-IP rate limit has already run. With the AI kill switch on, a
    question the local screen cannot settle keeps the quiet line instead,
    so this answer never becomes a moderation model call while the AI
    layer is off.
    """
    if not honesty.is_identity_question(message, own_names=own_names):
        return False
    return not (ai_off and moderation.needs_model(message))


def _normalize_client_name(raw: Any) -> str | None:
    """Normalize a client-supplied display name: trim FIRST, then cap at 32.

    Trimming before the reserved-name check closes the whitespace-bypass a
    cap-then-strip order left open (" Tessera" once evaded the cast block).
    Reserved (server-owned agent) names normalize to None — the action
    still happens, anonymously, rather than in an agent's name. So does a
    name with no UTF-8 form (`_has_utf8_form`), which no row can store, and
    one that `/register` would refuse as hidden or invisible text
    (`persistence.name_is_visible_text`).
    """
    if not raw:
        return None
    name = str(raw).strip()[:32].strip()
    if not name or not _has_utf8_form(name):
        return None
    if not persistence.name_is_visible_text(name):
        return None
    if persistence.name_key(name) in _RESERVED_PLAYER_NAMES:
        return None
    return name


def _parse_player_name(body: dict) -> str | None:
    """Extract and normalize the display name from a request body (dev path)."""
    return _normalize_client_name(body.get("player_name"))


def _display_name(user_key: str, raw_client_name: Any) -> str | None:
    """The authoritative display name for a request.

    A per-user invite key carries a registered, unique name — use it, and
    ignore any client-supplied name, which could otherwise collide with or
    impersonate another player (ADR-004 §7 — every player has a unique name,
    nobody plays anonymously). The only keyless path is ungated local dev,
    which falls back to the normalized client name (which may be None).
    """
    reg = guard.registered_name(user_key)
    if reg:
        return reg
    return _normalize_client_name(raw_client_name)


def _actor_identity(user_key: str, player_name: str | None) -> str | None:
    """The durable WHO for chronicle rows.

    Credential hash (sha256(key)[:16] — the same scheme the conversation
    transcripts and the cost ledger use, so all three cross-reference) when
    the request carried a per-user invite key; otherwise the display name;
    otherwise None. FROZEN SCHEME — pinned by tests/test_continuity_freeze.
    """
    if user_key:
        return hashlib.sha256(user_key.encode("utf-8")).hexdigest()[:16]
    return player_name or None


def _node_to_dict(node: SpatialNode, activity: dict | None = None,
                  pending: dict | None = None, *, children: bool = True,
                  opened: set | frozenset = frozenset()) -> dict:
    from multiverse.senses import describe
    verb = verb_for_level(node.level)
    return {
        "senses": describe(node),
        **({"id": node.id} if children else {}),
        "name": node.name,
        # ADR-041 D3/D4: the position and the identity key travel as their
        # own fields. `address` is the digits form of the stored path
        # ("121"); `key` is what art and sound seed from. A client never
        # reads a position out of a name or joins the two itself.
        "address": naming.node_address(node),
        "key": naming.node_key(node),
        "level": node.level,
        "properties": node.properties,
        # A room born locked says whether its seal stands now. `locked` in
        # the properties is the birth fact and does not change on a solve.
        **({"sealed": node.name not in opened} if node.properties.get("locked") else {}),
        # Cumulative causal pressure — surfaced so clients can show how much
        # has happened here, not just what the node was generated as.
        "ripple_score": round(node.ripple_score, 3),
        # How many recorded interactions this node has accumulated — the
        # generative art etches them as trace marks.
        "activity": (activity or {}).get(node.name, 0),
        # The scale-native verb: the one act this level supports.
        "verb": ({"name": verb.name, "tagline": verb.tagline}
                 if verb else None),
        "pending_actions": (pending or {}).get(node.name, []),
        **({"children": [_node_to_dict(c, activity, pending, opened=opened) for c in node.children]}
           if children else {}),
    }


# ── Handler ────────────────────────────────────────────────────────────────

_GZIP_MIN_BYTES = 1024
_IMMUTABLE_CACHE = "public, max-age=31536000, immutable"


def _accepts_gzip(value: str) -> bool:
    """Negotiate exact coding tokens and weights (RFC 9110 section 12.5.3)."""
    weights = {}
    for entry in value.split(','):
        coding, *parameters = entry.lower().split(';')
        coding = coding.strip()
        if coding not in ('gzip', '*'):
            continue
        quality = 1.0
        for parameter in parameters:
            key, _, weight = parameter.partition('=')
            if key.strip() == 'q':
                try:
                    quality = float(weight.strip())
                except ValueError:
                    quality = 0.0
        # Invalid weights do not opt a client in. An explicit gzip entry,
        # including q=0, takes precedence over the wildcard.
        weights[coding] = quality if 0 <= quality <= 1 else 0.0
    return weights.get('gzip', weights.get('*', 0.0)) > 0


def _company(seed: int, node_name: str, player_name: str | None,
             user_key: str | None) -> list[str] | None:
    """The live roster a place may name to this asker (rooms.company_at).

    The asker's stored blocks are read here, outside the room lock, so a
    blocked traveler is not named when the asker has no live session. If the
    blocks cannot be read the place is given no roster at all (None), as
    before this line existed: a roster could name someone the asker chose
    not to see.
    """
    participant, blocked = None, frozenset()
    if user_key:
        from persistence import blocks, participants
        try:
            participant = participants.identify(user_key)["id"]
            blocked = frozenset(b["id"] for b in blocks.list_blocks(participant))
        except (participants.Unauthorized, ValueError, sqlite3.Error):
            return None
    return company_at(get_room(seed), node_name, player_name,
                      participant=participant, blocked=blocked)


_RATE_LIMITED_PATHS = frozenset({
    "/speak", "/agent/voice", "/image", "/puzzle/attempt", "/act",
    "/interventions/preview", "/interventions/commit",
    "/client-error", "/register", "/participation", "/reports", "/journal/note", "/profile/save", "/profile/avatar", "/profile/name", "/profile/home", "/blocks", "/situation/discover", "/situation/choose", "/situation/follow-up",
})

# API reads are limited by default, including newly added routes. Static shells
# and assets are exempt; these cheap control reads keep their existing policy.
# WebSocket upgrades have a separate connection cap and message-rate guard.
_READ_UNLIMITED_PATHS = frozenset({"/health", "/worlds", "/position", "/ws"})

# These APIs are reachable before a gameplay credential or acknowledgement
# exists. Their handlers validate their own submissions; their API rate policy
# remains separate from the static-file exemption.
_UNGATED_API_METHODS = {
    "/health": frozenset({"GET"}),
    "/community": frozenset({"GET"}),
    "/participation": frozenset({"GET", "POST"}),
    "/register": frozenset({"POST"}),
}

# The player-facing pace line (429). Rate limiting is a mechanical guard, but
# the client renders this text verbatim in the speak/puzzle panels, so it
# arrives as the world's voice, not an ops message.
_PACE_LINE = "the world asks for a quieter pace — a breath, then try again"

# The image layer's line of silence — the visual counterpart of the /speak
# fallback voice. Sent whenever imagery can't be produced (no key, budget,
# upstream failure); the operator-facing reason goes to the server log only.
_IMAGE_QUIET_LINE = "the light does not gather here today"


class _ReadBudgetSocket:
    """Socket wrapper that bounds plain-HTTP reads and response writes.

    The read deadline is the connection-accept instant plus the configured
    budget. Each read waits only for the time still left, so a client that
    dribbles one byte at a time cannot reset the clock. On a kept-alive
    socket ``await_next_request`` bounds the wait for the next request by
    the same budget and starts that request's own budget when its first
    byte arrives, so no request is judged against time its predecessor
    used (every response sends ``Connection: close`` today). Response writes use
    a separate stall timer: one blocked send is bounded, and a client that
    keeps accepting bytes is not cut off for taking a long time overall.
    ``sendall`` re-arms that timer after every accepted chunk, because the
    stdlib applies one timeout to the whole ``sendall`` and a static file
    is written in a single call. ``settimeout`` — called once the WebSocket
    upgrade has been written — clears both and installs the idle timeout
    the session already uses.
    """

    def __init__(self, sock, deadline: float) -> None:
        self._sock = sock
        self._deadline = deadline
        # Seconds to grant the next request once its first byte arrives;
        # None while a request is in progress. See ``await_next_request``.
        self._renew: float | None = None
        # socket.makefile() counts SocketIO users. The buffered reader the
        # HTTP handler builds closes through this, not by closing the
        # listening socket early.
        self._io_refs = 0

    def _decref_socketios(self) -> None:
        if self._io_refs > 0:
            self._io_refs -= 1

    def settimeout(self, value) -> None:
        self._deadline = None
        self._sock.settimeout(value)

    def await_next_request(self, budget: float) -> None:
        """Bound the keep-alive wait, then budget the next request on arrival.

        The wait for the next request line is allowed ``budget`` seconds
        from now. The first byte that arrives re-arms the deadline to
        ``budget`` from that instant, once — the request then has a fixed
        clock that a dribbling client cannot refresh. A client that uses
        the whole wait and then the whole request budget holds the socket
        for about twice the read budget. That is harmless only while every
        response sends ``Connection: close`` (``_send_security_headers``);
        the second wait never starts on a live connection today. A no-op
        once ``settimeout`` has handed the socket to a WebSocket session:
        that idle timer replaces the plain-HTTP budget for good.
        """
        if self._deadline is None:
            return
        self._deadline = time.monotonic() + budget
        self._renew = budget

    def gettimeout(self):
        return self._sock.gettimeout()

    def makefile(self, *args, **kwargs):
        # Bind the stdlib helper to this wrapper so buffered reads call
        # recv_into here instead of on the raw socket.
        return socket.socket.makefile(self, *args, **kwargs)

    def _read(self, method, *args, **kwargs):
        if self._deadline is None:
            return method(*args, **kwargs)
        remaining = self._deadline - time.monotonic()
        # A vanishing remainder becomes a non-blocking socket on some
        # platforms (timeout 0). Treat it as already expired.
        if remaining < 0.001:
            raise TimeoutError("HTTP read deadline exceeded")
        self._sock.settimeout(remaining)
        try:
            result = method(*args, **kwargs)
        finally:
            if self._deadline is not None:
                # Leave the write stall timer armed. None would let a client
                # that stops reading hold this handler thread indefinitely.
                self._sock.settimeout(guard.http_write_timeout())
        if self._renew is not None and result:
            # recv returns bytes, recv_into a byte count: either is truthy
            # only when the next request has begun. Its budget starts now.
            self._deadline = time.monotonic() + self._renew
            self._renew = None
        return result

    def _prepare_write(self) -> None:
        if self._deadline is None:
            # The WebSocket idle timeout is already installed. Do not
            # replace it with the plain-HTTP write timer.
            return
        self._sock.settimeout(guard.http_write_timeout())

    def send(self, *args, **kwargs):
        self._prepare_write()
        return self._sock.send(*args, **kwargs)

    def sendall(self, data, *args, **kwargs):
        if self._deadline is None:
            # Idle timeout already installed. One native sendall keeps that
            # timer, including its meaning for a WebSocket frame.
            return self._sock.sendall(data, *args, **kwargs)
        # CPython's socket.sendall applies the timeout to the whole call
        # (3.5+). A scene image is one wfile.write, so that would cut off a
        # slow reader who is still accepting bytes. Re-arm before each send:
        # progress resets the stall timer, and a full window that stays full
        # still expires it.
        view = memoryview(data)
        try:
            while len(view):
                self._sock.settimeout(guard.http_write_timeout())
                sent = self._sock.send(view, *args, **kwargs)
                if sent <= 0:
                    raise TimeoutError("HTTP response write made no progress")
                view = view[sent:]
        finally:
            view.release()

    def recv(self, *args, **kwargs):
        return self._read(self._sock.recv, *args, **kwargs)

    def recv_into(self, *args, **kwargs):
        return self._read(self._sock.recv_into, *args, **kwargs)

    def __getattr__(self, name):
        return getattr(self._sock, name)


class Handler(BaseHTTPRequestHandler):
    # HTTP/1.1 on the status line: spec-strict WebSocket clients (e.g. the
    # Python `websockets` library) reject an upgrade whose 101 arrives as
    # HTTP/1.0. Ordinary responses still close per request — `Connection:
    # close` is sent with the security headers below — so the thread-per-
    # connection model keeps its one-request-per-thread behaviour.
    protocol_version = "HTTP/1.1"

    def setup(self):
        # Arm the read budget before the request line is read. A completed
        # WebSocket upgrade replaces it; see ``_ReadBudgetSocket.settimeout``.
        timeout = guard.http_read_timeout()
        self.request = _ReadBudgetSocket(self.request, time.monotonic() + timeout)
        self._served_one = False
        super().setup()

    def log_message(self, format, *args):
        # The access-log line is emitted from `_emit_access_log` instead so it
        # carries the structured fields ops actually look at (latency, IP hash,
        # response size). Suppressing the default keeps double-logging out.
        pass

    # ── access logging ──
    #
    # We capture three pieces of state per request — the start time, the
    # most recent send_response status code, and the body length — then
    # emit a single structured line in the do_*() finally block. send_response
    # is overridden because nearly every code path in this handler ultimately
    # calls it, including SSE and the WebSocket upgrade.

    def send_response(self, code, message=None):  # type: ignore[override]
        self._status = code
        super().send_response(code, message)

    def _emit_access_log(self) -> None:
        if getattr(self, "_access_logged", False):
            return
        if not getattr(self, "_started", None):
            return
        # Set before the write. A client can read the response as soon as
        # the bytes are queued, and the do_* finally used to log after that
        # write — the malformed-target test then saw the body and zero
        # caplog records, with the line arriving in pytest's captured log.
        self._access_logged = True
        try:
            path = urlparse(self.path).path or "/"
        except ValueError:
            # Malformed absolute targets must not rethrow from request cleanup or
            # put a supplied authority/query (possibly a credential) into logs.
            path = "/[invalid-target]"
        ip     = guard.client_ip(self.client_address, self.headers)
        observability.access_log(
            self.command or "?", path,
            getattr(self, "_status", 0),
            started=self._started,
            ip=ip,
            length=getattr(self, "_resp_len", 0),
        )

    # ── guards ──

    def _authorized(self, qs: Mapping[str, list[str]]) -> bool:
        """Reject the request with 403 if the beta key is required and missing.

        The invite key is an *API credential*, not a page-visibility secret:
        the static UI shell and its JS/CSS assets are served ungated so the
        browser can load the single-page app, which then reads `?key=` from
        its own URL and forwards it on every data / WebSocket / paid call.
        Gating the shell itself is self-defeating — the bundle's own
        `<script>` request carries no key, so the page would render blank and
        never get far enough to send the key anywhere. Health check is exempt
        so platform load balancers can probe without the key. Every
        data-bearing or paid endpoint (`/world`, `/ws`, `/agent`, `/observe`,
        `/puzzle*`, `/speak`, `/image`, `/agent/voice`, `/history`,
        `/wayback`, `/worlds`) stays gated.
        """
        path = urlparse(self.path).path
        if self._is_ungated_api(path, self.command) or (self.command == "GET" and self._is_public_asset(path)):
            return True
        if path.rstrip('/').startswith('/ideas/'):
            self._private_response = True
            # The Ideas adapter authenticates every operation using active credentials.
            # It also applies participation after its own credential-failure
            # limiter, before reading or changing any participant content.
            return True
        if participation.required():
            return participation.authorize(self, qs)
        if guard.check_invite_key(self.headers, qs):
            return True
        self._send_error("forbidden", 403)
        return False

    @staticmethod
    def _is_ungated_api(path: str, method: str) -> bool:
        """Explicit pre-entry APIs, separate from the static shell exemption."""
        return method in _UNGATED_API_METHODS.get(path.rstrip("/"), ())

    @staticmethod
    def _is_public_asset(path: str) -> bool:
        """True for the ungated static UI shell + assets (never data endpoints).

        This exemption applies to GET only. The registration page is a static
        shell; its token-authenticated POST is listed separately above.
        """
        stripped = path.rstrip("/")
        if stripped in ("", "/map", "/clientlogic.js", "/intents.js", "/d3.v7.min.js",
                        "/nodeart.js",
                        "/score.js", "/sensory.js", "/interventions.js", "/interface.js", "/navigation.js", "/interface.css",
                        "/guide", "/register", "/register.js", "/favicon.ico",
                        "/participation.js", "/participation.css", "/reporting.js", "/reporting.css",
                        "/journal", "/journal.js", "/identity", "/identity.js", "/privacy", "/privacy.js",
                        "/account-page.js", "/account.css", "/avatars.js", "/contributions.js", "/ideas", "/ideas.js"):
            return True
        if stripped == "/app" or path.startswith("/app/") or path.startswith("/media/"):
            return True
        if path.startswith("/easter-egg"):
            return True
        return False

    def _rate_ok(self, path: str) -> bool:
        """Apply per-IP rate limit on the expensive endpoints; 429 on deny."""
        if path not in _RATE_LIMITED_PATHS:
            return True
        ip = guard.client_ip(self.client_address, self.headers)
        if guard.RATE_LIMITER.allow(ip):
            return True
        self._send_error(_PACE_LINE, 429)
        return False

    def _read_rate_ok(self, path: str) -> bool:
        """Protect API reads unless their exemption is explicit; 429 on deny."""
        if self._is_public_asset(path) or path in _READ_UNLIMITED_PATHS:
            return True
        ip = guard.client_ip(self.client_address, self.headers)
        if guard.READ_RATE_LIMITER.allow(ip):
            return True
        self._send_error("Too many Ideas reads. Please wait a moment and retry." if path.startswith("/ideas/") else _PACE_LINE, 429)
        return False

    # ── response helpers ──

    def _send_security_headers(self) -> None:
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        # One request per connection (see protocol_version note above). The
        # WebSocket upgrade path never calls this helper, so 101 responses
        # keep their Connection: Upgrade header.
        self.send_header("Connection", "close")
        self.close_connection = True

    def _send_json(self, data: object, status: int = 200) -> None:
        body = json.dumps(data, indent=2).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        # Tree reads carry per-node prose (senses) for every navigable place;
        # both browser clients accept gzip, which folds that payload several
        # times over. Small replies and non-accepting clients stay plain.
        encodings = ','.join(self.headers.get_all("Accept-Encoding", []))
        if len(body) >= _GZIP_MIN_BYTES and _accepts_gzip(encodings):
            body = gzip.compress(body, compresslevel=5)
            self.send_header("Content-Encoding", "gzip")
        self.send_header("Vary", "Accept-Encoding")
        self.send_header("Content-Length", str(len(body)))
        if getattr(self, "_private_response", False):
            self.send_header("Cache-Control", "no-store")
        self._send_security_headers()
        self._resp_len = len(body)
        self._emit_access_log()
        self.end_headers()
        self.wfile.write(body)

    def _send_error(self, message: str, status: int = 400) -> None:
        self._send_json({"error": message}, status)

    def _send_file(self, path: Path,
                   content_type: str = "text/html; charset=utf-8", *,
                   immutable: bool = False) -> None:
        try:
            path.resolve().relative_to(_STATIC_DIR.resolve())
        except ValueError:
            return self._send_error("forbidden", 403)
        if not path.exists():
            return self._send_error("not found", 404)
        body = path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        if immutable:
            # Content-versioned files (media "-v1", hashed bundle assets) never
            # change under their name, so a returning browser re-downloads none.
            self.send_header("Cache-Control", _IMMUTABLE_CACHE)
        self._send_security_headers()
        if "text/html" in content_type:
            self.send_header(
                "Content-Security-Policy",
                "default-src 'self'; "
                "script-src 'self'; "
                "connect-src 'self' ws: wss:; "
                "style-src 'self' 'unsafe-inline';",
            )
        self.end_headers()
        self.wfile.write(body)
        self._resp_len = len(body)

    def _serve_frontend(self, path: str) -> None:
        """Serve the built React app from static/app/."""
        rel = path[len("/app"):].lstrip("/")
        file_path = _FRONTEND_DIR / rel if rel else _FRONTEND_DIR / "index.html"
        try:
            file_path.resolve().relative_to(_FRONTEND_DIR.resolve())
        except ValueError:
            return self._send_error("forbidden", 403)
        # The SPA fallback is only for application routes. Never substitute
        # HTML for artwork or cache it under an immutable script URL.
        if not file_path.is_file():
            if rel.startswith(("assets/", "avatars/")) or rel in ("favicon.ico", "favicon.svg"):
                return self._send_error("not found", 404)
            file_path = _FRONTEND_DIR / "index.html"
        if not file_path.exists():
            return self._send_error("not built — run: cd frontend && npm install && npm run build", 404)
        body = file_path.read_bytes()
        mime, _ = mimetypes.guess_type(str(file_path))
        # mimetypes may miss .js on some systems
        if file_path.suffix == ".js":
            mime = "application/javascript"
        elif file_path.suffix == ".css":
            mime = "text/css"
        elif file_path.suffix == ".svg":
            mime = "image/svg+xml"
        elif file_path.suffix == ".ico":
            mime = "image/x-icon"
        content_type = mime or "application/octet-stream"
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        if rel.startswith("assets/"):
            # Vite hashes every asset name, so its bytes never change in place.
            self.send_header("Cache-Control", _IMMUTABLE_CACHE)
        self._send_security_headers()
        if "text/html" in content_type:
            self.send_header(
                "Content-Security-Policy",
                "default-src 'self'; "
                "script-src 'self'; "
                # Only the app page may reach the operator's analytics host,
                # and only while the operator has turned analytics on.
                f"connect-src 'self' ws: wss:{product_analytics.csp_connect_sources()}; "
                "style-src 'self' 'unsafe-inline'; "
                "img-src 'self' blob: data: https://fal.media https://*.fal.media;"
                f"{product_analytics.csp_worker_directive()}",
            )
        self.end_headers()
        self.wfile.write(body)
        self._resp_len = len(body)

    def _sse_event(self, data: dict) -> None:
        payload = f"data: {json.dumps(data)}\n\n".encode()
        self.wfile.write(payload)
        self.wfile.flush()

    def _fail_dispatch(self, exc):
        """One privacy/error boundary for GET and POST, including invalid targets."""
        try:
            try:
                path = urlparse(self.path).path
            except ValueError:
                self._private_response = True
                self._send_error('invalid request target', 400)
                return
            if path.rstrip('/').startswith('/ideas/'):
                observability.community_failure(path, exc)
                self._private_response = True
                self._send_error('Ideas is temporarily unavailable. Please retry; your draft is retained.', 503)
            else:
                observability.capture_exception(exc)
                self._send_error('internal server error', 500)
        except Exception:
            # The connection may already have closed; never fail a second time
            # while trying to report the original dispatch failure.
            pass

    # ── GET ──

    def _authored_message(self, body: dict, default: str) -> str | None:
        """The player's line, or None after a private 400 for empty text.

        A line with nothing visible in it is empty: whitespace, control and
        format characters (U+200B, U+2060, U+FEFF, a soft hyphen …), bare
        combining marks, Hangul fillers, and a blank braille cell. Nothing
        is removed from a line that is kept —
        an emoji joiner, a Persian ZWNJ or a Thai word break is screened,
        spoken and recorded exactly as the player typed it. A missing
        message keeps ``default``, which is a real prompt. A present value
        that is not a string — null, false, true, a number, an array, or an
        object — is the same private 400. It is not stringified and spoken.
        The screen still allows empty text so a blank published profile can
        save; these two routes would otherwise publish a model reply when
        moderation is disabled, because that empty-text pass runs before the
        kill switch.
        """
        if "message" in body:
            raw = body["message"]
            if not isinstance(raw, str):
                self._send_error("A message is required.", 400)
                return None
            message = raw[:1024]
        else:
            message = default
        if not _has_visible_text(message):
            self._send_error("A message is required.", 400)
            return None
        return message

    def _read_timed_out(self) -> None:
        """A stalled read is the client's pace, not an internal fault.

        Request-line and header stalls are closed by the stdlib before
        dispatch. A body stall reaches here with headers already parsed, so
        the client can be told to retry instead of seeing a 500.
        """
        self.close_connection = True
        _log.info("HTTP request body read timed out")
        try:
            self._send_error("request timed out", 408)
        except Exception:
            # The peer that stalled may already be gone.
            pass

    def _on_timeout(self) -> None:
        # _status is cleared at the start of each request. A code left by
        # the previous response on this connection must not make a new read
        # timeout look like a write that already sent headers.
        if getattr(self, "_status", 0):
            # Headers are already on the wire. Another status would be a
            # second message, and writing it can block again on a client
            # that is not reading. Drop the socket and free the thread.
            self.close_connection = True
            _log.info("HTTP response write timed out")
            return
        self._read_timed_out()

    def handle_one_request(self):  # type: ignore[override]
        # One handler serves every request on a kept-alive socket. The read
        # budget is a deadline on the wrapped socket, armed in setup() for
        # the first request. Every later request gets its own: the wait for
        # it is bounded, and its clock starts when its first byte arrives,
        # so it is never judged against what the previous request used.
        if self._served_one and isinstance(self.request, _ReadBudgetSocket):
            self.request.await_next_request(guard.http_read_timeout())
        self._served_one = True
        super().handle_one_request()

    def _begin_request(self) -> None:
        """Clear per-request state. One handler serves a kept-alive socket."""
        self._started = time.monotonic()
        self._access_logged = False
        self._status = 0
        self._resp_len = 0
        self._private_response = False

    def do_GET(self):
        self._begin_request()
        try:
            self._dispatch_get()
        except TimeoutError:
            self._on_timeout()
        except Exception as exc:
            self._fail_dispatch(exc)
        finally:
            self._emit_access_log()

    def _dispatch_get(self):
        parsed = urlparse(self.path)
        qs     = parse_qs(parsed.query)
        path   = parsed.path.rstrip("/")

        if not self._authorized(qs):
            return
        # Ideas authenticates before charging reads inside its adapter.
        if not path.startswith('/ideas/') and not self._read_rate_ok(path):
            return

        def param(key: str, default: str = "") -> str:
            vals = qs.get(key)
            return vals[0] if vals else default

        from server import community_api, ideas_api, intervention_api, participant_api, situation_api
        if participation.handle(self, path, qs):
            return
        if community_api.handle(self, path, qs):
            return
        if intervention_api.handle(self, path, qs) or ideas_api.handle(self, path, qs) or participant_api.handle(self, path, qs) or situation_api.handle(self, path, qs):
            return

        from server import analytics_api, scene_image_api
        if analytics_api.handle(self, path, qs) or scene_image_api.handle(self, path):
            return
        if path.startswith("/media/"):
            import mimetypes
            media_root = (_STATIC_DIR / "media").resolve()
            media_file = (_STATIC_DIR / path.lstrip("/")).resolve()
            if not media_file.is_relative_to(media_root) or media_file.suffix not in (".png", ".wav", ".mp3", ".ogg"):
                return self._send_error("no such scene", 404)
            self._send_file(media_file, mimetypes.guess_type(media_file.name)[0] or "application/octet-stream",
                            immutable=True)
        elif path in ("/interface.css", "/participation.css", "/reporting.css", "/account.css"):
            self._send_file(_STATIC_DIR / path.lstrip("/"), "text/css; charset=utf-8")
        elif path in ("/score.js", "/sensory.js", "/interventions.js", "/interface.js", "/navigation.js", "/participation.js", "/reporting.js"):
            self._send_file(_STATIC_DIR / path.lstrip("/"), "application/javascript; charset=utf-8")
        elif path == "/ideas":
            self._send_file(_STATIC_DIR / "ideas.html")
        elif path == "/ideas.js":
            self._send_file(_STATIC_DIR / "ideas.js", content_type="application/javascript; charset=utf-8")
        elif path in ("/journal", "/identity", "/privacy"):
            self._send_file(_STATIC_DIR / (path[1:] + ".html"))
        elif path in ("/journal.js", "/identity.js", "/privacy.js", "/account-page.js", "/avatars.js", "/contributions.js"):
            self._send_file(_STATIC_DIR / path[1:], content_type="application/javascript; charset=utf-8")
        elif path in ("", "/", "/map"):
            # /map was the original explorer's address. Old links and
            # bookmarks open the World map, which now holds its whole-world view.
            self._serve_frontend("/app")

        elif path == "/guide":
            # Player-facing how-to-play page; linked from both intros.
            self._send_file(_STATIC_DIR / "guide.html")

        elif path == "/register":
            # Self-service registration page (ADR-004 §7). Ungated like the
            # UI shell — a registering player has no key yet; the ?invite=
            # token in their link is the credential, checked on the POST.
            self._send_file(_STATIC_DIR / "register.html")

        elif path == "/register.js":
            # The page's logic — external because the CSP (script-src 'self')
            # blocks inline scripts; ungated alongside its page.
            self._send_file(_STATIC_DIR / "register.js",
                            content_type="application/javascript; charset=utf-8")

        elif path == "/intents.js":
            self._send_file(_STATIC_DIR / "intents.js", "application/javascript")

        elif path == "/clientlogic.js":
            self._send_file(_STATIC_DIR / "clientlogic.js",
                            content_type="application/javascript; charset=utf-8")

        elif path == "/d3.v7.min.js":
            # Vendored D3, served same-origin so no page depends on a
            # third-party CDN.
            self._send_file(_STATIC_DIR / "d3.v7.min.js",
                            content_type="application/javascript; charset=utf-8")

        elif path == "/nodeart.js":
            # The shared per-node generative-art module (ES module), consumed
            # by both browser clients.
            self._send_file(_STATIC_DIR / "nodeart.js",
                            content_type="application/javascript; charset=utf-8")

        elif path == "/app" or path.startswith("/app/"):
            self._serve_frontend(path)

        elif path == "/health":
            self._send_json({"status": "ok"})

        elif path == "/favicon.ico":
            # Serve the same icon for automatic browser requests and the app.
            self._send_file(_FRONTEND_DIR / "favicon.ico", "image/x-icon")

        elif path == "/worlds":
            worlds = persistence.list_worlds()
            hosted = guard.canonical_seed()
            if hosted is not None:
                worlds = [world for world in worlds if world["seed"] == hosted]
            self._send_json(worlds)

        elif path == "/history":
            try:
                seed = guard.world_seed(param("seed"))
            except ValueError as exc:
                return self._send_error(str(exc))
            node_name = param("node_name", "")[:128]
            if node_name:
                # Node-scoped history: what happened HERE — the client uses
                # this to surface which presences left traces at the current
                # node (and to let the player address them).
                rows = [dict(h, node=node_name) for h in
                        persistence.get_node_history(seed, node_name, limit=20)]
                self._send_json({"mutations": rows, "node": node_name})
            else:
                self._send_json({"mutations": persistence.get_mutations(seed)})

        elif path == "/speech/history":
            from server import speech_api
            return speech_api.history(self, qs)

        elif path == "/chronicle":
            # The world's full lived history, paginated backward in time and
            # grouped into deterministically named eras — how a new arrival
            # perceives everything every player and agent did before them.
            from multiverse.chronicle import annotate_eras, current_era
            try:
                seed = guard.world_seed(param("seed"))
                limit = int(param("limit", "50"))
                before_raw = param("before", "")
                before = int(before_raw) if before_raw else None
            except ValueError:
                return self._send_error("invalid chronicle params")
            page = persistence.get_chronicle(seed, limit=limit, before_id=before)
            page["entries"] = annotate_eras(seed, page["entries"])
            page["seed"] = seed
            page["era_now"] = current_era(seed)
            self._send_json(page)

        elif path == "/wayback":
            # ADR-011: one node as it was immediately after its Nth recorded
            # interaction. The response is derived entirely from the born row
            # + immutable chronicle and deliberately carries no actor fields.
            # A GET must never leave a trace of its own.
            try:
                seed = guard.world_seed(param("seed"))
                node_name = param("node_name", "")
                at_raw = param("at", "")
                at_step = int(at_raw) if at_raw else None
            except ValueError:
                return self._send_error("invalid wayback params")
            if not node_name or len(node_name) > 128:
                return self._send_error("invalid wayback params")
            born = store.resolve_node_by_name(seed, node_name)
            if born is None:
                return self._send_error("that place is not in this world", 404)
            try:
                state = persistence.get_wayback_state(
                    seed, born.name, born.properties, at_step=at_step)
            except ValueError as exc:
                return self._send_error(str(exc))
            from multiverse.senses import describe
            born.properties = state["properties"]
            self._send_json({
                "seed": seed,
                "node": {
                    "senses": describe(born),
                    "name": born.name,
                    "address": naming.node_address(born),
                    "key": naming.node_key(born),
                    "level": born.level,
                    "properties": state["properties"],
                    "ripple_score": state["ripple_score"],
                    "activity": state["activity"],
                },
                "timeline": state["timeline"],
                # Required honesty line from ADR-009/011: state is historical,
                # but the deterministic renderer is today's interpretation.
                "lens": "the node as it was, seen with today's eyes",
            })

        elif path == "/position":
            # Cross-device resume: the caller's last position, keyed on their
            # per-user invite credential. Empty for a no-key (ungated local
            # dev) session, which falls back to the client's own localStorage
            # cache.
            key = guard.supplied_key(self.headers, qs)
            position = persistence.get_player_position(key)
            hosted = guard.canonical_seed()
            if position and hosted is not None and position.get("seed") != hosted:
                position = None
            if position:
                # The client resumes at the depth the address gives; it
                # cannot read one from the saved name (ADR-041 D3).
                position["address"] = _node_addresses(
                    position.get("seed"), [position.get("node")]
                ).get(position.get("node"))
            self._send_json({"position": position})

        elif path == "/node":
            try:
                seed = guard.world_seed(param("seed"))
                node = _resolve_node(seed, param("node_name", ""))
            except ValueError as exc:
                return self._send_error(str(exc))
            if node is None:
                return self._send_error("no such place in this world", 404)
            self._send_json({"seed": seed, "node": _node_to_dict(
                node, persistence.count_mutations_by_node(seed, node.name),
                persistence.pending_verb_summaries(seed, node.name), children=False,
                opened=persistence.nodes_solved_since_rearm(seed, node.name))})

        elif path == "/world":
            try:
                root, seed, depth = _build_world(_flatten_qs(qs))
            except ValueError as exc:
                return self._send_error(str(exc))
            node_count = count_nodes(root)
            persistence.save_world(seed, node_count, depth, *BREADTH_ENVELOPE)
            activity = persistence.count_mutations_by_node(seed)
            from persistence.situations import view as situation_view
            investigation = situation_view(seed)
            entry_node = investigation["entry"] if investigation else None
            hinge = wrap.hinge_name(seed)
            addresses = _node_addresses(seed, [entry_node, hinge])
            self._send_json({"seed": seed, "node_count": node_count,
                             "entry_node": entry_node,
                             "entry_address": addresses.get(entry_node),
                             # The wrap passage (ADR-008): the loop's two
                             # fixed landings and its authored lines, so
                             # every client offers the same passage and
                             # speaks the same fiction at the crossing.
                             "wrap": {
                                 "root": root.name,
                                 "root_address": naming.node_address(root),
                                 "hinge": hinge,
                                 "hinge_address": addresses.get(hinge),
                                 "descent_passage": wrap.DESCENT_PASSAGE,
                                 "ascent_passage": wrap.ASCENT_PASSAGE,
                                 "descent_line": wrap.DESCENT_LINE,
                                 "ascent_line": wrap.ASCENT_LINE,
                             },
                             "world": _node_to_dict(root, activity,
                                                    persistence.pending_verb_summaries(seed),
                                                    opened=persistence.nodes_solved_since_rearm(seed))})

        elif path == "/agent":
            # A simulation, not an act: the walk runs on an unwired bus and
            # nothing it does is stored — no chronicle row, ripple, property
            # delta, agent run or agent memory. A player-reachable GET must not
            # let one person choose an agent (or another player's name) as the
            # performer of permanent acts (AGENTS.md: every player owns their
            # actions); operator walks go through the CLI (`python main.py
            # agent`, or `play`'s ambient mode, which records traces).
            # 2026-11-03 evaluation, finding R2.
            try:
                seed      = guard.world_seed(param("seed"))
                threshold = int(param("threshold",  "6"))
                # Clamped: this drives a per-request FSM walk over the full
                # tree, and an unbounded client value was the one way to buy
                # arbitrary server CPU with a single request.
                max_nodes = max(1, min(500, int(param("max_nodes", "50"))))
            except ValueError as exc:
                return self._send_error(str(exc))
            # The walker is always Scout (agents/identities.py); a
            # client-chosen ``?name=`` is ignored. ``persona`` only picks an
            # archetype from the fixed catalog; it never names anyone.
            name = identities.SCOUT
            persona_arg = param("persona", "")
            persona = persona_by_name(persona_arg) or persona_for_name(name)
            root  = store.world_tree(seed=seed)
            apply_ripple_scores(root, persistence.load_ripple_scores(seed))
            apply_property_overrides(root, persistence.load_node_property_overrides(seed))
            # An unwired per-request bus: events reach no substance, ripple
            # or record handler, so the walk changes nothing it visits.
            agent = Agent(name=name, danger_threshold=threshold,
                          bus=CausalityBus(), persona=persona, world_seed=seed,
                          pin_puzzles=False)
            agent.traverse(root, max_nodes=max_nodes)
            events = [{"node": e.node_name, "level": e.level,
                       "state": e.state.name, "action": e.action,
                       "persona": e.persona}
                      for e in agent.log]
            self._send_json({"recorded": False, "agent": name, "seed": seed,
                             "persona": persona.name,
                             "nodes_visited": agent.fresh_count,
                             "nodes_inspected": agent.inspected,
                             "total_known": len(agent.memory),
                             "events": events})

        elif path == "/observe":
            self._do_observe(qs)

        elif path == "/puzzle/evidence":
            self._do_puzzle_evidence(qs)

        elif path == "/puzzle":
            self._do_puzzle(qs)

        elif path == "/ws":
            self._do_ws(qs)

        elif path == "/easter-egg/illusion":
            self._send_file(_STATIC_DIR / "easter-egg" / "illusion.html")

        elif path == "/easter-egg/konami.js":
            self._send_file(_STATIC_DIR / "easter-egg" / "konami.js",
                            content_type="application/javascript")

        else:
            self._send_error("not found", 404)

    # ── POST ──

    def do_POST(self):
        self._begin_request()
        try:
            self._dispatch_post()
        except TimeoutError:
            self._on_timeout()
        except Exception as exc:
            self._fail_dispatch(exc)
        finally:
            self._emit_access_log()

    def _dispatch_post(self):
        parsed = urlparse(self.path)
        path   = parsed.path.rstrip("/")
        qs     = parse_qs(parsed.query)

        if not self._authorized(qs):
            return
        if not self._rate_ok(path):
            return

        # The credential this request presented — used to charge paid calls
        # against the caller's per-user daily sub-cap (empty in open dev mode).
        user_key = guard.supplied_key(self.headers, qs)

        try:
            length = int(self.headers.get("Content-Length", 0))
        except ValueError:
            length = 0
        # max(0, …): a negative Content-Length would pass the size cap and
        # turn rfile.read(length) into read-to-EOF on a held-open socket.
        length = max(0, length)
        body_limit = (8192 if path.startswith('/ideas/') else
                      32768 if path == '/reports' else _MAX_BODY)
        if length > body_limit:
            return self._send_error("payload too large", 413)
        try:
            body = json.loads(self.rfile.read(length)) if length else {}
        except (json.JSONDecodeError, UnicodeDecodeError, RecursionError):
            return self._send_error("invalid JSON")
        # Valid JSON is not necessarily an object — `[1,2]` or `"hi"` parse
        # fine, then every body.get() below would AttributeError into the
        # catch-all 500. Malformed shape is the client's error: answer 400.
        if not isinstance(body, dict):
            return self._send_error("request body must be a JSON object")

        from server import community_api, ideas_api, intervention_api, participant_api, situation_api
        if participation.handle(self, path, qs, body):
            return
        if community_api.handle(self, path, qs, body):
            return
        if intervention_api.handle(self, path, qs, body) or ideas_api.handle(self, path, qs, body) or participant_api.handle(self, path, qs, body) or situation_api.handle(self, path, qs, body):
            return

        if path == "/speak":
            message = self._authored_message(
                body, "Describe yourself to a traveler who has just arrived.")
            if message is None:
                return
            # A line that is only a sincere "are you human?" gets the
            # authored truthful answer, with AI on or off, and no model
            # writes it (consciousness.honesty). A place answers to no cast
            # member's name: "Tessera, are you human?" was put to Tessera.
            ai_off = guard.ai_disabled()
            honest = _asks_identity(message, ai_off)
            if not honest and ai_off:
                observability.voice_outcome("speak", "disabled")
                if moderation.every_line_required():
                    # Hosted: the line cannot be classified, so it is held,
                    # as Ideas and profiles are (item 30). The quiet line
                    # stays for a spent voice allowance after a screen.
                    moderation.record_ai_off_hold("speak")
                    return self._send_json(moderation.http_body(moderation.AI_OFF_HOLD))
                return self._send_json({"response": guard.QUIET_RESPONSE,
                                        "ai": False})
            node_name = str(body.get("node_name", ""))[:128]
            try:
                seed = guard.world_seed(body.get("seed"))
            except ValueError as exc:
                return self._send_error(str(exc))
            player_name = _display_name(user_key, body.get("player_name"))
            # The speaker's durable conversation identity: the per-user
            # invite credential (hashed) when one was presented, else the
            # display name. Credential-keyed transcripts mean two players
            # who both call themselves "Ada" don't share a memory, and
            # renaming yourself doesn't orphan yours.
            if user_key:
                identity = hashlib.sha256(user_key.encode("utf-8")).hexdigest()[:16]
            else:
                identity = player_name

            # Node identity is server-derived from the canonical world —
            # never trusted from the request body. An unknown place is a 404
            # before the screen, so it spends no moderation action, no
            # model-action cap, and no classifier call. The screen still
            # runs before the voice budget and before any chronicle row
            # (ADR-004 §2). A decline or a hold is HTTP 200 in the world's
            # voice — a policy act, not a failure — and leaves no trace of
            # the words anywhere.
            node = _resolve_node(seed, node_name)
            if node is None:
                return self._send_error("no such place in this world", 404)
            # Recorded only where this place's voice could have answered:
            # with the kill switch on, or with no provider configured for
            # this route, every other line gets authored silence and writes
            # no row, so the identity answer is given but not recorded. A
            # line that is not recorded is shown to no one else, so the
            # screen keeps the local-first rule for it (item 30 covers
            # shared lines).
            recorded = not ai_off and runtime.configured(runtime.NODE_TASK)
            verdict, recorded = _screen_voice_line(
                message, user_key or None, "speak", recorded, honest)
            if not verdict.allowed:
                _record_screen_hold("speak", verdict)
                return self._send_json(moderation.http_body(verdict))

            import consciousness
            if not (honest or recorded):
                observability.voice_outcome(
                    "speak", model_dispatch.unavailable_reason(runtime.NODE_TASK))
                return self._send_json({"response": consciousness.fallback_voice(node), "ai": False})
            try:
                if honest:
                    # Authored, so no voice allowance, no voice call and no
                    # provenance row. With AI on and a provider configured
                    # it is recorded below like any other reply; with the
                    # kill switch on or no provider configured it is not.
                    # Once recorded, no voice's history quotes this exchange
                    # (consciousness._is_identity_exchange); the asker's own
                    # transcript with this place keeps it, and a later reply
                    # that restates it is recorded as an ordinary row.
                    response = honesty.place_answer(node.level)
                else:
                    history = consciousness.history_for_voice(seed, node.name)
                    transcript = persistence.get_player_exchanges(
                        seed, node.name, identity)
                    response = consciousness.speak(
                        node, message, world_seed=seed,
                        history=history,
                        transcript=transcript,
                        ripple_score=node.ripple_score,
                        speaker=player_name,
                        hinge=wrap.is_hinge(seed, node.name),
                        company=_company(seed, node.name, player_name, user_key),
                        user_key=user_key,
                        voice_budget=True,
                    )
                # The exchange — both sides of it — becomes node memory.
                # Store the FULL message and reply: the chronicle keeps the
                # record, and prompt-size budgeting happens at render time
                # (consciousness._history_block clips for the prompt), never by
                # truncating the permanent memory. (ADR-004 — we don't truncate
                # the record.) Both are already bounded upstream: the message
                # by the [:1024] input cap, the reply by the call's max_tokens.
                data = {"message": message, "reply": response}
                if identity:
                    data["identity"] = identity
                if recorded:
                    turn_id = persistence.record_mutation(
                        seed, node.name, "PLAYER_SPEAK", player_name, data,
                        actor_identity=identity,
                        model_provider=getattr(response, "provider", None),
                        resolved_model=getattr(response, "resolved_model", None),
                    )
            except model_dispatch.ModelControlStopped as exc:
                observability.voice_outcome("speak", "control_stop", exc)
                return self._send_json({"response": consciousness.fallback_voice(node),
                                        "ai": False})
            except (runtime.ModelActionLimited, runtime.VoiceBudgetLimited) as exc:
                observability.voice_outcome("speak", _limit_reason(exc))
                return self._send_json({"response": guard.QUIET_RESPONSE,
                                        "ai": False})
            except runtime.ProviderBusy:
                # No provider slot within the wait; the provider was not
                # called. The node's own silence, as for a provider failure:
                # the quiet line's "try again tomorrow" is untrue of a wait
                # measured in seconds.
                observability.voice_outcome("speak", "busy")
                self._send_json({
                    "response": consciousness.fallback_voice(node),
                    "ai": False,
                })
            except sqlite3.Error as exc:
                # The world goes quiet in character. SQLite's own message
                # distinguishes a lock from a bad migration, and it does not
                # include bound values.
                _log.warning("speak fallback (%s): %s", node.name, exc)
                observability.voice_outcome("speak", "db", exc)
                self._send_json({
                    "response": consciousness.fallback_voice(node),
                    "ai": False,
                })
            except Exception as exc:
                # A provider message can carry a credential or the player's
                # words. The class only, matching the moderation hold.
                _log.warning("speak fallback (%s): %s", node.name, type(exc).__name__)
                observability.voice_outcome("speak", "provider", exc)
                self._send_json({
                    "response": consciousness.fallback_voice(node),
                    "ai": False,
                })
            else:
                # Outside the classifying try: a player who hung up before
                # the reply arrived is not a provider failure. The reply goes
                # out before the counter write, so the write never delays it.
                receipt = {"response": response, "ai": not honest}
                if recorded and user_key and body.get("include_turn_id") is True:
                    receipt["turn_id"] = turn_id
                self._send_json(receipt)
                if honest:
                    observability.identity_answer("speak", recorded=recorded)
                else:
                    observability.voice_outcome("speak", "ok")

        elif path == "/puzzle/attempt":
            self._do_puzzle_attempt(body, user_key=user_key)

        elif path == "/act":
            self._do_act(body, user_key=user_key)

        elif path == "/image":
            self._do_image(body, user_key=user_key)

        elif path == "/agent/voice":
            self._do_agent_voice(body, user_key=user_key)

        elif path == "/position":
            self._do_save_position(body, user_key=user_key)

        elif path == "/register":
            self._do_register(body)

        elif path == "/client-error":
            # Browser crashes were invisible (Sentry is server-side only);
            # clients POST window.onerror here so a broken deploy shows up
            # in `fly logs` instead of only in a tester's DM. Log-only,
            # size-capped, rate-limited like every hot endpoint.
            message = str(body.get("message", ""))[:512]
            source = str(body.get("source", ""))[:256]
            stack = str(body.get("stack", ""))[:1024]
            if message:
                logging.getLogger("nested_worlds.client").warning(
                    "client error: %s (at %s)%s", message, source or "?",
                    f"\n{stack}" if stack else "")
            self._send_json({"ok": True})

        else:
            self._send_error("not found", 404)

    # ── WebSocket ──

    def _do_ws(self, qs: dict) -> None:
        handle_websocket(
            self,
            qs,
            actor_identity=_actor_identity,
            reserved_names=_RESERVED_PLAYER_NAMES,
            logger=_log,
        )

    # ── Observe (SSE) ──

    def _do_image(self, body: dict, user_key: str = "") -> None:
        from consciousness import model_policy

        # Under a model policy, images need the policy's own image route,
        # frozen at startup. Without one the denial comes before cache
        # delivery, quota charges, or any outbound request, whatever
        # credential or switch changes later.
        if model_policy.active():
            return self._do_controlled_image(body, user_key)
        self._do_legacy_image(body, user_key)

    def _image_subject(self, body: dict):
        """The place asked for, its picture key and the prompt's inputs, or None once answered."""
        node_name = str(body.get("node_name", ""))[:128]
        try:
            seed_int = guard.world_seed(body.get("seed"))
        except ValueError as exc:
            self._send_error(str(exc))
            return None

        # Node identity — level, properties, evolution — is server-derived;
        # the client cannot style-inject via forged properties.
        node = _resolve_node(seed_int, node_name)
        if node is None:
            self._send_error("no such place in this world", 404)
            return None

        history = persistence.get_node_activity_history(seed_int, node.name, limit=1000)
        # Media revisions follow material state, not the number of interactions.
        sig = imageprompt.style_signature(node.level, node.properties, history,
                                          ripple_score=node.ripple_score)
        # The places born inside this one are drawn into its scene, as they
        # are served now. They take no part in the picture key: a picture
        # shows them as they were when it was made, and a later change to a
        # child does not buy the parent a new one.
        node.children = _served_children(seed_int, node)
        return node, history, f"{seed_int}:{node.name}:{imageprompt.PROMPT_REVISION}:{sig}"

    def _do_controlled_image(self, body: dict, user_key: str) -> None:
        """One picture through the policy's image route, priced in the USD ledger."""
        from consciousness import model_dispatch, model_policy, openai_images
        from persistence import participants
        from server import scene_image_api

        quiet = {"url": None, "images": False, "error": _IMAGE_QUIET_LINE}
        permit = model_policy.image_route()
        if permit is None:
            return self._send_json(quiet)
        # A credential alone is not a participant where the invite gate is
        # open: resolve a live one before the cache is read or a call charged.
        try:
            participant = participants.identify(user_key)["id"]
        except participants.Unauthorized:
            return self._send_json(quiet)

        subject = self._image_subject(body)
        if subject is None:
            return
        node, history, node_key = subject
        prompt = imageprompt.assemble_prompt(
            node.level, node.name, node.properties, history,
            ripple_score=node.ripple_score, children=node.children,
        )
        ceilings = (permit.daily_calls, permit.participant_daily_calls)

        def admit() -> bool:
            # Asked once the money is reserved, so a spend refusal uses up no call.
            return guard.consume_image(user_key=user_key, ceilings=ceilings,
                                       participant=participant)

        # One maker per picture: a second visitor to the same uncached place
        # waits here and is then served the first one's picture from the cache.
        wait = min(float(permit.timeout_seconds) + 5.0, 150.0)
        with scene_image_api.making(node_key, wait) as turn:
            if turn is None:
                _log.info("image request gave up waiting on the same picture")
                return self._send_json(quiet)
            cached = persistence.get_cached_image(node_key)
            # A picture whose file is gone (a restored database, a cleared disk)
            # is made again; an address from another transport is never served.
            if scene_image_api.stored(cached):
                return self._send_json({"url": cached})
            # The maker this request waited on tried the provider and failed:
            # share that answer, do not pay for the same failure again.
            if turn.already_failed:
                return self._send_json(quiet)
            # Failure stays in fiction: the operator-facing reason goes to the
            # log by its kind only, and `images: false` is the UI's quiet signal.
            if model_dispatch.stopped():
                _log.info("image request while controlled dispatch is stopped")
                return self._send_json(quiet)
            if not openai_images.ready():
                _log.warning("image request with no provider key configured")
                return self._send_json(quiet)
            with scene_image_api.room() as granted:
                if not granted:
                    _log.warning("image request with the picture store at its limit")
                    return self._send_json(quiet)
                try:
                    picture = model_dispatch.execute_image(
                        user_key=user_key, prompt=prompt, admit=admit)
                    url = scene_image_api.store(node_key, picture)
                except Exception as exc:
                    # This caller's own refusal (money, ceilings, a stop) leaves
                    # the picture for another visitor to make; anything else
                    # followed a provider attempt and is shared with the waiters.
                    if not isinstance(exc, (model_dispatch.ModelPolicyDenied,
                                            model_dispatch.ModelControlStopped)):
                        turn.failed()
                    # A provider message can carry the key or the prompt. The class only.
                    _log.warning("controlled image error: %s", type(exc).__name__)
                    return self._send_json(quiet)
            persistence.cache_image(node_key, url)
        self._send_json({"url": url})

    def _do_legacy_image(self, body: dict, user_key: str) -> None:
        """The local, policy-free path: the original hosted-address transport."""
        import os
        import urllib.request as _urlreq

        if guard.images_disabled():
            return self._send_json({"url": None, "error": "image generation disabled"})

        subject = self._image_subject(body)
        if subject is None:
            return
        node, history, node_key = subject
        cached = persistence.get_cached_image(node_key)
        if cached:
            return self._send_json({"url": cached})

        # Failure stays in fiction: these payloads are player-fetchable, so
        # they carry an authored line, never an ops detail ("FAL_KEY not set"
        # and raw fal.ai exceptions used to ride here). The operator-facing
        # reason goes to the log; `images: false` is the UI's quiet signal,
        # mirroring the `ai: false` convention on /speak.
        fal_key = os.environ.get("FAL_KEY", "")
        if not fal_key:
            _log.info("image request with no FAL_KEY configured")
            return self._send_json({"url": None, "images": False,
                                    "error": _IMAGE_QUIET_LINE})

        if not guard.consume_fal(user_key=user_key):
            _log.info("image request past the daily fal.ai budget")
            return self._send_json({"url": None, "images": False,
                                    "error": _IMAGE_QUIET_LINE})

        prompt = imageprompt.assemble_prompt(
            node.level, node.name, node.properties, history,
            ripple_score=node.ripple_score, children=node.children,
        )

        try:
            req_body = json.dumps({
                "prompt": prompt,
                "image_size": "landscape_4_3",
                "num_inference_steps": 4,
                "num_images": 1,
            }).encode()
            req = _urlreq.Request(
                "https://fal.run/fal-ai/fast-sdxl",
                data=req_body,
                headers={
                    "Authorization": f"Key {fal_key}",
                    "Content-Type": "application/json",
                },
                method="POST",
            )
            with _urlreq.urlopen(req, timeout=30) as resp:
                result = json.loads(resp.read())
            images = result.get("images", [])
            url = images[0]["url"] if images else None
        except Exception as exc:
            # A provider message can carry the key or the prompt, which can
            # quote player words. The class only. This try is the fal.ai
            # call; caching the URL is outside it, so there is no
            # sqlite3.Error here to log by its message.
            _log.warning("fal.ai image error: %s", type(exc).__name__)
            return self._send_json({"url": None, "images": False,
                                    "error": _IMAGE_QUIET_LINE})

        if url:
            persistence.cache_image(node_key, url)
        self._send_json({"url": url})

    def _agent_voice_quiet(self, agent_name: str, persona_name: str, node_name: str) -> None:
        """The authored line when an agent cannot answer. One body for every quiet path."""
        self._send_json({
            "agent": agent_name,
            "persona": persona_name,
            "node": node_name,
            "response": (
                f"{agent_name} does not answer. Only the traces of a "
                f"{persona_name} remain here, already cooling."
            ),
            "ai": False,
        })

    def _do_agent_voice(self, body: dict, user_key: str = "") -> None:
        """POST /agent/voice — let an agent speak in its persona's voice.

        The node is resolved server-side and its history is passed in, so
        the voiced agent stands somewhere real and can reference what has
        actually happened there — including its own FSM traces.
        """
        message = self._authored_message(
            body, "Where are you, and what do you see?")
        if message is None:
            return
        # Only a server-owned identity can be voiced (agents/identities.py),
        # in its canonical spelling: the name lands in AGENT_VOICE data.agent,
        # which is neither redactable nor screened.
        requested = body.get("agent_name", identities.SCOUT)
        # A cast member whose name a registered player holds is not voiced
        # (identities.voiced): it gets the unknown agent's quiet line.
        agent_name = identities.voiced(requested)
        # Same rule as /speak: a line that is only a sincere "are you
        # human?" is answered in the archetype's authored voice, with AI on
        # or off, by no model. A name beside it must be one this agent
        # answers to: "Vex, are you human?" asked of Tessera was put to Vex.
        ai_off = guard.ai_disabled()
        honest = _asks_identity(message, ai_off, (agent_name,) if agent_name else ())
        if not honest and ai_off:
            observability.voice_outcome("agent_voice", "disabled")
            if moderation.every_line_required():
                moderation.record_ai_off_hold("agent")
                return self._send_json(moderation.http_body(
                    moderation.AI_OFF_HOLD, agent="", persona="", node=""))
            return self._send_json({"response": guard.QUIET_RESPONSE,
                                    "agent": "", "persona": "", "node": "",
                                    "ai": False})
        node_name  = str(body.get("node_name",  ""))[:128]
        try:
            seed = guard.world_seed(body.get("seed"))
        except ValueError as exc:
            return self._send_error(str(exc))
        persona_arg = str(body.get("persona", ""))[:32]
        # The quiet line echoes an unknown name back to the one client that
        # sent it (a stale trace from an old local DB reads in fiction). It
        # is never stored, broadcast, or logged.
        echo = requested.strip()[:32] if isinstance(requested, str) else ""
        if not echo.isprintable():
            # Only a printable name is echoed. A control character (NUL), a
            # format character (zero-width space, a BOM) or a lone surrogate
            # (an escaped "\ud800" in the body, which has no UTF-8 form to
            # hash for a persona) is a client's mistake: the quiet line reads
            # "Someone", never the raw character and never a 500.
            echo = ""
        label = agent_name or echo or "Someone"
        persona = persona_by_name(persona_arg) or persona_for_name(label)

        # Same order as /speak: the place is resolved before the screen, so
        # an unknown place is a 404 and costs nothing. The screen still runs
        # before the voice budget and before any chronicle row.
        node = _resolve_node(seed, node_name)
        if node is None:
            return self._send_error("no such place in this world", 404)
        if agent_name is None:
            # No agent by that name walks this world. Answered like an agent
            # that cannot speak, before the screen, any budget, or any row.
            return self._agent_voice_quiet(label, persona.name, node.name)
        # Same rule as /speak: recorded only where the agent's voice could
        # have answered, so not with the kill switch on or no provider
        # configured for this route; an unrecorded line is not shared.
        recorded = not ai_off and runtime.configured(runtime.INHABITANT_TASK)
        verdict, recorded = _screen_voice_line(
            message, user_key or None, "agent", recorded, honest)
        if not verdict.allowed:
            _record_screen_hold("agent_voice", verdict)
            return self._send_json(moderation.http_body(
                verdict, agent=agent_name, persona=persona.name, node=node.name))
        if not (honest or recorded):
            observability.voice_outcome(
                "agent_voice", model_dispatch.unavailable_reason(runtime.INHABITANT_TASK))
            return self._agent_voice_quiet(agent_name, persona.name, node.name)
        try:
            import consciousness
            if honest:
                # Authored, so no voice allowance, no voice call and no
                # provenance row; recorded below only when `recorded`, and
                # left out of the history any voice reads
                # (consciousness._is_identity_exchange).
                response = honesty.agent_answer(persona.name)
            else:
                history = consciousness.history_for_voice(seed, node.name)
                from persistence.situations import keeper_history
                commitments = keeper_history(seed, agent_name, node.name)
                commitment_ids = {event['id'] for event in commitments}
                history = commitments + [event for event in history if event.get('id') not in commitment_ids]
                agent_memory = persistence.load_agent_memory(agent_name, seed)
                response = consciousness.voice_agent(
                    persona, agent_name, node, message, world_seed=seed, history=history,
                    agent_memory=agent_memory, user_key=user_key, voice_budget=True)
            # The exchange persists into node memory, like /speak: an agent
            # you talked with should be part of what this place remembers
            # (and future replies can reference it via node history).
            player_name = _display_name(user_key, body.get("player_name"))
            if recorded:
                turn_id = persistence.record_mutation(
                    seed, node.name, "AGENT_VOICE", player_name,
                    # Full exchange stored; the prompt clips at render time. (ADR-004.)
                    {"agent": agent_name, "persona": persona.name,
                     "message": message, "reply": response},
                    actor_identity=_actor_identity(user_key, player_name),
                    model_provider=getattr(response, "provider", None),
                    resolved_model=getattr(response, "resolved_model", None),
                )
        except model_dispatch.ModelControlStopped as exc:
            observability.voice_outcome("agent_voice", "control_stop", exc)
            return self._agent_voice_quiet(agent_name, persona.name, node.name)
        except (runtime.ModelActionLimited, runtime.VoiceBudgetLimited) as exc:
            observability.voice_outcome("agent_voice", _limit_reason(exc))
            return self._send_json({"response": guard.QUIET_RESPONSE,
                                    "agent": "", "persona": "", "node": "",
                                    "ai": False})
        except runtime.ProviderBusy:
            # Same split as /speak: the agent's own silence, not "tomorrow".
            observability.voice_outcome("agent_voice", "busy")
            self._agent_voice_quiet(agent_name, persona.name, node.name)
        except sqlite3.Error as exc:
            # History, keeper memory, and the chronicle write sit in this
            # try. SQLite's own message distinguishes a lock from a bad
            # migration, and it does not include bound values. Same split
            # as /speak.
            _log.warning("agent voice fallback (%s): %s", agent_name, exc)
            observability.voice_outcome("agent_voice", "db", exc)
            self._agent_voice_quiet(agent_name, persona.name, node.name)
        except Exception as exc:
            # A provider message can carry a credential or the player's
            # words. The class only, matching the moderation hold.
            _log.warning("agent voice fallback (%s): %s", agent_name, type(exc).__name__)
            observability.voice_outcome("agent_voice", "provider", exc)
            self._agent_voice_quiet(agent_name, persona.name, node.name)
        else:
            # Same split as /speak: send first, then count.
            self._send_json({
                "agent":    agent_name,
                "persona":  persona.name,
                "node":     node.name,
                "response": response,
                "ai":       not honest,
                **({"turn_id": turn_id}
                   if recorded and user_key and body.get("include_turn_id") is True else {}),
            })
            if honest:
                observability.identity_answer("agent_voice", recorded=recorded)
            else:
                observability.voice_outcome("agent_voice", "ok")

    def _do_register(self, body: dict) -> None:
        """POST /register — invite-gated self-service registration (ADR-004 §7).

        The player redeems a registration token and picks their own name;
        redemption mints their per-user invite key. A token is single-use
        unless the operator made it a group link, which admits a set number
        of registrations until it expires. The token is the
        credential (this endpoint is reachable without a play key — the
        registrant doesn't have one yet), so nothing mints without a live
        token, and the beta stays a closed cohort. A taken name replies 409
        "choose another" and — because redemption is one transaction — leaves
        the token redeemable for the retry.
        """
        token = str(body.get("invite", ""))[:128].strip()
        name = str(body.get("name", "")).strip()
        if not token:
            return self._send_error("an invite is required to register", 403)
        if not _has_utf8_form(token):
            # No token has such a form, so it reads as any unknown one does.
            return self._send_error("this invite is not valid", 403)
        if not name:
            return self._send_error("a name is required", 400)
        if len(name) > 32:
            return self._send_error("name too long (32 characters max)", 400)
        if not _has_utf8_form(name):
            # A lone surrogate cannot be stored; refuse it before the token
            # is touched, as the malformed body it is.
            return self._send_error("a name must be plain text", 400)
        if not persistence.name_is_visible_text(name):
            # A control character, an invisible one, or nothing to see: a
            # name that shows as something else, or as nothing.
            return self._send_error(persistence.INVISIBLE_NAME_ERROR, 400)
        if persistence.name_key(name) in _RESERVED_PLAYER_NAMES:
            # Same rule as the WS join and the mint CLI: the server-owned
            # agent names are world canon and unimpersonatable.
            return self._send_error(
                f"'{name}' belongs to the world — choose another name", 403)
        if body.get("age_confirmed") is not True:
            return self._send_error("Please confirm that you are 18 years old or older.", 400)
        # The invite token is not authenticated until redemption below, so
        # it is not a per-user cap key. The local screen does not call the
        # model. The write rate limit is what bounds repeated attempts.
        refusal = moderation.name_refusal(name)
        if refusal:
            # A registered name is reserved to one player and visible everywhere.
            # The token is kept; the registrant picks differently or retries
            # when the screen can judge names again (ADR-004 §2).
            return self._send_error(refusal, 403)

        key = "nw_" + secrets.token_hex(16)
        try:
            persistence.redeem_registration_token(token, key, name)
        except persistence.TokenInvalid:
            # Unknown, spent, full, expired and cancelled tokens all read the
            # same — don't leak which. 403: the credential (the invite) failed.
            return self._send_error("this invite is not valid", 403)
        except persistence.NameUnavailable:
            # 409: the invite is fine, the NAME collided. The client shows
            # "choose another" inline and retries with the same token.
            return self._send_error(
                f"the name '{name}' is taken — choose another", 409)

        self._send_json({
            "key":  key,
            "name": name,
            # Same shape as the operator-minted share URL (main.invite_share_url),
            # relative so it works on whatever host served this page.
            "url":  f"/app?key={key}&name={quote(name)}",
        })

    def _do_save_position(self, body: dict, user_key: str = "") -> None:
        """POST /position — persist the caller's last position for cross-device
        resume. No-ops (saved:false) unless the request carries a per-user
        invite key with a live row.

        The saved node is validated like a move: it must resolve, and it is
        seal-checked from the caller's PREVIOUS saved position. The WS join
        restores from this table without re-checking seals, so write-time is
        where the door is guarded — a client that could freely save any node
        name could otherwise teleport past a seal by reconnecting. Checking
        from the prior saved position (not from outside) is what lets a
        player standing legitimately inside a room mirror their position
        even after the room re-seals around them — the same "already
        inside" rule the move path applies."""
        node_name = str(body.get("node", ""))[:128].strip()
        if not node_name:
            return self._send_error("missing node")

        def _int(key: str, default: int) -> int:
            try:
                return int(body.get(key, default))
            except (TypeError, ValueError):
                return default

        try:
            seed = guard.world_seed(body.get("seed"))
        except ValueError as exc:
            return self._send_error(str(exc))
        depth = _int("depth", 6)
        min_b = _int("min_breadth", 1)
        max_b = _int("max_breadth", 3)
        target = store.resolve_node_by_name(seed, node_name)
        if target is None:
            # A phantom name never enters the resume path; the client's
            # local cache stands.
            return self._send_json({"saved": False})
        prior = persistence.get_player_position(user_key) if user_key else None
        prior_name = (prior or {}).get("node") or ""
        if (prior or {}).get("seed") != seed:
            prior_name = ""  # standing in another world grants no standing here
        if gates.seal_check(seed, target, current_name=prior_name) is not None:
            # Sealed off from where this key last verifiably stood — an
            # unearned position is not saved.
            return self._send_json({"saved": False})
        saved = persistence.save_player_position(
            user_key, target.name, seed, depth, min_b, max_b,
        )
        self._send_json({"saved": bool(saved)})

    def _do_observe(self, qs: dict) -> None:
        try:
            root, seed, *_ = _build_world(_flatten_qs(qs))
        except (ValueError, KeyError) as exc:
            return self._send_error(str(exc))

        node_name  = qs.get("node_name", [""])[0]
        # Always Observer. The walk enters the room's live presence under
        # this name, so a client-chosen ``?name=`` (another player's, or a
        # cast member's) is ignored. It stores nothing (2026-11-03
        # evaluation, R2): no chronicle row, ripple, delta or puzzle pin.
        agent_name = identities.OBSERVER
        persona_arg = qs.get("persona", [""])[0]
        persona = persona_by_name(persona_arg) or persona_for_name(agent_name)
        target     = (find_node(root, node_name) if node_name else None) or root

        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Access-Control-Allow-Origin", "*")
        self._send_security_headers()
        self.end_headers()

        distance_map = build_distance_map(target)
        room         = get_room(seed)

        # Walks take turns on the one Observer presence (Room.observer_lock).
        # The turn covers only computing the walk; the watcher's stream is
        # written after it is released, so a slow reader cannot hold the turn
        # or keep Observe busy for others. A watcher who cannot get a turn in
        # time is told so and nothing walks.
        if not room.observer_lock.acquire(timeout=_OBSERVE_WAIT_SEC):
            try:
                self._sse_event({"done": True, "nodes_visited": 0, "busy": True})
            except (BrokenPipeError, ConnectionResetError):
                pass
            return

        stream: list[dict] = []
        last_stand = [None]

        def handler(node: SpatialNode, event: causality.CausalEvent) -> None:
            # The strength shown is the event's REAL propagated strength —
            # not a display-side function of tree depth. `depth` is the hop
            # distance from the observed origin (ancestors included).
            d        = distance_map.get(node.id, 0)
            strength = round(event.strength, 4)
            payload  = {
                "node":     node.name,
                "level":    node.level,
                "kind":     event.kind.name,
                "strength": strength,
                "depth":    d,
                "origin":   target.name,
                "agent":    agent_name,
                "persona":  persona.name,
            }
            stream.append(payload)
            # The walk is streamed to the watcher only. Nothing it fires is
            # applied, so it must not reach the room as a causal_event: both
            # clients render those as world events (a feed line, a flash, a
            # ripple at your feet) that a reload would contradict. Presence
            # (agent_enter/move/encounter/leave) is live fact and still goes out.

            # Presence follows the walker, not its ripples: move only to the
            # node where the walker acts (the event's origin), once per stop.
            # Every ripple used to move it, which with no I/O to pace the walk
            # flooded each player's outbox and evicted them (review of #141).
            if event.origin_id != node.id or last_stand[0] == node.name:
                return
            last_stand[0] = node.name
            time.sleep(_OBSERVE_STEP_SEC)
            # Check for agent-to-agent encounters at this node
            others = agent_move(room, agent_name, node.name)
            for other_name in others:
                encounter = {
                    "type":           "agent_encounter",
                    "agent1":         agent_name,
                    "agent1_persona": persona.name,
                    "agent2":         other_name,
                    "agent2_persona": agent_persona(room, other_name),
                    "node":           node.name,
                    "level":          node.level,
                }
                broadcast(room, encounter)

        # Per-request bus keeps observation isolated from the global event
        # stream (the presence, not the bus, is why walks take turns).
        # Only the live handler is registered: no record, ripple or
        # substance handler, so watching a walk changes nothing it passes.
        try:
            # Inside the try, so the finally always ends the presence and
            # releases the turn.
            agent_enter(room, agent_name, persona=persona.name)
            bus = CausalityBus()
            bus.register_handler(handler)
            agent = Agent(name=agent_name, danger_threshold=7, bus=bus,
                          persona=persona, world_seed=seed, pin_puzzles=False)
            agent.traverse(target, max_nodes=40)
            nodes_visited = len(agent.visited)
            broadcast(room, {"type": "agent_done", "name": agent_name, "node": target.name,
                             "nodes_visited": nodes_visited})
        finally:
            agent_leave(room, agent_name)
            room.observer_lock.release()
        try:
            for payload in stream:
                self._sse_event(payload)
            self._sse_event({"done": True, "nodes_visited": nodes_visited})
        except (BrokenPipeError, ConnectionResetError):
            pass

    # ── Puzzle ──

    def _do_puzzle_evidence(self, qs):
        from puzzles.instances import get_puzzle, evidence
        from html import escape
        try:
            seed = guard.world_seed(qs.get("seed", [""])[0])
            node = _resolve_node(seed, qs.get("node_name", [""])[0])
            if node is None:
                return self._send_error("No such place in this world.", 404)
            current = persistence.count_rearms_by_node(seed, node.name).get(node.name, 0)
            epoch = int(qs.get("epoch", [str(current)])[0])
            if epoch < 0 or epoch > current:
                return self._send_error("That question has not opened here.", 404)
            if epoch != current:
                from persistence.puzzle_content import read
                if read(seed, node.name, epoch) is None:
                    return self._send_error("That question's conditions were not preserved.", 404)
            puzzle = get_puzzle(seed, node, epoch)
            rows = evidence(seed, node.name, epoch)
        except ValueError as exc:
            return self._send_error(str(exc))
        if qs.get("format", [""])[0] == "json":
            # The same observations for a client to show beside the question,
            # so no page has to be opened with the reader's key in its address.
            return self._send_json({"prompt": puzzle.prompt, "epoch": epoch, "conditions": [
                {"node": row["node"], "address": row.get("address"), "properties": row["properties"]}
                for row in rows]})
        content = '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Question evidence</title>'
        content += '<main style="max-width:48em;margin:2em auto;padding:1em;font:16px/1.6 system-ui">'
        content += '<h1>Conditions when this question opened</h1><p>' + escape(puzzle.prompt) + '</p>'
        content += '<p>The world may have changed since these observations. This question still uses these conditions.</p>'
        for row in rows:
            content += '<h2>' + escape(row['node']) + '</h2>'
            # Snapshots pinned before the address was captured have none.
            if row.get('address'):
                content += '<p>Address ' + escape(str(row['address'])) + '</p>'
            content += '<dl>'
            for key, value in row['properties'].items():
                content += '<dt>' + escape(str(key)) + '</dt><dd>' + escape(str(value)) + '</dd>'
            content += '</dl>'
        encoded = (content + '</main>').encode()
        self.send_response(200)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.send_header('Content-Length', str(len(encoded)))
        self.send_header('Cache-Control', 'no-store')
        self._send_security_headers()
        self.send_header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'")
        self.end_headers()
        self.wfile.write(encoded)

    def _do_puzzle(self, qs: dict) -> None:
        try:
            root, seed, *_ = _build_world(_flatten_qs(qs))
        except (ValueError, KeyError) as exc:
            return self._send_error(str(exc))

        # Same resolution as /puzzle/attempt: a name the world was not born
        # with is a 404 here too, so the question a client reads is always
        # one it can answer. The root used to stand in for any unknown name.
        node_name = qs.get("node_name", [""])[0][:128]
        target = _puzzle_target(root, seed, node_name)
        if target is None:
            return self._send_error("no such place in this world", 404)

        engine  = PuzzleEngine(seed=seed)
        # Renewal epochs: decay that lands on a solved node re-arms it with
        # a fresh puzzle (see causality/wiring); the epoch renames and
        # reseeds the build so old solved-state doesn't apply.
        epochs = persistence.count_rearms_by_node(seed, target.name)
        engine.attach_puzzles(target, epochs, persist=True, recursive=False)
        puzzles = engine.collect_puzzles(target)

        if not puzzles:
            return self._send_json({"found": False})

        p = puzzles[0]
        session = refresh_puzzle_session(get_room(seed), target.name, p.name)
        payload = {
            "found":        True,
            "epoch":        epochs.get(target.name, 0),
            "name":         p.name,
            "kind":         p.kind.name,
            "prompt":       p.prompt,
            "hints_count":  len(p.hints),
            "max_attempts": p.max_attempts,
            # Difficulty is a per-node property (1 gentle … 4 hard), surfaced so
            # a player can pick their own challenge while exploring.
            "difficulty":   p.difficulty,
            # A board puzzle's public starting state and how its answer is
            # judged, so a client can draw the board and let the player
            # work it. Neither carries the solution.
            "mode":         p.mode,
            "board":        p.board,
            # The longest move list the judge reads, so a client can stop
            # a player before a longer one is refused and costs an attempt.
            "max_moves":    puzzle_boards.MAX_MOVES if p.mode in puzzle_boards.MODES else None,
            # Solves and pooled attempts are permanent world state, not a
            # client-session detail. Returning them here keeps revisiting a
            # puzzle from presenting a fresh input for something the world
            # already records as resolved.
            "solved":       session.solver is not None,
            "attempt":      session.attempts,
            "solver":       session.solver,
            "contributors": sorted(session.contributors),
        }
        if p.kind is PuzzleKind.PREDICTION:
            payload["augury_rules"] = augury_rules()
        payload.update(_constellation_fields(seed, target))
        self._send_json(payload)

    def _do_act(self, body: dict, user_key: str = "") -> None:
        """Perform a node's scale-native verb (multiverse/verbs.py).

        The verb's material change applies exactly once, here at the
        origin (the producer owns the flavor line); the act then rides
        the standard causal rails — recorded in the chronicle, rippled,
        staged outward ring by ring — so mending an object is felt, more
        faintly, by the room that holds it and the molecules inside it.
        """
        try:
            root, seed, *_ = _build_world(body)
        except (ValueError, TypeError) as exc:
            return self._send_error(str(exc))

        node_name   = str(body.get("node_name", ""))[:128]
        verb_name   = str(body.get("verb", ""))[:32].strip().lower()
        player_name = _display_name(user_key, body.get("player_name"))

        # Tree resolution (not _resolve_node): staging the cascade needs the
        # node's real parent AND children arms. At the client's horizon the
        # node has no children in that tree. A rejected or replayed request
        # does not pay for the ring. A no-op, a shared delayed act, and a
        # delayed act that prepare refuses may still build it: those
        # decisions sit inside ``accept_verb``, and the ring stays outside
        # that function's transaction. ``verb_for_level`` reads
        # ``target.level``, which the ring does not change. The response
        # uses the name and level, which it does not change either.
        target = find_node(root, node_name) if node_name else None
        if target is None:
            return self._send_error("no such place in this world", 404)

        verb = verb_for_level(target.level)
        if verb is None:
            return self._send_error(f"nothing can be done at {target.level} scale")
        if verb_name and verb_name != verb.name:
            return self._send_error(
                f"'{verb_name}' doesn't work at {target.level} scale — "
                f"here you can only {verb.name}", 400)

        token = f"{player_name or 'traveler'}:{naming.node_key(target)}"
        payload = {"verb": verb.name}
        if player_name:
            payload["actor"] = player_name

        def apply(acted_on):
            result, _staged = accept_verb(
                seed, acted_on, verb, token, {"verb": verb.name}, payload,
                player_name=player_name, actor_identity=_actor_identity(user_key, player_name),
                maturation_actor=player_name)
            return result

        replayed = False
        if "request_id" in body:
            from persistence import intents, participants
            try:
                participant = participants.identify(user_key)
                receipt_key = {"node": target.name, "verb": verb.name}
                # A stored receipt returns before the ring. ``lookup`` uses
                # the same fingerprint as ``execute``, so a bad id or a
                # mismatched action is still 409 and does not build.
                stored = intents.lookup(
                    participant["id"], seed, "act", body["request_id"], receipt_key)
                if stored is not None:
                    result = stored
                    replayed = True
                else:
                    # Read the ring before ``execute`` takes BEGIN IMMEDIATE.
                    # ``execute`` rechecks the receipt under that lock, so a
                    # concurrent retry cannot apply the act twice.
                    acted_on = _with_child_ring(seed, target)
                    result, replayed = intents.execute(
                        participant["id"], seed, "act", body["request_id"],
                        receipt_key, lambda: apply(acted_on))
            except participants.Unauthorized as exc:
                return self._send_error(str(exc), 403)
            except ValueError as exc:
                return self._send_error(str(exc), 409)
        else:
            result = apply(_with_child_ring(seed, target))
        if result["action_status"] == "accepted" and not replayed:
            from server.history import narration_fields
            narration = narration_fields(seed, result["event_id"])
            room = get_room(seed)
            broadcast(room, {
                "type": "scale_act", "node": target.name, "level": target.level,
                "verb": verb.name, "actor": player_name or "someone",
                **{key: value for key, value in result.items() if key != "flavor"},
                **narration,
            })
            broadcast(room, {
                "type": "causal_event", "node": target.name,
                "level": target.level, "kind": "SCALE_ACT",
                "strength": causality.ORIGIN_STRENGTH, "depth": 0,
                "origin": target.name,
                "action_notice": True,
            })
        self._send_json({"verb": verb.name, "level": target.level,
                         "node": target.name, **result})

    def _do_puzzle_attempt(self, body: dict, user_key: str = "") -> None:
        try:
            root, seed, *_ = _build_world(body)
        except (ValueError, TypeError) as exc:
            return self._send_error(str(exc))

        # Coerce before any lookup. A list used to fall through to the root
        # and then bind as the node name; SQLite raised ProgrammingError and
        # the client got a 500. An empty or omitted name still means the
        # root. Any other name the world was not born with — including a
        # non-string that becomes a non-empty string — is a 404 before the
        # screen, the attempt session, and any chronicle row. A real place
        # below the client's view is still that place (see _puzzle_target).
        # The session key is then the real node's name, not the text the
        # client sent.
        node_name   = str(body.get("node_name", "") or "")[:128]
        target = _puzzle_target(root, seed, node_name)
        if target is None:
            return self._send_error("no such place in this world", 404)
        # str(...): a numeric guess ({"answer": 7}) is a legitimate attempt at
        # a sequence puzzle, not a reason to AttributeError into a 500.
        answer      = str(body.get("answer", "") or "").strip()
        player_name = _display_name(user_key, body.get("player_name"))

        engine  = PuzzleEngine(seed=seed)
        # Renewal epochs: decay that lands on a solved node re-arms it with
        # a fresh puzzle (see causality/wiring); the epoch renames and
        # reseeds the build so old solved-state doesn't apply.
        epochs = persistence.count_rearms_by_node(seed, target.name)
        engine.attach_puzzles(target, epochs, persist=True, recursive=False)
        puzzles = engine.collect_puzzles(target)

        if not puzzles:
            return self._send_error("no puzzle found")

        p              = puzzles[0]
        effective_node = target.name
        room           = get_room(seed)
        correct        = is_correct(p, answer)

        changed = None
        secondary_notifications = []
        parent_progress = None
        if body.get("puzzle_name") is not None and body["puzzle_name"] != p.name:
            return self._send_error("This question has renewed. Reopen it before answering.", 409)
        # Screen only a guess this attempt will store, and never the puzzle's
        # own answer. A mismatched name already returned. The renewal and
        # solved checks run under the room lock so a commit that has already
        # landed does not spend a screen. The classify itself stays outside
        # the lock; puzzle_attempt checks again. Correctness above uses the
        # player's full answer. An incorrect guess is screened as the 64
        # characters a failure row can store; the attempt row then keeps a
        # 32-character clip of that judged text.
        shared_guess = None
        expected_epoch = epochs.get(target.name, 0)
        if not correct and will_store_guess(
                room, seed, effective_node, p.name, expected_epoch):
            shared_guess = moderation.public_excerpt(
                answer[:64], user_key=user_key or None, surface="puzzle")
        from server.rooms import PuzzleRenewed
        try:
            with puzzle_attempt(room, effective_node, p.name, player_name, correct, expected_epoch=epochs.get(target.name, 0)) as (session, just_solved):
                if just_solved or session.solver is None:
                    attempt_data = {"puzzle": p.name, "correct": correct}
                    if shared_guess is not None:
                        attempt_data["guess"] = shared_guess[:32]
                    persistence.record_mutation(
                        seed, effective_node, "PUZZLE_ATTEMPT", player_name,
                        attempt_data,
                        actor_identity=_actor_identity(user_key, player_name))
                if just_solved:
                    changed, _staged = accept_event(
                        seed, target, EventKind.PUZZLE_SOLVED,
                        {"puzzle": p.name,
                         "contributors": sorted(session.contributors)},
                        player_name=(session.solver
                                     if session.solver != "anonymous" else None),
                        actor_identity=_actor_identity(user_key, player_name))
                    twin = _entangled_twin(target)
                    if twin is not None:
                        _resolve_entangled_twin(
                            seed, room, twin, effective_node, session.solver,
                            sorted(session.contributors),
                            _actor_identity(user_key, player_name),
                            notifications=secondary_notifications)
                    parent_progress = _check_constellation(
                        seed, room, target.parent, session.solver,
                        _actor_identity(user_key, player_name),
                        notifications=secondary_notifications)
        except PuzzleRenewed as exc:
            return self._send_error(str(exc), 409)

        progress = _constellation_fields(seed, target, parent_progress=parent_progress)
        # If the puzzle was already solved by an earlier player, return that
        # state without re-firing broadcasts or mutations.
        if session.solver is not None and not just_solved:
            return self._send_json({
                "correct":        True,
                "result":         "SOLVED",
                "already_solved": True,
                **progress,
                "hint":           None,
                "attempt":        session.attempts,
                "max_attempts":   p.max_attempts,
                "solver":         session.solver,
                "contributors":   sorted(session.contributors),
            })

        failed = not correct and session.attempts >= p.max_attempts
        hint   = (p.hints[session.attempts - 1]
                  if not correct and not failed
                  and session.attempts <= len(p.hints)
                  else None)
        # A question that answers a miss (the resonant word) says what
        # this guess rang, in place of a fixed hint.
        if not correct and not failed:
            hint = puzzle_feedback(p, answer) or hint

        contributors = sorted(session.contributors)

        if just_solved:
            broadcast(room, {"type": "puzzle_solved", "node": effective_node,
                             "puzzle": p.name, "solver": session.solver,
                             "contributors": contributors, **progress})

            # Staged cascade: the origin fires immediately — instant
            # feedback for everyone in the room — and every subsequent ring
            # rides the causal queue, arriving hop by hop (the causal pump
            # fires and broadcasts each one), so players watch the
            # consequence travel across scales instead of it completing
            # invisibly inside this request.
            broadcast(room, {
                "type": "causal_event", "node": target.name,
                "level": target.level, "kind": "PUZZLE_SOLVED",
                "strength": causality.ORIGIN_STRENGTH, "depth": 0,
                "origin": effective_node,
            })

            for message in secondary_notifications:
                broadcast(room, message)
                if message["type"] == "constellation_complete":
                    # This receipt is personal. A sibling viewer gets the
                    # new set state but did not make the final solve.
                    progress["parent_constellation"] = {
                        **progress["parent_constellation"], "just_completed": True}

        if failed:
            # The human who made the final attempt IS the actor — dropping
            # them (the old player_name=None) threw attribution away.
            failed_data = {"puzzle": p.name, "contributors": contributors}
            if shared_guess is not None:
                failed_data["answer_given"] = shared_guess[:64]
            persistence.record_mutation(
                seed, effective_node, "PUZZLE_FAILED", player_name,
                failed_data,
                actor_identity=_actor_identity(user_key, player_name),
            )

        self._send_json({
            "correct":        correct,
            "result":         "SOLVED" if correct else ("FAILED" if failed else "UNSOLVED"),
            "hint":           hint,
            "attempt":        session.attempts,
            "max_attempts":   p.max_attempts,
            "solver":         session.solver,
            "contributors":   contributors,
            # The material reward committed atomically with this solve. The
            # client uses it for immediate feedback, then refreshes /world so
            # the visible property panel comes from canonical state.
            "changed":         changed,
            **progress,
        })
