import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { User } from '../users/user.entity';
import { TeamSettings } from '../team-settings/team-settings.entity';
import { AuditLogService } from '../audit/audit-log.service';
import { effectiveDueDate } from '../tasks/pm-review';
import { RequirementsService } from './requirements.service';
import { CriterionResult, REQUIREMENTS_SETTINGS_ROLES, canViewRequirements, resolveRequirementsTree } from './requirements';
import { RESULT_TEXT, STORY_VIEW_AUDIT_SETTINGS, isDeveloperRole, resolveStoryViewProjectIds, storyProgress, storySentence } from './story-view';

// [CC-022] Read-only story view - see ./story-view.ts.
@Injectable()
export class RequirementsStoryViewService {
  constructor(
    @InjectRepository(TeamSettings) private teamSettingsRepository: Repository<TeamSettings>,
    private requirements: RequirementsService,
    private dataSource: DataSource,
    private auditLogService: AuditLogService,
  ) {}

  private async switches(tenantId: number) {
    const row = await this.teamSettingsRepository.findOne({ where: { tenantId } });
    const tree = resolveRequirementsTree(row?.requirementsTree);
    return { tree, projectIds: tree ? resolveStoryViewProjectIds(row?.devStoryViewProjectIds) : [] };
  }

  // The project ids this user may see stories of (switch on, and for a
  // Requirements viewer their scope), or null = none; developers are
  // checked per story (their own tasks).
  private async scope(user: User, tenantId: number): Promise<{ projectIds: number[]; viewer: boolean; dev: boolean } | null> {
    const { projectIds } = await this.switches(tenantId);
    if (!projectIds.length) return null;
    if (canViewRequirements(user.role)) {
      const visible = await this.requirements.visibleProjectIds(user);
      return { projectIds: visible ? projectIds.filter((id) => visible.includes(id)) : projectIds, viewer: true, dev: false };
    }
    if (isDeveloperRole(user.role)) return { projectIds, viewer: false, dev: true };
    return null;
  }

  async me(user: User, tenantId: number) {
    const s = await this.scope(user, tenantId);
    return { on: !!s && s.projectIds.length > 0, myStories: !!s && s.dev };
  }

  // Story ids this user may open: a viewer any story of their projects; a
  // developer only stories linked to a task assigned to them (not Junk).
  private async allowedStory(storyId: number, user: User, tenantId: number): Promise<boolean> {
    const s = await this.scope(user, tenantId);
    if (!s || !s.projectIds.length) return false;
    const [row] = await this.dataSource.query(
      `SELECT d."projectId" FROM srs_stories s JOIN srs_documents d ON d.id = s."srsId"
        WHERE s.id = $1 AND s."tenantId" = $2 AND s."deletedAt" IS NULL AND d."deletedAt" IS NULL`,
      [storyId, tenantId],
    );
    if (!row || !s.projectIds.includes(Number(row.projectId))) return false;
    if (s.viewer) return true;
    const [mine] = await this.dataSource.query(
      `SELECT 1 FROM srs_story_tickets t JOIN project_tasks p ON p.id = t."taskId"
        WHERE t."storyId" = $1 AND p."assigneeUserId" = $2 AND p."tenantId" = $3 AND p.status <> 'Junk' LIMIT 1`,
      [storyId, user.id, tenantId],
    );
    return !!mine;
  }

  async story(storyId: number, user: User, tenantId: number) {
    // Not allowed = "not found", like the rest of Requirements.
    if (!(await this.allowedStory(storyId, user, tenantId))) throw new NotFoundException('Story not found.');
    return this.detail(storyId, user, tenantId);
  }

  // Task page card: the stories behind this task. Empty when the switch is
  // off or the user may not see them (the card just does not show).
  async forTask(taskId: number, user: User, tenantId: number) {
    const s = await this.scope(user, tenantId);
    if (!s || !s.projectIds.length) return { stories: [] };
    const [task] = await this.dataSource.query(`SELECT id, "projectId", "assigneeUserId", status FROM project_tasks WHERE id = $1 AND "tenantId" = $2`, [taskId, tenantId]);
    if (!task || !s.projectIds.includes(Number(task.projectId))) return { stories: [] };
    if (s.dev && (task.assigneeUserId !== user.id || task.status === 'Junk')) return { stories: [] };
    const rows: Array<{ storyId: number }> = await this.dataSource.query(
      `SELECT DISTINCT t."storyId" FROM srs_story_tickets t JOIN srs_stories st ON st.id = t."storyId" AND st."deletedAt" IS NULL
         JOIN srs_documents d ON d.id = st."srsId" AND d."deletedAt" IS NULL
        WHERE t."taskId" = $1 AND t."tenantId" = $2 ORDER BY t."storyId"`,
      [taskId, tenantId],
    );
    const stories = [];
    for (const r of rows) stories.push(await this.detail(r.storyId, user, tenantId, taskId));
    return { stories };
  }

