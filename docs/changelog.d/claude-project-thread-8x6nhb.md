Section: Fixed

- **`fly.toml` declares its health check in the form flyctl reads, so the first staging deploy has a valid config**
  (`fly.toml`, `docs/infrastructure/fly-deployment.md`, `tests/test_deploy_config.py`).
  The owner's first run of the staging setup checklist (phase B) met a flyctl 0.5.33
  warning on `fly secrets set --stage`: "the config file ... is not valid: json: cannot
  unmarshal object into Go struct field Config.http_service.checks of type
  []*appconfig.ServiceHTTPCheck". The file used a named table,
  `[http_service.checks.health]`, which Fly's configuration reference accepts only under
  the top-level `[checks]` section; `http_service.checks` is an array of tables. The
  block is now `[[http_service.checks]]` and drops `type = "http"`, which is not a field
  of that check. The file had never been used for a deploy (0 runs of "Deploy staging"),
  and the config test asserted the named-table shape, so it passed on an invalid file.
  The test now requires a one-element list without a `type` key. The runbook's quoted
  copy of the block changes with it. Serves owner direction in the current task and
  admission-gate work that depends on a deployed twin.
  **Verified:** `tests/test_deploy_config.py`, 12 passed. flyctl was not run in the
  authoring session (Fly is not reachable from it); the owner validates with
  `fly config validate` before merge, recorded on the pull request.
  **Irreversibility check:** none — the diff changes a deploy config block, its quoted
  copy and one test. No generator, golden pin, migration, chronicle write path,
  world-meta pin or era bank is touched. It touches deployment configuration, so it
  waits for the owner's read.
