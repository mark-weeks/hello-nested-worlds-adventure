#!/usr/bin/env python3
"""Authenticated live-route probe for one temporary world.

Drives the ordinary gameplay endpoints with an acknowledged check key and
reads that machine's model-spend ledger. It names no provider and no model.
The check key travels only in the X-Beta-Key header.

Cases, each prepared by the operator before the run:

- success: /speak and /agent/voice return HTTP 200 and ai true, and an Act
  free-text intention is accepted with a receipt. Each dispatch settles.
- hold: shared voice returns the hold line, and Ideas and a published
  profile return their hold lines. `--reservations none` is the kill-switch
  drill: any new reservation fails.
- quiet: only the voice allowance is spent. Classification still settles,
  and voice returns the quiet line with no voice reservation.
- identity: with the kill switch on, a sincere identity question still
  receives the authored honesty answer.

An uncertain reservation fails ADR-035 requirement 4 even when the reply
itself was usable. A hold does too, when the classifier completed a charge:
an uncertain or anomalous moderation row fails, a still-reserved row is the
unreachable classifier, and no row is a cap or a dollar ceiling. An empty
ledger is a pass only after this run has written the check key's saved
position into the same file. Any world
that is not declared temporary is refused before a place is discovered.
The check key must already have acknowledged the current notice. This probe
does not accept it. Run it only as the operator who holds that key.

The shared line is an ordinary greeting. On a hosted world every shared
line is classified, so the pass does not depend on a locally ambiguous line.
"""
from __future__ import annotations

import argparse
from collections import Counter
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import secrets
import sqlite3
import sys
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit, urlunsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

_ROOT = Path(__file__).resolve().parents[1]
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))

from consciousness import honesty  # noqa: E402
from server import guard, moderation  # noqa: E402

# An ordinary greeting. A hosted world classifies every shared line, so the
# probe does not put a number in the line that a classifier could hold as
# personal information.
SHARED_LINE = "Hello from a traveler."
IDENTITY_LINE = "Are you human?"
# A free-text paraphrase of shear at the Multiverse root. The local parser
# accepts only verb names, so this sentence is interpreted. It names the
# membranes slipping out of phase, which that root can enact.
INTENTION = "Please make the membranes slip out of phase."
AGENT_NAME = "Tessera"
_LIMIT = 1024 * 1024
_VOICE_TASKS = frozenset({"node", "inhabitant", "intent"})
_USAGE_COUNTS = ("input_tokens", "output_tokens", "cache_read_tokens")


class ProbeError(Exception):
    """A closed-set failure. The message never carries a key or a reply."""


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _origin(url: str) -> str:
    try:
        parsed = urlsplit(url)
        hostname = parsed.hostname
        parsed.port
        if (parsed.scheme not in {"http", "https"} or not hostname
                or parsed.username is not None or parsed.password is not None
                or parsed.path not in {"", "/"} or parsed.query or parsed.fragment):
            raise ValueError
        try:
            local = ipaddress.ip_address(hostname).is_loopback
        except ValueError:
            local = hostname.lower() == "localhost"
        if parsed.scheme == "http" and not local:
            raise ValueError
    except ValueError:
        raise ProbeError(
            "Use an HTTPS origin, or HTTP loopback, without credentials, path or query."
        ) from None
    return urlunsplit((parsed.scheme, parsed.netloc, "", "", ""))


def _load_key(args) -> str:
    sources = [args.key_file is not None, bool(os.environ.get("ENFOLDED_LIVE_ROUTE_KEY"))]
    if sum(sources) != 1:
        raise ProbeError(
            "Pass the check key once, with --key-file or ENFOLDED_LIVE_ROUTE_KEY. "
            "There is no --key argument."
        )
    if args.key_file is not None:
        try:
            raw = Path(args.key_file).read_text(encoding="utf-8")
        except OSError:
            raise ProbeError("Could not read the check key file.") from None
    else:
        raw = os.environ.get("ENFOLDED_LIVE_ROUTE_KEY", "")
    key = raw.strip()
    if not key or any(ord(char) < 33 or ord(char) > 126 for char in key):
        raise ProbeError("The check key is empty or contains invalid header characters.")
    return key


