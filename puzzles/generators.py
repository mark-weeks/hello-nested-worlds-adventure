# puzzles/generators.py
#
# Per-node puzzle generation for the eleven canonical scales.
#
# Design goals (see docs/design/game-design.md and the pre-beta puzzle review):
#
#   * Non-trivial. The answer is never printed in the prompt, never spelled out
#     in a hint, and never a bare value the node already ships in its /world
#     properties. Anagrams and carvings hide the answer behind a
#     transform the player must reverse; sequences hide it behind a rule the
#     player must infer.
#   * Fair, never a wall. Every puzzle carries graduated hints (theme → shape →
#     first letter), released one per wrong attempt, so a stuck player is always
#     guided toward the answer without being handed it. Harder puzzles get MORE
#     attempts and an extra hint, not fewer.
#   * Difficulty is per-node, not per-scale. Traversal is non-linear — players
#     drop in at any node and move up or down, exploring continuously with no
#     "reach the bottom" goal — so difficulty is drawn per node and spread across
#     the full range at every scale, rather than rising with depth. Scale sets a
#     puzzle's flavour (its themed vocabulary), never how hard it is.
#   * Per-node unique. Selection is seeded from the node's own identity, so each
#     node gets its own reproducible puzzle instead of every Room re-serving the
#     same three. Reproducible = co-op safe: everyone standing on a node sees
#     the same puzzle, and a rebuilt world regenerates it identically.
#
# The generator is a pure function of (node identity, node properties). It does
# not touch the network or the RNG the caller happens to hold — it derives its
# own deterministic RNG from the node's identity key (ADR-041): the name joined
# to the address, which is the string a generator-version-2 world stored as the
# name. A place's name is a label; nothing here reads a position out of it.
from __future__ import annotations

import copy
import hashlib
import random
import re
from typing import Callable

from multiverse import naming
from multiverse.node import SpatialNode
from puzzles import boards, classics, originals
from puzzles.classics import spell
from puzzles.types import ATTEMPTS_BY_DIFFICULTY, Puzzle, PuzzleKind


# ── Difficulty: a property of the puzzle, not the scale ──────────────────────
# Traversal is non-linear — players drop in at any node and move up or down,
# with no "reach the bottom" goal, so continuous exploration is the point.
# Difficulty therefore is NOT a function of depth (a depth curve would wall a
# player who drops into a deep scale, make challenge yo-yo as they wander up and
# down, and smuggle in a false "reach the subatomic and you're done" goal).
# Instead each node draws its own difficulty (1 gentle … 4 hard), seeded from
# its identity and spread across the whole range at every scale. Scale still
# shapes a puzzle's flavour — its themed vocabulary and register — but never
# makes one scale harder than another. Difficulty drives the cipher shift range,
# the numeric-sequence rules offered, the number of attempts, and the hint count.

CANONICAL_LEVELS: tuple[str, ...] = (
    "Multiverse", "Universe", "Galaxy", "Planetary System", "Planet",
    "Region", "Room", "Object", "Molecule", "Atom", "SubatomicParticle",
)

_MAX_DIFFICULTY = 4

# Attempts scale with difficulty so a harder puzzle isn't also a stingier one.
_ATTEMPTS_BY_DIFFICULTY = ATTEMPTS_BY_DIFFICULTY


def node_difficulty(node: SpatialNode) -> int:
    """This node's puzzle difficulty (1..4).

    Seeded from the node's identity — so it is stable, co-op-safe, and
    reproducible across world rebuilds — and deliberately independent of the
    node's scale, so any given scale carries the full spread of difficulties.
    """
    digest = hashlib.sha256(
        f"difficulty:{node.level}:{naming.node_key(node)}".encode("utf-8")
    ).digest()
    return 1 + digest[0] % _MAX_DIFFICULTY


# ── Scale-themed word banks ──────────────────────────────────────────────────
# Concept words for each scale, used by the anagram and cipher families. They
# are *concepts* evocative of the scale, deliberately NOT the enumerated values
# the world generator stores as node properties (theme, biome, shape,
# element, particle_type, …) — and any word that does happen to collide with a
# given node's properties is filtered out at selection time, so the answer can
# never be read straight out of the /world payload.

_WORD_BANKS: dict[str, list[str]] = {
    "Multiverse": [
        "cosmos", "origin", "genesis", "infinity", "expanse", "manifold",
        "fractal", "aether", "continuum", "abyss", "singularity", "unity",
    ],
    "Universe": [
        "gravity", "vacuum", "matter", "energy", "physics", "quantum",
        "stellar", "cosmic", "constant", "spacetime", "inertia", "radiation",
    ],
    "Galaxy": [
        "nebula", "quasar", "pulsar", "cluster", "corona", "stardust",
        "radiance", "eclipse", "supernova", "vortex", "halo", "filament",
    ],
    "Planetary System": [
        "eclipse", "solstice", "meridian", "aphelion", "satellite", "comet",
        "perigee", "celestial", "orbit", "resonance", "transit", "libration",
    ],
    "Planet": [
        "horizon", "glacier", "canyon", "monsoon", "aurora", "erosion",
        "sediment", "equator", "plateau", "estuary", "savanna", "crater",
    ],
    "Region": [
        "frontier", "outpost", "ravine", "citadel", "expanse", "wilds",
        "borderland", "escarpment", "marshland", "highland", "clearing",
        "hinterland",
    ],
    "Room": [
        "chamber", "lantern", "threshold", "alcove", "corridor", "mosaic",
        "archway", "sanctum", "cloister", "vestibule", "rafters", "hearth",
    ],
    "Object": [
        "artifact", "mechanism", "obsidian", "filament", "lattice", "pendant",
        "talisman", "engraving", "cogwork", "inlay", "reliquary", "ornament",
    ],
    "Molecule": [
        "covalent", "isotope", "polymer", "catalyst", "solvent", "reagent",
        "valence", "hydroxyl", "compound", "chirality", "monomer", "enzyme",
    ],
    "Atom": [
        "electron", "nucleus", "orbital", "neutron", "proton", "valence",
        "fission", "shielding", "isotope", "spectrum", "ionize", "quanta",
    ],
    "SubatomicParticle": [
        "neutrino", "positron", "graviton", "fermion", "lepton", "hadron",
        "photon", "boson", "gluon", "meson", "antiquark", "spinor",
    ],
}

