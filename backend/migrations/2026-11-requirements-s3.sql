-- Requirements traceability, Stage 3 (2026-11-25, plan approved by the user):
-- the SRS editor - section outline, requirement and text blocks, review
-- comments, internal sign-off / lock, autosave conflict checks and edit
-- history. Still behind the "requirements_tree" switch. See
-- backend/src/requirements/.
-- Additive only:
--   srs_sections         - SRS sections (number label as in the SRS, e.g.
--                          "4.1", "3, 9"; title; optional requirement ID
--                          prefix for new "/" requirements; one level of
--                          subsections via parentId). Soft delete.
--   srs_blocks           - the body of a section, in order: a text block
--                          (cleaned HTML, may hold basic tables) or a
--                          requirement block (one srs_requirements row).
--                          "version" is bumped on every save; a save that
--                          sends an older version is refused (409).
--   srs_comments         - review comments on the SRS, a section or a
--                          requirement; replies via parentId; resolved
--                          by / at. Soft delete.
--   srs_edit_history     - APPEND-ONLY (trigger): who changed what, with
--                          before / after. Autosave writes at most one row
--                          per block, person and 10 minutes (in the code).
--   srs_requirements     + FK sectionId -> srs_sections, version, who
--                          last edited / deleted it.
--   srs_documents        + who sent it for review and when; signed off
--                          must record who and when.
-- Lock = status signed_off or client_signed_off (checked in the code).
-- PM/Admin may unlock (reason >= 10 chars) only before client sign-off.
-- Data (6 sections for the Lien SRS + its 40 requirement blocks) is
-- 2026-11-requirements-s3-seed.sql.
-- Run once (the apply script skips it if srs_sections already exists).
-- Rollback: 2026-11-requirements-s3.down.sql.
BEGIN;

CREATE TABLE "srs_sections" (
  "id" SERIAL NOT NULL,
  "tenantId" integer NOT NULL,
  "srsId" integer NOT NULL,
  "parentId" integer NULL,
  "number" character varying(20) NOT NULL,
  "title" character varying(255) NOT NULL,
  "prefix" character varying(10) NULL,
  "sortOrder" integer NOT NULL DEFAULT 0,
  "version" integer NOT NULL DEFAULT 1,
  "createdByUserId" integer NULL,
  "updatedByUserId" integer NULL,
  "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
  "deletedAt" TIMESTAMP NULL,
  "deletedByUserId" integer NULL,
  CONSTRAINT "PK_srs_sections" PRIMARY KEY ("id"),
  CONSTRAINT "FK_srs_sections_srs" FOREIGN KEY ("srsId") REFERENCES "srs_documents"("id"),
  CONSTRAINT "FK_srs_sections_parent" FOREIGN KEY ("parentId") REFERENCES "srs_sections"("id"),
  CONSTRAINT "CHK_srs_sections_not_own_parent" CHECK ("parentId" IS NULL OR "parentId" <> "id"),
  CONSTRAINT "CHK_srs_sections_prefix" CHECK ("prefix" IS NULL OR "prefix" ~ '^[A-Z]{1,10}$'),
  CONSTRAINT "CHK_srs_sections_title" CHECK (length(btrim("title")) > 0),
  CONSTRAINT "CHK_srs_sections_version" CHECK ("version" > 0)
);
CREATE INDEX "IDX_srs_sections_srs" ON "srs_sections" ("srsId", "sortOrder");

ALTER TABLE "srs_requirements" ADD CONSTRAINT "FK_srs_requirements_section" FOREIGN KEY ("sectionId") REFERENCES "srs_sections"("id");
ALTER TABLE "srs_requirements" ADD COLUMN "version" integer NOT NULL DEFAULT 1;
ALTER TABLE "srs_requirements" ADD COLUMN "updatedByUserId" integer NULL;
ALTER TABLE "srs_requirements" ADD COLUMN "deletedByUserId" integer NULL;
ALTER TABLE "srs_requirements" ADD CONSTRAINT "CHK_srs_requirements_version" CHECK ("version" > 0);
CREATE INDEX "IDX_srs_requirements_section" ON "srs_requirements" ("sectionId");

