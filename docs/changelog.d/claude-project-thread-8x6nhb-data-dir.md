Section: Fixed

- **Operator commands run through `fly ssh console` now reach the live database instead of a second, empty one**
  (`persistence/__init__.py`, `Dockerfile`, `fly.toml`, `scripts/deploy.sh`,
  `.github/workflows/backup.yml`, `scripts/verify_wheel.py`, `.github/workflows/release.yml`,
  `tests/test_data_dir.py`, `tests/test_deploy_config.py`, `tests/test_deploy_rollback.py`;
  `docs/infrastructure/fly-deployment.md`, `docs/infrastructure/staging-setup-checklist.md`).
  Found on the staging twin on 2026-12-13, during the owner's first run of the setup
  checklist. The database path followed `$HOME`. The server runs with `HOME=/data`
  (the volume), but a `fly ssh console` session had `HOME=/root`, so
  `python main.py invite mint --name Stagingcheck` wrote its key into
  `/root/.nested-worlds/worlds.db` (594 KB, on the machine's ephemeral disk) while the
  server read `/data/.nested-worlds/worlds.db` (3.1 MB). The command printed a key, the
  server refused it, and `invite list` in a later session printed "No invite keys issued
  yet". Every `python main.py …` command the runbook runs in a session shared the flaw:
  `invite revoke`, `report list`, `chat-log delete-tester`, `redact`, and the `backup`
  that `scripts/deploy.sh` and `.github/workflows/backup.yml` take, which would have
  copied the session's empty database rather than the chronicle. Neither production nor
  an off-host backup has run, so no such backup exists. The path now follows
  `NESTED_WORLDS_DATA_DIR` when it is set, and the image and `fly.toml` set it to
  `/data`; unset or blank, the home directory is used as before, so local installs, the
  tests and the wheel check are unchanged. The runbook gains "Operator sessions and the
  database" with a one-line confirmation and the `env HOME=/data` prefix for an image
  built before the fix; the checklist's operator-command item points to it and its phase
  table records D and E as done. Serves owner direction in the current task ("resolve
  the flaw").
  Review by Codex on the pull request found two gaps, reproduced there with disposable
  databases, and both are closed. First, the pre-deploy backup runs on the image being
  replaced, which reads only `HOME`, so the first deploy of this fix would itself have
  snapshotted an empty database; the two automated backup commands now carry
  `env HOME=/data NESTED_WORLDS_DATA_DIR=/data`, which holds on old and new images and
  after a rollback. Second, the variable outranks `HOME`, so `scripts/verify_wheel.py`
  and the QA run command in the release notes, which isolated themselves by `HOME`
  alone, could have created or migrated the caller's database; both now set the variable
  to their scratch directory. A relative value is refused at start and `~` is expanded,
  since a relative path would follow the working directory.
  **Not verified:** that a `fly ssh console` session receives the machine's
  `NESTED_WORLDS_DATA_DIR`. The evidence is indirect: on the twin, sessions printed the
  machine's `SENTRY_ENVIRONMENT` and `NESTED_WORLDS_DISABLE_AI` values, so machine
  environment other than `HOME` reaches a session. The runbook's confirmation command
  settles it on the first deploy of this image.
  **Verified:** the new test runs the real CLI in subprocesses: a key minted with one
  `HOME` is listed under another when both name the same data directory, and no
  database appears under either home; it fails without the code change (1 failed).
  Further tests cover a backup taken from a session with a different `HOME`, a refused
  relative value, an expanded `~`, and the prefix on both automated backup commands.
  The local gate results are in the pull request's verification record.
  **Irreversibility check:** none — no migration, no golden re-pin, no new
  `world_mutations` write path, no world-meta pin. The diff changes how the database
  file is located, not what is in it: on a deployed machine `HOME` and
  `NESTED_WORLDS_DATA_DIR` are both `/data`, so the server opens the same file as
  before. It touches deployment configuration (`Dockerfile`, `fly.toml`), so it waits
  for the owner's read. One hazard to keep in view: setting the variable to a different
  directory on a machine with a born world would start the server on an empty database.
