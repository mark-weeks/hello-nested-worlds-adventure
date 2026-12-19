"""Image-prompt assembly for generated scene pictures.

Closes ADR-002 §2 — Structured prompt assembly. Each of the 11 hierarchy
scales has a baseline aesthetic register from `docs/design/game-design.md`,
a statement of what belongs in a picture at that scale and what never does,
and a translation of the node's own properties into things a picture can
show. The places directly inside the node are named as visible parts of the
scene. The node's legacy activity metadata layers mood modifiers on top. The
caller preserves the existing mixed-event window without loading its recorded
words; private operational chat never contributes.

The prompt is fully deterministic given (level, properties, history,
children); a short signature of the style-determining inputs is folded into
the cache key so visuals regenerate when the style would visibly change, not
just when raw history count crosses a 5-event bucket. Children are drawn as
the caller serves them and take no part in the signature: a later change to a
child does not retire its parent's picture.
"""
from __future__ import annotations

import hashlib
import re
from typing import Iterable

# The revision of the prompt's wording, part of every picture key: a picture
# made from an earlier wording is not served for this one.
PROMPT_REVISION = "sensory-v3"

# An image route refuses a prompt longer in bytes than its input bound
# (`openai_images.prepare`); the documented route sets that bound at 2000.
# The prompt sheds its optional lines to stay under this.
MAX_PROMPT_BYTES = 1600
MAX_CHILDREN = 6


# Per-level aesthetic baselines. Sourced from `docs/design/game-design.md`
# and extended to cover all 11 levels of the hierarchy.
HIERARCHY_STYLES: dict[str, str] = {
    "Multiverse":        "abstract, luminous, impossibly vast, fractal cosmology",
    "Universe":          "cosmic web, dark energy filaments, deep field astronomy",
    "Galaxy":            "dreamy, soft light, deep color",
    "Planetary System":  "orbital paths, multiple light sources, sweeping scale",
    "Planet":            "full-disc atmospheric, terrestrial, low-orbit perspective",
    "Region":            "painterly, atmospheric, grounded landscape",
    "Room":              "interior, bounded space, mood-lit",
    "Object":            "hyper-detailed, intimate, close-up, material-honest",
    "Molecule":          "structural diagram, geometric bonds, scientific illustration",
    "Atom":              "electron clouds, schematic, glowing nucleus",
    "SubatomicParticle": "particle traces, abstract energy, faint geometry",
}

_DEFAULT_STYLE = "in-world cinematic, atmospheric"

# What the picture is of, with its article.
_SUBJECTS: dict[str, str] = {
    "Multiverse":        "a multiverse, a whole of many universes",
    "Universe":          "a universe seen from outside its galaxies",
    "Galaxy":            "a galaxy seen whole from intergalactic space",
    "Planetary System":  "a planetary system, a star with its orbiting worlds",
    "Planet":            "a planet seen from orbit",
    "Region":            "a region of a planet's surface, a wide landscape",
    "Room":              "a room, seen from inside",
    "Object":            "a single object, seen close",
    "Molecule":          "a molecule",
    "Atom":              "an atom",
    "SubatomicParticle": "a subatomic particle",
}

# What belongs in the frame at each scale, and what would be the wrong size.
_SCALE_RULES: dict[str, tuple[str, str]] = {
    "Multiverse": (
        "universes as luminous bubbles or membranes in a void",
        "stars, planets, landscapes, buildings, plants, tools, furniture or people"),
    "Universe": (
        "galaxies as small glowing shapes, filaments and voids",
        "planet surfaces, landscapes, buildings, plants, tools, furniture or people"),
    "Galaxy": (
        "the whole arrangement of stars and dust against deep space",
        "planet surfaces, landscapes, buildings, plants, tools, furniture or people"),
    "Planetary System": (
        "a central star, planets, moons, orbits and belts in open space",
        "landscapes, buildings, plants, tools, furniture or people"),
    "Planet": (
        "one globe with its atmosphere, clouds, seas, continents and moons",
        "ground-level scenery, single buildings, tools, furniture or people"),
    "Region": (
        "terrain, sky, weather, vegetation and distant structures",
        "planets seen from space, galaxies, interiors, close-up objects, molecules or atoms"),
    "Room": (
        "walls, floor, ceiling, doorways, light and the things kept in the room",
        "open landscapes, planets, galaxies, molecules or atoms"),
    "Object": (
        "one made thing filling the frame against a plain, shallow background",
        "landscapes, planets, galaxies, whole rooms or people"),
    "Molecule": (
        "atoms as spheres joined by bonds, floating in an abstract field",
        "everyday objects, plants, tools, rooms, landscapes, planets or people"),
    "Atom": (
        "a nucleus, electron shells or clouds and emitted light in an abstract field",
        "everyday objects, plants, tools, rooms, landscapes, planets or people"),
    "SubatomicParticle": (
        "a point of energy, tracks, fields and interference patterns",
        "everyday objects, plants, tools, rooms, landscapes, planets or people"),
}


