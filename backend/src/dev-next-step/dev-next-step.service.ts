import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { DEVELOPER_EQUIVALENT_ROLES, User, UserRole } from '../users/user.entity';
import { TeamSettings } from '../team-settings/team-settings.entity';
import { AuditLogService } from '../audit/audit-log.service';
import { PerformanceMetricsService } from '../performance-metrics/performance-metrics.service';
import { effectiveDueDate } from '../tasks/pm-review';
import { dateInZone } from '../team-settings/time-zone';
import { workingDaysBetweenDays } from '../performance-tracking/metrics/tracking-metrics';
import { FIX_STATUSES, PASSED_STATUS, PEER_STATUSES, RELEASED_STATUSES, STEPS, WITH_QA_STATUSES, nextStep, resolveProjectIds, stageOf } from './dev-next-step';

export const DEV_NEXT_STEP_AUDIT_SETTINGS = 'dev_next_step_settings_updated';
const SETTINGS_ROLES: UserRole[] = [UserRole.ADMIN, UserRole.PROGRAM_MANAGER];
// [CC-023b] also see the box on any task of a switched-on project.
const MANAGER_ROLES: UserRole[] = [UserRole.ADMIN, UserRole.PROGRAM_MANAGER];
// Statuses that are not "in progress" for the update / due-date checks.
const NOT_IN_PROGRESS = [...FIX_STATUSES, ...WITH_QA_STATUSES, ...PEER_STATUSES, ...RELEASED_STATUSES, PASSED_STATUS, 'Pending PM Review', 'Hold', 'Escalated', 'Disputed', 'Closed', 'Junk'];

