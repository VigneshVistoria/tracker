import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, IsNull, LessThanOrEqual, Repository } from 'typeorm';
import ExcelJS from 'exceljs';
import { User, UserRole, DEVELOPER_EQUIVALENT_ROLES } from '../../users/user.entity';
import { UsersService } from '../../users/users.service';
import { AuditLogService } from '../../audit/audit-log.service';
import { PerformanceMetricsService } from '../../performance-metrics/performance-metrics.service';
import { Project } from '../../projects/project.entity';
import { PerformanceTrackingService } from '../performance-tracking.service';
import { projectTrackingPhase } from '../performance-tracking';
import { PerformanceMetricSnapshot } from '../metrics/performance-metric-snapshot.entity';
import { METRIC_INFO, TRACKING_METRICS } from '../metrics/tracking-metrics';
import { PerformanceScoreOverride } from './performance-score-override.entity';
import { ActiveOverride, COMPETENCIES, PersonScorecard, SnapshotRowLike, UNSCORED_METRICS, scorePerson, asPreviewRows } from './scoring';
import { evidenceWeekFor, scoreExplain } from './score-explain';
import { METRIC_PAGES_ROLE_CHOICES } from '../metric-pages/metric-catalog';
import { CreateScoreOverrideDto, RemoveScoreOverrideDto } from '../dto/scorecard.dto';
import { MeetingAttendanceService } from '../../meeting-attendance/meeting-attendance.service';
import { C6_INFO, applyC6 } from '../../meeting-attendance/meeting-attendance';
import { startOfDayInZone } from '../../team-settings/time-zone';
import { OWN_METRICS_REFUSAL, OwnMetricsVisibilityService } from '../own-metrics-visibility.service';
import { MetricBandsService } from '../metric-pages/metric-bands.service';
import { addCalendarDays } from '../../performance-metrics/working-days';
import { weeklyDeadline } from '../../weekly-status/weekly-status';
import { NO_ACCESS_TEXT, NoAccessReason, PersonAccess, c3WithoutWeeksBeforeFirstLogin, c6From, noAccessReason } from '../measured-access';

// See everyone's scorecard (2026-10-30, the user's rule). A developer,
// designer or DevOps sees only their own; every other role nothing.
export const SCORECARD_ALL_ROLES: UserRole[] = [UserRole.ADMIN, UserRole.PROGRAM_MANAGER, UserRole.EXECUTIVE];
// Excel export: PM and Admin only (the user's rule), audited.
export const SCORECARD_EXPORT_ROLES: UserRole[] = [UserRole.ADMIN, UserRole.PROGRAM_MANAGER];
export const OVERRIDE_REASON_MIN = 10;
// Temporary test accounts (2026-11-14, #69-#73) - never on the scorecard,
// export or feed. Their nightly rows are still written, just not shown.
export const SCORECARD_HIDDEN_EMAIL_DOMAIN = '@vistoria-test.invalid';
export const hiddenFromScorecard = (email: string | null | undefined) => !!email && email.toLowerCase().endsWith(SCORECARD_HIDDEN_EMAIL_DOMAIN);

export const SCORECARD_AUDIT = {
  OVERRIDE_SET: 'performance_score_override_set',
  OVERRIDE_REMOVED: 'performance_score_override_removed',
  EXPORTED: 'performance_scorecard_exported',
  PREVIEW_VIEWED: 'performance_score_preview_viewed',
  PREVIEW_SWITCH_UPDATED: 'score_preview_switch_updated',
} as const;

// CC-012 (26-11-2026): "Preview scores" during the Baseline - scores from
// the rows collected so far with the current bands, as if the Baseline were
// over. PM/Admin only (whoever the switch "score_preview" lists); nothing is
// saved, overrides are not applied, the Baseline end date and the official
// scores are untouched; every preview view is audited.
export const SCORE_PREVIEW_ROLE_CHOICES: UserRole[] = [UserRole.PROGRAM_MANAGER, UserRole.ADMIN];
export const SCORE_PREVIEW_LABEL = 'Preview – not official';

