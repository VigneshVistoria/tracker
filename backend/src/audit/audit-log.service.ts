import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository } from 'typeorm';
import { AuditLog } from './audit-log.entity';
import { TaskCommitmentEvent } from '../performance-metrics/task-commitment-event.entity';
import { commitmentEventFromAudit } from '../performance-metrics/commitment-events';

// Known action strings, kept as constants (not a Postgres enum - see the
// entity for why) so later phases spell them consistently instead of each
// call site inventing its own string. Add to this list as new phases need
// new event types; nothing here is exhaustive of the final Section 39
// list yet, just what Phase 0/1 already need.
export const AuditActions = {
  PROJECT_UPDATED: 'project_updated',
  TICKET_CREATION_BLOCKED: 'ticket_creation_blocked',
  TICKET_CREATED: 'ticket_created',
  SLA_CONFIG_UPDATED: 'sla_config_updated',
  SHOWSTOPPER_FLAGGED_FOR_REVIEW: 'showstopper_flagged_for_review',
  SHOWSTOPPER_REVIEW_DECIDED: 'showstopper_review_decided',
  SCORING_CONFIG_UPDATED: 'scoring_config_updated',
  OVERDUE_TIER_CREATED: 'overdue_tier_created',
  OVERDUE_TIER_UPDATED: 'overdue_tier_updated',
  OVERDUE_TIER_DELETED: 'overdue_tier_deleted',
  DEPENDENCY_CREATED: 'dependency_created',
  DEPENDENCY_UPDATED: 'dependency_updated',
  DEPENDENCY_STATUS_CHANGED: 'dependency_status_changed',
  BULK_IMPORT_BLOCKED: 'bulk_import_blocked',
  BULK_IMPORT_VALIDATION_FAILED: 'bulk_import_validation_failed',
  BULK_IMPORT_COMPLETED: 'bulk_import_completed',
  ISSUE_CATEGORY_CREATED: 'issue_category_created',
  ISSUE_CATEGORY_UPDATED: 'issue_category_updated',
  ISSUE_CATEGORY_ACTIVATED: 'issue_category_activated',
  ISSUE_CATEGORY_DEACTIVATED: 'issue_category_deactivated',
  ISSUE_CATEGORY_DELETED: 'issue_category_deleted',
  TEAM_CREATED: 'team_created',
  TEAM_UPDATED: 'team_updated',
  TEAM_ACTIVATED: 'team_activated',
  TEAM_DEACTIVATED: 'team_deactivated',
  TEAM_DELETED: 'team_deleted',
  LABEL_CREATED: 'label_created',
  LABEL_UPDATED: 'label_updated',
  LABEL_ACTIVATED: 'label_activated',
  LABEL_DEACTIVATED: 'label_deactivated',
  LABEL_DELETED: 'label_deleted',
  PROJECT_PLAN_CREATED: 'project_plan_created',
  PROJECT_PLAN_UPDATED: 'project_plan_updated',
  PROJECT_PLAN_STATUS_CHANGED: 'project_plan_status_changed',
  PROJECT_PLAN_ACTIVATED: 'project_plan_activated',
  PROJECT_PLAN_DEACTIVATED: 'project_plan_deactivated',
  MODULE_CREATED: 'module_created',
  MODULE_UPDATED: 'module_updated',
  MODULE_DELETED: 'module_deleted',
  MODULE_ACTIVATED: 'module_activated',
  MODULE_DEACTIVATED: 'module_deactivated',
  PHASE_CREATED: 'phase_created',
  PHASE_UPDATED: 'phase_updated',
  PHASE_ACTIVATED: 'phase_activated',
  PHASE_DEACTIVATED: 'phase_deactivated',
  PHASE_DELETED: 'phase_deleted',
  PROJECT_TEAM_CREATED: 'project_team_created',
  PROJECT_TEAM_UPDATED: 'project_team_updated',
  PROJECT_TEAM_ACTIVATED: 'project_team_activated',
  PROJECT_TEAM_DEACTIVATED: 'project_team_deactivated',
  // Project Timeline (2026-10-16). Row entries carry { source: 'import' |
  // 'edit', batchId, changes: { field: { old, new } } } (or values /
  // snapshot for created / deleted); one IMPORTED entry per import.
  PROJECT_TIMELINE_ROW_CREATED: 'project_timeline_row_created',
  PROJECT_TIMELINE_ROW_UPDATED: 'project_timeline_row_updated',
  PROJECT_TIMELINE_ROW_DELETED: 'project_timeline_row_deleted',
  PROJECT_TIMELINE_IMPORTED: 'project_timeline_imported',
  PROJECT_TIMELINE_TEAM_CREATED: 'project_timeline_team_created',
  // PM reset the slip baseline: { reason, snapshot: [{ id, startDate, endDate }] }.
  PROJECT_TIMELINE_BASELINE_RESET: 'project_timeline_baseline_reset',
  // Stage B dependencies. details: { predecessor: {id, module, phase},
  // successor: {...}, lagDays } (+ { old, new } lagDays on update).
  PROJECT_TIMELINE_DEPENDENCY_ADDED: 'project_timeline_dependency_added',
  PROJECT_TIMELINE_DEPENDENCY_UPDATED: 'project_timeline_dependency_updated',
  PROJECT_TIMELINE_DEPENDENCY_REMOVED: 'project_timeline_dependency_removed',
  // Stage C ticket links. details: { row: {id, module, phase}, module,
  // phase, ticket } (names/titles as they were).
  PROJECT_TIMELINE_TICKET_LINK_ADDED: 'project_timeline_ticket_link_added',
  PROJECT_TIMELINE_TICKET_LINK_REMOVED: 'project_timeline_ticket_link_removed',
  RELEASE_CREATED: 'release_created',
  RELEASE_UPDATED: 'release_updated',
  RELEASE_ITEM_ADDED: 'release_item_added',
  RELEASE_ITEM_REMOVED: 'release_item_removed',
  RELEASE_EMAILED: 'release_emailed',
  TASK_CREATED: 'task_created',
  TASK_DEFECT_CREATED: 'task_defect_created',
  TASK_UPDATED: 'task_updated',
  TASK_DUE_DATE_EDITED: 'task_due_date_edited',
  TASK_ACTUAL_HOURS_SET: 'task_actual_hours_set',
  TASK_MODULE_PHASE_EDITED: 'task_module_phase_edited',
  TASK_QA_REVIEW_DUE_DATE_EDITED: 'task_qa_review_due_date_edited',
  TASK_STATUS_CHANGED: 'task_status_changed',
  TASK_STATUS_PERCENT_UPDATED: 'task_status_percent_updated',
  TASK_ASSIGNED: 'task_assigned',
  TASK_REASSIGNED: 'task_reassigned',
  TASK_DEPENDENCY_TICKET_CREATED: 'task_dependency_ticket_created',
  TASK_DEPENDENCY_TICKET_RESOLVED: 'task_dependency_ticket_resolved',
  TASK_DEPENDENCY_TICKET_TITLE_UPDATED: 'task_dependency_ticket_title_updated',
  // PM/Admin moved an open dependency ticket to a different owner (2026-10-14).
  TASK_DEPENDENCY_TICKET_OWNER_CHANGED: 'task_dependency_ticket_owner_changed',
  TASK_BLOCKING_DEFECT_LINKED: 'task_blocking_defect_linked',
  TASK_BLOCKING_DEFECT_UNLINKED: 'task_blocking_defect_unlinked',
  KPI_CONFIG_UPDATED: 'kpi_config_updated',
  TASK_QA_SUBMITTED: 'task_qa_submitted',
  TASK_QA_APPROVED: 'task_qa_approved',
  TASK_QA_REJECTED: 'task_qa_rejected',
  TASK_QA_ESCALATED: 'task_qa_escalated',
  // PM/Admin undid a mistaken QA approve/reject (2026-10-13).
  TASK_QA_DECISION_REVERTED: 'task_qa_decision_reverted',
  TASK_PM_SENT_BACK_FROM_QA: 'task_pm_sent_back_from_qa',
  // QA Reject as "Not ready for testing" (2026-10-27) - not a rejection;
  // see backend/src/tasks/qa-not-ready.ts.
  TASK_QA_NOT_READY: 'task_qa_not_ready',
  QA_NOT_READY_REASONS_UPDATED: 'qa_not_ready_reasons_updated',
  // PM review gate (2026-10-13): developer submitted into PM review;
  // PM sent it on to QA / back to the developer; the gate was switched
  // on/off for a project.
  TASK_PM_REVIEW_SUBMITTED: 'task_pm_review_submitted',
  TASK_PM_SENT_TO_QA: 'task_pm_sent_to_qa',
  TASK_PM_SENT_BACK: 'task_pm_sent_back',
  PROJECT_PM_REVIEW_SWITCHED: 'project_pm_review_switched',
  // CC-016: switch qa_auto_verdict per project, and each quick verdict.
  PROJECT_QA_AUTO_VERDICT_SWITCHED: 'project_qa_auto_verdict_switched',
  TASK_QA_QUICK_VERDICT: 'task_qa_quick_verdict',
  PM_REVIEW_REMINDER_SETTINGS_UPDATED: 'pm_review_reminder_settings_updated',
  TASK_ESCALATION_REASSIGNED: 'task_escalation_reassigned',
  TASK_ESCALATION_CLOSED_JUNK: 'task_escalation_closed_junk',
  // details: { reason, previousStatus, newStatus: 'Junk', bulk }
  TASK_MARKED_JUNK: 'task_marked_junk',
  // details: { reason (the one it was junked with), previousStatus: 'Junk', newStatus }
  TASK_RESTORED_FROM_JUNK: 'task_restored_from_junk',
  TASK_HELD: 'task_held',
  TASK_RELEASED_FROM_HOLD: 'task_released_from_hold',
  TASK_CLOSED: 'task_closed',
  TASK_REOPENED: 'task_reopened',
  TASK_PEER_REVIEW_FLAG_CHANGED: 'task_peer_review_flag_changed',
  TASK_PEER_REVIEW_SUBMITTED: 'task_peer_review_submitted',
  TASK_PEER_REVIEW_APPROVED: 'task_peer_review_approved',
  TASK_PEER_REVIEW_REJECTED: 'task_peer_review_rejected',
  // details: { before: {timeZone, workdayStart, workdayEnd}, after: {...} }
  DAILY_SCRUM_SETTINGS_UPDATED: 'daily_scrum_settings_updated',
  // Daily Scrum "Waiting on the city office" (scrum_external_waits).
  // details: { after } on create; { before, after } with only the changed
  // fields otherwise.
  DAILY_SCRUM_EXTERNAL_WAIT_CREATED: 'daily_scrum_external_wait_created',
  DAILY_SCRUM_EXTERNAL_WAIT_UPDATED: 'daily_scrum_external_wait_updated',
  DAILY_SCRUM_EXTERNAL_WAIT_RESOLVED: 'daily_scrum_external_wait_resolved',
  DAILY_SCRUM_EXTERNAL_WAIT_REOPENED: 'daily_scrum_external_wait_reopened',
  ROLLBACK_TRIGGERED: 'rollback_triggered',
  EVIDENCE_SUBMITTED: 'evidence_submitted',
  IMPERSONATION_STARTED: 'impersonation_started',
  IMPERSONATION_ENDED: 'impersonation_ended',
  TEST_CASE_SUBMITTED_FOR_REVIEW: 'test_case_submitted_for_review',
  TEST_CASE_APPROVED: 'test_case_approved',
  TEST_CASE_REJECTED: 'test_case_rejected',
  TEST_CASES_BULK_IMPORTED: 'test_cases_bulk_imported',
  TEST_CASE_CUSTOM_FIELD_CREATED: 'test_case_custom_field_created',
  TEST_CASE_CUSTOM_FIELD_UPDATED: 'test_case_custom_field_updated',
  TEST_CASE_CUSTOM_FIELD_ACTIVATED: 'test_case_custom_field_activated',
  TEST_CASE_CUSTOM_FIELD_DEACTIVATED: 'test_case_custom_field_deactivated',
  TEST_CASE_CUSTOM_FIELD_DELETED: 'test_case_custom_field_deleted',
  TEST_CASE_TEMPLATE_COLUMN_ORDER_UPDATED: 'test_case_template_column_order_updated',
  // Performance metrics (2026-10-27). Settings: { before, after };
  // holidays: { date, name }.
  PERFORMANCE_METRIC_SETTINGS_UPDATED: 'performance_metric_settings_updated',
  PERFORMANCE_HOLIDAY_ADDED: 'performance_holiday_added',
  PERFORMANCE_HOLIDAY_REMOVED: 'performance_holiday_removed',
  // Team Tasks PDF/Excel export (2026-10-28). details: { format, rowCount,
  // filters (as shown in the file), query (raw parameters) }.
  TEAM_TASKS_EXPORTED: 'team_tasks_exported',
} as const;