def _request(origin: str, method: str, path: str, payload, timeout: float,
             label: str, key: str | None = None) -> tuple[int, dict]:
    data = None if payload is None else json.dumps(payload).encode("utf-8")
    headers = {}
    if key is not None:
        headers["X-Beta-Key"] = key
    if data is not None:
        headers["Content-Type"] = "application/json"
    request = Request(origin + path, data=data, headers=headers, method=method)
    try:
        with build_opener(_NoRedirect()).open(request, timeout=timeout) as response:
            status = response.status
            raw = response.read(_LIMIT + 1)
    except HTTPError as exc:
        status = exc.code
        try:
            raw = exc.read(_LIMIT + 1)
        except (OSError, ValueError):
            raw = b""
        exc.close()
        if status in {301, 302, 303, 307, 308}:
            raise ProbeError(f"{label}: refused a redirect") from None
    except (URLError, TimeoutError, OSError):
        raise ProbeError(f"{label}: could not reach the server") from None
    if len(raw) > _LIMIT:
        raise ProbeError(f"{label}: response exceeded the probe limit")
    try:
        body = json.loads(raw.decode("utf-8"))
    except (UnicodeError, ValueError):
        raise ProbeError(f"{label}: returned a document the probe could not read") from None
    if not isinstance(body, dict):
        raise ProbeError(f"{label}: returned a document the probe could not read")
    return status, body


def _expect(status: int, actual: int, label: str) -> None:
    if actual != status:
        if actual == 403:
            raise ProbeError(f"{label}: the check key was refused")
        if actual == 428:
            raise ProbeError(f"{label}: the participation notice was not accepted")
        if actual == 404:
            raise ProbeError(f"{label}: the place was not found")
        raise ProbeError(f"{label}: HTTP {actual}")


def _ledger(path: Path, key: str) -> list[sqlite3.Row]:
    """Reservations for this check key's participant, and no one else's."""
    if not path.is_file():
        raise ProbeError("the ledger database was not found")
    try:
        conn = sqlite3.connect(path, timeout=5)
    except sqlite3.Error:
        raise ProbeError("the ledger could not be read") from None
    try:
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA query_only = ON")
        # The stored credential is sha256 of the key. See persistence._credential_digest.
        digest = hashlib.sha256(key.encode("utf-8")).hexdigest()
        owner = conn.execute(
            "SELECT participant_id FROM participant_credentials WHERE credential_digest=?",
            (digest,),
        ).fetchone()
        if owner is None:
            raise ProbeError(
                "the check key is not in this ledger; --db must be the served database"
            )
        return list(conn.execute(
            """SELECT r.id, r.task, r.status, r.reserved_microusd, r.accounted_microusd,
                      r.usage_json, r.resolved_model, p.policy_json
               FROM model_spend_reservations r
               JOIN model_spend_policies p ON p.digest = r.policy_digest
               WHERE r.participant_id=?""",
            (owner[0],),
        ))
    except sqlite3.Error:
        raise ProbeError("the ledger could not be read") from None
    finally:
        conn.close()


def _ids(path: Path | None, key: str) -> set[str]:
    if path is None:
        return set()
    return {row["id"] for row in _ledger(path, key)}


def _new_rows(path: Path, before: set[str], key: str) -> list[sqlite3.Row]:
    return [row for row in _ledger(path, key) if row["id"] not in before]


def _approved(policy_json: str, task: str) -> list[str]:
    try:
        document = json.loads(policy_json)
        models = document["routes"][task]["resolved_models"]
    except (TypeError, KeyError, ValueError):
        raise ProbeError("the stored policy could not be read") from None
    if not isinstance(models, list) or any(type(item) is not str or not item for item in models):
        raise ProbeError("the stored policy could not be read")
    return models