def _count_kinds(history: Iterable[dict]) -> dict[str, int]:
    counts: dict[str, int] = {}
    for h in history:
        kind = h.get("type") or ""
        counts[kind] = counts.get(kind, 0) + 1
    return counts


# ripple_score sits on [0, 1] (clamped in CausalityBus._fire). 0.5 is reached
# after roughly five full-strength events on the node; that's our threshold for
# the "high ripple weight" register the design doc calls out.
RIPPLE_UNSTABLE_THRESHOLD: float = 0.5


def derive_modifiers(properties: dict, history: list[dict],
                     ripple_score: float = 0.0) -> list[str]:
    """Return style tags from properties and legacy type/speaker metadata only.

    Mirrors the property→signal matrix in `docs/design/game-design.md`.
    Order is stable so callers can hash the result for cache keying.

    `ripple_score` is the persisted cumulative causal pressure for this node
    (loaded from `node_runtime_state`); when it crosses the unstable threshold
    the visual register tips into psychedelic territory. This replaces the
    earlier total-mutation-count proxy now that the real signal survives the
    per-request world rebuild.
    """
    counts = _count_kinds(history)

    # Pristine: no recorded interactions and no accumulated ripple yet →
    # undisturbed, nothing else applies. The wording describes the absence of
    # visitors only, so the place's own properties still decide its look.
    if not counts and ripple_score <= 0.0:
        return ["quiet, undisturbed, no trace of visitors"]

    mods: list[str] = []

    # Heavy AI agent activity (≥5 visits) → surreal.
    if counts.get("AGENT_VISIT", 0) >= 5:
        mods.append("surreal, geometry-distorted")

    # Conflict / danger history.
    if counts.get("DANGER_ALERT", 0) >= 1:
        mods.append("noir, chiaroscuro, shadow-heavy")

    # Player cooperation: ≥2 distinct human speakers.
    speakers = {
        h.get("player") for h in history
        if h.get("type") in ("PLAYER_SPEAK", "PLAYER_CHAT") and h.get("player")
    }
    if len(speakers) >= 2:
        mods.append("warm, impressionist, layered")

    # Puzzle node — either marked-as-puzzle or solved-here.
    if properties.get("has_puzzle") or counts.get("PUZZLE_SOLVED", 0):
        mods.append("Escher-like, geometric, op art")

    # Repeated puzzle failure → tension.
    if counts.get("PUZZLE_FAILED", 0) >= 2:
        mods.append("oppressive, claustrophobic")

    # Corrupted node (object property).
    if properties.get("condition") == "corrupted":
        mods.append("glitch art, dark expressionist")

    # High accumulated ripple — the design doc's "high ripple weight."
    if ripple_score >= RIPPLE_UNSTABLE_THRESHOLD:
        mods.append("psychedelic, saturated, unstable")

    return mods


# ── Properties as things a picture can show ────────────────────────────────

# What a string must look like to be quoted: a few plain words, as every born
# value is. Anything with punctuation or digits is left out, not cleaned up.
_WORDS = re.compile(r"[A-Za-z][A-Za-z \-]{0,39}")
_LABEL = re.compile(r"[A-Za-z][A-Za-z0-9 ]{0,39}")
_ASPECT = re.compile(r"[A-Za-z][A-Za-z ,;'\-]{0,199}\.?")