export interface RecordAuditEntryInput {
  userId?: number | null;
  userEmail?: string | null;
  userRole?: string | null;
  action: string;
  entityType?: string;
  entityId?: number;
  details?: Record<string, unknown>;
  tenantId: number;
}

@Injectable()
export class AuditLogService {
  private readonly logger = new Logger(AuditLogService.name);

  constructor(
    @InjectRepository(AuditLog)
    private auditLogRepository: Repository<AuditLog>,
    @InjectRepository(TaskCommitmentEvent)
    private commitmentEventsRepository: Repository<TaskCommitmentEvent>,
  ) {}

  // Performance metrics Stage 1: an assignment or Due date audit entry
  // also becomes a task_commitment_events row, linked to it by
  // auditLogId (rules in commitmentEventFromAudit()). `details` goes
  // through JSON exactly as stored, so a live row always equals what the
  // backfill script would make from the same entry.
  private commitmentEventFor(saved: AuditLog, details: Record<string, unknown> | undefined): Partial<TaskCommitmentEvent> | null {
    const values = commitmentEventFromAudit({
      id: saved.id,
      tenantId: saved.tenantId,
      action: saved.action,
      entityType: saved.entityType,
      entityId: saved.entityId,
      userId: saved.userId,
      userRole: saved.userRole,
      createdAt: saved.createdAt,
      details: details ? JSON.parse(JSON.stringify(details)) : null,
    });
    return values ? { ...values, source: 'live' } : null;
  }

