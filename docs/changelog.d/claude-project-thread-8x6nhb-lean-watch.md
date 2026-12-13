Section: Changed
Status: roadmap index: add "Owner decisions, 2026-12-13" (solo, lean watch; L1 to L7) beside the 20 November record
Status: checklist admission gate: the requirement-4 note "the second operator is to be named" no longer applies to the watch (L1)
Status: checklist admission gate: "Use a separate evidence record for each requirement" does not apply to the watch (L4)

- **The staging setup checklist is cut to a solo, lean watch, and the owner's direction is recorded**
  (`docs/roadmap/owner-decisions-2026-12-13.md`, `docs/infrastructure/staging-setup-checklist.md`).
  On 13 December the owner completed phases A and B of the checklist (first deploy from
  `b2bc6ad`) and, part-way through phase C, directed: "There is no designated second
  operator. This is a solo project. Stop adding so many governance layers and guardrails
  and cut to a reasonable scope." The new record (L1 to L7) amends the 20 November
  record for the watch only: one operator, no off-host backups on the disposable twin,
  a short retention statement with no promised destroy date and no research copy,
  a data-use sentence that names no single provider, six remaining requirements,
  and a list deferred to before the first cohort invitation. Two recorded texts already
  allowed the central cut: admission row 8's Watch column asks for no off-host backup,
  and O7 lets the twin run "without chat and Report, or without off-host backup"; the
  checklist had paraphrased O7 more strictly. The checklist drops from 366 lines to 188:
  phase C is deferred, phase F goes from 12 items to 7, and phases A and B are marked
  done. Spend limits, the model policy, call caps, the invite gate, the notice and the
  18+ question are unchanged. Serves owner direction in the current task.
  **Verified:** documentation only. `tests/test_beta_checklist_counts.py` and
  `tests/test_deploy_staging_workflow.py` pass; no test reads either changed document
  (`rg -F` on both basenames in `tests/` finds nothing); every relative link in the two
  documents resolves to a file and, where given, an anchor (script check). CI evidence
  for the head is on the pull request.
  **Irreversibility check:** none — Markdown under `docs/` only. No generator, golden
  pin, migration, chronicle write path, world-meta pin or era bank is touched. The
  record performs no act; the deferred items are owner acts before the cohort.
