"""The current participant's recorded Speak turns. Never read traveler chat."""

from consciousness import honesty
from persistence import participants
from persistence.speech import recent_exchanges
from server import guard


def history(handler, qs):
    handler._private_response = True
    try:
        participant = participants.identify(guard.supplied_key(handler.headers, qs))
        seed = guard.world_seed(qs.get("seed", [""])[0])
        places = qs.get("node_name", [])
        travelers = qs.get("agent_name", [])
        if len(places) + len(travelers) != 1:
            raise ValueError("Choose one place or traveler.")
        target = (places or travelers)[0]
        if not target.strip() or len(target) > (128 if places else 32):
            raise ValueError("Choose one place or traveler.")
        turns = recent_exchanges(seed, participant["id"], target, traveler=bool(travelers))
    except participants.Unauthorized as exc:
        return handler._send_error(str(exc), 403)
    except ValueError as exc:
        return handler._send_error(str(exc))
    for turn in turns:
        turn["ai"] = not honesty.is_authored_answer(turn["response"])
    handler._send_json({"turns": turns})
