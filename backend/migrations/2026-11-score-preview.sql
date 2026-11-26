-- CC-012 (26-11-2026): switch "score_preview" -
-- performance_tracking_settings."scorePreviewRoles" (roles that may see
-- "Preview scores" on the Scorecard during the Baseline; [] = OFF). Set to
-- Programme Manager only (the user's instruction). Nothing else changes.
BEGIN;
ALTER TABLE performance_tracking_settings ADD COLUMN "scorePreviewRoles" jsonb NOT NULL DEFAULT '[]';
UPDATE performance_tracking_settings SET "scorePreviewRoles" = '["program_manager"]';
COMMIT;