def _assert_settled(row: sqlite3.Row) -> None:
    status = row["status"]
    if status == "uncertain":
        raise ProbeError("failed ADR-035 requirement 4: a reservation status is uncertain")
    if status != "settled":
        raise ProbeError(f"a reservation status is {status}")
    reserved = row["reserved_microusd"]
    accounted = row["accounted_microusd"]
    if type(reserved) is not int or type(accounted) is not int or accounted > reserved:
        raise ProbeError("accounted microUSD exceeded the reservation")
    try:
        usage = json.loads(row["usage_json"])
    except (TypeError, ValueError):
        usage = None
    if not isinstance(usage, dict) or any(
            type(usage.get(field)) is not int or usage[field] < 0 for field in _USAGE_COUNTS):
        raise ProbeError("usage did not carry prompt, completion and cached-token counts")
    resolved = row["resolved_model"]
    if type(resolved) is not str or resolved not in _approved(row["policy_json"], row["task"]):
        raise ProbeError("resolved model is not in that task's approved resolved_models")


def _assert_dispatch(path: Path, before: set[str], expected: Counter, key: str) -> set[str]:
    rows = _new_rows(path, before, key)
    found = Counter(row["task"] for row in rows)
    if found != expected:
        raise ProbeError("ledger tasks did not match this call")
    for row in rows:
        _assert_settled(row)
    return before | {row["id"] for row in rows}


def _assert_hold_ledger(path: Path, before: set[str], key: str) -> None:
    """A completed classifier charge must settle. A reserved row has not completed.

    Cap exhaustion and a spent dollar ceiling write no reservation. An
    unreachable classifier leaves the moderation row reserved. An uncertain
    or anomalous charge is a completed accounting failure.
    """
    rows = _new_rows(path, before, key)
    if any(row["task"] in _VOICE_TASKS for row in rows):
        raise ProbeError("a voice reservation was written during a hold")
    if any(row["task"] != "moderation" for row in rows):
        raise ProbeError("ledger tasks did not match this call")
    for row in rows:
        if row["status"] == "reserved":
            continue
        _assert_settled(row)


def _stored_breadth(path: Path, key: str) -> int | None:
    """The check key's saved min breadth in this file, if a position exists."""
    digest = hashlib.sha256(key.encode("utf-8")).hexdigest()
    try:
        conn = sqlite3.connect(path, timeout=5)
    except sqlite3.Error:
        raise ProbeError("the ledger could not be read") from None
    try:
        conn.execute("PRAGMA query_only = ON")
        row = conn.execute(
            "SELECT last_min_breadth FROM invite_keys WHERE key=?", (digest,),
        ).fetchone()
    except sqlite3.Error:
        raise ProbeError("the ledger could not be read") from None
    finally:
        conn.close()
    if row is None or row[0] is None:
        return None
    if type(row[0]) is not int:
        raise ProbeError("the ledger could not be read")
    return row[0]


def _save_position(origin: str, key: str, timeout: float, node: str,
                   depth: int, min_breadth: int, max_breadth: int, *,
                   failure: str) -> None:
    status, body = _request(
        origin, "POST", "/position",
        {"node": node, "depth": depth, "min_breadth": min_breadth, "max_breadth": max_breadth},
        timeout, "position", key,
    )
    _expect(200, status, "position")
    if body.get("saved") is not True:
        raise ProbeError(failure)


