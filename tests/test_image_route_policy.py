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
# A real 16x16 JPEG (a browser screenshot of a flat colour), so the structure check sees a whole file.
_JPEG = base64.b64decode(
    "/9j/4AAQSkZJRgABAQAAAQABAAD/4gHYSUNDX1BST0ZJTEUAAQEAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEA"
    "AAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAA"
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRi"
    "WFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAA"
    "ADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABi"
    "mQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKn"
    "AAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMA"
    "LgAgADIAMAAxADb/2wBDABsSFBcUERsXFhceHBsgKEIrKCUlKFE6PTBCYFVlZF9VXVtqeJmBanGQc1tdhbWGkJ6jq62r"
    "Z4C8ybqmx5moq6T/2wBDARweHigjKE4rK06kbl1upKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSk"
    "pKSkpKSkpKSkpKT/wAARCAAQABADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAT/xAAUEAEAAAAAAAAAAAAA"
    "AAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAA//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AIADhf/Z"
)


def _jpeg(mark: int = 0) -> bytes:
    """The fixture picture with a comment segment, so two pictures differ and both stay whole."""
    return _JPEG[:2] + b"\xff\xfe\x00\x03" + bytes([mark]) + _JPEG[2:]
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
        return 200, (), answer if answer is not None else _reply(_jpeg(len(sent)))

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
    assert (tmp_path / "scene-images" / url.rsplit("/", 1)[1]).read_bytes() == _jpeg(1)
    assert _ledger() == [("settled", _PRICED, '{"input_tokens":120,"output_tokens":700}')]
    # The same place is then served from the cache without another call.
    assert http("/image", body={"node_name": place})[1] == {"url": url}
    assert len(provider.sent) == 1
    assert model_dispatch.operator_status()["routes"]["images"] == "enabled"


def test_the_prompt_sent_shows_the_places_born_inside_the_one_pictured(http, tmp_path, monkeypatch,
                                                                      provider):
    from multiverse import store
    _activate(tmp_path, monkeypatch)
    root = store.world_tree(382, 2)
    assert http("/image", body={"node_name": root.name})[0] == 200
    prompt = json.loads(provider.sent[0][0].body)["prompt"]
    assert f"{len(root.children)} universes" in prompt
    for child in root.children:
        assert f"one of {child.properties['light_temper']} light" in prompt
    # The resolved node carries no children of its own: they are read from the store.
    resolved = store.resolve_node_by_name(382, root.name)
    assert resolved.children == []
    assert [c.name for c in store.children_of(382, resolved)] == [c.name for c in root.children]
    leaf = store.world_tree(382, 11)
    while leaf.children:
        leaf = leaf.children[0]
    assert store.children_of(382, store.resolve_node_by_name(382, leaf.name)) == []


@pytest.mark.parametrize("path, level, traits, expected, excluded", [
    ("114", "Galaxy", {"shape": "elliptical"},
     ("A picture of an elliptical galaxy", "featureless oval glow", "3 star systems",
      "Never show spiral arms, a pinwheel, a flat swirling disc or dark dust lanes,"),
     ("dust lanes;", "spiral arms winding")),
    ("11421", "Planet", {"sky": "milk white", "inhabited": False},
     ("luminous milk white atmosphere", "uninhabited"), ("no lights", "city lights", "sunlit")),
    ("114212", "Region", {"terrain": "petrified", "has_settlement": False},
     ("no settlement", "2 isolated openings", "an opening, dimly lit; an opening, almost dark",
      "Never show buildings, towns,"),
     ("built places", "distant structures")),
])
def test_round_four_scenes_follow_served_conditions(http, tmp_path, monkeypatch, provider,
                                                   path, level, traits, expected, excluded):
    """Exercise the three reported scenes with their real children and a fake image provider."""
    from multiverse import store
    _activate(tmp_path, monkeypatch)
    node = store.world_tree(382, len(path) + 1)
    for digit in path[1:]:
        node = node.children[int(digit) - 1]
    assert node.level == level
    assert {key: node.properties.get(key) for key in traits} == traits
    url = http("/image", body={"node_name": node.name})[1]["url"]
    prompt = json.loads(provider.sent[0][0].body)["prompt"]
    assert all(term in prompt for term in expected), prompt
    assert all(term not in prompt for term in excluded), prompt
    assert http("/image", body={"node_name": node.name})[1] == {"url": url}
    assert len(provider.sent) == 1


