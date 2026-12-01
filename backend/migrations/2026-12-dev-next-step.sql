-- [CC-023] "Your next step" on the task page for the developer (2026-12-01):
-- switch "dev_next_step", per project. Display only.
-- See backend/src/dev-next-step/dev-next-step.ts.
-- Additive only: team_settings."devNextStepProjectIds", empty = OFF.
-- The apply script turns it on for LMS. Rollback: 2026-12-dev-next-step.down.sql.
BEGIN;
ALTER TABLE "team_settings" ADD COLUMN "devNextStepProjectIds" jsonb NOT NULL DEFAULT '[]';
COMMIT;