CREATE TABLE "srs_blocks" (
  "id" SERIAL NOT NULL,
  "tenantId" integer NOT NULL,
  "srsId" integer NOT NULL,
  "sectionId" integer NOT NULL,
  "kind" character varying(12) NOT NULL,
  "html" text NULL,
  "requirementId" integer NULL,
  "sortOrder" integer NOT NULL DEFAULT 0,
  "version" integer NOT NULL DEFAULT 1,
  "createdByUserId" integer NULL,
  "updatedByUserId" integer NULL,
  "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
  "deletedAt" TIMESTAMP NULL,
  "deletedByUserId" integer NULL,
  CONSTRAINT "PK_srs_blocks" PRIMARY KEY ("id"),
  CONSTRAINT "FK_srs_blocks_srs" FOREIGN KEY ("srsId") REFERENCES "srs_documents"("id"),
  CONSTRAINT "FK_srs_blocks_section" FOREIGN KEY ("sectionId") REFERENCES "srs_sections"("id"),
  CONSTRAINT "FK_srs_blocks_requirement" FOREIGN KEY ("requirementId") REFERENCES "srs_requirements"("id"),
  CONSTRAINT "CHK_srs_blocks_kind" CHECK (
    ("kind" = 'text' AND "html" IS NOT NULL AND "requirementId" IS NULL)
    OR ("kind" = 'requirement' AND "requirementId" IS NOT NULL AND "html" IS NULL)),
  CONSTRAINT "CHK_srs_blocks_version" CHECK ("version" > 0)
);
CREATE INDEX "IDX_srs_blocks_section" ON "srs_blocks" ("sectionId", "sortOrder");
-- A requirement appears in at most one live block.
CREATE UNIQUE INDEX "UQ_srs_blocks_requirement" ON "srs_blocks" ("requirementId") WHERE "deletedAt" IS NULL AND "requirementId" IS NOT NULL;

CREATE TABLE "srs_comments" (
  "id" SERIAL NOT NULL,
  "tenantId" integer NOT NULL,
  "srsId" integer NOT NULL,
  "sectionId" integer NULL,
  "requirementId" integer NULL,
  "parentId" integer NULL,
  "body" text NOT NULL,
  "authorUserId" integer NOT NULL,
  "resolvedAt" TIMESTAMP NULL,
  "resolvedByUserId" integer NULL,
  "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
  "deletedAt" TIMESTAMP NULL,
  "deletedByUserId" integer NULL,
  CONSTRAINT "PK_srs_comments" PRIMARY KEY ("id"),
  CONSTRAINT "FK_srs_comments_srs" FOREIGN KEY ("srsId") REFERENCES "srs_documents"("id"),
  CONSTRAINT "FK_srs_comments_section" FOREIGN KEY ("sectionId") REFERENCES "srs_sections"("id"),
  CONSTRAINT "FK_srs_comments_requirement" FOREIGN KEY ("requirementId") REFERENCES "srs_requirements"("id"),
  CONSTRAINT "FK_srs_comments_parent" FOREIGN KEY ("parentId") REFERENCES "srs_comments"("id"),
  CONSTRAINT "CHK_srs_comments_body" CHECK (length(btrim("body")) > 0 AND length("body") <= 5000),
  -- Only a thread (not a reply) is resolved; resolved needs who and when.
  CONSTRAINT "CHK_srs_comments_resolved" CHECK (
    ("resolvedAt" IS NULL AND "resolvedByUserId" IS NULL)
    OR ("resolvedAt" IS NOT NULL AND "resolvedByUserId" IS NOT NULL AND "parentId" IS NULL))
);
CREATE INDEX "IDX_srs_comments_srs" ON "srs_comments" ("srsId", "createdAt");
CREATE INDEX "IDX_srs_comments_parent" ON "srs_comments" ("parentId");

CREATE TABLE "srs_edit_history" (
  "id" SERIAL NOT NULL,
  "tenantId" integer NOT NULL,
  "srsId" integer NOT NULL,
  "entityType" character varying(20) NOT NULL,
  "entityId" integer NULL,
  "action" character varying(20) NOT NULL,
  "before" jsonb NULL,
  "after" jsonb NULL,
  "reason" text NULL,
  "userId" integer NULL,
  "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
  CONSTRAINT "PK_srs_edit_history" PRIMARY KEY ("id"),
  CONSTRAINT "FK_srs_edit_history_srs" FOREIGN KEY ("srsId") REFERENCES "srs_documents"("id"),
  CONSTRAINT "CHK_srs_edit_history_entity" CHECK ("entityType" IN ('srs', 'section', 'block', 'requirement', 'comment')),
  CONSTRAINT "CHK_srs_edit_history_action" CHECK ("action" IN ('seeded', 'created', 'updated', 'moved', 'deleted', 'submitted', 'signed_off', 'unlocked', 'resolved', 'reopened'))
);
CREATE INDEX "IDX_srs_edit_history_srs" ON "srs_edit_history" ("srsId", "createdAt");
CREATE INDEX "IDX_srs_edit_history_entity" ON "srs_edit_history" ("entityType", "entityId", "createdAt");

CREATE FUNCTION tracker_srs_edit_history_is_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'srs_edit_history is append-only: history cannot be edited or deleted';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "TRG_srs_edit_history_append_only" BEFORE UPDATE OR DELETE ON "srs_edit_history"
  FOR EACH ROW EXECUTE FUNCTION tracker_srs_edit_history_is_append_only();

ALTER TABLE "srs_documents" ADD COLUMN "submittedForReviewAt" TIMESTAMP NULL;
ALTER TABLE "srs_documents" ADD COLUMN "submittedByUserId" integer NULL;
ALTER TABLE "srs_documents" ADD CONSTRAINT "CHK_srs_documents_signed_off" CHECK (
  "status" <> 'signed_off' OR ("signedOffByUserId" IS NOT NULL AND "signedOffAt" IS NOT NULL));

COMMIT;