# Second-generation vocabulary: each level's bank grew from 12 to 30 so a
# player who has solved a few puzzles hasn't memorized the level's answer
# key (measured before this expansion: 141 distinct answers across a full
# 3,174-node world — "superposition" answered 410 nodes).
_WORD_BANKS["Multiverse"] += [
    "eternity", "recursion", "membrane", "totality", "emergence", "plenum",
    "lattice", "threshold", "symmetry", "archetype", "confluence", "prism",
    "resonance", "substrate", "horizon", "myriad", "nexus", "immanence",
]
_WORD_BANKS["Universe"] += [
    "entropy", "photon", "redshift", "curvature", "plasma", "graviton",
    "momentum", "particle", "fusion", "velocity", "expansion", "spectrum",
    "isotropy", "relativity", "neutrino", "horizon", "quark", "field",
]
_WORD_BANKS["Galaxy"] += [
    "spiral", "barred", "magnetar", "cepheid", "parallax", "accretion",
    "starlight", "redgiant", "blazar", "darklane", "luminosity", "spur",
    "globular", "voidward", "tidal", "bulge", "perseus", "cartwheel",
]
_WORD_BANKS["Planetary System"] += [
    "ecliptic", "azimuth", "perihelion", "syzygy", "conjunction", "kepler",
    "lagrange", "barycenter", "occultation", "retrograde", "apogee", "node",
    "epicycle", "almanac", "gibbous", "waning", "zenith", "nadir",
]
_WORD_BANKS["Planet"] += [
    "tundra", "caldera", "isthmus", "archipelago", "permafrost", "delta",
    "steppe", "fumarole", "geyser", "moraine", "atoll", "badlands",
    "tectonic", "monolith", "silt", "brine", "downpour", "thermals",
]
_WORD_BANKS["Region"] += [
    "foothills", "crossroads", "palisade", "bulwark", "heath", "fenland",
    "bramble", "hollow", "ridgeline", "waystation", "cairn", "thicket",
    "boundary", "overlook", "backcountry", "sprawl", "enclave", "reaches",
]
_WORD_BANKS["Room"] += [
    "balustrade", "cornice", "pantry", "scullery", "atrium", "gallery",
    "wainscot", "transom", "rotunda", "annex", "landing", "parapet",
    "casement", "lintel", "colonnade", "antechamber", "stairwell", "niche",
]
_WORD_BANKS["Object"] += [
    "astrolabe", "sundial", "bellows", "crucible", "gimbal", "sextant",
    "tumbler", "escapement", "amulet", "phylactery", "stylus", "tessera",
    "orrery", "windlass", "hasp", "ferrule", "diadem", "censer",
]
_WORD_BANKS["Molecule"] += [
    "benzene", "peptide", "ligand", "dimer", "aldehyde", "ester",
    "titration", "colloid", "emulsion", "sublimate", "distill", "anhydride",
    "racemic", "zwitterion", "micelle", "lipid", "buffer", "adduct",
]
_WORD_BANKS["Atom"] += [
    "cathode", "anode", "excited", "decay", "halflife", "lanthanide",
    "covalence", "photoelectric", "rydberg", "balmer", "shell", "dopant",
    "scintilla", "tracer", "moderator", "capture", "emission", "bombard",
]
_WORD_BANKS["SubatomicParticle"] += [
    "chirality", "strangeness", "tachyon", "axion", "parity", "isospin",
    "muon", "tauon", "wavefunction", "entangle", "tunneling", "condensate",
    "annihilate", "virtual", "colorcharge", "helicity", "soliton", "braneworld",
]

# Fused-compound vocabulary for ciphers: two evocative parts joined into a
# word that has never been written before (~500 combinations per level).
# A cipher is decoded mechanically — shift each letter back — so the answer
# needn't be a dictionary word; it just has to be unambiguous. This is the
# task-15 name-synthesis treatment applied to the answer space.
_COMPOUND_A: dict[str, list[str]] = {
    "Multiverse":        ["void", "ever", "dream", "fold", "true", "deep", "first", "silent", "veiled", "primal", "hollow", "endless", "woven", "shining", "unborn", "quiet", "sunder", "twin", "far", "inner", "aether", "myriad"],
    "Universe":          ["dark", "light", "cold", "prime", "iron", "slow", "vast", "faint", "early", "late", "hidden", "bare", "burnt", "sharp", "still", "spent", "young", "heavy", "swift", "pale", "raw", "spun"],
    "Galaxy":            ["star", "dust", "arm", "core", "rim", "halo", "ember", "frost", "ash", "silver", "amber", "shade", "ghost", "wheel", "drift", "ring", "cinder", "glass", "night", "storm", "milk", "opal"],
    "Planetary System":  ["sun", "moon", "orbit", "ring", "tide", "dawn", "dusk", "belt", "twin", "wander", "iron", "ice", "gas", "storm", "far", "near", "swift", "still", "gold", "pale", "red", "blue"],
    "Planet":            ["salt", "stone", "rain", "cloud", "river", "ridge", "shore", "wind", "moss", "sand", "snow", "reef", "root", "ember", "fog", "clay", "tide", "leaf", "bone", "iron", "dew", "loam"],
    "Region":            ["mist", "thorn", "fen", "briar", "elder", "hound", "raven", "willow", "granite", "harrow", "winter", "summer", "black", "gray", "red", "lost", "last", "broken", "silent", "north", "outer", "deep"],
    "Room":              ["dust", "oak", "brass", "candle", "shadow", "velvet", "ivory", "cedar", "amber", "silver", "quiet", "cold", "warm", "old", "worn", "hidden", "locked", "long", "low", "high", "bare", "dim"],
    "Object":            ["clock", "key", "mirror", "chain", "blade", "coin", "lens", "bell", "cage", "knot", "seal", "hinge", "thread", "shard", "wax", "ink", "bone", "glass", "iron", "gold", "salt", "ash"],
    "Molecule":          ["chain", "ring", "bond", "twist", "branch", "helix", "sheet", "cage", "knot", "cross", "double", "triple", "long", "short", "left", "right", "open", "closed", "free", "fixed", "polar", "inert"],
    "Atom":              ["spin", "shell", "charge", "cloud", "core", "wave", "pulse", "flash", "ghost", "twin", "half", "whole", "bright", "faint", "bound", "free", "heavy", "light", "noble", "base", "keen", "raw"],
    "SubatomicParticle": ["flux", "phase", "spin", "wave", "field", "path", "pair", "loop", "knot", "sea", "foam", "veil", "point", "cloud", "drift", "flick", "ghost", "mirror", "shadow", "twin", "null", "prime"],
}
_COMPOUND_B: dict[str, list[str]] = {
    "Multiverse":        ["weave", "spire", "gate", "song", "root", "seam", "tide", "veil", "loom", "birth", "fold", "hush", "brink", "sleep", "wake", "turn", "pulse", "bloom", "rift", "call", "well", "arc"],
    "Universe":          ["field", "wake", "shear", "burst", "well", "arc", "flow", "pull", "spin", "drift", "glow", "seam", "storm", "veil", "husk", "span", "birth", "fall", "wind", "knot", "beam", "web"],
    "Galaxy":            ["reach", "spiral", "shoal", "veil", "crown", "spur", "lane", "gyre", "bloom", "swarm", "tail", "song", "field", "gate", "well", "seam", "coil", "spray", "wake", "fall", "arc", "run"],
    "Planetary System":  ["path", "dance", "chord", "clock", "sweep", "lock", "step", "chase", "veil", "song", "wheel", "loom", "arc", "fall", "rise", "count", "pull", "watch", "ring", "drift", "tilt", "turn"],
    "Planet":            ["fall", "reach", "spine", "field", "brow", "flats", "run", "wash", "gate", "break", "bed", "line", "song", "veil", "crest", "hollow", "sweep", "burn", "drift", "mouth", "step", "vein"],
    "Region":            ["march", "watch", "gate", "moor", "vale", "cross", "ward", "wood", "fall", "reach", "hold", "run", "song", "path", "field", "stone", "mark", "brook", "rise", "shade", "walk", "end"],
    "Room":              ["nook", "beam", "board", "step", "shelf", "sill", "post", "door", "vault", "frame", "panel", "floor", "hook", "seat", "arch", "grate", "ledge", "stair", "well", "screen", "latch", "rail"],
    "Object":            ["work", "ward", "wright", "charm", "guard", "twist", "face", "spine", "tooth", "heart", "eye", "hand", "tongue", "wing", "coil", "crown", "stem", "throat", "root", "edge", "core", "loop"],
    "Molecule":          ["link", "fold", "graft", "weave", "mesh", "seam", "join", "lock", "coil", "loop", "bridge", "arm", "site", "shift", "swap", "bend", "snap", "form", "pair", "stack", "path", "gate"],
    "Atom":              ["leap", "state", "well", "trap", "gap", "line", "band", "step", "jump", "glow", "song", "dance", "shift", "hum", "count", "ring", "veil", "kick", "spark", "path", "shed", "hold"],
    "SubatomicParticle": ["state", "trace", "jitter", "dance", "swap", "burst", "echo", "skip", "blink", "shiver", "twist", "hum", "leap", "split", "merge", "flip", "chase", "knot", "song", "drift", "veil", "spin"],
}

