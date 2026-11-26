import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createTestApp } from './setup/test-app';
import { seedFixtures, Fixtures, FixtureUser } from './setup/fixtures';
import { TRACKING_METRICS } from '../src/performance-tracking/metrics/tracking-metrics';
import { SCORECARD_AUDIT, SCORE_PREVIEW_LABEL } from '../src/performance-tracking/scorecard/scorecard.service';

// CC-012 (26-11-2026): "Preview scores" during the Baseline - switch
// score_preview (scorePreviewRoles, [] = OFF), PM/Admin only, scores from
// the rows so far with the current bands, nothing saved, audited.
describe('Score preview during the Baseline (e2e)', () => {
  let app: INestApplication;
  let ds: DataSource;
  let f: Fixtures;
  let tokenFor: (u: FixtureUser) => string;
  const NIGHT = '2026-11-20';
  const http = () => request(app.getHttpServer());
  const auth = (u: FixtureUser) => ({ Authorization: `Bearer ${tokenFor(u)}` });
  const audits = (action: string) => ds.query(`SELECT * FROM audit_logs WHERE action = $1 ORDER BY id`, [action]);

  beforeAll(async () => {
    const t = await createTestApp();
    app = t.app;
    ds = t.dataSource;
    tokenFor = t.tokenFor;
    f = await seedFixtures(ds);
    await ds.query(`TRUNCATE performance_metric_snapshots, performance_score_overrides, performance_tracking_settings, performance_metric_bands, audit_logs RESTART IDENTITY CASCADE`);
    // Project still in its Baseline (switched on 2 days ago).
    await ds.query(`UPDATE projects SET "performanceTrackingEnabled" = true, "performanceTrackingSince" = now() - interval '2 days' WHERE id = $1`, [f.projects.pA]);
    // devA: D1 90/100 (score 4 once scored); the rest small samples.
    for (const metric of TRACKING_METRICS) {
      const big = metric === 'D1';
      await ds.query(
        `INSERT INTO performance_metric_snapshots ("tenantId", "snapshotDate", "projectId", "userId", metric, phase, value, numerator, denominator, sample, "enoughData", "windowFrom", details, "runId")
         VALUES ($1, $2, $3, $4, $5, 'baseline', $6, $7, $8, $9, $10, '2026-10-24', '{}', 1)`,
        [f.tenants.t1, NIGHT, f.projects.pA, f.users.devA.id, metric, big ? 90 : 50, big ? 90 : 1, big ? 100 : 2, big ? 100 : 2, big],
      );
    }
  });

  afterAll(async () => {
    await app?.close();
  });

  it('switch OFF: no preview for anyone; the official card stays Baseline', async () => {
    const list = (await http().get('/performance-tracking/scorecard').set(auth(f.users.pm)).expect(200)).body;
    expect(list.canPreview).toBe(false);
    expect(list.preview).toBeNull();
    expect(list.cards[0]).toMatchObject({ state: 'baseline', overall: null });
    await http().get('/performance-tracking/scorecard?preview=1').set(auth(f.users.pm)).expect(403);
  });

  it('only Admin/PM change the switch; audited', async () => {
    await http().patch('/performance-tracking/scorecard/preview-switch').set(auth(f.users.exec)).send({ roles: ['program_manager'] }).expect(403);
    await http().patch('/performance-tracking/scorecard/preview-switch').set(auth(f.users.pm)).send({ roles: ['executive'] }).expect(400);
    await http().patch('/performance-tracking/scorecard/preview-switch').set(auth(f.users.admin)).send({ roles: ['program_manager'] }).expect(200);
    const [a] = await audits(SCORECARD_AUDIT.PREVIEW_SWITCH_UPDATED);
    expect(JSON.parse(a.details)).toMatchObject({ switch: 'score_preview', before: [], after: ['program_manager'] });
  });

  it('PM preview: scores labelled not official, nothing saved, audited; others refused', async () => {
    const before = await ds.query(`SELECT phase, count(*)::int AS n FROM performance_metric_snapshots GROUP BY phase`);
    const list = (await http().get('/performance-tracking/scorecard?preview=1').set(auth(f.users.pm)).expect(200)).body;
    expect(list.preview).toEqual({ label: SCORE_PREVIEW_LABEL });
    expect(list.canOverride).toBe(false);
    expect(list.cards[0].state).toBe('scored');
    expect(list.cards[0].competencies.find((c: any) => c.key === 'D').score).toBe(4);
    const person = (await http().get(`/performance-tracking/scorecard/people/${f.users.devA.id}?preview=1`).set(auth(f.users.pm)).expect(200)).body;
    expect(person.preview).toEqual({ label: SCORE_PREVIEW_LABEL });
    expect(person.card.metrics.find((m: any) => m.metric === 'D1')).toMatchObject({ state: 'scored', score: 4 });
    // Official views unchanged; nothing written.
    expect((await http().get('/performance-tracking/scorecard').set(auth(f.users.pm)).expect(200)).body.cards[0].state).toBe('baseline');
    expect(await ds.query(`SELECT phase, count(*)::int AS n FROM performance_metric_snapshots GROUP BY phase`)).toEqual(before);
    expect((await ds.query(`SELECT count(*)::int AS n FROM performance_score_overrides`))[0].n).toBe(0);
    expect((await audits(SCORECARD_AUDIT.PREVIEW_VIEWED)).length).toBe(2);
    await http().get('/performance-tracking/scorecard?preview=1').set(auth(f.users.admin)).expect(403);
    await http().get('/performance-tracking/scorecard?preview=1').set(auth(f.users.exec)).expect(403);
    await http().get(`/performance-tracking/scorecard/people/${f.users.devA.id}?preview=1`).set(auth(f.users.devA)).expect(403);
  });
});