  // ON CONFLICT DO NOTHING: if the backfill script (re-run after a
  // deploy) got to this audit entry first, its row stands and this
  // request isn't failed over it.
  private async insertCommitmentEvent(em: EntityManager, event: Partial<TaskCommitmentEvent>): Promise<void> {
    await em.createQueryBuilder().insert().into(TaskCommitmentEvent).values(event).orIgnore().execute();
  }

  // Deliberately swallows its own errors (logged, not thrown) - a broken
  // audit write should never be the reason a real request fails. Callers
  // should treat this as fire-and-forget.
  async record(input: RecordAuditEntryInput): Promise<void> {
    try {
      const entry = this.auditLogRepository.create({
        userId: input.userId ?? null,
        userEmail: input.userEmail ?? null,
        userRole: input.userRole ?? null,
        action: input.action,
        entityType: input.entityType ?? null,
        entityId: input.entityId ?? null,
        details: input.details ? JSON.stringify(input.details) : null,
        tenantId: input.tenantId,
      });
      const saved = await this.auditLogRepository.save(entry);
      try {
        const event = this.commitmentEventFor(saved, input.details);
        if (event) await this.insertCommitmentEvent(this.commitmentEventsRepository.manager, event);
      } catch (err: any) {
        this.logger.error(`Failed to write commitment event (auditLogId=${saved.id}): ${err.message}`);
      }
    } catch (err: any) {
      this.logger.error(`Failed to write audit log entry (action=${input.action}): ${err.message}`);
    }
  }