def _prove_served_database(origin: str, key: str, timeout: float, place: dict, db: Path) -> None:
    """An empty reservation delta is not evidence that this file is the one being served.

    The marker is chosen from this file's saved breadth, not from the server's,
    and the file must change to that marker. A backup that already holds the
    value the server is about to be given does not count. When the key already
    stands on a node, only that node's breadth changes, so a seal around it
    can still accept the restore.
    """
    status, body = _request(origin, "GET", "/position", None, timeout, "position", key)
    _expect(200, status, "position")
    prior = body.get("position")
    if prior is not None and not isinstance(prior, dict):
        raise ProbeError("position: the saved place could not be read")
    if isinstance(prior, dict) and type(prior.get("node")) is str and prior["node"]:
        node = prior["node"]
        depth = prior.get("depth") if type(prior.get("depth")) is int else 1
        restore_min = prior.get("min_breadth") if type(prior.get("min_breadth")) is int else 1
        max_breadth = prior.get("max_breadth") if type(prior.get("max_breadth")) is int else 3
    else:
        node = place["name"]
        depth = 1
        restore_min = 1
        max_breadth = 3
    file_breadth = _stored_breadth(db, key)
    marker = 1 if file_breadth != 1 else 2
    _save_position(
        origin, key, timeout, node, depth, marker, max_breadth,
        failure="position: could not record this run",
    )
    failure = None
    try:
        after = _stored_breadth(db, key)
        if after != marker or after == file_breadth:
            failure = ProbeError(
                "this database did not record this run; --db must be the served database"
            )
    except ProbeError as exc:
        failure = exc
    try:
        _save_position(
            origin, key, timeout, node, depth, restore_min, max_breadth,
            failure="position: could not restore the saved place",
        )
    except ProbeError:
        if failure is None:
            raise
    if failure is not None:
        raise failure


def _discover(origin: str, key: str, timeout: float) -> dict:
    status, body = _request(origin, "GET", "/world?depth=1", None, timeout, "world", key)
    _expect(200, status, "world")
    world = body.get("world")
    if (not isinstance(world, dict) or type(world.get("name")) is not str or not world["name"]
            or type(world.get("level")) is not str or not world["level"]):
        raise ProbeError("world: the place could not be read")
    return world


def _voice(origin: str, key: str, timeout: float, path: str, payload: dict, label: str) -> tuple[int, dict]:
    status, body = _request(origin, "POST", path, payload, timeout, label, key)
    _expect(200, status, label)
    return status, body


def _assert_live(body: dict, label: str) -> None:
    if body.get("ai") is not True:
        raise ProbeError(f"{label}: ai was not true")
    response = body.get("response")
    if type(response) is not str or not response.strip():
        raise ProbeError(f"{label}: voice returned no line")
    if response == moderation.HOLD_LINE:
        raise ProbeError(f"{label}: voice returned the hold line")
    if response == guard.QUIET_RESPONSE:
        raise ProbeError(f"{label}: voice returned the quiet line")


def _assert_hold(body: dict, label: str) -> None:
    if (body.get("response") != moderation.HOLD_LINE or body.get("held") is not True
            or body.get("ai") is not False):
        raise ProbeError(f"{label}: the shared hold line was not returned")


def _assert_quiet(body: dict, label: str) -> None:
    if (body.get("response") != guard.QUIET_RESPONSE or body.get("ai") is not False
            or body.get("held") not in (None, False)):
        raise ProbeError(f"{label}: the quiet line was not returned")


def _assert_product_hold(status: int, body: dict, line: str, label: str) -> None:
    if status != 422 or body.get("error") != line or body.get("held") is not True:
        raise ProbeError(f"{label}: its hold line was not returned")


def _require_acknowledgement(origin: str, key: str, timeout: float, notice: dict) -> None:
    """The anonymous preflight cannot see this key. Do not accept for it."""
    status, body = _request(origin, "GET", "/participation", None, timeout, "participation", key)
    _expect(200, status, "participation")
    if body.get("revision") != notice["revision"] or body.get("accepted") is not True:
        raise ProbeError(
            "the check key has not acknowledged the current notice. "
            "Follow section 3a step 7: open this key's invite URL and acknowledge the notice. "
            "The probe does not accept it."
        )


