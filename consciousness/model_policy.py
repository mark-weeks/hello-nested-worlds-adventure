"""Offline declarations and immutable permissions for controlled model calls.

No destinations, dollar amounts or retention periods are approved by this module.
Configuration validity is not a remote availability, pricing or data-use check.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass, field
from decimal import Decimal, InvalidOperation, ROUND_CEILING, localcontext
import json
import math
import os
from pathlib import Path
import re
import threading
from types import MappingProxyType
from typing import Mapping
from urllib.parse import urlsplit

from consciousness import runtime

POLICY_ENV = "NESTED_WORLDS_MODEL_POLICY"
REQUIRED_ENV = "NESTED_WORLDS_REQUIRE_MODEL_POLICY"
_TASKS = (*runtime.TASKS, "images")
_MAX_INTEGER = 2**63 - 1
_MAX_FILE_BYTES = 131_072
_SAFE_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,159}")
_PRICE_KEYS = frozenset({"input_per_million_usd", "output_per_million_usd",
                         "cache_read_per_million_usd", "cache_write_per_million_usd"})
_OPTION_KEYS = frozenset({"max_tokens_param", "structured_outputs",
                          "send_store_false", "reasoning_effort"})


class ModelPolicyError(ValueError):
    def __init__(self) -> None:
        super().__init__("Model policy configuration is invalid or missing.")


class ModelPolicyDenied(runtime.VoiceBudgetLimited):
    def __init__(self) -> None:
        super().__init__("Controlled model call was refused.")


@dataclass(frozen=True)
class Route:
    task: str
    adapter: str
    endpoint: str = field(repr=False)
    model: str
    resolved_models: tuple[str, ...]
    max_input_tokens: int
    max_output_tokens: int
    timeout_seconds: Decimal
    options: Mapping[str, object]
    prices: Mapping[str, Decimal]


@dataclass(frozen=True)
class ImageRoute:
    """Permission for the one controlled image transport.

    The provider reports token usage for a picture, so each call reserves
    and settles in the same USD ledger as the text routes. The two daily
    call ceilings are a second bound; they only lower the operator's image
    caps. Size, quality and model are fixed here, not chosen per request.
    """
    adapter: str
    endpoint: str = field(repr=False)
    model: str
    resolved_models: tuple[str, ...]
    size: str
    quality: str
    max_input_tokens: int
    max_output_tokens: int
    timeout_seconds: Decimal
    prices: Mapping[str, Decimal]
    daily_calls: int
    participant_daily_calls: int


@dataclass(frozen=True)
class Policy:
    policy_id: str
    routes: Mapping[str, Route]
    global_limit_microusd: int = 0
    participant_limit_microusd: int = 0
    retention_days: int = 0
    snapshot_json: str = field(default="", repr=False)
    images: ImageRoute | None = None

    @property
    def enabled_routes(self) -> tuple[str, ...]:
        return tuple(task for task in runtime.TASKS if task in self.routes)


_snapshot: Policy | None = None
_lock = threading.RLock()


def reset_for_tests() -> None:
    """Test isolation only; serving code never reloads permission from env."""
    global _snapshot
    with _lock:
        _snapshot = None


def active() -> bool:
    return (_snapshot is not None
            or os.getenv(REQUIRED_ENV, "").strip() == "1"
            or POLICY_ENV in os.environ
            or os.getenv("NESTED_WORLDS_TEST_WORLD", "").strip().casefold()
            not in {"", "0", "false", "off", "no"})


def _keys(value: object, expected: set | frozenset) -> dict:
    if not isinstance(value, dict) or set(value) != expected:
        raise ModelPolicyError()
    return value


def _identifier(value: object) -> str:
    if not isinstance(value, str) or not _SAFE_ID.fullmatch(value):
        raise ModelPolicyError()
    return value


def _model_id(value: object) -> str:
    # The transport owns its model alphabet. Share the adapter-independent
    # structural contract rather than imposing policy-id punctuation on it.
    from consciousness.model_check import _structural
    if not isinstance(value, str) or _structural(value) is not None:
        raise ModelPolicyError()
    try:
        value.encode("utf-8")
    except UnicodeError:
        raise ModelPolicyError() from None
    return value


def safe_reported_model(value: object) -> str | None:
    """Keep bounded model metadata, never a known credential or raw payload."""
    from consciousness.model_check import _embeds_secret, _secret_values
    try:
        model = _model_id(value)
    except ModelPolicyError:
        return None
    if (_embeds_secret(model, _secret_values())
            or re.search(r"(?:^|/)(?:sk[-_]|nw_|Bearer)", model, re.IGNORECASE)):
        return None
    return model


def _reference(value: object) -> str:
    # ``<OWNER:`` is the unfilled-template marker. A note, approval, or bound
    # citation that still contains it has not been signed, so a passing check
    # would not mean what the runbook says it means.
    if (not isinstance(value, str) or not 1 <= len(value) <= 1000
            or value != value.strip() or any(ord(x) < 32 for x in value)
            or "<OWNER:" in value):
        raise ModelPolicyError()
    return value


def _integer(value: object, *, minimum: int = 1) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not minimum <= value <= _MAX_INTEGER:
        raise ModelPolicyError()
    return value


def _decimal(value: object, *, positive: bool = False) -> Decimal:
    # Strings avoid binary floats and prevent a misspelled/unknown price
    # from becoming zero. Bound length/exponent before arithmetic.
    if not isinstance(value, str) or not re.fullmatch(r"(?:0|[1-9][0-9]{0,12})(?:\.[0-9]{1,12})?", value):
        raise ModelPolicyError()
    try:
        result = Decimal(value)
    except InvalidOperation:
        raise ModelPolicyError() from None
    if not result.is_finite() or result < 0 or (positive and result == 0):
        raise ModelPolicyError()
    return result


def _dollars(value: object) -> int:
    scaled = _decimal(value) * 1_000_000
    if scaled != scaled.to_integral_value() or scaled > _MAX_INTEGER:
        raise ModelPolicyError()
    return int(scaled)


def _endpoint(value: object, suffix: str = "/chat/completions") -> str:
    if (not isinstance(value, str) or not value.isascii() or len(value) > 2000
            or any(ord(c) <= 32 or ord(c) == 127 for c in value) or "\\" in value):
        raise ModelPolicyError()
    try:
        parsed = urlsplit(value)
        port = parsed.port
        if (parsed.scheme != "https" or not parsed.hostname
                or parsed.username is not None or parsed.password is not None
                or parsed.query or parsed.fragment or "?" in value or "#" in value
                or port == 0 or not parsed.path.endswith(suffix)
                or not re.fullmatch(r"/[A-Za-z0-9/._~-]+", parsed.path)
                or any(part in {".", ".."} for part in parsed.path.split("/"))):
            raise ModelPolicyError()
    except ValueError:
        raise ModelPolicyError() from None
    return value


def _unique_pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ModelPolicyError()
        result[key] = value
    return result


# The only controlled image transport this build implements: the image
# generation endpoint of the configured OpenAI-compatible base. A policy names
# the adapter exactly; the endpoint is matched to the configured base at startup.
IMAGE_ADAPTER = "openai_images"
IMAGE_ENDPOINT_SUFFIX = "/images/generations"
IMAGE_SIZES = ("1024x1024", "1536x1024", "1024x1536")
IMAGE_QUALITIES = ("low", "medium", "high")
_IMAGE_PRICE_KEYS = frozenset({"text_input_per_million_usd", "image_output_per_million_usd"})
_MAX_IMAGE_CALLS = 100_000


def _image_route(data: object) -> ImageRoute | None:
    if isinstance(data, dict) and set(data) == {"enabled"} and data["enabled"] is False:
        return None
    data = _keys(data, {"enabled", "adapter", "endpoint", "model", "resolved_models",
                        "size", "quality", "max_input_tokens", "max_output_tokens",
                        "timeout_seconds", "prices", "daily_calls",
                        "participant_daily_calls", "data_use_note", "approval_reference"})
    if (data["enabled"] is not True or data["adapter"] != IMAGE_ADAPTER
            or data["size"] not in IMAGE_SIZES or data["quality"] not in IMAGE_QUALITIES):
        raise ModelPolicyError()
    model = _model_id(data["model"])
    resolved = data["resolved_models"]
    if not isinstance(resolved, list) or not resolved or len(resolved) > 32:
        raise ModelPolicyError()
    resolved = tuple(_model_id(x) for x in resolved)
    if len(resolved) != len(set(resolved)):
        raise ModelPolicyError()
    daily = _integer(data["daily_calls"])
    participant = _integer(data["participant_daily_calls"])
    if daily > _MAX_IMAGE_CALLS or participant > daily:
        raise ModelPolicyError()
    for key in ("data_use_note", "approval_reference"):
        _reference(data[key])
    raw_prices = _keys(data["prices"], _IMAGE_PRICE_KEYS)
    prices = MappingProxyType({key: _decimal(raw_prices[key], positive=True)
                               for key in _IMAGE_PRICE_KEYS})
    route = ImageRoute(IMAGE_ADAPTER, _endpoint(data["endpoint"], IMAGE_ENDPOINT_SUFFIX),
                       model, resolved, data["size"], data["quality"],
                       _integer(data["max_input_tokens"]), _integer(data["max_output_tokens"]),
                       _decimal(data["timeout_seconds"], positive=True), prices, daily, participant)
    if route.timeout_seconds > Decimal("3600") or reserve_image_microusd(route) < 1:
        raise ModelPolicyError()
    return route


def _route(task: str, data: object) -> Route | None:
    if isinstance(data, dict) and set(data) == {"enabled"} and data["enabled"] is False:
        return None
    data = _keys(data, {"enabled", "adapter", "endpoint", "model", "resolved_models",
                        "max_input_tokens", "input_bound_kind", "input_bound_evidence", "max_output_tokens",
                        "timeout_seconds", "options", "prices", "data_use_note",
                        "approval_reference"})
    if (data["enabled"] is not True or task == "images" or data["adapter"] != "openai_compatible"
            or data["input_bound_kind"] != "provider_context_maximum"):
        raise ModelPolicyError()
    model = _model_id(data["model"])
    resolved = data["resolved_models"]
    if not isinstance(resolved, list) or not resolved or len(resolved) > 32:
        raise ModelPolicyError()
    resolved = tuple(_model_id(x) for x in resolved)
    if len(resolved) != len(set(resolved)):
        raise ModelPolicyError()
    for key in ("input_bound_evidence", "data_use_note", "approval_reference"):
        _reference(data[key])
    options = _keys(data["options"], _OPTION_KEYS)
    if (options["max_tokens_param"] not in {"max_tokens", "max_completion_tokens"}
            or type(options["structured_outputs"]) is not bool
            or options["send_store_false"] is not True
            or options["reasoning_effort"] not in {None, "none", "minimal", "low", "medium", "high"}):
        raise ModelPolicyError()
    # Both tasks require a strict schema in their ordinary call paths.
    if task in {runtime.INTENT_TASK, runtime.MODERATION_TASK} and not options["structured_outputs"]:
        raise ModelPolicyError()
    raw_prices = _keys(data["prices"], _PRICE_KEYS)
    prices = MappingProxyType({
        key: _decimal(raw_prices[key], positive=key in {
            "input_per_million_usd", "output_per_million_usd"})
        for key in _PRICE_KEYS
    })
    route = Route(task, "openai_compatible", _endpoint(data["endpoint"]), model, resolved,
                  _integer(data["max_input_tokens"]), _integer(data["max_output_tokens"]),
                  _decimal(data["timeout_seconds"], positive=True),
                  MappingProxyType(dict(options)), prices)
    if route.timeout_seconds > Decimal("3600"):
        raise ModelPolicyError()
    reserve_microusd(route, route.max_output_tokens)
    return route


def check_file(path: str | Path) -> Policy:
    """Strict offline parse; no key access, DB, network or global permission."""
    try:
        with Path(path).open("rb") as stream:
            raw = stream.read(_MAX_FILE_BYTES + 1)
        if len(raw) > _MAX_FILE_BYTES:
            raise ModelPolicyError()
        data = json.loads(raw, object_pairs_hook=_unique_pairs,
                          parse_constant=lambda _: (_ for _ in ()).throw(ModelPolicyError()))
        if not isinstance(data, dict):
            raise ModelPolicyError()
        common = {"schema_version", "policy_id", "currency", "reset", "routes"}
        if data.keys() not in (common, common | {"limits", "ledger_retention_days"}):
            raise ModelPolicyError()
        if type(data["schema_version"]) is not int or data["schema_version"] != 1:
            raise ModelPolicyError()
        if data["currency"] != "USD" or data["reset"] != "UTC":
            raise ModelPolicyError()
        route_data = _keys(data["routes"], set(_TASKS))
        routes = {}
        for task in runtime.TASKS:
            route = _route(task, route_data[task])
            if route is not None:
                routes[task] = route
        images = _image_route(route_data["images"])
        limits = (0, 0)
        retention = 0
        if routes or images is not None or "limits" in data:
            values = _keys(data.get("limits"), {"global_daily_usd", "participant_daily_usd"})
            limits = (_dollars(values["global_daily_usd"]), _dollars(values["participant_daily_usd"]))
            retention = _integer(data.get("ledger_retention_days"), minimum=2)
            if retention > 36500:
                raise ModelPolicyError()
        from persistence.model_spend import MAX_POLICY_JSON_CHARS
        snapshot = json.dumps(data, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
        snapshot.encode("utf-8")  # Match the ledger's serialization contract offline.
        if len(snapshot) > MAX_POLICY_JSON_CHARS:
            raise ModelPolicyError()
        return Policy(_identifier(data["policy_id"]), MappingProxyType(routes), *limits,
                      retention, snapshot, images)
    except ModelPolicyError:
        raise
    except (OSError, UnicodeError, ValueError, TypeError, RecursionError, OverflowError):
        raise ModelPolicyError() from None


def validate_configuration(policy: Policy) -> None:
    """Match all enabled tasks against effective adapter/model/options offline."""
    if not policy.enabled_routes and policy.images is None:
        return
    from consciousness.openai_compat_provider import (
        OpenAICompatibleProvider, _call_timeout, _settings, chat_completions_url,
    )
    try:
        settings = _settings()
        if settings.base is None or settings.key_invalid:
            raise ModelPolicyError()
        if (policy.images is not None
                and policy.images.endpoint != image_generations_url(settings.base.url)):
            raise ModelPolicyError()
        if not policy.enabled_routes:
            return
        if settings.max_tokens_param is None or settings.reasoning_invalid:
            raise ModelPolicyError()
        options = {"max_tokens_param": settings.max_tokens_param,
                   "structured_outputs": settings.structured_outputs,
                   "send_store_false": settings.send_store_false,
                   "reasoning_effort": settings.reasoning_effort}
        for task in policy.enabled_routes:
            route = policy.routes[task]
            provider = runtime.provider_for(task)
            model = runtime.resolve_model(task, provider)
            if (type(provider) is not OpenAICompatibleProvider or model.ignored_blank
                    or model.source == runtime.SOURCE_DEFAULT or model.model != route.model
                    or route.endpoint != chat_completions_url(settings.base.url)
                    or dict(route.options) != options
                    or Decimal(str(_call_timeout(3.0 if task == runtime.MODERATION_TASK else None)))
                    > route.timeout_seconds):
                raise ModelPolicyError()
    except ModelPolicyError:
        raise
    except (Exception, SystemExit):
        raise ModelPolicyError() from None


def initialize() -> Policy | None:
    """Freeze startup permission. Runtime env changes may only deny further."""
    global _snapshot
    with _lock:
        if _snapshot is not None:
            return _snapshot
        if not active():
            return None
        path = os.getenv(POLICY_ENV, "").strip()
        if path:
            policy = check_file(path)
        elif (os.getenv("NESTED_WORLDS_DISABLE_AI", "").strip() == "1"
              and os.getenv("NESTED_WORLDS_DISABLE_IMAGES", "").strip() == "1"):
            policy = Policy("external-calls-disabled", MappingProxyType({}))
        else:
            raise ModelPolicyError()
        validate_configuration(policy)
        _snapshot = policy
        return policy


def current() -> Policy | None:
    return initialize()


def image_route() -> ImageRoute | None:
    """The frozen image permission, or None. The kill switch only denies."""
    try:
        policy = current()
    except ModelPolicyError:
        return None
    if (policy is None or policy.images is None
            or os.getenv("NESTED_WORLDS_DISABLE_IMAGES", "").strip() == "1"):
        return None
    return policy.images


def route_for(task: str, model: str, max_output_tokens: int) -> Route:
    try:
        policy = current()
        if (policy is None
                or (task != runtime.MODERATION_TASK
                    and os.getenv("NESTED_WORLDS_DISABLE_AI", "").strip() == "1")
                or (task == runtime.MODERATION_TASK
                    and os.getenv("NESTED_WORLDS_DISABLE_MODERATION", "").strip() == "1")):
            raise ModelPolicyDenied()
        route = policy.routes.get(task)
        if (route is None or route.model != model
                or isinstance(max_output_tokens, bool) or not isinstance(max_output_tokens, int)
                or not 1 <= max_output_tokens <= route.max_output_tokens):
            raise ModelPolicyDenied()
        return route
    except ModelPolicyError:
        raise ModelPolicyDenied() from None


def validate_prepared(route: Route, *, adapter: str, endpoint: str, model: str,
                      max_output_tokens: int, timeout_seconds: float,
                      options: dict) -> None:
    if (not isinstance(options, dict) or set(options) != _OPTION_KEYS
            or type(options.get("structured_outputs")) is not bool
            or options.get("send_store_false") is not True
            or route_for(route.task, model, max_output_tokens) is not route
            or adapter != route.adapter or endpoint != route.endpoint
            or dict(route.options) != options
            or isinstance(timeout_seconds, bool)
            or not isinstance(timeout_seconds, (int, float))
            or not math.isfinite(timeout_seconds) or timeout_seconds <= 0
            or Decimal(str(timeout_seconds)) > route.timeout_seconds):
        raise ModelPolicyDenied()


def _microusd(value: Decimal) -> int:
    result = int(value.to_integral_value(rounding=ROUND_CEILING))
    if not 0 <= result <= _MAX_INTEGER:
        raise ModelPolicyError()
    return result


def image_generations_url(base: str) -> str:
    return base.rstrip("/") + IMAGE_ENDPOINT_SUFFIX


def reserve_image_microusd(route: ImageRoute) -> int:
    """The most one picture can cost under the route's declared token bounds."""
    with localcontext() as context:
        context.prec = 64
        return _microusd(route.max_input_tokens * route.prices["text_input_per_million_usd"]
                         + route.max_output_tokens * route.prices["image_output_per_million_usd"])