# A short noun phrase per scale, used to frame the first (conceptual) hint
# without naming the answer.
_THEME_LABEL: dict[str, str] = {
    "Multiverse":        "a cosmic concept",
    "Universe":          "a term from physics",
    "Galaxy":            "something seen among the stars",
    "Planetary System":  "a term of orbital mechanics",
    "Planet":            "a feature of a world's surface or sky",
    "Region":            "a word for wild or bordered land",
    "Room":              "a part of an interior space",
    "Object":            "a made or found thing",
    "Molecule":          "a term from chemistry",
    "Atom":              "an atomic term",
    "SubatomicParticle": "a particle-physics term",
}


# ── Deterministic per-node RNG ───────────────────────────────────────────────

def node_rng(node: SpatialNode) -> random.Random:
    """A random.Random seeded from the node's identity.

    Keyed on the node's identity KEY (`naming.node_key`: unique within a
    world and stable across rebuilds), not on properties or traversal order,
    so the puzzle is a pure function of which node this is — reproducible for
    co-op and unchanged when the server rebuilds the tree, yet different from
    its neighbours.
    """
    digest = hashlib.sha256(
        f"{node.level}:{naming.node_key(node)}".encode("utf-8")).digest()
    return random.Random(int.from_bytes(digest[:8], "big"))


def _property_values(node: SpatialNode) -> set[str]:
    """Lower-cased string forms of the node's own property values, so a chosen
    answer can be screened against everything the /world payload reveals."""
    out: set[str] = set()
    for v in node.properties.values():
        if isinstance(v, Puzzle):  # the attached puzzle itself, once set
            continue
        out.add(str(v).strip().lower())
    return out


def _pick_word(node: SpatialNode, rng: random.Random) -> str:
    """Choose a themed word for this node that does NOT appear in its shipped
    properties or in the node's own name (both surface in the /world payload and
    the prompt, so either would hand the answer away)."""
    bank = _WORD_BANKS.get(node.level, [])
    forbidden = _property_values(node)
    name = node.name.lower()
    candidates = [
        w for w in bank
        if w.lower() not in forbidden and w.lower() not in name
    ] or [w for w in bank if w.lower() not in name] or bank
    return rng.choice(candidates)


def _pick_cipher_word(node: SpatialNode, rng: random.Random,
                      difficulty: int) -> tuple[str, bool]:
    """A cipher answer: usually a fused compound this world has never
    written before ("emberveil", "spinshiver"), keeping the decoded text a
    surprise even to a player who knows the level's vocabulary. Gentle
    (difficulty-1) ciphers stay single dictionary words. Returns
    (word, is_compound)."""
    if difficulty >= 2 and rng.random() < 0.75:
        a_bank = _COMPOUND_A.get(node.level)
        b_bank = _COMPOUND_B.get(node.level)
        if a_bank and b_bank:
            forbidden = _property_values(node)
            name = node.name.lower()
            for _ in range(8):
                word = rng.choice(a_bank) + rng.choice(b_bank)
                if word not in forbidden and word not in name:
                    return word, True
    return _pick_word(node, rng), False


# Prompt dressing: one deterministic sentence drawn from what the node IS —
# its atmosphere, its condition, its danger — so a corrupted danger-9 vault
# frames its puzzle differently than a warded meadow. Never contains the
# answer (build_puzzle re-screens after dressing and strips it on collision).
_DRESS_KEYS = ("air", "weather", "sky", "glow", "membrane", "dust",
               "light_temper", "lighting", "terrain", "biome",
               "tendency", "surface", "geometry", "material", "shape")


def _dress(node: SpatialNode, rng: random.Random) -> str:
    props = node.properties or {}
    clauses: list[str] = []
    for key in _DRESS_KEYS:
        if key in props and isinstance(props[key], str):
            clauses.append(f"The {key.replace('_', ' ')} here is {props[key]}.")
    danger = props.get("danger_level")
    if isinstance(danger, int) and danger >= 6 and not props.get("stabilized"):
        clauses.append(f"Danger presses at {danger} of 10; work quickly.")
    if props.get("condition") in ("damaged", "corrupted"):
        clauses.append(f"The {props['condition']} matter distorts the marks.")
    if props.get("stabilized"):
        clauses.append("A recent stillness holds; the signs sit clear.")
    if not clauses:
        return ""
    return rng.choice(clauses)


