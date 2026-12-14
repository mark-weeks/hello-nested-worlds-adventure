"""Generated images under a model policy: one priced, stored picture per call."""
from __future__ import annotations

import base64
import io
import json
import sqlite3

import pytest

import persistence
import server.handlers
from consciousness import model_dispatch, model_policy, openai_images, runtime
from consciousness.openai_compat_provider import API_KEY_ENV, BASE_URL_ENV, ProviderHTTPError
from main import main
from server import scene_image_api

_ENDPOINT = "https://api.fixture.invalid/v1/images/generations"
_MODEL = "fixture-image-model"
_ROUTE = {
    "enabled": True, "adapter": "openai_images", "endpoint": _ENDPOINT,
    "model": _MODEL, "resolved_models": [_MODEL],
    "size": "1536x1024", "quality": "low",
    "max_input_tokens": 2000, "max_output_tokens": 1000, "timeout_seconds": "90",
    "prices": {"text_input_per_million_usd": "5", "image_output_per_million_usd": "30"},
    "daily_calls": 2, "participant_daily_calls": 1,
    "data_use_note": "Synthetic fixture terms.",
    "approval_reference": "Test fixture, not an approval.",
}
# 2000 * 5 + 1000 * 30 microUSD: the most one picture can cost under the route.
_RESERVED = 40_000
_USAGE = {"input_tokens": 120, "output_tokens": 700, "total_tokens": 820,
          "input_tokens_details": {"text_tokens": 120, "image_tokens": 0}}
_PRICED = 120 * 5 + 700 * 30
_JPEG = b"\xff\xd8\xff\xe0" + b"fixture-picture"
_QUIET = {"url": None, "images": False, "error": server.handlers._IMAGE_QUIET_LINE}


def _document(images=_ROUTE, *, limits=("1.00", "0.50")):
    routes = {task: {"enabled": False} for task in runtime.TASKS}
    routes["images"] = dict(images)
    document = {"schema_version": 1, "policy_id": "image-fixture", "currency": "USD",
                "reset": "UTC", "routes": routes}
    if limits:
        document["limits"] = {"global_daily_usd": limits[0], "participant_daily_usd": limits[1]}
        document["ledger_retention_days"] = 35
    return document


def _write(tmp_path, document):
    path = tmp_path / "policy.json"
    path.write_text(json.dumps(document))
    return path


def _reply(picture=_JPEG, usage=_USAGE, model=_MODEL) -> bytes:
    return json.dumps({"created": 1, "model": model, "usage": usage,
                       "data": [{"b64_json": base64.b64encode(picture).decode()}]}).encode()


@pytest.fixture(autouse=True)
def _fresh_policy():
    model_policy.reset_for_tests()
    model_dispatch.reset_for_tests()
    yield
    model_policy.reset_for_tests()
    model_dispatch.reset_for_tests()


@pytest.fixture
def provider(monkeypatch):
    """Stand in for the image provider; record each request that leaves."""
    sent = []

    def transport(request, max_bytes=None):
        sent.append((request, max_bytes))
        answer = transport.reply
        if isinstance(answer, Exception):
            raise answer
        # Each picture differs, as a provider's would.
        return 200, (), answer if answer is not None else _reply(_JPEG + bytes([len(sent)]))

    transport.reply = None
    monkeypatch.setattr(openai_images, "urllib_transport", transport)
    transport.sent = sent
    return transport


