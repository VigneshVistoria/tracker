import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import ExcelJS from 'exceljs';
import { User, UserRole, DEVELOPER_EQUIVALENT_ROLES } from '../../users/user.entity';
import { UsersService } from '../../users/users.service';
import { AuditLogService } from '../../audit/audit-log.service';
import { PerformanceMetricsService } from '../../performance-metrics/performance-metrics.service';
import { addCalendarDays } from '../../performance-metrics/working-days';
import { dateInZone, startOfDayInZone } from '../../team-settings/time-zone';
import { mondayOf } from '../../weekly-status/weekly-status';
import { MeetingAttendanceService } from '../../meeting-attendance/meeting-attendance.service';
import { C6_INFO } from '../../meeting-attendance/meeting-attendance';
import { METRIC_INFO, TrackingMetric, TrackingMetricRow } from '../metrics/tracking-metrics';
import { TrackingMetricsService } from '../metrics/tracking-metrics.service';
import { METRIC_TEXT, automationFor } from '../metric-pages/metric-catalog';
import { hiddenFromScorecard } from './scorecard.service';
import { NO_ACCESS_TEXT, NoAccessReason, c3WithoutWeeksBeforeFirstLogin, c6From } from '../measured-access';
import { weeklyDeadline } from '../../weekly-status/weekly-status';

// Weekly figures (2026-11-24, the user's decisions): a Programme Manager
// ONLY view of each person's RAW metric values for one completed Monday-
// Sunday week (from 02-11-2026) in one of the PM's own tracked projects -
// the same definitions as the nightly metrics, computed live over a 7-day
// window, nothing stored. No 1-5 scores. Developer-type roles only
// (Developer, Designer, DevOps) - QA is not shown here (2026-11-24, the
// user's change; their data stays in the database). Every
// view, person view and export is audited.
// 2026-11-30: Executive added with the same access and the same project
// rule (own tracked projects, as a member). Everyone else, Admin included, 403.
export const WEEKLY_FIGURES_ROLES: UserRole[] = [UserRole.PROGRAM_MANAGER, UserRole.EXECUTIVE];
export const WEEKLY_FIGURES_FIRST_WEEK = '2026-11-02';
export const WEEKLY_FIGURES_AUDIT = {
  VIEWED: 'performance_weekly_figures_viewed',
  PERSON_VIEWED: 'performance_weekly_figures_person_viewed',
  EXPORTED: 'performance_weekly_figures_exported',
} as const;

export type WeeklyMetric = TrackingMetric | 'C6';
export const WEEKLY_GROUPS: Array<{ key: string; label: string; metrics: WeeklyMetric[] }> = [
  { key: 'D', label: 'Delivery', metrics: ['D1', 'D2', 'D3', 'D4'] },
  { key: 'Q', label: 'Quality', metrics: ['Q1', 'Q2', 'Q3'] },
  { key: 'C', label: 'Collaboration', metrics: ['C1', 'C2', 'C3', 'C4', 'C5', 'C6'] },
  { key: 'O', label: 'Ownership', metrics: ['O1', 'O2', 'O3', 'O4', 'O5'] },
  { key: 'L', label: 'Client focus', metrics: ['L1', 'L2'] },
];
const METRICS: WeeklyMetric[] = WEEKLY_GROUPS.flatMap((g) => g.metrics);
const infoOf = (m: WeeklyMetric) => (m === 'C6' ? C6_INFO : { metric: m, ...METRIC_INFO[m] });

// ok = a value with enough data; small = a value from fewer items than the
// minimum ("fewer than N items"); na = no data; off = C6 not on for the project.
// 'no_access' (CC-018): the person is not measured - ../measured-access.ts.
export type CellState = 'ok' | 'small' | 'na' | 'off' | 'no_access';
export interface WeeklyCell {
  metric: WeeklyMetric;
  value: number | null;
  numerator: number | null;
  denominator: number | null;
  sample: number;
  state: CellState;
  // C1 only: median working hours to the first reply.
  medianWorkingHours?: number | null;
  targetWorkingHours?: number | null;
}

