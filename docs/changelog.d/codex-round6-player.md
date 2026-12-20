Section: Fixed

- **Keep conversation, action and puzzle feedback beside the choice that caused it**
  (`frontend/src/components/`, `static/interventions.js`, `static/journal.js`,
  `static/identity.html`, `static/privacy.html`, rebuilt `static/app/`).
  Both Round 6 testers lost the previous reply. Choosing an inhabitant once
  moved the page 631 pixels. One panel now switches between recorded exchanges
  and group chat, with distinct drafts, audiences and a recording notice.
  Full terms and Identity have separate account pages. Four of seven freeform
  attempts matched in one session. The composer explains the local options,
  names exact actions and keeps declined text editable. Constellations show
  current credit, first lighting and a link to private Journal contributions.
  The owner-requested fixes also preserve a word puzzle's echoes on reload,
  fold sourced arrivals without losing their evidence, omit seal questions
  from the feed, show the pressure scale and redraw changed subjects locally.
  Grok Bot's clipped map card now fits at 1280 pixels.
  Review follow-up keeps an in-flight conversation busy across switches,
  hides the entire disclosure when no notice applies and supports keyboard
  or programmatic saves on both account forms. Event summaries and details
  use local time with the original UTC timestamp retained. The glossary now
  matches Conditions, and fully solved sets missing a first lighting explain
  how renewal can light them.
  **Verified:** 49 focused Chromium cases passed after review. The three
  account-form and notice cases also passed on the final code.
  457 Vitest tests passed, along with 122 focused action tests in
  Python. Chromium at 390 pixels against the companion credit changes showed
  two solves, one finish and three dated Journal links. A delayed image after
  a repair triggered no extra generation request. Initial CI revealed early
  transcript requests for a position-only guest and an account focus race.
  Seven focused Chromium cases passed after waiting for the participant and
  preserving the keyboard selection during profile load. Real model quality untested.
  **Irreversibility check:** none — no migration, new history write path,
  birth or golden change, world-meta pin or era bank. The chat link points
  to the existing server policy. Participation and moderation remain in force.
