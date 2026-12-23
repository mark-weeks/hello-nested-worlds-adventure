import argparse
import logging
import re
import secrets
import sqlite3
import sys
from pathlib import Path

import persistence
from agents.agent import Agent
from multiverse import naming, store, wrap
from multiverse.generator import BREADTH_ENVELOPE, DEFAULT_WORLD_SEED
from multiverse.utils import apply_property_overrides, count_nodes, find_node
from puzzles.engine import PuzzleEngine

_log = logging.getLogger("nested_worlds.cli")
if not _log.handlers:
    _log.addHandler(logging.NullHandler())


def cmd_world(args):
    root = store.world_tree(seed=args.seed, max_depth=args.depth)
    print(root)
    node_count = count_nodes(root)
    persistence.save_world(args.seed, node_count, args.depth,
                           *BREADTH_ENVELOPE)
    print(f"[Saved: seed={args.seed}, {node_count} nodes]")


def cmd_agent(args):
    root = store.world_tree(seed=args.seed)
    apply_property_overrides(root, persistence.load_node_property_overrides(args.seed))
    agent = Agent(name=args.name, danger_threshold=args.danger_threshold, world_seed=args.seed)

    saved = persistence.load_agent_memory(args.name, args.seed)
    if saved:
        agent.memory = saved["visited_ids"]
        agent.scan_cursor = saved.get("scan_cursor")
        print(f"[Memory restored: {len(agent.memory)} nodes previously known]")

    agent.traverse(root, max_nodes=args.max_nodes)
    print(agent.report())

    events = [
        {"node": e.node_name, "level": e.level, "state": e.state.name, "action": e.action}
        for e in agent.log
    ]
    persistence.save_agent_run(args.name, args.seed, agent.fresh_count, events)
    persistence.save_agent_memory(args.name, args.seed, agent.memory,
        ((saved or {}).get("log_entries", []) + events)[-100:])
    if agent.scan_cursor:
        persistence.save_agent_scan_cursor(args.name, args.seed, agent.scan_cursor)
    print(f"[Memory saved: {len(agent.memory)} total nodes known]")


def cmd_puzzles(args):
    from puzzles.types import PuzzleResult

    root = store.world_tree(seed=args.seed)
    apply_property_overrides(root, persistence.load_node_property_overrides(args.seed))
    engine = PuzzleEngine(seed=args.seed)
    def walk(node):
        yield node
        for child in node.children:
            yield from walk(child)
    nodes = list(walk(root))
    puzzles = nodes  # Select first; do not open every future question on a CLI preview.
    if not puzzles:
        print("No puzzles found in this world. Try a different seed.")
        return

    limit = max(1, args.limit)
    print(f"Found {len(puzzles)} puzzle(s) in this world; "
          f"playing the first {min(limit, len(puzzles))} "
          f"(--limit to change, 'skip' to pass, Ctrl-D to stop).\n")
    epochs = persistence.count_rearms_by_node(args.seed)
    for node in nodes[:limit]:
        engine.attach_puzzles(node, epochs, persist=True, recursive=False)
        puzzle = engine.puzzle_for(node)
        # A question may ask about the place's address, which its name does
        # not carry (ADR-041 D3): show the place and its address first.
        address = naming.node_address(node)
        print(f"\n{node.name} ({node.level})"
              + (f", address {address}" if address else ""))
        result = engine.run_puzzle(puzzle)
        persistence.save_puzzle_result(args.seed, puzzle.name, result.name, puzzle.attempts)
        if result == PuzzleResult.UNSOLVED and puzzle.attempts == 0:
            # The player walked away without a single guess (EOF/quit) —
            # stop the tour instead of marching through every remaining node.
            break


def cmd_situation(args):
    from persistence.situations import install
    print(f"Opened situation {install(args.seed)} in world {args.seed}. Existing instances are preserved.")


def cmd_work_report(args):
    import json
    import sqlite3
    from persistence.recovery import format_report, work_report

    try:
        report = work_report(Path(args.db) if args.db else persistence._DB_PATH,
                             seed=args.seed, limit=args.limit)
    except (ValueError, sqlite3.Error) as exc:
        raise SystemExit(f"Work report unavailable: {exc}") from exc
    print(json.dumps(report, indent=2, sort_keys=True) if args.json else format_report(report))


def cmd_history(args):
    worlds = persistence.list_worlds()
    if not worlds:
        print("No worlds saved yet. Run the 'world' or 'agent' command to generate some.")
        return
    print(f"{'Seed':>8}  {'Created':>20}  {'Nodes':>8}  {'Depth':>6}")
    print("-" * 50)
    for w in worlds:
        print(
            f"{w['seed']:>8}  {w['created_at']:>20}"
            f"  {str(w['node_count'] or '?'):>8}  {str(w['max_depth'] or '?'):>6}"
        )
        for r in persistence.get_agent_runs(w["seed"]):
            print(f"          agent '{r['agent_name']}' — {r['nodes_visited']} nodes  ({r['started_at']})")
        for p in persistence.get_puzzle_results(w["seed"], limit=5):
            print(f"          puzzle '{p['puzzle_name']}' — {p['result'].lower()}"
                  f" in {p['attempts']} attempt(s)  ({p['recorded_at']})")

    memories = persistence.list_agent_memories()
    if memories:
        print("\nAgent memory:")
        print(f"  {'Agent':>16}  {'Seed':>8}  {'Known nodes':>12}  {'Last seen':>20}")
        print("  " + "-" * 62)
        for m in memories:
            print(f"  {m['agent_name']:>16}  {m['world_seed']:>8}  {m['node_count']:>12}  {m['updated_at']:>20}")


# The shape of a credential-derived actor identity: sha256(key)[:16], hex
# (server.handlers, persistence.participants). Conversation transcripts and
# /chronicle key on that value and on CLI display names alike.
_ACTOR_ID_SHAPE = re.compile(r"[0-9a-fA-F]{16}")


# Operator-facing CLI text, not a world voice: the screen is off, so play and
# speech into the hosted world stop until it is back on.
MODERATION_OFF_NAME_REFUSAL = (
    "Moderation is off, so no player name can be checked — play and speech "
    "into the hosted world are paused until it is back on.")


def _registered_name_refusal(name: str) -> str | None:
    """The refusal for a registered or revoked player's name, else None.

    Every spelling under `persistence.name_key` counts. A name stays
    taken after a rename or revocation.
    """
    wanted = persistence.name_key(name)
    if any(persistence.name_key(row["name"]) == wanted
           for row in persistence.claimed_player_names()):
        return (f"'{name}' is a registered player's name — choose another "
                "with --name.")
    return None


