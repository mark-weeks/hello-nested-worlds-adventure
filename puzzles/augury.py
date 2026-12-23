"""Public rules for the Causal Augury, shared by the browser and CLI."""
from causality import MIN_STRENGTH
from causality.forecast import FALLBACK_DAMPENING
from causality.laws import PROFILES, LawProfile


def _upward_rule(law: LawProfile) -> str:
    shares = [f"{factor:.0%}" for factor in law.damp_up]
    if law.drawn:
        options = ", ".join(shares[:-1]) + " or " + shares[-1]
        return f"Each step keeps {options}. The pattern is fixed for that route."
    if len(shares) > 1:
        return "Keeps " + ", then ".join(shares) + ". Repeat in order."
    if law.tunnel_chance:
        return f"Keeps {shares[0]} or passes through silently at unchanged strength."
    if law.drop_chance:
        return f"Keeps {shares[0]} or breaks off before sounding."
    return f"Keeps {shares[0]} at each step."


def augury_rules() -> dict:
    # The same reference for every question. Harder prompts leave it to the
    # player to find the law of their universe (ADR-010).
    return {
        "summary": (
            "The cry starts at full strength. At each enclosing scale, apply "
            "the law to the remaining strength before counting a sound. "
            f"Below {MIN_STRENGTH:.0%} of its starting strength, the cry dies. "
            f"Above the universe, it keeps {FALLBACK_DAMPENING:.0%}."
        ),
        "laws": {name: _upward_rule(law) for name, law in sorted(PROFILES.items())
                 if not law.flip},
    }