def _text(properties: dict, key: str) -> str:
    """A short plain string property, or "": nothing else is quoted into a prompt."""
    value = properties.get(key)
    if not isinstance(value, str):
        return ""
    value = " ".join(value.split())
    return value if _WORDS.fullmatch(value) else ""


def _number(properties: dict, key: str) -> float | None:
    value = properties.get(key)
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return float(value)


def _a(phrase: str) -> str:
    """`phrase` behind its indefinite article."""
    return f"{'an' if phrase[:1].lower() in 'aeiou' else 'a'} {phrase}"


def _count(n: float, one: str, many: str) -> str:
    return f"one {one}" if int(n) == 1 else f"{int(n)} {many}"


_MULTIVERSE_THEMES = {
    "entropy":   "structures dissolving into haze at their edges",
    "expansion": "everything streaming outward from a bright centre",
    "paradox":   "impossible, overlapping geometries",
    "recursion": "the same shape repeating inside itself",
    "stillness": "utterly motionless, held in balance",
}
_STABILITY = {
    "stable":     "whole and steady",
    "fraying":    "fraying, with threads coming loose",
    "collapsing": "collapsing inward, tearing apart",
}
_GALAXY_SHAPES = {
    "elliptical": "a smooth, featureless oval glow of old golden stars, like a softly lit egg, "
                  "brightest at the centre and fading evenly to its edge",
    "spiral": "a disc with distinct spiral arms winding out from the centre",
    "barred spiral": "a straight luminous bar with spiral arms curling from its ends",
    "irregular": "ragged, lopsided clumps of stars with no centre and no symmetry",
    "ring": "one luminous ring of stars around a dark, nearly empty middle, like a wheel without spokes",
    "lenticular": "a smooth lens of stars seen edge-on, a thin featureless spindle with a central bulge",
    "shell": "a soft round glow wrapped in several faint nested arcs of starlight, "
             "like ripples spreading on still water",
    "tidal plume": "a compact body of stars with one long tidal plume trailing far to one side",
    "double core": "two separate bright cores side by side inside one shared oval haze of stars",
    "threadwork": "a loose web of thin stellar strands crossing each other, with knots of light where they meet",
}
# The one thing an image model draws for "galaxy" unless told otherwise. The
# round 5 playtest saw arms on an elliptical and a shell galaxy whose prompts
# only described their own form, so the other shapes rule the arms out.
_ARMED_SHAPES = frozenset({"spiral", "barred spiral"})
_NO_ARMS = "spiral arms, a pinwheel, a flat swirling disc or dark dust lanes"
_STAR_TYPES = {
    "yellow dwarf":     "a steady yellow star",
    "red dwarf":        "a small dim red star",
    "white dwarf":      "a tiny, fierce white star",
    "binary":           "two stars circling each other",
    "neutron star":     "a tiny, intensely bright neutron star",
    "blue giant":       "a huge blue-white star",
    "pulsar":           "a pulsar sweeping two narrow beams of light",
    "carbon star":      "a deep red, sooty carbon star",
    "brown dwarf":      "a dull, banded brown dwarf barely glowing",
    "cepheid variable": "a pulsing golden giant star",
}
_CONDITIONS = {
    "pristine":  "in perfect condition",
    "worn":      "worn smooth with use",
    "damaged":   "visibly cracked and damaged",
    "corrupted": "warped and corrupted, parts of it wrong",
}
_LIGHTING = {
    "bright":     "brightly and evenly lit",
    "dim":        "dimly lit",
    "dark":       "almost dark, lit by a single faint source",
    "flickering": "lit by an unsteady, flickering light",
}
_ELEMENT_NAMES = {
    "H": "hydrogen", "C": "carbon", "N": "nitrogen", "O": "oxygen",
    "Si": "silicon", "Fe": "iron", "Xe": "xenon", "Au": "gold",
    "Pb": "lead", "U": "uranium",
}
_SPINS = {"up": "spinning upward", "down": "spinning downward",
          "superposed": "in two spin states at once, doubled and ghosted"}