def _checked_player_name(raw: str | None, seed: int) -> str:
    """Return the trimmed `--name` a CLI session will record rows under.

    Shared by `play` and `speak`. Raises SystemExit, before anything is
    written, for a missing, non-UTF-8 or reserved agent name and, when the
    session writes the hosted canonical world, for a registered or revoked
    player's name, an invisible-text name or one `name_refusal` declines.
    """
    name = raw.strip() if raw else ""
    if not name:
        # CLI play and speak write PLAYER_SPEAK / SCALE_ACT rows into the same
        # permanent chronicle as everyone else; a nameless session would record an
        # unknown presence there. No anonymous gameplay (ADR-004 §7): require a
        # name so every recorded actor is known.
        raise SystemExit("A player name is required — pass --name <you>.")
    from server.handlers import _has_utf8_form
    if not _has_utf8_form(name):
        # An argv byte that is not UTF-8 arrives as a lone surrogate, which
        # no row can store; refuse it before a session writes anything.
        raise SystemExit("A player name must be plain text — pass --name <you>.")
    from agents.identities import canonical
    if canonical(name) is not None:
        # A CLI session writes to the same permanent chronicle as everyone
        # else; a server-owned agent name (the wandering cast, Scout, Observer)
        # would impersonate an agent there (world covenant). Reject it here
        # too. (ADR-004 §7 / reserved-names, agents/identities.py.)
        raise SystemExit(
            f"'{name}' is a reserved world name (one of the world's own "
            "agents) — choose another with --name.")
    from server.moderation import (NAME_UNAVAILABLE, name_refusal,
                                   writes_shared_chronicle)
    # Local multi-world mode is the operator terminal. A name is screened
    # only when this session writes the hosted canonical world.
    if writes_shared_chronicle(seed):
        # A registered player's name, in any spelling, would put this
        # session's rows in the chronicle under their name.
        refusal = _registered_name_refusal(name)
        if refusal:
            raise SystemExit(refusal)
        if _ACTOR_ID_SHAPE.fullmatch(name):
            # A CLI name is stored as the row's actor identity and as
            # data.identity, the same fields that hold a credential's
            # identity. A name in that shape could be a real player's, and
            # their next /speak would read this session's words as their own.
            raise SystemExit(
                f"'{name}' has the form of a player's credential identity — "
                "choose another with --name.")
        if not persistence.name_is_visible_text(name):
            # /register, the mint CLI and the keyless WebSocket join refuse
            # the same names: a control or invisible character, or nothing
            # visible, would put rows under a name that shows as another
            # name or as no one (ADR-004 §7: no anonymous gameplay).
            raise SystemExit("A player name must be visible text, with no "
                             "control or invisible characters — pass "
                             "--name <you>.")
        # name_refusal logs and counts each refusal once, so call it once.
        refusal = name_refusal(name)
        if refusal == NAME_UNAVAILABLE:
            # The screen is off and declines every name, in registration's
            # words ("choose another"). Nobody is registering here and no
            # other name would pass, so say what is happening.
            raise SystemExit(MODERATION_OFF_NAME_REFUSAL)
        if refusal:
            raise SystemExit(f"'{name}' — {refusal} Use --name.")
    return name


def cmd_play(args):
    import interface
    name = _checked_player_name(args.name, args.seed)
    interface.run_session(
        seed=args.seed,
        depth=args.depth,
        player_name=name,
    )


def cmd_serve(args):
    import server
    server.run(host=args.host, port=args.port)


def cmd_model_policy(args):
    """Validate operator policy locally, without activating or probing it."""
    import json
    from consciousness import model_policy

    try:
        policy = model_policy.check_file(args.policy)
        model_policy.validate_configuration(policy)
    except model_policy.ModelPolicyError:
        print("error: model policy configuration is invalid", file=sys.stderr)
        raise SystemExit(1) from None
    print(json.dumps({
        "configuration": model_policy.summary(policy),
        "remote_verified": False,
        "live_calls": False,
    }, sort_keys=True))


def cmd_models(args):
    """Print the resolved provider and model for each text task.

    Controlled mode reports this process's frozen route policy and the
    durable accounting stop instead; disabled routes resolve no adapter,
    and direct probes are refused. The rules below describe legacy mode.

    Each task names its provider (``NESTED_WORLDS_<TASK>_PROVIDER``, else
    ``NESTED_WORLDS_PROVIDER``, else ``anthropic``) and its model. ``--probe``
    makes one tiny live call per distinct provider and model id. It is off
    unless this flag is passed. Server startup, tests, and CI do not pass
    it. An unconfigured provider prints ``provider not configured`` and,
    with ``--probe``, ``skipped: provider not configured`` and exits 1.
    That path does not call the provider and does not echo the base URL or
    the key. A missing SDK for a task's provider exits with one line naming
    the optional extra, and does not probe. A blank or unknown provider
    name exits with one line before the report. A task that would use the
    default, on an adapter that does not supply one, is a hard problem:
    the report is printed and the process exits. That line names the task
    variable or ``NESTED_WORLDS_MODEL`` for node voice, inhabitant voice,
    and intention. Moderation names only its own variable. When the intent
    task's adapter's ``supports_json_schema`` is false, the intent row says
    structured outputs are off and intent calls will be refused. That note
    is not a hard problem. A non-integer or negative voice or image cap
    exits as well. Two valid caps that disagree print a warning and do
    not exit; the lower integer is what a request enforces.
    """
    from consciousness.model_check import (
        check_model_configuration, format_report, probe_distinct_models,
    )
    from server import guard
    from consciousness import model_dispatch, model_policy

    if model_policy.active():
        status = model_dispatch.operator_status()
        _print_model_control_status(status)
        if args.probe:
            raise SystemExit("models: controlled direct probes are unavailable")
        if status.get("stopped") or not status.get("policy_valid"):
            raise SystemExit("models: controlled model dispatch is stopped")
        return

    report = check_model_configuration()
    print(_with_schema_note(format_report(report)))
    _print_unconfigured_hint(report)
    if report.hard:
        raise SystemExit(report.failure_line())
    budget_warning = guard.budget_configuration_warning_line()
    if budget_warning:
        print(budget_warning)
    budget_line = guard.budget_configuration_line()
    if budget_line:
        print(budget_line)
        raise SystemExit(budget_line)
    if not args.probe:
        return
    failed = False
    for result in probe_distinct_models(report):
        print(result.line())
        failed = failed or not result.accepted
    if failed:
        raise SystemExit(1)