  // Same entry as record(), but written through the caller's transaction
  // and NOT error-swallowing - for changes that must never happen without
  // their audit row (Junk mark/restore): if the audit insert fails, the
  // whole change rolls back. Its commitment event, if any, goes in the
  // same transaction. Returns the new entry's id.
  async recordWithin(em: EntityManager, input: RecordAuditEntryInput): Promise<number> {
    const repo = em.getRepository(AuditLog);
    const saved = await repo.save(
      repo.create({
        userId: input.userId ?? null,
        userEmail: input.userEmail ?? null,
        userRole: input.userRole ?? null,
        action: input.action,
        entityType: input.entityType ?? null,
        entityId: input.entityId ?? null,
        details: input.details ? JSON.stringify(input.details) : null,
        tenantId: input.tenantId,
      }),
    );
    const event = this.commitmentEventFor(saved, input.details);
    if (event) await this.insertCommitmentEvent(em, event);
    return saved.id;
  }

  // Entries for one entity, oldest first, limited to the given actions,
  // with `details` parsed (null if it doesn't parse).
  findForEntity(tenantId: number, entityType: string, entityId: number, actions: string[]) {
    return this.findForEntities(tenantId, entityType, [entityId], actions);
  }

  // Same as findForEntity() across several entities of one type (e.g.
  // every dependency ticket on a task), oldest first.
  async findForEntities(tenantId: number, entityType: string, entityIds: number[], actions: string[]) {
    if (entityIds.length === 0) return [];
    const rows = await this.auditLogRepository.find({
      where: { tenantId, entityType, entityId: In(entityIds), action: In(actions) },
      order: { id: 'ASC' },
    });
    return rows.map((r) => {
      let details: Record<string, unknown> | null = null;
      try {
        details = r.details ? JSON.parse(r.details) : null;
      } catch {
        details = null;
      }
      return {
        id: r.id,
        action: r.action,
        entityId: r.entityId,
        userId: r.userId,
        userEmail: r.userEmail,
        userRole: r.userRole,
        createdAt: r.createdAt,
        details,
      };
    });
  }

  // Parsed `details` of the most recent entry for one action on one
  // entity, or null if there isn't one (or its details don't parse).
  async findLatestDetails(
    tenantId: number,
    action: string,
    entityType: string,
    entityId: number,
  ): Promise<Record<string, unknown> | null> {
    const entry = await this.auditLogRepository.findOne({
      where: { tenantId, action, entityType, entityId },
      order: { id: 'DESC' },
    });
    if (!entry?.details) return null;
    try {
      return JSON.parse(entry.details);
    } catch {
      return null;
    }
  }
}
