import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { User } from '../users/user.entity';
import { AuditLogService } from '../audit/audit-log.service';
import { SrsDocument } from './entities/srs-document.entity';
import { SrsHistoryAction, SrsHistoryEntity } from './entities/srs-edit-history.entity';
import { CriterionResult, SrsStatus, canApprove, canLinkTickets, canWrite } from './requirements';
import {
  REQUIREMENTS_EDITOR_AUDIT,
  UNLOCK_REASON_MIN,
  canComment,
  canEditSrs,
  canSignOffSrs,
  canSubmitForReview,
  canUnlockSrs,
  commentProblem,
  isLocked,
  isReviewer,
  nextRequirementCode,
  normalisePrefix,
  outlineProblem,
  plainText,
  requirementCoverage,
  sanitizeSrsHtml,
  sectionCoverage,
  shouldWriteHistory,
  unlockProblem,
} from './srs-editor';
import { RequirementsService } from './requirements.service';
import {
  CreateBlockDto,
  CreateCommentDto,
  CreateSectionDto,
  MoveBlockDto,
  ResolveCommentDto,
  SaveOutlineDto,
  UnlockSrsDto,
  UpdateRequirementDto,
  UpdateSectionDto,
  UpdateTextBlockDto,
} from './dto/requirements.dto';

// Raw query rows.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;

// Requirements traceability Stage 3 - the SRS editor. Rules in
// ./srs-editor.ts. Every write re-reads the SRS status inside its
// transaction (FOR SHARE for edits, FOR UPDATE for status changes and new
// requirement IDs), so nothing can change the text of a signed-off SRS.
// Autosaved edits go to srs_edit_history (coalesced); structure and status
// changes also go to the audit log.
@Injectable()
export class RequirementsEditorService {
  constructor(
    private requirements: RequirementsService,
    private dataSource: DataSource,
    private auditLogService: AuditLogService,
  ) {}

  // ---- helpers ----

  private audit(em: EntityManager, user: User, tenantId: number, action: string, entityType: string, entityId: number, details: Record<string, unknown>) {
    return this.auditLogService.recordWithin(em, { userId: user.id, userEmail: user.email, userRole: user.role, action, tenantId, entityType, entityId, details });
  }

