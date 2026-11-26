import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import ExcelJS from 'exceljs';
import { User, UserRole } from '../../users/user.entity';
import { AuditLogService } from '../../audit/audit-log.service';
import { PerformanceTrackingSettings } from '../performance-tracking-settings.entity';
import { PerformanceTrackingService } from '../performance-tracking.service';
import { MeetingAttendanceService } from '../../meeting-attendance/meeting-attendance.service';
import { WeeklyFiguresService, WEEKLY_FIGURES_ROLES, ddmmyyyy } from '../scorecard/weekly-figures.service';
import { MetricBandsService } from './metric-bands.service';
import {
  BANDED_METRICS,
  Bands,
  CAPTURE_SOURCES,
  METRIC_BANDS_EDIT_ROLES,
  METRIC_PAGES_AUDIT,
  METRIC_PAGES_ROLE_CHOICES,
  METRIC_TEXT,
  automationFor,
  PAGE_METRICS,
  PageMetric,
  bandsProblem,
  higherIsBetter,
  infoOf,
  seedBands,
} from './metric-catalog';
import { UNSCORED_METRICS } from '../scorecard/scoring';

type Viewer = Pick<User, 'id' | 'email' | 'role' | 'tenantId'>;

// CC-009 Part B (26-11-2026): per-metric pages behind switch "metric_pages"
// (performance_tracking_settings.metricPagesRoles; PM only at go-live).
// Evidence is the Weekly figures evidence for one code (PM only, own
// tracked projects). Bands are per metric, 0-5, PM/Admin edit, audited.
@Injectable()
export class MetricPagesService {
  constructor(
    @InjectRepository(PerformanceTrackingSettings) private readonly settingsRepo: Repository<PerformanceTrackingSettings>,
    private readonly tracking: PerformanceTrackingService,
    private readonly bands: MetricBandsService,
    private readonly weekly: WeeklyFiguresService,
    private readonly meetingAttendance: MeetingAttendanceService,
    private readonly auditLogService: AuditLogService,
    private readonly dataSource: DataSource,
  ) {}

  async roles(tenantId: number): Promise<UserRole[]> {
    const row = await this.settingsRepo.findOne({ where: { tenantId } });
    return (row?.metricPagesRoles ?? []).filter((r) => METRIC_PAGES_ROLE_CHOICES.includes(r));
  }

  async me(viewer: Viewer) {
    const canOpen = (await this.roles(viewer.tenantId)).includes(viewer.role);
    return { canOpen, canEditBands: canOpen && METRIC_BANDS_EDIT_ROLES.includes(viewer.role), codes: PAGE_METRICS };
  }

  private async assertOpen(viewer: Viewer) {
    if (!(await this.roles(viewer.tenantId)).includes(viewer.role)) throw new ForbiddenException('Metric pages are not switched on for your role.');
  }

  private code(raw: string): PageMetric {
    const code = String(raw || '').toUpperCase() as PageMetric;
    if (!PAGE_METRICS.includes(code)) throw new NotFoundException(`No metric page for "${raw}".`);
    return code;
  }

  private audit(viewer: Viewer, action: string, details: Record<string, unknown>, entityType = 'PerformanceMetric', entityId?: number) {
    return this.auditLogService.record({ userId: viewer.id, userEmail: viewer.email, userRole: viewer.role, action, tenantId: viewer.tenantId, entityType, entityId, details });
  }

  // --- the switch (Admin and PM) ---
  async getSwitch(viewer: Viewer) {
    this.assertSwitchEditor(viewer);
    return { roles: await this.roles(viewer.tenantId), choices: METRIC_PAGES_ROLE_CHOICES };
  }

  private assertSwitchEditor(viewer: Viewer) {
    if (viewer.role !== UserRole.ADMIN && viewer.role !== UserRole.PROGRAM_MANAGER) throw new ForbiddenException('Only an Admin or Programme Manager can change this.');
  }