type Viewer = Pick<User, 'id' | 'email' | 'role' | 'tenantId'>;

export function cellState(unit: string, value: number | null, sample: number, enoughData: boolean): CellState {
  // A count with nothing behind it is a real 0 (no wait caused, no re-commits).
  if (unit === 'count' && sample === 0) return value === null ? 'na' : 'ok';
  if (value === null) return 'na';
  return enoughData ? 'ok' : 'small';
}

// DD-MM-YYYY (the user's date format).
export const ddmmyyyy = (d: string) => `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}`;

@Injectable()
export class WeeklyFiguresService {
  constructor(
    private trackingMetrics: TrackingMetricsService,
    private metrics: PerformanceMetricsService,
    private usersService: UsersService,
    private auditLogService: AuditLogService,
    private meetingAttendance: MeetingAttendanceService,
    private dataSource: DataSource,
  ) {}

  private assertPm(viewer: Viewer) {
    if (!WEEKLY_FIGURES_ROLES.includes(viewer.role)) throw new ForbiddenException('Weekly figures are for Programme Managers and Executives only.');
  }

  // Completed Monday-Sunday weeks, newest first, from the first week.
  async weeks(tenantId: number, now = new Date()): Promise<string[]> {
    const { timeZone } = await this.metrics.getSettings(tenantId);
    const last = addCalendarDays(mondayOf(dateInZone(now, timeZone)), -7);
    const out: string[] = [];
    for (let m = last; m >= WEEKLY_FIGURES_FIRST_WEEK; m = addCalendarDays(m, -7)) out.push(m);
    return out;
  }

  // The PM's own projects (a member) that have tracking on.
  // qaAuto (CC-016): switch qa_auto_verdict on for the project.
  private async projectsFor(viewer: Viewer): Promise<Array<{ id: number; name: string; qaAuto: boolean }>> {
    return this.dataSource.query(
      `SELECT p.id, p.name, (p."qaAutoVerdictSince" IS NOT NULL) AS "qaAuto" FROM projects p JOIN user_projects up ON up."projectsId" = p.id AND up."usersId" = $1
        WHERE p."tenantId" = $2 AND p."performanceTrackingEnabled" = true ORDER BY p.name, p.id`,
      [viewer.id, viewer.tenantId],
    );
  }

  private async resolve(viewer: Viewer, week: string | undefined, projectId: number | undefined, now = new Date()) {
    this.assertPm(viewer);
    if (week !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(week)) throw new BadRequestException('week must be YYYY-MM-DD (a Monday).');
    const [weeks, projects] = await Promise.all([this.weeks(viewer.tenantId, now), this.projectsFor(viewer)]);
    const monday = week ?? weeks[0];
    if (!monday || !weeks.includes(monday)) {
      throw new BadRequestException(`Pick a completed week (a Monday) from ${ddmmyyyy(WEEKLY_FIGURES_FIRST_WEEK)} to last week.`);
    }
    const project = projectId === undefined ? projects[0] : projects.find((p) => p.id === projectId);
    if (projectId !== undefined && !project) throw new ForbiddenException('You can only see projects you are a member of that have Performance Tracking on.');
    return { monday, sunday: addCalendarDays(monday, 6), weeks, projects, project: project ?? null };
  }