def _shown_text(text: str, node: SpatialNode) -> str:
    """`text` as the leak screen reads it: wherever it prints the name of
    this place or of a place that holds it, the address digits are read
    beside the name, joined the way the identity key joins them.

    The address is served with every place (ADR-041 D3), so a numeric answer
    equal to it is on show even though the name no longer carries it. Reading
    the key in place of the name also keeps the screen's verdicts byte for
    byte what they were when the name itself ended in those digits. A place
    whose key is its name (a world born under generator version 2, or a
    hand-built node) is read as written.
    """
    place: SpatialNode | None = node
    while place is not None:
        key = naming.node_key(place)
        if key != place.name and place.name and place.name in text:
            text = re.sub(re.escape(place.name) + r"(?![A-Za-z0-9-])",
                          lambda _match, key=key: key, text)
        place = place.parent
    return text


def _answer_leaks(puzzle: Puzzle, node: SpatialNode) -> bool:
    """True if the answer is recoverable without solving — as a standalone token
    in the prompt or any hint (e.g. the node name happened to contain it, or a
    numeric answer collided with the place's address digits, which are shown
    with its name), or as a shipped property."""
    ans = " ".join(puzzle.answer.lower().split())

    def toks(s: str) -> set[str]:
        return set(re.findall(r"[a-z0-9.]+", _shown_text(s, node).lower()))

    def contains_phrase(s: str) -> bool:
        return ans in " ".join(_shown_text(s, node).lower().split())

    if ans in _property_values(node):
        return True
    # Token membership is correct for single-mark answers, but a living name
    # is deliberately a multi-word phrase. Keep that crown-jewel invariant
    # mechanical too: future fiction must not be able to print a Keeper answer
    # verbatim merely because no individual token equals the whole phrase.
    if " " in ans and (
        contains_phrase(puzzle.prompt)
        or any(contains_phrase(hint) for hint in puzzle.hints)
    ):
        return True
    # A question in "among" mode asks which of the things it names is the
    # one: its answer is on show as one option among several by design, so
    # only the hints are screened for it.
    if puzzle.mode != "among" and ans in toks(puzzle.prompt):
        return True
    return any(ans in toks(h) for h in puzzle.hints)


# ── Puzzle families ──────────────────────────────────────────────────────────
# Each returns a fully-formed Puzzle. The answer is always the plaintext concept
# or the computed number — never printed in the prompt.

def _make_anagram(node: SpatialNode, rng: random.Random, difficulty: int) -> Puzzle:
    word = _pick_word(node, rng)
    letters = list(word.upper())
    # Scramble to something that is not the original spelling.
    for _ in range(12):
        rng.shuffle(letters)
        if "".join(letters).lower() != word:
            break
    scrambled = "".join(letters)
    hints = [
        f"It is {_THEME_LABEL.get(node.level, 'a word')}.",
        f"It has {len(word)} letters.",
        f"It begins with '{word[0]}'.",
    ]
    if difficulty >= 3:
        # Harder scales get an extra, later giveaway so the puzzle stays fair.
        hints.append(f"The first two letters are '{word[0]}' and '{word[1]}'.")
    return Puzzle(
        name=f"The Jumbled {node.level} Word",
        kind=PuzzleKind.ANAGRAM,
        prompt=(f"Fragments recovered at {node.name} spell {_THEME_LABEL.get(node.level, 'a word')}, "
                f"their order lost: {scrambled}. Restore the word."),
        answer=word,
        hints=hints,
        max_attempts=_ATTEMPTS_BY_DIFFICULTY[difficulty],
        difficulty=difficulty,
    )


def _places(shift: int) -> str:
    """A shift as a retired forward-shift cipher stated it. No generator
    serves that cipher now; puzzles.instances still words the pinned ones
    with this."""
    return f"{shift} place{'' if shift == 1 else 's'}"


# ── THE CARVING: a word hidden by a method the fiction describes ────────────
# The forward-shift cipher this replaces stated its shift, which left only
# counting. A carving says how the carver worked and leaves the undoing to
# the player; each method needs a different idea to reverse.

def _mirror(word: str) -> str:
    return "".join(chr(ord("z") - (ord(c) - ord("a"))) for c in word)


def _swap_pairs(word: str) -> str:
    letters = list(word)
    for i in range(0, len(letters) - 1, 2):
        letters[i], letters[i + 1] = letters[i + 1], letters[i]
    return "".join(letters)


def _rails(word: str, rails: int) -> str:
    rows: list[list[str]] = [[] for _ in range(rails)]
    row, step = 0, 1
    for letter in word:
        rows[row].append(letter)
        if row == 0:
            step = 1
        elif row == rails - 1:
            step = -1
        row += step
    return "".join("".join(r) for r in rows)


# method → (transform, what the carver did, the hint that spells it out)
_CARVINGS: dict[str, tuple[Callable[[str], str], str, str]] = {
    "backward": (
        lambda w: w[::-1],
        "The carver began at the far end and worked back toward the door",
        "Read the letters from last to first."),
    "pairs": (
        _swap_pairs,
        "The carver's hand slipped at every step, so each pair of "
        "neighbouring letters changed places (a last letter left without "
        "a partner stayed put)",
        "Swap the first letter with the second, the third with the "
        "fourth, and so on."),
    "mirror": (
        _mirror,
        "The carver knew the alphabet only from a mirror, its first "
        "letter standing where its last should be",
        "Count each letter's place from the start of the alphabet, then "
        "take the letter that many places from the end: A for Z, B for Y."),
    "rails": (
        lambda w: _rails(w, 2),
        "The carver wrote in a zigzag between two rails, one letter on "
        "each in turn, then copied out the upper rail and after it the "
        "lower",
        "The first half of the carving (the larger half, if uneven) is "
        "the word's odd letters; the rest is its even letters. Deal them "
        "back alternately."),
    "mirror-backward": (
        lambda w: _mirror(w)[::-1],
        "The carver knew the alphabet only from a mirror, and began at "
        "the far end besides",
        "Read from last to first, and trade each letter for its "
        "opposite in the alphabet: A for Z, B for Y."),
    "three-rails": (
        lambda w: _rails(w, 3),
        "The carver wrote in a zigzag down and up across three rails, "
        "then copied the rails out from top to bottom",
        "Letters one, five, nine sit on the top rail; every second "
        "letter on the middle; letters three, seven, eleven on the "
        "bottom. Rebuild the zigzag and read along it."),
}
_CARVINGS_BY_DIFFICULTY = {
    1: ("backward", "pairs"),
    2: ("pairs", "mirror", "rails"),
    3: ("mirror", "rails", "mirror-backward"),
    4: ("mirror-backward", "three-rails"),
}


