-- Rollback for 2026-11-requirements-s3.sql (and its seed). Deploy the
-- Stage 2 code first. Drops the sections, blocks (including all text written
-- in the editor), review comments and edit history, and clears
-- srs_requirements."sectionId". Requirements created in the editor stay as
-- rows (with their IDs) and still show in the tree; requirements deleted in
-- the editor stay deleted. A signed-off SRS stays signed off.
BEGIN;
ALTER TABLE "srs_documents" DROP CONSTRAINT IF EXISTS "CHK_srs_documents_signed_off";
ALTER TABLE "srs_documents" DROP COLUMN IF EXISTS "submittedByUserId";
ALTER TABLE "srs_documents" DROP COLUMN IF EXISTS "submittedForReviewAt";
DROP TABLE IF EXISTS "srs_edit_history";
DROP FUNCTION IF EXISTS tracker_srs_edit_history_is_append_only();
DROP TABLE IF EXISTS "srs_comments";
DROP TABLE IF EXISTS "srs_blocks";
ALTER TABLE "srs_requirements" DROP CONSTRAINT IF EXISTS "FK_srs_requirements_section";
DROP INDEX IF EXISTS "IDX_srs_requirements_section";
UPDATE "srs_requirements" SET "sectionId" = NULL WHERE "sectionId" IS NOT NULL;
ALTER TABLE "srs_requirements" DROP CONSTRAINT IF EXISTS "CHK_srs_requirements_version";
ALTER TABLE "srs_requirements" DROP COLUMN IF EXISTS "deletedByUserId";
ALTER TABLE "srs_requirements" DROP COLUMN IF EXISTS "updatedByUserId";
ALTER TABLE "srs_requirements" DROP COLUMN IF EXISTS "version";
DROP TABLE IF EXISTS "srs_sections";
COMMIT;
