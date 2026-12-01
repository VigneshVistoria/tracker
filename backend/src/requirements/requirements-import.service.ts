import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import ExcelJS from 'exceljs';
import { createHash } from 'crypto';
import { User } from '../users/user.entity';
import { AuditLogService } from '../audit/audit-log.service';
import { ProjectTask } from '../tasks/project-task.entity';
import { sanitizeRichText } from '../common/sanitize-rich-text';
import { RequirementsService, recomputeStoryStatus } from './requirements.service';
import { REQUIREMENTS_AUDIT, canImportWorkItems } from './requirements';
import { ImportWorkItemsDto } from './dto/requirements.dto';
import {
  IMPORT_MAX_BYTES,
  ImportContext,
  ImportPlan,
  TicketKind,
  planImport,
  textToHtml,
} from './srs-import';

export interface UploadedImportFile {
  originalname: string;
  size: number;
  buffer: Buffer;
}

// An SRS whose editor is locked (signed off) takes no import.
const LOCKED_SRS = ['signed_off', 'client_signed_off'];

// Excel cell -> text: rich text, formulas (their result), hyperlinks, dates.
export function cellText(value: unknown): string {
  if (value == null) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    const v = value as any;
    if (Array.isArray(v.richText)) return v.richText.map((t: any) => t.text ?? '').join('');
    if ('result' in v) return cellText(v.result);
    if ('text' in v) return cellText(v.text);
    if ('error' in v) return '';
    return '';
  }
  return String(value);
}

export async function readWorkbook(buffer: Buffer): Promise<Array<{ name: string; rows: string[][] }>> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer as any);
  } catch {
    throw new BadRequestException('Could not read the file - it must be an Excel .xlsx workbook.');
  }
  return wb.worksheets.map((ws) => {
    const rows: string[][] = [];
    ws.eachRow({ includeEmpty: true }, (row, n) => {
      const cells: string[] = [];
      row.eachCell({ includeEmpty: true }, (c, col) => {
        cells[col - 1] = cellText(c.value);
      });
      rows[n - 1] = Array.from(cells, (c) => c ?? '');
    });
    return { name: ws.name, rows: Array.from(rows, (r) => r ?? []) };
  });
}

// Requirements work-item import - see ./srs-import.ts. Program Manager only,
// behind team_settings.requirementsImport (and requirementsTree). Preview
// writes nothing; Import re-checks everything and saves in ONE transaction.
@Injectable()
export class RequirementsImportService {
  constructor(
    private requirements: RequirementsService,
    private dataSource: DataSource,
    private auditLogService: AuditLogService,
  ) {}

  private async assertImporter(user: User, tenantId: number) {
    if (!(await this.requirements.isImportOn(tenantId))) throw new NotFoundException();
    if (!canImportWorkItems(user.role)) {
      await this.auditLogService.record({
        userId: user.id,
        userEmail: user.email,
        userRole: user.role,
        action: REQUIREMENTS_AUDIT.WORK_ITEMS_IMPORT_BLOCKED,
        tenantId,
        entityType: 'SrsImport',
        details: {},
      });
      throw new ForbiddenException('Only a Program Manager, Admin or Business Analyst can import work items.');
    }
  }