def cmd_voice_health(args):
    """Report how the world's voice and its shared-text screens have answered.

    Controlled mode also reports this process's frozen route policy and
    durable stop. An intentionally disabled route is not unconfigured;
    a control incident is a failure even without recent voice requests.
    Direct probes are refused in this mode.

    Reads the daily voice-outcome counters every player-facing voice surface
    writes (`server.observability.voice_outcome`): answered lines and each
    kind of quiet one, then any authored identity answers
    (`server.observability.identity_answer`), which never fail the check.
    Then the shared-text screen counters
    (`server.observability.moderation_outcome`): per surface (speech, agent
    voice, chat, Ideas, a published profile, a registered name, puzzle text,
    the CLI), every screen that logged a `moderation_call` line, then its
    outcomes other than allow. Classifier verdicts and every hold or decline
    are counted, including a hold decided before any classifier call by a
    switch, a cap or a budget; a clean line allowed without a classifier
    call is not. Exits 1
    when the window holds a failure an operator must fix (a provider error,
    a failed moderation screen, no provider slot within the wait, a
    server with no usable voice, or no usable moderation provider), when
    any screen failed to judge (`error`, `busy`, `undecided`, on any
    surface), when the model configuration has a hard problem (the check
    `models` and the server boot run), when a voice or image cap is not an
    integer or is negative (the same configurations `serve` refuses,
    including while the AI kill switch is on, because that switch does not
    disable `/image`), or when `--probe` is passed and the tiny live probe
    fails. Two valid caps that disagree are printed and do not fail the
    check; the lower integer is what a request enforces. A failed screen on a
    voice surface is counted in both sections, as the voice reason `screen`
    or `busy` and as the screen outcome; the two counts are reported
    separately. Limits (budgets, per-user caps, the disable switches) are
    reported and do not fail the check. Store errors are not counted (the
    store is what failed); they reach the ERROR log and Sentry. Run it on
    the host (`fly ssh console -C "python main.py voice-health"`) from
    whatever scheduler alerts the operator.
    """
    from consciousness import model_dispatch, model_policy, runtime
    from server import guard, observability

    summary = observability.voice_outcome_summary(days=args.days)
    print(f"Voice outcomes, last {args.days} UTC day(s), today included")
    failures = 0
    if not summary:
        print("  (no voice requests recorded)")
    for day in sorted(summary):
        print(day)
        for surface in observability.VOICE_SURFACES:
            counts = summary[day].get(surface, {})
            if not counts:
                continue
            quiet = ", ".join(
                f"{reason} {counts[reason]}"
                for reason in observability.VOICE_REASONS
                if reason != "ok" and counts.get(reason))
            print(f"  {surface:<12} answered {counts.get('ok', 0):>4}"
                  + (f"   quiet: {quiet}" if quiet else ""))
            failures += sum(counts.get(r, 0) for r in observability.VOICE_FAILURES)
    # Authored "I am an AI" answers are neither answered nor quiet voice
    # lines, and never a failure. Printed only when there are any.
    identity = observability.identity_answer_summary(days=args.days)
    for day in sorted(identity):
        counts = ", ".join(f"{surface} {identity[day][surface]}"
                           for surface in observability.VOICE_SURFACES
                           if identity[day].get(surface))
        print(f"{day} identity answers (authored, no voice call): {counts}")
    used = guard.effective_calls(guard.VOICE_BUCKET)
    cap, _cap_problems = guard.resolve_budget_cap(
        guard.VOICE_CAP_ENV, guard.ANTHROPIC_CAP_ENV, guard._DEFAULT_ANTHROPIC_DAILY)
    print(f"voice budget today: {used}/{cap} calls")
    if guard.ai_disabled():
        print(f"kill switch: {guard.DISABLE_AI_ENV}=1 (the world is quiet on purpose)")
    from server import moderation
    screen_failures = _report_screens(args.days)
    problems = []
    if failures:
        problems.append(f"{failures} voice failure(s) in the window")
    if screen_failures:
        problems.append(f"{screen_failures} screen failure(s) in the window")
    controlled = model_policy.active()
    if controlled:
        status = model_dispatch.operator_status()
        _print_model_control_status(status)
        if status.get("stopped") or not status.get("policy_valid"):
            problems.append("controlled model dispatch is stopped")
        for task, state in status.get("routes", {}).items():
            if state != "enabled":
                continue
            try:
                ready = runtime.configured(task)
            except (Exception, SystemExit):
                ready = False
            print(f"{task} provider: configured" if ready else f"{task} provider: NOT configured")
            if not ready:
                problems.append(f"no usable {task} provider")
    else:
        voice_tasks = (runtime.NODE_TASK, runtime.INHABITANT_TASK, runtime.INTENT_TASK)
        ready = all(runtime.configured(task) for task in voice_tasks)
        print("voice provider: configured" if ready else "voice provider: NOT configured")
        moderation_ready = runtime.configured(runtime.MODERATION_TASK)
        print("moderation provider: configured" if moderation_ready
              else "moderation provider: NOT configured")
        if not ready and not guard.ai_disabled():
            problems.append("no usable voice provider")
        if not moderation_ready and not moderation.moderation_disabled():
            problems.append("no usable moderation provider")
    # Credentials are not enough: the same model-id check `models` and the
    # server boot run. A task without a usable model id cannot answer.
    from consciousness.model_check import (
        check_model_configuration, probe_distinct_models,
    )
    report = None
    if not controlled:
        report = check_model_configuration()
        if report.hard and not guard.ai_disabled():
            print(report.failure_line())
            problems.append("unusable model configuration")
    budget_warning = guard.budget_configuration_warning_line()
    if budget_warning:
        print(budget_warning)
    budget_line = guard.budget_configuration_line()
    if budget_line:
        print(budget_line)
        problems.append("budget configuration")
    if args.probe:
        if controlled:
            problems.append("controlled direct probes are unavailable")
        else:
            for result in probe_distinct_models(report):
                print(result.line())
                if not result.accepted:
                    problems.append("live probe failed")
    if problems:
        raise SystemExit("voice-health: " + "; ".join(dict.fromkeys(problems)))
    print("voice-health: ok")


def _print_model_control_status(status):
    """Closed-set operator status, without resolving disabled adapters."""
    print("model policy: controlled" +
          (f" ({status['policy_id']})" if status.get("policy_id") else ""))
    for task, state in status.get("routes", {}).items():
        print(f"  {task}: {state}" + (" (intentional)" if state == "disabled" else ""))
    ledger = status.get("ledger") or {}
    print(f"model accounting state: {ledger.get('ledger_state') or 'unknown'}")
    latched = ledger.get("latched")
    print("model accounting durable stop: " +
          ("unknown" if latched is None else "yes" if latched else "no"))
    unresolved = ledger.get("unresolved_reservations")
    print("model accounting unresolved reservations: " +
          (str(unresolved) if unresolved is not None else "unknown"))
    print("model accounting process fault: " + ("yes" if status.get("process_fault") else "no"))
    if status.get("stopped"):
        print(f"model controls: STOPPED ({status.get('stop_reason') or 'accounting_fault'})")
    else:
        print("model controls: no recorded stop")


def _report_screens(days):
    """Print the shared-text screen section; return the window's screen failures."""
    from server import guard, moderation, observability

    summary = observability.moderation_outcome_summary(days=days)
    print(f"Shared-text screens, last {days} UTC day(s), today included "
          "(classifier verdicts and all holds or declines, including holds before "
          "a call; a clean line allowed without a call is not counted)")
    if not summary:
        print("  (no screens recorded)")
    known = observability.MODERATION_SURFACES
    failures = 0
    for day in sorted(summary):
        print(day)
        surfaces = [s for s in known if s in summary[day]]
        surfaces += sorted(s for s in summary[day] if s not in known)
        for surface in surfaces:
            counts = summary[day][surface]
            outcomes = [o for o in observability.MODERATION_OUTCOMES if o in counts]
            outcomes += sorted(o for o in counts if o not in outcomes)
            others = ", ".join(f"{o} {counts[o]}" for o in outcomes
                               if o != "allow" and counts[o])
            print(f"  {surface:<12} screens {sum(counts.values()):>4}"
                  + (f"   not allowed: {others}" if others else ""))
            failures += sum(counts.get(o, 0) for o in observability.MODERATION_FAILURES)
    used = persistence.get_cost_calls(guard.MODERATION_BUCKET, guard._utc_day())
    cap = guard._cap_for(guard.MODERATION_CAP_ENV, guard._DEFAULT_MODERATION_DAILY)
    print(f"moderation budget today: {used}/{cap} classify calls")
    if moderation.moderation_disabled():
        print(f"moderation switch: {moderation.DISABLE_MODERATION_ENV}=1 "
              "(shared text is held on purpose)")
    return failures


_SCHEMA_OFF_NOTE = "(structured outputs off - intent calls will be refused)"


def _with_schema_note(text: str, provider=None) -> str:
    """Mark the intent row when that task's adapter will refuse a schema.

    An adapter that omits ``supports_json_schema`` still accepts a schema.
    The note is not a startup failure. Omit ``provider`` to use the intent
    task's adapter.
    """
    if provider is None:
        from consciousness import runtime
        provider = runtime.provider_for(runtime.INTENT_TASK)
    supports = getattr(provider, "supports_json_schema", None)
    if not callable(supports):
        return text
    try:
        enabled = bool(supports())
    except Exception:
        return text
    if enabled:
        return text
    lines = []
    for line in text.split("\n"):
        if line.startswith("intent ") and _SCHEMA_OFF_NOTE not in line:
            line = f"{line} {_SCHEMA_OFF_NOTE}"
        lines.append(line)
    return "\n".join(lines)