  // Everything for one week + project: people, cells and the evidence.
  private async compute(viewer: Viewer, monday: string, sunday: string, projectId: number, now = new Date()) {
    const tenantId = viewer.tenantId;
    const week = await this.trackingMetrics.computeWeek(tenantId, projectId, sunday, now);
    const users = await this.usersService.findAll(tenantId);
    const byId = new Map(users.map((u) => [u.id, u]));
    const visible = (id: number) => {
      const u = byId.get(id);
      return !!u && !hiddenFromScorecard(u.email) && u.email !== process.env.SMOKE_TEST_EMAIL;
    };
    // The project's people: its members, plus anyone holding one of its
    // tasks. (C3 is person-level, so the nightly rows include every
    // developer in the company - not wanted on a per-project view.)
    const members = new Set<number>(
      (await this.dataSource.query(`SELECT "usersId" AS id FROM user_projects WHERE "projectsId" = $1`, [projectId])).map((r: any) => r.id as number),
    );
    const inProject = (id: number) => members.has(id) || !!week?.assignees.has(id);
    const rows = (week?.rows ?? []).filter((r) => visible(r.userId) && inProject(r.userId) && DEVELOPER_EQUIVALENT_ROLES.includes(byId.get(r.userId)!.role));
    const devIds = [...new Set(rows.map((r) => r.userId))];

    // C6: only while switched on, and only for its projects.
    const c6Settings = await this.meetingAttendance.settings(tenantId);
    const c6On = c6Settings.meetingAttendanceEnabled && c6Settings.meetingAttendanceProjectIds.includes(projectId);
    const { timeZone } = await this.metrics.getSettings(tenantId);
    const from = startOfDayInZone(monday, timeZone);
    const to = startOfDayInZone(addCalendarDays(monday, 7), timeZone);
    // CC-018: measured only with a login and the project assigned.
    const noAccess = new Map<number, NoAccessReason>();
    for (const id of devIds) {
      if (!byId.get(id)!.firstLoginAt) noAccess.set(id, 'never_logged_in');
      else if (!members.has(id)) noAccess.set(id, 'not_assigned');
    }
    const firstLogin = (id: number) => (byId.get(id)?.firstLoginAt ? new Date(byId.get(id)!.firstLoginAt!) : null);
    const [deadlineRow] = await this.dataSource.query(
      `SELECT "weeklyReportDeadlineDay" AS day, "weeklyReportDeadlineTime" AS time FROM performance_tracking_settings WHERE "tenantId" = $1`,
      [tenantId],
    );
    const deadlineOf = (m: string) => weeklyDeadline(m, deadlineRow?.day ?? 4, deadlineRow?.time ?? '17:00', timeZone);
    // C6: stand-ups before the first login are left out.
    const c6 = new Map<number, any>();
    if (c6On) {
      const byStart = new Map<number, number[]>();
      for (const id of devIds.filter((x) => !noAccess.has(x))) {
        const start = c6From(from, firstLogin(id)).getTime();
        byStart.set(start, [...(byStart.get(start) ?? []), id]);
      }
      for (const [start, ids] of byStart) {
        if (start >= to.getTime()) continue;
        for (const [id, s] of await this.meetingAttendance.c6ByUser(tenantId, ids, new Date(start), to)) c6.set(id, s);
      }
    }

    const c6Cell = (userId: number): WeeklyCell => {
      if (!c6On) return { metric: 'C6', value: null, numerator: null, denominator: null, sample: 0, state: 'off' };
      const s = c6.get(userId);
      if (!s || s.sample === 0) return { metric: 'C6', value: null, numerator: 0, denominator: 0, sample: 0, state: 'na' };
      return { metric: 'C6', value: s.value, numerator: s.numerator, denominator: s.denominator, sample: s.sample, state: s.sample >= c6Settings.meetingMinSample ? 'ok' : 'small' };
    };
    const cellOf = (r: TrackingMetricRow | undefined, metric: TrackingMetric): WeeklyCell => {
      if (!r) return { metric, value: null, numerator: null, denominator: null, sample: 0, state: 'na' };
      const cell: WeeklyCell = { metric, value: r.value, numerator: r.numerator, denominator: r.denominator, sample: r.sample, state: cellState(METRIC_INFO[metric].unit, r.value, r.sample, r.enoughData) };
      if (metric === 'C1') {
        cell.medianWorkingHours = (r.details as any).medianWorkingHours ?? null;
        cell.targetWorkingHours = (r.details as any).targetWorkingHours ?? null;
      }
      return cell;
    };
    const person = (userId: number) => {
      const u = byId.get(userId)!;
      const reason = noAccess.get(userId) ?? null;
      const mine = new Map(
        rows
          .filter((r) => r.userId === userId && !reason)
          .map((r) => [r.metric, r.metric === 'C3' ? c3WithoutWeeksBeforeFirstLogin(r, firstLogin(userId), deadlineOf) : r]),
      );
      const cells = METRICS.map((m): WeeklyCell =>
        reason
          ? { metric: m, value: null, numerator: null, denominator: null, sample: 0, state: 'no_access' }
          : m === 'C6'
            ? c6Cell(userId)
            : cellOf(mine.get(m), m),
      );
      return { userId, name: u.fullName || u.email, email: u.email, role: u.role, noAccessReason: reason, cells, rows: mine };
    };
    const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
    const people = devIds.map((id) => person(id)).sort(byName);
    return { people, c6On, c6MinSample: c6Settings.meetingMinSample, minSample: week?.minSample ?? null, taskTitles: week?.taskTitles ?? new Map<number, string>(), from, to };
  }

