-- Rollback for 2026-12-dev-next-step.sql. Deploy the previous code first.
BEGIN;
ALTER TABLE "team_settings" DROP COLUMN IF EXISTS "devNextStepProjectIds";
COMMIT;