def _print_unconfigured_hint(report) -> None:
    """One neutral line when a task's adapter is not usable.

    The base URL and the key are not printed. A provider with no
    ``configured`` method is left alone. One shared provider keeps the
    historical line. Mixed providers name the tasks that are not usable.
    """
    from consciousness import runtime

    groups: dict[str, list[str]] = {}
    ready_by_name: dict[str, bool] = {}
    for status in report.tasks:
        provider = runtime.provider_for(status.task)
        name = getattr(provider, "name", "") or "provider"
        groups.setdefault(name, []).append(status.task)
        if name in ready_by_name:
            continue
        configured = getattr(provider, "configured", None)
        if not callable(configured):
            ready_by_name[name] = True
            continue
        try:
            ready_by_name[name] = bool(configured())
        except Exception:
            ready_by_name[name] = False
    unconfigured = [name for name, ready in ready_by_name.items() if not ready]
    if not unconfigured:
        return
    if len(ready_by_name) == 1:
        print("provider not configured")
        return
    for name in unconfigured:
        tasks = ", ".join(groups[name])
        print(f"provider not configured ({tasks})")


def cmd_schema_version(_args):
    """Print this binary's schema and the chronicle's applied version.

    Read-only: the database is not created and no migration runs. Exit 1
    when the chronicle is newer than this binary.
    """
    try:
        known = persistence.known_schema_version()
        applied = persistence.read_applied_schema_version()
    except sqlite3.Error as exc:
        print(f"error: chronicle is unreadable: {exc}", file=sys.stderr)
        raise SystemExit(1)
    print(f"known {known}")
    if applied is None:
        print("applied none")
        return
    print(f"applied {applied}")
    if applied > known:
        raise persistence.SchemaTooNewError(
            persistence.schema_too_new_message(applied, known))


def cmd_backup(args):
    target = Path(args.to).expanduser()
    persistence.backup_to(target)
    size_kb = target.stat().st_size // 1024
    print(f"Backup written: {target} ({size_kb} KB)")


def cmd_restore(args):
    source = Path(getattr(args, "from")).expanduser()
    if not args.yes:
        print(f"This OVERWRITES the live world database with {source}.")
        print("Everything recorded since that backup will be lost.")
        answer = input("Type 'restore' to proceed: ").strip().lower()
        if answer != "restore":
            print("Aborted — nothing was changed.")
            return
    deletion_record = getattr(args, "deletions", None)
    try:
        counts = persistence.restore_from(source, deletions=Path(deletion_record).expanduser() if deletion_record else None)
    except ValueError as exc:
        print(f"error: {exc}", file=sys.stderr)
        raise SystemExit(1)
    print(f"Restored from {source}")
    print(f"  chronicle events: {counts['events_before']} -> "
          f"{counts['events_after']}")
    print("Restart the server so in-memory state matches the restored "
          "world (production: `fly machine restart <id>`).")


def cmd_redact(args):
    if args.find is not None:
        rows = persistence.find_mutations_by_text(args.find,
                                                  world_seed=args.seed)
        if not rows:
            print("No chronicle rows match.")
            return
        print(f"{'id':>8}  {'recorded':<20}  {'type':<15}  {'seed':>6}  "
              f"{'player':<16}  content")
        print("-" * 110)
        for r in rows:
            snippet = "; ".join(
                f"{k}={v}" for k, v in r["data"].items()
                if isinstance(v, str))[:48]
            mark = ""
            if r.get("provider") or r.get("resolved_model"):
                mark = (f"  [{r.get('provider') or '—'} / "
                        f"{r.get('resolved_model') or '—'}]")
            print(f"{r['id']:>8}  {r['at']:<20}  {r['type']:<15}  "
                  f"{r['seed']:>6}  {(r['player'] or '—'):<16}  {snippet}{mark}")
        print("\nApply with: python main.py redact --id <id> "
              "[--scrub-name] [--reason '...']")
        return

    if not args.yes:
        print(f"This tombstones the human-authored text of chronicle row "
              f"{args.id} (the row, its event type, and its actor identity "
              f"are kept).")
        answer = input("Type 'redact' to proceed: ").strip().lower()
        if answer != "redact":
            print("Aborted — nothing was changed.")
            return
    summary = persistence.redact_mutation(args.id, scrub_name=args.scrub_name,
                                          reason=args.reason)
    if summary is None:
        raise SystemExit(f"no chronicle row has id {args.id}")
    fields = ", ".join(summary["fields"]) or "(no free-text fields present)"
    print(f"Redacted row {summary['id']} — {summary['type']} at "
          f"{summary['node']} (world {summary['seed']})")
    print(f"  fields tombstoned: {fields}")
    if summary["name_scrubbed"]:
        print("  display name scrubbed (actor_identity retained)")


def public_base() -> str:
    """The address players reach this deployment at, for printed links.

    On Fly the machine knows its app name, so the link can be printed whole.
    Anywhere else the operator substitutes the host for `<BASE>`.
    """
    import os
    app = os.environ.get("FLY_APP_NAME", "").strip()
    if re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", app):
        return f"https://{app}.fly.dev"
    return "<BASE>"


def _group_invite_options(args) -> dict:
    """Validate `invite create`'s group options; {} for a single-use invite."""
    from server.handlers import _has_utf8_form
    group = (args.group or "").strip()
    if args.group is not None and not group:
        raise SystemExit("A group name must not be empty.")
    if not group:
        if args.max is not None or args.days is not None:
            raise SystemExit("--max and --days belong to a group link: "
                             "add --group '<name>'.")
        return {}
    if len(group) > 40:
        raise SystemExit("A group name must be 40 characters or fewer.")
    if not _has_utf8_form(group) or not persistence.name_is_visible_text(group):
        raise SystemExit("A group name must be visible plain text.")
    if args.max is None:
        raise SystemExit("A group link needs a sign-up limit: add --max <people>.")
    if not 1 <= args.max <= 500:
        raise SystemExit("--max must be between 1 and 500.")
    days = GROUP_INVITE_DAYS if args.days is None else args.days
    if not 1 <= days <= 365:
        raise SystemExit("--days must be between 1 and 365.")
    return {"group": group, "max_uses": args.max, "expires_days": days}


# A group link stops admitting people after this many days unless --days says
# otherwise (owner decision, 2026-12-22).
GROUP_INVITE_DAYS = 30


def invite_share_url(key: str, name: str, base: str | None = None) -> str:
    """Build the invite URL to hand a tester.

    The pilot uses `/app` for both first arrival and return from the journal.
    It remembers the key and name before removing them from the address.
    The world map remains available at `/` as an explicit alternate.
    """
    from urllib.parse import quote
    if base is None:
        base = public_base()
    return f"{base}/app?key={key}&name={quote(name)}"


