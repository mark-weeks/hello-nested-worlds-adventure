Section: Changed

- **The Guide distinguishes shared progress from personal credit**
  (`static/guide.html`, `docs/design/visual-language.md`,
  `docs/evaluation/2026-12-20-round-6.md`). Neither Round 6 tester could
  track a set during play. Codex and Grok Bot also found that speech lost
  its context and local intention limits were unclear. This owner-requested
  follow-up explains the two audiences, 20 recorded turns, local actions,
  renewal and first finishes. It separates the changes from proposals for
  keepsakes, private milestones and voluntary comparisons.
  The Guide now names both credit lists, links directly to contributions,
  distinguishes starting an attempt from its effects and explains how a
  temporary world can lose progress. The companion client PR #232 keeps
  the Guide glossary and Conditions definitions together.
  **Verified:** 43 Python and 12 panel tests passed, including Guide HTTP
  and glossary checks. Checked both decision links.
  **Irreversibility check:** none — Guide and documentation only. No
  migration, write path, birth or golden change, world-meta pin or era bank.
