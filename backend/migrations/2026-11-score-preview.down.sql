-- Rollback of 2026-11-score-preview.sql.
ALTER TABLE performance_tracking_settings DROP COLUMN IF EXISTS "scorePreviewRoles";