def test_a_child_changed_before_the_first_picture_is_drawn_as_it_is_now(http, tmp_path, monkeypatch,
                                                                       provider):
    from multiverse import store
    _activate(tmp_path, monkeypatch)
    room = store.world_tree(382, 8)
    while room.level != "Room":
        room = room.children[0]
    thing = room.children[0]
    assert thing.properties["condition"] == "damaged"
    persistence.record_substance_change(382, thing.name, "TEST", None, {},
                                        {"condition": "corrupted", "material": "cold iron"})
    assert http("/image", body={"node_name": room.name})[0] == 200
    prompt = json.loads(provider.sent[0][0].body)["prompt"]
    assert "of cold iron, warped and corrupted" in prompt
    assert "visibly cracked and damaged" not in prompt.split("Standing in the room")[1].split(";")[0]
    # The born row is untouched: only the served view carries the change.
    born = store.children_of(382, store.resolve_node_by_name(382, room.name))[0]
    assert born.properties["condition"] == "damaged"


def test_a_picture_made_from_the_earlier_wording_is_made_again(http, tmp_path, monkeypatch,
                                                               provider):
    from server import imageprompt
    _activate(tmp_path, monkeypatch)
    place = _places()[0]
    url = http("/image", body={"node_name": place})[1]["url"]
    from multiverse import store
    node = store.resolve_node_by_name(382, place)
    signature = imageprompt.style_signature(node.level, node.properties, [])
    assert persistence.get_cached_image(f"382:{place}:sensory-v3:{signature}") == url
    # A row keyed on the earlier wording is not this picture's row.
    persistence.cache_image(f"382:{place}:sensory-v2:{signature}", "/media/generated/" + "0" * 40 + ".jpg")
    assert http("/image", body={"node_name": place})[1] == {"url": url}
    assert len(provider.sent) == 1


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
    assert reply.status == 200 and reply.wfile.getvalue() == _jpeg(1)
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
    json.dumps({"data": [{"b64_json": base64.b64encode(_JPEG[:3]).decode()}]}).encode(),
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
    # Totals and breakdowns that contradict the priced counts release nothing.
    ({"input_tokens": 120, "output_tokens": 0, "total_tokens": 820,
      "output_tokens_details": {"image_tokens": 700}}, _MODEL),
    ({**_USAGE, "total_tokens": 3500}, _MODEL),
    ({**_USAGE, "total_tokens": "820"}, _MODEL),
    ({**_USAGE, "input_tokens_details": {"text_tokens": 500, "image_tokens": 0}}, _MODEL),
    ({**_USAGE, "output_tokens_details": {"image_tokens": 600, "text_tokens": 50}}, _MODEL),
    ({**_USAGE, "output_tokens_details": "700"}, _MODEL),
    ("120 in, 700 out", _MODEL),
    (_USAGE, "another-image-model"),
    (_USAGE, 7),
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


def test_a_reply_that_names_no_model_is_priced_as_the_model_requested(http, tmp_path, monkeypatch,
                                                                      provider):
    _activate(tmp_path, monkeypatch)
    reply = json.loads(_reply())
    del reply["model"]
    provider.reply = json.dumps(reply).encode()
    assert http("/image", body={"node_name": _places()[0]})[1]["url"]
    assert _ledger() == [("settled", _PRICED, '{"input_tokens":120,"output_tokens":700}')]
    route = model_policy.image_route()
    assert model_policy.image_settlement(route, _USAGE, "")[:2] == (_PRICED, False)
    assert model_dispatch.operator_status()["stopped"] is False


