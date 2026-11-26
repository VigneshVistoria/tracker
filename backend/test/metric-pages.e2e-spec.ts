import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createTestApp } from './setup/test-app';
import { seedFixtures, Fixtures, FixtureUser } from './setup/fixtures';
import { dateInZone, startOfDayInZone } from '../src/team-settings/time-zone';
import { addCalendarDays } from '../src/performance-metrics/working-days';
import { mondayOf } from '../src/weekly-status/weekly-status';
import { METRIC_PAGES_AUDIT } from '../src/performance-tracking/metric-pages/metric-catalog';

// CC-009 Part B (26-11-2026): metric pages behind switch "metric_pages"
// (metricPagesRoles, [] = OFF); evidence = Weekly figures evidence for one
// code (PM only); per-metric bands 0-5, PM/Admin edit, audited.
describe('Metric pages (e2e)', () => {
  let app: INestApplication;
  let ds: DataSource;
  let f: Fixtures;
  let tokenFor: (u: FixtureUser) => string;
  const ZONE = 'Africa/Addis_Ababa';
  const lastMonday = addCalendarDays(mondayOf(dateInZone(new Date(), ZONE)), -7);
  const at = (dayOffset: number, hhmm: string) => new Date(startOfDayInZone(addCalendarDays(lastMonday, dayOffset), ZONE).getTime() + (Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))) * 60_000);
  const http = () => request(app.getHttpServer());
  const auth = (u: FixtureUser) => ({ Authorization: `Bearer ${tokenFor(u)}` });
  const audits = (action: string) => ds.query(`SELECT * FROM audit_logs WHERE action = $1 ORDER BY id`, [action]);

  beforeAll(async () => {
    const t = await createTestApp();
    app = t.app;
    ds = t.dataSource;
    tokenFor = t.tokenFor;
    f = await seedFixtures(ds);
    await ds.query(`TRUNCATE project_tasks, task_qa_reviews, task_status_events, task_commitment_events, performance_tracking_settings, performance_metric_bands, audit_logs RESTART IDENTITY CASCADE`);
    await ds.query(`UPDATE projects SET "performanceTrackingEnabled" = true, "performanceTrackingSince" = '2026-11-02T00:00:00Z' WHERE id = $1`, [f.projects.pLms]);
    const [mod] = await ds.query(`SELECT id FROM modules WHERE "projectId" = $1`, [f.projects.pLms]);
    const [phase] = await ds.query(`INSERT INTO phases ("tenantId", "projectId", "projectName", "moduleId", "moduleName", name) VALUES ($1, $2, 'LMS', $3, 'LMS Module', 'Build') RETURNING id`, [f.tenants.t1, f.projects.pLms, mod.id]);
    const [task] = await ds.query(
      `INSERT INTO project_tasks ("tenantId", "projectId", "projectName", "moduleId", "moduleName", "phaseId", "phaseName", title, description, status, "assigneeUserId", "assigneeEmail", "createdByUserId", "createdByEmail")
       VALUES ($1, $2, 'LMS', $3, 'LMS Module', $4, 'Build', 'Metric page task', 'x', 'Pass', $5, $6, $7, $8) RETURNING id`,
      [f.tenants.t1, f.projects.pLms, mod.id, phase.id, f.users.devA.id, f.users.devA.email, f.users.pm.id, f.users.pm.email],
    );
    await ds.query(
      `INSERT INTO task_qa_reviews ("tenantId", "taskId", "roundNumber", resolution, "submittedByUserId", "submittedByEmail", status, "reviewType", "submittedAt", "reviewedAt")
       VALUES ($1, $2, 1, 'done', $3, $4, 'approved', 'qa', $5, $6)`,
      [f.tenants.t1, task.id, f.users.devA.id, f.users.devA.email, at(1, '10:00'), at(2, '11:00')],
    );
  });

  afterAll(async () => {
    await app?.close();
  });

  it('switch OFF by default: nobody can open a page', async () => {
    expect((await http().get('/performance-tracking/metric-pages/me').set(auth(f.users.pm)).expect(200)).body).toMatchObject({ canOpen: false, canEditBands: false });
    await http().get('/performance-tracking/metric-pages/Q1').set(auth(f.users.pm)).expect(403);
  });

  it('only Admin/PM change the switch; audited', async () => {
    await http().patch('/performance-tracking/metric-pages/switch').set(auth(f.users.devA)).send({ roles: ['program_manager'] }).expect(403);
    await http().patch('/performance-tracking/metric-pages/switch').set(auth(f.users.pm)).send({ roles: ['developer'] }).expect(400);
    await http().patch('/performance-tracking/metric-pages/switch').set(auth(f.users.admin)).send({ roles: ['program_manager'] }).expect(200);
    const [a] = await audits(METRIC_PAGES_AUDIT.SWITCH_UPDATED);
    expect(JSON.parse(a.details)).toMatchObject({ switch: 'metric_pages', before: [], after: ['program_manager'] });
    expect((await http().get('/performance-tracking/metric-pages/me').set(auth(f.users.pm)).expect(200)).body).toMatchObject({ canOpen: true, canEditBands: true });
    expect((await http().get('/performance-tracking/metric-pages/me').set(auth(f.users.admin)).expect(200)).body.canOpen).toBe(false);
    await http().get('/performance-tracking/metric-pages/Q1').set(auth(f.users.devA)).expect(403);
    await http().get('/performance-tracking/metric-pages/Q1').set(auth(f.users.admin)).expect(403);
  });

  it('PM page: definition, seeded bands, captured counts, evidence; audited', async () => {
    const body = (await http().get('/performance-tracking/metric-pages/q1').set(auth(f.users.pm)).expect(200)).body;
    expect(body.metric).toBe('Q1');
    expect(body.text.definition).toMatch(/first QA verdict/);
    expect(body.bands).toMatchObject({ banded: true, scored: true, higherIsBetter: true, values: [95, 85, 70, 50, null], canEdit: true, updatedAt: null });
    expect(body.evidence.week.monday).toBe(lastMonday);
    const dev = body.evidence.people.find((p: any) => p.userId === f.users.devA.id);
    expect(dev.cell).toMatchObject({ metric: 'Q1', value: 100, numerator: 1, denominator: 1 });
    expect(dev.details.countedTaskIds.length).toBe(1);
    expect(body.captured.items.find((i: any) => i.key === 'qaVerdicts').count).toBe(1);
    expect((await audits(METRIC_PAGES_AUDIT.VIEWED)).length).toBe(1);
    expect((await http().get('/performance-tracking/metric-pages/Q3').set(auth(f.users.pm)).expect(200)).body.bands.values).toEqual([5, 15, 30, 50, null]);
    expect((await http().get('/performance-tracking/metric-pages/O5').set(auth(f.users.pm)).expect(200)).body.bands).toMatchObject({ banded: false, values: null, canEdit: false });
    await http().get('/performance-tracking/metric-pages/Q4').set(auth(f.users.pm)).expect(404);
  });

  it('PM edits bands (validated, audited); Excel export', async () => {
    await http().patch('/performance-tracking/metric-pages/D2/bands').set(auth(f.users.pm)).send({ bands: [95, 96, 70, 50, null] }).expect(400);
    await http().patch('/performance-tracking/metric-pages/O5/bands').set(auth(f.users.pm)).send({ bands: [0, 1, 2, 3, null] }).expect(400);
    const saved = (await http().patch('/performance-tracking/metric-pages/D2/bands').set(auth(f.users.pm)).send({ bands: [90, 80, 60, 40, 20] }).expect(200)).body;
    expect(saved).toMatchObject({ values: [90, 80, 60, 40, 20] });
    const [a] = await audits(METRIC_PAGES_AUDIT.BANDS_UPDATED);
    expect(JSON.parse(a.details)).toEqual({ metric: 'D2', before: [95, 85, 70, 50, null], after: [90, 80, 60, 40, 20] });
    const res = await http().get(`/performance-tracking/metric-pages/Q1/export?week=${lastMonday}`).set(auth(f.users.pm)).expect(200);
    expect(res.headers['content-type']).toMatch(/spreadsheetml/);
    expect((await audits(METRIC_PAGES_AUDIT.EXPORTED)).length).toBe(1);
  });
});
