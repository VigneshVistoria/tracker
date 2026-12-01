import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createTestApp } from './setup/test-app';
import { seedFixtures, Fixtures, FixtureUser } from './setup/fixtures';
import { addTask, addUser, seedRequirements } from './setup/requirements';
import { STORY_VIEW_AUDIT_SETTINGS } from '../src/requirements/story-view';

// [CC-022] Story view for developers: read-only, only stories linked to the
// developer's own tasks, behind dev_story_view (per project) + requirements_tree.
describe('Requirements story view for developers (e2e)', () => {
  let app: INestApplication;
  let ds: DataSource;
  let f: Fixtures;
  let tokenFor: (u: FixtureUser) => string;
  let srsId: number;
  let mine: number; // devA's task, linked to US-02 (dev)
  let other: number; // devNone's task, linked to US-02 (qa) and US-03 (dev)
  let story2: number;
  let story3: number;
  let ba: FixtureUser;

  const auth = (u: FixtureUser) => ({ Authorization: `Bearer ${tokenFor(u)}` });
  const http = () => request(app.getHttpServer());
  const get = (u: FixtureUser, url: string) => http().get(url).set(auth(u));
  const put = (u: FixtureUser, url: string, body: any) => http().put(url).set(auth(u)).send(body);
  const storyId = async (code: string) => (await ds.query(`SELECT id FROM srs_stories WHERE code = $1`, [code]))[0].id as number;
  const link = (story: number, taskId: number, kind: string) =>
    ds.query(`INSERT INTO srs_story_tickets ("tenantId", "storyId", "taskId", kind, "linkedByUserId") VALUES ($1, $2, $3, $4, $5)`, [f.tenants.t1, story, taskId, kind, f.users.pm.id]);
  const setOn = (projectIds: number[]) => put(f.users.pm, '/requirements/story-view/settings', { projectIds }).expect(200);

  beforeAll(async () => {
    const t = await createTestApp();
    app = t.app;
    ds = t.dataSource;
    tokenFor = t.tokenFor;
    f = await seedFixtures(ds);
    await ds.query(`TRUNCATE team_settings, audit_logs RESTART IDENTITY CASCADE`);
    srsId = await seedRequirements(ds, f);
    ba = await addUser(ds, f, 'ba', 'ba', [f.projects.pLms]);
    story2 = await storyId('US-02');
    story3 = await storyId('US-03');
    mine = await addTask(ds, f, f.projects.pLms, 'Consent screen', { assignee: f.users.devA });
    other = await addTask(ds, f, f.projects.pLms, 'Consent tests', { assignee: f.users.devNone });
    await ds.query(`UPDATE project_tasks SET "dueDate" = '2026-12-10' WHERE id = $1`, [other]);
    await link(story2, mine, 'dev');
    await link(story2, other, 'qa');
    await link(story3, other, 'dev');
    // One failed and one passed criterion on US-02, with the QA reason.
    const crit = await ds.query(`SELECT id FROM srs_criteria WHERE "storyId" = $1 ORDER BY position`, [story2]);
    await ds.query(`UPDATE srs_criteria SET result = 'pass', "resultByUserId" = $2, "resultAt" = now() WHERE id = $1`, [crit[0].id, f.users.qaB.id]);
    await ds.query(`UPDATE srs_criteria SET result = 'fail', "resultNote" = 'Consent upload accepts empty files', "resultByUserId" = $2, "resultAt" = now() WHERE id = $1`, [crit[1].id, f.users.qaB.id]);
    await ds.query(`UPDATE srs_stories SET "createdByUserId" = $2 WHERE id = $1`, [story2, ba.id]);
    await put(f.users.pm, '/requirements/settings', { requirementsTree: true }).expect(200);
  });

  afterAll(async () => {
    // Leave nothing behind for the next test file.
    if (ds) await ds.query(`TRUNCATE team_settings, srs_story_tickets, project_tasks RESTART IDENTITY CASCADE`);
    await app?.close();
  });

  it('switch OFF by default: nothing for anyone', async () => {
    expect((await get(f.users.devA, '/requirements/story-view/me').expect(200)).body).toEqual({ on: false, myStories: false });
    expect((await get(f.users.devA, `/requirements/story-view/tasks/${mine}`).expect(200)).body).toEqual({ stories: [] });
    await get(f.users.devA, `/requirements/story-view/stories/${story2}`).expect(404);
    await get(f.users.pm, `/requirements/story-view/stories/${story2}`).expect(404);
  });

  it('settings: Admin / PM only, audited, unknown projects dropped', async () => {
    await put(f.users.devA, '/requirements/story-view/settings', { projectIds: [f.projects.pLms] }).expect(403);
    await put(f.users.exec, '/requirements/story-view/settings', { projectIds: [f.projects.pLms] }).expect(403);
    await put(f.users.pm, '/requirements/story-view/settings', { projectIds: 'x' }).expect(400);
    const body = (await put(f.users.pm, '/requirements/story-view/settings', { projectIds: [f.projects.pLms, f.projects.pT2, 999999] }).expect(200)).body;
    expect(body.projectIds).toEqual([f.projects.pLms]);
    const [a] = await ds.query(`SELECT details FROM audit_logs WHERE action = $1`, [STORY_VIEW_AUDIT_SETTINGS]);
    expect(JSON.parse(a.details)).toEqual({ before: { devStoryViewProjectIds: [] }, after: { devStoryViewProjectIds: [f.projects.pLms] } });
  });

  it('a developer sees the story behind their own task: story, criteria with QA result, requirements, tasks, questions, BA', async () => {
    await setOn([f.projects.pLms]);
    expect((await get(f.users.devA, '/requirements/story-view/me').expect(200)).body).toEqual({ on: true, myStories: true });
    const { stories } = (await get(f.users.devA, `/requirements/story-view/tasks/${mine}`).expect(200)).body;
    expect(stories).toHaveLength(1);
    const s = stories[0];
    expect(s).toMatchObject({ id: story2, code: 'US-02', baOwner: 'Name ba', progress: { passed: 1, failed: 1 } });
    expect(s.sentence).toMatch(/^As a bank officer, I want to record .+\.$/);
    expect(s.criteria[0]).toMatchObject({ position: 1, resultText: 'Passed', reason: null });
    expect(s.criteria[1]).toMatchObject({ position: 2, resultText: 'Failed', reason: 'Consent upload accepts empty files' });
    expect(s.criteria.slice(2).every((c: any) => c.resultText === 'Not tested')).toBe(true);
    expect(s.requirements.length).toBeGreaterThan(0);
    expect(s.requirements[0]).toEqual({ code: expect.stringMatching(/^[A-Z]+-\d+$/), text: expect.any(String) });
    expect(s.tasks.map((t: any) => [t.id, t.work, t.assigneeName, t.mine, t.current])).toEqual([
      [mine, 'Development', 'Name devA', true, true],
      [other, 'QA', 'Name devNone', false, false],
    ]);
    expect(s.tasks[1].dueDate).toBe('2026-12-10');
    expect(s.openQuestions.length).toBeGreaterThan(0); // seeded client item on US-02
    // The story page gives the same.
    expect((await get(f.users.devA, `/requirements/story-view/stories/${story2}`).expect(200)).body).toMatchObject({ id: story2, code: 'US-02' });
  });

  it('a developer sees nothing else: other stories 404, other people\'s tasks empty, Junk task loses access', async () => {
    await setOn([f.projects.pLms]);
    await get(f.users.devA, `/requirements/story-view/stories/${story3}`).expect(404);
    expect((await get(f.users.devA, `/requirements/story-view/tasks/${other}`).expect(200)).body).toEqual({ stories: [] });
    await ds.query(`UPDATE project_tasks SET status = 'Junk' WHERE id = $1`, [mine]);
    try {
      await get(f.users.devA, `/requirements/story-view/stories/${story2}`).expect(404);
    } finally {
      await ds.query(`UPDATE project_tasks SET status = 'Development' WHERE id = $1`, [mine]);
    }
  });

  it('still read-only: the Requirements area, edits and Pass/Fail keep refusing developers', async () => {
    await setOn([f.projects.pLms]);
    await get(f.users.devA, '/requirements/srs').expect(403);
    await get(f.users.devA, `/requirements/srs/${srsId}/tree`).expect(403);
    await get(f.users.devA, `/requirements/stories/${story2}`).expect(403);
    const [c] = await ds.query(`SELECT id FROM srs_criteria WHERE "storyId" = $1 ORDER BY position DESC LIMIT 1`, [story2]);
    await http().put(`/requirements/criteria/${c.id}/result`).set(auth(f.users.devA)).send({ result: 'pass' }).expect((r) => expect([403, 404]).toContain(r.status));
    await http().patch(`/requirements/stories/${story2}`).set(auth(f.users.devA)).send({ title: 'x' }).expect((r) => expect([403, 404]).toContain(r.status));
    expect((await ds.query(`SELECT title FROM srs_stories WHERE id = $1`, [story2]))[0].title).not.toBe('x');
  });

  it('My stories: the stories behind my open tasks, with progress', async () => {
    await setOn([f.projects.pLms]);
    const a = (await get(f.users.devA, '/requirements/story-view/mine').expect(200)).body;
    expect(a.stories.map((s: any) => [s.code, s.myTasks.map((t: any) => t.id), s.progress.text])).toEqual([['US-02', [mine], expect.stringMatching(/^1 of \d+ passed, 1 failed$/)]]);
    const b = (await get(f.users.devNone, '/requirements/story-view/mine').expect(200)).body;
    expect(b.stories.map((s: any) => s.code).sort()).toEqual(['US-02', 'US-03']);
    // Not a developer: no "My stories".
    expect((await get(f.users.pm, '/requirements/story-view/mine').expect(200)).body.stories).toEqual([]);
  });

  it('Requirements viewers (PM, Executive, QA and BA on the project) can open any story of a switched-on project', async () => {
    await setOn([f.projects.pLms]);
    for (const u of [f.users.pm, f.users.exec, f.users.admin, f.users.qaB, ba]) await get(u, `/requirements/story-view/stories/${story3}`).expect(200);
    // Clients never.
    await get(f.users.legacyClient, `/requirements/story-view/stories/${story3}`).expect(404);
  });

  it('switched off for the project (or Requirements off): 404 again', async () => {
    await setOn([]);
    await get(f.users.pm, `/requirements/story-view/stories/${story2}`).expect(404);
    await setOn([f.projects.pLms]);
    await put(f.users.pm, '/requirements/settings', { requirementsTree: false }).expect(200);
    try {
      await get(f.users.devA, `/requirements/story-view/stories/${story2}`).expect(404);
      expect((await get(f.users.devA, '/requirements/story-view/me').expect(200)).body.on).toBe(false);
    } finally {
      await put(f.users.pm, '/requirements/settings', { requirementsTree: true }).expect(200);
    }
  });
});
