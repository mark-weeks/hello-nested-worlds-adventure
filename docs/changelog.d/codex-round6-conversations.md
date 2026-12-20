Section: Fixed

- **Returning to Speak can recover the last 20 recorded exchanges with a place or traveler**
  (`server/speech_api.py`, `persistence/speech.py`, `server/handlers.py`,
  `persistence/migrations/0035_participant_history.sql`). Codex and Grok Bot
  each saw only the newest reply in Round 6. This owner-requested read follows
  linked credentials across rotation and excludes ambiguous owners, redacted
  turns and live chat. Opt-in turn IDs let the client reconcile a reply arriving
  during a read. The Journal and conversation reads use partial owner indexes.
  **Verified:** 19 focused tests passed, including both reads within a shared
  5,000-step SQL budget among 100,000 unrelated events. Ruff passed.
  **Irreversibility check:** migration 0035 adds three partial indexes to existing
  history. Allow disk space and build time on upgrade. No data rewrite, new
  chronicle write path, birth or golden change, world-meta pin or era bank.
  Owner read required before merge.