def _show_multiverse(p: dict) -> list[str]:
    out = []
    if _text(p, "membrane"):
        out.append(f"enclosed in {_a(_text(p, 'membrane'))} membrane")
    if p.get("theme") in _MULTIVERSE_THEMES:
        out.append(_MULTIVERSE_THEMES[p["theme"]])
    if p.get("stability") in _STABILITY:
        out.append(_STABILITY[p["stability"]])
    return out


def _show_universe(p: dict) -> list[str]:
    out = []
    if _text(p, "light_temper"):
        out.append(f"{_text(p, 'light_temper')} light")
    if _text(p, "laws_of_physics"):
        out.append(f"matter arranged by {_text(p, 'laws_of_physics').lower()} physics")
    dark = _number(p, "dark_matter_ratio")
    if dark is not None:
        out.append("mostly darkness with sparse glowing filaments" if dark >= 0.6
                   else "densely luminous" if dark <= 0.3
                   else "light and dark in even measure")
    return out


def _show_galaxy(p: dict) -> list[str]:
    out = []
    shape = _text(p, "shape")
    if shape:
        out.append(_GALAXY_SHAPES.get(shape, f"{shape} in shape"))
    if _text(p, "dust"):
        pattern = "lanes" if shape in _ARMED_SHAPES else "haze"
        out.append(f"{_text(p, 'dust')} dust {pattern}")
    density = _number(p, "star_density")
    if density is not None:
        out.append("densely packed with stars" if density >= 350
                   else "thinly scattered with stars" if density <= 150
                   else "moderately starry")
    mass = _number(p, "black_hole_mass_solar")
    if mass is not None and mass >= 5_000_000:
        out.append("a tiny dark point surrounded by concentrated starlight")
    return out


def _show_system(p: dict) -> list[str]:
    out = []
    if p.get("star_type") in _STAR_TYPES:
        out.append(f"{_STAR_TYPES[p['star_type']]} at the centre")
    if p.get("asteroid_belt") is True:
        out.append("a visible asteroid belt")
    tilt = _number(p, "ecliptic_tilt_deg")
    if tilt is not None and tilt >= 15:
        out.append("orbits steeply tilted")
    return out


def _show_planet(p: dict) -> list[str]:
    out = []
    sky = _text(p, "sky")
    if sky == "milk white":
        out.append("a luminous milk white atmosphere with a bright white rim")
    elif sky:
        out.append(f"{_a(sky)} atmosphere visible around the rim of the globe")
    if _text(p, "biome"):
        out.append(f"{_a(_text(p, 'biome'))} surface")
    moons = _number(p, "moons")
    if moons is not None:
        out.append("no moons" if moons < 1 else _count(moons, "moon", "moons") + " nearby")
    if p.get("inhabited") is True:
        out.append("clusters of city lights")
    elif p.get("inhabited") is False:
        out.append("an uninhabited surface without artificial lights")
    return out


# Only these terrains can retain structures without a settlement. Keep the
# pictured traits and the scale exclusions in agreement.
_REMNANT_TERRAINS = ("ruins", "urban")


def _show_region(p: dict) -> list[str]:
    out = []
    terrain = _text(p, "terrain")
    if terrain == "urban" and p.get("has_settlement") is False:
        out.append("the abandoned street grid of a former urban centre")
    elif terrain:
        out.append(f"{terrain} terrain")
    if _text(p, "weather"):
        out.append(f"{_text(p, 'weather')} weather")
    danger = _number(p, "danger_level")
    if danger is not None:
        if danger >= 8:
            out.append("hazardous and menacing")
        elif danger <= 3:
            out.append("calm and safe")
    if p.get("has_settlement") is True:
        out.append("a small settlement in the middle distance")
    elif p.get("has_settlement") is False:
        if terrain in _REMNANT_TERRAINS:
            out.append("no settlement or inhabited buildings")
        else:
            out.append("no settlement or standing buildings")
    return out


def _show_room(p: dict) -> list[str]:
    out = []
    if p.get("lighting") in _LIGHTING:
        out.append(_LIGHTING[p["lighting"]])
    if _text(p, "air"):
        out.append(f"air {_text(p, 'air')}")
    ceiling = _number(p, "ceiling_m")
    if ceiling is not None:
        if ceiling >= 15:
            out.append("a very high, lofty ceiling")
        elif ceiling <= 3:
            out.append("a low ceiling")
    exits = _number(p, "exits")
    if exits is not None and exits >= 1:
        out.append(_count(exits, "doorway", "doorways"))
    return out