def cmd_invite(args):
    action = args.invite_action
    if action == "mint":
        from agents.identities import canonical
        from server.moderation import name_refusal
        from server.handlers import _has_utf8_form
        name = args.name.strip()
        if not name:
            raise SystemExit("A registered name must not be empty.")
        if len(name) > 32:
            # The cap /register applies: the name is shown in every client.
            raise SystemExit("A registered name must be 32 characters or fewer.")
        if not _has_utf8_form(name):
            # A non-UTF-8 argv byte arrives as a lone surrogate; the INSERT
            # would raise UnicodeEncodeError with a traceback.
            raise SystemExit("A registered name must be plain text.")
        if not persistence.name_is_visible_text(name):
            # /register refuses the same names (ADR-004 §7).
            raise SystemExit("A registered name must be visible text, with no "
                             "control or invisible characters.")
        if canonical(name) is not None:
            raise SystemExit(
                f"'{name}' is a reserved world name (one of the world's own "
                "agents) — choose another.")
        # Minted names are shared. --unscreened is the explicit operator
        # override for when the screen is off or the operator accepts the
        # name anyway. Reserved agent names are still refused above.
        if not getattr(args, "unscreened", False):
            refusal = name_refusal(name)
            if refusal:
                raise SystemExit(
                    f"'{name}' — {refusal} "
                    "Pass --unscreened to mint without the screen.")
        else:
            print("Name accepted without the moderation screen (--unscreened).")
        key = "nw_" + secrets.token_hex(16)
        try:
            persistence.mint_invite_key(key, name=name, note=args.note)
        except persistence.NameUnavailable as exc:
            # ADR-004 §7: every player's name is unique. Fail friendly.
            raise SystemExit(f"{exc} — choose another name.")
        print(f"Minted invite for {name}:")
        print(f"  key: {key}")
        if args.note:
            print(f"  note: {args.note}")
        print(f"\nShare the URL: {invite_share_url(key, name)}")
        print("(Keys are stored hashed — this is the only time the key is "
              "shown. If it is lost, use invite rotate with its digest prefix.)")
    elif action == "list":
        rows = persistence.list_invite_keys(include_revoked=args.all)
        if not rows:
            print("No invite keys issued yet.")
            return
        # Keys are hashed at rest, so the list shows a digest prefix — enough
        # for `invite revoke <prefix>` to target the row, never a credential.
        print(f"{'Name':<20}  {'Key (hash)':<14}  {'Created':<20}  {'Last used':<20}  {'Status':<8}  Group")
        print("-" * 110)
        for r in rows:
            status = "revoked" if r["revoked_at"] else "active"
            last = r["last_used_at"] or "—"
            print(f"{r['name']:<20}  {r['key'][:12] + '…':<14}  {r['created_at']:<20}  {last:<20}  "
                  f"{status:<8}  {r['invite_group'] or '—'}")
    elif action == "revoke":
        ok = persistence.revoke_invite_key(args.key)
        if ok:
            print(f"Revoked: {args.key}")
        else:
            print(f"No active key matched: {args.key}")
    elif action == "rotate":
        from persistence.participants import rotate
        key = "nw_" + secrets.token_hex(16)
        try:
            participant = rotate(args.key, key)
        except ValueError as exc:
            raise SystemExit(str(exc))
        print(f"Replaced credential for {participant['name']}; the previous key no longer works.")
        print(f"Participant, journal, profile and saved position retained: {participant['id']}")
        print(f"Share once: {invite_share_url(key, participant['name'])}")
    elif action == "create":
        # Self-service registration (ADR-004 §7): the operator shares this
        # link; the PLAYER picks their own unique name at /register, and
        # redemption mints their per-user play key. Single-use unless
        # --group makes it one link for a whole group.
        options = _group_invite_options(args)
        token = "nwr_" + secrets.token_hex(16)
        persistence.create_registration_token(token, note=args.note, **options)
        if options:
            print(f"Created a group registration invite for {options['group']}:")
            print(f"  sign-ups: up to {options['max_uses']}")
            print(f"  expires: in {options['expires_days']} days")
        else:
            print("Created a single-use registration invite:")
        print(f"  token: {token}")
        if args.note:
            print(f"  note: {args.note}")
        print(f"\nShare the URL: {public_base()}/register?invite={token}")
        if options:
            print("Each person chooses their own name there and gets their "
                  "own account.")
            print("(Tokens are stored hashed — this is the only time the link "
                  "is shown. `invite cancel` closes it to new sign-ups; "
                  "accounts already made stay.)")
        else:
            print("The invitee chooses their own name there; it must be unique.")
            print("(Tokens are stored hashed — this is the only time the link "
                  "is shown. If it leaks, `invite cancel` it.)")
    elif action == "tokens":
        rows = persistence.list_registration_tokens(include_spent=args.all)
        if not rows:
            print("No registration invites"
                  + ("" if args.all else " outstanding") + ".")
            return
        # Tokens are hashed at rest — the listing shows a digest prefix that
        # `invite cancel <prefix>` accepts; the sharable link is shown once
        # at `invite create` and never again.
        print(f"{'Token (hash)':<14}  {'Created':<20}  {'Status':<34}  {'Group':<20}  Note")
        print("-" * 104)
        for r in rows:
            used = f"{r['uses']} of {r['max_uses']} used"
            if r["group"] is None:
                # A single-use invite names the account it became.
                if r["redeemed_at"]:
                    status = f"redeemed → {r['redeemed_name']}"
                elif r["revoked_at"]:
                    status = "cancelled"
                elif r["expired"]:
                    status = "expired"
                else:
                    status = "redeemable"
            elif r["revoked_at"]:
                status = f"cancelled, {used}"
            elif r["redeemed_at"]:
                status = f"full, {used}"
            elif r["expired"]:
                status = f"expired, {used}"
            else:
                # Creation refuses a group link without an expiry; a row
                # written some other way must not stop the whole listing.
                until = r["expires_at"][:10] if r["expires_at"] else "no expiry"
                status = f"{used}, until {until}"
            print(f"{r['token'][:12] + '…':<14}  {r['created_at']:<20}  {status:<34}  "
                  f"{r['group'] or '—':<20}  {r['note'] or '—'}")
    elif action == "cancel":
        ok = persistence.cancel_registration_token(args.token)
        if ok:
            print(f"Cancelled: {args.token}")
        else:
            print(f"No redeemable registration invite matched: {args.token}")
    elif action == "duplicates":
        _invite_duplicates()
    else:  # pragma: no cover — argparse already constrains this
        raise SystemExit(f"unknown invite action: {action}")


def _invite_duplicates() -> None:
    """List registered names that are one name under `persistence.name_key`.

    Read-only. Registration refuses a second name with the same key, so a
    group can only come from rows written before that check or restored
    from such a backup. Former and revoked names stay taken. Reclaiming
    one's own former name is a single claim. A registered name that matches
    one of the world's own agents (`agents.identities.canonical`) is listed
    under that agent's name. Registration refuses it now, but a row
    written before the key dropped invisible characters can hold one
    (`Scout` + U+200B registered beside the reserved `Scout` until then).
    Each name is printed through `_shown` and as `ascii()`, so a composed
    and a decomposed spelling, or one with an invisible character, read
    differently; the digest prefix is what `invite revoke` and
    `invite rotate` accept. Exits 1 when any group exists, 0 otherwise.
    """
    from agents.identities import canonical
    groups: dict[str, list[dict]] = {}
    for row in persistence.claimed_player_names():
        groups.setdefault(persistence.name_key(row["name"]), []).append(row)
    shared = []
    for rows in groups.values():
        reserved = canonical(rows[0]["name"])  # one key, so any row answers
        if len(rows) > 1 or reserved is not None:
            shared.append((reserved, rows))
    if not shared:
        print("No two registered names share a name key, and none shares "
              "one with a reserved world name.")
        return
    print(f"{len(shared)} group(s) of registered names share a name key with "
          "each other or with a reserved world name (former and revoked names included):")
    for reserved, rows in shared:
        print()
        if reserved is not None:
            print(f"  {reserved:<20}  reserved: one of the world's own agents")
        for r in sorted(rows, key=lambda r: (r["created_at"], r["key"])):
            status = "revoked" if r["revoked_at"] else "active"
            if r["former"]:
                status = f"former name, {status} invite"
            print(f"  {_shown(r['name']):<20}  {ascii(r['name']):<28}  "
                  f"{r['key'][:12] + '…':<14}  {r['created_at']:<20}  {status}")
    raise SystemExit(1)


def _positive_int(text: str) -> int:
    try:
        value = int(text)
    except ValueError:
        raise argparse.ArgumentTypeError(f"{text!r} is not a whole number")
    if value < 1:
        raise argparse.ArgumentTypeError("must be at least 1")
    return value


def _shown(text) -> str:
    """`text` for the operator's terminal: every non-printable character is
    written as its escape (\\x1b, \\u200b), so a control sequence held in a
    name or an older reason is shown, never emitted."""
    return "".join(c if c.isprintable()
                   else c.encode("unicode_escape").decode("ascii")
                   for c in str(text))