def _make_carving(node: SpatialNode, rng: random.Random,
                  difficulty: int) -> Puzzle | None:
    word, is_compound = _pick_cipher_word(node, rng, difficulty)
    method = rng.choice(_CARVINGS_BY_DIFFICULTY[difficulty])
    transform, deed, undo = _CARVINGS[method]
    carved = transform(word)
    if carved == word or not word.isalpha():
        return None
    theme = ("two words of this scale, fused into one"
             if is_compound else _THEME_LABEL.get(node.level, "a word"))
    hints = [
        f"The word is {theme}.",
        undo,
        f"It begins with '{word[0]}'.",
    ]
    if difficulty >= 3:
        hints.append(f"It has {spell(len(word))} letters and ends with "
                     f"'{word[-1]}'.")
    return Puzzle(
        name=f"The {node.level} Carving",
        kind=PuzzleKind.CIPHER,
        prompt=(f"A word is cut into {node.name}. {deed}: "
                f"{carved.upper()}. Read the word as it was meant."),
        answer=word,
        hints=hints,
        max_attempts=_ATTEMPTS_BY_DIFFICULTY[difficulty],
        difficulty=difficulty,
    )


# ── THE RESONANT WORD: every miss is information ─────────────────────────────
# Elsewhere a wrong answer costs an attempt and releases a canned hint. Here
# the place answers each offered word with which letters ring true, which
# belong elsewhere and which are silent (puzzles.judge.feedback), so each
# attempt narrows the search and players sharing a room pool what they hear.

_RESONANT_LENGTHS = {1: (4, 5), 2: (5, 6), 3: (6, 7), 4: (7, 9)}
_RESONANT_ATTEMPTS = {1: 6, 2: 6, 3: 6, 4: 7}


def _make_resonance(node: SpatialNode, rng: random.Random,
                    difficulty: int) -> Puzzle | None:
    low, high = _RESONANT_LENGTHS[difficulty]
    forbidden = _property_values(node)
    name = node.name.lower()
    words = [w for w in _WORD_BANKS.get(node.level, [])
             if low <= len(w) <= high and w.isalpha()
             and w not in forbidden and w not in name]
    if not words:
        return None
    word = rng.choice(words)
    return Puzzle(
        name=f"The Resonant Word of the {node.level}",
        kind=PuzzleKind.DEDUCTION,
        prompt=(f"{node.name} keeps a word of {spell(len(word))} letters: "
                f"{_THEME_LABEL.get(node.level, 'a word')}. Offer any "
                "word of that length and the place answers it, telling "
                "which letters ring true where they stand, which ring "
                "but belong elsewhere in the word, and which are silent. "
                "Find the word."),
        answer=word,
        hints=[],
        max_attempts=_RESONANT_ATTEMPTS[difficulty],
        difficulty=difficulty,
        mode="resonance",
    )


# ── THE PROGRESSION: a rule to infer ─────────────────────────────────────────

def _look_and_say(term: str) -> str:
    out, i = [], 0
    while i < len(term):
        j = i
        while j < len(term) and term[j] == term[i]:
            j += 1
        out.append(f"{j - i}{term[i]}")
        i = j
    return "".join(out)


_PRIMES = (2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37)


def _make_sequence(node: SpatialNode, rng: random.Random, difficulty: int) -> Puzzle:
    """A numeric pattern whose next term must be inferred. The answer (the next
    term) is never shown, and the rule is only hinted, not stated up front.
    A plain run with one fixed step is never served: the gentlest rules
    already alternate two steps."""
    form = rng.randrange(2 if difficulty < 4 else 3)
    if difficulty <= 1:
        if form == 0:
            start = rng.randint(1, 9)
            a, b = rng.sample(range(1, 7), 2)
            seq = [start]
            for i in range(5):
                seq.append(seq[-1] + (a if i % 2 == 0 else b))
            # Five gaps are shown (a, b, a, b, a), so the sixth is b.
            nxt = seq[-1] + b
            rule_hint = "Two different gaps take turns."
            last_hint = f"The gap that comes next is {spell(b)}."
        else:
            base = rng.randint(2, 6)
            seq = [(base + i) ** 2 for i in range(4)]
            nxt = (base + 4) ** 2
            rule_hint = "Each term is a whole number multiplied by itself."
            last_hint = f"Multiply {spell(base + 4)} by itself."
    elif difficulty == 2:
        if form == 0:
            # Two runs dealt alternately.
            a0, a_step = rng.randint(1, 9), rng.randint(2, 5)
            b0, b_step = rng.randint(20, 40), rng.randint(2, 6)
            seq = []
            for i in range(3):
                seq += [a0 + a_step * i, b0 - b_step * i]
            nxt = a0 + a_step * 3
            rule_hint = "Two separate runs are dealt in turn, one rising and one falling."
            last_hint = "Read only the first, third and fifth terms, and continue them."
        else:
            start = rng.randint(1, 4)
            gap = rng.randint(2, 4)
            seq = [start]
            for i in range(5):
                seq.append(seq[-1] + gap + i * 2)
            nxt = seq[-1] + gap + 10
            rule_hint = "The gaps themselves form a simple run."
            last_hint = "Each gap is two larger than the gap before it."
    elif difficulty == 3:
        if form == 0:
            start, add = rng.randint(1, 4), rng.randint(1, 5)
            seq = [start]
            for _ in range(4):
                seq.append(seq[-1] * 2 + add)
            nxt = seq[-1] * 2 + add
            rule_hint = "Each term is made from the one before by the same two steps."
            last_hint = f"Double, then add {spell(add)}."
        else:
            k, offset = rng.randint(2, 4), rng.randint(0, 3)
            first = rng.randint(0, 4)
            seq = [_PRIMES[first + i] * k + offset for i in range(5)]
            nxt = _PRIMES[first + 5] * k + offset
            rule_hint = ("Beneath the terms lies a run of numbers that "
                         "nothing divides but one and themselves.")
            last_hint = (f"Subtract {spell(offset)} from each term and "
                         f"divide by {spell(k)}: primes remain.")
    else:
        if form == 0:
            a, b = rng.randint(2, 6), rng.randint(1, 7)
            seq = [a, b]
            while len(seq) < 6:
                seq.append(seq[-1] + seq[-2])
            nxt = seq[-1] + seq[-2]
            rule_hint = "Each term is built from the two that came before it."
            last_hint = "Add the last two terms."
        elif form == 1:
            digit = str(rng.randint(1, 3))
            terms = [digit]
            for _ in range(5):
                terms.append(_look_and_say(terms[-1]))
            seq = [int(t) for t in terms[:5]]
            nxt = int(terms[5])
            rule_hint = "Do not calculate. Read each term aloud, digit by digit."
            last_hint = ("Each term describes the one before it: how many "
                         "of each digit, in the order they appear.")
        else:
            start = rng.randint(1, 3)
            seq = [(start + i) ** 3 - (start + i) for i in range(5)]
            nxt = (start + 5) ** 3 - (start + 5)
            rule_hint = "Each term is a little less than a perfect cube."
            last_hint = "Cube the counting number, then take that number away."
    shown = ", ".join(str(x) for x in seq)
    hints = [rule_hint, "Work out the rule from term to term, then extend it once.", last_hint]
    return Puzzle(
        name=f"The {node.level} Progression",
        kind=PuzzleKind.PATTERN,
        prompt=(f"A pattern pulses through {node.name}: {shown}, ? "
                f"What number comes next?"),
        answer=str(nxt),
        hints=hints,
        max_attempts=_ATTEMPTS_BY_DIFFICULTY[difficulty],
        difficulty=difficulty,
    )


