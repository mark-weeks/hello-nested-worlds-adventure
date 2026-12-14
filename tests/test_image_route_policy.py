"""Generated images under a model policy: the image route and its call ceilings."""
from __future__ import annotations

import io
import json

import pytest

import persistence
import server.handlers
from consciousness import model_dispatch, model_policy, runtime
from main import main

_ROUTE = {
    "enabled": True, "adapter": "fal_fast_sdxl",
    "endpoint": "https://fal.run/fal-ai/fast-sdxl",
    "daily_calls": 2, "participant_daily_calls": 1,
    "data_use_note": "Synthetic fixture terms.",
    "approval_reference": "Test fixture, not an approval.",
}


def _document(images=_ROUTE):
    routes = {task: {"enabled": False} for task in runtime.TASKS}
    routes["images"] = dict(images)
    return {"schema_version": 1, "policy_id": "image-fixture", "currency": "USD",
            "reset": "UTC", "routes": routes}


def _write(tmp_path, document):
    path = tmp_path / "policy.json"
    path.write_text(json.dumps(document))
    return path


@pytest.fixture(autouse=True)
def _fresh_policy():
    model_policy.reset_for_tests()
    yield
    model_policy.reset_for_tests()


@pytest.fixture
def provider(monkeypatch):
    """Stand in for the image provider; record each request that leaves."""
    sent = []

    class _Opener:
        def open(self, request, timeout=None):
            sent.append(request)
            return io.BytesIO(json.dumps(
                {"images": [{"url": f"https://fal.media/files/{len(sent)}.jpg"}]}).encode())

    monkeypatch.setattr(server.handlers, "_direct_opener", _Opener)
    return sent


def _activate(tmp_path, monkeypatch, document=None, *, key="fixture-image-key"):
    monkeypatch.setenv(model_policy.POLICY_ENV, str(_write(tmp_path, document or _document())))
    monkeypatch.setenv("NESTED_WORLDS_DISABLE_AI", "1")
    monkeypatch.delenv("NESTED_WORLDS_DISABLE_IMAGES", raising=False)
    for name in ("NESTED_WORLDS_IMAGE_DAILY_CALLS", "NESTED_WORLDS_FAL_DAILY_CALLS",
                 "NESTED_WORLDS_IMAGE_DAILY_CALLS_PER_USER",
                 "NESTED_WORLDS_FAL_DAILY_CALLS_PER_USER"):
        monkeypatch.delenv(name, raising=False)
    if key:
        monkeypatch.setenv("FAL_KEY", key)
    else:
        monkeypatch.delenv("FAL_KEY", raising=False)
    return model_policy.initialize()


def _places():
    from multiverse import store
    root = store.world_tree(382, 6)
    return [root.name, *(child.name for child in root.children)]


def test_an_image_route_is_read_with_its_ceilings_and_reported(tmp_path, capsys):
    checked = model_policy.check_file(_write(tmp_path, _document()))
    assert checked.enabled_routes == ()
    assert (checked.images.daily_calls, checked.images.participant_daily_calls) == (2, 1)
    main(["model-policy", "--check", "--policy", str(tmp_path / "policy.json")])
    summary = json.loads(capsys.readouterr().out)["configuration"]
    assert summary["images"] == {"daily_calls": 2, "participant_daily_calls": 1}
    assert "fal.run" not in json.dumps(summary)


