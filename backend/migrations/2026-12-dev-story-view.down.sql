-- Rollback for 2026-12-dev-story-view.sql. Deploy the previous code first.
-- Drops the dev_story_view switch; no data is lost (the views are read-only).
BEGIN;
ALTER TABLE "team_settings" DROP COLUMN IF EXISTS "devStoryViewProjectIds";
COMMIT;
