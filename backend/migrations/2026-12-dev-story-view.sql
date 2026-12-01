-- [CC-022] Story view for developers (2026-12-01): switch "dev_story_view",
-- per project. Developers see read-only the user stories linked to their
-- own tasks (task page "What to build", story page, My stories). Needs the
-- requirements_tree switch too. See backend/src/requirements/story-view.ts.
-- Additive only: team_settings."devStoryViewProjectIds" (projects it is ON
-- for), empty = OFF everywhere. The apply script turns it on for LMS.
-- Rollback: 2026-12-dev-story-view.down.sql.
BEGIN;
ALTER TABLE "team_settings" ADD COLUMN "devStoryViewProjectIds" jsonb NOT NULL DEFAULT '[]';
COMMIT;