@pytest.mark.parametrize("change", [
    {"adapter": "openai_compatible"},
    {"endpoint": "https://fal.run/fal-ai/flux/dev"},
    {"endpoint": "http://fal.run/fal-ai/fast-sdxl"},
    {"daily_calls": 0}, {"daily_calls": True}, {"daily_calls": "2"},
    {"daily_calls": 100_001, "participant_daily_calls": 1},
    {"participant_daily_calls": 3},
    {"approval_reference": "<OWNER: approve image spend>"},
    {"data_use_note": ""},
    {"model": "extra"},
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


def test_a_permitted_image_is_one_post_to_the_named_endpoint(http, tmp_path, monkeypatch, provider):
    _activate(tmp_path, monkeypatch)
    place = _places()[0]
    status, body, _headers = http("/image", body={"node_name": place})
    assert (status, body) == (200, {"url": "https://fal.media/files/1.jpg"})
    assert len(provider) == 1
    request = provider[0]
    assert request.full_url == "https://fal.run/fal-ai/fast-sdxl"
    assert request.get_method() == "POST"
    assert request.get_header("Authorization") == "Key fixture-image-key"
    # urllib stores header names capitalized; the provider reads them case-blind.
    assert request.get_header("X-fal-store-io") == "0"
    # The same place is then served from the cache without another call.
    assert http("/image", body={"node_name": place})[1] == {"url": "https://fal.media/files/1.jpg"}
    assert len(provider) == 1
    assert model_dispatch.operator_status()["routes"]["images"] == "enabled"


def test_the_policy_ceilings_bound_calls_below_the_default_caps(http, accounts, tmp_path,
                                                               monkeypatch, provider):
    _activate(tmp_path, monkeypatch)
    first, second, third = _places()[:3]
    quiet = {"url": None, "images": False, "error": server.handlers._IMAGE_QUIET_LINE}
    assert http("/image", body={"node_name": first})[1]["url"]
    # One call per participant a day: the same player's next place is quiet.
    assert http("/image", body={"node_name": second})[1] == quiet
    # Another player still has theirs, and that spends the daily total of two.
    assert http("/image", accounts[1], body={"node_name": second})[1]["url"]
    assert len(provider) == 2
    monkeypatch.setenv("NESTED_WORLDS_IMAGE_DAILY_CALLS_PER_USER", "50")
    monkeypatch.setenv("NESTED_WORLDS_IMAGE_DAILY_CALLS", "500")
    assert http("/image", accounts[1], body={"node_name": third})[1] == quiet
    assert len(provider) == 2


def test_an_environment_cap_below_the_ceiling_still_wins(http, tmp_path, monkeypatch, provider):
    _activate(tmp_path, monkeypatch)
    monkeypatch.setenv("NESTED_WORLDS_IMAGE_DAILY_CALLS", "0")
    assert http("/image", body={"node_name": _places()[0]})[1]["images"] is False
    assert provider == []


def test_the_kill_switch_denies_after_activation_and_cannot_be_lifted_by_a_key(
        http, tmp_path, monkeypatch, provider):
    _activate(tmp_path, monkeypatch)
    place = _places()[0]
    assert http("/image", body={"node_name": place})[1]["url"]
    monkeypatch.setenv("NESTED_WORLDS_DISABLE_IMAGES", "1")
    monkeypatch.setattr(persistence, "get_cached_image",
                        lambda *_a: pytest.fail("the cache was read while images are off"))
    quiet = {"url": None, "images": False, "error": server.handlers._IMAGE_QUIET_LINE}
    assert http("/image", body={"node_name": place})[1] == quiet
    assert model_dispatch.operator_status()["routes"]["images"] == "disabled"
    assert len(provider) == 1


def test_a_policy_without_an_image_route_stays_closed_whatever_the_key(http, tmp_path,
                                                                     monkeypatch, provider):
    _activate(tmp_path, monkeypatch, _document({"enabled": False}))
    quiet = {"url": None, "images": False, "error": server.handlers._IMAGE_QUIET_LINE}
    assert http("/image", body={"node_name": _places()[0]})[1] == quiet
    assert provider == []


def test_no_provider_key_is_the_quiet_line_and_charges_nothing(http, tmp_path, monkeypatch, provider):
    _activate(tmp_path, monkeypatch, key="")
    quiet = {"url": None, "images": False, "error": server.handlers._IMAGE_QUIET_LINE}
    assert http("/image", body={"node_name": _places()[0]})[1] == quiet
    monkeypatch.setenv("FAL_KEY", "added-later")
    assert http("/image", body={"node_name": _places()[0]})[1]["url"]
    assert len(provider) == 1


def test_the_controlled_call_follows_no_redirect_and_uses_no_proxy(monkeypatch):
    import urllib.request

    monkeypatch.setenv("HTTPS_PROXY", "http://proxy.invalid:9")
    opener = server.handlers._direct_opener()
    kinds = {type(handler).__name__ for handler in opener.handlers}
    proxies = [h for h in opener.handlers if isinstance(h, urllib.request.ProxyHandler)]
    assert all(not handler.proxies for handler in proxies)
    redirect = next(h for h in opener.handlers
                    if isinstance(h, urllib.request.HTTPRedirectHandler))
    request = urllib.request.Request("https://fal.run/fal-ai/fast-sdxl", data=b"{}")
    assert redirect.redirect_request(request, None, 302, "Found", {}, "https://elsewhere.invalid/") is None
    assert "HTTPSHandler" in kinds


_QUIET = {"url": None, "images": False, "error": server.handlers._IMAGE_QUIET_LINE}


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
    assert len(provider) == 1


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
    assert sent == [_QUIET, _QUIET] and provider == []


def test_a_replaced_key_opens_no_fresh_allowance(http, accounts, tmp_path, monkeypatch, provider):
    from persistence import participants
    _activate(tmp_path, monkeypatch)
    first, second = _places()[:2]
    assert http("/image", body={"node_name": first})[1]["url"]
    replacement = "nw_" + "c" * 32
    participants.rotate(accounts[0], replacement)
    # The same participant, a new credential, another uncached place.
    assert http("/image", replacement, body={"node_name": second})[1] == _QUIET
    assert len(provider) == 1


def test_a_dispatch_stop_holds_images_and_charges_nothing(http, tmp_path, monkeypatch, provider):
    _activate(tmp_path, monkeypatch)
    place = _places()[0]
    model_dispatch._settlement_fault.set()
    try:
        assert model_dispatch.operator_status()["stopped"] is True
        assert http("/image", body={"node_name": place})[1] == _QUIET
        assert provider == []
    finally:
        model_dispatch.reset_for_tests()
    # Nothing was charged while stopped: the one call a day is still there.
    assert http("/image", body={"node_name": place})[1]["url"]
    assert len(provider) == 1


@pytest.mark.parametrize("reply", [
    b'{"images": []}',
    b'{"images": [{"url": ""}]}',
    b'{"images": [{"url": "http://fal.media/files/a.jpg"}]}',
    b'{"images": [{"url": "https://fal.media.example.invalid/a.jpg"}]}',
    b'{"images": [{"url": "https://elsewhere.invalid/a.jpg"}]}',
    b'{"images": [{"url": "https://v3.fal.media/files/a.jpg"}], "pad": "' + b"x" * 1_000_000 + b'"}',
    None,
])
def test_an_unusable_provider_reply_is_the_quiet_line_and_is_not_stored(http, tmp_path,
                                                                        monkeypatch, reply):
    import urllib.error
    _activate(tmp_path, monkeypatch)

    class _Opener:
        def open(self, request, timeout=None):
            if reply is None:  # what the no-redirect opener raises on a 3xx
                raise urllib.error.HTTPError(request.full_url, 302, "Found", {}, None)
            return io.BytesIO(reply)

    monkeypatch.setattr(server.handlers, "_direct_opener", _Opener)
    monkeypatch.setattr(persistence, "cache_image",
                        lambda *_a: pytest.fail("an unusable reply was stored"))
    assert http("/image", body={"node_name": _places()[0]})[1] == _QUIET


def test_a_subdomain_address_on_the_provider_host_is_served(http, tmp_path, monkeypatch):
    _activate(tmp_path, monkeypatch)

    class _Opener:
        def open(self, request, timeout=None):
            return io.BytesIO(b'{"images": [{"url": "https://v3.fal.media/files/a.jpg"}]}')

    monkeypatch.setattr(server.handlers, "_direct_opener", _Opener)
    assert http("/image", body={"node_name": _places()[0]})[1] == {"url": "https://v3.fal.media/files/a.jpg"}


def test_the_startup_line_names_an_image_only_policy_as_configured(tmp_path):
    import server
    image_only = model_policy.check_file(_write(tmp_path, _document()))
    assert server._policy_banner(image_only) == "image route configured, text routes disabled"
    closed = model_policy.check_file(_write(tmp_path, _document({"enabled": False})))
    assert server._policy_banner(closed) == "all external routes disabled"