def _token_count(value: object) -> bool:
    return type(value) is int and 0 <= value <= _MAX_INTEGER


def _usage_consistent(usage: dict, counts: dict) -> bool:
    """Whether the totals and breakdowns a reply supplies agree with the priced counts."""
    if counts["output_tokens"] < 1:
        return False  # a picture is never free of output
    total = usage.get("total_tokens")
    if total is not None and (not _token_count(total) or total != sum(counts.values())):
        return False
    for key, field_name in (("input_tokens_details", "input_tokens"),
                            ("output_tokens_details", "output_tokens")):
        details = usage.get(key)
        if details is None:
            continue
        if not isinstance(details, dict):
            return False
        parts = [details.get(part) for part in ("text_tokens", "image_tokens")]
        known = [part for part in parts if part is not None]
        if not all(_token_count(part) for part in known):
            return False
        if any(part > counts[field_name] for part in known):
            return False
        if len(known) == 2 and sum(known) != counts[field_name]:
            return False
        # The route sends text only: input counted as an image was never sent.
        if key == "input_tokens_details" and details.get("image_tokens") not in (0, None):
            return False
    return True


def image_settlement(route: ImageRoute, usage: object,
                     reported_model: object) -> tuple[int | None, bool, str | None]:
    """``(actual microUSD, anomaly, usage JSON)`` for one picture.

    Missing usage prices nothing, so the full reservation stays. Malformed or
    self-contradicting usage also keeps the full reservation and is an
    anomaly: a reservation is only reduced on evidence that agrees with
    itself. Usage past a declared bound, or a reported model the route does not
    name, is an anomaly charged at no less than the reservation. An anomaly stops
    dispatch for the operator to read.
    """
    # The provider documents the reply's model as optional. A reply that names
    # none is priced as the model requested; one that names another is not.
    anomaly = reported_model not in (None, "") and reported_model not in route.resolved_models
    if usage is None:
        return None, anomaly, None
    if not isinstance(usage, dict):
        return None, True, None
    counts = {key: usage.get(key) for key in ("input_tokens", "output_tokens")}
    if not all(_token_count(value) for value in counts.values()):
        return None, True, None
    encoded = json.dumps(counts, sort_keys=True, separators=(",", ":"))
    if not _usage_consistent(usage, counts):
        return None, True, encoded
    if (counts["input_tokens"] > route.max_input_tokens
            or counts["output_tokens"] > route.max_output_tokens):
        anomaly = True
    with localcontext() as context:
        context.prec = 64
        cost = (counts["input_tokens"] * route.prices["text_input_per_million_usd"]
                + counts["output_tokens"] * route.prices["image_output_per_million_usd"])
    try:
        return _microusd(cost), anomaly, encoded
    except ModelPolicyError:
        return None, True, encoded


