import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createTestApp } from './setup/test-app';
import { seedFixtures, Fixtures, FixtureUser } from './setup/fixtures';
import { addTask, addUser, seedRequirements } from './setup/requirements';
import { DEV_NEXT_STEP_AUDIT_SETTINGS } from '../src/dev-next-step/dev-next-step.service';

// [CC-023] "Your next step" endpoint: only the assignee developer, only on a
// switched-on project, read-only; built from the task's real data.
describe('Dev next step (e2e)', () => {
  let app: INestApplication;
  let ds: DataSource;
  let f: Fixtures;
  let tokenFor: (u: FixtureUser) => string;
  let task: number;

  const auth = (u: FixtureUser) => ({ Authorization: `Bearer ${tokenFor(u)}` });
  const http = () => request(app.getHttpServer());
  const step = async (u: FixtureUser = f.users.devA) => (await http().get(`/dev-next-step/tasks/${task}`).set(auth(u)).expect(200)).body;
  const set = (sql: string, params: any[] = []) => ds.query(sql, params);

  beforeAll(async () => {
    const t = await createTestApp();
    app = t.app;
    ds = t.dataSource;
    tokenFor = t.tokenFor;
    f = await seedFixtures(ds);
    await ds.query(`TRUNCATE team_settings, audit_logs, project_tasks, task_dependency_tickets, task_qa_reviews, task_progress_notes, task_status_events, task_handovers, release_items, releases RESTART IDENTITY CASCADE`);
    await seedRequirements(ds, f);
    task = await addTask(ds, f, f.projects.pLms, 'Consent screen', { assignee: f.users.devA });
  });

  afterAll(async () => {
    if (ds) await ds.query(`TRUNCATE team_settings, srs_story_tickets, github_repo_mappings, project_tasks, task_dependency_tickets, task_qa_reviews, task_progress_notes, task_handovers, release_items, releases RESTART IDENTITY CASCADE`);
    await app?.close();
  });

  it('OFF by default; settings Admin / PM only, audited', async () => {
    expect(await step()).toEqual({ on: false });
    await http().put('/dev-next-step/settings').set(auth(f.users.devA)).send({ projectIds: [f.projects.pLms] }).expect(403);
    const body = (await http().put('/dev-next-step/settings').set(auth(f.users.pm)).send({ projectIds: [f.projects.pLms, 999999] }).expect(200)).body;
    expect(body.projectIds).toEqual([f.projects.pLms]);
    const [a] = await ds.query(`SELECT details FROM audit_logs WHERE action = $1`, [DEV_NEXT_STEP_AUDIT_SETTINGS]);
    expect(JSON.parse(a.details).after).toEqual({ devNextStepProjectIds: [f.projects.pLms] });
  });

  it('the developer the task is assigned to; PM and Admin see what the assignee sees ([CC-023b]); nobody else', async () => {
    const own = await step();
    expect(own).toMatchObject({ on: true, viewer: 'assignee', assigneeName: 'Name devA' });
    for (const u of [f.users.pm, f.users.admin]) {
      const b = await step(u);
      expect(b).toMatchObject({ on: true, viewer: 'manager', assigneeName: 'Name devA' });
      expect(b.step).toEqual(own.step);
    }
    for (const u of [f.users.devNone, f.users.qaB, f.users.exec]) expect(await step(u)).toEqual({ on: false });
    // Unassigned: nothing for anyone.
    await set(`UPDATE project_tasks SET "assigneeUserId" = NULL WHERE id = $1`, [task]);
    try {
      expect(await step(f.users.pm)).toEqual({ on: false });
    } finally {
      await set(`UPDATE project_tasks SET "assigneeUserId" = $2 WHERE id = $1`, [task, f.users.devA.id]);
    }
  });

  // [CC-023b] the PM sees the assignee's view: "you" is the assignee, and the
  // progress-note clock is the assignee's (a PM note does not reset it).
  it('PM view is worked out for the assignee, not for the PM', async () => {
    await set(`UPDATE project_tasks SET "dueDate" = (now() + interval '10 days')::date, "createdAt" = now() - interval '20 days' WHERE id = $1`, [task]);
    await set(`INSERT INTO task_progress_notes ("tenantId", "taskId", "projectId", "authorUserId", body, "taskStatus") VALUES ($1, $2, $3, $4, 'PM note', 'Development')`, [
      f.tenants.t1,
      task,
      f.projects.pLms,
      f.users.pm.id,
    ]);
    expect((await step(f.users.pm)).step.title).toBe('Add a progress note');
    await set(`DELETE FROM task_progress_notes WHERE "taskId" = $1`, [task]);
    await set(`UPDATE project_tasks SET "dueDate" = NULL, "createdAt" = now() WHERE id = $1`, [task]);
  });

  // [CC-024] QA, while the task is with QA: test the "Done when" points,
  // then Pass or Fail; reminder after 2+ working days. PM sees QA's box.
  it('QA on the project sees "Test ... then Pass or Fail" while the task is with QA, with a reminder', async () => {
    const t = await addTask(ds, f, f.projects.pLms, 'Consent QA', { assignee: f.users.devA, status: 'Feedback' });
    const [r] = await set(
      `INSERT INTO task_qa_reviews ("tenantId", "taskId", "roundNumber", resolution, "submittedByUserId", "submittedByEmail", status, "reviewType") VALUES ($1, $2, 1, 'done', $3, $4, 'pending', 'qa') RETURNING id`,
      [f.tenants.t1, t, f.users.devA.id, f.users.devA.email],
    );
    const get = async (u: FixtureUser) => (await http().get(`/dev-next-step/tasks/${t}`).set(auth(u)).expect(200)).body;
    const qa = await get(f.users.qaB);
    expect(qa).toMatchObject({ on: true, viewer: 'assignee', subject: 'qa', step: { title: 'Test the task, then Pass or Fail', tone: 'action', current: 5, detail: null } });
    expect(qa.steps).toHaveLength(10);
    // The developer still waits; PM / Admin see QA's box, named when the project has one QA.
    expect((await get(f.users.devA)).step.title).toBe('QA is checking – nothing to do');
    const pm = await get(f.users.pm);
    expect(pm).toMatchObject({ viewer: 'manager', subject: 'qa', assigneeName: 'Name qaB' });
    expect(pm.step).toEqual(qa.step);
    // A QA not on the project, a developer not assigned: nothing.
    const qaOther = await addUser(ds, f, 'qaOther', 'qa', [f.projects.pA]);
    expect(await get(qaOther)).toEqual({ on: false });
    expect(await get(f.users.devNone)).toEqual({ on: false });
    // Linked story: count its "Done when" points.
    await set(`UPDATE team_settings SET "requirementsTree" = true`);
    const [s] = await set(`SELECT id FROM srs_stories WHERE code = 'US-02'`);
    await set(`INSERT INTO srs_story_tickets ("tenantId", "storyId", "taskId", kind, "linkedByUserId") VALUES ($1, $2, $3, 'qa', $4)`, [f.tenants.t1, s.id, t, f.users.pm.id]);
    const [{ n }] = await set(`SELECT count(*)::int AS n FROM srs_criteria WHERE "storyId" = $1 AND "deletedAt" IS NULL`, [s.id]);
    expect((await get(f.users.qaB)).step.title).toBe(`Test the ${n} points in "Done when", then Pass or Fail`);
    // Waiting 2+ working days: reminder.
    await set(`UPDATE task_qa_reviews SET "submittedAt" = now() - interval '10 days' WHERE id = $1`, [r.id]);
    expect((await get(f.users.qaB)).step).toMatchObject({ tone: 'problem', detail: expect.stringMatching(/^Reminder: waiting for QA for \d+ working days\.$/) });
    // Not with QA any more: nothing for QA.
    await set(`UPDATE project_tasks SET status = 'Pass' WHERE id = $1`, [t]);
    expect(await get(f.users.qaB)).toEqual({ on: false });
    await set(`UPDATE team_settings SET "requirementsTree" = false`);
  });

  // [CC-024] Designer: share final design for US-xx -> linked to story -> change requests via PM.
  it('designer: share the final design, then linked to the story, then change requests go via PM', async () => {
    const des = await addUser(ds, f, 'des', 'designer', [f.projects.pLms]);
    const t = await addTask(ds, f, f.projects.pLms, 'Consent design', { assignee: des });
    await set(`UPDATE project_tasks SET "dueDate" = (now() + interval '10 days')::date WHERE id = $1`, [t]);
    const get = async (u: FixtureUser) => (await http().get(`/dev-next-step/tasks/${t}`).set(auth(u)).expect(200)).body;
    let b = await get(des);
    expect(b).toMatchObject({ on: true, viewer: 'assignee', subject: 'designer', step: { title: 'Share the final design', current: 4, tone: 'action' } });
    expect(b.steps).toEqual(['Assigned', 'Due date', 'Design', 'Share final design', 'Linked to story', 'Changes via PM']);
    const [s] = await set(`SELECT id FROM srs_stories WHERE code = 'US-02'`);
    await set(`INSERT INTO srs_story_tickets ("tenantId", "storyId", "taskId", kind, "linkedByUserId") VALUES ($1, $2, $3, 'dev', $4)`, [f.tenants.t1, s.id, t, f.users.pm.id]);
    expect((await get(des)).step.title).toBe('Share final design for US-02');
    const [h] = await set(
      `INSERT INTO task_handovers ("tenantId", "taskId", "projectId", "fromUserId", "startedByUserId", "toUserId", "whatDone", "howToTest", "knownIssues", dependencies, environment, status, kind)
       VALUES ($1, $2, $3, $4, $4, $5, 'x', 'x', 'x', 'x', 'x', 'pending', 'design') RETURNING id`,
      [f.tenants.t1, t, f.projects.pLms, des.id, f.users.devA.id],
    );
    expect((await get(des)).step).toMatchObject({ title: 'Waiting for the developer to accept your design', tone: 'wait' });
    await set(`UPDATE task_handovers SET status = 'accepted', "decidedAt" = now() WHERE id = $1`, [h.id]);
    await set(`UPDATE project_tasks SET status = 'Pass' WHERE id = $1`, [t]);
    b = await get(des);
    expect(b.step).toMatchObject({ title: 'Change requests go via PM', tone: 'done', current: 6 });
    const pm = await get(f.users.pm);
    expect(pm).toMatchObject({ viewer: 'manager', subject: 'designer', assigneeName: 'Name des' });
    expect(pm.step).toEqual(b.step);
    // Not linked to a story: get it linked.
    await set(`DELETE FROM srs_story_tickets WHERE "taskId" = $1`, [t]);
    expect((await get(des)).step).toMatchObject({ title: 'Get the design linked to its story', current: 5 });
    // Another designer / developer: nothing.
    expect(await get(f.users.devA)).toEqual({ on: false });
  });

  it('in progress: due date, then dependency, then progress note, then self-test with the "Done when" count', async () => {
    let b = await step();
    expect(b.steps).toHaveLength(10);
    expect(b.step).toMatchObject({ title: 'Set your due date (by end of next working day)', current: 2 });
    await set(`UPDATE project_tasks SET "dueDate" = (now() + interval '10 days')::date WHERE id = $1`, [task]);
    // A dependency owned by devNone, needed yesterday: overdue.
    const [dep] = await set(
      `INSERT INTO task_dependency_tickets ("tenantId", "parentTaskId", title, description, "ownerUserId", "ownerEmail", "createdByUserId", "createdByEmail", status, "needByDate")
       VALUES ($1, $2, 'Need API', 'x', $3, $4, $5, $6, 'open', (now() - interval '1 day')::date) RETURNING id`,
      [f.tenants.t1, task, f.users.devNone.id, f.users.devNone.email, f.users.devA.id, f.users.devA.email],
    );
    b = await step();
    expect(b.step).toMatchObject({ title: `Waiting on Name devNone Dependency #${dep.id} – raise a Blocker if overdue`, tone: 'problem' });
    await set(`UPDATE task_dependency_tickets SET status = 'resolved', "resolvedAt" = now() WHERE id = $1`, [dep.id]);
    // Not touched for weeks: add a progress note.
    await set(`UPDATE project_tasks SET "createdAt" = now() - interval '20 days' WHERE id = $1`, [task]);
    b = await step();
    expect(b.step.title).toBe('Add a progress note');
    expect(b.step.detail).toMatch(/^No update for \d+ working days\.$/);
    await set(`INSERT INTO task_progress_notes ("tenantId", "taskId", "projectId", "authorUserId", body, "taskStatus") VALUES ($1, $2, $3, $4, 'Working on it', 'Development')`, [
      f.tenants.t1,
      task,
      f.projects.pLms,
      f.users.devA.id,
    ]);
    expect((await step()).step.title).toBe('Self-test your work, then Send to QA');
    // With the story view on and a linked story: count its criteria.
    await set(`UPDATE team_settings SET "devStoryViewProjectIds" = $1::jsonb, "requirementsTree" = true`, [JSON.stringify([f.projects.pLms])]);
    const [s] = await set(`SELECT id FROM srs_stories WHERE code = 'US-02'`);
    await set(`INSERT INTO srs_story_tickets ("tenantId", "storyId", "taskId", kind, "linkedByUserId") VALUES ($1, $2, $3, 'dev', $4)`, [f.tenants.t1, s.id, task, f.users.pm.id]);
    const [{ n }] = await set(`SELECT count(*)::int AS n FROM srs_criteria WHERE "storyId" = $1 AND "deletedAt" IS NULL`, [s.id]);
    expect((await step()).step.title).toBe(`Self-test the ${n} points in "Done when", then Send to QA`);
  });

  it('with QA, failed with the reason, passed by stage, in production = Done', async () => {
    await set(`UPDATE project_tasks SET status = 'Feedback' WHERE id = $1`, [task]);
    expect(await step()).toMatchObject({ on: true, step: { title: 'QA is checking – nothing to do', current: 5 } });
    await set(
      `INSERT INTO task_qa_reviews ("tenantId", "taskId", "roundNumber", resolution, "submittedByUserId", "submittedByEmail", status, "reviewType", "testFailedReason", "qaComment")
       VALUES ($1, $2, 1, 'done', $3, $4, 'rejected', 'qa', 'Functional defect', '<p>Upload accepts empty files</p>')`,
      [f.tenants.t1, task, f.users.devA.id, f.users.devA.email],
    );
    await set(`UPDATE project_tasks SET status = 'Failed' WHERE id = $1`, [task]);
    expect((await step()).step).toMatchObject({ title: "Read QA's reason, fix, send again", detail: 'Reason: Functional defect - Upload accepts empty files', current: 3 });
    await set(`UPDATE project_tasks SET status = 'Pass' WHERE id = $1`, [task]);
    expect((await step()).step).toMatchObject({ current: 6 });
    // Reached Test, then Training (GitHub stage deploys).
    const [m] = await set(
      `INSERT INTO github_repo_mappings ("tenantId", "projectId", "repoFullName", "appName", "createdByUserId") VALUES ($1, $2, 'org/lms', 'LMS', $3) RETURNING id`,
      [f.tenants.t1, f.projects.pLms, f.users.pm.id],
    );
    const reach = (key: string, name: string) =>
      set(`INSERT INTO task_stage_progress ("tenantId", "taskId", "mappingId", "stageKey", "stageName", "firstReachedAt", "lastReachedAt") VALUES ($1, $2, $3, $4, $5, now(), now())`, [
        f.tenants.t1,
        task,
        m.id,
        key,
        name,
      ]);
    await reach('test', 'Test');
    expect((await step()).step.current).toBe(7);
    await reach('training', 'Training');
    expect((await step()).step.current).toBe(8);
    // On the Release Log (production release dated today): Done.
    const [r] = await set(
      `INSERT INTO releases ("tenantId", "projectId", "projectName", "appName", version, "releaseDate") VALUES ($1, $2, 'LMS', 'LMS', '1.0.0', now()::date) RETURNING id`,
      [f.tenants.t1, f.projects.pLms],
    );
    await set(`INSERT INTO release_items ("tenantId", "releaseId", "taskId", "taskTitle") VALUES ($1, $2, $3, 'Consent screen')`, [f.tenants.t1, r.id, task]);
    expect((await step()).step).toMatchObject({ title: 'Done', current: 10, tone: 'done' });
  });

  it('switched off for the project: off again', async () => {
    await http().put('/dev-next-step/settings').set(auth(f.users.pm)).send({ projectIds: [] }).expect(200);
    expect(await step()).toEqual({ on: false });
  });
});