  private header(monday: string, sunday: string, project: { id: number; name: string } | null, weeks: string[], projects: Array<{ id: number; name: string }>) {
    return {
      week: { monday, sunday },
      project,
      choices: { weeks, projects },
      groups: WEEKLY_GROUPS,
      // CC-013: the legend shows the plain one-sentence description too.
      metricInfo: METRICS.map((m) => ({
        ...infoOf(m),
        description: METRIC_TEXT[m]?.definition ?? null,
        // CC-015: tag + "To get a value:" line.
        automation: automationFor(m, !!(project as { qaAuto?: boolean } | null)?.qaAuto),
        toGetValue: METRIC_TEXT[m]?.toGetValue ?? null,
        notScored: !!METRIC_TEXT[m]?.notScored,
      })),
      note: 'Raw values only - no 1-5 scores during the baseline (until 30-11-2026).',
    };
  }

  private audit(viewer: Viewer, action: string, projectId: number | null, details: Record<string, unknown>) {
    return this.auditLogService.record({
      userId: viewer.id,
      userEmail: viewer.email,
      userRole: viewer.role,
      action,
      tenantId: viewer.tenantId,
      entityType: 'Project',
      entityId: projectId ?? undefined,
      details,
    });
  }

  async table(viewer: Viewer, week?: string, projectId?: number, now = new Date()) {
    const { monday, sunday, weeks, projects, project } = await this.resolve(viewer, week, projectId, now);
    const base = this.header(monday, sunday, project, weeks, projects);
    if (!project) {
      await this.audit(viewer, WEEKLY_FIGURES_AUDIT.VIEWED, null, { week: monday, project: null, people: 0 });
      return { ...base, minSample: null, c6On: false, people: [] };
    }
    const built = await this.compute(viewer, monday, sunday, project.id, now);
    const strip = ({ rows, ...p }: any) => p;
    await this.audit(viewer, WEEKLY_FIGURES_AUDIT.VIEWED, project.id, { week: monday, project: project.name, people: built.people.length });
    return { ...base, minSample: built.minSample, c6On: built.c6On, c6MinSample: built.c6MinSample, people: built.people.map(strip) };
  }

  async person(viewer: Viewer, userId: number, week?: string, projectId?: number, now = new Date()) {
    const { monday, sunday, weeks, projects, project } = await this.resolve(viewer, week, projectId, now);
    if (!project) throw new NotFoundException(`User #${userId} has no figures here.`);
    const built = await this.compute(viewer, monday, sunday, project.id, now);
    const p = built.people.find((x) => x.userId === userId);
    if (!p) throw new NotFoundException(`User #${userId} has no figures for this week and project.`);
    // C6 evidence: each stand-up of the week.
    const meetings = built.c6On
      ? (
          await this.dataSource.query(
            `SELECT o."startAt", a.outcome, a.excused, a."excuseReason" FROM meeting_attendance a JOIN meeting_occurrences o ON o.id = a."occurrenceId"
              WHERE a."tenantId" = $1 AND a."userId" = $2 AND o.status = 'imported' AND o."startAt" >= $3 AND o."startAt" < $4 ORDER BY o."startAt"`,
            [viewer.tenantId, userId, built.from, built.to],
          )
        ).map((m: any) => ({ startAt: new Date(m.startAt).toISOString(), outcome: m.outcome, excused: m.excused, excuseReason: m.excuseReason }))
      : [];
    const ids = new Set<number>();
    const collect = (v: unknown, key = '') => {
      if (Array.isArray(v)) v.forEach((x) => collect(x, key));
      else if (v && typeof v === 'object') Object.entries(v).forEach(([k, x]) => collect(x, k));
      else if (typeof v === 'number' && /taskid/i.test(key)) ids.add(v);
    };
    const evidence = p.cells.map((c) => ({ ...c, details: c.metric === 'C6' ? { meetings } : p.rows.get(c.metric as TrackingMetric)?.details ?? null }));
    evidence.forEach((e) => collect(e.details));
    const taskTitles = Object.fromEntries([...ids].map((id) => [id, built.taskTitles.get(id) ?? null]));
    await this.audit(viewer, WEEKLY_FIGURES_AUDIT.PERSON_VIEWED, project.id, { week: monday, project: project.name, personUserId: userId });
    const { rows, cells, ...rest } = p;
    return { ...this.header(monday, sunday, project, weeks, projects), minSample: built.minSample, c6On: built.c6On, c6MinSample: built.c6MinSample, person: rest, metrics: evidence, taskTitles };
  }