  async saveSwitch(viewer: Viewer, roles: unknown) {
    this.assertSwitchEditor(viewer);
    if (!Array.isArray(roles) || roles.some((r) => !METRIC_PAGES_ROLE_CHOICES.includes(r as UserRole))) {
      throw new BadRequestException(`Roles must be from: ${METRIC_PAGES_ROLE_CHOICES.join(', ')}.`);
    }
    const after = [...new Set(roles as UserRole[])];
    const before = await this.roles(viewer.tenantId);
    const existing = await this.settingsRepo.findOne({ where: { tenantId: viewer.tenantId } });
    if (existing) await this.settingsRepo.update({ tenantId: viewer.tenantId }, { metricPagesRoles: after, updatedByUserId: viewer.id } as any);
    else await this.settingsRepo.insert({ tenantId: viewer.tenantId, metricPagesRoles: after, updatedByUserId: viewer.id } as any);
    await this.audit(viewer, METRIC_PAGES_AUDIT.SWITCH_UPDATED, { switch: 'metric_pages', before, after }, 'PerformanceTrackingSettings', viewer.tenantId);
    return { roles: after, choices: METRIC_PAGES_ROLE_CHOICES };
  }

  // --- bands ---
  private async bandView(viewer: Viewer, code: PageMetric) {
    const thresholds = await this.tracking.thresholds(viewer.tenantId);
    const c6 = code === 'C6' ? await this.meetingAttendance.settings(viewer.tenantId) : null;
    const banded = BANDED_METRICS.includes(code);
    const row = banded ? await this.bands.row(viewer.tenantId, code) : null;
    let updatedBy: string | null = null;
    if (row?.updatedByUserId) {
      const [u] = await this.dataSource.query(`SELECT "fullName", email FROM users WHERE id = $1`, [row.updatedByUserId]);
      updatedBy = u ? u.fullName || u.email : `User #${row.updatedByUserId}`;
    }
    const scored = banded && (code !== 'C6' || !!c6?.meetingCountInScores) && !UNSCORED_METRICS.includes(code as any);
    return {
      banded,
      scored,
      notScoredReason: !banded ? 'This metric is never scored, so it has no bands.' : !scored ? 'Not part of the scores now ("Count C6 in scores" is off) - the bands apply once it is.' : null,
      higherIsBetter: higherIsBetter(code),
      values: banded ? ((row?.bands as Bands | undefined) ?? seedBands(code, thresholds)) : null,
      updatedAt: row?.updatedAt ?? null,
      updatedBy,
      canEdit: banded && METRIC_BANDS_EDIT_ROLES.includes(viewer.role),
    };
  }

  async saveBands(viewer: Viewer, raw: string, bands: unknown) {
    await this.assertOpen(viewer);
    if (!METRIC_BANDS_EDIT_ROLES.includes(viewer.role)) throw new ForbiddenException('Only a Programme Manager or Admin can change the bands.');
    const code = this.code(raw);
    const problem = bandsProblem(code, bands);
    if (problem) throw new BadRequestException(problem);
    const before = (await this.bandView(viewer, code)).values;
    const after = bands as Bands;
    await this.bands.save(viewer.tenantId, code, after, viewer.id);
    await this.audit(viewer, METRIC_PAGES_AUDIT.BANDS_UPDATED, { metric: code, before, after });
    return this.bandView(viewer, code);
  }

  // --- the page ---
  private async captured(tenantId: number, projectId: number, sources: string[]) {
    const [p] = await this.dataSource.query(`SELECT "performanceTrackingSince" AS since FROM projects WHERE id = $1 AND "tenantId" = $2`, [projectId, tenantId]);
    if (!p?.since) return { since: null, items: [] };
    const items = [];
    for (const key of sources) {
      const src = CAPTURE_SOURCES[key];
      if (!src) continue;
      const [r] = await this.dataSource.query(src.sql, [tenantId, projectId, p.since]);
      items.push({ key, label: src.label, count: Number(r?.n ?? 0), of: r?.of === undefined ? null : Number(r.of) });
    }
    return { since: new Date(p.since).toISOString(), items };
  }