def _activate(tmp_path, monkeypatch, document=None, *, key="fixture-image-key",
              base="https://api.fixture.invalid/v1"):
    monkeypatch.setenv(model_policy.POLICY_ENV, str(_write(tmp_path, document or _document())))
    monkeypatch.setenv("NESTED_WORLDS_DISABLE_AI", "1")
    monkeypatch.delenv("NESTED_WORLDS_DISABLE_IMAGES", raising=False)
    for name in ("NESTED_WORLDS_IMAGE_DAILY_CALLS", "NESTED_WORLDS_FAL_DAILY_CALLS",
                 "NESTED_WORLDS_IMAGE_DAILY_CALLS_PER_USER",
                 "NESTED_WORLDS_FAL_DAILY_CALLS_PER_USER"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv(BASE_URL_ENV, base)
    if key:
        monkeypatch.setenv(API_KEY_ENV, key)
    else:
        monkeypatch.delenv(API_KEY_ENV, raising=False)
    return model_policy.initialize()


def _places():
    from multiverse import store
    root = store.world_tree(382, 6)
    return [root.name, *(child.name for child in root.children)]


def _ledger():
    """Every image reservation as (status, accounted microUSD, usage JSON)."""
    conn = sqlite3.connect(persistence._DB_PATH)
    try:
        return conn.execute("""SELECT status,accounted_microusd,usage_json FROM
            model_spend_reservations WHERE task='images' ORDER BY rowid""").fetchall()
    except sqlite3.OperationalError:
        return []
    finally:
        conn.close()


# ── The policy file ──

def test_an_image_route_is_read_with_its_bounds_and_reported(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv(BASE_URL_ENV, "https://api.fixture.invalid/v1")
    checked = model_policy.check_file(_write(tmp_path, _document()))
    assert checked.enabled_routes == ()
    route = checked.images
    assert (route.daily_calls, route.participant_daily_calls) == (2, 1)
    assert (route.model, route.size, route.quality) == (_MODEL, "1536x1024", "low")
    assert model_policy.reserve_image_microusd(route) == _RESERVED
    main(["model-policy", "--check", "--policy", str(tmp_path / "policy.json")])
    summary = json.loads(capsys.readouterr().out)["configuration"]
    assert summary["images"] == {"daily_calls": 2, "participant_daily_calls": 1,
                                 "size": "1536x1024", "quality": "low"}
    assert {"task": "images", "full_context_reservation_microusd": _RESERVED,
            "participant_reservations": 12, "global_reservations": 25} in summary["reservations"]
    assert "fixture.invalid" not in json.dumps(summary)


@pytest.mark.parametrize("change", [
    {"adapter": "openai_compatible"}, {"adapter": "fal_fast_sdxl"},
    {"endpoint": "https://api.fixture.invalid/v1/chat/completions"},
    {"endpoint": "http://api.fixture.invalid/v1/images/generations"},
    {"endpoint": "https://api.fixture.invalid/v1/images/generations?x=1"},
    {"model": ""}, {"resolved_models": []}, {"resolved_models": _MODEL},
    {"resolved_models": [_MODEL, _MODEL]},
    {"size": "auto"}, {"size": "4096x4096"}, {"quality": "auto"}, {"quality": "ultra"},
    {"max_input_tokens": 0}, {"max_output_tokens": "1000"}, {"max_output_tokens": True},
    {"timeout_seconds": "0"}, {"timeout_seconds": "3601"},
    {"prices": {"text_input_per_million_usd": "5"}},
    {"prices": {"text_input_per_million_usd": "5", "image_output_per_million_usd": "0"}},
    {"prices": {"text_input_per_million_usd": 5, "image_output_per_million_usd": 30.5}},
    {"daily_calls": 0}, {"daily_calls": True}, {"daily_calls": "2"},
    {"daily_calls": 100_001, "participant_daily_calls": 1},
    {"participant_daily_calls": 3},
    {"approval_reference": "<OWNER: approve image spend>"},
    {"data_use_note": ""},
    {"style": "extra"},
])
def test_a_malformed_image_route_is_refused(tmp_path, change):
    with pytest.raises(model_policy.ModelPolicyError):
        model_policy.check_file(_write(tmp_path, _document({**_ROUTE, **change})))


def test_a_route_missing_a_field_is_refused(tmp_path):
    for key in _ROUTE:
        if key == "enabled":
            continue
        route = {k: v for k, v in _ROUTE.items() if k != key}
        with pytest.raises(model_policy.ModelPolicyError):
            model_policy.check_file(_write(tmp_path, _document(route)))


def test_an_image_route_needs_the_spend_limits(tmp_path):
    with pytest.raises(model_policy.ModelPolicyError):
        model_policy.check_file(_write(tmp_path, _document(limits=None)))


def test_startup_refuses_an_endpoint_that_is_not_the_configured_base(tmp_path, monkeypatch):
    with pytest.raises(model_policy.ModelPolicyError):
        _activate(tmp_path, monkeypatch, base="https://other.fixture.invalid/v1")


# ── One picture ──

def test_a_permitted_image_is_one_priced_post_and_a_stored_picture(http, tmp_path, monkeypatch,
                                                                    provider):
    _activate(tmp_path, monkeypatch)
    place = _places()[0]
    status, body, _headers = http("/image", body={"node_name": place})
    assert status == 200 and set(body) == {"url"}
    url = body["url"]
    assert url.startswith("/media/generated/") and url.endswith(".jpg")
    assert len(provider.sent) == 1
    request, max_bytes = provider.sent[0]
    assert (request.method, request.url, request.timeout) == ("POST", _ENDPOINT, 90.0)
    assert dict(request.headers)["Authorization"] == "Bearer fixture-image-key"
    assert max_bytes == openai_images.MAX_REPLY_BYTES
    sent = json.loads(request.body)
    assert set(sent) == {"model", "prompt", "n", "size", "quality", "output_format",
                         "output_compression"}
    assert (sent["model"], sent["n"], sent["size"], sent["quality"], sent["output_format"]) == (
        _MODEL, 1, "1536x1024", "low", "jpeg")
    assert len(sent["prompt"]) > 40
    # The picture is on this server's disk and the call is settled at its usage.
    assert scene_image_api.stored(url)
    assert (tmp_path / "scene-images" / url.rsplit("/", 1)[1]).read_bytes().startswith(_JPEG)
    assert _ledger() == [("settled", _PRICED, '{"input_tokens":120,"output_tokens":700}')]
    # The same place is then served from the cache without another call.
    assert http("/image", body={"node_name": place})[1] == {"url": url}
    assert len(provider.sent) == 1
    assert model_dispatch.operator_status()["routes"]["images"] == "enabled"


def test_a_stored_picture_is_served_and_no_other_name_is(http, tmp_path, monkeypatch, provider):
    _activate(tmp_path, monkeypatch)
    url = http("/image", body={"node_name": _places()[0]})[1]["url"]

    class _Reply:
        def __init__(self):
            self.wfile, self.headers, self.status = io.BytesIO(), {}, None

        def send_response(self, status):
            self.status = status

        def send_header(self, name, value):
            self.headers[name] = value

        def _send_security_headers(self):
            self.headers["secured"] = "yes"

        def end_headers(self):
            pass

        def _send_error(self, _message, status=400):
            self.status = status

    reply = _Reply()
    assert scene_image_api.handle(reply, url) is True
    assert reply.status == 200 and reply.wfile.getvalue().startswith(_JPEG)
    assert reply.headers["Content-Type"] == "image/jpeg" and reply.headers["secured"] == "yes"
    assert "immutable" in reply.headers["Cache-Control"]
    name = url.rsplit("/", 1)[1]
    (tmp_path / "scene-images" / "secret.txt").write_text("not a picture")
    for other in ("secret.txt", "../worlds.db", name + ".part", name.upper(), "0" * 40 + ".jpg", ""):
        missing = _Reply()
        assert scene_image_api.handle(missing, "/media/generated/" + other) is True
        assert missing.status == 404 and missing.wfile.getvalue() == b""
    assert scene_image_api.handle(_Reply(), "/media/other.png") is False
    # Over HTTP an absent name is a clean 404, with or without a key.
    assert http("/media/generated/" + "0" * 40 + ".jpg", "")[0] == 404


def test_a_picture_whose_file_is_gone_is_made_again(http, tmp_path, monkeypatch, provider):
    _activate(tmp_path, monkeypatch, _document({**_ROUTE, "participant_daily_calls": 2}))
    place = _places()[0]
    first = http("/image", body={"node_name": place})[1]["url"]
    (tmp_path / "scene-images" / first.rsplit("/", 1)[1]).unlink()
    second = http("/image", body={"node_name": place})[1]["url"]
    assert second != first and scene_image_api.stored(second)
    assert len(provider.sent) == 2


def test_an_address_from_another_transport_is_never_served_from_the_cache(http, tmp_path,
                                                                         monkeypatch, provider):
    _activate(tmp_path, monkeypatch)
    monkeypatch.setattr(persistence, "get_cached_image",
                        lambda *_a: "https://elsewhere.invalid/old.jpg")
    url = http("/image", body={"node_name": _places()[0]})[1]["url"]
    assert url.startswith("/media/generated/")


# ── Bounds ──

def test_the_policy_ceilings_bound_calls_below_the_default_caps(http, accounts, tmp_path,
                                                               monkeypatch, provider):
    _activate(tmp_path, monkeypatch)
    first, second, third = _places()[:3]
    assert http("/image", body={"node_name": first})[1]["url"]
    # One call per participant a day: the same player's next place is quiet.
    assert http("/image", body={"node_name": second})[1] == _QUIET
    # Another player still has theirs, and that spends the daily total of two.
    assert http("/image", accounts[1], body={"node_name": second})[1]["url"]
    assert len(provider.sent) == 2
    monkeypatch.setenv("NESTED_WORLDS_IMAGE_DAILY_CALLS_PER_USER", "50")
    monkeypatch.setenv("NESTED_WORLDS_IMAGE_DAILY_CALLS", "500")
    assert http("/image", accounts[1], body={"node_name": third})[1] == _QUIET
    assert len(provider.sent) == 2


def test_an_environment_cap_below_the_ceiling_still_wins(http, tmp_path, monkeypatch, provider):
    _activate(tmp_path, monkeypatch)
    monkeypatch.setenv("NESTED_WORLDS_IMAGE_DAILY_CALLS", "0")
    assert http("/image", body={"node_name": _places()[0]})[1] == _QUIET
    assert provider.sent == []


def test_the_spend_limit_refuses_a_picture_it_cannot_reserve(http, tmp_path, monkeypatch, provider):
    # A participant limit below one reservation: nothing can be reserved or sent.
    _activate(tmp_path, monkeypatch, _document(limits=("1.00", "0.03")))
    assert http("/image", body={"node_name": _places()[0]})[1] == _QUIET
    assert provider.sent == [] and _ledger() == []


def test_a_full_picture_store_refuses_before_a_call_is_paid_for(http, tmp_path, monkeypatch,
                                                              provider):
    _activate(tmp_path, monkeypatch, _document({**_ROUTE, "participant_daily_calls": 2}))
    monkeypatch.setattr(scene_image_api, "STORE_LIMIT_BYTES", scene_image_api.MAX_PICTURE_BYTES - 1)
    assert http("/image", body={"node_name": _places()[0]})[1] == _QUIET
    assert provider.sent == [] and _ledger() == []


def test_a_prompt_past_the_input_bound_is_refused_unsent(tmp_path, monkeypatch, provider, accounts):
    _activate(tmp_path, monkeypatch, _document({**_ROUTE, "max_input_tokens": 8}))
    with pytest.raises(Exception):
        model_dispatch.execute_image(user_key=accounts[0], prompt="a prompt longer than eight bytes")
    assert provider.sent == [] and _ledger() == []


# ── Switches and identity ──

def test_the_kill_switch_denies_after_activation_and_cannot_be_lifted_by_a_key(
        http, tmp_path, monkeypatch, provider):
    _activate(tmp_path, monkeypatch)
    place = _places()[0]
    assert http("/image", body={"node_name": place})[1]["url"]
    monkeypatch.setenv("NESTED_WORLDS_DISABLE_IMAGES", "1")
    monkeypatch.setattr(persistence, "get_cached_image",
                        lambda *_a: pytest.fail("the cache was read while images are off"))
    assert http("/image", body={"node_name": place})[1] == _QUIET
    assert model_dispatch.operator_status()["routes"]["images"] == "disabled"
    assert len(provider.sent) == 1


def test_a_policy_without_an_image_route_stays_closed_whatever_the_key(http, tmp_path,
                                                                     monkeypatch, provider):
    _activate(tmp_path, monkeypatch, _document({"enabled": False}))
    monkeypatch.setenv("FAL_KEY", "a-legacy-key")
    assert http("/image", body={"node_name": _places()[0]})[1] == _QUIET
    assert provider.sent == []


def test_no_provider_key_is_the_quiet_line_and_charges_nothing(http, tmp_path, monkeypatch, provider):
    _activate(tmp_path, monkeypatch, key="")
    assert http("/image", body={"node_name": _places()[0]})[1] == _QUIET
    assert provider.sent == [] and _ledger() == []
    # No call was counted against the one a day: with a key the picture comes.
    monkeypatch.setenv(API_KEY_ENV, "added-later")
    assert http("/image", body={"node_name": _places()[0]})[1]["url"]
    assert len(provider.sent) == 1


def test_a_credential_that_is_no_live_participant_reaches_no_provider(http, tmp_path,
                                                                    monkeypatch, provider):
    _activate(tmp_path, monkeypatch)
    place = _places()[0]
    # Seen first by a real participant, so the place has a cached picture.
    assert http("/image", body={"node_name": place})[1]["url"]
    for key in ("", "nw_" + "z" * 32):
        for name in (place, _places()[1]):
            status, body, _headers = http("/image", key, body={"node_name": name})
            assert status != 200 or body == _QUIET
    assert len(provider.sent) == 1


def test_the_handler_holds_an_unenrolled_credential_where_the_gate_is_open(tmp_path, monkeypatch,
                                                                         provider):
    _activate(tmp_path, monkeypatch)
    sent = []
    handler = object.__new__(server.handlers.Handler)
    handler._send_json = lambda body, *a, **k: sent.append(body)
    handler._send_error = lambda *a, **k: pytest.fail("the request was read before identity")
    monkeypatch.setattr(persistence, "get_cached_image",
                        lambda *_a: pytest.fail("the cache was read before identity"))
    handler._do_image({"node_name": _places()[0]}, user_key="nw_" + "z" * 32)
    handler._do_image({"node_name": _places()[0]}, user_key="")
    assert sent == [_QUIET, _QUIET] and provider.sent == []


def test_a_replaced_key_opens_no_fresh_allowance(http, accounts, tmp_path, monkeypatch, provider):
    from persistence import participants
    _activate(tmp_path, monkeypatch)
    first, second = _places()[:2]
    assert http("/image", body={"node_name": first})[1]["url"]
    replacement = "nw_" + "c" * 32
    participants.rotate(accounts[0], replacement)
    # The same participant, a new credential, another uncached place.
    assert http("/image", replacement, body={"node_name": second})[1] == _QUIET
    assert len(provider.sent) == 1


def test_a_dispatch_stop_holds_images_and_charges_nothing(http, tmp_path, monkeypatch, provider):
    _activate(tmp_path, monkeypatch)
    place = _places()[0]
    model_dispatch._settlement_fault.set()
    try:
        assert model_dispatch.operator_status()["stopped"] is True
        assert http("/image", body={"node_name": place})[1] == _QUIET
        assert provider.sent == []
    finally:
        model_dispatch.reset_for_tests()
    # Nothing was charged while stopped: the one call a day is still there.
    assert http("/image", body={"node_name": place})[1]["url"]
    assert len(provider.sent) == 1


# ── Replies that cannot be used ──

@pytest.mark.parametrize("reply", [
    b"not json",
    b'{"data": []}',
    b'{"data": [{"url": "https://elsewhere.invalid/a.jpg"}]}',
    b'{"data": [{"b64_json": ""}]}',
    b'{"data": [{"b64_json": "!!!not-base64!!!"}]}',
    json.dumps({"data": [{"b64_json": base64.b64encode(b"\x89PNG not a jpeg").decode()}]}).encode(),
    ProviderHTTPError(500),
    TimeoutError(),
])
def test_an_unusable_reply_is_the_quiet_line_and_keeps_the_whole_reservation(
        http, tmp_path, monkeypatch, provider, reply):
    _activate(tmp_path, monkeypatch)
    provider.reply = reply
    monkeypatch.setattr(persistence, "cache_image",
                        lambda *_a: pytest.fail("an unusable reply was stored"))
    assert http("/image", body={"node_name": _places()[0]})[1] == _QUIET
    # The call may have been billed: the reservation stays counted in full,
    # and it is not left pending for the next start to read as a crash.
    assert _ledger() == [("uncertain", _RESERVED, None)]
    assert model_dispatch.operator_status()["stopped"] is False
    assert not (tmp_path / "scene-images").exists() or not any((tmp_path / "scene-images").iterdir())


def test_a_reply_without_usage_keeps_the_whole_reservation_and_the_picture(http, tmp_path,
                                                                           monkeypatch, provider):
    _activate(tmp_path, monkeypatch)
    provider.reply = _reply(usage=None)
    assert http("/image", body={"node_name": _places()[0]})[1]["url"]
    assert _ledger() == [("uncertain", _RESERVED, None)]


@pytest.mark.parametrize("usage, model", [
    ({**_USAGE, "output_tokens": 1001}, _MODEL),
    ({**_USAGE, "input_tokens": 2001}, _MODEL),
    ({**_USAGE, "input_tokens_details": {"text_tokens": 100, "image_tokens": 20}}, _MODEL),
    ({**_USAGE, "output_tokens": -1}, _MODEL),
    ({**_USAGE, "output_tokens": 700.5}, _MODEL),
    (_USAGE, "another-image-model"),
    (_USAGE, None),
])
def test_usage_or_a_model_outside_the_route_stops_dispatch(http, accounts, tmp_path, monkeypatch,
                                                           provider, usage, model):
    _activate(tmp_path, monkeypatch)
    provider.reply = _reply(usage=usage, model=model)
    first, second = _places()[:2]
    assert http("/image", body={"node_name": first})[1] == _QUIET
    (status, accounted, _usage), = _ledger()
    assert status == "anomaly" and accounted >= _RESERVED
    assert model_dispatch.operator_status()["stopped"] is True
    # The stop is durable: a fresh process state still refuses, and sends nothing.
    model_dispatch.reset_for_tests()
    provider.reply = None
    assert http("/image", accounts[1], body={"node_name": second})[1] == _QUIET
    assert len(provider.sent) == 1


def test_the_reply_parser_reads_only_one_base64_jpeg():
    picture = openai_images.parse(_reply())
    assert picture.data == _JPEG and picture.reported_model == _MODEL
    assert picture.usage["output_tokens"] == 700
    assert "fixture-picture" not in repr(picture)


def test_the_startup_line_names_an_image_only_policy_as_configured(tmp_path):
    import server
    image_only = model_policy.check_file(_write(tmp_path, _document()))
    assert server._policy_banner(image_only) == "image route configured, text routes disabled"
    closed = model_policy.check_file(_write(tmp_path, _document({"enabled": False})))
    assert server._policy_banner(closed) == "all external routes disabled"
