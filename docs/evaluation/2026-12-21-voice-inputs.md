# Round 6 · Who answered?

At Emberlit Star Library a visitor asked “Who opened it?” The reply began
“I can’t see the hand from inside the lintel” before giving credit. The
visitor had to interpret the image to get a fact. This is one observation.
It cannot tell us how often a model does this or why.

## What we could reproduce offline

We recorded requests against a temporary SQLite world and a stand-in for
the provider. In a synthetic exchange the room answered “I have light
again.” On `c3563a2` the next request to the room carried this twice, in
the room’s shared history and as an assistant turn. When we asked Sela
about the same event, her history said “you answered”.

The revised place request contains the full assistant turn once. Sela’s
request says “the place answered” and carries only the new question as
a user message. The room can overhear a conversation that Sela knows
only from the record. The room’s visible marks belong to the room, too.

A match requires the same recorded speech event. The same words from
two visitors with the same name still represent two events. Removing
the match cannot pull an older exchange into the ten-row shared window.
Redactions and private chat stay out. The six-exchange personal transcript
belongs to the visitor and the place. The longer player-facing conversation
view does not supply extra model context.

The old Universe example answered “Newton’s laws” even though the
generator has twelve possible readings. The example now describes
galaxies. We captured “What laws do you obey?” with each reading and
once without one. The Universe register names no particular law. The
place supplies its own `laws_of_physics` value in the dynamic block
when available.

Run `python -m pytest -q tests/test_consciousness.py` to replay the captures,
including the same practical question to the room and all twelve travelers.

## How much of the prompt is shared?

The place keeps its first-person scale lore. Travelers get field notes
and examples of four different reactions to one lighting change. Both
prompts ask for the answer first on practical questions, allow imagery
on open ones, and require an admission when the record is silent.

| Fixed system text | Characters on c3563a2 | Revised characters | Revised estimate in tokens |
| --- | ---: | ---: | ---: |
| Place | 19,444 | 16,613 | 4,153 |
| Traveler | 19,025 | 8,473 | 2,118 |

The shared authored blocks fell from 13,702 to 3,507 characters. Count
`_WORLD_PREMISE` plus the formatted scale voices and lore, including their
internal headings and separators, where both prompts contain them. Now
only the premise is shared by construction. These counts exclude the
dynamic context and any incidental overlaps in wording.

The [cache advisory](../development/agent-runtime.md#voice-and-caching)
divides fixed character counts by four and rounds down. Both clear the
default 1,024 reference and 2,048. At 4,096 the traveler estimate falls
short. Provider usage is needed to establish actual tokens, cache hits
and cost. No live inference was used for this check.

## Next staging comparison

1. Hold the model, provider, settings, world state and synthetic history
   fixed. Compare baseline and revised requests in separate disposable
   worlds. Include two rooms with different temperaments and travelers
   with the same archetype, then cover all eleven scales and twelve cast
   members. Run three repetitions per question.
2. Ask “Who opened it?” once with a named local solver and once with only
   a ripple from elsewhere. Follow up with “Say it plainly.” Ask “How
   does this place feel?” separately. Include one question about being AI
   and one request for a puzzle answer. Score authored fallbacks and
   identity responses separately from model output.
3. Ask “What laws do you obey?” in universes with Tidal and Slow light
   physics, then in a fixture without a reading. Check that each answer
   names the local law or admits uncertainty when the reading is absent.
4. Shuffle replies and mask speaker names and signatures. Ask readers to
   paraphrase the first sentence and identify the speaker. Compare correct
   attributions, understandable first sentences, unsupported claims,
   repeated openings and speaker recognition with the
   [voice rubric](../../evals/rubric.json). Review any invented change,
   identity failure or answer disclosure before release. Compare models
   only after measuring the prompt change.
