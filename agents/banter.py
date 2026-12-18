"""Agent-to-agent conversation — the world generates its own stories.

When two wanderers meet at a node during a heartbeat traversal, they
exchange a few in-character lines. The exchange is synthesized here —
deterministic, zero API cost, honoring the heartbeat's "costs nothing per
tick" contract — from each speaker's persona archetype and what the node
actually is: its level, its properties, its accumulated history. The
conversation is then recorded as an AGENT_TALK chronicle entry, so players
who arrive later find the transcript in node history (and the node's
model-backed voice, which reads history, can allude to what was said here).

Determinism: same (seed, node, pair, meeting-ordinal) → same exchange.
Different meetings at the same place read differently because the ordinal
advances.
"""
from __future__ import annotations

import random
from typing import TYPE_CHECKING

from agents.roster import profile_for
from multiverse.naming import node_key

if TYPE_CHECKING:
    from multiverse.node import SpatialNode

# Each detail is a complete observation, sometimes with two clauses.
# Give it its own sentence, never a slot that expects a noun phrase.
_OPENERS = {
    "tender": [
        "Careful here. {detail}. It needs looking after.",
        "I keep coming back to this {level_l}. {detail}. Who tends it?",
        "Something here is fragile. {detail}. Mind where you step.",
        "Good — another pair of hands. {detail}. I can't hold it alone.",
        "Hush a moment. Listen to it. {detail}. Give it time to settle.",
        "I mended something like this once. {detail}. It can be held.",
        "Every scale needs a keeper. Here, it's me. {detail}.",
        "Don't crowd it. {detail}. It startles easily.",
        "There's a right way to touch a place like this. {detail}.",
        "I've made a list of what needs tending. {detail}. That's item one.",
        "Someone left this to fray. {detail}. Not on my watch.",
        "Stay if you'll help. {detail}. Dusk comes fast here.",
    ],
    "destabilizer": [
        "Feel that? {detail}. One good push and it all rearranges.",
        "This {level_l} is too settled. {detail}. Let's see what shakes loose.",
        "I've been leaning on the seams. {detail}. It wants to change.",
        "Don't tell me you're here to preserve this. {detail}. It's begging for a shove.",
        "Structure is a rumor places tell themselves. {detail}. Watch me end it.",
        "I found the load-bearing lie of this place. {detail}.",
        "You call it damage. I call it honesty arriving. {detail}.",
        "Somewhere in here is a thread that unravels the rest. {detail}.",
        "It held yesterday. {detail}. Will it hold today?",
        "The keepers keep, and I ask what for. {detail}.",
        "Give me one reason not to lean on it. {detail}. That won't stop me.",
        "Change is the only tenant that always pays. {detail}.",
    ],
    "scholar": [
        "Note the anomaly. {detail}. Third instance I've catalogued this cycle.",
        "I have questions about this {level_l}. {detail}. That shouldn't hold.",
        "Evidence accumulates. {detail}. My model didn't predict that.",
        "Hands off a moment. {detail}. I need that in writing.",
        "Interesting. {detail}. My last survey missed that.",
        "Page forty-one of my ledger predicted this place. {detail}. That part doesn't fit.",
        "I count, therefore it counts. {detail}. Noted.",
        "The pattern repeats at three scales so far. {detail}. That makes four.",
        "Do not move. You are standing on a data point. {detail}.",
        "History is just measurement that waited too long. {detail}.",
        "I've named this phenomenon twice already. {detail}. Time for a third name.",
        "If it cannot be catalogued, it will at least be footnoted. {detail}.",
    ],
    "wanderer": [
        "Passing through. Wait. {detail}. That almost makes me stay.",
        "I've seen a hundred of these. {detail}. This one's different.",
        "Don't mind me. {detail}. I'll be gone before it matters.",
        "The paths crossed here for a reason, maybe. {detail}.",
        "I don't stay. {detail}. Worth a pause, though.",
        "Three scales up, they tell stories about places like this. {detail}.",
        "The road forgets me the moment I pass. {detail}. Maybe this place will remember.",
        "I've slept in worse. {detail}. That's new.",
        "Every place wants to be someone's destination. {detail}.",
        "If you're lost, so am I. {detail}. At least we know that much.",
        "I carry no map. Places like this are the map. {detail}.",
        "Somewhere there's a door I haven't tried. Look. {detail}.",
    ],
}

