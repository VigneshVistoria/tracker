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
import { DESIGN_STEPS, FIX_STATUSES, PASSED_STATUS, PEER_STATUSES, RELEASED_STATUSES, STEPS, WITH_QA_STATUSES, designStep, nextStep, qaStep, resolveProjectIds, stageOf } from './dev-next-step';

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

  // Who sees the box, on a switched-on project:
  //  * the developer / DevOps / designer the task is assigned to - their own
  //    step (designers get the design steps, [CC-024]);
  //  * [CC-024] QA on the project while the task is with QA (a defect: only
  //    the QA who raised it) - test, then Pass or Fail;
  //  * [CC-023b] PM / Admin on any such task - exactly what the person who
  //    has the task sees: QA while it is with QA, otherwise the assignee.
  async forTask(taskId: number, viewer: User, tenantId: number) {
    const off = { on: false as const };
    const manager = MANAGER_ROLES.includes(viewer.role);
    const qaViewer = viewer.role === UserRole.QA;
    if (!manager && !qaViewer && !DEVELOPER_EQUIVALENT_ROLES.includes(viewer.role)) return off;
    const settings = await this.teamSettingsRepository.findOne({ where: { tenantId } });
    const projectIds = resolveProjectIds(settings?.devNextStepProjectIds);
    if (!projectIds.length) return off;
    const q = (sql: string, params: any[]) => this.dataSource.query(sql, params);
    const [task] = await q(
      `SELECT id, "projectId", status, "assigneeUserId", "dueDate"::text AS "dueDate", "pmWaitWorkingDays", "createdAt", "isDefect", "createdByUserId"
         FROM project_tasks WHERE id = $1 AND "tenantId" = $2`,
      [taskId, tenantId],
    );
    if (!task || !projectIds.includes(Number(task.projectId)) || task.status === 'Junk') return off;

    const metricSettings = await this.metrics.getSettings(tenantId);
    const holidays = (await this.metrics.listHolidays(tenantId)).map((h) => h.date);
    const cal = { timeZone: metricSettings.timeZone, weekendDays: metricSettings.weekendDays, holidays: new Set(holidays) };
    const today = dateInZone(new Date(), cal.timeZone);
    const criteria = () => this.criteriaCount(task.id);

    // With QA: QA's step (for QA, and for PM / Admin).
    const withQa = WITH_QA_STATUSES.includes(task.status);
    if (qaViewer || (manager && withQa)) {
      if (!withQa) return off;
      if (qaViewer) {
        if (task.isDefect && task.createdByUserId !== viewer.id) return off;
        const [onProject] = await q(`SELECT 1 FROM user_projects WHERE "usersId" = $1 AND "projectsId" = $2`, [viewer.id, task.projectId]);
        if (!onProject) return off;
      }
      // Since it was sent to QA: the open QA round, else the last move into this status.
      const [since] = await q(
        `SELECT COALESCE(
           (SELECT max("submittedAt") FROM task_qa_reviews WHERE "taskId" = $1 AND status = 'pending' AND "reviewType" = 'qa'),
           (SELECT max("occurredAt") FROM task_status_events WHERE "taskId" = $1 AND "toStatus" = $2),
           $3::timestamp) AS at`,
        [task.id, task.status, task.createdAt],
      );
      const waitingWorkingDays = workingDaysBetweenDays(dateInZone(new Date(since.at), cal.timeZone), today, cal);
      const step = qaStep({ criteriaCount: settings?.requirementsTree === true ? await criteria() : null, waitingWorkingDays });
      return {
        on: true as const,
        viewer: (qaViewer ? 'assignee' : 'manager') as 'assignee' | 'manager',
        subject: 'qa' as const,
        assigneeName: qaViewer ? viewer.fullName || viewer.email : await this.qaName(task),
        steps: [...STEPS],
        step,
      };
    }

    if (task.assigneeUserId == null) return off;
    if (!manager && task.assigneeUserId !== viewer.id) return off;
    // The assignee (developer, DevOps or designer) - everything below is from their side.
    const [user] = await q(`SELECT id, "fullName", email, role FROM users WHERE id = $1 AND "tenantId" = $2`, [task.assigneeUserId, tenantId]);
    if (!user || !DEVELOPER_EQUIVALENT_ROLES.includes(user.role)) return off;
    const designer = user.role === UserRole.DESIGNER;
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
    if (storyView) criteriaCount = await criteria();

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

    const input = { status: task.status, dueDate: effectiveDueDate(task), daysSinceUpdate, freshWorkingDays, waiting, reason, criteriaCount, stage };
    let step;
    if (designer) {
      // [CC-024] the stories this design task is linked to, and its latest design handover.
      const codes: Array<{ code: string }> = await q(
        `SELECT DISTINCT s.code FROM srs_story_tickets t JOIN srs_stories s ON s.id = t."storyId" AND s."deletedAt" IS NULL WHERE t."taskId" = $1 ORDER BY s.code`,
        [task.id],
      );
      const [h] = await q(`SELECT status FROM task_handovers WHERE "taskId" = $1 AND kind = 'design' AND status IN ('pending', 'accepted') ORDER BY "createdAt" DESC, id DESC LIMIT 1`, [task.id]);
      step = designStep({ ...input, storyCodes: codes.map((c) => c.code), handover: h?.status === 'pending' ? 'pending' : h?.status === 'accepted' ? 'accepted' : 'none' });
    } else {
      step = nextStep(input);
    }
    if (!step) return off;
    return {
      on: true as const,
      viewer: (task.assigneeUserId === viewer.id ? 'assignee' : 'manager') as 'assignee' | 'manager',
      subject: (designer ? 'designer' : 'developer') as 'designer' | 'developer',
      assigneeName: user.fullName || user.email,
      steps: designer ? [...DESIGN_STEPS] : [...STEPS],
      step,
    };
  }

  // Acceptance criteria of the stories this task is linked to; null = none.
  private async criteriaCount(taskId: number): Promise<number | null> {
    const [c] = await this.dataSource.query(
      `SELECT count(*)::int AS n FROM srs_criteria c WHERE c."deletedAt" IS NULL AND c."storyId" IN (
         SELECT t."storyId" FROM srs_story_tickets t JOIN srs_stories s ON s.id = t."storyId" AND s."deletedAt" IS NULL WHERE t."taskId" = $1)`,
      [taskId],
    );
    return c.n > 0 ? c.n : null;
  }

  // The QA who will test it: a defect's raiser, else the project's only QA; null = any QA.
  private async qaName(task: { projectId: number; isDefect: boolean; createdByUserId: number }): Promise<string | null> {
    const rows: Array<{ name: string }> = task.isDefect
      ? await this.dataSource.query(`SELECT COALESCE("fullName", email) AS name FROM users WHERE id = $1 AND role = 'qa'`, [task.createdByUserId])
      : await this.dataSource.query(
          `SELECT COALESCE(u."fullName", u.email) AS name FROM users u JOIN user_projects up ON up."usersId" = u.id AND up."projectsId" = $1 WHERE u.role = 'qa'`,
          [task.projectId],
        );
    return rows.length === 1 ? rows[0].name : null;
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