  // The upload screen: every project, every SRS, and the active modules and
  // phases.
  async options(user: User, tenantId: number) {
    await this.assertImporter(user, tenantId);
    // [CC-021b] a BA sees only the projects they are on.
    const visible = await this.requirements.visibleProjectIds(user);
    const projects = (await this.dataSource.query(`SELECT id, name, "performanceTrackingEnabled" AS "trackingOn" FROM projects WHERE "tenantId" = $1 ORDER BY name`, [tenantId])).filter(
      (p: any) => !visible || visible.includes(p.id),
    );
    const srsAll = await this.dataSource.query(
      `SELECT d.id, d.name, d.version, d.status, d."projectId", p.name AS "projectName", p."performanceTrackingEnabled" AS "trackingOn"
         FROM srs_documents d JOIN projects p ON p.id = d."projectId"
        WHERE d."tenantId" = $1 AND d."deletedAt" IS NULL ORDER BY p.name, d.name, d.version`,
      [tenantId],
    );
    const projectIds = projects.map((p: any) => p.id);
    const srs = srsAll.filter((s: any) => projectIds.includes(s.projectId));
    const modules = projectIds.length
      ? await this.dataSource.query(`SELECT id, name, "projectId" FROM modules WHERE "tenantId" = $1 AND "projectId" = ANY($2) AND "isActive" = true ORDER BY name`, [tenantId, projectIds])
      : [];
    const phases = modules.length
      ? await this.dataSource.query(`SELECT id, name, "moduleId" FROM phases WHERE "tenantId" = $1 AND "moduleId" = ANY($2) AND "isActive" = true ORDER BY name`, [tenantId, modules.map((m: any) => m.id)])
      : [];
    const last = await this.dataSource.query(
      `SELECT DISTINCT ON (i."srsId") i."srsId", i."fileName", i."importedAt", u."fullName" AS "importedBy", i.counts
         FROM srs_imports i LEFT JOIN users u ON u.id = i."importedByUserId" WHERE i."tenantId" = $1 ORDER BY i."srsId", i.id DESC`,
      [tenantId],
    );
    return {
      projects,
      srs: srs.map((s: any) => ({ ...s, locked: LOCKED_SRS.includes(s.status), lastImport: last.find((l: any) => l.srsId === s.id) || null })),
      modules,
      phases,
    };
  }

  private parseChoices(raw: string | undefined): Record<string, number> {
    if (!raw) return {};
    let v: unknown;
    try {
      v = JSON.parse(raw);
    } catch {
      throw new BadRequestException('assignees must be JSON.');
    }
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new BadRequestException('assignees must be an object of name -> user id.');
    const out: Record<string, number> = {};
    for (const [k, id] of Object.entries(v as Record<string, unknown>)) {
      if (!Number.isInteger(id) || (id as number) < 0) throw new BadRequestException(`assignees: "${k}" must map to a user id.`);
      out[k] = id as number;
    }
    return out;
  }

  private checkFile(file: UploadedImportFile | undefined) {
    if (!file || !file.buffer?.length) throw new BadRequestException('Attach the .xlsx file.');
    if (file.size > IMPORT_MAX_BYTES || file.buffer.length > IMPORT_MAX_BYTES) throw new BadRequestException('The file can be at most 5 MB.');
    // .xlsx is a zip: "PK\x03\x04".
    if (file.buffer.readUInt32BE(0) !== 0x504b0304) throw new BadRequestException('The file must be an Excel .xlsx workbook.');
  }