  // My stories: the stories behind my open tasks, with progress.
  async mine(user: User, tenantId: number) {
    const s = await this.scope(user, tenantId);
    if (!s || !s.dev || !s.projectIds.length) return { on: !!s && s.projectIds.length > 0, stories: [] };
    const rows: any[] = await this.dataSource.query(
      `SELECT st.id, st.code, st.title, st.status, e.code AS "epicCode", e.name AS "epicName", d."projectId", pr.name AS "projectName",
              json_agg(json_build_object('id', p.id, 'title', p.title, 'status', p.status, 'kind', t.kind) ORDER BY p.id) AS "myTasks"
         FROM srs_story_tickets t
         JOIN project_tasks p ON p.id = t."taskId" AND p."assigneeUserId" = $2 AND p.status <> 'Junk'
         JOIN srs_stories st ON st.id = t."storyId" AND st."deletedAt" IS NULL
         JOIN srs_epics e ON e.id = st."epicId"
         JOIN srs_documents d ON d.id = st."srsId" AND d."deletedAt" IS NULL
         JOIN projects pr ON pr.id = d."projectId"
        WHERE t."tenantId" = $1 AND d."projectId" = ANY($3)
        GROUP BY st.id, e.id, d.id, pr.id
        ORDER BY pr.name, e."sortOrder", st."sortOrder", st.id`,
      [tenantId, user.id, s.projectIds],
    );
    const ids = rows.map((r) => r.id);
    const crit: Array<{ storyId: number; result: CriterionResult }> = ids.length
      ? await this.dataSource.query(`SELECT "storyId", result FROM srs_criteria WHERE "storyId" = ANY($1) AND "deletedAt" IS NULL`, [ids])
      : [];
    return {
      on: true,
      stories: rows.map((r) => ({
        id: r.id,
        code: r.code,
        title: r.title,
        status: r.status,
        epic: { code: r.epicCode, name: r.epicName },
        projectName: r.projectName,
        // A task linked as both Dev and QA work shows once.
        myTasks: (r.myTasks as any[]).filter((x, i, all) => all.findIndex((y) => y.id === x.id) === i).map((x) => ({ id: x.id, title: x.title, status: x.status })),
        progress: storyProgress(crit.filter((c) => c.storyId === r.id).map((c) => c.result)),
      })),
    };
  }

