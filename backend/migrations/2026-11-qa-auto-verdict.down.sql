-- Rollback of 2026-11-qa-auto-verdict.sql (CC-016).
ALTER TABLE projects DROP COLUMN IF EXISTS "qaAutoVerdictSince";