  // Project, SRS (existing, or a new one to create), module and phase - all
  // in this tenant; module/phase active and in the project.
  private async target(em: EntityManager, dto: ImportWorkItemsDto, tenantId: number, lock: boolean, user: User) {
    // [CC-021b] a BA only into projects they are on: anything else "not found".
    const visible = await this.requirements.visibleProjectIds(user);
    if (visible && !visible.includes(Number(dto.projectId))) throw new NotFoundException('Project not found.');
    const [project] = await em.query(`SELECT id, name, "performanceTrackingEnabled" AS "trackingOn" FROM projects WHERE id = $1 AND "tenantId" = $2`, [dto.projectId, tenantId]);
    if (!project) throw new NotFoundException('Project not found.');
    let srs: any;
    if (dto.srsId) {
      [srs] = await em.query(
        `SELECT d.id, d.name, d.version, d.status, d."projectId" FROM srs_documents d
          WHERE d.id = $1 AND d."tenantId" = $2 AND d."projectId" = $3 AND d."deletedAt" IS NULL ${lock ? 'FOR UPDATE' : ''}`,
        [dto.srsId, tenantId, project.id],
      );
      if (!srs) throw new NotFoundException(`SRS not found in ${project.name}.`);
      if (LOCKED_SRS.includes(srs.status)) throw new BadRequestException('This SRS is signed off and locked - work items cannot be imported into it.');
      srs.isNew = false;
    } else {
      const name = (dto.newSrsName || '').trim() || `${project.name} work items`;
      const [dup] = await em.query(`SELECT id FROM srs_documents WHERE "projectId" = $1 AND name = $2 AND version = '1.0'`, [project.id, name]);
      if (dup) throw new BadRequestException(`${project.name} already has an SRS called "${name}" v1.0 - choose it instead of a new one.`);
      srs = { id: null, name, version: '1.0', status: 'draft', projectId: project.id, isNew: true };
    }
    srs.projectName = project.name;
    srs.trackingOn = !!project.trackingOn;
    const [module] = await em.query(`SELECT id, name FROM modules WHERE id = $1 AND "tenantId" = $2 AND "projectId" = $3 AND "isActive" = true`, [dto.moduleId, tenantId, project.id]);
    if (!module) throw new BadRequestException(`Choose an active module of ${project.name}.`);
    const [phase] = await em.query(`SELECT id, name FROM phases WHERE id = $1 AND "tenantId" = $2 AND "moduleId" = $3 AND "isActive" = true`, [dto.phaseId, tenantId, module.id]);
    if (!phase) throw new BadRequestException(`Choose an active phase of the module ${module.name}.`);
    return { srs, module, phase };
  }

  private async context(em: EntityManager, srs: any, tenantId: number, choices: Record<string, number>): Promise<ImportContext> {
    const q = (sql: string, params: any[]) => em.query(sql, params);
    // A new SRS (not created yet) has nothing in it: -1 matches no row.
    srs = { ...srs, id: srs.id ?? -1 };
    const [users, projectUsers, keys, epics, stories, criteria, storyReqs, storyTickets, requirements, tasks, items, itemStories] = await Promise.all([
      q(`SELECT id, email, "fullName", role FROM users WHERE "tenantId" = $1 ORDER BY id`, [tenantId]),
      q(`SELECT "usersId" FROM user_projects WHERE "projectsId" = $1`, [srs.projectId]),
      q(`SELECT kind, "externalId", "entityId" FROM srs_import_keys WHERE "srsId" = $1`, [srs.id]),
      q(`SELECT id, code, name, "srsSection", "deletedAt" FROM srs_epics WHERE "srsId" = $1`, [srs.id]),
      q(`SELECT id, code, "epicId", title, "asA", "iWant", "soThat", status, "deletedAt" FROM srs_stories WHERE "srsId" = $1`, [srs.id]),
      q(`SELECT c.id, c."storyId", c.position, c.text, c.result FROM srs_criteria c JOIN srs_stories s ON s.id = c."storyId" WHERE s."srsId" = $1 AND c."deletedAt" IS NULL ORDER BY c.position`, [srs.id]),
      q(`SELECT l."storyId", l."requirementId" FROM srs_story_requirements l JOIN srs_stories s ON s.id = l."storyId" WHERE s."srsId" = $1`, [srs.id]),
      q(`SELECT t."storyId", t."taskId", t.kind FROM srs_story_tickets t JOIN srs_stories s ON s.id = t."storyId" WHERE s."srsId" = $1`, [srs.id]),
      q(`SELECT id, code FROM srs_requirements WHERE "srsId" = $1 AND "deletedAt" IS NULL`, [srs.id]),
      q(`SELECT id, title, "assigneeUserId", status FROM project_tasks WHERE "tenantId" = $1 AND "projectId" = $2 AND status <> 'Junk'`, [tenantId, srs.projectId]),
      q(`SELECT id, question, owner, baseline, status, "deletedAt" FROM srs_client_items WHERE "srsId" = $1`, [srs.id]),
      q(`SELECT l."itemId", l."storyId" FROM srs_client_item_stories l JOIN srs_client_items i ON i.id = l."itemId" WHERE i."srsId" = $1`, [srs.id]),
    ]);
    return {
      trackingOn: !!srs.trackingOn,
      users: users.map((u: any) => ({ id: u.id, email: u.email, fullName: u.fullName, role: u.role })),
      projectUserIds: projectUsers.map((r: any) => Number(r.usersId)),
      keys,
      epics: epics.map((e: any) => ({ id: e.id, code: e.code, name: e.name, srsSection: e.srsSection, deleted: !!e.deletedAt })),
      stories: stories.map((s: any) => ({
        id: s.id,
        code: s.code,
        epicId: s.epicId,
        title: s.title,
        asA: s.asA,
        iWant: s.iWant,
        soThat: s.soThat,
        status: s.status,
        deleted: !!s.deletedAt,
        criteria: criteria.filter((c: any) => c.storyId === s.id),
        requirementIds: storyReqs.filter((l: any) => l.storyId === s.id).map((l: any) => l.requirementId),
        tickets: storyTickets.filter((t: any) => t.storyId === s.id).map((t: any) => ({ taskId: t.taskId, kind: t.kind })),
      })),
      requirements,
      tasks: tasks.map((t: any) => ({ id: t.id, title: t.title, assigneeUserId: t.assigneeUserId, status: t.status })),
      clientItems: items.map((i: any) => ({
        id: i.id,
        question: i.question,
        owner: i.owner,
        baseline: i.baseline,
        status: i.status,
        deleted: !!i.deletedAt,
        storyIds: itemStories.filter((l: any) => l.itemId === i.id).map((l: any) => l.storyId),
      })),
      assigneeChoices: choices,
    };
  }

