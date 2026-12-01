-- Requirements: work-item tree import from Excel (2026-12-01, plan approved
-- by the user). A Program Manager uploads an .xlsx (Epic -> User Story ->
-- Task), sees a dry-run preview, then imports into the EXISTING Requirements
-- tables (srs_epics, srs_stories, srs_criteria, srs_client_items,
-- srs_story_tickets, srs_story_requirements) and creates real Tracker tasks
-- (project_tasks) for Level 3 rows. See backend/src/requirements/srs-import.ts.
-- Additive only:
--   srs_imports      - one row per import run: file name + SHA-256, chosen
--                      module/phase, counts, who/when.
--   srs_import_keys  - the file's ID column (external key) -> the row it
--                      became (epic / story / task / decision), per SRS, so
--                      a re-upload updates instead of duplicating.
--   team_settings    + "requirementsImport" switch, OFF.
-- Nothing existing is changed. Run once (the apply script skips it if
-- srs_imports already exists). Rollback: 2026-12-requirements-import.down.sql.
BEGIN;

CREATE TABLE "srs_imports" (
  "id" SERIAL NOT NULL,
  "tenantId" integer NOT NULL,
  "srsId" integer NOT NULL,
  "projectId" integer NOT NULL,
  "fileName" character varying(255) NOT NULL,
  "fileHash" character varying(64) NOT NULL,
  "moduleId" integer NULL,
  "phaseId" integer NULL,
  "counts" jsonb NOT NULL DEFAULT '{}',
  "warningCount" integer NOT NULL DEFAULT 0,
  "importedByUserId" integer NOT NULL,
  "importedAt" TIMESTAMP NOT NULL DEFAULT now(),
  CONSTRAINT "PK_srs_imports" PRIMARY KEY ("id"),
  CONSTRAINT "FK_srs_imports_srs" FOREIGN KEY ("srsId") REFERENCES "srs_documents"("id")
);
CREATE INDEX "IDX_srs_imports_srs" ON "srs_imports" ("srsId");

CREATE TABLE "srs_import_keys" (
  "id" SERIAL NOT NULL,
  "tenantId" integer NOT NULL,
  "srsId" integer NOT NULL,
  "kind" character varying(10) NOT NULL,
  "externalId" character varying(100) NOT NULL,
  "entityId" integer NOT NULL,
  "firstImportId" integer NOT NULL,
  "lastImportId" integer NOT NULL,
  CONSTRAINT "PK_srs_import_keys" PRIMARY KEY ("id"),
  CONSTRAINT "UQ_srs_import_keys_external" UNIQUE ("srsId", "kind", "externalId"),
  CONSTRAINT "CHK_srs_import_keys_kind" CHECK ("kind" IN ('epic', 'story', 'task', 'decision')),
  CONSTRAINT "FK_srs_import_keys_srs" FOREIGN KEY ("srsId") REFERENCES "srs_documents"("id"),
  CONSTRAINT "FK_srs_import_keys_first" FOREIGN KEY ("firstImportId") REFERENCES "srs_imports"("id"),
  CONSTRAINT "FK_srs_import_keys_last" FOREIGN KEY ("lastImportId") REFERENCES "srs_imports"("id")
);

ALTER TABLE "team_settings" ADD COLUMN "requirementsImport" boolean NOT NULL DEFAULT false;

COMMIT;
