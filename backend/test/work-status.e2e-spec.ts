import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createTestApp } from './setup/test-app';
import { seedFixtures, Fixtures, FixtureUser } from './setup/fixtures';

// Work status (2026-11-26, switch "mywork_work_status" in
// team_settings.myWorkScreen): GET /tasks/mine/work-status (My work) and
// GET /tasks/team (column, filter, counts). Display only, OFF by default.
describe('Work status (e2e)', () => {
  let app: INestApplication;
  let ds: DataSource;
  let f: Fixtures;
  let tokenFor: (u: FixtureUser) => string;
  let phaseId: number;
  const ids: Record<string, number> = {};

  const get = (u: FixtureUser, url: string) => request(app.getHttpServer()).get(url).set({ Authorization: `Bearer ${tokenFor(u)}` });
  const put = (u: FixtureUser, body: any) =>
    request(app.getHttpServer()).put('/my-work-screen/settings').set({ Authorization: `Bearer ${tokenFor(u)}` }).send(body);
  const newTask = async (title: string, status: string, assignee: FixtureUser, extra: { dependencyTicketId?: number; projectId?: number } = {}) =>
    (
      await ds.query(
        `INSERT INTO project_tasks ("tenantId", "projectId", "projectName", "moduleId", "moduleName", "phaseId", "phaseName", "title", "description", "status", "assigneeUserId", "assigneeEmail", "createdByUserId", "createdByEmail", "dependencyTicketId")
         VALUES ($1, $2, 'Project A', $3, 'Medical Claim', $4, 'Build', $5, 'x', $6, $7, $8, $9, $10, $11) RETURNING id`,
        [f.tenants.t1, extra.projectId ?? f.projects.pA, f.modules.mA, phaseId, title, status, assignee.id, assignee.email, f.users.pm.id, f.users.pm.email, extra.dependencyTicketId ?? null],
      )
    )[0].id as number;
  const ticket = async (parentTaskId: number, owner: FixtureUser, createdAt: string) =>
    (
      await ds.query(
        `INSERT INTO task_dependency_tickets ("tenantId", "parentTaskId", title, description, "ownerUserId", "ownerEmail", "createdByUserId", "createdByEmail", status, "createdAt")
         VALUES ($1, $2, 'Need API', 'x', $3, $4, $5, $6, 'open', $7) RETURNING id`,
        [f.tenants.t1, parentTaskId, owner.id, owner.email, f.users.devA.id, f.users.devA.email, createdAt],
      )
    )[0].id as number;

  beforeAll(async () => {
    const t = await createTestApp();
    app = t.app;
    ds = t.dataSource;
    tokenFor = t.tokenFor;
    f = await seedFixtures(ds);
    await ds.query(`TRUNCATE team_settings, project_tasks, task_dependency_tickets, task_flags, task_qa_reviews, audit_logs RESTART IDENTITY CASCADE`);
    phaseId = (
      await ds.query(
        `INSERT INTO phases ("tenantId", "projectId", "projectName", "moduleId", "moduleName", "name") VALUES ($1, $2, 'Project A', $3, 'Medical Claim', 'Build') RETURNING id`,
        [f.tenants.t1, f.projects.pA, f.modules.mA],
      )
    )[0].id;

    ids.own = await newTask('Own', 'Development', f.users.devA);
    // Waiting on devNone through a linked dependency task, plus a newer one.
    ids.waiting = await newTask('Waiting', 'Development', f.users.devA);
    const t1 = await ticket(ids.waiting, f.users.devNone, '2026-11-20T08:00:00Z');
    ids.linked = await newTask('Need API (dependency)', 'Development', f.users.devNone, { dependencyTicketId: t1 });
    await ticket(ids.waiting, f.users.devNone, '2026-11-22T08:00:00Z');
    // My own dependency.
    ids.self = await newTask('Self', 'Development', f.users.devA);
    await ticket(ids.self, f.users.devA, '2026-11-21T08:00:00Z');
    // Blocked (tracking ON for project A) - wins over its dependency.
    await ds.query(`UPDATE projects SET "performanceTrackingEnabled" = true WHERE id = $1`, [f.projects.pA]);
    ids.blocked = await newTask('Blocked', 'Development', f.users.devA);
    await ticket(ids.blocked, f.users.devNone, '2026-11-20T08:00:00Z');
    await ds.query(
      `INSERT INTO task_flags ("tenantId", "taskId", "projectId", kind, reason, "blockingOwnerExternal", external, "setByUserId", "setByAssignee", "setAt")
       VALUES ($1, $2, $3, 'blocker', 'Client has not sent the API keys', 'Client', true, $4, true, '2026-11-19T21:30:00Z')`,
      [f.tenants.t1, ids.blocked, f.projects.pA, f.users.devA.id],
    );
    // In peer review with devNone.
    ids.peer = await newTask('Peer', 'Peer Review', f.users.devA);
    await ds.query(
      `INSERT INTO task_qa_reviews ("tenantId", "taskId", "roundNumber", resolution, "submittedByUserId", "submittedByEmail", status, "reviewType", "reviewerUserId", "reviewerEmail")
       VALUES ($1, $2, 1, 'done', $3, $4, 'pending', 'peer', $5, $6)`,
      [f.tenants.t1, ids.peer, f.users.devA.id, f.users.devA.email, f.users.devNone.id, f.users.devNone.email],
    );
  });

  afterAll(async () => {
    await app?.close();
  });

  it('OFF by default: nothing on My work, nothing on Team tasks', async () => {
    await put(f.users.pm, { enabled: true, pilotUserIds: [] }).expect(200);
    expect((await get(f.users.devA, '/tasks/mine/work-status').expect(200)).body).toEqual({ on: false, items: [] });
    const team = (await get(f.users.pm, '/tasks/team?pageSize=200&workStatus=waiting').expect(200)).body;
    expect(team.workStatus).toEqual({ on: false, counts: null });
    // The filter is ignored while OFF.
    expect(team.tasks.some((t: any) => t.id === ids.own)).toBe(true);
    expect(team.tasks.every((t: any) => t.workStatus === undefined)).toBe(true);
  });

  it('the switch is saved in the existing setting, audited; leaving it out keeps it', async () => {
    await put(f.users.devA, { enabled: true, pilotUserIds: [], workStatus: true }).expect(403);
    await put(f.users.pm, { enabled: true, pilotUserIds: [], workStatus: 'yes' }).expect(400);
    const body = (await put(f.users.pm, { enabled: true, pilotUserIds: [], workStatus: true }).expect(200)).body;
    expect(body.settings.workStatus).toBe(true);
    await put(f.users.pm, { enabled: true, pilotUserIds: [] }).expect(200);
    expect((await get(f.users.pm, '/my-work-screen/settings').expect(200)).body.settings.workStatus).toBe(true);
    expect((await get(f.users.devA, '/my-work-screen/me').expect(200)).body).toEqual({ on: true, workStatus: true });
    const [row] = await ds.query(`SELECT details FROM audit_logs WHERE action = 'my_work_screen_updated' ORDER BY id DESC OFFSET 1 LIMIT 1`);
    expect(JSON.parse(row.details).after.workStatus).toBe(true);
  });

  it('My work: one status per own open task, viewer-relative "you"', async () => {
    const body = (await get(f.users.devA, '/tasks/mine/work-status').expect(200)).body;
    expect(body.on).toBe(true);
    const by = new Map(body.items.map((i: any) => [i.taskId, i]));
    expect(by.get(ids.own)).toEqual({ taskId: ids.own, kind: 'own', label: 'Own task', since: null });
    const w: any = by.get(ids.waiting);
    expect([w.kind, w.label, w.since]).toEqual(['waiting', `Waiting on Name devNone · #${ids.linked} +1 more`, '2026-11-20']);
    // [CC-008] the task being waited for: no due date set on it here.
    expect(w.detail).toEqual({
      text: `#${ids.linked} Need API (dependency) · Development`,
      due: { text: 'No due date', tone: 'none' },
      since: 'waiting since 20-11-2026',
    });
    expect((by.get(ids.self) as any).label).toMatch(/^Waiting on you · Dependency #\d+$/);
    expect((by.get(ids.self) as any).detail.text).toMatch(/^Dependency #\d+ Need API · Open$/);
    // 21:30 UTC on 19-11 is 20-11 in the team's time zone (EAT).
    expect(by.get(ids.blocked)).toEqual({ taskId: ids.blocked, kind: 'blocked', label: 'Blocked: Client has not sent the API keys', since: '2026-11-20' });
    // My work builds its own "Reviewing" rows; my task in peer review is mine.
    expect((by.get(ids.peer) as any).kind).toBe('own');
    expect(by.has(ids.linked)).toBe(false);
  });

  it('only for developer roles with the new screen', async () => {
    expect((await get(f.users.pm, '/tasks/mine/work-status').expect(200)).body.on).toBe(false);
    expect((await get(f.users.qaB, '/tasks/mine/work-status').expect(200)).body.on).toBe(false);
    await put(f.users.pm, { enabled: false, pilotUserIds: [] }).expect(200);
    expect((await get(f.users.devA, '/tasks/mine/work-status').expect(200)).body.on).toBe(false);
    await put(f.users.pm, { enabled: true, pilotUserIds: [] }).expect(200);
  });

  it('Team tasks: column value, counts before the filter, filter per kind', async () => {
    const all = (await get(f.users.pm, '/tasks/team?pageSize=200').expect(200)).body;
    expect(all.workStatus).toEqual({ on: true, counts: { all: 6, own: 2, waiting: 2, blocked: 1, reviewing: 1 } });
    const row = (id: number) => all.tasks.find((t: any) => t.id === id);
    expect(row(ids.peer).workStatus.label).toBe("Name devNone reviewing Name devA's work");
    expect(row(ids.self).workStatus.label).toMatch(/^Waiting on Name devA /);
    expect(row(ids.linked).workStatus.kind).toBe('own');

    const waiting = (await get(f.users.pm, '/tasks/team?pageSize=200&workStatus=waiting').expect(200)).body;
    expect(waiting.tasks.map((t: any) => t.id).sort()).toEqual([ids.waiting, ids.self].sort());
    expect(waiting.total).toBe(2);
    expect(waiting.workStatus.counts.all).toBe(6);
    const blocked = (await get(f.users.pm, '/tasks/team?pageSize=200&workStatus=blocked').expect(200)).body;
    expect(blocked.tasks.map((t: any) => t.id)).toEqual([ids.blocked]);
    // Unknown value = no filter.
    expect((await get(f.users.pm, '/tasks/team?pageSize=200&workStatus=x').expect(200)).body.total).toBe(6);
  });

  it('display only: nothing is written and the Overdue / Dependency figures do not move', async () => {
    const before = (await get(f.users.pm, '/tasks/team?pageSize=200').expect(200)).body.statCounts;
    await put(f.users.pm, { enabled: true, pilotUserIds: [], workStatus: false }).expect(200);
    const after = (await get(f.users.pm, '/tasks/team?pageSize=200').expect(200)).body.statCounts;
    expect(after).toEqual(before);
  });

  // The waited-for task reaches Pass: the dependency-tasks trigger
  // (migrations/2026-11-dependency-tasks.sql) resolves its dependency, so
  // devA is no longer waiting on it - the row moves to the newer open one.
  // (The green "Done DD-MM-YYYY" text is covered by the pure spec.)
  it('waited-for task done: its dependency resolves and the row moves to the next open one', async () => {
    await put(f.users.pm, { enabled: true, pilotUserIds: [], workStatus: true }).expect(200);
    const [first, second] = await ds.query(`SELECT id FROM task_dependency_tickets WHERE "parentTaskId" = $1 ORDER BY "createdAt"`, [ids.waiting]);
    await ds.query(`UPDATE project_tasks SET status = 'Pass', "dueDate" = '2026-11-01', "completedAt" = '2026-11-24T22:00:00Z' WHERE id = $1`, [ids.linked]);
    expect((await ds.query(`SELECT status FROM task_dependency_tickets WHERE id = $1`, [first.id]))[0].status).toBe('resolved');
    const body = (await get(f.users.devA, '/tasks/mine/work-status').expect(200)).body;
    const w = body.items.find((i: any) => i.taskId === ids.waiting);
    expect(w.label).toBe(`Waiting on Name devNone · Dependency #${second.id}`);
    expect(w.detail.text).toBe(`Dependency #${second.id} Need API · Open`);
  });
});

