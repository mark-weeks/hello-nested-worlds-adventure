Section: Added
Status: checklist B2: the evidence cell can say that optional PostHog analytics exists for the staging twin, off by default; `beta_metrics.py` is unchanged and still needs no third party
Status: README standing counts: `server/` gains two modules (`product_analytics.py`, `analytics_api.py`) if a module count is stated

- **Optional PostHog analytics for the staging twin: play events from the
  server and session replay from the `/app` client, both off unless two
  settings are present**
  (`server/product_analytics.py`, `server/analytics_api.py`,
  `server/handlers.py`, `server/__init__.py`, `persistence/__init__.py`,
  `frontend/src/analytics.js`, `frontend/src/main.jsx`,
  `frontend/src/components/TextPanel.jsx`, `frontend/package.json`,
  `static/app/`, `scripts/e2e_server.py`, `tests/test_product_analytics.py`,
  `frontend/src/__tests__/analytics.test.js`,
  `frontend/e2e/analytics.spec.js`, `README.md`,
  `docs/infrastructure/{fly-deployment,stack}.md`). Owner direction, 20 Dec:
  set up PostHog for staging, sending from both the browser and the server.
  With `NESTED_WORLDS_POSTHOG_KEY` and `NESTED_WORLDS_POSTHOG_HOST` unset,
  which is the default everywhere, nothing changes: no request leaves the
  server or the page, the page security policy is byte-for-byte what it was,
  and the browser does not download the SDK. A malformed value logs one
  warning and leaves analytics off; it cannot stop the boot, unlike a bad
  `SENTRY_DSN` today.
  The server sends the kind of each chronicle event a player authored, the
  place name and the player's credential hash (the chronicle's
  `actor_identity`), through one listener on the three existing chronicle
  writers. It sends no speech, chat, answers, display names or invite keys,
  and skips rows written by the world's agents and the entangled-twin echo.
  Events go to a bounded queue of 1,000 drained by one daemon thread to
  PostHog's capture API (`/i/v1/analytics/events`, read from PostHog's
  current reference on 20 Dec) over `urllib`, so there is no new Python
  dependency and a slow or absent PostHog drops events instead of holding a
  request.
  The browser learns the token, host and its own hashed id from
  `GET /analytics/config`, which sits behind the invite gate and the
  participation notice (428 before the notice is answered), then loads
  `posthog-js` 1.467.2 and its recorder from two chunks of this bundle
  (407 kB and 247 kB, 125 kB and 80 kB gzipped). The main chunk grows by
  1.4 kB. Every input is masked, the traveler chat log and chat lines in
  the event feed are blocked from the recording and from click capture,
  console and network recording are off, and an invite key or name in any
  address is removed before sending.
  Two things were found only by running the real bundle in Chromium under
  the served policy. The recorder builds a worker from a blob, which
  `script-src 'self'` refuses, so with analytics on the app page gains
  `worker-src 'self' blob:` as well as the PostHog hosts in `connect-src`;
  scripts still load from this server only. And the recorder gzips parts of
  each snapshot inside the JSON, so a test that searched the raw request for
  private text passed without proving anything; the browser test now unpacks
  every layer, and with the `ph-no-capture` class removed from the chat log
  it fails as it should. Canvas capture at PostHog's suggested 4 frames a
  second sent about 390 kB every two seconds from the scene; it is set to 2
  frames at half resolution and lower quality.
  Not verified here: delivery to PostHog itself. This environment cannot
  reach `us.i.posthog.com`, so the capture request is checked against a
  local stand-in and the browser against routed answers. The first real
  event and recording will be on the twin after the owner sets the two
  secrets.
  **Verified:** `./scripts/check.sh` on main at `6f47649` plus this batch:
  Ruff clean; Python 4,869 passed, 4 skipped and 1 failed, which stopped the
  script. The failure was this batch's own Vitest file tripping a source-text
  rule (`tests/test_frontend_contract.py` forbids the string `/world?seed=`
  anywhere under `frontend/src`, and a scrubbing example used it). After
  changing the example, that suite, the new server suite and the fragment
  check passed (88 tests), and the rest of the gate was run by hand in the
  script's order: Ruff clean, 444 Vitest in 30 files, bundle fresh,
  installed-wheel smoke passed. The full Python suite was not repeated after
  a one-line change to a JavaScript test. Playwright: 52 of 52 in
  `analytics`, `smoke`, `participation`, `chat-restore` and `account-menu`;
  the full browser suite was not run. The new server suite is 34 tests, the
  Vitest file 6, the browser file 2.
  CI's first browser run then failed the new recording test (215 of 216):
  `posthog-js` sends nothing from a browser it takes for a bot, and CI's
  headless shell names itself in its client-hint brands, which the test's
  disguise did not cover. Reproduced locally with the headless shell (failed),
  the test now presents ordinary brands, and both local browsers pass 2 of 2.
  A review asked for by the owner (a fresh pass by Claude Code, not the
  cross-agent review) found five things, all fixed here. A mistyped port in
  the host setting raised `ValueError` and stopped the boot, against this
  entry's own claim; it now leaves analytics off (three values added to the
  test). The line a player just sent to a place stayed on screen unblocked
  while the draft notice said typed text is left out; it is now blocked and
  the browser test asserts it. Recording kept running while a revised notice
  was in front of the player; the notice dialog now announces itself
  (`static/participation.js`), recording and events stop, and they resume
  only when the server again answers that analytics is on.
  `THIRD_PARTY_NOTICES.txt` lacked the eleven packages `posthog-js` brings
  into the bundle (2,409 lines added, none lost). And a 200 from PostHog was
  taken as delivery although its body can mark events `drop` or `retry`;
  drops are now logged and retries resent. After these: Ruff clean, 39
  tests in the server suite, 447 Vitest, bundle rebuilt, and the suites
  named in the pull request's verification record.
  **Irreversibility check:** none — no migration, no golden re-pin, no
  generator or era-bank change, no world-meta pin, and no new
  `world_mutations` write path: the three existing writers in
  `persistence/__init__.py` gain a notification after their insert, and
  `record_substance_transition`'s plain insert moved into an `else` with the
  same statement and values. Not a one-way door but for the owner's read:
  the diff changes a security header (the app page's `connect-src` and
  `worker-src`, only while analytics is on) and, once the owner sets the
  secrets, sends player activity and screen recordings to a third party,
  which the participation notice must state first (draft line in the
  runbook).