def _show_object(p: dict) -> list[str]:
    out = []
    if _text(p, "material"):
        out.append(f"made of {_text(p, 'material')}")
    if _text(p, "surface"):
        out.append(f"its surface {_text(p, 'surface')}")
    if p.get("condition") in _CONDITIONS:
        out.append(_CONDITIONS[p["condition"]])
    age = _number(p, "age_years")
    if age is not None:
        if age >= 10_000:
            out.append("unmistakably ancient")
        elif age <= 50:
            out.append("recently made")
    weight = _number(p, "weight_kg")
    if weight is not None:
        if weight >= 200:
            out.append("massive and heavy")
        elif weight <= 1:
            out.append("small enough to hold in one hand")
    return out


def _show_molecule(p: dict) -> list[str]:
    out = []
    if _text(p, "geometry"):
        out.append(f"{_text(p, 'geometry')} in structure")
    bonds = _number(p, "bond_count")
    if bonds is not None and bonds >= 1:
        out.append(_count(bonds, "visible bond", "visible bonds"))
    if _text(p, "compound_type"):
        out.append(f"{_a(_text(p, 'compound_type'))} compound")
    if p.get("reactive") is True:
        out.append("bonds glowing and restless")
    elif p.get("reactive") is False:
        out.append("settled and inert")
    return out


def _show_atom(p: dict) -> list[str]:
    out = []
    element = _ELEMENT_NAMES.get(p.get("element"))
    number = _number(p, "atomic_number")
    if element:
        out.append(f"an atom of {element}")
    if number is not None and number >= 1:
        out.append("many crowded electron shells" if number >= 40
                   else "several electron shells" if number >= 10
                   else "a few simple electron shells")
    if _text(p, "glow"):
        out.append(f"glowing {_text(p, 'glow')}")
    if p.get("ionized") is True:
        out.append("ionized, shedding a spark of charge")
    return out


def _show_particle(p: dict) -> list[str]:
    out = []
    if _text(p, "particle_type"):
        out.append(_a(_text(p, 'particle_type')))
    if p.get("spin") in _SPINS:
        out.append(_SPINS[p["spin"]])
    charge = _number(p, "charge")
    if charge is not None:
        out.append("positively charged, warm-toned" if charge > 0
                   else "negatively charged, cool-toned" if charge < 0
                   else "neutral, colourless")
    coherence = _number(p, "coherence")
    if coherence is not None:
        if coherence >= 0.7:
            out.append("sharp and well defined")
        elif coherence <= 0.3:
            out.append("smeared and uncertain")
    return out


_SHOWN = {
    "Multiverse": _show_multiverse, "Universe": _show_universe,
    "Galaxy": _show_galaxy, "Planetary System": _show_system,
    "Planet": _show_planet, "Region": _show_region, "Room": _show_room,
    "Object": _show_object, "Molecule": _show_molecule, "Atom": _show_atom,
    "SubatomicParticle": _show_particle,
}

# The properties each scale turns into picture terms, or sets aside because
# nothing about them can be seen. Everything else is listed in plain words.
_HANDLED: dict[str, frozenset] = {
    "Multiverse": frozenset({"membrane", "theme", "stability", "age_billion_years",
                             "hum_period_years"}),
    "Universe": frozenset({"light_temper", "laws_of_physics", "dark_matter_ratio",
                           "dominant_faction", "vacuum_hum_hz"}),
    "Galaxy": frozenset({"shape", "dust", "star_density", "black_hole_mass_solar",
                         "drift_kmps"}),
    "Planetary System": frozenset({"star_type", "asteroid_belt", "ecliptic_tilt_deg",
                                   "planet_count", "habitable_zone", "resonance"}),
    "Planet": frozenset({"biome", "sky", "moons", "inhabited", "population",
                         "gravity", "day_length_hours"}),
    "Region": frozenset({"terrain", "weather", "danger_level", "has_settlement",
                         "faction_control", "extent_km"}),
    "Room": frozenset({"lighting", "air", "ceiling_m", "exits", "has_puzzle",
                       "locked", "contains_npc"}),
    "Object": frozenset({"material", "surface", "condition", "age_years",
                         "weight_kg", "interactive"}),
    "Molecule": frozenset({"geometry", "bond_count", "compound_type", "reactive",
                           "mass_amu"}),
    "Atom": frozenset({"element", "atomic_number", "glow", "ionized", "resonance_nm"}),
    "SubatomicParticle": frozenset({"particle_type", "spin", "charge", "coherence",
                                    "tendency"}),
}


