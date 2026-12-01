import * as fs from 'fs';
import * as path from 'path';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import ExcelJS from 'exceljs';
import { createTestApp } from './setup/test-app';
import { seedFixtures, Fixtures, FixtureUser } from './setup/fixtures';
import { addTask, addUser, seedRequirements } from './setup/requirements';
import { REQUIREMENTS_AUDIT } from '../src/requirements/requirements';
import { PerformanceMetricsService } from '../src/performance-metrics/performance-metrics.service';

// Requirements work-item import from Excel (2026-12-01): switch, PM-only,
// preview writes nothing, import is all-or-nothing into the existing srs_*
// tables + real Tracker tasks, re-upload updates by ID, existing tasks are
// only linked (never changed), migration rollback.
const MIGRATIONS = path.resolve(__dirname, '../migrations');
const read = (f: string) => fs.readFileSync(path.join(MIGRATIONS, f), 'utf8');

const HEADER = ['ID', 'Parent ID', 'Level', 'Work Item Type', 'Role', 'Title', 'Description', 'Acceptance Criteria', 'Open Decisions', 'Source Ref', 'Priority', 'Estimate', 'Assignee', 'Status', 'QA Result'];
type Row = Partial<Record<string, string>>;

async function workbook(rows: Row[], decisions?: string[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Tracker Import');
  ws.addRow(HEADER);
  for (const r of rows) ws.addRow(HEADER.map((h) => r[h] ?? ''));
  if (decisions) {
    const d = wb.addWorksheet('Open Decisions');
    for (const r of decisions) d.addRow(r);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('Requirements work-item import (e2e)', () => {
  let app: INestApplication;
  let ds: DataSource;
  let f: Fixtures;
  let tokenFor: (u: FixtureUser) => string;
  let srsId: number;
  let moduleId: number;
  let phaseId: number;
  let existingTask: number;
  let emmanuel: FixtureUser;
  let ba: FixtureUser;
  let file: Buffer;

  const auth = (u: FixtureUser) => ({ Authorization: `Bearer ${tokenFor(u)}` });
  const http = () => request(app.getHttpServer());
  const send = (u: FixtureUser, url: string, buf: Buffer, extra: Record<string, string> = {}) => {
    let r = http().post(url).set(auth(u)).field('projectId', String(f.projects.pLms)).field('srsId', String(srsId)).field('moduleId', String(moduleId)).field('phaseId', String(phaseId));
    for (const [k, v] of Object.entries(extra)) r = r.field(k, v);
    return r.attach('file', buf, 'Work_Item_Tree_Import_v5.xlsx');
  };
  const preview = (u: FixtureUser, buf: Buffer, extra: Record<string, string> = {}) => send(u, '/requirements/import/preview', buf, extra);
  const run = (u: FixtureUser, buf: Buffer, extra: Record<string, string> = {}) => send(u, '/requirements/import', buf, extra);
  const setSwitches = (tree: boolean, imp: boolean) => http().put('/requirements/settings').set(auth(f.users.pm)).send({ requirementsTree: tree, requirementsImport: imp }).expect(200);
  const counts = async () => {
    const [r] = await ds.query(`SELECT (SELECT count(*) FROM srs_epics)::int AS epics, (SELECT count(*) FROM srs_stories)::int AS stories, (SELECT count(*) FROM srs_criteria)::int AS criteria,
      (SELECT count(*) FROM srs_client_items)::int AS items, (SELECT count(*) FROM srs_story_tickets)::int AS links, (SELECT count(*) FROM srs_story_requirements)::int AS reqlinks,
      (SELECT count(*) FROM project_tasks)::int AS tasks, (SELECT count(*) FROM srs_import_keys)::int AS keys, (SELECT count(*) FROM srs_imports)::int AS imports`);
    return r;
  };
  const ROWS = (): Row[] => [
    { ID: 'EP-1', Level: '1', 'Work Item Type': 'Epic', Title: 'Imported epic', 'Source Ref': 'SRS 4.1' },
    { ID: 'ST-1', 'Parent ID': 'EP-1', Level: '2', 'Work Item Type': 'User Story', Title: 'Imported story', Description: 'As a clerk, I want to record a lien so that it is tracked.', 'Acceptance Criteria': '1. Saved\n2. Locked', 'Source Ref': `LN-01, TRK-${existingTask}` },
    { ID: 'TK-1', 'Parent ID': 'ST-1', Level: '3', 'Work Item Type': 'Task', Role: 'Developer', Title: 'Build it', Assignee: 'devA@test.local', Priority: 'High', Estimate: '6' },
    { ID: 'TK-2', 'Parent ID': 'ST-1', Level: '3', 'Work Item Type': 'Task', Role: 'QA', Title: 'Test it', Assignee: 'Emmunavel', Status: 'Done', 'QA Result': 'Pass' },
  ];
  const DECISIONS = [
    ['Decision ID', 'Story ID', 'Decision', 'Owner', 'Baseline', 'Status'],
    ['D-1', 'ST-1', 'Which fee table applies?', 'Client', '2025 table', 'Open'],
  ];

  beforeAll(async () => {
    const t = await createTestApp();
    app = t.app;
    ds = t.dataSource;
    tokenFor = t.tokenFor;
    f = await seedFixtures(ds);
    await ds.query(`TRUNCATE team_settings, audit_logs, project_tasks RESTART IDENTITY CASCADE`);
    srsId = await seedRequirements(ds, f);
    emmanuel = await addUser(ds, f, 'emmanuel', 'developer', [f.projects.pLms]);
    ba = await addUser(ds, f, 'ba', 'ba', [f.projects.pLms]);
    await ds.query(`UPDATE users SET "fullName" = 'Emmanuel Joseph' WHERE id = $1`, [emmanuel.id]);
    existingTask = await addTask(ds, f, f.projects.pLms, 'Already in Tracker');
    [{ id: moduleId }] = await ds.query(`SELECT id FROM modules WHERE "projectId" = $1 ORDER BY id LIMIT 1`, [f.projects.pLms]);
    [{ id: phaseId }] = await ds.query(`SELECT id FROM phases WHERE "moduleId" = $1 ORDER BY id LIMIT 1`, [moduleId]);
    await ds.query(`UPDATE projects SET "performanceTrackingEnabled" = true WHERE id = $1`, [f.projects.pLms]);
    file = await workbook(ROWS(), DECISIONS);
  });

  afterAll(async () => {
    if (ds) {
      await ds.query(`DELETE FROM srs_import_keys; DELETE FROM srs_imports;`);
      // Leave no tasks / links behind for the next test file (they share the fixture projects).
      await ds.query(`TRUNCATE srs_story_tickets, project_tasks RESTART IDENTITY CASCADE`);
      await ds.query(`TRUNCATE team_settings, audit_logs RESTART IDENTITY CASCADE`);
    }
    if (app) await app.close();
  });

  it('switch OFF by default: 404 for everyone; /me canImport false', async () => {
    await setSwitches(true, false);
    expect((await http().get('/requirements/me').set(auth(f.users.pm)).expect(200)).body.canImport).toBe(false);
    await http().get('/requirements/import/options').set(auth(f.users.pm)).expect(404);
    await preview(f.users.pm, file).expect(404);
    await run(f.users.pm, file).expect(404);
    // Requirements itself OFF also hides it, even with the import switch on.
    await setSwitches(false, true);
    await http().get('/requirements/import/options').set(auth(f.users.pm)).expect(404);
  });

  it('switch ON: PM, Admin and BA ([CC-021b]); Executive, QA, Developer get 403 (audited); BA only own projects', async () => {
    await setSwitches(true, true);
    for (const u of [f.users.pm, f.users.admin, ba]) expect((await http().get('/requirements/me').set(auth(u)).expect(200)).body.canImport).toBe(true);
    await ds.query(`DELETE FROM audit_logs`);
    for (const u of [f.users.exec, f.users.qaB, f.users.devA]) {
      expect((await http().get('/requirements/me').set(auth(u)).expect(200)).body.canImport).toBe(false);
      await http().get('/requirements/import/options').set(auth(u)).expect(403);
      await preview(u, file).expect(403);
      await run(u, file).expect(403);
    }
    const blocked = await ds.query(`SELECT "userId" FROM audit_logs WHERE action = $1`, [REQUIREMENTS_AUDIT.WORK_ITEMS_IMPORT_BLOCKED]);
    expect(blocked).toHaveLength(9);
    // Admin: every project. BA (on LMS only): LMS only; another project is "not found".
    expect((await http().get('/requirements/import/options').set(auth(f.users.admin)).expect(200)).body.projects.length).toBeGreaterThan(1);
    const baOpts = (await http().get('/requirements/import/options').set(auth(ba)).expect(200)).body;
    expect(baOpts.projects.map((p: any) => p.id)).toEqual([f.projects.pLms]);
    expect(baOpts.srs.map((s: any) => s.id)).toEqual([srsId]);
    await preview(ba, file).expect(201);
    const [mA] = await ds.query(`SELECT id FROM modules WHERE "projectId" = $1 AND "isActive" = true LIMIT 1`, [f.projects.pA]);
    await http().post('/requirements/import/preview').set(auth(ba)).field('projectId', String(f.projects.pA)).field('moduleId', String(mA.id)).field('phaseId', String(phaseId)).attach('file', file, 'x.xlsx').expect(404);
    const opts = (await http().get('/requirements/import/options').set(auth(f.users.pm)).expect(200)).body;
    expect(opts.srs).toEqual([expect.objectContaining({ id: srsId, projectId: f.projects.pLms, locked: false, lastImport: null })]);
    expect(opts.modules.map((m: any) => m.id)).toContain(moduleId);
  });

  it('bad input: not xlsx, module of another project', async () => {
    await preview(f.users.pm, Buffer.from('ID,Title\n1,x')).expect(400);
    const [other] = await ds.query(`SELECT id FROM modules WHERE "projectId" = $1 LIMIT 1`, [f.projects.pA]);
    const r = await http().post('/requirements/import/preview').set(auth(f.users.pm)).field('projectId', String(f.projects.pLms)).field('srsId', String(srsId)).field('moduleId', String(other.id)).field('phaseId', String(phaseId)).attach('file', file, 'x.xlsx').expect(400);
    expect(r.body.message).toMatch(/active module of LMS/);
    // An SRS of another project is not found.
    await http().post('/requirements/import/preview').set(auth(f.users.pm)).field('projectId', String(f.projects.pA)).field('srsId', String(srsId)).field('moduleId', String(moduleId)).field('phaseId', String(phaseId)).attach('file', file, 'x.xlsx').expect(404);
  });

  it('preview is a dry run: tree, counts, unknown assignee with suggestion - nothing written', async () => {
    const before = await counts();
    const body = (await preview(f.users.pm, file).expect(201)).body;
    expect(await counts()).toEqual(before);
    expect(body.canImport).toBe(false);
    expect(body.counts).toMatchObject({ rows: 4, epics: { create: 1 }, stories: { create: 1 }, tasks: { create: 2 }, decisions: { create: 1 }, errors: 1 });
    expect(body.unknownAssignees).toEqual([{ name: 'Emmunavel', rows: [5], suggestions: [expect.objectContaining({ id: emmanuel.id, name: 'Emmanuel Joseph' })] }]);
    expect(body.tree[0]).toMatchObject({ id: 'EP-1', action: 'create', stories: [expect.objectContaining({ id: 'ST-1', criteria: 2, tasks: [expect.objectContaining({ id: 'TK-1', kind: 'dev' }), expect.objectContaining({ id: 'TK-2', kind: 'qa' })] })] });
    expect(body.issues.map((i: any) => i.field)).toEqual(expect.arrayContaining(['Status', 'QA Result']));
    // Import refuses while there is an error - and writes nothing.
    const r = await run(f.users.pm, file).expect(400);
    expect(r.body.message).toMatch(/1 error - nothing was imported/);
    expect(await counts()).toEqual(before);
  });

  it('import: one transaction into the existing tables; tasks in My work; existing task only linked; audit row', async () => {
    const before = await counts();
    const taskBefore = await ds.query(`SELECT * FROM project_tasks WHERE id = $1`, [existingTask]);
    const choices = { assignees: JSON.stringify({ Emmunavel: emmanuel.id }) };
    expect((await preview(f.users.pm, file, choices).expect(201)).body.canImport).toBe(true);
    const res = (await run(f.users.pm, file, choices).expect(201)).body;
    expect(res.createdTaskIds).toHaveLength(2);
    const after = await counts();
    expect(after.epics - before.epics).toBe(1);
    expect(after.stories - before.stories).toBe(1);
    expect(after.criteria - before.criteria).toBe(2);
    expect(after.items - before.items).toBe(1);
    expect(after.tasks - before.tasks).toBe(2);
    expect(after.links - before.links).toBe(3); // 2 new tasks + the existing TRK
    expect(after.reqlinks - before.reqlinks).toBe(1);
    expect(after.keys).toBe(5);
    expect(after.imports).toBe(1);

    const [story] = await ds.query(`SELECT s.*, e.code AS epic FROM srs_stories s JOIN srs_epics e ON e.id = s."epicId" WHERE s.code = 'ST-1'`);
    expect(story).toMatchObject({ epic: 'EP-1', status: 'draft', asA: 'clerk', iWant: 'to record a lien', soThat: 'it is tracked', srsId });
    const tasks = await ds.query(`SELECT * FROM project_tasks WHERE id = ANY($1) ORDER BY id`, [res.createdTaskIds]);
    expect(tasks.map((t: any) => [t.title, t.status, t.assigneeUserId, t.moduleId, t.phaseId, t.priority, t.estimatedHours && Number(t.estimatedHours), t.taskType])).toEqual([
      ['Build it', 'Development', f.users.devA.id, moduleId, phaseId, 'High', 6, 'feature'],
      ['Test it', 'Development', emmanuel.id, moduleId, phaseId, null, null, 'feature'],
    ]);
    const links = await ds.query(`SELECT "taskId", kind FROM srs_story_tickets WHERE "storyId" = $1 ORDER BY "taskId"`, [story.id]);
    expect(links).toEqual([
      { taskId: existingTask, kind: 'dev' },
      { taskId: res.createdTaskIds[0], kind: 'dev' },
      { taskId: res.createdTaskIds[1], kind: 'qa' },
    ]);
    // The existing task is untouched.
    expect(await ds.query(`SELECT * FROM project_tasks WHERE id = $1`, [existingTask])).toEqual(taskBefore);
    // Decision -> open client item blocking the story.
    const [item] = await ds.query(`SELECT i.status, i.question, l."storyId" FROM srs_client_items i JOIN srs_client_item_stories l ON l."itemId" = i.id WHERE i.question = 'Which fee table applies?'`);
    expect(item).toEqual({ status: 'open', question: 'Which fee table applies?', storyId: story.id });
    // Shows in the assignee's My work.
    const mine = (await http().get('/tasks/mine').set(auth(f.users.devA)).expect(200)).body;
    expect(mine.map((t: any) => t.id)).toContain(res.createdTaskIds[0]);
    // Audit.
    const [a] = await ds.query(`SELECT "userId", "entityId", details FROM audit_logs WHERE action = $1`, [REQUIREMENTS_AUDIT.WORK_ITEMS_IMPORTED]);
    expect(a.userId).toBe(f.users.pm.id);
    expect(a.entityId).toBe(res.importId);
    expect(JSON.parse(a.details)).toMatchObject({ srsId, fileName: 'Work_Item_Tree_Import_v5.xlsx', createdTaskIds: res.createdTaskIds });
  });

  // [CC-021b] the import's assignment is not judged for "Date set on time"
  // (D2): no item for an imported task; the same task without its import key
  // (a normal task) would get one.
  it('D2: imported tasks are not judged for their creation-time assignment', async () => {
    await ds.query(`UPDATE projects SET "performanceTrackingSince" = now() - interval '30 days' WHERE id = $1`, [f.projects.pLms]);
    const report = () => app.get(PerformanceMetricsService).computeReport(f.tenants.t1, { projectId: f.projects.pLms, now: new Date(Date.now() + 7 * 86_400_000) });
    const items = async () => (await report()).people.flatMap((p) => p.onTime.items).map((i) => i.taskId);
    const [key] = await ds.query(`SELECT * FROM srs_import_keys WHERE kind = 'task' AND "externalId" = 'TK-1'`);
    expect(await items()).not.toContain(key.entityId);
    await ds.query(`DELETE FROM srs_import_keys WHERE id = $1`, [key.id]);
    try {
      expect(await items()).toContain(key.entityId);
    } finally {
      await ds.query(`INSERT INTO srs_import_keys (id, "tenantId", "srsId", kind, "externalId", "entityId", "firstImportId", "lastImportId") VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, [
        key.id, key.tenantId, key.srsId, key.kind, key.externalId, key.entityId, key.firstImportId, key.lastImportId,
      ]);
    }
  });

  it('re-upload: updates by ID, no duplicates, imported tasks not changed', async () => {
    const before = await counts();
    const tasksBefore = await ds.query(`SELECT * FROM project_tasks ORDER BY id`);
    const rows = ROWS();
    rows[1]['Acceptance Criteria'] = '1. Saved\n2. Locked\n3. Audited';
    rows[1].Title = 'Imported story (renamed)';
    rows[2].Title = 'Build it - renamed in Excel';
    const buf = await workbook(rows, [...DECISIONS, ['D-2', 'ST-1', 'Lock scope?', 'PM', '', 'Closed']]);
    const choices = { assignees: JSON.stringify({ Emmunavel: emmanuel.id }) };
    const p = (await preview(f.users.pm, buf, choices).expect(201)).body;
    expect(p.counts).toMatchObject({ epics: { unchanged: 1 }, stories: { update: 1 }, tasks: { unchanged: 2 }, criteria: { create: 1 }, decisions: { create: 1, unchanged: 1 }, errors: 0 });
    expect(p.issues.map((i: any) => i.message)).toEqual(expect.arrayContaining([expect.stringMatching(/its title differs from the file; the task is not changed/)]));
    await run(f.users.pm, buf, choices).expect(201);
    const after = await counts();
    expect(after).toMatchObject({ epics: before.epics, stories: before.stories, criteria: before.criteria + 1, items: before.items + 1, tasks: before.tasks, links: before.links, imports: 2 });
    expect(await ds.query(`SELECT * FROM project_tasks ORDER BY id`)).toEqual(tasksBefore);
    expect((await ds.query(`SELECT title FROM srs_stories WHERE code = 'ST-1'`))[0].title).toBe('Imported story (renamed)');
    const [closed] = await ds.query(`SELECT status, "closedByUserId", length(resolution) >= 10 AS ok FROM srs_client_items WHERE question = 'Lock scope?'`);
    expect(closed).toEqual({ status: 'closed', closedByUserId: f.users.pm.id, ok: true });
  });

  it('a database failure mid-import rolls everything back', async () => {
    const before = await counts();
    const rows: Row[] = [
      { ID: 'EP-9', Level: '1', Title: 'Rollback epic' },
      { ID: 'ST-9', 'Parent ID': 'EP-9', Level: '2', Title: 'Rollback story', 'Acceptance Criteria': 'One' },
      { ID: 'TK-9', 'Parent ID': 'ST-9', Level: '3', Title: 'Rollback task', Assignee: 'devA@test.local' },
    ];
    // Make the last write (the task's key) fail.
    await ds.query(`ALTER TABLE srs_import_keys ADD CONSTRAINT "CHK_test_no_tk9" CHECK ("externalId" <> 'TK-9')`);
    try {
      await run(f.users.pm, await workbook(rows)).expect(500);
    } finally {
      await ds.query(`ALTER TABLE srs_import_keys DROP CONSTRAINT "CHK_test_no_tk9"`);
    }
    expect(await counts()).toEqual(before);
  });

  it('a project without an SRS: the import creates one (draft v1.0) in the same transaction', async () => {
    const [m] = await ds.query(`SELECT id FROM modules WHERE "projectId" = $1 AND "isActive" = true ORDER BY id LIMIT 1`, [f.projects.pA]);
    const [ph] = await ds.query(`INSERT INTO phases ("tenantId", "projectId", "projectName", "moduleId", "moduleName", name) VALUES ($1, $2, 'Project A', $3, 'Medical Claim', 'Build') RETURNING id`, [f.tenants.t1, f.projects.pA, m.id]);
    const rows: Row[] = [
      { ID: 'G01', Level: '1', 'Work Item Type': 'Epic', Title: 'Guided visit', 'Source Ref': `#${existingTask}; SRS 2` },
      { ID: 'VIS-01', 'Parent ID': 'G01', Level: '2', 'Work Item Type': 'User Story', Title: 'Start the right visit', 'Acceptance Criteria': 'AC1: Owner first' },
      { ID: 'VIS-01-MOB', 'Parent ID': 'VIS-01', Level: '3', 'Work Item Type': 'Task', Role: 'Mobile App Dev', Title: '[MOB] Visit screen', Assignee: 'devA@test.local' },
    ];
    const buf = await workbook(rows, [['#', 'Story ID', 'Decision needed', 'Decision owner', 'Decision / outcome', 'Status'], ['1', 'VIS-01', 'Confirm +252', 'PM', '', 'Open']]);
    const go = (path: string) =>
      http().post(path).set(auth(f.users.pm)).field('projectId', String(f.projects.pA)).field('newSrsName', 'Survey work items').field('moduleId', String(m.id)).field('phaseId', String(ph.id)).attach('file', buf, 'Survey.xlsx');
    const before = (await ds.query(`SELECT count(*)::int AS n FROM srs_documents`))[0].n;
    const p = (await go('/requirements/import/preview').expect(201)).body;
    expect(p.srs).toMatchObject({ id: null, isNew: true, name: 'Survey work items', projectName: 'Project A' });
    // TRK of another project (LMS) on the epic: not the epic's section, not linked.
    expect(p.tree[0].srsSection).toBe('SRS 2');
    expect((await ds.query(`SELECT count(*)::int AS n FROM srs_documents`))[0].n).toBe(before);
    const r = (await go('/requirements/import').expect(201)).body;
    const [doc] = await ds.query(`SELECT * FROM srs_documents WHERE id = $1`, [r.srsId]);
    expect(doc).toMatchObject({ projectId: f.projects.pA, name: 'Survey work items', version: '1.0', status: 'draft', createdByUserId: f.users.pm.id });
    expect(await ds.query(`SELECT code FROM srs_stories WHERE "srsId" = $1`, [r.srsId])).toEqual([{ code: 'VIS-01' }]);
    expect(await ds.query(`SELECT "externalId" FROM srs_import_keys WHERE "srsId" = $1 AND kind = 'decision'`, [r.srsId])).toEqual([{ externalId: '1' }]);
    // Same name again: refused, choose the existing SRS instead.
    expect((await go('/requirements/import/preview').expect(400)).body.message).toMatch(/already has an SRS called "Survey work items"/);
  });

  it('a signed-off SRS is refused', async () => {
    await ds.query(`UPDATE srs_documents SET status = 'signed_off', "signedOffByUserId" = $2, "signedOffAt" = now() WHERE id = $1`, [srsId, f.users.pm.id]);
    try {
      expect((await preview(f.users.pm, file).expect(400)).body.message).toMatch(/signed off and locked/);
      expect((await http().get('/requirements/import/options').set(auth(f.users.pm)).expect(200)).body.srs[0].locked).toBe(true);
    } finally {
      await ds.query(`UPDATE srs_documents SET status = 'in_review', "signedOffByUserId" = NULL, "signedOffAt" = NULL WHERE id = $1`, [srsId]);
    }
  });

  it('migration rollback removes the import tables and switch; imported rows stay; re-applies cleanly', async () => {
    const before = await counts();
    await ds.query(read('2026-12-requirements-import.down.sql'));
    expect(await ds.query(`SELECT table_name FROM information_schema.tables WHERE table_name IN ('srs_imports', 'srs_import_keys')`)).toEqual([]);
    expect(await ds.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'team_settings' AND column_name = 'requirementsImport'`)).toEqual([]);
    expect((await ds.query(`SELECT count(*)::int AS n FROM srs_stories`))[0].n).toBe(before.stories);
    await ds.query(read('2026-12-requirements-import.sql'));
    const [d] = await ds.query(`SELECT column_default FROM information_schema.columns WHERE table_name = 'team_settings' AND column_name = 'requirementsImport'`);
    expect(d.column_default).toBe('false');
  });
});
