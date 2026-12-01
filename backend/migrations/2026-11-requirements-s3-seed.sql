-- Requirements traceability, Stage 3 seed (2026-11-25): the Lien SRS's
-- section outline for the editor. Numbers are the real SRS section numbers
-- from docs/samples/traceability-tree.html and the titles are the epic names
-- (decided by the user; BA can rename later):
--   4.1   Formal lien                                       LN
--   4.2   Historical unregistered lien                      HL
--   5.1   Litigation                                        LT
--   5.2   Court collateral                                  CC
--   6     Common: field flag, locks, map, documents, audit  CM
--   3, 9  Security and access                              NFR
-- Each section gets its prefix's requirements as requirement blocks, in
-- their current order. Requirement IDs, text, priority, stories, links and
-- results are NOT changed - only srs_requirements."sectionId" is filled.
-- Stops (nothing written) if any live requirement has a prefix outside
-- these six. One 'seeded' history row.
-- Needs 2026-11-requirements-s1/-s2 (+ seeds) and 2026-11-requirements-s3.sql.
-- Safe to run twice: does nothing if the SRS already has sections.
BEGIN;
DO $seed$
DECLARE
  v_project integer := 6; -- SEED_PROJECT
  v_srs integer;
  v_tenant integer;
  v_section integer;
  v_left integer;
  r record;
BEGIN
  SELECT id, "tenantId" INTO v_srs, v_tenant FROM srs_documents
    WHERE "projectId" = v_project AND name = 'Lien, Litigation & Court Collateral' AND version = '1.0' AND "deletedAt" IS NULL;
  IF v_srs IS NULL THEN RAISE EXCEPTION 'Lien SRS v1.0 not found for project %', v_project; END IF;
  IF EXISTS (SELECT 1 FROM srs_sections WHERE "srsId" = v_srs) THEN
    RAISE NOTICE 'Sections already seeded for SRS % - nothing done', v_srs;
    RETURN;
  END IF;
  SELECT count(*) INTO v_left FROM srs_requirements
    WHERE "srsId" = v_srs AND "deletedAt" IS NULL AND prefix NOT IN ('LN', 'HL', 'LT', 'CC', 'CM', 'NFR');
  IF v_left > 0 THEN RAISE EXCEPTION '% requirement(s) have a prefix outside LN/HL/LT/CC/CM/NFR - seed stopped', v_left; END IF;

  FOR r IN SELECT * FROM (VALUES
      (1, '4.1', 'Formal lien', 'LN'),
      (2, '4.2', 'Historical unregistered lien', 'HL'),
      (3, '5.1', 'Litigation', 'LT'),
      (4, '5.2', 'Court collateral', 'CC'),
      (5, '6', 'Common: field flag, locks, map, documents, audit', 'CM'),
      (6, '3, 9', 'Security and access', 'NFR')
    ) AS s(ord, num, title, prefix) ORDER BY ord
  LOOP
    INSERT INTO srs_sections ("tenantId", "srsId", number, title, prefix, "sortOrder")
      VALUES (v_tenant, v_srs, r.num, r.title, r.prefix, r.ord) RETURNING id INTO v_section;
    UPDATE srs_requirements SET "sectionId" = v_section
      WHERE "srsId" = v_srs AND prefix = r.prefix AND "deletedAt" IS NULL;
    INSERT INTO srs_blocks ("tenantId", "srsId", "sectionId", kind, "requirementId", "sortOrder")
      SELECT v_tenant, v_srs, v_section, 'requirement', id, row_number() OVER (ORDER BY "sortOrder", seq)
        FROM srs_requirements WHERE "srsId" = v_srs AND prefix = r.prefix AND "deletedAt" IS NULL;
  END LOOP;

  INSERT INTO srs_edit_history ("tenantId", "srsId", "entityType", "entityId", action, after)
    VALUES (v_tenant, v_srs, 'srs', v_srs, 'seeded',
      jsonb_build_object('sections', 6, 'requirementBlocks', (SELECT count(*) FROM srs_blocks WHERE "srsId" = v_srs)));
END $seed$;
COMMIT;