def _reason_arg(reason: str) -> str:
    """`--reason -` reads the reason from standard input, keeping it out of
    shell history and process arguments. One trailing newline is dropped;
    the rest is checked exactly as a reason given on the command line."""
    if reason != "-":
        return reason
    if sys.stdin.isatty():
        print("Reason (one line), then Enter and Ctrl-D:", file=sys.stderr,
              flush=True)
    try:
        reason = sys.stdin.read()
        # Under a UTF-8 or C locale, Python reads stdin with surrogateescape,
        # so undecodable bytes arrive as lone surrogates, not as an error.
        reason.encode("utf-8")
    except UnicodeError:
        raise SystemExit("The reason on standard input is not valid text; "
                         "nothing changed.")
    for newline in ("\r\n", "\n"):
        if reason.endswith(newline):
            return reason[:-len(newline)]
    return reason


def cmd_sanction(args):
    """Owner-only suspend / ban / lift / list (beta checklist G5).

    Output goes to the operator's terminal. Reasons are printed only by
    `list`; nothing here logs a reason, a name or a credential. Names and
    reasons are printed through `_shown`, so no control sequence reaches
    the terminal.
    """
    import datetime
    from persistence import sanctions
    from server.handlers import _has_utf8_form
    action = args.sanction_action
    if action in ("suspend", "ban") and not _has_utf8_form(args.player):
        # A non-UTF-8 argv byte arrives as a lone surrogate. The lookup would
        # raise UnicodeEncodeError, a ValueError, and print the codec's text.
        raise SystemExit("A player name must be plain text.")
    try:
        if action == "suspend":
            try:
                if args.days is not None:
                    duration = datetime.timedelta(days=args.days)
                else:
                    duration = datetime.timedelta(hours=args.hours)
            except OverflowError:
                # Past what a timedelta can hold, so far past the cap:
                # suspend() refuses it with the allowed-range message.
                duration = datetime.timedelta.max
            s = sanctions.suspend(args.player, duration,
                                  _reason_arg(args.reason))
            print(f"Suspended {_shown(s['name'] or s['participant'])} until "
                  f"{s['expires_at']} UTC (sanction {s['id']}).")
        elif action == "ban":
            s = sanctions.ban(args.player, _reason_arg(args.reason))
            print(f"Banned {_shown(s['name'] or s['participant'])} until lifted "
                  f"(sanction {s['id']}).")
        elif action == "lift":
            s = sanctions.lift(args.sanction_id, _reason_arg(args.reason))
            print(f"Lifted sanction {s['id']} ({s['kind']}) on "
                  f"{_shown(s['name'] or s['participant'])}.")
        elif action == "list":
            rows = sanctions.list_sanctions(include_all=args.all)
            if not rows:
                print("No sanctions recorded." if args.all
                      else "No active sanctions.")
                return
            print(f"{'ID':>4}  {'Name':<20}  {'Kind':<10}  {'Status':<8}  "
                  f"{'Since (UTC)':<19}  {'Until (UTC)':<19}  Reason")
            print("-" * 110)
            for r in rows:
                until = r["expires_at"] or "no end"
                print(f"{r['id']:>4}  {_shown(r['name'] or r['participant']):<20}  "
                      f"{r['kind']:<10}  {r['status']:<8}  {r['created_at']:<19}  "
                      f"{until:<19}  {_shown(r['reason'])}")
                if r["lifted_at"]:
                    print(f"{'':>4}  lifted {r['lifted_at']}: "
                          f"{_shown(r['lift_reason'])}")
        else:  # pragma: no cover — argparse already constrains this
            raise SystemExit(f"unknown sanction action: {action}")
    except ValueError as exc:
        raise SystemExit(str(exc))
    if action in ("suspend", "ban"):
        print("Their open sessions stop receiving the world within about 5 "
              "seconds and close within about 6 (later while a chat waits "
              "on the model provider); new requests are refused. The "
              "player is not told the reason.")


def cmd_speak(args):
    from server.moderation import player_line, screen, writes_shared_chronicle
    # Speech into the hosted canonical world is a chronicle row other players
    # read, so it needs a known actor (ADR-004 §7) under the same name checks
    # as `play`. Local multi-world mode may stay nameless; a name given there
    # still gets play's local checks.
    name = getattr(args, "name", None)
    if name is not None or writes_shared_chronicle(args.seed):
        name = _checked_player_name(name, args.seed)

    try:
        import consciousness
    except ImportError as exc:
        _log.warning("speak fallback: %s", type(exc).__name__)
        print("The worlds are silent today.")
        return

    root = store.world_tree(seed=args.seed)
    target = find_node(root, args.node) if args.node else root
    if target is None:
        print(f"Node '{args.node}' not found in seed={args.seed}. Run 'world' to see available nodes.")
        return

    # Same rule as interactive play (interface._speak_to): the operator
    # terminal is unscreened only while it is not writing the hosted
    # canonical world. Speech into that world is shared text, so it is
    # screened before the voice is called or a PLAYER_SPEAK row is written.
    # CLI speech keeps the local-first rule ("cli" is not in
    # EVERY_LINE_SURFACES): only an ambiguous line is classified.
    if writes_shared_chronicle(args.seed):
        verdict = screen(args.message, surface="cli")
        if not verdict.allowed:
            print(player_line(verdict))
            return

    print(f"\n[{target.level}: {target.name}]")
    history = consciousness.history_for_voice(args.seed, target.name)
    try:
        response = consciousness.speak(
            target, args.message, history=history, world_seed=args.seed,
            ripple_score=persistence.get_ripple_score(args.seed, target.name),
            hinge=wrap.is_hinge(args.seed, target.name),
        )
        # Symmetry with every other surface: speaking leaves a trace, and
        # both sides of the exchange become node memory. Read the call
        # result before slicing; a slice is a plain str.
        # As interface._speak_to: no invite credential here, so the display
        # name is the actor identity.
        data = {"message": args.message[:128], "reply": response[:200]}
        if name:
            data["identity"] = name
        with persistence.transaction():
            # The voice call took time, and a player may have registered
            # this name meanwhile. Check again while holding the write lock,
            # so no registration can commit between the check and the row.
            taken = (_registered_name_refusal(name)
                     if name and writes_shared_chronicle(args.seed) else None)
            if taken is None:
                persistence.record_mutation(
                    args.seed, target.name, "PLAYER_SPEAK", name, data,
                    actor_identity=name,
                    model_provider=getattr(response, "provider", None),
                    resolved_model=getattr(response, "resolved_model", None),
                )
        if taken:
            # The reply is not shown: the exchange was not recorded, and a
            # printed reply would read as if it had been.
            raise SystemExit(taken + " (Nothing was recorded.)")
        print(response)
    except Exception as exc:
        _log.warning("speak fallback: %s", consciousness.runtime.failure_summary(exc))
        # In-fiction silence — never an SDK error at the player.
        print(consciousness.fallback_voice(target))