# ── BOARDS: a small board worked to its goal ─────────────────────────────────
# The board is public and ships to the client as it is; a guess is a list of
# moves, replayed by puzzles.judge. The question also prints the board as
# text, so it can be worked in any client.

def _make_lamps(node: SpatialNode, rng: random.Random,
                difficulty: int) -> Puzzle:
    board, answer, facts = boards.make_lamps(rng, difficulty)
    return Puzzle(
        name=f"The Lamps of the {node.level}",
        kind=PuzzleKind.BOARD,
        prompt=(f"A square of lamps is set into {node.name}; ● is lit and "
                f"○ is dark. Rows from the top: {boards.as_text(board)}. "
                "Pressing a lamp flips it and the lamps directly above, "
                "below, left and right of it. Light every lamp. Answer "
                "with the lamps to press, each as a column letter and a "
                "row number; the top-left lamp is A1."),
        answer=answer,
        hints=[
            "Pressing a lamp twice undoes it, and the order of presses "
            "does not matter, so no lamp needs more than one press.",
            f"It can be done with {spell(facts['presses'])} presses.",
            f"One of them is {facts['one'].upper()}.",
        ],
        max_attempts=_ATTEMPTS_BY_DIFFICULTY[difficulty],
        difficulty=difficulty,
        mode="lamps",
        board=board,
    )


def _make_slide(node: SpatialNode, rng: random.Random,
                difficulty: int) -> Puzzle:
    board, answer, facts = boards.make_slide(rng, difficulty)
    return Puzzle(
        name=f"The Sliding Frame of the {node.level}",
        kind=PuzzleKind.BOARD,
        prompt=(f"Eight numbered tiles and one gap (·) sit in a frame at "
                f"{node.name}. Rows from the top: {boards.as_text(board)}. "
                "A tile beside the gap may slide into it. Restore reading "
                "order: 1 to 8 with the gap last. Answer with the numbers "
                "of the tiles you slide, in order."),
        answer=answer,
        hints=[
            "Set the top row first, then the left column; the last four "
            "squares can then be turned into place.",
            f"It can be done in {spell(facts['slides'])} slides or fewer.",
            f"A shortest way begins by sliding the {spell(facts['first'])}.",
        ],
        max_attempts=_ATTEMPTS_BY_DIFFICULTY[difficulty],
        difficulty=difficulty,
        mode="slide",
        board=board,
    )


def _make_paths(node: SpatialNode, rng: random.Random,
                difficulty: int) -> Puzzle:
    board, answer, facts = boards.make_paths(rng, difficulty)
    return Puzzle(
        name=f"The Turning Channels of the {node.level}",
        kind=PuzzleKind.BOARD,
        prompt=(f"Channel tiles lie in a square at {node.name}. Rows from "
                f"the top: {boards.as_text(board)}. Water enters the "
                "top-left tile and must reach the bottom-right one "
                "through joined channels. A press turns one tile a "
                "quarter-turn clockwise. Answer with the tiles to press, "
                "each as a column letter and a row number; the top-left "
                "tile is A1, and a tile named twice turns twice."),
        answer=answer,
        hints=[
            "Work back from the bottom-right tile: which neighbour could "
            "feed it?",
            "Tiles off the water's way can be left as they lie.",
            f"The water's way runs through {spell(facts['route'])} tiles.",
        ],
        max_attempts=_ATTEMPTS_BY_DIFFICULTY[difficulty],
        difficulty=difficulty,
        mode="paths",
        board=board,
    )


def _ancestors(node: SpatialNode) -> list[SpatialNode]:
    """The node's enclosing places, ordered outermost to innermost."""
    out: list[SpatialNode] = []
    current = node.parent
    while current is not None:
        out.append(current)
        current = current.parent
    out.reverse()
    return out


def _living_name(node: SpatialNode) -> str:
    """A node's human-readable name, lower-cased. A name born under
    generator version 2 or earlier ends in its path digits; those are not
    part of the living name. A later name is its living name."""
    base, separator, suffix = node.name.rpartition("-")
    if separator and suffix.isdigit():
        return base.strip().lower()
    return node.name.strip().lower()


# ── THE SEAL: a sealed place asks for its code ───────────────────────────────

def _make_lock(node: SpatialNode, rng: random.Random,
               difficulty: int) -> Puzzle | None:
    """The question a sealed place asks: a tumbler code to deduce.

    This is the mechanic that makes the `locked` trait real (puzzles.gates
    shuts the way until it is solved). The seal once asked for a property
    of the place that holds it, so two sealed rooms in one region could ask
    the same thing; a code is drawn from the sealed place's own identity.
    The wording does not say where the reader stands: the seal never
    imprisons, so the reader may already be inside. Returns None when the
    node isn't locked.
    """
    if not node.properties.get("locked"):
        return None
    code, tries, length, symbols = classics.code_and_tries(rng, difficulty)
    return Puzzle(
        name=f"The Sealed {node.level}",
        kind=PuzzleKind.LOCK,
        prompt=(f"A tumbler seal keeps {node.name}. Its code is "
                f"{spell(length)} different digits, each from 1 to "
                f"{symbols}. Earlier hands left their tries and what the "
                f"seal answered. {classics.code_clauses(tries)}. Give "
                "the code."),
        answer=code,
        hints=classics.code_hints(code, difficulty),
        max_attempts=_ATTEMPTS_BY_DIFFICULTY[difficulty],
        difficulty=difficulty,
    )


# ── CAUSAL AUGURY (ADR-010): the world's dynamics as puzzle content ─────────
# The world-reading families teach structure; the Augury teaches DYNAMICS:
# predict how a disturbance rising from this node carries through its
# enclosing scales, under the law of the sky it climbs. The answer is the
# engine's own forecast (causality/forecast.py — pinned equivalent to the
# live bus), so solving one is a real act of understanding the physics.
#
# Election is a seed-pure hash BEFORE the weighted draw (the lock branch's
# pattern): elected nodes serve the Augury; everyone else falls through
# byte-identically to the puzzle they serve today. Every decline path runs
# before any rng consumption, so an elected node the family cannot serve
# (no law, Inverted flip, a cry that never sounds, no valid form) also
# falls through byte-identically.