# Flags that actions set after birth, as what they leave to see. A flag that
# is false, or one with no entry here, puts nothing in the picture.
_MARKS: dict[str, str] = {
    "kindled":    "new stars flaring where it was kindled",
    "aligned":    "its orbits drawn into a single plane",
    "warded":     "calm and tended, faint ward lines traced across it",
    "disturbed":  "recently disturbed, its surface unsettled",
    "seeded":     "new growth taking hold",
    "fractured":  "broken open along a clean fracture",
    "stabilized": "steadied and braced",
    "calibrated": "finely adjusted, every part true",
    "attuned":    "softly resonant, with a faint steady glow",
    "catalyzed":  "caught mid-reaction, its bonds sparking",
}


def visual_traits(level: str, properties: dict) -> list[str]:
    """The node's own properties as things a picture at its scale can show."""
    show = _SHOWN.get(level)
    traits = show(properties) if show else []
    return traits + [term for flag, term in _MARKS.items() if properties.get(flag) is True]


# ── The places inside this one ─────────────────────────────────────────────

# How a parent's picture introduces its children, and the plain noun for one.
_CHILD_FRAMES: dict[str, tuple[str, str]] = {
    "Multiverse":       ("Floating within it, as separate luminous bubbles, {n}: {list}.",
                         "universe"),
    "Universe":         ("Standing out among its filaments, {n}: {list}.", "galaxy"),
    "Galaxy":           ("Make {n} stand out as well-separated bright points among the stars: {list}.",
                         "star system"),
    "Planetary System": ("Orbiting the star, each clearly visible, {n}: {list}.", "planet"),
    "Planet":           ("On its visible face, {n}: {list}.", "distinct region"),
    "Region":           ("Standing in the landscape, seen from outside, {n}: {list}.",
                         "built place"),
    "Room":             ("Standing in the room, each clearly visible, {n}: {list}.", "object"),
    "Object":           ("Its surface, seen closely, carries fine patterning of {n}: {list}.",
                         "molecular structure"),
    "Molecule":         ("It is built from {n}, drawn as distinct spheres: {list}.", "atom"),
    "Atom":             ("Within it, as distinct points of energy, {n}: {list}.", "particle"),
}


def _plural(noun: str) -> str:
    return noun[:-1] + "ies" if noun.endswith("y") else noun + "s"


def _child_phrase(level: str, name: str, properties: dict) -> str:
    """One child in a few words, from its own leading visible properties."""
    p = properties if isinstance(properties, dict) else {}
    if level == "Universe":
        return f"one of {_text(p, 'light_temper')} light" if _text(p, "light_temper") else "a universe"
    if level == "Galaxy":
        shape, dust = _text(p, "shape"), _text(p, "dust")
        return " ".join(filter(None, [_a(f"{shape} galaxy".strip()),
                                      f"with {dust} dust" if dust else ""]))
    if level == "Planetary System":
        return _STAR_TYPES.get(p.get("star_type"), "a star with its worlds")
    if level == "Planet":
        biome, sky = _text(p, "biome"), _text(p, "sky")
        return " ".join(filter(None, [_a(f"{biome} world".strip()),
                                      f"under {_a(sky)} sky" if sky else ""]))
    if level == "Region":
        return f"{_text(p, 'terrain')} terrain" if _text(p, "terrain") else "a region"
    if level == "Room":
        # A room's kind is the last word of its born name (Gallery, Chapel).
        kind = name.split()[-1].lower() if isinstance(name, str) and name.split() else "chamber"
        light = _LIGHTING.get(p.get("lighting"), "")
        return _a(kind) + (f", {light}" if light else "")
    if level == "Object":
        kind = name.split()[-1].lower() if isinstance(name, str) and name.split() else "object"
        detail = ", ".join(filter(None, [
            f"of {_text(p, 'material')}" if _text(p, "material") else "",
            _CONDITIONS.get(p.get("condition"), "")]))
        return _a(kind) + (f" {detail}" if detail else "")
    if level == "Molecule":
        return f"{_text(p, 'geometry')} forms" if _text(p, "geometry") else "a molecule"
    if level == "Atom":
        element = _ELEMENT_NAMES.get(p.get("element"), "")
        glow = _text(p, "glow")
        return " ".join(filter(None, [element or "an atom", f"glowing {glow}" if glow else ""]))
    if level == "SubatomicParticle":
        return _a(_text(p, "particle_type")) if _text(p, "particle_type") else "a particle"
    return ""