  private async detail(storyId: number, user: User, tenantId: number, fromTaskId?: number) {
    const q = (sql: string, params: any[]) => this.dataSource.query(sql, params);
    const [story] = await q(
      `SELECT s.id, s.code, s.title, s."asA", s."iWant", s."soThat", s.status, s."createdByUserId",
              e.code AS "epicCode", e.name AS "epicName", d.name AS "srsName", d.version AS "srsVersion", pr.name AS "projectName",
              u."fullName" AS "authorName", u.email AS "authorEmail", u.role AS "authorRole"
         FROM srs_stories s JOIN srs_epics e ON e.id = s."epicId" JOIN srs_documents d ON d.id = s."srsId" JOIN projects pr ON pr.id = d."projectId"
         LEFT JOIN users u ON u.id = s."createdByUserId"
        WHERE s.id = $1`,
      [storyId],
    );
    const [criteria, requirements, tasks, questions] = await Promise.all([
      q(`SELECT position, text, result, "resultNote", "resultAt" FROM srs_criteria WHERE "storyId" = $1 AND "deletedAt" IS NULL ORDER BY position, id`, [storyId]),
      q(
        `SELECT r.code, r.text FROM srs_story_requirements l JOIN srs_requirements r ON r.id = l."requirementId" AND r."deletedAt" IS NULL
          WHERE l."storyId" = $1 ORDER BY r.prefix, r.seq`,
        [storyId],
      ),
      q(
        `SELECT p.id, p.title, p.status, p."dueDate"::text AS "dueDate", p."pmWaitWorkingDays", p."assigneeUserId", u."fullName" AS "assigneeName", u.email AS "assigneeEmail",
                array_agg(DISTINCT t.kind) AS kinds
           FROM srs_story_tickets t JOIN project_tasks p ON p.id = t."taskId" AND p.status <> 'Junk'
           LEFT JOIN users u ON u.id = p."assigneeUserId"
          WHERE t."storyId" = $1
          GROUP BY p.id, u."fullName", u.email ORDER BY p.id`,
        [storyId],
      ),
      q(
        `SELECT i.number, i.question FROM srs_client_items i JOIN srs_client_item_stories l ON l."itemId" = i.id
          WHERE l."storyId" = $1 AND i.status = 'open' AND i."deletedAt" IS NULL ORDER BY i.number`,
        [storyId],
      ),
    ]);
    const results = criteria.map((c: any) => c.result as CriterionResult);
    return {
      id: story.id,
      code: story.code,
      title: story.title,
      status: story.status,
      sentence: storySentence(story),
      asA: story.asA,
      iWant: story.iWant,
      soThat: story.soThat,
      epic: { code: story.epicCode, name: story.epicName },
      srs: { name: story.srsName, version: story.srsVersion },
      projectName: story.projectName,
      // The BA owner: the story's author when they are a Business Analyst.
      baOwner: story.authorRole === 'ba' ? story.authorName || story.authorEmail : null,
      progress: storyProgress(results),
      criteria: criteria.map((c: any) => ({
        position: c.position,
        text: c.text,
        result: c.result,
        resultText: RESULT_TEXT[c.result as CriterionResult] ?? c.result,
        // The QA reason, for a Fail only.
        reason: c.result === 'fail' ? c.resultNote : null,
      })),
      requirements: requirements.map((r: any) => ({ code: r.code, text: r.text })),
      tasks: tasks.map((t: any) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        work: (t.kinds as string[]).includes('qa') && !(t.kinds as string[]).includes('dev') ? 'QA' : 'Development',
        assigneeName: t.assigneeName || t.assigneeEmail || null,
        dueDate: effectiveDueDate({ dueDate: t.dueDate, pmWaitWorkingDays: t.pmWaitWorkingDays }),
        mine: t.assigneeUserId === user.id,
        current: fromTaskId === t.id,
      })),
      openQuestions: questions.map((x: any) => ({ number: x.number, question: x.question })),
    };
  }

  // ---- settings (Admin / PM) ----

  private assertSettings(user: User) {
    if (!REQUIREMENTS_SETTINGS_ROLES.includes(user.role)) throw new ForbiddenException('Only Admin or Program Manager can change this setting.');
  }

  async settings(user: User, tenantId: number) {
    this.assertSettings(user);
    const row = await this.teamSettingsRepository.findOne({ where: { tenantId } });
    const projects = await this.dataSource.query(`SELECT id, name FROM projects WHERE "tenantId" = $1 ORDER BY name`, [tenantId]);
    return { projectIds: resolveStoryViewProjectIds(row?.devStoryViewProjectIds), projects };
  }

  async saveSettings(projectIds: number[], user: User, tenantId: number) {
    this.assertSettings(user);
    const valid: number[] = (await this.dataSource.query(`SELECT id FROM projects WHERE "tenantId" = $1 AND id = ANY($2)`, [tenantId, projectIds])).map((r: any) => r.id);
    const after = resolveStoryViewProjectIds(valid);
    const before = (await this.settings(user, tenantId)).projectIds;
    const existing = await this.teamSettingsRepository.findOne({ where: { tenantId } });
    if (existing) await this.teamSettingsRepository.update({ tenantId }, { devStoryViewProjectIds: after, updatedByUserId: user.id });
    else await this.teamSettingsRepository.save(this.teamSettingsRepository.create({ tenantId, devStoryViewProjectIds: after, updatedByUserId: user.id }));
    await this.auditLogService.record({
      userId: user.id,
      userEmail: user.email,
      userRole: user.role,
      action: STORY_VIEW_AUDIT_SETTINGS,
      tenantId,
      entityType: 'TeamSettings',
      entityId: tenantId,
      details: { before: { devStoryViewProjectIds: before }, after: { devStoryViewProjectIds: after } },
    });
    return this.settings(user, tenantId);
  }
}