# Responses: how each archetype answers, whoever spoke first.
_RESPONSES = {
    "tender": [
        "Then help me steady it instead of talking about it.",
        "It holds because someone held it before us. Remember that.",
        "I'll stay a while after you leave. Someone has to.",
        "Gently. Everything here remembers what's done to it.",
        "Argue if you like. My hands will be busy meanwhile.",
        "It doesn't need your theory. It needs an hour of care.",
        "Leave it better. That's the entire philosophy.",
        "You'd be surprised what stays standing when someone minds it.",
        "The world keeps score in small repairs.",
        "I heard what it's carrying. Lower your voice.",
        "Careful is not the same as afraid.",
        "When you go, I'll still be here, holding the seam.",
    ],
    "destabilizer": [
        "Steady is just slow collapse. I'd rather it be honest.",
        "You document, I demonstrate. Watch.",
        "Everything you're protecting was made by something breaking first.",
        "One crack. That's all I'm asking for. One interesting crack.",
        "Preservation is just decay with better manners.",
        "I've seen what your steadiness costs. It isn't free either.",
        "Then hold it. I'll be curious how long.",
        "Every ruin used to be somebody's certainty.",
        "You keep the walls. I'll keep the questions.",
        "It wants to fall. I'm only agreeing with it.",
        "Note how it trembles when we argue. It's listening.",
        "Order borrows. Entropy collects.",
    ],
    "scholar": [
        "Anecdote isn't evidence. But go on — I'm writing this down.",
        "Curious. The history layer here is thicker than the structure warrants.",
        "If you must interfere, do it where I can measure the delta.",
        "I've read this place's record. We are not the first to argue here.",
        "Your feelings are noted. Literally. In the margin.",
        "Fascinating claim. Zero citations.",
        "The record will show that I sighed here.",
        "Two observers in one place. The sample size finally doubles.",
        "Whatever you break, number the pieces.",
        "I measured this argument three visits ago. Same result.",
        "The chronicle remembers better than either of us.",
        "Speak slower. I'm transcribing.",
    ],
    "wanderer": [
        "You both care too much. It's kind of beautiful.",
        "Wherever this goes, I won't be here to see it. Make it good.",
        "I'll carry word of this place outward. That's my part.",
        "Every place thinks it's the center. This one might be right.",
        "I'll remember this conversation at some other scale entirely.",
        "Settle it without me. The road is patient but I'm not.",
        "You both sound like people who've never left one level.",
        "Somewhere a door just opened. Excuse me.",
        "Keep arguing. It makes the place feel inhabited.",
        "I've heard this exact quarrel two galaxies over.",
        "Whatever you decide, the dust will outvote you.",
        "Passing through was always my strongest opinion.",
    ],
}

_CLOSERS = [
    "The two figures regard each other a moment longer, then turn back to the {level_l}.",
    "Somewhere deeper, something shifts — both of them feel it and say nothing.",
    "The conversation ends the way they all do here: unfinished.",
    "They part without agreeing. The {level_l} keeps both versions.",
    "A silence settles that neither of them owns.",
    "One of them laughs first. Neither admits which.",
    "The {level_l} hums once, as if filing the exchange away.",
    "They stand apart, watching different distances.",
    "Neither says goodbye. At their age, arrivals are the only ceremony.",
    "The words thin out; the place absorbs what's left.",
]


def _rotating_choice(options: list[str], key: str, ordinal: int) -> str:
    """Choose deterministically while guaranteeing adjacent variety."""
    start = random.Random(key).randrange(len(options))
    return options[(start + ordinal) % len(options)]