def test_usage_reported_beside_an_unreadable_picture_is_still_honoured(http, tmp_path, monkeypatch,
                                                                      provider):
    _activate(tmp_path, monkeypatch, _document({**_ROUTE, "participant_daily_calls": 2}))
    first, second = _places()[:2]
    # Consistent usage, no picture: nothing is released and nothing is stored.
    provider.reply = _reply(picture=b"")
    assert http("/image", body={"node_name": first})[1] == _QUIET
    assert _ledger() == [("uncertain", _RESERVED, '{"input_tokens":120,"output_tokens":700}')]
    assert model_dispatch.operator_status()["stopped"] is False
    # An overrun reported beside an empty picture is charged and stops dispatch.
    provider.reply = _reply(picture=b"", usage={"input_tokens": 120, "output_tokens": 2000})
    assert http("/image", body={"node_name": second})[1] == _QUIET
    assert _ledger()[1][:2] == ("anomaly", 120 * 5 + 2000 * 30)
    assert model_dispatch.operator_status()["stopped"] is True
    assert not any((tmp_path / "scene-images").glob("*.jpg"))


def test_a_truncated_picture_leaves_the_cache_empty_so_the_scene_can_recover(http, tmp_path,
                                                                             monkeypatch, provider):
    _activate(tmp_path, monkeypatch, _document({**_ROUTE, "participant_daily_calls": 2}))
    place = _places()[0]
    provider.reply = _reply(picture=_JPEG[:3])
    assert http("/image", body={"node_name": place})[1] == _QUIET
    provider.reply = None
    assert http("/image", body={"node_name": place})[1]["url"]


def test_a_key_is_never_sent_to_a_base_other_than_the_one_checked(http, tmp_path, monkeypatch,
                                                                  provider):
    _activate(tmp_path, monkeypatch, _document({**_ROUTE, "participant_daily_calls": 2}))
    first, second = _places()[:2]
    monkeypatch.setenv(BASE_URL_ENV, "https://other.fixture.invalid/v1")
    monkeypatch.setenv(API_KEY_ENV, "key-for-the-other-base")
    assert http("/image", body={"node_name": first})[1] == _QUIET
    assert provider.sent == [] and _ledger() == []
    # A new key beside the same base is an ordinary rotation.
    monkeypatch.setenv(BASE_URL_ENV, "https://api.fixture.invalid/v1")
    assert http("/image", body={"node_name": second})[1]["url"]
    assert dict(provider.sent[0][0].headers)["Authorization"] == "Bearer key-for-the-other-base"


def test_a_spend_refusal_uses_up_no_call_another_player_needs(http, accounts, tmp_path,
                                                              monkeypatch, provider):
    # Two calls a day; one reservation is $0.04 and a player may spend $0.05.
    _activate(tmp_path, monkeypatch,
              _document({**_ROUTE, "participant_daily_calls": 2}, limits=("1.00", "0.05")))
    first, second = _places()[:2]
    assert http("/image", body={"node_name": first})[1]["url"]
    # The same player cannot reserve a second picture: refused on money alone.
    assert http("/image", body={"node_name": second})[1] == _QUIET
    assert len(provider.sent) == 1
    # The day's second call is still there for someone else.
    assert http("/image", accounts[1], body={"node_name": second})[1]["url"]
    assert len(provider.sent) == 2


def test_a_call_refused_by_the_ceilings_leaves_no_money_counted(http, tmp_path, monkeypatch,
                                                                provider):
    _activate(tmp_path, monkeypatch)
    first, second = _places()[:2]
    assert http("/image", body={"node_name": first})[1]["url"]
    assert http("/image", body={"node_name": second})[1] == _QUIET
    assert _ledger() == [("settled", _PRICED, '{"input_tokens":120,"output_tokens":700}'),
                         ("settled", 0, None)]