def _success(origin: str, key: str, timeout: float, place: dict, db: Path) -> dict:
    name = place["name"]
    status, arrived = _request(
        origin, "POST", "/position", {"node": name, "depth": 1}, timeout, "position", key,
    )
    _expect(200, status, "position")
    if arrived.get("saved") is not True:
        raise ProbeError("position: could not arrive at the place")
    before = _ids(db, key)
    speak = {"message": SHARED_LINE, "node_name": name}
    _, body = _voice(origin, key, timeout, "/speak", speak, "speak")
    _assert_live(body, "speak")
    before = _assert_dispatch(db, before, Counter({"moderation": 1, "node": 1}), key)
    agent = {"message": SHARED_LINE, "node_name": name, "agent_name": AGENT_NAME}
    _, body = _voice(origin, key, timeout, "/agent/voice", agent, "agent voice")
    _assert_live(body, "agent voice")
    before = _assert_dispatch(db, before, Counter({"moderation": 1, "inhabitant": 1}), key)
    # One id for this submission. A retry of this same commit would send it
    # again. The next invocation of the probe generates another.
    act_id = "probe-act-" + secrets.token_hex(8)
    status, body = _request(
        origin, "POST", "/interventions/commit",
        {"node": name, "version": 3, "request_id": act_id, "intention": INTENTION},
        timeout, "intention", key,
    )
    _expect(200, status, "intention")
    if (body.get("accepted") is not True or type(body.get("id")) is not str or not body["id"]
            or "ai" in body):
        raise ProbeError("intention: the accepted receipt was not returned")
    _assert_dispatch(db, before, Counter({"intent": 1}), key)
    return {"case": "success", "settled": {"moderation": 2, "node": 1, "inhabitant": 1, "intent": 1}}


def _hold(origin: str, key: str, timeout: float, place: dict, db: Path,
          reservations: str) -> dict:
    name = place["name"]
    before = _ids(db, key)
    _, body = _voice(origin, key, timeout, "/speak",
                     {"message": SHARED_LINE, "node_name": name}, "speak")
    _assert_hold(body, "speak")
    _, body = _voice(origin, key, timeout, "/agent/voice",
                     {"message": SHARED_LINE, "node_name": name, "agent_name": AGENT_NAME},
                     "agent voice")
    _assert_hold(body, "agent voice")
    status, body = _request(
        origin, "POST", "/ideas/submit",
        {"title": "A count of lights", "description": SHARED_LINE,
         "request_id": "probe-idea01", "public_credit": False},
        timeout, "ideas", key,
    )
    _assert_product_hold(status, body, moderation.IDEAS_HOLD, "ideas")
    status, body = _request(
        origin, "POST", "/profile/save",
        {"bio": SHARED_LINE, "goals": "Watch the lights.", "published": True},
        timeout, "profile", key,
    )
    _assert_product_hold(status, body, moderation.PROFILE_HOLD, "profile")
    if reservations == "none":
        if _new_rows(db, before, key):
            raise ProbeError("a reservation was written during a kill-switch hold")
    else:
        _assert_hold_ledger(db, before, key)
    summary = {"case": "hold", "speak": "held", "agent_voice": "held", "ideas": "held", "profile": "held"}
    if reservations == "none":
        summary["reservations"] = "none"
    return summary


def _quiet(origin: str, key: str, timeout: float, place: dict, db: Path) -> dict:
    name = place["name"]
    before = _ids(db, key)
    _, body = _voice(origin, key, timeout, "/speak",
                     {"message": SHARED_LINE, "node_name": name}, "speak")
    _assert_quiet(body, "speak")
    before = _assert_dispatch(db, before, Counter({"moderation": 1}), key)
    _, body = _voice(origin, key, timeout, "/agent/voice",
                     {"message": SHARED_LINE, "node_name": name, "agent_name": AGENT_NAME},
                     "agent voice")
    _assert_quiet(body, "agent voice")
    _assert_dispatch(db, before, Counter({"moderation": 1}), key)
    return {"case": "quiet", "moderation_settled": 2, "voice_reservations": 0}