def _detail(node: "SpatialNode", key: str, ordinal: int) -> str:
    """One concrete, property-grounded observation about the node."""
    props = node.properties or {}
    candidates: list[str] = []
    if "aspect" in props:
        # Generated aspects often carry several observations separated by
        # semicolons. Treat them as a bank instead of repeating the complete
        # description every time two agents meet at this node.
        candidates.extend(
            clause for part in str(props["aspect"]).split(";")
            if (clause := part.strip().rstrip("."))
        )
    if isinstance(props.get("danger_level"), int) and props["danger_level"] >= 6:
        candidates.append(f"the danger here reads {props['danger_level']} of 10")
    if props.get("condition") in ("damaged", "corrupted"):
        candidates.append(f"the material is {props['condition']}")
    if props.get("stability") in ("fraying", "collapsing"):
        candidates.append(f"the weave is {props['stability']}")
    if props.get("stabilized"):
        candidates.append("someone stabilized this place, recently")
    if isinstance(props.get("inscriptions"), int) and props["inscriptions"] > 0:
        count = props["inscriptions"]
        candidates.append("one inscription marks the walls" if count == 1
                          else f"{count} inscriptions mark the walls")
    if node.ripple_score >= 0.3:
        candidates.append("the causal pressure here hums under everything")
    if not candidates:
        for prop_key in ("weather", "lighting", "air", "sky", "glow", "membrane"):
            if prop_key in props:
                candidates.append(f"the {prop_key} is {props[prop_key]}")
    if not candidates:
        candidates.append(f"this {node.level.lower()} is quieter than it should be")
    detail = _rotating_choice(candidates, f"{key}:detail", ordinal)
    return detail[:1].upper() + detail[1:]


def _with_tic(line: str, speaker: str, key: str, ordinal: int) -> str:
    """A cast regular's signature phrase occasionally rides their line.

    Individuation on top of the archetype banks: two tenders share openers,
    but only The Locksmith adds "Every seal remembers its key." Fires often
    enough to be a recognizable habit, rarely enough to stay a tic. Each
    speaker gets a deterministic one-in-three cadence for this encounter,
    which makes the tic recognizable without repeating in adjacent meetings.
    """
    profile = profile_for(speaker)
    phase = random.Random(f"{key}:tic:{speaker}").randrange(3)
    if profile is not None and profile.tic and ordinal % 3 == phase:
        return f"{line} {profile.tic}"
    return line


def compose_exchange(seed: int, node: "SpatialNode",
                     agent_a: str, persona_a: str,
                     agent_b: str, persona_b: str,
                     ordinal: int = 0) -> list[dict[str, str]]:
    """A short deterministic exchange between two co-located agents.

    Returns [{speaker, persona, line}, ...] — 2 spoken lines plus a closing
    stage direction (speaker ""). Same inputs → same exchange, forever.
    """
    # Order-independent pair key: A meeting B is the same conversation as
    # B meeting A.
    pair = ":".join(sorted((agent_a, agent_b)))
    # The place half is its identity key (ADR-041 D4), not its label.
    key = f"talk:{seed}:{node_key(node)}:{pair}"

    detail = _detail(node, key, ordinal)
    fmt = {"detail": detail, "level_l": node.level.lower()}

    opener = _rotating_choice(
        _OPENERS.get(persona_a, _OPENERS["wanderer"]),
        f"{key}:opener:{persona_a}", ordinal,
    )
    response = _rotating_choice(
        _RESPONSES.get(persona_b, _RESPONSES["wanderer"]),
        f"{key}:response:{persona_b}", ordinal,
    )
    closer = _rotating_choice(_CLOSERS, f"{key}:closer", ordinal)

    return [
        {"speaker": agent_a, "persona": persona_a,
         "line": _with_tic(opener.format(**fmt), agent_a, key, ordinal)},
        {"speaker": agent_b, "persona": persona_b,
         "line": _with_tic(response.format(**fmt), agent_b, key, ordinal)},
        {"speaker": "", "persona": "",
         "line": closer.format(**fmt)},
    ]