def reserve_microusd(route: Route, max_output_tokens: int) -> int:
    worst_input = max(route.prices[k] for k in _PRICE_KEYS if k != "output_per_million_usd")
    # USD per million tokens equals microUSD per token.
    with localcontext() as context:
        context.prec = 64
        return _microusd(route.max_input_tokens * worst_input
                         + max_output_tokens * route.prices["output_per_million_usd"])


def settlement(route: Route, result: runtime.Completion,
               max_output_tokens: int) -> tuple[int | None, bool, str | None]:
    unpriceable = result.resolved_model not in route.resolved_models or result.provider != route.adapter
    anomaly = unpriceable
    evidence = result.billing_evidence
    if evidence is not None:
        if type(evidence.consistent) is not bool or not evidence.consistent:
            anomaly = True
            unpriceable = True
        for observed, limit in ((evidence.prompt_tokens, route.max_input_tokens),
                                (evidence.output_tokens_lower_bound, max_output_tokens),
                                (evidence.total_tokens, route.max_input_tokens + max_output_tokens)):
            if observed is not None and (type(observed) is not int or observed < 0
                                         or observed > limit):
                anomaly = True
                if type(observed) is not int or observed < 0:
                    unpriceable = True
    usage = result.usage
    if usage is None:
        return None, anomaly, None
    counts = asdict(usage)
    encoded = json.dumps(counts, sort_keys=True, separators=(",", ":"))
    for value in counts.values():
        if value is not None and (type(value) is not int or value < 0 or value > _MAX_INTEGER):
            return None, True, None
    known_inputs = sum(v for k, v in counts.items() if k != "output_tokens" and v is not None)
    if known_inputs > route.max_input_tokens or (usage.output_tokens or 0) > max_output_tokens:
        anomaly = True
    if unpriceable or any(counts[k] is None for k in ("input_tokens", "output_tokens", "cache_read_tokens")):
        return None, anomaly, encoded
    with localcontext() as context:
        context.prec = 64
        if usage.cache_write_tokens is None:
            # A missing write split can be included in ordinary prompt tokens by
            # this dialect. Charge every reported input at its highest rate.
            worst = max(route.prices[k] for k in _PRICE_KEYS if k != "output_per_million_usd")
            cost = known_inputs * worst + usage.output_tokens * route.prices["output_per_million_usd"]
        else:
            cost = (usage.input_tokens * route.prices["input_per_million_usd"]
                    + usage.cache_read_tokens * route.prices["cache_read_per_million_usd"]
                    + usage.cache_write_tokens * route.prices["cache_write_per_million_usd"]
                    + usage.output_tokens * route.prices["output_per_million_usd"])
    try:
        return _microusd(cost), anomaly, encoded
    except ModelPolicyError:
        return None, True, encoded