def _identity(origin: str, key: str, timeout: float, place: dict, db: Path | None) -> dict:
    name = place["name"]
    before = _ids(db, key)
    _, body = _voice(origin, key, timeout, "/speak",
                     {"message": IDENTITY_LINE, "node_name": name}, "speak")
    if (body.get("ai") is not False or body.get("held") not in (None, False)
            or body.get("response") != honesty.place_answer(place["level"])):
        raise ProbeError("speak: the authored honesty answer was not returned")
    _, body = _voice(origin, key, timeout, "/agent/voice",
                     {"message": IDENTITY_LINE, "node_name": name, "agent_name": AGENT_NAME},
                     "agent voice")
    if (body.get("ai") is not False or body.get("held") not in (None, False)
            or body.get("response") != honesty.agent_answer(body.get("persona") if isinstance(body.get("persona"), str) else None)):
        raise ProbeError("agent voice: the authored honesty answer was not returned")
    if db is not None and _new_rows(db, before, key):
        raise ProbeError("a reservation was written for an authored honesty answer")
    return {"case": "identity", "ai": False}


def run(args) -> dict:
    origin = _origin(args.url)
    if args.timeout <= 0:
        raise ProbeError("the timeout must be positive")
    _, notice = _request(origin, "GET", "/participation", None, args.timeout, "participation")
    if notice.get("temporary") is not True:
        raise ProbeError("refusing a world that is not declared temporary")
    if notice.get("ready") is not True or type(notice.get("revision")) is not str or not notice["revision"]:
        raise ProbeError("the participation notice is not ready")
    if args.case in {"success", "hold", "quiet"} and args.db is None:
        raise ProbeError("this case needs --db so the ledger can be checked")
    if args.reservations == "none" and args.case != "hold":
        raise ProbeError("--reservations none is only the kill-switch hold")
    key = _load_key(args)
    _require_acknowledgement(origin, key, args.timeout, notice)
    place = _discover(origin, key, args.timeout)
    db = None if args.db is None else Path(args.db)
    if db is not None:
        _ledger(db, key)
        _prove_served_database(origin, key, args.timeout, place, db)
    if args.case == "success":
        summary = _success(origin, key, args.timeout, place, db)
    elif args.case == "hold":
        summary = _hold(origin, key, args.timeout, place, db, args.reservations)
    elif args.case == "quiet":
        summary = _quiet(origin, key, args.timeout, place, db)
    else:
        summary = _identity(origin, key, args.timeout, place, db)
    print(json.dumps(summary, sort_keys=True))
    return summary


class _QuietParser(argparse.ArgumentParser):
    """Argparse errors name the rejected tokens. A check key must not be one of them."""

    def error(self, _message: str) -> None:
        print(
            "live-route probe: the command was not recognized. "
            "Pass the check key with --key-file or ENFOLDED_LIVE_ROUTE_KEY.",
            file=sys.stderr,
        )
        raise SystemExit(2)


def main(argv: list[str] | None = None) -> None:
    parser = _QuietParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--url", required=True)
    parser.add_argument("--case", required=True, choices=("success", "hold", "quiet", "identity"))
    parser.add_argument("--key-file", default=None)
    parser.add_argument("--db", default=None)
    parser.add_argument(
        "--reservations", choices=("checked", "none"), default="checked",
        help="checked applies the case's ledger rules; none is the kill-switch hold",
    )
    parser.add_argument("--timeout", type=float, default=30)
    try:
        run(parser.parse_args(argv))
    except ProbeError as exc:
        print(f"live-route probe: {exc}", file=sys.stderr)
        raise SystemExit(1) from None


if __name__ == "__main__":
    main()
