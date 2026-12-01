import * as fs from 'fs';
import * as path from 'path';
import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { createTestApp } from './setup/test-app';
import { seedFixtures, Fixtures } from './setup/fixtures';

// Requirements traceability Stage 3 (2026-11-25): the real migration, seed
// and rollback files for the SRS editor. Columns vs entities are checked in
// test/setup/schema.ts.
const MIGRATIONS = path.resolve(__dirname, '../migrations');
const read = (f: string) => fs.readFileSync(path.join(MIGRATIONS, f), 'utf8');
const noTx = (sql: string) => sql.replace(/^BEGIN;$/m, '').replace(/^COMMIT;$/m, '');

describe('Requirements Stage 3 migration + seed (e2e)', () => {
  let app: INestApplication;
  let ds: DataSource;
  let f: Fixtures;
  let srsId: number;
  let tenantId: number;
  const project = (sql: string) => {
    expect(sql).toContain('v_project integer := 6; -- SEED_PROJECT');
    return sql.replace('v_project integer := 6; -- SEED_PROJECT', `v_project integer := ${f.projects.pLms};`);
  };
  const seed1 = () =>
    noTx(read('2026-11-requirements-s1-seed.sql'))
      .replace('v_project integer := 6; -- SEED_PROJECT', `v_project integer := ${f.projects.pLms};`)
      .replace(`v_reviewer_pattern text := 'Vignesh%'; -- SEED_REVIEWER`, `v_reviewer_pattern text := 'Name pm';`);
  const seed3 = () => noTx(project(read('2026-11-requirements-s3-seed.sql')));
  const n = async (sql: string, params: any[] = []) => Number((await ds.query(sql, params))[0].n);
  const snapshot = () =>
    ds.query(
      `SELECT r.code, r.prefix, r.seq, r.text, r.priority, r."deletedAt",
              (SELECT array_agg(s.code ORDER BY s.code) FROM srs_story_requirements l JOIN srs_stories s ON s.id = l."storyId" WHERE l."requirementId" = r.id) AS stories
         FROM srs_requirements r WHERE r."srsId" = $1 ORDER BY r.code`,
      [srsId],
    );

  beforeAll(async () => {
    const t = await createTestApp();
    app = t.app;
    ds = t.dataSource;
    f = await seedFixtures(ds);
    await ds.query(seed1());
    [{ id: srsId, tenantId }] = await ds.query(`SELECT id, "tenantId" FROM srs_documents`);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('seeds the 6 sections with their requirement blocks in order; IDs, text, priority and story links unchanged; running it again changes nothing', async () => {
    const before = await snapshot();
    const results = await n(`SELECT count(*) n FROM srs_criterion_results`);
    await ds.query(seed3());
    await ds.query(seed3());
    const sections = await ds.query(
      `SELECT s.number, s.title, s.prefix, s."sortOrder", s."parentId", s."tenantId",
              array_agg(r.code ORDER BY b."sortOrder") AS ids
         FROM srs_sections s JOIN srs_blocks b ON b."sectionId" = s.id JOIN srs_requirements r ON r.id = b."requirementId"
        WHERE s."srsId" = $1 GROUP BY s.id ORDER BY s."sortOrder"`,
      [srsId],
    );
    expect(sections.map((s: any) => [s.number, s.title, s.prefix, s.ids.length])).toEqual([
      ['4.1', 'Formal lien', 'LN', 12],
      ['4.2', 'Historical unregistered lien', 'HL', 5],
      ['5.1', 'Litigation', 'LT', 5],
      ['5.2', 'Court collateral', 'CC', 6],
      ['6', 'Common: field flag, locks, map, documents, audit', 'CM', 8],
      ['3, 9', 'Security and access', 'NFR', 4],
    ]);
    expect(sections.every((s: any) => s.parentId === null && s.tenantId === tenantId)).toBe(true);
    expect(sections[0].ids.slice(0, 3)).toEqual(['LN-01', 'LN-02', 'LN-03']);
    expect(sections[5].ids).toEqual(['NFR-1', 'NFR-2', 'NFR-3', 'NFR-4']);
    expect(await n(`SELECT count(*) n FROM srs_requirements WHERE "sectionId" IS NULL`)).toBe(0);
    expect(await n(`SELECT count(*) n FROM srs_blocks WHERE kind = 'requirement' AND html IS NULL AND version = 1`)).toBe(40);
    // Every requirement's section has its prefix.
    expect(await n(`SELECT count(*) n FROM srs_requirements r JOIN srs_sections s ON s.id = r."sectionId" WHERE s.prefix <> r.prefix`)).toBe(0);
    expect(await snapshot()).toEqual(before);
    expect(await n(`SELECT count(*) n FROM srs_criterion_results`)).toBe(results);
    expect(await n(`SELECT count(*) n FROM srs_requirements WHERE version = 1`)).toBe(40);
    const history = await ds.query(`SELECT "entityType", "entityId", action, after, "userId" FROM srs_edit_history`);
    expect(history).toEqual([{ entityType: 'srs', entityId: srsId, action: 'seeded', after: { sections: 6, requirementBlocks: 40 }, userId: null }]);
    expect((await ds.query(`SELECT status FROM srs_documents WHERE id = $1`, [srsId]))[0].status).toBe('in_review');
  });

  it('the seed refuses when the SRS is missing', async () => {
    const sql = noTx(read('2026-11-requirements-s3-seed.sql')).replace('v_project integer := 6; -- SEED_PROJECT', 'v_project integer := 999999;');
    await expect(ds.query(sql)).rejects.toThrow(/not found/);
  });

  it('the seed stops, writing nothing, if a requirement has an unknown prefix', async () => {
    await ds.query(`UPDATE srs_documents SET name = 'Other' WHERE id = $1`, [srsId]);
    await ds.query(`INSERT INTO srs_documents ("tenantId", "projectId", name, version, status) VALUES ($1, $2, 'Lien, Litigation & Court Collateral', '1.0', 'draft')`, [tenantId, f.projects.pLms]);
    const [{ id: other }] = await ds.query(`SELECT id FROM srs_documents WHERE name = 'Lien, Litigation & Court Collateral'`);
    await ds.query(`INSERT INTO srs_requirements ("tenantId", "srsId", code, prefix, seq, text, priority) VALUES ($1, $2, 'XX-01', 'XX', 1, 'x', 'low')`, [tenantId, other]);
    try {
      await expect(ds.query(seed3())).rejects.toThrow(/outside LN\/HL\/LT\/CC\/CM\/NFR/);
      expect(await n(`SELECT count(*) n FROM srs_sections WHERE "srsId" = $1`, [other])).toBe(0);
    } finally {
      await ds.query(`DELETE FROM srs_requirements WHERE "srsId" = $1`, [other]);
      await ds.query(`DELETE FROM srs_documents WHERE id = $1`, [other]);
      await ds.query(`UPDATE srs_documents SET name = 'Lien, Litigation & Court Collateral' WHERE id = $1`, [srsId]);
    }
  });

  it('edit history is append-only', async () => {
    await expect(ds.query(`UPDATE srs_edit_history SET reason = 'x'`)).rejects.toThrow(/append-only/);
    await expect(ds.query(`DELETE FROM srs_edit_history`)).rejects.toThrow(/append-only/);
    await expect(ds.query(`INSERT INTO srs_edit_history ("tenantId", "srsId", "entityType", action) VALUES ($1, $2, 'srs', 'renamed')`, [tenantId, srsId])).rejects.toThrow(/CHK_srs_edit_history_action/);
  });

  it('blocks: text needs HTML and no requirement, requirement needs a requirement and no HTML; one live block per requirement', async () => {
    const [{ id: section }] = await ds.query(`SELECT id FROM srs_sections WHERE number = '4.1'`);
    const [{ id: req, block }] = await ds.query(`SELECT r.id, b.id AS block FROM srs_requirements r JOIN srs_blocks b ON b."requirementId" = r.id WHERE r.code = 'LN-01'`);
    const ins = (kind: string, html: string | null, requirementId: number | null) =>
      ds.query(`INSERT INTO srs_blocks ("tenantId", "srsId", "sectionId", kind, html, "requirementId") VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`, [tenantId, srsId, section, kind, html, requirementId]);
    await expect(ins('text', null, null)).rejects.toThrow(/CHK_srs_blocks_kind/);
    await expect(ins('text', '<p>x</p>', req)).rejects.toThrow(/CHK_srs_blocks_kind/);
    await expect(ins('requirement', '<p>x</p>', req)).rejects.toThrow(/CHK_srs_blocks_kind/);
    await expect(ins('table', '<p>x</p>', null)).rejects.toThrow(/CHK_srs_blocks_kind/);
    await expect(ins('requirement', null, req)).rejects.toThrow(/UQ_srs_blocks_requirement/);
    // After the old block is deleted, the requirement can be placed again.
    await ds.query(`UPDATE srs_blocks SET "deletedAt" = now() WHERE id = $1`, [block]);
    const [{ id: moved }] = await ins('requirement', null, req);
    const [{ id: text }] = await ins('text', '<p>Intro</p>', null);
    await ds.query(`DELETE FROM srs_blocks WHERE id IN ($1, $2)`, [moved, text]);
    await ds.query(`UPDATE srs_blocks SET "deletedAt" = NULL WHERE id = $1`, [block]);
  });

  it('sections: prefix is upper-case letters, title not blank, not its own parent', async () => {
    const ins = (title: string, prefix: string | null) =>
      ds.query(`INSERT INTO srs_sections ("tenantId", "srsId", number, title, prefix) VALUES ($1, $2, '7', $3, $4) RETURNING id`, [tenantId, srsId, title, prefix]);
    await expect(ins('Master lists', 'ln')).rejects.toThrow(/CHK_srs_sections_prefix/);
    await expect(ins('Master lists', 'L-N')).rejects.toThrow(/CHK_srs_sections_prefix/);
    await expect(ins('   ', null)).rejects.toThrow(/CHK_srs_sections_title/);
    const [{ id }] = await ins('Master lists', null);
    await expect(ds.query(`UPDATE srs_sections SET "parentId" = id WHERE id = $1`, [id])).rejects.toThrow(/CHK_srs_sections_not_own_parent/);
    await ds.query(`DELETE FROM srs_sections WHERE id = $1`, [id]);
  });

  it('comments: body 1-5000 characters; only a thread is resolved, with who and when', async () => {
    const author = f.users.pm.id;
    const ins = (body: string, parentId: number | null = null) =>
      ds.query(`INSERT INTO srs_comments ("tenantId", "srsId", body, "authorUserId", "parentId") VALUES ($1, $2, $3, $4, $5) RETURNING id`, [tenantId, srsId, body, author, parentId]);
    await expect(ins('  ')).rejects.toThrow(/CHK_srs_comments_body/);
    await expect(ins('x'.repeat(5001))).rejects.toThrow(/CHK_srs_comments_body/);
    const [{ id: thread }] = await ins('Please confirm the release flow');
    const [{ id: reply }] = await ins('Confirmed with the client', thread);
    await expect(ds.query(`UPDATE srs_comments SET "resolvedAt" = now() WHERE id = $1`, [thread])).rejects.toThrow(/CHK_srs_comments_resolved/);
    await expect(ds.query(`UPDATE srs_comments SET "resolvedAt" = now(), "resolvedByUserId" = $2 WHERE id = $1`, [reply, author])).rejects.toThrow(/CHK_srs_comments_resolved/);
    await ds.query(`UPDATE srs_comments SET "resolvedAt" = now(), "resolvedByUserId" = $2 WHERE id = $1`, [thread, author]);
    await ds.query(`DELETE FROM srs_comments WHERE id IN ($1, $2)`, [reply, thread]);
  });

  it('signed off needs who and when', async () => {
    await expect(ds.query(`UPDATE srs_documents SET status = 'signed_off' WHERE id = $1`, [srsId])).rejects.toThrow(/CHK_srs_documents_signed_off/);
    await ds.query(`UPDATE srs_documents SET status = 'signed_off', "signedOffByUserId" = $2, "signedOffAt" = now() WHERE id = $1`, [srsId, f.users.pm.id]);
    await ds.query(`UPDATE srs_documents SET status = 'in_review', "signedOffByUserId" = NULL, "signedOffAt" = NULL WHERE id = $1`, [srsId]);
  });

  it('rollback removes Stage 3 cleanly and leaves Stage 1-2 data; it applies again', async () => {
    const before = await snapshot();
    await ds.query(read('2026-11-requirements-s3.down.sql'));
    for (const t of ['srs_sections', 'srs_blocks', 'srs_comments', 'srs_edit_history']) {
      expect(await n(`SELECT count(*) n FROM information_schema.tables WHERE table_name = $1`, [t])).toBe(0);
    }
    expect(await n(`SELECT count(*) n FROM information_schema.columns WHERE table_name = 'srs_requirements' AND column_name IN ('version', 'updatedByUserId', 'deletedByUserId')`)).toBe(0);
    expect(await n(`SELECT count(*) n FROM information_schema.columns WHERE table_name = 'srs_documents' AND column_name LIKE 'submitted%'`)).toBe(0);
    expect(await n(`SELECT count(*) n FROM srs_requirements WHERE "sectionId" IS NOT NULL`)).toBe(0);
    expect(await snapshot()).toEqual(before);
    expect(await n(`SELECT count(*) n FROM srs_stories`)).toBe(23);
    // Put Stage 3 back for the rest of the run.
    await ds.query(read('2026-11-requirements-s3.sql'));
    await ds.query(seed3());
    expect(await n(`SELECT count(*) n FROM srs_blocks`)).toBe(40);
  });
});
