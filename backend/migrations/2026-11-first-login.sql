-- CC-018 (26-11-2026): users."firstLoginAt" - a person is measured only
-- once they have logged in. Backfilled from the evidence there is: the
-- first web session (refresh_sessions, since 02-11-2026) or the first
-- audited action by the user (audit_logs, since 22-08-2026), whichever is
-- earlier. Set on every first password login from now on (AuthService).
-- No metric record is changed.
ALTER TABLE users ADD COLUMN IF NOT EXISTS "firstLoginAt" timestamptz NULL;
UPDATE users u SET "firstLoginAt" = ev.first
  FROM (
    SELECT u2.id, LEAST(
      (SELECT min(r."createdAt") FROM refresh_sessions r WHERE r."userId" = u2.id),
      (SELECT min(a."createdAt") FROM audit_logs a WHERE a."userId" = u2.id)
    ) AS first
    FROM users u2
  ) ev
  WHERE ev.id = u.id AND u."firstLoginAt" IS NULL AND ev.first IS NOT NULL;