def test_two_visitors_to_one_uncached_place_share_one_picture(http, accounts, tmp_path,
                                                              monkeypatch, provider):
    import threading
    _activate(tmp_path, monkeypatch)
    place = _places()[0]
    entered, release = threading.Event(), threading.Event()
    inner = openai_images.urllib_transport

    def slow(request, max_bytes=None):
        entered.set()
        assert release.wait(10)
        return inner(request, max_bytes)

    monkeypatch.setattr(openai_images, "urllib_transport", slow)
    answers = {}

    def visit(key):
        answers[key] = http("/image", key, body={"node_name": place})[1]

    one = threading.Thread(target=visit, args=(accounts[0],))
    one.start()
    assert entered.wait(10)
    two = threading.Thread(target=visit, args=(accounts[1],))
    two.start()
    two.join(0.5)  # the second visitor is waiting on the first, not paying
    assert two.is_alive() and len(provider.sent) == 0
    release.set()
    one.join(10)
    two.join(10)
    assert answers[accounts[0]] == answers[accounts[1]] and answers[accounts[0]]["url"]
    assert len(provider.sent) == 1 and len(_ledger()) == 1
    assert len(list((tmp_path / "scene-images").glob("*.jpg"))) == 1
    assert scene_image_api._making == {}


def test_visitors_waiting_on_a_failed_attempt_share_it_and_a_later_visit_retries(
        http, accounts, tmp_path, monkeypatch, provider):
    import threading
    _activate(tmp_path, monkeypatch, _document({**_ROUTE, "participant_daily_calls": 2}))
    place = _places()[0]
    entered, release = threading.Event(), threading.Event()
    inner = openai_images.urllib_transport

    def slow(request, max_bytes=None):
        entered.set()
        assert release.wait(10)
        return inner(request, max_bytes)

    monkeypatch.setattr(openai_images, "urllib_transport", slow)
    provider.reply = TimeoutError()
    answers = {}

    def visit(key):
        answers[key] = http("/image", key, body={"node_name": place})[1]

    one = threading.Thread(target=visit, args=(accounts[0],))
    one.start()
    assert entered.wait(10)
    two = threading.Thread(target=visit, args=(accounts[1],))
    two.start()
    two.join(0.5)
    assert two.is_alive()
    release.set()
    one.join(10)
    two.join(10)
    # One provider attempt, one reservation held, and both visitors hear the quiet line.
    assert answers == {accounts[0]: _QUIET, accounts[1]: _QUIET}
    assert len(provider.sent) == 1 and _ledger() == [("uncertain", _RESERVED, None)]
    # A later, independent visit may try again.
    provider.reply = None
    assert http("/image", accounts[1], body={"node_name": place})[1]["url"]
    assert len(provider.sent) == 2


def test_a_waiter_whose_maker_was_refused_on_its_own_budget_still_makes_the_picture(
        http, accounts, tmp_path, monkeypatch, provider):
    import threading
    from server import guard
    _activate(tmp_path, monkeypatch)
    place = _places()[0]
    entered, release = threading.Event(), threading.Event()
    real = guard.consume_image

    def refuse_first(**kwargs):
        if kwargs["user_key"] == accounts[0]:
            entered.set()
            assert release.wait(10)
            return False  # this caller's own ceiling
        return real(**kwargs)

    monkeypatch.setattr(guard, "consume_image", refuse_first)
    answers = {}

    def visit(key):
        answers[key] = http("/image", key, body={"node_name": place})[1]

    one = threading.Thread(target=visit, args=(accounts[0],))
    one.start()
    assert entered.wait(10)
    two = threading.Thread(target=visit, args=(accounts[1],))
    two.start()
    two.join(0.3)
    release.set()
    one.join(10)
    two.join(10)
    assert answers[accounts[0]] == _QUIET and answers[accounts[1]]["url"]
    assert len(provider.sent) == 1


def test_a_wait_on_the_same_picture_is_bounded(tmp_path):
    with scene_image_api.making("a-key") as first:
        assert first is not None and first.already_failed is False
        import threading
        seen = []
        waiter = threading.Thread(
            target=lambda: seen.append(scene_image_api.making("a-key", wait=0.05).__enter__()))
        waiter.start()
        waiter.join(5)
        assert seen == [None]


def test_a_stop_raised_during_admission_holds_the_call_before_it_is_sent(http, accounts, tmp_path,
                                                                         monkeypatch, provider):
    from server import guard
    _activate(tmp_path, monkeypatch)
    real = guard.consume_image

    def admit_while_another_request_stops_dispatch(**kwargs):
        admitted = real(**kwargs)
        model_dispatch._settlement_fault.set()  # what another request's overrun does
        return admitted

    monkeypatch.setattr(guard, "consume_image", admit_while_another_request_stops_dispatch)
    assert http("/image", body={"node_name": _places()[0]})[1] == _QUIET
    assert provider.sent == [] and _ledger() == [("settled", 0, None)]