def _accept_seed(subparser: argparse.ArgumentParser) -> None:
    """Let --seed appear after the subcommand too (`main.py world --seed 7`),
    not only before it. SUPPRESS keeps the subcommand flag from clobbering a
    globally supplied value with its own default."""
    subparser.add_argument("--seed", type=int, default=argparse.SUPPRESS,
                           help=f"RNG seed (default: {DEFAULT_WORLD_SEED})")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="main.py",
        description="Enfolded: Nested World Adventure — shared persistent multiverse simulation",
    )
    parser.add_argument(
        "--seed", type=int, default=DEFAULT_WORLD_SEED,
        help=f"RNG seed (default: {DEFAULT_WORLD_SEED})",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    from persistence.ideas_cli import add_parser as add_ideas_parser
    add_ideas_parser(sub)

    p_world = sub.add_parser("world", help="Generate and print the world hierarchy")
    _accept_seed(p_world)
    p_world.add_argument("--depth", type=int, default=11, help="Max hierarchy depth (default: 11)")
    p_world.set_defaults(func=cmd_world)

    p_agent = sub.add_parser("agent", help="Run an agent traversal of the world")
    _accept_seed(p_agent)
    p_agent.add_argument("--name", type=str, default="Scout", help="Agent name (default: Scout)")
    p_agent.add_argument("--danger-threshold", type=int, default=6, dest="danger_threshold",
                         help="Self-preservation threshold: withdraw from nodes with danger_level above this (default: 6)")
    p_agent.add_argument("--max-nodes", type=int, default=50, dest="max_nodes",
                         help="Max nodes to visit (default: 50)")
    p_agent.set_defaults(func=cmd_agent)

    p_puzzles = sub.add_parser("puzzles", help="Find and play puzzles in the world")
    _accept_seed(p_puzzles)
    p_puzzles.add_argument("--limit", type=int, default=10,
                           help="How many puzzles to play this run (default: 10)")
    p_puzzles.set_defaults(func=cmd_puzzles)

    p_history = sub.add_parser("history", help="Show saved worlds, agent runs, and puzzle results")
    p_history.set_defaults(func=cmd_history)

    p_play = sub.add_parser("play", help="Start an interactive session in the world")
    _accept_seed(p_play)
    p_play.add_argument("--depth", type=int, default=6, help="Max hierarchy depth (default: 6)")
    p_play.add_argument("--name", type=str, default=None,
                        help="Your explorer name (required) — nodes will "
                             "remember you by it; no anonymous play")
    p_play.set_defaults(func=cmd_play)

    p_serve = sub.add_parser("serve", help="Start the REST API server")
    p_serve.add_argument("--host", type=str, default="127.0.0.1", help="Bind host (default: 127.0.0.1)")
    p_serve.add_argument("--port", type=int, default=8080, help="Bind port (default: 8080)")
    p_serve.set_defaults(func=cmd_serve)

    p_model_policy = sub.add_parser(
        "model-policy", help="Check operator model policy without live calls")
    p_model_policy.add_argument("--check", action="store_true", required=True,
                                help="Validate without activating the policy")
    p_model_policy.add_argument("--policy", required=True, metavar="PATH",
                                help="Operator policy file to validate locally")
    p_model_policy.set_defaults(func=cmd_model_policy)

    from persistence import community_cli

    p_community_policy = sub.add_parser(
        "community-policy", help="Check private chat/report policy offline")
    p_community_policy.add_argument("--check", action="store_true", required=True,
                                  help="Validate without activating collection")
    p_community_policy.add_argument("--policy", required=True, metavar="PATH",
                                  help="Operator community policy file")
    p_community_policy.set_defaults(func=community_cli.cmd_community_policy)

    p_reports = sub.add_parser("report", help="Operator-only private report queue")
    report_sub = p_reports.add_subparsers(dest="report_action", required=True)
    p_report_list = report_sub.add_parser("list", help="List retained report summaries")
    p_report_list.add_argument("--state", choices=("open", "acknowledged", "closed", "all"),
                               default="open", help="Report state to show (default open)")
    p_report_list.add_argument("--limit", type=_positive_int, default=50,
                               help="Maximum summaries to show (default 50)")
    p_report_list.set_defaults(func=community_cli.cmd_report)
    p_report_show = report_sub.add_parser("show", help="Inspect one retained private report")
    p_report_show.add_argument("report_id", help="Opaque report receipt")
    p_report_show.set_defaults(func=community_cli.cmd_report)
    for action in ("acknowledge", "close"):
        triage = report_sub.add_parser(action, help=f"{action.capitalize()} a retained report")
        triage.add_argument("report_id", help="Opaque report receipt")
        triage.add_argument("--operator", required=True, help="Operator label for the private action log")
        triage.add_argument("--note", default="",
                            help="Private note; '-' reads standard input to avoid shell history")
        triage.set_defaults(func=community_cli.cmd_report)
    p_community_status = sub.add_parser(
        "community-status", help="Show private collection policy and retained queue counts")
    p_community_status.set_defaults(func=community_cli.cmd_community_status)
    p_community_prune = sub.add_parser(
        "community-prune", help="Delete expired private community records")
    p_community_prune.set_defaults(func=community_cli.cmd_community_prune)

    p_chat_log = sub.add_parser("chat-log", help="Operator-only private chat deletion")
    chat_sub = p_chat_log.add_subparsers(dest="chat_action", required=True)
    p_chat_delete = chat_sub.add_parser("delete", help="Delete a line unless an open report holds it")
    p_chat_delete.add_argument("evidence_ref", help="Opaque chat evidence reference")
    p_chat_delete.set_defaults(func=community_cli.delete_chat)
    p_chat_tester = chat_sub.add_parser("delete-tester", help="Delete one tester's eligible private messages")
    p_chat_tester.add_argument("tester", help="The tester's current or former registered name")
    p_chat_tester.set_defaults(func=community_cli.delete_chat)
    for action in ("export-deletions", "replay-deletions"):
        ledger = chat_sub.add_parser(action, help=f"{action.split('-')[0].capitalize()} text-free deletion records")
        ledger.add_argument("path", metavar="PATH", help="Operator-held deletion ledger file")
        ledger.set_defaults(func=community_cli.deletion_ledger)

    p_models = sub.add_parser(
        "models",
        help="Show the resolved text provider and model id for each task",
    )
    p_models.add_argument(
        "--probe",
        action="store_true",
        help="Make one tiny live call per distinct model id. Off unless "
             "passed. Not used by server startup, tests, or CI. An "
             "unconfigured provider prints 'provider not configured', and "
             "with this flag also 'skipped: provider not configured', then "
             "exits 1 without calling the provider.",
    )
    p_models.set_defaults(func=cmd_models)

    p_voice = sub.add_parser(
        "voice-health",
        help="Report voice lines and shared-text screens; exit 1 on failures",
    )
    p_voice.add_argument("--days", type=int, default=1,
                         help="UTC days to report, today included (default 1)")
    p_voice.add_argument(
        "--probe", action="store_true",
        help="Also make the tiny live probe from `models --probe` (one call "
             "per distinct model id; no chronicle row, no voice budget).")
    p_voice.set_defaults(func=cmd_voice_health)

    p_schema = sub.add_parser(
        "schema-version",
        help="Print this binary's schema and the chronicle's applied version")
    p_schema.set_defaults(func=cmd_schema_version)

    p_backup = sub.add_parser("backup",
        help="Write an online snapshot of the SQLite store to a target path")
    p_backup.add_argument("--to", type=str, required=True,
                          help="Target file path (parent dirs are created)")
    p_backup.set_defaults(func=cmd_backup)

    p_restore = sub.add_parser(
        "restore",
        help="Restore the live world database from a backup file")
    p_restore.add_argument("--from", type=str, required=True, dest="from",
                           metavar="PATH",
                           help="Backup file to restore (made by `backup`)")
    p_restore.add_argument("--yes", action="store_true",
                           help="Skip the interactive confirmation")
    p_restore.add_argument("--deletions", metavar="PATH",
                           help="Required deletion export for every private-chat backup")
    p_restore.set_defaults(func=cmd_restore)

    p_redact = sub.add_parser(
        "redact",
        help="Tombstone abusive text in a chronicle row (content-level; "
             "the event, its type, and its actor identity are preserved)")
    group = p_redact.add_mutually_exclusive_group(required=True)
    group.add_argument("--find", type=str, metavar="TEXT",
                       help="List rows whose content or display name "
                            "contains TEXT (read-only search step)")
    group.add_argument("--id", type=int,
                       help="Chronicle row id to redact (from --find or "
                            "the /chronicle cursor)")
    p_redact.add_argument("--seed", type=int, default=None,
                          help="Restrict --find to one world")
    p_redact.add_argument("--scrub-name", action="store_true",
                          help="Also null the display name (for names that "
                               "are themselves the abuse)")
    p_redact.add_argument("--reason", type=str, default=None,
                          help="Short operator note stored on the row")
    p_redact.add_argument("--yes", action="store_true",
                          help="Skip the interactive confirmation")
    p_redact.set_defaults(func=cmd_redact)

    p_work = sub.add_parser("work-report", help="Inspect pending work without changing the database")
    p_work.add_argument("--db", help="Existing live database or backup (opened read-only)")
    p_work.add_argument("--seed", type=int, default=None, help="Limit to one world; default is all worlds")
    p_work.add_argument("--limit", type=int, default=20, help="Samples per queue, 1–100 (default: 20)")
    p_work.add_argument("--json", action="store_true", help="Machine-readable report")
    p_work.set_defaults(func=cmd_work_report)

    p_situation = sub.add_parser("situation", help="Install the authored first situation in existing world 382")
    p_situation.add_argument("--seed", type=int, default=382)
    p_situation.set_defaults(func=cmd_situation)

    p_invite = sub.add_parser("invite",
        help="Manage per-user beta invite keys and registration invites "
             "(mint / list / rotate / revoke / create / tokens / cancel / "
             "duplicates)")
    invite_sub = p_invite.add_subparsers(dest="invite_action", required=True)

    p_invite_mint = invite_sub.add_parser("mint",
        help="Mint a new invite key for a named tester (operator picks the name)")
    p_invite_mint.add_argument("--name", type=str, required=True,
                               help="Tester name (must be unique per cohort)")
    p_invite_mint.add_argument("--note", type=str, default=None,
                               help="Optional free-text note (e.g. 'alpha cohort')")
    p_invite_mint.add_argument(
        "--unscreened", action="store_true",
        help="Mint without the moderation screen. Operator override for "
             "when NESTED_WORLDS_DISABLE_MODERATION is set, or when you "
             "accept the name yourself. Agent names stay reserved.")
    p_invite_mint.set_defaults(func=cmd_invite)

    p_invite_list = invite_sub.add_parser("list", help="List issued invite keys")
    p_invite_list.add_argument("--all", action="store_true",
                               help="Include revoked keys (default: active only)")
    p_invite_list.set_defaults(func=cmd_invite)

    p_invite_revoke = invite_sub.add_parser("revoke",
        help="Revoke an invite key (irreversible)")
    p_invite_revoke.add_argument("key", type=str, help="The key string to revoke")
    p_invite_revoke.set_defaults(func=cmd_invite)

    p_invite_rotate = invite_sub.add_parser("rotate", help="Replace a live key, preserving participant ownership")
    p_invite_rotate.add_argument("key", help="Existing key or unique digest prefix from invite list")
    p_invite_rotate.set_defaults(func=cmd_invite)

    p_invite_create = invite_sub.add_parser("create",
        help="Create a registration invite (the PLAYER picks their own name "
             "at /register): single-use, or one link for a group")
    p_invite_create.add_argument("--note", type=str, default=None,
                                 help="Optional free-text note (who this is for)")
    p_invite_create.add_argument("--group", type=str, default=None,
        help="Make one link for a named group, for example 'Marketing team'; "
             "needs --max")
    p_invite_create.add_argument("--max", type=int, default=None,
        help="Group link: how many people may register with it")
    p_invite_create.add_argument("--days", type=int, default=None,
        help=f"Group link: days until it stops admitting people "
             f"(default {GROUP_INVITE_DAYS})")
    p_invite_create.set_defaults(func=cmd_invite)

    p_invite_tokens = invite_sub.add_parser("tokens",
        help="List registration invites (redeemable only by default)")
    p_invite_tokens.add_argument("--all", action="store_true",
                                 help="Include redeemed, full, expired and cancelled invites")
    p_invite_tokens.set_defaults(func=cmd_invite)

    p_invite_cancel = invite_sub.add_parser("cancel",
        help="Cancel an outstanding registration invite (e.g. a leaked link)")
    p_invite_cancel.add_argument("token", type=str,
                                 help="The registration token to cancel")
    p_invite_cancel.set_defaults(func=cmd_invite)

    p_invite_duplicates = invite_sub.add_parser("duplicates",
        help="List collisions under persistence.name_key with another player "
             "or a reserved world name, including former and revoked names. "
             "Read-only, exits 1 if any.")
    p_invite_duplicates.set_defaults(func=cmd_invite)

    reason_help = ("Why (required; private operator data, never shown to "
                   "the player; - reads it from standard input, keeping it "
                   "out of shell history)")
    p_sanction = sub.add_parser("sanction",
        help="Suspend or ban a player with a reason, lift it, or list "
             "sanctions (owner only; reversible, unlike invite revoke)")
    sanction_sub = p_sanction.add_subparsers(dest="sanction_action",
                                             required=True)

    p_sanction_suspend = sanction_sub.add_parser("suspend",
        help="Suspend a player for a set time (1 hour to 365 days, whole "
             "hours or days)")
    p_sanction_suspend.add_argument(
        "player", help="Current or former registered name, or participant ID")
    span = p_sanction_suspend.add_mutually_exclusive_group(required=True)
    span.add_argument("--hours", type=_positive_int, help="Length in hours")
    span.add_argument("--days", type=_positive_int, help="Length in days")
    p_sanction_suspend.add_argument(
        "--reason", required=True,
        help=reason_help)
    p_sanction_suspend.set_defaults(func=cmd_sanction)

    p_sanction_ban = sanction_sub.add_parser("ban",
        help="Ban a player until the ban is lifted")
    p_sanction_ban.add_argument(
        "player", help="Current or former registered name, or participant ID")
    p_sanction_ban.add_argument(
        "--reason", required=True,
        help=reason_help)
    p_sanction_ban.set_defaults(func=cmd_sanction)

    p_sanction_lift = sanction_sub.add_parser("lift",
        help="End an active suspension or ban early")
    p_sanction_lift.add_argument("sanction_id", type=_positive_int,
                                 help="Sanction id from sanction list")
    p_sanction_lift.add_argument("--reason", required=True,
                                 help="Why it is lifted (required; - reads "
                                      "it from standard input)")
    p_sanction_lift.set_defaults(func=cmd_sanction)

    p_sanction_list = sanction_sub.add_parser("list",
        help="List active sanctions")
    p_sanction_list.add_argument("--all", action="store_true",
                                 help="Include lifted and expired sanctions")
    p_sanction_list.set_defaults(func=cmd_sanction)

    p_speak = sub.add_parser("speak", help="Speak to a node using the configured voice model")
    _accept_seed(p_speak)
    p_speak.add_argument("--name", type=str, default=None,
                         help="Your player name — required when speaking into "
                              "the hosted canonical world; optional in local "
                              "multi-world mode")
    p_speak.add_argument("--node", type=str, default=None,
                         help="Node name to address (default: root of world)")
    p_speak.add_argument(
        "--message",
        type=str,
        default="Describe yourself to a traveler who has just arrived.",
        help="Message to send to the node",
    )
    p_speak.set_defaults(func=cmd_speak)

    return parser


def main(argv=None):
    """Run the CLI from either a source checkout or the installed script."""
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        args.func(args)
    except persistence.SchemaTooNewError as exc:
        print(f"error: {exc}", file=sys.stderr)
        raise SystemExit(1)
    except sqlite3.Error as exc:
        print(f"error: chronicle is unreadable: {exc}", file=sys.stderr)
        raise SystemExit(1)


if __name__ == "__main__":
    main()