type Viewer = Pick<User, 'id' | 'email' | 'role' | 'tenantId'>;

// Performance Tracking B3 - the scorecard. Every visibility rule is
// checked here, whatever the screen shows. See ./scoring.ts.
@Injectable()
export class ScorecardService {
  constructor(
    @InjectRepository(PerformanceMetricSnapshot) private snapshotsRepository: Repository<PerformanceMetricSnapshot>,
    @InjectRepository(PerformanceScoreOverride) private overridesRepository: Repository<PerformanceScoreOverride>,
    private tracking: PerformanceTrackingService,
    private metrics: PerformanceMetricsService,
    private usersService: UsersService,
    private auditLogService: AuditLogService,
    private dataSource: DataSource,
    private meetingAttendance: MeetingAttendanceService,
    private ownMetrics: OwnMetricsVisibilityService,
    private metricBands: MetricBandsService,
  ) {}

  // 2026-11-11 (the user): a developer, designer or DevOps sees their own
  // card only when an Admin allows it for their role (default nobody).
  private async assertOwnAllowed(viewer: Viewer) {
    if (this.seesAll(viewer)) return;
    if (!(await this.ownMetrics.canSeeOwn(viewer, viewer.tenantId))) throw new ForbiddenException(OWN_METRICS_REFUSAL);
  }

  private seesAll(viewer: Viewer) {
    return SCORECARD_ALL_ROLES.includes(viewer.role);
  }

  // Throws unless the viewer may see this person's card.
  assertCanSee(viewer: Viewer, userId: number) {
    if (this.seesAll(viewer)) return;
    if (DEVELOPER_EQUIVALENT_ROLES.includes(viewer.role) && viewer.id === userId) return;
    throw new ForbiddenException('You can only see your own scorecard.');
  }

  private async latestDate(tenantId: number): Promise<string | null> {
    const row = await this.snapshotsRepository
      .createQueryBuilder('s')
      .select('MAX(s."snapshotDate")::text', 'd')
      .where('s."tenantId" = :tenantId', { tenantId })
      .getRawOne();
    return row?.d ?? null;
  }

  private async activeOverrides(tenantId: number, date: string, userId?: number): Promise<PerformanceScoreOverride[]> {
    return this.overridesRepository.find({
      where: { tenantId, removedAt: IsNull(), effectiveFrom: LessThanOrEqual(date), ...(userId ? { userId } : {}) },
      order: { id: 'ASC' },
    });
  }

  private toActive(o: PerformanceScoreOverride): ActiveOverride {
    return {
      id: o.id,
      metric: o.metric,
      overrideScore: o.overrideScore,
      originalScore: o.originalScore,
      reason: o.reason,
      createdByUserId: o.createdByUserId,
      createdAt: o.createdAt,
      effectiveFrom: o.effectiveFrom,
    };
  }