def _children_line(level: str, children: Iterable, *, without_settlement: bool = False) -> str:
    frame = _CHILD_FRAMES.get(level)
    if without_settlement:
        # A room still exists without a settlement. Show its entrance in
        # the land, without asking for the outline of an entire building.
        frame = ("Cut directly into the terrain, {n}: {list}.", "isolated opening")
    if frame is None:
        return ""
    phrases = []
    for child in children or ():
        props = getattr(child, "properties", {})
        if without_settlement and getattr(child, "level", "") == "Room":
            lighting = _text(props, "lighting") if isinstance(props, dict) else ""
            light = _LIGHTING.get(lighting)
            phrase = f"an opening, {light}" if light else "a narrow entrance"
        else:
            phrase = _child_phrase(getattr(child, "level", ""), getattr(child, "name", ""), props)
        if phrase:
            phrases.append(phrase)
    if not phrases:
        return ""
    template, noun = frame
    total = len(phrases)
    count = f"one {noun}" if total == 1 else f"{total} {_plural(noun)}"
    shown = phrases[:MAX_CHILDREN]
    listed = "; ".join(shown)
    if total > len(shown):
        listed += f"; and {total - len(shown)} more, fainter"
    return template.format(n=count, list=listed)


# ── Assembly ───────────────────────────────────────────────────────────────

def _prop_pairs(properties: dict, limit: int = 32) -> list[tuple[str, object]]:
    """Stable, capped property listing for prompt + signature.

    `aspect` is excluded — it gets its own dedicated prompt line.
    """
    return sorted(
        (k, v) for k, v in properties.items() if k != "aspect"
    )[:limit]


def _other_details(level: str, properties: dict) -> str:
    """Scalar state this module has no picture terms for, in plain words."""
    handled = _HANDLED.get(level, frozenset())
    out = []
    for key, value in _prop_pairs(properties):
        label = str(key).replace("_", " ")
        if key in handled or key in _MARKS or not _LABEL.fullmatch(label):
            continue
        # A flag says nothing a picture can use; text is quoted only as plain words.
        if isinstance(value, bool) or isinstance(value, (dict, list)) or value is None:
            continue
        if isinstance(value, str) and not _WORDS.fullmatch(" ".join(value.split())):
            continue
        out.append(f"{label}: {value}")
    return ", ".join(out)


