-- Rollback for 2026-12-requirements-import.sql. Deploy the previous code
-- first. Drops the import log, the external-key map and the switch. Epics,
-- stories, criteria, client items, links and Tracker tasks that an import
-- created STAY (they are ordinary rows) - only the link back to the file's
-- IDs is lost, so a later re-upload would create them again.
BEGIN;
DROP TABLE IF EXISTS "srs_import_keys";
DROP TABLE IF EXISTS "srs_imports";
ALTER TABLE "team_settings" DROP COLUMN IF EXISTS "requirementsImport";
COMMIT;