def test_a_stop_latched_in_the_ledger_during_admission_holds_the_call(accounts, tmp_path,
                                                                      monkeypatch, provider):
    import sqlite3 as sql
    persistence.init_db()
    _activate(tmp_path, monkeypatch)

    def admit():
        conn = sql.connect(persistence._DB_PATH)
        with conn:
            conn.execute("""INSERT INTO model_spend_latch(singleton,latched_at,reason)
                VALUES (1,'2026-12-14T00:00:00Z','billing_anomaly')""")
        conn.close()
        return True

    with pytest.raises(model_dispatch.ModelControlStopped):
        model_dispatch.execute_image(user_key=accounts[0], prompt="a small bright room", admit=admit)
    assert provider.sent == [] and _ledger() == [("settled", 0, None)]


def test_pictures_in_flight_hold_their_room_in_the_store(tmp_path, monkeypatch):
    size = scene_image_api.MAX_PICTURE_BYTES
    monkeypatch.setattr(scene_image_api, "STORE_LIMIT_BYTES", 2 * size - 1)
    with scene_image_api.room() as first:
        with scene_image_api.room() as second:
            assert (first, second) == (True, False)
        assert scene_image_api.has_room() is False
    # Given back after a write or a failure alike.
    assert scene_image_api.has_room() is True
    with pytest.raises(RuntimeError):
        with scene_image_api.room():
            raise RuntimeError
    assert scene_image_api._held_bytes == 0


def test_a_file_that_vanishes_while_the_store_is_measured_does_not_zero_the_count(tmp_path,
                                                                                 monkeypatch):
    import os
    root = tmp_path / "scene-images"
    root.mkdir()
    (root / "kept.jpg").write_bytes(b"x" * 1000)

    class _Gone:
        def is_file(self):
            return True

        def stat(self):
            raise FileNotFoundError

    real = os.scandir
    monkeypatch.setattr(scene_image_api.os, "scandir", lambda path: [_Gone(), *real(path)])
    assert scene_image_api._used() == 1000
    monkeypatch.setattr(scene_image_api, "STORE_LIMIT_BYTES", scene_image_api.MAX_PICTURE_BYTES + 999)
    assert scene_image_api.has_room() is False


def test_the_reply_parser_reads_only_one_base64_jpeg():
    picture = openai_images.parse(_reply())
    assert picture.data == _JPEG and picture.reported_model == _MODEL
    assert picture.usage["output_tokens"] == 700
    assert "data" not in repr(picture)
    # Billing evidence is read whether or not the picture can be.
    broken = openai_images.parse(_reply(picture=_JPEG[:3]))
    assert broken.data is None and broken.usage["output_tokens"] == 700
    with pytest.raises(Exception):
        openai_images.parse(b'{"data": []}')


@pytest.mark.parametrize("data", [
    _JPEG[:3], _JPEG[:-2], _JPEG[:200], _JPEG + b"\x00", b"\xff\xd8\xff\xd9",
    b"\xff\xd8\xff\xda\x00\x02\x00\xff\xd9", b"", "text", None,
], ids=["prefix", "no-end", "cut", "trailing", "empty-file", "scan-without-frame", "none-bytes",
        "text", "none"])
def test_a_picture_that_is_not_a_whole_jpeg_is_refused(data):
    assert openai_images.complete_jpeg(data) is False
    assert openai_images.complete_jpeg(_JPEG) and openai_images.complete_jpeg(_jpeg(7))


def test_the_startup_line_names_an_image_only_policy_as_configured(tmp_path):
    import server
    image_only = model_policy.check_file(_write(tmp_path, _document()))
    assert server._policy_banner(image_only) == "image route configured, text routes disabled"
    closed = model_policy.check_file(_write(tmp_path, _document({"enabled": False})))
    assert server._policy_banner(closed) == "all external routes disabled"