def assemble_prompt(level: str, name: str, properties: dict,
                    history: list[dict], ripple_score: float = 0.0,
                    children: Iterable = ()) -> str:
    """Build the full text prompt sent to the image model for one scene.

    `name` identifies the node for the caller and is not put into the prompt.

    `children` are the places directly inside this one (anything with
    `level`, `name` and `properties`); they are named as visible parts of
    the scene. Optional lines are shed, least important first, to keep the
    prompt inside `MAX_PROMPT_BYTES`.
    """
    baseline  = HIERARCHY_STYLES.get(level, _DEFAULT_STYLE)
    modifiers = derive_modifiers(properties, history, ripple_score)
    subject   = _SUBJECTS.get(level, _a(str(level).lower()))
    rules     = _SCALE_RULES.get(level)
    shape = _text(properties, "shape") if level == "Galaxy" else ""
    if shape:
        # The shape leads: it is the first thing said about the picture.
        subject = f"{_a(shape)} galaxy seen whole from intergalactic space"
        if shape not in _ARMED_SHAPES:
            rules = (rules[0], f"{_NO_ARMS}, {rules[1]}")
    without_settlement = level == "Region" and properties.get("has_settlement") is False
    if without_settlement:
        # Allow underground and drowned terrain, as well as open landscapes.
        subject = "a wide view of one region of a planet"
        remnants = _text(properties, "terrain") in _REMNANT_TERRAINS
        exclude = "inhabited buildings" if remnants else "buildings"
        rules = ("terrain and local atmospheric conditions", f"{exclude}, towns, {rules[1]}")

    # The born name is left out on purpose. Its words (Anchor, Bell, Lantern)
    # are drawn literally by an image model, at every scale.
    opening = [f"A picture of {subject}.", f"Style: {baseline}."]
    traits = visual_traits(level, properties)
    # A room's or an object's kind is the last word of its born name (Gallery,
    # Instrument): the one word of the name that says what to draw.
    kind = name.split()[-1].lower() if isinstance(name, str) and name.split() else ""
    if level in ("Room", "Object") and kind.isalpha():
        traits = [_a(kind), *traits]
    shown = f"What it looks like: {'; '.join(traits)}." if traits else ""
    inside = _children_line(level, children, without_settlement=without_settlement)
    # The node's unique sensory line — the same aspect the voice speaks and
    # the sound layer textures from — anchors the imagery to THIS node. Its
    # materials are earthly at every scale, so it is offered as texture.
    aspect = properties.get("aspect")
    texture = (f"Its character, as light, colour and texture at this scale and "
               f"never as literal objects: {aspect}"
               if isinstance(aspect, str) and _ASPECT.fullmatch(aspect) else "")
    mood = f"Mood: {'; '.join(modifiers)}." if modifiers else ""
    other = _other_details(level, properties)
    details = f"Other details: {other}." if other else ""
    scale = (f"Scale: show {rules[0]}. Never show {rules[1]}." if rules else "")
    closing = "In-world, atmospheric, no text, no lettering, no UI elements."

    # Shed order: unnamed details, the mood, the texture line, the children.
    lines = {"inside": inside, "texture": texture, "mood": mood, "details": details}
    for shed in (None, "details", "mood", "texture", "inside"):
        if shed is not None:
            lines[shed] = ""
        parts = [p for p in (*opening, shown, *lines.values(), scale, closing) if p]
        if len(" ".join(parts).encode("utf-8")) <= MAX_PROMPT_BYTES:
            break
    return " ".join(parts)


_SIGNATURE_PROPS = 6


def _signature_pairs(properties: dict) -> list[tuple[str, object]]:
    """The coarse subset of state a generated image is cached on.

    The prompt reads every property, but a fresh generation is charged against
    a small daily budget, so the cache key follows only the first few scalar
    properties. Nested state (resonance echoes, waves) changes on every arrival
    and would otherwise turn each hop into a new paid image; the shared
    renderer reinterprets that live state on top of the stable plate.
    """
    return [(k, v) for k, v in _prop_pairs(properties)
            if not isinstance(v, (dict, list))][:_SIGNATURE_PROPS]


def style_signature(level: str, properties: dict,
                    history: list[dict], ripple_score: float = 0.0) -> str:
    """8-char hash of the style-determining inputs.

    Two inputs that produce the same style produce the same signature; two
    that produce visibly different styles produce different signatures. The
    server folds this into the image cache key so visuals refresh when the
    baseline, mood, aspect, a pictured trait or a leading scalar property
    changes, not on every material delta.
    """
    baseline  = HIERARCHY_STYLES.get(level, _DEFAULT_STYLE)
    modifiers = derive_modifiers(properties, history, ripple_score)
    pairs     = _signature_pairs(properties)
    traits    = visual_traits(level, properties)
    seed_str  = (f"{PROMPT_REVISION}|{baseline}|{'|'.join(modifiers)}|{pairs}"
                 f"|{'|'.join(traits)}|{properties.get('aspect', '')}")
    return hashlib.sha1(seed_str.encode("utf-8")).hexdigest()[:8]
