import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createTestApp } from './setup/test-app';
import { seedFixtures, Fixtures, FixtureUser } from './setup/fixtures';
import { addTask, seedRequirements } from './setup/requirements';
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
    await ds.query(`TRUNCATE team_settings, audit_logs, project_tasks, task_dependency_tickets, task_qa_reviews, task_progress_notes, task_status_events, release_items, releases RESTART IDENTITY CASCADE`);
    await seedRequirements(ds, f);
    task = await addTask(ds, f, f.projects.pLms, 'Consent screen', { assignee: f.users.devA });
  });

  afterAll(async () => {
    if (ds) await ds.query(`TRUNCATE team_settings, srs_story_tickets, github_repo_mappings, project_tasks, task_dependency_tickets, task_qa_reviews, task_progress_notes, release_items, releases RESTART IDENTITY CASCADE`);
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