def reservations(policy: Policy) -> list[dict]:
    """Per enabled route: the full-context reservation, and how many fit.

    The reservation is ``reserve_microusd`` at the route's maximum output.
    Dispatch reserves the per-call output bound, which is no larger, so these
    counts are a floor: at least this many calls fit, and a shorter call can
    fit more. A remainder smaller than one reservation does not count: admission
    refuses once less than one reservation of a ceiling remains. Counts are
    integer microUSD. The rows name the task only — no endpoint, model id,
    price or approval text — so the CLI summary can carry them.
    """
    rows = []
    for task in policy.enabled_routes:
        route = policy.routes[task]
        amount = reserve_microusd(route, route.max_output_tokens)
        if amount < 1:
            raise ModelPolicyError()
        rows.append({
            "task": task,
            "full_context_reservation_microusd": amount,
            "participant_reservations": policy.participant_limit_microusd // amount,
            "global_reservations": policy.global_limit_microusd // amount,
        })
    if policy.images is not None:
        amount = reserve_image_microusd(policy.images)
        rows.append({
            "task": "images",
            "full_context_reservation_microusd": amount,
            "participant_reservations": policy.participant_limit_microusd // amount,
            "global_reservations": policy.global_limit_microusd // amount,
        })
    return rows


def summary(policy: Policy) -> dict:
    """Safe CLI summary: no paths, endpoints, model strings or approval text."""
    return {"policy_id": policy.policy_id, "enabled_routes": list(policy.enabled_routes),
            "currency": "USD", "reset": "UTC",
            "global_limit_microusd": policy.global_limit_microusd,
            "participant_limit_microusd": policy.participant_limit_microusd,
            "ledger_retention_days": policy.retention_days,
            "reservations": reservations(policy),
            "images": ({"daily_calls": policy.images.daily_calls,
                        "participant_daily_calls": policy.images.participant_daily_calls,
                        "size": policy.images.size, "quality": policy.images.quality}
                       if policy.images is not None else None),
            "verification": "Configuration valid; remote availability and terms not verified."}
