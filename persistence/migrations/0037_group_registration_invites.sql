-- Group registration invites: one link a named group shares, with a sign-up
-- limit and an expiry. Each redemption still mints one per-user invite key
-- under a name the player chooses, so registration stays invite-gated.
--
-- A token is redeemable iff redeemed_at IS NULL AND revoked_at IS NULL AND
-- uses < max_uses AND (expires_at IS NULL OR expires_at > now). redeemed_at
-- is stamped by the redemption that reaches max_uses, so rows from before
-- this migration (max_uses 1, redeemed_at set) read as spent without a
-- backfill. invite_key_groups records the group a player joined through,
-- keyed like invite_keys by the credential digest (key rotation moves the
-- row with the key). A table of its own, so no invite_keys row changes
-- shape. Additive only; no existing row changes.

ALTER TABLE registration_tokens ADD COLUMN group_name TEXT;
ALTER TABLE registration_tokens ADD COLUMN max_uses INTEGER NOT NULL DEFAULT 1;
ALTER TABLE registration_tokens ADD COLUMN uses INTEGER NOT NULL DEFAULT 0;
ALTER TABLE registration_tokens ADD COLUMN expires_at TEXT;

CREATE TABLE invite_key_groups (
    key        TEXT PRIMARY KEY REFERENCES invite_keys(key),
    group_name TEXT NOT NULL
);