  private async plan(em: EntityManager, dto: ImportWorkItemsDto, file: UploadedImportFile | undefined, tenantId: number, lock: boolean, user: User) {
    this.checkFile(file);
    const choices = this.parseChoices(dto.assignees);
    const t = await this.target(em, dto, tenantId, lock, user);
    const sheets = await readWorkbook(file!.buffer);
    const ctx = await this.context(em, t.srs, tenantId, choices);
    return { ...t, plan: planImport(sheets, ctx), ctx };
  }

  // What the preview screen shows: the tree, counts, issues, unknown
  // assignees, the people to pick from.
  private view(t: { srs: any; module: any; phase: any; plan: ImportPlan; ctx: ImportContext }, fileName: string) {
    const { plan } = t;
    const tasksOf = (storyExt: string) => plan.tasks.filter((x) => x.parentExtId.toLowerCase() === storyExt.toLowerCase());
    const decisionsOf = (storyExt: string) => plan.decisions.filter((d) => d.storyExtId.toLowerCase() === storyExt.toLowerCase());
    const storyView = (s: (typeof plan.stories)[number]) => ({
      row: s.row,
      id: s.extId,
      code: s.code,
      title: s.title,
      action: s.action,
      criteria: s.criteria.length,
      criteriaChanged: s.criteria.filter((c) => c.action !== 'unchanged').length,
      requirementLinks: s.addRequirementIds.length,
      existingTaskLinks: s.addTickets.map((x) => ({ trk: `TRK-${x.taskId}`, kind: x.kind })),
      decisions: decisionsOf(s.extId).map((d) => ({ row: d.row, id: d.extId, question: d.question, action: d.action, close: d.close })),
      tasks: tasksOf(s.extId).map((x) => ({
        row: x.row,
        id: x.extId,
        title: x.title,
        action: x.action,
        trk: x.existingTaskId ? `TRK-${x.existingTaskId}` : null,
        kind: x.kind,
        assignee: x.assigneeName,
        priority: x.priority,
        estimatedHours: x.estimatedHours,
      })),
    });
    const inFileStories = plan.stories.filter((s) => s.row > 0);
    const epicExts = new Set(plan.epics.map((e) => e.extId.toLowerCase()));
    return {
      fileName,
      srs: { id: t.srs.id, isNew: !!t.srs.isNew, name: t.srs.name, version: t.srs.version, projectId: t.srs.projectId, projectName: t.srs.projectName, trackingOn: !!t.srs.trackingOn },
      module: t.module,
      phase: t.phase,
      counts: plan.counts,
      canImport: plan.counts.errors === 0,
      issues: plan.issues,
      unknownAssignees: plan.unknownAssignees,
      people: t.ctx.users
        .filter((u) => ['developer', 'qa', 'designer', 'devops', 'program_manager'].includes(u.role))
        .map((u) => ({ id: u.id, name: u.fullName || u.email, email: u.email, role: u.role, onProject: t.ctx.projectUserIds.includes(u.id) })),
      tree: plan.epics.map((e) => ({
        row: e.row,
        id: e.extId,
        code: e.code,
        name: e.name,
        srsSection: e.srsSection,
        action: e.action,
        stories: inFileStories.filter((s) => s.parentExtId.toLowerCase() === e.extId.toLowerCase()).map(storyView),
      })),
      // Stories whose epic came from an earlier upload (not in this file).
      otherStories: inFileStories.filter((s) => !epicExts.has(s.parentExtId.toLowerCase())).map(storyView),
      // Tasks under a story from an earlier upload.
      otherTasks: plan.tasks
        .filter((x) => !inFileStories.some((s) => s.extId.toLowerCase() === x.parentExtId.toLowerCase()))
        .map((x) => ({ row: x.row, id: x.extId, parentId: x.parentExtId, title: x.title, action: x.action, kind: x.kind, assignee: x.assigneeName })),
    };
  }