_AUGURY_LEVELS = ("Region", "Room", "Object", "Molecule", "Atom",
                  "SubatomicParticle")
# ~10% of the inhabited scales; tuned against the ecology gate (ADR-010).
_AUGURY_ELECTION_RATE = 0.10

# Authored temperament lines — hint 1 teaches the law's character in the
# world's voice. Inverted is deliberately absent: the family declines there
# (flip sends the live act into children the ancestor chain cannot see, and
# on the staged both-arm path flip is a no-op — nothing Inverted to teach).
_LAW_TEMPERAMENT: dict[str, str] = {
    "Newtonian":     "Newtonian skies are strict: every step dims the cry "
                     "hard, and it dies young.",
    "Quantum":       "Quantum skies may let the cry pass a scale in "
                     "silence, undimmed, and sound beyond it.",
    "Fractal":       "Fractal skies are self-similar: every second step "
                     "keeps the cry's full voice.",
    "Probabilistic": "Probabilistic skies draw their own dimming — but the "
                     "same cry always draws the same.",
    "Recursive":     "Recursive skies echo: every third step returns the "
                     "cry at full voice.",
    "Viscous":       "Viscous skies carry the cry far, but slowly.",
    "Crystalline":   "Crystalline skies favor the climb: the lattice "
                     "transmits upward well.",
    "Tidal":         "Tidal skies surge and ebb: the dimming alternates "
                     "strong and weak.",
    "Threadbare":    "Threadbare skies are lossy: a step may simply fray, "
                     "and the cry ends there.",
    "Palindromic":   "Palindromic skies keep a mirrored rhythm: the "
                     "dimming reads the same forwards and back.",
    "Slow light":    "Slow-light skies dim the cry steadily; only the news "
                     "of it travels at a crawl.",
}


def _augury_elected(node: SpatialNode) -> bool:
    digest = hashlib.sha256(
        f"augury-election:{node.level}:{naming.node_key(node)}".encode(
            "utf-8")).digest()
    return (int.from_bytes(digest[:8], "big") / 2**64) < _AUGURY_ELECTION_RATE


def _make_causal_augury(node: SpatialNode, rng: random.Random,
                        difficulty: int) -> Puzzle | None:
    from causality.forecast import up_arm_forecast
    from causality.laws import law_for

    law = law_for(node)
    if law is None or law.flip or law.name not in _LAW_TEMPERAMENT:
        return None
    forecast = up_arm_forecast(node)
    terminus = forecast.terminus
    if terminus is None:
        return None  # the cry never sounds — nothing to predict here

    universe = next((a for a in _ancestors(node) if a.level == "Universe"),
                    None)
    if universe is None:
        return None

    # The first scale where the cry rings undimmed — as loud as at the
    # step before (a factor-1.0 hop; the Fractal sky's signature).
    rung = forecast.rung
    echo = next((rung[i] for i in range(1, len(rung))
                 if rung[i].strength == rung[i - 1].strength), None)

    # Valid question forms for THIS node's forecast, difficulty-shaped:
    # gentle auguries count the reach; harder ones name the terminus; the
    # hardest read the echo where one exists. All decline paths are above —
    # from here on rng consumption is safe. The rng-chosen form is tried
    # FIRST, then the remaining valid forms in deterministic order: a form
    # whose answer happens to leak (a reach count colliding with a shipped
    # danger figure, say) must not cost the node its Augury — form validity
    # is epoch-independent, so a node that can serve cleanly serves at
    # EVERY renewal epoch, and the family survives renewal by contract.
    living_words = ("before its lineage mark"
                    if naming.name_carries_address(node)
                    else "it is called by")
    forms = ["reach"] if difficulty == 1 else (
        ["reach", "terminus"] if difficulty == 2 else (
            ["terminus", "echo"] if echo is not None else ["terminus"]))
    preferred = forms.pop(rng.randrange(len(forms)))
    for form in [preferred, *forms]:
        temperament = _LAW_TEMPERAMENT[law.name]
        if difficulty <= 2:
            sky = f"This sky keeps {law.name} law."
        else:
            sky = (f"The sky over everything here is "
                   f"{_living_name(universe)}; its law is written on it, "
                   "for those who climb and read.")

        if form == "reach":
            answer = str(len(rung))
            prompt = (
                f"A cry rises from {node.name}, climbing the fold. {sky} "
                "Judge how far it carries: count the enclosing scales in "
                "which it still sounds before it fades, and answer with "
                "that count."
            )
            hints = [
                temperament,
                "Each enclosing scale dims the cry by its sky's law; "
                "below a twentieth of its birth voice, it is silence.",
                f"The count has {len(answer)} digit(s).",
            ]
        elif form == "terminus":
            if terminus.node.level == "Universe":
                # Naming the universe in the prompt would print the answer.
                sky = f"This sky keeps {law.name} law."
            answer = _living_name(terminus.node)
            prompt = (
                f"A cry rises from {node.name}, climbing the fold toward "
                f"the whole. {sky} Judge where it dies: return with the "
                "living name of the LAST enclosing scale in which it "
                "sounds."
            )
            hints = [
                temperament,
                f"The last scale it sounds in is a {terminus.node.level}; "
                f"its living name is the words {living_words}.",
                f"The first word begins with '{answer[0]}'.",
            ]
        else:
            answer = _living_name(echo.node)
            prompt = (
                f"A cry rises from {node.name}, climbing the fold. {sky} "
                "Somewhere above, the cry rings UNDIMMED — exactly as "
                "loud as at the step before. Return with the living name "
                "of the first such scale."
            )
            hints = [
                temperament,
                f"The undimmed ring sounds at a {echo.node.level}; its "
                f"living name is the words {living_words}.",
                f"The first word begins with '{answer[0]}'.",
            ]

        puzzle = Puzzle(
            name=f"The Causal Augury of the {node.level}",
            kind=PuzzleKind.PREDICTION,
            prompt=prompt,
            answer=answer,
            hints=hints,
            max_attempts=_ATTEMPTS_BY_DIFFICULTY[difficulty],
            difficulty=difficulty,
        )
        if not _answer_leaks(puzzle, node):
            return puzzle
    return None  # every form leaks for this node — another family serves


# ── Selector ─────────────────────────────────────────────────────────────────