  // Cards for one night: everyone the viewer may see (onlyUserId narrows).
  private async build(tenantId: number, date: string | null, onlyUserId?: number, preview = false) {
    const [thresholds, metricSettings, users, projects] = await Promise.all([
      this.tracking.thresholds(tenantId),
      this.metrics.getSettings(tenantId),
      this.usersService.findAll(tenantId),
      this.dataSource.getRepository(Project).find({ where: { tenantId }, order: { name: 'ASC' } }),
    ]);
    const names = new Map(users.map((u) => [u.id, { name: u.fullName || u.email, email: u.email, role: u.role }]));
    const now = new Date();
    const tracked = projects
      .filter((p) => p.performanceTrackingEnabled)
      .map((p) => ({ id: p.id, name: p.name, since: p.performanceTrackingSince ?? null, ...projectTrackingPhase(true, p.performanceTrackingSince ?? null, now, thresholds.baselineDays) }));
    const stored: SnapshotRowLike[] = date
      ? (
          await this.snapshotsRepository.find({ where: { tenantId, snapshotDate: date, ...(onlyUserId ? { userId: onlyUserId } : {}) } })
        ).map((r) => ({ ...r, value: r.value === null ? null : Number(r.value) }))
      : [];
    const allRows = preview ? asPreviewRows(stored) : stored;
    // CC-018: measured only with a login and the project assigned; C3
    // missed weeks before the first login left out. Display only.
    const access = await this.accessByUser(tenantId, users);
    const deadlineOf = (monday: string) => weeklyDeadline(monday, thresholds.weeklyReportDeadlineDay, thresholds.weeklyReportDeadlineTime, metricSettings.timeZone);
    const noAccess = new Map<number, NoAccessReason>();
    for (const userId of new Set(allRows.map((r) => r.userId))) {
      const reason = noAccessReason(access.get(userId), [...new Set(allRows.filter((r) => r.userId === userId).map((r) => r.projectId))]);
      if (reason) noAccess.set(userId, reason);
    }
    const rows = allRows
      .filter((r) => !noAccess.has(r.userId) && access.get(r.userId)!.projectIds.has(r.projectId))
      .map((r) => (r.metric === 'C3' ? c3WithoutWeeksBeforeFirstLogin(r, access.get(r.userId)!.firstLoginAt, deadlineOf) : r));
    // Preview (CC-012): Baseline rows are scored as if the Baseline were
    // over - in memory only - and overrides are left out.
    const overrides = date && !preview ? await this.activeOverrides(tenantId, date, onlyUserId) : [];
    // CC-009 Part B: per-metric bands (seeded from the shared lists).
    const metricBands = await this.metricBands.all(tenantId, thresholds);
    const hidden = new Set(users.filter((u) => hiddenFromScorecard(u.email)).map((u) => u.id));
    const userIds = [...new Set(allRows.map((r) => r.userId))].filter((id) => (onlyUserId === undefined || id === onlyUserId) && !hidden.has(id));
    const scored = (userId: number): PersonScorecard => {
      const reason = noAccess.get(userId);
      const card = scorePerson(userId, reason ? [] : rows, {
          bands: thresholds,
          metricBands,
          minSample: metricSettings.minSample,
          releaseMinSample: thresholds.releaseMinSample,
          securityMinSample: thresholds.securityMinSample,
          clientMinSample: thresholds.clientMinSample,
          overrides: reason ? [] : overrides.filter((o) => o.userId === userId).map((o) => this.toActive(o)),
      });
      if (!reason) return card;
      return {
        ...card,
        state: 'no_access',
        noAccessReason: reason,
        overall: null,
        metrics: card.metrics.map((m) => ({ ...m, state: 'no_access', value: null, numerator: null, denominator: null, sample: 0, computedScore: null, score: null, override: null })),
      };
    };
    let cards: Array<PersonScorecard & { name: string; email: string; role: string }> = userIds
      .map((userId) => ({
        ...scored(userId),
        name: names.get(userId)?.name ?? `User #${userId}`,
        email: names.get(userId)?.email ?? '',
        role: names.get(userId)?.role ?? '',
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    // C6 meeting attendance (2026-11-11): only while the C6 switch is on,
    // only for people with rows in a C6 project, read live from the
    // imported meetings over the same rolling window. Shown only unless
    // "count C6 in scores" is on - see applyC6.
    const c6 = await this.meetingAttendance.settings(tenantId);
    const c6On = c6.meetingAttendanceEnabled && !!date;
    if (c6On) {
      const c6Projects = new Set(c6.meetingAttendanceProjectIds);
      const mineIn = (userId: number) => rows.filter((r) => r.userId === userId && c6Projects.has(r.projectId));
      const eligible = cards.filter((c) => mineIn(c.userId).length > 0).map((c) => c.userId);
      const from = startOfDayInZone(addCalendarDays(date!, -(metricSettings.windowDays - 1)), metricSettings.timeZone);
      const to = startOfDayInZone(addCalendarDays(date!, 1), metricSettings.timeZone);
      // CC-018: stand-ups before the first login are left out.
      const byStart = new Map<number, number[]>();
      for (const id of eligible) {
        const start = c6From(from, access.get(id)?.firstLoginAt ?? null).getTime();
        byStart.set(start, [...(byStart.get(start) ?? []), id]);
      }
      const byUser = new Map<number, Awaited<ReturnType<MeetingAttendanceService['c6ByUser']>> extends Map<number, infer V> ? V : never>();
      for (const [start, ids] of byStart) {
        for (const [id, summary] of await this.meetingAttendance.c6ByUser(tenantId, ids, new Date(start), to)) byUser.set(id, summary);
      }
      cards = cards.map((c) => {
        const summary = byUser.get(c.userId);
        if (!summary) return c;
        const mine = mineIn(c.userId);
        const scoring = mine.filter((r) => r.phase === 'scoring');
        return applyC6(c, summary, {
          phase: scoring.length ? 'scoring' : 'baseline',
          minSample: c6.meetingMinSample,
          countInScores: c6.meetingCountInScores,
          percentBands: thresholds.percentBands,
          bands: metricBands.C6 ?? undefined,
          projects: [...new Set(scoring.map((r) => r.projectId))],
        });
      });
    }
    return {
      snapshotDate: date,
      projects: tracked,
      minSample: metricSettings.minSample,
      release: { windowDays: thresholds.releaseWindowDays, minSample: thresholds.releaseMinSample },
      security: { windowDays: thresholds.securityWindowDays, minSample: thresholds.securityMinSample },
      client: { windowDays: thresholds.clientWindowDays, minSample: thresholds.clientMinSample },
      bands: { percentBands: thresholds.percentBands, breachBands: thresholds.breachBands },
      nonComplianceDisplay: thresholds.nonComplianceDisplay,
      overrideUserIds: thresholds.overrideUserIds,
      competencies: Object.entries(COMPETENCIES).map(([key, c]) => ({ key, label: c.label, metrics: key === 'C' && c6On ? [...c.metrics, 'C6'] : c.metrics })),
      metricInfo: [
        ...TRACKING_METRICS.map((m) => ({ metric: m as string, ...METRIC_INFO[m], scored: !UNSCORED_METRICS.includes(m) })),
        ...(c6On ? [{ ...C6_INFO, scored: c6.meetingCountInScores }] : []),
      ],
      c6: c6On ? { minSample: c6.meetingMinSample, countInScores: c6.meetingCountInScores, projectIds: c6.meetingAttendanceProjectIds } : null,
      // CC-014: what the score side panel explains (display only).
      windowDays: metricSettings.windowDays,
      evidenceWeek: date ? evidenceWeekFor(date) : null,
      explain: scoreExplain([...TRACKING_METRICS, ...(c6On ? ['C6'] : [])], {
        minSample: metricSettings.minSample,
        releaseMinSample: thresholds.releaseMinSample,
        securityMinSample: thresholds.securityMinSample,
        clientMinSample: thresholds.clientMinSample,
        c6MinSample: c6On ? c6.meetingMinSample : null,
        metricBands,
      }),
      cards,
      rows,
      names,
    };
  }

  // CC-014: may the viewer open the metric pages (switch metric_pages)?
  private async canOpenMetricPages(viewer: Viewer): Promise<boolean> {
    if (!METRIC_PAGES_ROLE_CHOICES.includes(viewer.role)) return false;
    const [row] = await this.dataSource.query(`SELECT "metricPagesRoles" AS roles FROM performance_tracking_settings WHERE "tenantId" = $1`, [viewer.tenantId]);
    return ((row?.roles ?? []) as UserRole[]).includes(viewer.role);
  }

  // CC-018: first login + assigned projects per person.
  private async accessByUser(tenantId: number, users: Array<{ id: number; firstLoginAt?: Date | null }>): Promise<Map<number, PersonAccess>> {
    const links: Array<{ u: number; p: number }> = await this.dataSource.query(
      `SELECT up."usersId" AS u, up."projectsId" AS p FROM user_projects up JOIN projects pr ON pr.id = up."projectsId" WHERE pr."tenantId" = $1`,
      [tenantId],
    );
    const out = new Map<number, PersonAccess>();
    for (const u of users) out.set(u.id, { firstLoginAt: u.firstLoginAt ? new Date(u.firstLoginAt) : null, projectIds: new Set() });
    for (const l of links) out.get(l.u)?.projectIds.add(l.p);
    return out;
  }

  // --- CC-012 preview ---
  async previewRoles(tenantId: number): Promise<UserRole[]> {
    const [row] = await this.dataSource.query(`SELECT "scorePreviewRoles" AS roles FROM performance_tracking_settings WHERE "tenantId" = $1`, [tenantId]);
    return ((row?.roles ?? []) as UserRole[]).filter((r) => SCORE_PREVIEW_ROLE_CHOICES.includes(r));
  }

  private async canPreview(viewer: Viewer) {
    return SCORE_PREVIEW_ROLE_CHOICES.includes(viewer.role) && (await this.previewRoles(viewer.tenantId)).includes(viewer.role);
  }

  private async assertPreview(viewer: Viewer) {
    if (!(await this.canPreview(viewer))) throw new ForbiddenException('Score preview is not switched on for your role.');
  }

  private previewAudit(viewer: Viewer, date: string | null, personUserId: number | null) {
    return this.auditLogService.record({
      userId: viewer.id,
      userEmail: viewer.email,
      userRole: viewer.role,
      action: SCORECARD_AUDIT.PREVIEW_VIEWED,
      tenantId: viewer.tenantId,
      entityType: personUserId ? 'User' : 'Scorecard',
      entityId: personUserId ?? undefined,
      details: { snapshotDate: date, personUserId },
    });
  }

  private assertPreviewSwitchEditor(viewer: Viewer) {
    if (!SCORE_PREVIEW_ROLE_CHOICES.includes(viewer.role)) throw new ForbiddenException('Only an Admin or Programme Manager can change this.');
  }

  async getPreviewSwitch(viewer: Viewer) {
    this.assertPreviewSwitchEditor(viewer);
    return { roles: await this.previewRoles(viewer.tenantId), choices: SCORE_PREVIEW_ROLE_CHOICES };
  }

  async savePreviewSwitch(viewer: Viewer, roles: unknown) {
    this.assertPreviewSwitchEditor(viewer);
    if (!Array.isArray(roles) || roles.some((r) => !SCORE_PREVIEW_ROLE_CHOICES.includes(r as UserRole))) {
      throw new BadRequestException(`Roles must be from: ${SCORE_PREVIEW_ROLE_CHOICES.join(', ')}.`);
    }
    const after = [...new Set(roles as UserRole[])];
    const before = await this.previewRoles(viewer.tenantId);
    await this.dataSource.query(
      `INSERT INTO performance_tracking_settings ("tenantId", "scorePreviewRoles", "updatedByUserId") VALUES ($1, $2::jsonb, $3)
       ON CONFLICT ("tenantId") DO UPDATE SET "scorePreviewRoles" = EXCLUDED."scorePreviewRoles", "updatedByUserId" = EXCLUDED."updatedByUserId", "updatedAt" = now()`,
      [viewer.tenantId, JSON.stringify(after), viewer.id],
    );
    await this.auditLogService.record({
      userId: viewer.id,
      userEmail: viewer.email,
      userRole: viewer.role,
      action: SCORECARD_AUDIT.PREVIEW_SWITCH_UPDATED,
      tenantId: viewer.tenantId,
      entityType: 'PerformanceTrackingSettings',
      entityId: viewer.tenantId,
      details: { switch: 'score_preview', before, after },
    });
    return { roles: after, choices: SCORE_PREVIEW_ROLE_CHOICES };
  }

  async list(viewer: Viewer, date?: string, preview = false) {
    if (!this.seesAll(viewer) && !DEVELOPER_EQUIVALENT_ROLES.includes(viewer.role)) {
      throw new ForbiddenException('The scorecard is not available for your role.');
    }
    await this.assertOwnAllowed(viewer);
    const tenantId = viewer.tenantId;
    if (preview) await this.assertPreview(viewer);
    const night = date ?? (await this.latestDate(tenantId));
    const built = await this.build(tenantId, night, this.seesAll(viewer) ? undefined : viewer.id, preview);
    if (preview) await this.previewAudit(viewer, night, null);
    const { rows, names, ...rest } = built;
    return {
      ...rest,
      preview: preview ? { label: SCORE_PREVIEW_LABEL } : null,
      canPreview: await this.canPreview(viewer),
      canOpenMetricPages: await this.canOpenMetricPages(viewer),
      seesEveryone: this.seesAll(viewer),
      canExport: SCORECARD_EXPORT_ROLES.includes(viewer.role),
      canOverride: !preview && built.overrideUserIds.includes(viewer.id),
      // No per-metric details in the list - see person().
      cards: built.cards.map(({ metrics, ...card }) => ({ ...card, metrics: metrics.map(({ projects, ...m }) => m) })),
    };
  }

  // One card with the raw details behind each metric, per project.
  async person(viewer: Viewer, userId: number, date?: string, preview = false) {
    this.assertCanSee(viewer, userId);
    await this.assertOwnAllowed(viewer);
    if (preview) await this.assertPreview(viewer);
    const tenantId = viewer.tenantId;
    const target = await this.usersService.findByIdAndTenant(userId, tenantId);
    // Hidden test accounts: no page at all (their raw rows would show here).
    if (!target || hiddenFromScorecard(target.email)) throw new NotFoundException(`User #${userId} not found`);
    const night = date ?? (await this.latestDate(tenantId));
    const built = await this.build(tenantId, night, userId, preview);
    if (preview) await this.previewAudit(viewer, night, userId);
    const card = built.cards[0] ?? null;
    const history = await this.overridesRepository.find({ where: { tenantId, userId }, order: { createdAt: 'DESC', id: 'DESC' } });
    const nameOf = (id: number | null) => (id ? built.names.get(id)?.name ?? `User #${id}` : null);
    return {
      snapshotDate: built.snapshotDate,
      projects: built.projects,
      minSample: built.minSample,
      bands: built.bands,
      metricInfo: built.metricInfo,
      competencies: built.competencies,
      windowDays: built.windowDays,
      evidenceWeek: built.evidenceWeek,
      explain: built.explain,
      canOpenMetricPages: await this.canOpenMetricPages(viewer),
      preview: preview ? { label: SCORE_PREVIEW_LABEL } : null,
      canPreview: await this.canPreview(viewer),
      canOverride: !preview && built.overrideUserIds.includes(viewer.id) && viewer.id !== userId,
      user: { id: target.id, name: target.fullName || target.email, email: target.email, role: target.role },
      card,
      details: built.rows.map((r) => ({ projectId: r.projectId, metric: r.metric, phase: r.phase, value: r.value, sample: r.sample, details: r.details })),
      overrideHistory: history.map((o) => ({ ...o, createdByName: nameOf(o.createdByUserId), removedByName: nameOf(o.removedByUserId) })),
    };
  }

  async setOverride(viewer: Viewer, dto: CreateScoreOverrideDto) {
    const tenantId = viewer.tenantId;
    const { overrideUserIds } = await this.tracking.thresholds(tenantId);
    if (!overrideUserIds.includes(viewer.id)) throw new ForbiddenException('Only the people named in Performance Tracking Settings can override scores.');
    if (viewer.id === dto.userId) throw new ForbiddenException('You cannot override your own score.');
    if (UNSCORED_METRICS.includes(dto.metric)) throw new BadRequestException(`${dto.metric} is not scored, so it cannot be overridden.`);
    const reason = (dto.reason || '').trim();
    if (reason.length < OVERRIDE_REASON_MIN) throw new BadRequestException(`The reason must be at least ${OVERRIDE_REASON_MIN} characters.`);
    const target = await this.usersService.findByIdAndTenant(dto.userId, tenantId);
    if (!target) throw new NotFoundException(`User #${dto.userId} not found`);
    const night = await this.latestDate(tenantId);
    if (!night) throw new BadRequestException('There are no scores yet to override.');
    const built = await this.build(tenantId, night, dto.userId);
    const card = built.cards[0];
    if (!card || card.state === 'baseline') throw new BadRequestException('This person has no scores yet (Baseline or no data), so there is nothing to override.');
    // CC-018: a person who is not measured shows no scores, and an override
    // would be stored and audited but never shown - refuse it.
    if (card.state === 'no_access') throw new BadRequestException('This person is not measured (no access), so there is nothing to override.');
    const metric = card.metrics.find((m) => m.metric === dto.metric)!;
    // The computed score is kept, whatever an earlier override said.
    const originalScore = metric.computedScore;

    let overrideId = 0;
    await this.dataSource.transaction(async (em) => {
      const existing = await em.findOne(PerformanceScoreOverride, { where: { tenantId, userId: dto.userId, metric: dto.metric, removedAt: IsNull() } });
      if (existing) {
        await em.update(PerformanceScoreOverride, { id: existing.id }, { removedAt: new Date(), removedByUserId: viewer.id, removeReason: 'Replaced by a new override' });
      }
      const inserted = await em.insert(PerformanceScoreOverride, {
        tenantId,
        userId: dto.userId,
        metric: dto.metric,
        effectiveFrom: night,
        originalScore,
        overrideScore: dto.score,
        reason,
        createdByUserId: viewer.id,
      });
      overrideId = inserted.identifiers[0].id;
      await this.auditLogService.recordWithin(em, {
        userId: viewer.id,
        userEmail: viewer.email,
        userRole: viewer.role,
        action: SCORECARD_AUDIT.OVERRIDE_SET,
        tenantId,
        entityType: 'User',
        entityId: dto.userId,
        details: { overrideId, metric: dto.metric, originalScore, overrideScore: dto.score, reason, effectiveFrom: night, replacedOverrideId: existing?.id ?? null },
      });
    });
    return this.person(viewer, dto.userId);
  }

  async removeOverride(viewer: Viewer, overrideId: number, dto: RemoveScoreOverrideDto) {
    const tenantId = viewer.tenantId;
    const { overrideUserIds } = await this.tracking.thresholds(tenantId);
    if (!overrideUserIds.includes(viewer.id)) throw new ForbiddenException('Only the people named in Performance Tracking Settings can override scores.');
    const o = await this.overridesRepository.findOne({ where: { id: overrideId, tenantId } });
    if (!o) throw new NotFoundException(`Override #${overrideId} not found`);
    if (o.removedAt) throw new BadRequestException('This override is already removed - reload to see it.');
    if (viewer.id === o.userId) throw new ForbiddenException('You cannot change an override on your own score.');
    const reason = (dto.reason || '').trim();
    if (reason.length < OVERRIDE_REASON_MIN) throw new BadRequestException(`The reason must be at least ${OVERRIDE_REASON_MIN} characters.`);
    await this.dataSource.transaction(async (em) => {
      const updated = await em.update(PerformanceScoreOverride, { id: o.id, removedAt: IsNull() }, { removedAt: new Date(), removedByUserId: viewer.id, removeReason: reason });
      if (!updated.affected) throw new BadRequestException('This override was just removed - reload to see it.');
      await this.auditLogService.recordWithin(em, {
        userId: viewer.id,
        userEmail: viewer.email,
        userRole: viewer.role,
        action: SCORECARD_AUDIT.OVERRIDE_REMOVED,
        tenantId,
        entityType: 'User',
        entityId: o.userId,
        details: { overrideId: o.id, metric: o.metric, overrideScore: o.overrideScore, originalScore: o.originalScore, reason },
      });
    });
    return this.person(viewer, o.userId);
  }

  // Long format, one row per person per metric - for Excel and the feed.
  async flatRows(tenantId: number, date?: string) {
    const night = date ?? (await this.latestDate(tenantId));
    const built = await this.build(tenantId, night);
    const out: Array<Record<string, string | number | null>> = [];
    for (const c of built.cards) {
      for (const m of c.metrics) {
        out.push({
          snapshotDate: night,
          userId: c.userId,
          name: c.name,
          email: c.email,
          role: c.role,
          cardState: c.state,
          overall: c.overall,
          metric: m.metric,
          label: m.label,
          state: m.state,
          value: m.value,
          sample: m.sample,
          score: m.score,
          computedScore: m.computedScore,
          overrideReason: m.override?.reason ?? null,
        });
      }
    }
    return { snapshotDate: night, built, rows: out };
  }

  async exportExcel(viewer: Viewer, date?: string): Promise<{ buffer: Buffer; filename: string }> {
    if (!SCORECARD_EXPORT_ROLES.includes(viewer.role)) throw new ForbiddenException('Only a Program Manager or Admin can export the scorecard.');
    const tenantId = viewer.tenantId;
    const { snapshotDate, built, rows } = await this.flatRows(tenantId, date);
    const STATE = { baseline: 'Baseline - no scores yet', not_enough_data: 'Not enough data', scored: 'Scored', not_scored: 'Shown, not scored', no_access: NO_ACCESS_TEXT } as Record<string, string>;
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Tracker';
    const summary = wb.addWorksheet('Scorecard');
    summary.columns = [
      { header: 'Name', key: 'name', width: 28 },
      { header: 'Email', key: 'email', width: 32 },
      { header: 'Role', key: 'role', width: 14 },
      { header: 'Status', key: 'state', width: 24 },
      { header: 'Overall', key: 'overall', width: 10 },
      ...built.competencies.map((c) => ({ header: c.label, key: `c_${c.key}`, width: 14 })),
    ];
    for (const c of built.cards) {
      summary.addRow({
        name: c.name,
        email: c.email,
        role: c.role,
        state: STATE[c.state],
        overall: c.overall,
        ...Object.fromEntries(c.competencies.map((x) => [`c_${x.key}`, x.score])),
      });
    }
    const detail = wb.addWorksheet('Metrics');
    detail.columns = [
      { header: 'Name', key: 'name', width: 28 },
      { header: 'Metric', key: 'metric', width: 8 },
      { header: 'Measure', key: 'label', width: 30 },
      { header: 'Status', key: 'state', width: 24 },
      { header: 'Value', key: 'value', width: 10 },
      { header: 'Sample', key: 'sample', width: 10 },
      { header: 'Score', key: 'score', width: 8 },
      { header: 'Computed score', key: 'computedScore', width: 16 },
      { header: 'Override reason', key: 'overrideReason', width: 40 },
    ];
    for (const r of rows) detail.addRow({ ...r, state: STATE[String(r.state)] ?? r.state });
    for (const ws of [summary, detail]) ws.getRow(1).font = { bold: true };
    const about = wb.addWorksheet('About');
    about.addRows([
      ['Night', snapshotDate ?? 'no data yet'],
      ['Projects tracked', built.projects.map((p) => `${p.name} (${p.phase === 'baseline' ? 'Baseline' : 'Scoring'})`).join(', ') || 'none'],
      ['Minimum sample', built.minSample],
      ['P1/P2 window (days) and minimum releases', `${built.release.windowDays} days, ${built.release.minSample} releases`],
      ['P3/P4 window (days) and minimum verified fixes (P3)', `${built.security.windowDays} days, ${built.security.minSample} fixes`],
      ['L4/L5 window (days) and minimum (UAT tasks / release responses)', `${built.client.windowDays} days, ${built.client.minSample}`],
      ['Percent bands (score 5/4/3/2)', built.bands.percentBands.join(' / ')],
      ['Breach bands (score 5/4/3/2)', built.bands.breachBands.join(' / ')],
      ['Note', 'Personal performance data - handle as confidential.'],
    ]);
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    await this.auditLogService.record({
      userId: viewer.id,
      userEmail: viewer.email,
      userRole: viewer.role,
      action: SCORECARD_AUDIT.EXPORTED,
      tenantId,
      entityType: 'PerformanceScorecard',
      entityId: tenantId,
      details: { snapshotDate, people: built.cards.length, format: 'xlsx' },
    });
    return { buffer, filename: `performance-scorecard-${snapshotDate ?? 'empty'}.xlsx` };
  }

  // Whether the developer top-bar link should show at all.
  async anyTracking(tenantId: number): Promise<boolean> {
    return (await this.dataSource.getRepository(Project).count({ where: { tenantId, performanceTrackingEnabled: true } })) > 0;
  }
}

