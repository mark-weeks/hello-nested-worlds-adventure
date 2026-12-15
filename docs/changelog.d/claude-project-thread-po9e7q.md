Section: Changed
Status: checklist Y6: the evidence cites `static/score.js:25` and `static/score.js:191-192`; the minor mode is now chosen in `scoreDirection` and the change cue is `cueEvents`, both still without a text equivalent
Status: checklist D5: the eleven forms are now generative and react to state; artistic acceptance is still unverified by a listener

- **The score is generative and answers the state of each place, and the two smallest scales no longer sit in the ear's most sensitive band** (`static/score.js`,
  `static/media/score/`, `scripts/render_score_audition.mjs`, `frontend/src/__tests__/score.test.js`,
  `frontend/e2e/expressive.spec.js`, `docs/media/expressive-world.md`, `scripts/verify_wheel.py`).
  Owner direction after the 15 December staging test: the score was "simple and repetitive", with shrill
  voices reported on 13 December. The old score gave each scale one fixed sixteen-step rhythm over four
  shared eight-note shapes, had no sustained layer, and answered a change with a single harp note. Each
  place now owns a motif derived from its identity key, and every phrase is a variation of it (statement,
  answer, development, return) over a harmony that changes every four phrases; at least 12 of the first
  16 phrases differ at every scale and no two neighbours are equal. Every choice is a pure function of the
  place, its served state and the phrase counter, so the same place in the same state still plays the same
  music for every listener and in Replay History. The eleven forms, lead voices and titles are unchanged,
  as is the rule that the family is minor when polarity is negative or tension exceeds 0.6, so the place
  voices still describe what is heard. State is now continuous: tension picks among three modes in each
  family, clouds the sustained layer and removes the closing rest; energy shortens the beat by up to 11%
  and doubles the line; echo returns up to three fading repeats; woven adds a second part; scar, damage
  or a fraying membrane detune notes by up to 40 cents and drop some; lighting shapes the filter and
  weather adds an air layer at all eleven scales, where three had one. A change at the current place plays
  a four-note rising or falling figure in that scale's lead voice. Measured on 40-second offline renders
  of one calm place, old against new: the share of energy between 1 and 4 kHz fell from 91.1% to 7.1% at
  Atom, 90.3% to 9.3% at Subatomic Particle and 71.9% to 41.7% at Region; half-second windows below
  -50 dBFS fell from 43% to 0% at Room, 44% to 0% at Atom and 28% to 0% at Universe. Atom and Subatomic Particle are each written one
  octave lower, every voice is folded into a stated compass with a ceiling of
  MIDI 91, and fifteen more CC0 recordings from the same pinned VSCO 2 CE commit give each instrument but
  the horn two to four recorded pitches, so no note is played more than an octave from its recording. The
  recordings grow from 1.60 MB to 2.85 MB; the scale being heard loads first. `static/score.js` grows
  from 250 to 565 lines. Surprise: the first balance pass left Object 13 dB quieter than Universe and
  Universe silent a quarter of the time, because held notes fade from 55% of their length; a staggered
  horn entry and a third gesture corrected both. A second pass, after the owner asked
  whether the design met game-scoring practice, matched loudness: integrated loudness of the calm renders
  ran from -19.7 LUFS (Universe) to -26.2 LUFS (Atom), and a per-form `gain` now holds all eleven between
  -21.7 and -22.6 LUFS. The same pass gives every struck note a seeded variation in weight (plus or minus
  12%), filter (plus or minus 8%) and tuning (up to 4 cents), so a repeated recording is never identical.
  A third pass answered the two reviews of `f361063`. The change cue kept neither its direction nor its
  meaning: fitting each pitch separately folded the top note down in 12 of 44 scale and family
  combinations (Codex), and any change that raised neither energy nor echo played the falling figure
  (Claude Code). The figure is now moved by octaves as a whole, narrowed where an octave will not fit the
  voice, and a change that moves neither value plays a level two-note figure. The danger grace note is
  fitted to its voice's compass (it fell one semitone under it for six voices). For low-end devices only
  the scale being heard stays decoded, at most 15 of the 26 recordings where the second pass held all 26
  (about 66 MB of PCM by the reviewer's estimate); the compressed bytes of all 26 (2.9 MB) are held so
  arrival at another scale decodes without a download. Simultaneous voices are budgeted from the written
  score: doublings and echoes stop at 14 sounding notes, everything but the sustained layer at 24, where
  the reviewer counted peaks near 25. Loudness of the calm renders did not move. No device was profiled.
  Codex's second review found both limits leaky, and a fourth pass closed them: an echo written ahead of
  an earlier-starting note made the counter forget notes still sounding (19 overlapping where it saw 12),
  so intervals are now forgotten only when the transport passes them and overlaps are counted at the new
  note's start; and overlapping loads for scales already left ended with all 26 recordings decoded
  (60.4 MB against 12.2 MB), so each decode and each prune is now judged against the scale being heard.
  Not verified: nobody has listened. The renders were
  judged by measurement and spectrogram only, and a before-and-after listening page was given to the
  owner for the musical verdict.
  **Verified:** `./scripts/check.sh` passed on the first pass: Ruff clean, 4,676 Python passed and 4
  skipped, 347 Vitest passed, bundle fresh, installed-wheel smoke passed. After the second pass, which
  changed only `static/score.js`, its test, the render script and the rebuilt bundle, the affected checks
  were rerun: Ruff clean, 349 Vitest passed (31 in `score.test.js`, 23 of them new), the 31 tests of
  `tests/test_frontend_contract.py`, bundle rebuilt and committed, installed-wheel smoke, and
  `frontend/e2e/expressive.spec.js` under Chromium (13 passed). The third pass reran the same set: Ruff clean, 355 Vitest
  passed (37 in `score.test.js`, 29 of them new), the 31 contract tests, bundle rebuilt and committed,
  wheel smoke, and the 13 `expressive.spec.js` tests. The fourth pass reran it again: 357 Vitest passed
  (39 in `score.test.js`), contract, bundle, wheel and the 13 browser tests. The full Python suite was not repeated locally
  after the first pass, and the full Playwright suite was not run.
  **Irreversibility check:** none — no migration, no golden re-pin, no generator or era-bank edit, no new
  `world_mutations` write path and no world-meta pin; the diff is the browser score module, its tests,
  fifteen audio files, a developer render script and the text those make untrue. Reverting it restores
  the previous score.