# Which families each difficulty tier draws from, and their relative weights.
# No family is a staple: the largest weight is under a twelfth of the total,
# so a player walking the world meets a different kind of thinking at most
# places. The unscrambled word is a warm-up and stays in the gentle tiers.
# Every family here states all that its question needs; none sends the
# player to read a label somewhere else (the retired lookup families did).
_COMMON_WEIGHTS: list[tuple[str, int]] = [
    ("sequence", 3), ("carving", 3), ("resonance", 4),
    ("code", 4), ("witnesses", 4), ("arrivals", 4),
    ("measures", 3), ("cairns", 3), ("letter_sum", 3),
    ("riddle", 4), ("rhyme", 2), ("thread", 3), ("waking", 3),
    ("lamps", 4), ("slide", 2), ("paths", 3),
]
_FAMILY_WEIGHTS: dict[int, list[tuple[str, int]]] = {
    1: [("anagram", 3)] + _COMMON_WEIGHTS,
    2: [("anagram", 2)] + _COMMON_WEIGHTS,
    3: list(_COMMON_WEIGHTS),
    4: list(_COMMON_WEIGHTS),
}

_FAMILY_FN: dict[str, Callable[[SpatialNode, random.Random, int], Puzzle | None]] = {
    "anagram":    _make_anagram,
    "sequence":   _make_sequence,
    "carving":    _make_carving,
    "resonance":  _make_resonance,
    "code":       classics.make_codebreaker,
    "witnesses":  classics.make_witnesses,
    "arrivals":   classics.make_ledger,
    "measures":   classics.make_measures,
    "cairns":     classics.make_cairns,
    "letter_sum": classics.make_letter_sum,
    "riddle":     originals.make_riddle,
    "rhyme":      originals.make_rhyme,
    "thread":     originals.make_thread,
    "waking":     originals.make_waking,
    "lamps":      _make_lamps,
    "slide":      _make_slide,
    "paths":      _make_paths,
}


_DEALT_FAMILIES = frozenset({"riddle", "rhyme"})


def build_puzzle(node: SpatialNode, epoch: int = 0) -> Puzzle:
    """Generate this node's puzzle: fair, non-leaking, difficulty-tuned to the
    scale, and unique to the node. Deterministic in (node identity, epoch).

    `epoch` is the node's renewal count: when the world's entropy re-arms a
    solved node (see causality/wiring + PUZZLE_REARM), the epoch increments
    and the node grows a FRESH puzzle — new content, new name (so the
    solved-state of the old one doesn't apply), same per-node difficulty
    (difficulty is a character trait; content is what renews). Epoch 0 is
    byte-identical to the pre-renewal behavior.
    """
    rng = node_rng(node) if epoch == 0 else random.Random(int.from_bytes(
        hashlib.sha256(
            f"{node.level}:{naming.node_key(node)}:renewal:{epoch}".encode(
            )).digest()[:8],
        "big"))
    difficulty = node_difficulty(node)
    families = list(_FAMILY_WEIGHTS.get(difficulty, _FAMILY_WEIGHTS[2]))
    # A sealed place has one coherent meaning: its puzzle IS the seal, at
    # every renewal epoch. The seal draws from its own RNG domain, so the
    # code does not shift if the weighted families below change.
    if node.properties.get("locked"):
        lock_rng = random.Random(int.from_bytes(hashlib.sha256(
            f"seal:{node.level}:{naming.node_key(node)}:{epoch}"
            .encode()).digest()[:8], "big"))
        lock = _make_lock(node, lock_rng, difficulty)
        if lock is not None and not _answer_leaks(lock, node):
            return _finish(lock, node, lock_rng, epoch)
    # The Causal Augury (ADR-010): a seed-pure hash elects ~10% of the
    # inhabited scales to serve the dynamics-prediction family. The whole
    # augury path runs in its own deterministic RNG domain (the generator's
    # domain-separation idiom), so EVERY rejection — a decline, or the
    # leak screen — leaves the shared draw untouched and the node falls
    # through byte-identically: the re-pin's blast radius is exactly the
    # nodes that serve the family.
    if node.level in _AUGURY_LEVELS and _augury_elected(node):
        augury_rng = random.Random(int.from_bytes(hashlib.sha256(
            f"augury-content:{node.level}:{naming.node_key(node)}:{epoch}"
            .encode()).digest()[:8], "big"))
        augury = _make_causal_augury(node, augury_rng, difficulty)
        if augury is not None and not _answer_leaks(augury, node):
            return _finish(augury, node, augury_rng, epoch)
    # Try families in a node-seeded weighted-random order; the first that yields
    # a non-leaking puzzle wins. A family can decline (no instance with one
    # answer was found for this draw) or be rejected here if its answer happens
    # to surface in the prompt — e.g. the node name coincides with a numeric
    # sequence answer, or an authored riddle's answer is one of this place's
    # own properties.
    names = [n for n, _ in families]
    weights = [w for _, w in families]
    while names:
        pick = rng.choices(range(len(names)), weights=weights, k=1)[0]
        family = names.pop(pick)
        weights.pop(pick)
        if family in _DEALT_FAMILIES:
            # Dealt from an authored pool by position, not by the RNG, so
            # the renewal epoch is what makes a renewed place ask anew.
            puzzle = _FAMILY_FN[family](node, rng, difficulty, epoch)
        else:
            puzzle = _FAMILY_FN[family](node, rng, difficulty)
        if puzzle is not None and not _answer_leaks(puzzle, node):
            return _finish(puzzle, node, rng, epoch)

    # Every scale has a word bank and `_pick_word` already excludes any word in
    # the node's name or properties, so an anagram of a picked word cannot leak
    # (the answer appears only scrambled). Guaranteed-clean fallback.
    return _finish(_make_anagram(node, rng, difficulty), node, rng, epoch)


def _finish(puzzle: Puzzle, node: SpatialNode, rng: random.Random,
            epoch: int) -> Puzzle:
    """Apply the node's prompt dressing and the renewal name suffix.

    Dressing weaves what the node IS into the puzzle's fiction. It is
    re-screened for answer leaks (a numeric answer could collide with a
    danger figure) and dropped, not the puzzle, on collision.
    """
    # A seal is read from its threshold, where the place's own conditions are
    # withheld, so its question is not dressed in one of them.
    dressing = "" if puzzle.kind is PuzzleKind.LOCK else _dress(node, rng)
    if dressing:
        dressed = copy.copy(puzzle)
        dressed.prompt = f"{dressing} {puzzle.prompt}"
        if not _answer_leaks(dressed, node):
            puzzle = dressed
    if epoch > 0:
        renewed = copy.copy(puzzle)
        renewed.name = f"{puzzle.name} · Renewal {epoch}"
        puzzle = renewed
    return puzzle