  async exportExcel(viewer: Viewer, week?: string, projectId?: number, now = new Date()): Promise<{ buffer: Buffer; filename: string }> {
    const { monday, sunday, project } = await this.resolve(viewer, week, projectId, now);
    if (!project) throw new BadRequestException('You have no tracked project to export.');
    const built = await this.compute(viewer, monday, sunday, project.id, now);
    const text = (c: WeeklyCell) => formatCell(c, infoOf(c.metric).unit, c.metric === 'C6' ? built.c6MinSample : built.minSample ?? 5);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Tracker';
    const ws = wb.addWorksheet('Weekly figures');
    ws.columns = [
      { header: 'Name', key: 'name', width: 26 },
      { header: 'Role', key: 'role', width: 12 },
      ...METRICS.map((m) => ({ header: m, key: m, width: m === 'C1' ? 30 : 22 })),
    ];
    for (const p of built.people) {
      ws.addRow({ name: p.name, role: p.role, ...Object.fromEntries(p.cells.map((c) => [c.metric, text(c)])) });
    }
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', xSplit: 1, ySplit: 1 }];
    const ev = wb.addWorksheet('Evidence');
    ev.columns = [
      { header: 'Name', key: 'name', width: 26 },
      { header: 'Metric', key: 'metric', width: 8 },
      { header: 'Measure', key: 'label', width: 34 },
      { header: 'Raw value', key: 'value', width: 30 },
      { header: 'Tasks counted', key: 'counted', width: 40 },
      { header: 'Other evidence', key: 'other', width: 80 },
    ];
    for (const p of built.people) {
      for (const c of p.cells) {
        if (c.metric === 'C6') continue;
        const d: any = p.rows.get(c.metric)?.details ?? {};
        const { countedTaskIds, ...other } = d;
        ev.addRow({ name: p.name, metric: c.metric, label: infoOf(c.metric).label, value: text(c), counted: (countedTaskIds ?? []).map((id: number) => `#${id}`).join(', '), other: Object.keys(other).length ? JSON.stringify(other) : '' });
      }
    }
    ev.getRow(1).font = { bold: true };
    const about = wb.addWorksheet('About');
    about.addRows([
      ['Project', project.name],
      ['Week', `${ddmmyyyy(monday)} to ${ddmmyyyy(sunday)} (Monday to Sunday)`],
      ['Values', 'RAW values, same definitions as the nightly metrics, over this 7-day window. No 1-5 scores during the baseline (until 30-11-2026).'],
      ['Minimum sample', `${built.minSample ?? 5} items (C6: ${built.c6MinSample} meetings); below it the value is marked "fewer than N items".`],
      ['C6', built.c6On ? 'Switched on for this project (shown only).' : 'Not switched on for this project.'],
      ['People', 'Developer-type roles only (Developer, Designer, DevOps).'],
      ['Exported', `${new Date(now).toISOString().slice(0, 16).replace('T', ' ')} UTC by ${viewer.email}`],
      ['Note', 'Personal performance data - handle as confidential.'],
    ]);
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    await this.audit(viewer, WEEKLY_FIGURES_AUDIT.EXPORTED, project.id, { week: monday, project: project.name, people: built.people.length, format: 'xlsx' });
    const slug = project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `project-${project.id}`;
    return { buffer, filename: `weekly-figures-${slug}-${ddmmyyyy(monday)}.xlsx` };
  }