  async preview(dto: ImportWorkItemsDto, file: UploadedImportFile | undefined, user: User, tenantId: number) {
    await this.assertImporter(user, tenantId);
    const t = await this.plan(this.dataSource.manager, dto, file, tenantId, false, user);
    return this.view(t, file!.originalname);
  }

  async run(dto: ImportWorkItemsDto, file: UploadedImportFile | undefined, user: User, tenantId: number) {
    await this.assertImporter(user, tenantId);
    const fileHash = file?.buffer ? createHash('sha256').update(file.buffer).digest('hex') : '';
    return this.dataSource.transaction(async (em) => {
      // The SRS row is locked for the whole import: two imports into the
      // same SRS run one after the other, each seeing the other's keys.
      const t = await this.plan(em, dto, file, tenantId, true, user);
      const { plan, srs, module, phase } = t;
      if (plan.counts.errors > 0) {
        throw new BadRequestException({ message: `The file has ${plan.counts.errors} error${plan.counts.errors === 1 ? '' : 's'} - nothing was imported. Run the preview and fix them first.`, preview: this.view(t, file!.originalname) });
      }
      const now = new Date();
      if (srs.isNew) {
        // Same table and shape as the Lien SRS: draft, v1.0, no reviewers yet.
        [{ id: srs.id }] = await em.query(
          `INSERT INTO srs_documents ("tenantId", "projectId", name, version, status, "createdByUserId") VALUES ($1, $2, $3, '1.0', 'draft', $4) RETURNING id`,
          [tenantId, srs.projectId, srs.name, user.id],
        );
      }
      const [imp] = await em.query(
        `INSERT INTO srs_imports ("tenantId", "srsId", "projectId", "fileName", "fileHash", "moduleId", "phaseId", counts, "warningCount", "importedByUserId")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
        [tenantId, srs.id, srs.projectId, file!.originalname.slice(0, 255), fileHash, module.id, phase.id, JSON.stringify(plan.counts), plan.counts.warnings, user.id],
      );
      const importId: number = imp.id;
      const saveKey = (kind: string, externalId: string, entityId: number) =>
        em.query(
          `INSERT INTO srs_import_keys ("tenantId", "srsId", kind, "externalId", "entityId", "firstImportId", "lastImportId") VALUES ($1, $2, $3, $4, $5, $6, $6)
           ON CONFLICT ("srsId", kind, "externalId") DO UPDATE SET "entityId" = EXCLUDED."entityId", "lastImportId" = EXCLUDED."lastImportId"`,
          [tenantId, srs.id, kind, externalId, entityId, importId],
        );

      // ---- epics ----
      const epicIdByExt = new Map<string, number>();
      for (const k of t.ctx.keys.filter((x) => x.kind === 'epic')) epicIdByExt.set(k.externalId.toLowerCase(), k.entityId);
      let [{ max: epicSort }] = await em.query(`SELECT COALESCE(max("sortOrder"), 0)::int AS max FROM srs_epics WHERE "srsId" = $1`, [srs.id]);
      for (const e of plan.epics) {
        let id = e.existingId;
        if (e.action === 'create') {
          [{ id }] = await em.query(
            `INSERT INTO srs_epics ("tenantId", "srsId", code, name, "srsSection", "sortOrder") VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
            [tenantId, srs.id, e.code, e.name, e.srsSection, ++epicSort],
          );
        } else if (e.action === 'update') {
          await em.query(`UPDATE srs_epics SET name = $2, "srsSection" = $3, "updatedAt" = now() WHERE id = $1`, [id, e.name, e.srsSection]);
        }
        epicIdByExt.set(e.extId.toLowerCase(), id!);
        await saveKey('epic', e.extId, id!);
      }

      // ---- stories + criteria + requirement / existing-task links ----
      const storyIdByExt = new Map<string, number>();
      for (const k of t.ctx.keys.filter((x) => x.kind === 'story')) storyIdByExt.set(k.externalId.toLowerCase(), k.entityId);
      const touchedStories = new Set<number>();
      let [{ max: storySort }] = await em.query(`SELECT COALESCE(max("sortOrder"), 0)::int AS max FROM srs_stories WHERE "srsId" = $1`, [srs.id]);
      const link = async (storyId: number, taskId: number, kind: TicketKind) => {
        const rows = await em.query(
          `INSERT INTO srs_story_tickets ("tenantId", "storyId", "taskId", kind, "linkedByUserId") VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT ("storyId", "taskId", kind) DO NOTHING RETURNING id`,
          [tenantId, storyId, taskId, kind, user.id],
        );
        if (rows.length) touchedStories.add(storyId);
      };
      for (const s of plan.stories) {
        let id = s.existingId;
        if (s.row > 0) {
          const epicId = epicIdByExt.get(s.parentExtId.toLowerCase());
          if (s.action === 'create') {
            [{ id }] = await em.query(
              `INSERT INTO srs_stories ("tenantId", "srsId", "epicId", code, title, "asA", "iWant", "soThat", status, "sortOrder", "createdByUserId")
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'draft', $9, $10) RETURNING id`,
              [tenantId, srs.id, epicId, s.code, s.title, s.asA, s.iWant, s.soThat, ++storySort, user.id],
            );
          } else if (s.action === 'update') {
            await em.query(`UPDATE srs_stories SET "epicId" = $2, title = $3, "asA" = $4, "iWant" = $5, "soThat" = $6, "updatedAt" = now() WHERE id = $1`, [id, epicId, s.title, s.asA, s.iWant, s.soThat]);
          }
          for (const c of s.criteria) {
            if (c.action === 'create') {
              await em.query(`INSERT INTO srs_criteria ("tenantId", "storyId", position, text) VALUES ($1, $2, $3, $4)`, [tenantId, id, c.position, c.text]);
              touchedStories.add(id!);
            } else if (c.action === 'update') {
              // Same rule as editing a tested criterion: back to Not run
              // (srs_criterion_results keeps the history).
              await em.query(
                `UPDATE srs_criteria SET text = $2, result = 'not_run', "resultNote" = NULL, "resultByUserId" = NULL, "resultAt" = NULL, "resultBeforeApproval" = false, "updatedAt" = now() WHERE id = $1`,
                [c.existingId, c.text],
              );
              touchedStories.add(id!);
            }
          }
          storyIdByExt.set(s.extId.toLowerCase(), id!);
          await saveKey('story', s.extId, id!);
        }
        for (const reqId of s.addRequirementIds) {
          await em.query(`INSERT INTO srs_story_requirements ("storyId", "requirementId") VALUES ($1, $2) ON CONFLICT DO NOTHING`, [id, reqId]);
        }
        for (const x of s.addTickets) await link(id!, x.taskId, x.kind);
      }

      // ---- Tracker tasks (Level 3) ----
      const createdTaskIds: number[] = [];
      for (const x of plan.tasks) {
        const storyId = storyIdByExt.get(x.parentExtId.toLowerCase())!;
        let taskId = x.existingTaskId;
        if (x.action === 'create') {
          const task = em.getRepository(ProjectTask).create({
            tenantId,
            projectId: srs.projectId,
            projectName: srs.projectName,
            moduleId: module.id,
            moduleName: module.name,
            phaseId: phase.id,
            phaseName: phase.name,
            title: x.title,
            description: sanitizeRichText(textToHtml(x.description)),
            assigneeUserId: x.assigneeUserId as any,
            assigneeEmail: (x.assigneeUserId ? t.ctx.users.find((u) => u.id === x.assigneeUserId)!.email : null) as any,
            estimatedHours: x.estimatedHours as any,
            dueDate: null as any,
            status: 'Development',
            // Same rule as Create Task / bulk import: a QA assignee always
            // goes through Peer Review.
            peerReviewEnabled: x.assigneeRole === 'qa',
            priority: x.priority,
            taskType: x.taskType,
            requirementId: x.requirementId,
            clientImpact: null,
            createdByUserId: user.id,
            createdByEmail: user.email,
          });
          taskId = (await em.getRepository(ProjectTask).save(task)).id;
          createdTaskIds.push(taskId);
        }
        await saveKey('task', x.extId, taskId!);
        if (x.action !== 'unchanged') await link(storyId, taskId!, x.kind);
      }

      // ---- open decisions -> client items ----
      let [{ max: itemNo }] = await em.query(`SELECT COALESCE(max(number), 0)::int AS max FROM srs_client_items WHERE "srsId" = $1`, [srs.id]);
      for (const d of plan.decisions) {
        const storyId = storyIdByExt.get(d.storyExtId.toLowerCase())!;
        let id = d.existingId;
        if (d.action === 'create') {
          [{ id }] = await em.query(
            `INSERT INTO srs_client_items ("tenantId", "srsId", number, question, baseline, owner, status, resolution, "closedByUserId", "closedAt", "createdByUserId")
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
            [tenantId, srs.id, ++itemNo, d.question, d.baseline, d.owner, d.close ? 'closed' : 'open', d.close ? d.resolution : null, d.close ? user.id : null, d.close ? now : null, user.id],
          );
        } else if (d.action === 'update') {
          await em.query(
            `UPDATE srs_client_items SET question = $2, baseline = $3, owner = $4, status = $5, resolution = $6, "closedByUserId" = $7, "closedAt" = $8, "updatedAt" = now() WHERE id = $1 AND status = 'open'`,
            [id, d.question, d.baseline, d.owner, d.close ? 'closed' : 'open', d.close ? d.resolution : null, d.close ? user.id : null, d.close ? now : null],
          );
        }
        await em.query(`INSERT INTO srs_client_item_stories ("itemId", "storyId") VALUES ($1, $2) ON CONFLICT DO NOTHING`, [id, storyId]);
        await saveKey('decision', d.extId, id!);
      }

      for (const storyId of touchedStories) await recomputeStoryStatus(em, storyId);

      await this.auditLogService.recordWithin(em, {
        userId: user.id,
        userEmail: user.email,
        userRole: user.role,
        action: REQUIREMENTS_AUDIT.WORK_ITEMS_IMPORTED,
        tenantId,
        entityType: 'SrsImport',
        entityId: importId,
        details: {
          srsId: srs.id,
          srsCreated: !!srs.isNew,
          projectId: srs.projectId,
          fileName: file!.originalname,
          fileHash,
          moduleId: module.id,
          phaseId: phase.id,
          counts: plan.counts,
          createdTaskIds,
        },
      });
      return { importId, counts: plan.counts, createdTaskIds, srsId: srs.id };
    });
  }
}