const stripHtml = (v: string | null | undefined) =>
  (v || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();

// [CC-023] see ./dev-next-step.ts. Read-only.
@Injectable()
export class DevNextStepService {
  constructor(
    @InjectRepository(TeamSettings) private teamSettingsRepository: Repository<TeamSettings>,
    private dataSource: DataSource,
    private metrics: PerformanceMetricsService,
    private auditLogService: AuditLogService,
  ) {}

  // The developer the task is assigned to, on a switched-on project - and
  // ([CC-023b]) PM / Admin on any such task, who see exactly what the
  // assignee sees (worked out for the assignee, not for themselves).
  async forTask(taskId: number, viewer: User, tenantId: number) {
    const off = { on: false as const };
    const manager = MANAGER_ROLES.includes(viewer.role);
    if (!manager && !DEVELOPER_EQUIVALENT_ROLES.includes(viewer.role)) return off;
    const settings = await this.teamSettingsRepository.findOne({ where: { tenantId } });
    const projectIds = resolveProjectIds(settings?.devNextStepProjectIds);
    if (!projectIds.length) return off;
    const q = (sql: string, params: any[]) => this.dataSource.query(sql, params);
    const [task] = await q(
      `SELECT id, "projectId", status, "assigneeUserId", "dueDate"::text AS "dueDate", "pmWaitWorkingDays", "createdAt" FROM project_tasks WHERE id = $1 AND "tenantId" = $2`,
      [taskId, tenantId],
    );
    if (!task || task.assigneeUserId == null || !projectIds.includes(Number(task.projectId))) return off;
    if (!manager && task.assigneeUserId !== viewer.id) return off;
    // The assignee (a developer) - everything below is from their side.
    const [user] = await q(`SELECT id, "fullName", email, role FROM users WHERE id = $1 AND "tenantId" = $2`, [task.assigneeUserId, tenantId]);
    if (!user || !DEVELOPER_EQUIVALENT_ROLES.includes(user.role)) return off;

    const metricSettings = await this.metrics.getSettings(tenantId);
    const holidays = (await this.metrics.listHolidays(tenantId)).map((h) => h.date);
    const cal = { timeZone: metricSettings.timeZone, weekendDays: metricSettings.weekendDays, holidays: new Set(holidays) };
    const today = dateInZone(new Date(), cal.timeZone);
    const inProgress = !NOT_IN_PROGRESS.includes(task.status);

    const [fresh] = await q(`SELECT "statusFreshWorkingDays" AS n FROM performance_tracking_settings WHERE "tenantId" = $1`, [tenantId]);
    const freshWorkingDays = Number(fresh?.n) > 0 ? Number(fresh.n) : 2;

    // Last touch by the assignee: a progress note, a status change, or the assignment.
    let daysSinceUpdate: number | null = null;
    if (inProgress) {
      const [t] = await q(
        `SELECT GREATEST(
           (SELECT max("createdAt") FROM task_progress_notes WHERE "taskId" = $1 AND "authorUserId" = $2),
           (SELECT max("occurredAt") FROM task_status_events WHERE "taskId" = $1 AND "actorUserId" = $2),
           (SELECT max("occurredAt") FROM task_commitment_events WHERE "taskId" = $1 AND kind = 'assigned' AND "assigneeUserId" = $2),
           $3::timestamp) AS at`,
        [task.id, user.id, task.createdAt],
      );
      daysSinceUpdate = workingDaysBetweenDays(dateInZone(new Date(t.at), cal.timeZone), today, cal);
    }

    // The first open dependency this task is waiting on.
    let waiting: { who: string; ref: string; overdue: boolean } | null = null;
    if (inProgress) {
      const [d] = await q(
        `SELECT t.id, t."ownerUserId", t."ownerExternal", t."ownerEmail", t."needByDate"::text AS "needByDate", u."fullName",
                p.id AS "linkedId", p."dueDate"::text AS "linkedDue", p."pmWaitWorkingDays" AS "linkedWait"
           FROM task_dependency_tickets t LEFT JOIN users u ON u.id = t."ownerUserId"
           LEFT JOIN project_tasks p ON p."dependencyTicketId" = t.id
          WHERE t."parentTaskId" = $1 AND t.status = 'open' ORDER BY t."createdAt", t.id LIMIT 1`,
        [task.id],
      );
      if (d) {
        const due = d.linkedId ? effectiveDueDate({ dueDate: d.linkedDue, pmWaitWorkingDays: d.linkedWait }) : d.needByDate;
        waiting = {
          who: d.ownerUserId === user.id ? 'you' : d.ownerExternal || d.fullName || d.ownerEmail || 'someone',
          ref: d.linkedId ? `#${d.linkedId}` : `Dependency #${d.id}`,
          overdue: !!due && due < today,
        };
      }
    }

    // QA's (or the PM's) reason on the latest round.
    let reason: string | null = null;
    if (FIX_STATUSES.includes(task.status)) {
      const [r] = await q(
        `SELECT "testFailedReason", "notReadyReason", "qaComment" FROM task_qa_reviews WHERE "taskId" = $1 ORDER BY "roundNumber" DESC, id DESC LIMIT 1`,
        [task.id],
      );
      if (r) reason = [r.testFailedReason || r.notReadyReason, stripHtml(r.qaComment)].filter(Boolean).join(' - ').slice(0, 500) || null;
    }

    // "Done when" points - only where developers see the story (CC-022).
    let criteriaCount: number | null = null;
    const storyView = settings?.requirementsTree === true && resolveProjectIds(settings?.devStoryViewProjectIds).includes(Number(task.projectId));
    if (storyView) {
      const [c] = await q(
        `SELECT count(*)::int AS n FROM srs_criteria c WHERE c."deletedAt" IS NULL AND c."storyId" IN (
           SELECT t."storyId" FROM srs_story_tickets t JOIN srs_stories s ON s.id = t."storyId" AND s."deletedAt" IS NULL WHERE t."taskId" = $1)`,
        [task.id],
      );
      criteriaCount = c.n > 0 ? c.n : null;
    }

    // Release stages: GitHub stage deploys, the Release Log, Released statuses.
    const stages: Array<{ stageKey: string; stageName: string }> = await q(`SELECT "stageKey", "stageName" FROM task_stage_progress WHERE "taskId" = $1`, [task.id]);
    const [logged] = await q(
      `SELECT 1 FROM release_items i JOIN releases r ON r.id = i."releaseId" WHERE i."taskId" = $1 AND r."releaseDate" <= $2 LIMIT 1`,
      [task.id, today],
    );
    const stage = stageOf(
      stages.flatMap((x) => [x.stageKey, x.stageName]),
      RELEASED_STATUSES.includes(task.status),
      !!logged,
    );

    const step = nextStep({ status: task.status, dueDate: effectiveDueDate(task), daysSinceUpdate, freshWorkingDays, waiting, reason, criteriaCount, stage });
    if (!step) return off;
    return {
      on: true as const,
      viewer: (task.assigneeUserId === viewer.id ? 'assignee' : 'manager') as 'assignee' | 'manager',
      assigneeName: user.fullName || user.email,
      steps: [...STEPS],
      step,
    };
  }

  // ---- settings (Admin / PM) ----

  private assertSettings(user: User) {
    if (!SETTINGS_ROLES.includes(user.role)) throw new ForbiddenException('Only Admin or Program Manager can change this setting.');
  }

  async settings(user: User, tenantId: number) {
    this.assertSettings(user);
    const row = await this.teamSettingsRepository.findOne({ where: { tenantId } });
    const projects = await this.dataSource.query(`SELECT id, name FROM projects WHERE "tenantId" = $1 ORDER BY name`, [tenantId]);
    return { projectIds: resolveProjectIds(row?.devNextStepProjectIds), projects };
  }

  async saveSettings(projectIds: number[], user: User, tenantId: number) {
    this.assertSettings(user);
    const valid: number[] = (await this.dataSource.query(`SELECT id FROM projects WHERE "tenantId" = $1 AND id = ANY($2)`, [tenantId, projectIds])).map((r: any) => r.id);
    const after = resolveProjectIds(valid);
    const before = (await this.settings(user, tenantId)).projectIds;
    const existing = await this.teamSettingsRepository.findOne({ where: { tenantId } });
    if (existing) await this.teamSettingsRepository.update({ tenantId }, { devNextStepProjectIds: after, updatedByUserId: user.id });
    else await this.teamSettingsRepository.save(this.teamSettingsRepository.create({ tenantId, devNextStepProjectIds: after, updatedByUserId: user.id }));
    await this.auditLogService.record({
      userId: user.id,
      userEmail: user.email,
      userRole: user.role,
      action: DEV_NEXT_STEP_AUDIT_SETTINGS,
      tenantId,
      entityType: 'TeamSettings',
      entityId: tenantId,
      details: { before: { devNextStepProjectIds: before }, after: { devNextStepProjectIds: after } },
    });
    return this.settings(user, tenantId);
  }
}