  // CC-009 Part B (26-11-2026): one metric's figures and evidence for
  // everyone in one week + project (the metric page). Same rules as the
  // table: PM only, own tracked projects. Audited by the caller.
  async metricEvidence(viewer: Viewer, metric: WeeklyMetric, week?: string, projectId?: number, now = new Date()) {
    const { monday, sunday, weeks, projects, project } = await this.resolve(viewer, week, projectId, now);
    const head = { week: { monday, sunday }, project, choices: { weeks, projects } };
    if (!project) return { ...head, minSample: null, c6On: false, people: [], taskTitles: {} };
    const built = await this.compute(viewer, monday, sunday, project.id, now);
    const meetingsOf = async (userId: number) =>
      (
        await this.dataSource.query(
          `SELECT o."startAt", a.outcome, a.excused, a."excuseReason" FROM meeting_attendance a JOIN meeting_occurrences o ON o.id = a."occurrenceId"
            WHERE a."tenantId" = $1 AND a."userId" = $2 AND o.status = 'imported' AND o."startAt" >= $3 AND o."startAt" < $4 ORDER BY o."startAt"`,
          [viewer.tenantId, userId, built.from, built.to],
        )
      ).map((m: any) => ({ startAt: new Date(m.startAt).toISOString(), outcome: m.outcome, excused: m.excused, excuseReason: m.excuseReason }));
    const people = [];
    const ids = new Set<number>();
    const collect = (v: unknown, key = '') => {
      if (Array.isArray(v)) v.forEach((x) => collect(x, key));
      else if (v && typeof v === 'object') Object.entries(v).forEach(([k, x]) => collect(x, k));
      else if (typeof v === 'number' && /taskid/i.test(key)) ids.add(v);
    };
    for (const p of built.people) {
      const cell = p.cells.find((c) => c.metric === metric)!;
      const details = metric === 'C6' ? (built.c6On ? { meetings: await meetingsOf(p.userId) } : null) : p.rows.get(metric as TrackingMetric)?.details ?? null;
      collect(details);
      people.push({ userId: p.userId, name: p.name, role: p.role, cell, details, text: formatCell(cell, infoOf(metric).unit, metric === 'C6' ? built.c6MinSample : built.minSample ?? 5) });
    }
    const taskTitles = Object.fromEntries([...ids].map((id) => [id, built.taskTitles.get(id) ?? null]));
    return { ...head, minSample: built.minSample, c6On: built.c6On, c6MinSample: built.c6MinSample, people, taskTitles };
  }
}

// Text for one cell (export; the screen formats the same way).
export function formatCell(c: WeeklyCell, unit: string, minSample: number): string {
  if (c.state === 'no_access') return NO_ACCESS_TEXT;
  if (c.state === 'off') return 'C6 not switched on';
  if (c.state === 'na') return 'n/a';
  // One decimal, like the screen (frontend/lib/weeklyFigures.js).
  const v = Math.round((c.value as number) * 10) / 10;
  const ratio = c.denominator !== null && c.numerator !== null ? ` (${c.numerator}/${c.denominator})` : '';
  let s: string;
  if (c.metric === 'C1') s = `median ${c.medianWorkingHours == null ? 'n/a' : Math.round(c.medianWorkingHours * 10) / 10} working h · ${v}% within ${c.targetWorkingHours ?? 4} working h${ratio}`;
  else if (unit === 'percent') s = `${v}%${ratio}`;
  else if (unit === 'days') s = `${v} working days`;
  else if (c.metric === 'C2') s = `${v} working days`;
  else s = `${v}${ratio}`;
  return c.state === 'small' ? `${s} - fewer than ${minSample} items` : s;
}