  private history(em: EntityManager, srs: { id: number; tenantId: number }, userId: number | null, entityType: SrsHistoryEntity, entityId: number | null, action: SrsHistoryAction, before: unknown, after: unknown, reason: string | null = null) {
    return em.query(
      `INSERT INTO srs_edit_history ("tenantId", "srsId", "entityType", "entityId", action, before, after, reason, "userId") VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [srs.tenantId, srs.id, entityType, entityId, action, before == null ? null : JSON.stringify(before), after == null ? null : JSON.stringify(after), reason, userId],
    );
  }

  // Autosave edits: at most one row per item, person and 10 minutes.
  private async historyEdit(em: EntityManager, srs: { id: number; tenantId: number }, userId: number, entityType: SrsHistoryEntity, entityId: number, before: unknown, after: unknown) {
    const [last] = await em.query(
      `SELECT "userId", action, EXTRACT(EPOCH FROM (now() - "createdAt")) * 1000 AS "ageMs" FROM srs_edit_history
        WHERE "entityType" = $1 AND "entityId" = $2 ORDER BY id DESC LIMIT 1`,
      [entityType, entityId],
    );
    if (shouldWriteHistory(last, userId)) await this.history(em, srs, userId, entityType, entityId, 'updated', before, after);
  }

  // TypeORM gives UPDATE ... RETURNING back as [rows, affected].
  private async updateReturning(em: EntityManager, sql: string, params: unknown[]): Promise<Row> {
    const res = await em.query(sql, params);
    return (Array.isArray(res[0]) ? res[0] : res)[0];
  }

  private async viewSrs(srsId: number, user: User, tenantId: number): Promise<SrsDocument> {
    await this.requirements.assertViewer(user, tenantId);
    return this.requirements.loadVisibleSrs(srsId, user, tenantId);
  }

  private lockedMessage(status: SrsStatus) {
    return status === 'client_signed_off'
      ? 'The client has signed off this SRS, so it is locked. Changes go into a new version.'
      : 'This SRS is signed off and locked. A Program Manager or Admin can unlock it.';
  }

  // Writer + visible + not locked, re-checked under a row lock inside the
  // transaction. FOR SHARE lets edits run side by side but waits for (and
  // blocks) a sign-off.
  private async srsForEdit(em: EntityManager, srsId: number, user: User, tenantId: number, lock: 'share' | 'update' = 'share'): Promise<{ id: number; tenantId: number; status: SrsStatus }> {
    await this.viewSrs(srsId, user, tenantId);
    if (!canWrite(user.role)) throw new ForbiddenException('Only BA, Program Manager or Admin can edit the SRS.');
    const [row] = await em.query(`SELECT id, "tenantId", status FROM srs_documents WHERE id = $1 AND "deletedAt" IS NULL FOR ${lock === 'share' ? 'SHARE' : 'UPDATE'}`, [srsId]);
    if (!row) throw new NotFoundException('SRS not found.');
    if (isLocked(row.status)) throw new ConflictException(this.lockedMessage(row.status));
    return row;
  }

  private async liveSection(em: EntityManager, sectionId: number, tenantId: number): Promise<Row> {
    const [s] = await em.query(`SELECT * FROM srs_sections WHERE id = $1 AND "tenantId" = $2 AND "deletedAt" IS NULL`, [sectionId, tenantId]);
    if (!s) throw new NotFoundException('Section not found.');
    return s;
  }

  private async liveBlock(em: EntityManager, blockId: number, tenantId: number, forUpdate = false): Promise<Row> {
    const [b] = await em.query(`SELECT * FROM srs_blocks WHERE id = $1 AND "tenantId" = $2 AND "deletedAt" IS NULL${forUpdate ? ' FOR UPDATE' : ''}`, [blockId, tenantId]);
    if (!b) throw new NotFoundException('Block not found.');
    return b;
  }

  private async userName(em: EntityManager, id: number | null): Promise<string | null> {
    if (!id) return null;
    const [u] = await em.query(`SELECT "fullName", email FROM users WHERE id = $1`, [id]);
    return u ? u.fullName || u.email : null;
  }

  // 409 with the current copy, for "Reload theirs / Keep mine".
  private async conflict(em: EntityManager, current: Row, updatedByUserId: number | null) {
    throw new ConflictException({
      statusCode: 409,
      message: 'Someone else saved this first.',
      conflict: true,
      current: { ...current, updatedBy: await this.userName(em, updatedByUserId) },
    });
  }

  // Puts `id` after `afterId` (first when null) in an ordered id list.
  private placeAfter(ids: number[], id: number, afterId: number | null | undefined): number[] {
    const rest = ids.filter((x) => x !== id);
    if (afterId == null) return [id, ...rest];
    const at = rest.indexOf(afterId);
    if (at < 0) throw new BadRequestException('The block to place it after is not in that section.');
    return [...rest.slice(0, at + 1), id, ...rest.slice(at + 1)];
  }

  private async renumberBlocks(em: EntityManager, ids: number[]) {
    for (let i = 0; i < ids.length; i++) await em.query(`UPDATE srs_blocks SET "sortOrder" = $1 WHERE id = $2 AND "sortOrder" <> $1`, [i + 1, ids[i]]);
  }

  private async sectionBlockIds(em: EntityManager, sectionId: number): Promise<number[]> {
    return (await em.query(`SELECT id FROM srs_blocks WHERE "sectionId" = $1 AND "deletedAt" IS NULL ORDER BY "sortOrder", id`, [sectionId])).map((r: Row) => Number(r.id));
  }

  // ---- the editor page ----

  async editor(srsId: number, user: User, tenantId: number) {
    const srs = await this.viewSrs(srsId, user, tenantId);
    const q = (sql: string, params: unknown[]) => this.dataSource.query(sql, params);
    const [project, sections, blocks, comments, epics, people] = await Promise.all([
      q(`SELECT name FROM projects WHERE id = $1`, [srs.projectId]),
      q(`SELECT id, "parentId", number, title, prefix, "sortOrder", version FROM srs_sections WHERE "srsId" = $1 AND "deletedAt" IS NULL ORDER BY "sortOrder", id`, [srs.id]),
      q(
        `SELECT b.id, b."sectionId", b.kind, b.html, b."sortOrder", b.version, b."updatedAt",
                r.id AS "rId", r.code, r.text, r.priority, r.version AS "rVersion", r."updatedAt" AS "rUpdatedAt"
           FROM srs_blocks b LEFT JOIN srs_requirements r ON r.id = b."requirementId"
          WHERE b."srsId" = $1 AND b."deletedAt" IS NULL ORDER BY b."sortOrder", b.id`,
        [srs.id],
      ),
      q(
        `SELECT c.id, c."sectionId", c."requirementId", c."parentId", c.body, c."authorUserId", c."createdAt", c."resolvedAt",
                a."fullName" AS "authorName", a.email AS "authorEmail", rb."fullName" AS "resolvedByName"
           FROM srs_comments c LEFT JOIN users a ON a.id = c."authorUserId" LEFT JOIN users rb ON rb.id = c."resolvedByUserId"
          WHERE c."srsId" = $1 AND c."deletedAt" IS NULL ORDER BY c."createdAt", c.id`,
        [srs.id],
      ),
      q(`SELECT id, code, name, "srsSection" FROM srs_epics WHERE "srsId" = $1 AND "deletedAt" IS NULL ORDER BY "sortOrder", id`, [srs.id]),
      q(`SELECT id, "fullName", email FROM users WHERE id = ANY($1) AND "tenantId" = $2`, [[...(srs.reviewerUserIds || []), srs.signedOffByUserId, srs.submittedByUserId].filter(Boolean), tenantId]),
    ]);
    const reqIds = blocks.filter((b: Row) => b.rId).map((b: Row) => Number(b.rId));
    const links: Row[] = reqIds.length
      ? await q(
          `SELECT l."requirementId", s.id, s.code, s.title, s.status,
                  COALESCE((SELECT array_agg(c.result ORDER BY c.position) FROM srs_criteria c WHERE c."storyId" = s.id AND c."deletedAt" IS NULL), '{}') AS results,
                  (SELECT count(*)::int FROM srs_story_tickets t WHERE t."storyId" = s.id) AS tickets
             FROM srs_story_requirements l JOIN srs_stories s ON s.id = l."storyId" AND s."deletedAt" IS NULL
            WHERE l."requirementId" = ANY($1) ORDER BY s."sortOrder", s.id`,
          [reqIds],
        )
      : [];
    const name = (id: number | null) => {
      const u = people.find((p: Row) => p.id === id);
      return u ? u.fullName || u.email : null;
    };

    const storiesByReq = new Map<number, Row[]>();
    for (const l of links) storiesByReq.set(Number(l.requirementId), [...(storiesByReq.get(Number(l.requirementId)) || []), l]);
    const coverageBySection = new Map<number, ReturnType<typeof requirementCoverage>[]>();
    const blockNodes = blocks.map((b: Row) => {
      if (b.kind === 'text') return { id: b.id, sectionId: b.sectionId, kind: 'text', html: b.html, version: b.version, updatedAt: b.updatedAt };
      const stories = (storiesByReq.get(Number(b.rId)) || []).map((s) => ({
        id: s.id,
        code: s.code,
        title: s.title,
        status: s.status,
        tickets: s.tickets,
        passed: (s.results as CriterionResult[]).filter((r) => r === 'pass').length,
        total: (s.results as CriterionResult[]).length,
        results: s.results as CriterionResult[],
      }));
      const coverage = requirementCoverage(stories);
      coverageBySection.set(b.sectionId, [...(coverageBySection.get(b.sectionId) || []), coverage]);
      return {
        id: b.id,
        sectionId: b.sectionId,
        kind: 'requirement',
        version: b.version,
        updatedAt: b.rUpdatedAt,
        requirement: { id: Number(b.rId), code: b.code, text: b.text, priority: b.priority, version: b.rVersion, coverage, stories: stories.map(({ results, ...s }) => s) },
      };
    });

    const threads = comments.filter((c: Row) => !c.parentId);
    const replies = comments.filter((c: Row) => c.parentId);
    const comment = (c: Row) => ({
      id: c.id,
      body: c.body,
      author: c.authorName || c.authorEmail || 'Unknown',
      authorUserId: c.authorUserId,
      createdAt: c.createdAt,
      canDelete: c.authorUserId === user.id || canApprove(user.role),
    });
    const lastSaved = [...blocks.map((b: Row) => b.updatedAt), ...blocks.map((b: Row) => b.rUpdatedAt)].filter(Boolean).sort((a, b) => +new Date(b) - +new Date(a))[0] ?? null;

    return {
      srs: {
        id: srs.id,
        name: srs.name,
        version: srs.version,
        status: srs.status,
        projectName: project[0]?.name ?? null,
        issuedOn: srs.issuedOn,
        locked: isLocked(srs.status),
        reviewers: (srs.reviewerUserIds || []).map((id) => ({ id, name: name(id) })),
        submittedAt: srs.submittedForReviewAt,
        submittedBy: name(srs.submittedByUserId),
        signedOffAt: srs.signedOffAt,
        signedOffBy: name(srs.signedOffByUserId),
        clientName: srs.clientName,
        clientSignedOn: srs.clientSignedOn,
        lastSavedAt: lastSaved,
      },
      permissions: {
        canEdit: canEditSrs(user.role, srs.status),
        canComment: canComment(user.role, user.id, srs.reviewerUserIds),
        canSubmit: canSubmitForReview(user.role, srs.status),
        canSignOff: canSignOffSrs(user.role, user.id, srs.reviewerUserIds, srs.status),
        canUnlock: canUnlockSrs(user.role, srs.status),
        unlockNeedsNewVersion: canApprove(user.role) && srs.status === 'client_signed_off',
        canCreateStory: canWrite(user.role),
        canLinkTickets: canLinkTickets(user.role),
        isReviewer: isReviewer(user.id, srs.reviewerUserIds),
      },
      sections: sections.map((s: Row) => ({ ...s, coverage: sectionCoverage(coverageBySection.get(s.id) || []) })),
      blocks: blockNodes,
      comments: threads.map((t: Row) => ({
        ...comment(t),
        sectionId: t.sectionId,
        requirementId: t.requirementId,
        resolved: !!t.resolvedAt,
        resolvedAt: t.resolvedAt,
        resolvedBy: t.resolvedByName,
        replies: replies.filter((r: Row) => r.parentId === t.id).map(comment),
      })),
      openThreads: threads.filter((t: Row) => !t.resolvedAt).length,
      epics,
    };
  }

  // ---- sections ----

  async createSection(srsId: number, dto: CreateSectionDto, user: User, tenantId: number) {
    return this.dataSource.transaction(async (em) => {
      const srs = await this.srsForEdit(em, srsId, user, tenantId, 'update');
      const prefix = dto.prefix?.trim() ? normalisePrefix(dto.prefix) : null;
      if (dto.prefix?.trim() && !prefix) throw new BadRequestException('The ID prefix must be 1-10 letters, e.g. LN.');
      const all: Row[] = await em.query(`SELECT id, "parentId" FROM srs_sections WHERE "srsId" = $1 AND "deletedAt" IS NULL ORDER BY "sortOrder", id`, [srs.id]);
      if (dto.parentId != null) {
        const parent = all.find((s) => s.id === dto.parentId);
        if (!parent) throw new BadRequestException('The parent section is not in this SRS.');
        if (parent.parentId) throw new BadRequestException('Subsections can only be one level deep.');
      }
      const [saved] = await em.query(
        `INSERT INTO srs_sections ("tenantId", "srsId", "parentId", number, title, prefix, "createdByUserId", "updatedByUserId") VALUES ($1, $2, $3, $4, $5, $6, $7, $7) RETURNING id`,
        [tenantId, srs.id, dto.parentId ?? null, dto.number.trim(), dto.title.trim(), prefix, user.id],
      );
      // At the end, or after the parent's last subsection.
      const ids = all.map((s) => Number(s.id));
      let at = ids.length;
      if (dto.parentId != null) {
        at = ids.indexOf(dto.parentId) + 1;
        while (at < all.length && all[at].parentId === dto.parentId) at++;
      }
      ids.splice(at, 0, Number(saved.id));
      for (let i = 0; i < ids.length; i++) await em.query(`UPDATE srs_sections SET "sortOrder" = $1 WHERE id = $2`, [i + 1, ids[i]]);
      const after = { number: dto.number.trim(), title: dto.title.trim(), prefix, parentId: dto.parentId ?? null };
      await this.history(em, srs, user.id, 'section', saved.id, 'created', null, after);
      await this.audit(em, user, tenantId, REQUIREMENTS_EDITOR_AUDIT.SECTION_CREATED, 'SrsSection', saved.id, { srsId: srs.id, ...after });
      return { id: saved.id };
    });
  }

  async updateSection(sectionId: number, dto: UpdateSectionDto, user: User, tenantId: number) {
    return this.dataSource.transaction(async (em) => {
      const section = await this.liveSection(em, sectionId, tenantId);
      const srs = await this.srsForEdit(em, section.srsId, user, tenantId);
      const [cur] = await em.query(`SELECT * FROM srs_sections WHERE id = $1 FOR UPDATE`, [section.id]);
      if (cur.version !== dto.version) {
        return this.conflict(em, { id: cur.id, number: cur.number, title: cur.title, prefix: cur.prefix, version: cur.version, updatedAt: cur.updatedAt }, cur.updatedByUserId);
      }
      let prefix = cur.prefix;
      if (dto.prefix !== undefined) {
        prefix = dto.prefix.trim() ? normalisePrefix(dto.prefix) : null;
        if (dto.prefix.trim() && !prefix) throw new BadRequestException('The ID prefix must be 1-10 letters, e.g. LN.');
      }
      const next = { number: dto.number !== undefined ? dto.number.trim() : cur.number, title: dto.title !== undefined ? dto.title.trim() : cur.title, prefix };
      const before = { number: cur.number, title: cur.title, prefix: cur.prefix };
      if (JSON.stringify(next) === JSON.stringify(before)) return { id: cur.id, version: cur.version };
      const row = await this.updateReturning(em, `UPDATE srs_sections SET number = $1, title = $2, prefix = $3, version = version + 1, "updatedByUserId" = $4, "updatedAt" = now() WHERE id = $5 RETURNING version, "updatedAt"`,
        [next.number, next.title, next.prefix, user.id, cur.id],
      );
      await this.historyEdit(em, srs, user.id, 'section', cur.id, before, next);
      return { id: cur.id, version: row.version, updatedAt: row.updatedAt };
    });
  }

  async saveOutline(srsId: number, dto: SaveOutlineDto, user: User, tenantId: number) {
    return this.dataSource.transaction(async (em) => {
      const srs = await this.srsForEdit(em, srsId, user, tenantId, 'update');
      const live: Row[] = await em.query(`SELECT id, "parentId", "sortOrder" FROM srs_sections WHERE "srsId" = $1 AND "deletedAt" IS NULL ORDER BY "sortOrder", id`, [srs.id]);
      const items = dto.sections.map((s) => ({ id: s.id, parentId: s.parentId ?? null }));
      const problem = outlineProblem(items, live.map((s) => Number(s.id)));
      if (problem) throw new BadRequestException(problem);
      const before = live.map((s) => ({ id: Number(s.id), parentId: s.parentId }));
      if (JSON.stringify(before) === JSON.stringify(items)) return { ok: true };
      for (let i = 0; i < items.length; i++) {
        await em.query(`UPDATE srs_sections SET "sortOrder" = $1, "parentId" = $2, "updatedAt" = now() WHERE id = $3`, [i + 1, items[i].parentId, items[i].id]);
      }
      await this.history(em, srs, user.id, 'srs', srs.id, 'moved', { outline: before }, { outline: items });
      return { ok: true };
    });
  }

  async deleteSection(sectionId: number, user: User, tenantId: number) {
    return this.dataSource.transaction(async (em) => {
      const section = await this.liveSection(em, sectionId, tenantId);
      const srs = await this.srsForEdit(em, section.srsId, user, tenantId);
      const [{ blocks }] = await em.query(`SELECT count(*)::int AS blocks FROM srs_blocks WHERE "sectionId" = $1 AND "deletedAt" IS NULL`, [section.id]);
      if (blocks > 0) throw new ConflictException('This section still has text or requirements - move or delete them first.');
      const [{ children }] = await em.query(`SELECT count(*)::int AS children FROM srs_sections WHERE "parentId" = $1 AND "deletedAt" IS NULL`, [section.id]);
      if (children > 0) throw new ConflictException('This section still has subsections - move or delete them first.');
      await em.query(`UPDATE srs_sections SET "deletedAt" = now(), "deletedByUserId" = $1 WHERE id = $2`, [user.id, section.id]);
      const before = { number: section.number, title: section.title, prefix: section.prefix };
      await this.history(em, srs, user.id, 'section', section.id, 'deleted', before, null);
      await this.audit(em, user, tenantId, REQUIREMENTS_EDITOR_AUDIT.SECTION_DELETED, 'SrsSection', section.id, { srsId: srs.id, ...before });
      return { id: section.id };
    });
  }

  // ---- blocks ----

  async createBlock(sectionId: number, dto: CreateBlockDto, user: User, tenantId: number) {
    return this.dataSource.transaction(async (em) => {
      const section = await this.liveSection(em, sectionId, tenantId);
      // FOR UPDATE: new requirement IDs are handed out one at a time per SRS.
      const srs = await this.srsForEdit(em, section.srsId, user, tenantId, dto.kind === 'requirement' ? 'update' : 'share');
      const ids = await this.sectionBlockIds(em, section.id);
      let block: Row;
      let result: Record<string, unknown>;
      if (dto.kind === 'text') {
        const html = sanitizeSrsHtml(dto.html ?? '');
        [block] = await em.query(
          `INSERT INTO srs_blocks ("tenantId", "srsId", "sectionId", kind, html, "createdByUserId", "updatedByUserId") VALUES ($1, $2, $3, 'text', $4, $5, $5) RETURNING id, version, "updatedAt"`,
          [tenantId, srs.id, section.id, html, user.id],
        );
        await this.history(em, srs, user.id, 'block', block.id, 'created', null, { sectionId: section.id, html });
        result = { id: block.id, kind: 'text', html, version: block.version, updatedAt: block.updatedAt };
      } else {
        if (!section.prefix) throw new BadRequestException('Give this section an ID prefix first (for example LN), so the requirement gets an ID.');
        const text = (dto.text ?? '').trim();
        if (!text) throw new BadRequestException('Write the requirement text.');
        if (!dto.priority) throw new BadRequestException('Choose a priority: High, Medium or Low.');
        const existing: Row[] = await em.query(`SELECT code, seq FROM srs_requirements WHERE "srsId" = $1 AND prefix = $2`, [srs.id, section.prefix]);
        const { code, seq } = nextRequirementCode(section.prefix, existing);
        const [{ next }] = await em.query(`SELECT COALESCE(max("sortOrder"), 0) + 1 AS next FROM srs_requirements WHERE "srsId" = $1`, [srs.id]);
        const [req] = await em.query(
          `INSERT INTO srs_requirements ("tenantId", "srsId", "sectionId", code, prefix, seq, text, priority, "sortOrder", "updatedByUserId") VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id, version, "updatedAt"`,
          [tenantId, srs.id, section.id, code, section.prefix, seq, text, dto.priority, next, user.id],
        );
        [block] = await em.query(
          `INSERT INTO srs_blocks ("tenantId", "srsId", "sectionId", kind, "requirementId", "createdByUserId", "updatedByUserId") VALUES ($1, $2, $3, 'requirement', $4, $5, $5) RETURNING id, version`,
          [tenantId, srs.id, section.id, req.id, user.id],
        );
        const after = { code, text, priority: dto.priority, sectionId: section.id };
        await this.history(em, srs, user.id, 'requirement', req.id, 'created', null, after);
        await this.audit(em, user, tenantId, REQUIREMENTS_EDITOR_AUDIT.REQUIREMENT_CREATED, 'SrsRequirement', req.id, { srsId: srs.id, ...after });
        result = {
          id: block.id,
          kind: 'requirement',
          version: block.version,
          updatedAt: req.updatedAt,
          requirement: { id: req.id, code, text, priority: dto.priority, version: req.version, coverage: requirementCoverage([]), stories: [] },
        };
      }
      await this.renumberBlocks(em, this.placeAfter([...ids, Number(block.id)], Number(block.id), dto.afterBlockId));
      return { ...result, sectionId: section.id };
    });
  }

  async updateTextBlock(blockId: number, dto: UpdateTextBlockDto, user: User, tenantId: number) {
    return this.dataSource.transaction(async (em) => {
      const found = await this.liveBlock(em, blockId, tenantId);
      if (found.kind !== 'text') throw new BadRequestException('This is not a text block.');
      const srs = await this.srsForEdit(em, found.srsId, user, tenantId);
      const cur = await this.liveBlock(em, blockId, tenantId, true);
      if (cur.version !== dto.version) return this.conflict(em, { id: cur.id, html: cur.html, version: cur.version, updatedAt: cur.updatedAt }, cur.updatedByUserId);
      const html = sanitizeSrsHtml(dto.html);
      if (html === cur.html) return { id: cur.id, version: cur.version, updatedAt: cur.updatedAt, html };
      const row = await this.updateReturning(em, `UPDATE srs_blocks SET html = $1, version = version + 1, "updatedByUserId" = $2, "updatedAt" = now() WHERE id = $3 RETURNING version, "updatedAt"`, [
        html,
        user.id,
        cur.id,
      ]);
      await this.historyEdit(em, srs, user.id, 'block', cur.id, { html: cur.html }, { html });
      return { id: cur.id, version: row.version, updatedAt: row.updatedAt, html };
    });
  }

  async updateRequirement(requirementId: number, dto: UpdateRequirementDto, user: User, tenantId: number) {
    return this.dataSource.transaction(async (em) => {
      const [found] = await em.query(`SELECT "srsId" FROM srs_requirements WHERE id = $1 AND "tenantId" = $2 AND "deletedAt" IS NULL`, [requirementId, tenantId]);
      if (!found) throw new NotFoundException('Requirement not found.');
      const srs = await this.srsForEdit(em, found.srsId, user, tenantId);
      const [cur] = await em.query(`SELECT * FROM srs_requirements WHERE id = $1 FOR UPDATE`, [requirementId]);
      if (cur.version !== dto.version) {
        return this.conflict(em, { id: cur.id, code: cur.code, text: cur.text, priority: cur.priority, version: cur.version, updatedAt: cur.updatedAt }, cur.updatedByUserId);
      }
      const next = { text: dto.text !== undefined ? dto.text.trim() : cur.text, priority: dto.priority ?? cur.priority };
      if (next.text === cur.text && next.priority === cur.priority) return { id: cur.id, version: cur.version, updatedAt: cur.updatedAt, ...next };
      const row = await this.updateReturning(em, `UPDATE srs_requirements SET text = $1, priority = $2, version = version + 1, "updatedByUserId" = $3, "updatedAt" = now() WHERE id = $4 RETURNING version, "updatedAt"`,
        [next.text, next.priority, user.id, cur.id],
      );
      await this.historyEdit(em, srs, user.id, 'requirement', cur.id, { code: cur.code, text: cur.text, priority: cur.priority }, { code: cur.code, ...next });
      return { id: cur.id, version: row.version, updatedAt: row.updatedAt, ...next };
    });
  }

  async moveBlock(blockId: number, dto: MoveBlockDto, user: User, tenantId: number) {
    return this.dataSource.transaction(async (em) => {
      const block = await this.liveBlock(em, blockId, tenantId);
      const srs = await this.srsForEdit(em, block.srsId, user, tenantId);
      const target = await this.liveSection(em, dto.sectionId, tenantId);
      if (target.srsId !== block.srsId) throw new BadRequestException('That section is in a different SRS.');
      const ids = await this.sectionBlockIds(em, target.id);
      await this.renumberBlocks(em, this.placeAfter(ids, Number(block.id), dto.afterBlockId));
      if (target.id !== block.sectionId) {
        await em.query(`UPDATE srs_blocks SET "sectionId" = $1, "updatedAt" = now() WHERE id = $2`, [target.id, block.id]);
        await this.renumberBlocks(em, await this.sectionBlockIds(em, block.sectionId));
        if (block.requirementId) {
          await em.query(`UPDATE srs_requirements SET "sectionId" = $1 WHERE id = $2`, [target.id, block.requirementId]);
          const [r] = await em.query(`SELECT code FROM srs_requirements WHERE id = $1`, [block.requirementId]);
          await this.history(em, srs, user.id, 'requirement', block.requirementId, 'moved', { code: r.code, sectionId: block.sectionId }, { code: r.code, sectionId: target.id });
        } else {
          await this.history(em, srs, user.id, 'block', block.id, 'moved', { sectionId: block.sectionId }, { sectionId: target.id });
        }
      }
      return { id: block.id, sectionId: target.id };
    });
  }

  async deleteBlock(blockId: number, user: User, tenantId: number) {
    return this.dataSource.transaction(async (em) => {
      const block = await this.liveBlock(em, blockId, tenantId);
      const srs = await this.srsForEdit(em, block.srsId, user, tenantId);
      if (block.kind === 'text') {
        await em.query(`UPDATE srs_blocks SET "deletedAt" = now(), "deletedByUserId" = $1 WHERE id = $2`, [user.id, block.id]);
        await this.history(em, srs, user.id, 'block', block.id, 'deleted', { sectionId: block.sectionId, html: block.html }, null);
        return { id: block.id };
      }
      const [req] = await em.query(`SELECT * FROM srs_requirements WHERE id = $1 FOR UPDATE`, [block.requirementId]);
      const stories: Row[] = await em.query(
        `SELECT s.code FROM srs_story_requirements l JOIN srs_stories s ON s.id = l."storyId" WHERE l."requirementId" = $1 AND s."deletedAt" IS NULL ORDER BY s."sortOrder", s.id`,
        [req.id],
      );
      if (stories.length) {
        throw new ConflictException(`${req.code} is linked to ${stories.map((s) => s.code).join(', ')}. Unlink ${stories.length === 1 ? 'that story' : 'those stories'} first.`);
      }
      await em.query(`UPDATE srs_blocks SET "deletedAt" = now(), "deletedByUserId" = $1 WHERE id = $2`, [user.id, block.id]);
      await em.query(`UPDATE srs_requirements SET "deletedAt" = now(), "deletedByUserId" = $1 WHERE id = $2`, [user.id, req.id]);
      const before = { code: req.code, text: req.text, priority: req.priority, sectionId: block.sectionId };
      await this.history(em, srs, user.id, 'requirement', req.id, 'deleted', before, null);
      await this.audit(em, user, tenantId, REQUIREMENTS_EDITOR_AUDIT.REQUIREMENT_DELETED, 'SrsRequirement', req.id, { srsId: srs.id, ...before });
      return { id: block.id };
    });
  }

  // ---- comments (allowed on a locked SRS too) ----

  async createComment(srsId: number, dto: CreateCommentDto, user: User, tenantId: number) {
    const srs = await this.viewSrs(srsId, user, tenantId);
    if (!canComment(user.role, user.id, srs.reviewerUserIds)) throw new ForbiddenException('You can read comments but not add them.');
    const problem = commentProblem(dto.body);
    if (problem) throw new BadRequestException(problem);
    return this.dataSource.transaction(async (em) => {
      let sectionId = dto.sectionId ?? null;
      let requirementId = dto.requirementId ?? null;
      if (dto.parentId != null) {
        const [parent] = await em.query(`SELECT id, "parentId", "sectionId", "requirementId" FROM srs_comments WHERE id = $1 AND "srsId" = $2 AND "deletedAt" IS NULL`, [dto.parentId, srs.id]);
        if (!parent || parent.parentId) throw new BadRequestException('Reply to a comment thread of this SRS.');
        sectionId = parent.sectionId;
        requirementId = parent.requirementId;
      } else {
        if (sectionId != null && !(await em.query(`SELECT 1 FROM srs_sections WHERE id = $1 AND "srsId" = $2 AND "deletedAt" IS NULL`, [sectionId, srs.id])).length) {
          throw new BadRequestException('That section is not in this SRS.');
        }
        if (requirementId != null && !(await em.query(`SELECT 1 FROM srs_requirements WHERE id = $1 AND "srsId" = $2 AND "deletedAt" IS NULL`, [requirementId, srs.id])).length) {
          throw new BadRequestException('That requirement is not in this SRS.');
        }
      }
      const [row] = await em.query(
        `INSERT INTO srs_comments ("tenantId", "srsId", "sectionId", "requirementId", "parentId", body, "authorUserId") VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [tenantId, srs.id, sectionId, requirementId, dto.parentId ?? null, dto.body.trim(), user.id],
      );
      return { id: row.id };
    });
  }

  private async liveComment(em: EntityManager, commentId: number, user: User, tenantId: number): Promise<{ comment: Row; srs: SrsDocument }> {
    const [comment] = await em.query(`SELECT * FROM srs_comments WHERE id = $1 AND "tenantId" = $2 AND "deletedAt" IS NULL`, [commentId, tenantId]);
    if (!comment) throw new NotFoundException('Comment not found.');
    const srs = await this.viewSrs(comment.srsId, user, tenantId);
    return { comment, srs };
  }

  async resolveComment(commentId: number, dto: ResolveCommentDto, user: User, tenantId: number) {
    return this.dataSource.transaction(async (em) => {
      const { comment, srs } = await this.liveComment(em, commentId, user, tenantId);
      if (!canComment(user.role, user.id, srs.reviewerUserIds)) throw new ForbiddenException('You can read comments but not resolve them.');
      if (comment.parentId) throw new BadRequestException('Resolve the thread, not a reply.');
      if (dto.resolved === !!comment.resolvedAt) return { id: comment.id, resolved: dto.resolved };
      await em.query(`UPDATE srs_comments SET "resolvedAt" = $1, "resolvedByUserId" = $2, "updatedAt" = now() WHERE id = $3`, [dto.resolved ? new Date() : null, dto.resolved ? user.id : null, comment.id]);
      await this.history(em, srs, user.id, 'comment', comment.id, dto.resolved ? 'resolved' : 'reopened', null, { body: plainText(comment.body).slice(0, 200) });
      return { id: comment.id, resolved: dto.resolved };
    });
  }

  async deleteComment(commentId: number, user: User, tenantId: number) {
    return this.dataSource.transaction(async (em) => {
      const { comment } = await this.liveComment(em, commentId, user, tenantId);
      if (comment.authorUserId !== user.id && !canApprove(user.role)) throw new ForbiddenException('Only the author, a Program Manager or Admin can delete a comment.');
      await em.query(`UPDATE srs_comments SET "deletedAt" = now(), "deletedByUserId" = $1 WHERE id = $2 OR "parentId" = $2`, [user.id, comment.id]);
      return { id: comment.id };
    });
  }

  // ---- review, sign-off, unlock ----

  private async lockForStatus(em: EntityManager, srsId: number, user: User, tenantId: number): Promise<Row> {
    await this.viewSrs(srsId, user, tenantId);
    const [row] = await em.query(`SELECT * FROM srs_documents WHERE id = $1 AND "deletedAt" IS NULL FOR UPDATE`, [srsId]);
    if (!row) throw new NotFoundException('SRS not found.');
    return row;
  }

  async submitForReview(srsId: number, user: User, tenantId: number) {
    return this.dataSource.transaction(async (em) => {
      const srs = await this.lockForStatus(em, srsId, user, tenantId);
      if (!canWrite(user.role)) throw new ForbiddenException('Only BA, Program Manager or Admin can send the SRS for review.');
      if (!canSubmitForReview(user.role, srs.status)) throw new ConflictException('Only a Draft SRS can be sent for review.');
      await em.query(`UPDATE srs_documents SET status = 'in_review', "submittedForReviewAt" = now(), "submittedByUserId" = $1, "updatedAt" = now() WHERE id = $2`, [user.id, srs.id]);
      await this.history(em, srs, user.id, 'srs', srs.id, 'submitted', { status: srs.status }, { status: 'in_review' });
      await this.audit(em, user, tenantId, REQUIREMENTS_EDITOR_AUDIT.SRS_SUBMITTED, 'SrsDocument', srs.id, { name: srs.name, version: srs.version });
      return { id: srs.id, status: 'in_review' };
    });
  }

  async signOff(srsId: number, user: User, tenantId: number) {
    return this.dataSource.transaction(async (em) => {
      const srs = await this.lockForStatus(em, srsId, user, tenantId);
      if (!canApprove(user.role) && !isReviewer(user.id, srs.reviewerUserIds)) throw new ForbiddenException('Only the reviewer, a Program Manager or Admin can sign off the SRS.');
      if (srs.status !== 'in_review') throw new ConflictException('Only an SRS that is In review can be signed off.');
      const [{ open }] = await em.query(`SELECT count(*)::int AS open FROM srs_comments WHERE "srsId" = $1 AND "parentId" IS NULL AND "resolvedAt" IS NULL AND "deletedAt" IS NULL`, [srs.id]);
      if (open > 0) throw new ConflictException(`${open} comment thread${open === 1 ? ' is' : 's are'} still open. Resolve ${open === 1 ? 'it' : 'them'} before signing off.`);
      await em.query(`UPDATE srs_documents SET status = 'signed_off', "signedOffByUserId" = $1, "signedOffAt" = now(), "updatedAt" = now() WHERE id = $2`, [user.id, srs.id]);
      await this.history(em, srs, user.id, 'srs', srs.id, 'signed_off', { status: srs.status }, { status: 'signed_off' });
      await this.audit(em, user, tenantId, REQUIREMENTS_EDITOR_AUDIT.SRS_SIGNED_OFF, 'SrsDocument', srs.id, { name: srs.name, version: srs.version });
      return { id: srs.id, status: 'signed_off' };
    });
  }

  async unlock(srsId: number, dto: UnlockSrsDto, user: User, tenantId: number) {
    return this.dataSource.transaction(async (em) => {
      const srs = await this.lockForStatus(em, srsId, user, tenantId);
      const problem = unlockProblem(user.role, srs.status);
      if (problem) throw canApprove(user.role) ? new ConflictException(problem) : new ForbiddenException(problem);
      const reason = (dto.reason ?? '').trim();
      if (reason.length < UNLOCK_REASON_MIN) throw new BadRequestException(`Please give a reason (at least ${UNLOCK_REASON_MIN} characters).`);
      await em.query(
        `UPDATE srs_documents SET status = 'draft', "signedOffByUserId" = NULL, "signedOffAt" = NULL, "submittedForReviewAt" = NULL, "submittedByUserId" = NULL, "updatedAt" = now() WHERE id = $1`,
        [srs.id],
      );
      const before = { status: srs.status, signedOffByUserId: srs.signedOffByUserId, signedOffAt: srs.signedOffAt };
      await this.history(em, srs, user.id, 'srs', srs.id, 'unlocked', before, { status: 'draft' }, reason);
      await this.audit(em, user, tenantId, REQUIREMENTS_EDITOR_AUDIT.SRS_UNLOCKED, 'SrsDocument', srs.id, { name: srs.name, version: srs.version, reason, before });
      return { id: srs.id, status: 'draft' };
    });
  }

  // ---- history ----

  async historyList(srsId: number, user: User, tenantId: number, entityType?: string, entityId?: number) {
    const srs = await this.viewSrs(srsId, user, tenantId);
    const params: unknown[] = [srs.id];
    let filter = '';
    if (entityType) {
      if (!['srs', 'section', 'block', 'requirement', 'comment'].includes(entityType)) throw new BadRequestException('Unknown history type.');
      params.push(entityType);
      filter = `AND h."entityType" = $2`;
      if (entityId !== undefined) {
        params.push(entityId);
        filter += ` AND h."entityId" = $3`;
      }
    }
    const rows: Row[] = await this.dataSource.query(
      `SELECT h.id, h."entityType", h."entityId", h.action, h.before, h.after, h.reason, h."createdAt", u."fullName" AS "userName", u.email AS "userEmail"
         FROM srs_edit_history h LEFT JOIN users u ON u.id = h."userId"
        WHERE h."srsId" = $1 ${filter} ORDER BY h.id DESC LIMIT 300`,
      params,
    );
    // Autosave rows are coalesced, so an 'updated' row's "after" is only
    // the first save of that run. Show the real result instead: the next
    // row's "before" for the same item, or the item as it is now.
    const current = new Map<string, unknown>();
    const ids = (t: string) => [...new Set(rows.filter((r) => r.entityType === t && r.action === 'updated').map((r) => r.entityId))];
    const [reqs, blocks, sections] = await Promise.all([
      ids('requirement').length ? this.dataSource.query(`SELECT id, code, text, priority FROM srs_requirements WHERE id = ANY($1)`, [ids('requirement')]) : [],
      ids('block').length ? this.dataSource.query(`SELECT id, html FROM srs_blocks WHERE id = ANY($1)`, [ids('block')]) : [],
      ids('section').length ? this.dataSource.query(`SELECT id, number, title, prefix FROM srs_sections WHERE id = ANY($1)`, [ids('section')]) : [],
    ]);
    for (const r of reqs) current.set(`requirement:${r.id}`, { code: r.code, text: r.text, priority: r.priority });
    for (const b of blocks) current.set(`block:${b.id}`, { html: b.html });
    for (const s of sections) current.set(`section:${s.id}`, { number: s.number, title: s.title, prefix: s.prefix });
    const newer = new Map<string, Row>();
    const shown = rows.map((r) => {
      const key = `${r.entityType}:${r.entityId}`;
      let after = r.after;
      if (r.action === 'updated') {
        const next = newer.get(key);
        after = next ? next.before ?? r.after : current.get(key) ?? r.after;
      }
      // Only edits and deletes carry the full item in "before" (a move only
      // has its section), so only they stand in for the "after" of an older row.
      if (r.action === 'updated' || r.action === 'deleted') newer.set(key, r);
      return { ...r, after };
    });
    return shown.map((r) => ({
      id: r.id,
      entityType: r.entityType,
      entityId: r.entityId,
      action: r.action,
      before: r.before,
      after: r.after,
      reason: r.reason,
      createdAt: r.createdAt,
      user: r.userName || r.userEmail || (r.action === 'seeded' ? 'Set up' : 'Unknown'),
    }));
  }
}