  async page(viewer: Viewer, raw: string, week?: string, projectId?: number) {
    await this.assertOpen(viewer);
    const code = this.code(raw);
    const text = METRIC_TEXT[code]!;
    const isPm = WEEKLY_FIGURES_ROLES.includes(viewer.role);
    const evidence = isPm ? await this.weekly.metricEvidence(viewer, code, week, projectId) : null;
    const captured = evidence?.project ? await this.captured(viewer.tenantId, evidence.project.id, text.sources) : null;
    await this.audit(viewer, METRIC_PAGES_AUDIT.VIEWED, { metric: code, week: evidence?.week.monday ?? null, project: evidence?.project?.name ?? null }, 'Project', evidence?.project?.id);
    return {
      metric: code,
      info: infoOf(code),
      // CC-016: D1/Q1/Q2/Q3 "Automatic" on a project with qa_auto_verdict on.
      text: { ...text, automation: automationFor(code, !!(evidence?.project as { qaAuto?: boolean } | null | undefined)?.qaAuto) ?? text.automation },
      bands: await this.bandView(viewer, code),
      captured,
      evidence,
      evidenceNote: isPm ? null : 'Evidence is shown to Programme Managers only (their own tracked projects).',
    };
  }

  async exportExcel(viewer: Viewer, raw: string, week?: string, projectId?: number): Promise<{ buffer: Buffer; filename: string }> {
    await this.assertOpen(viewer);
    const code = this.code(raw);
    if (!WEEKLY_FIGURES_ROLES.includes(viewer.role)) throw new ForbiddenException('The evidence export is for Programme Managers only.');
    const ev = await this.weekly.metricEvidence(viewer, code, week, projectId);
    if (!ev.project) throw new BadRequestException('You have no tracked project to export.');
    const info = infoOf(code);
    const text = METRIC_TEXT[code]!;
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Tracker';
    const ws = wb.addWorksheet(`${code} evidence`);
    ws.columns = [
      { header: 'Name', key: 'name', width: 26 },
      { header: 'Role', key: 'role', width: 12 },
      { header: `${code} ${info.label}`, key: 'value', width: 34 },
      { header: 'Tasks counted', key: 'counted', width: 60 },
      { header: 'Other evidence', key: 'other', width: 90 },
    ];
    const title = (id: number) => (ev.taskTitles[id] ? `#${id} ${ev.taskTitles[id]}` : `#${id}`);
    for (const p of ev.people) {
      const { countedTaskIds, ...other } = (p.details ?? {}) as any;
      ws.addRow({ name: p.name, role: p.role, value: p.text, counted: (countedTaskIds ?? []).map(title).join(', '), other: Object.keys(other).length ? JSON.stringify(other) : '' });
    }
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', xSplit: 1, ySplit: 1 }];
    const bands = await this.bandView(viewer, code);
    const about = wb.addWorksheet('About');
    about.columns = [{ width: 22 }, { width: 120 }];
    about.addRows([
      ['Metric', `${code} ${info.label}`],
      ['Definition', text.definition],
      ['How measured', text.measured.join('\n')],
      ['Project', ev.project.name],
      ['Week', `${ddmmyyyy(ev.week.monday)} to ${ddmmyyyy(ev.week.sunday)} (Monday to Sunday)`],
      ['Bands (score 5/4/3/2/1)', bands.values ? `${bands.values.map((v) => (v === null ? '-' : v)).join(' / ')} (${bands.higherIsBetter ? 'at or above' : 'at or below'}); otherwise ${bands.values[4] === null ? '1' : '0'}` : 'Not scored'],
      ['Exported', `${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC by ${viewer.email}`],
      ['Note', 'Personal performance data - handle as confidential.'],
    ]);
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    await this.audit(viewer, METRIC_PAGES_AUDIT.EXPORTED, { metric: code, week: ev.week.monday, project: ev.project.name, people: ev.people.length, format: 'xlsx' }, 'Project', ev.project.id);
    return { buffer, filename: `metric-${code}-${ddmmyyyy(ev.week.monday)}.xlsx` };
  }
}
