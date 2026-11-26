import { Entity, Column, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import { UserRole } from '../users/user.entity';
import { BlockerLagClockStart, NonComplianceDisplay, RequestSource } from './performance-tracking';
import { EscalationReason } from '../task-qa-reviews/escalation-reasons';
import { SlaDays } from '../security-findings/security-findings';
import { TrackedSeries } from '../meeting-attendance/meeting-attendance';

// Performance Tracking thresholds (2026-10-28) - one row per tenant, edited
// by Admin and Program Manager. A tenant with no row uses
// PERFORMANCE_TRACKING_DEFAULTS (./performance-tracking.ts); nothing is
// written until someone saves, and every save is audited. Time zone,
// weekend days, holidays, the rolling window, the minimum sample and the
// "Due date by end of next working day" rule are NOT repeated here - they
// stay on performance_metric_settings and are shared.
@Entity('performance_tracking_settings')
export class PerformanceTrackingSettings {
  @PrimaryColumn()
  tenantId: number;

  // A project shows "Baseline" (no scores) for this many days after it is
  // first switched on.
  @Column({ type: 'int', default: 28 })
  baselineDays: number;

  // Q1: a "Not ready for testing" whose cause is a dependency declared on
  // the task and owned by someone else is not counted against the
  // submitter. Applies only from the project's go-live date.
  @Column({ default: true })
  notReadyDeclaredDependencyExempt: boolean;

  // D3: a risk flag counts as early warning if raised at least this many
  // working days before the committed date.
  @Column({ type: 'int', default: 2 })
  earlyWarningWorkingDays: number;

  // D4: tasks whose committed date moved this many times or more are counted.
  @Column({ type: 'int', default: 2 })
  dateMovesFlagCount: number;

  // C5: an in-progress task is fresh if updated within this many working days.
  @Column({ type: 'int', default: 2 })
  statusFreshWorkingDays: number;

  // O3: chases are reported per this many tasks due.
  @Column({ type: 'int', default: 10 })
  chasesPerTasks: number;

  // Q3 (S4): a reopen counts within this many days of the Pass.
  @Column({ type: 'int', default: 30 })
  reopenWindowDays: number;

  // B1 (2026-10-30): the open decisions as settings - see
  // ./performance-tracking.ts. migrations/2026-11-performance-tracking-
  // chase-notes.sql.
  @Column({ type: 'varchar', length: 40, default: 'dependency_overdue_or_blocker' })
  blockerLagClockStart: BlockerLagClockStart;

  @Column({ type: 'jsonb', default: () => "'[95, 85, 70, 50]'" })
  percentBands: number[];

  @Column({ type: 'jsonb', default: () => "'[0, 1, 2, 3]'" })
  breachBands: number[];

  @Column({ type: 'varchar', length: 20, default: 'side_by_side' })
  nonComplianceDisplay: NonComplianceDisplay;

  @Column({ type: 'jsonb', default: () => `'["owned_dependency", "marked_request"]'` })
  requestSources: RequestSource[];

  @Column({ type: 'jsonb', default: () => `'["admin", "program_manager", "executive", "qa", "developer"]'` })
  chaseRoles: UserRole[];

  @Column({ type: 'int', default: 24 })
  chaseCooldownHours: number;

  @Column({ type: 'int', default: 20 })
  progressNoteMin: number;

  // B3 (migrations/2026-11-performance-tracking-scorecard.sql). NOT USED
  // since B4 (overrideUserIds replaced it); kept until B8 drops the column.
  @Column({ type: 'jsonb', default: () => `'["admin"]'` })
  overrideRoles: UserRole[];

  // B4 (migrations/2026-11-performance-tracking-calendar-requests.sql).
  @Column({ type: 'jsonb', default: () => "'[]'" })
  overrideUserIds: number[];

  @Column({ type: 'varchar', length: 60, default: 'Africa/Addis_Ababa' })
  calendarTimeZone: string;

  @Column({ type: 'varchar', length: 5, default: '07:30' })
  calendarWorkStart: string;

  @Column({ type: 'varchar', length: 5, default: '15:30' })
  calendarWorkEnd: string;

  @Column({ type: 'jsonb', default: () => "'[0, 6]'" })
  calendarWeekendDays: number[];

  @Column({ type: 'int', default: 4 })
  responseTargetWorkingHours: number;

  // Q4 (migrations/2026-11-performance-tracking-escaped-defects.sql).
  @Column({ type: 'int', default: 30 })
  escapeWindowDays: number;

  @Column({ type: 'int', default: 10 })
  escapedPerTasks: number;

  // Q5 (migrations/2026-11-performance-tracking-tech-reviews.sql).
  @Column({ type: 'jsonb', default: () => "'[]'" })
  techReviewerUserIds: number[];

  @Column({ type: 'int', default: 2 })
  techReviewsPerMonth: number;

  @Column({ type: 'jsonb', default: () => `'["Code quality", "Design and architecture", "Testing", "Security", "Documentation"]'` })
  techReviewCriteria: string[];

  // C3 (migrations/2026-11-performance-tracking-weekly-status.sql).
  @Column({ type: 'int', default: 4 })
  weeklyReportDeadlineDay: number;

  @Column({ type: 'varchar', length: 5, default: '17:00' })
  weeklyReportDeadlineTime: string;

  @Column({ type: 'int', default: 20 })
  weeklyReportMinLength: number;

  // C4 (migrations/2026-11-performance-tracking-handovers.sql).
  @Column({ type: 'int', default: 10 })
  handoverFieldMin: number;

  // O4 (migrations/2026-11-performance-tracking-escalation-reasons.sql).
  // The column default holds the 7 starting reasons; written in full on save.
  @Column({ type: 'jsonb', default: () => "'[]'" })
  escalationReasons: EscalationReason[];

  @Column({ type: 'int', default: 10 })
  escalationsPerRounds: number;

  // P1/P2 (migrations/2026-11-performance-tracking-release-settings.sql).
  @Column({ type: 'int', default: 90 })
  releaseWindowDays: number;

  @Column({ type: 'int', default: 3 })
  releaseMinSample: number;

  // Pilot rule (2026-11-20): releases, release tasks and "released by"
  // that came from GitHub count in scores only when this is on
  // (migrations/2026-11-performance-tracking-github-releases.sql).
  @Column({ type: 'boolean', default: false })
  countGithubReleases: boolean;

  // P3/P4 (migrations/2026-11-performance-tracking-security-findings.sql).
  @Column({ type: 'jsonb', default: () => `'{"critical": 2, "high": 5, "medium": 10, "low": 20}'` })
  securitySlaDays: SlaDays;

  @Column({ type: 'jsonb', default: () => `'["admin", "program_manager", "qa"]'` })
  securityRoles: UserRole[];

  @Column({ type: 'int', default: 90 })
  securityWindowDays: number;

  @Column({ type: 'int', default: 3 })
  securityMinSample: number;

  // L3-L5 (migrations/2026-11-performance-tracking-client-measures.sql).
  @Column({ type: 'jsonb', default: () => `'["Critical", "High", "Normal", "Low"]'` })
  clientPriorityTiers: string[];

  @Column({ type: 'jsonb', default: () => `'["How satisfied are you with this release?", "How well did the team understand what you needed?"]'` })
  satisfactionQuestions: string[];

  @Column({ type: 'int', default: 90 })
  clientWindowDays: number;

  @Column({ type: 'int', default: 3 })
  clientMinSample: number;

  // C6 meeting attendance (migrations/2026-11-performance-tracking-meeting-
  // attendance.sql). Read and saved ONLY by MeetingAttendanceService (Admin,
  // own audit entry) - not part of PerformanceTrackingThresholds.
  @Column({ default: false })
  meetingAttendanceEnabled: boolean;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  meetingAttendanceProjectIds: number[];

  @Column({ type: 'jsonb', default: () => "'[]'" })
  meetingOrganiserUserIds: number[];

  @Column({ type: 'jsonb', default: () => "'[]'" })
  meetingTrackedSeries: TrackedSeries[];

  @Column({ type: 'int', default: 5 })
  meetingLateMinutes: number;

  @Column({ type: 'int', default: 50 })
  meetingMinStayPercent: number;

  @Column({ type: 'int', default: 4 })
  meetingMinSample: number;

  @Column({ type: 'int', default: 7 })
  meetingImportDays: number;

  @Column({ default: false })
  meetingCountInScores: boolean;

  @Column({ type: 'jsonb', default: () => `'["Leave", "Sick", "Client call"]'` })
  meetingExcuseReasons: string[];

  @Column({ type: 'jsonb', default: () => `'["program_manager"]'` })
  meetingExcuseRoles: UserRole[];

  // Roles that may see their OWN performance figures (scorecard, metrics,
  // KPI, performance dashboard, technical reviews). [] = nobody (default).
  // Read and saved ONLY by OwnMetricsVisibilityService (Admin, audited).
  @Column({ type: 'jsonb', default: () => "'[]'" })
  ownMetricsRoles: UserRole[];

  // CC-009 Part B (26-11-2026): switch "metric_pages" - the roles that may
  // open the per-metric pages ([] = OFF). Read and saved ONLY by
  // MetricPagesService (Admin/PM, audited).
  @Column({ type: 'jsonb', default: () => "'[]'" })
  metricPagesRoles: UserRole[];

  // CC-012 (26-11-2026): switch "score_preview" - roles (PM/Admin) that may
  // see "Preview scores" on the Scorecard during the Baseline ([] = OFF).
  // Read and saved ONLY by ScorecardService (audited).
  @Column({ type: 'jsonb', default: () => "'[]'" })
  scorePreviewRoles: UserRole[];

  @UpdateDateColumn()
  updatedAt: Date;

  @Column({ type: 'int', nullable: true })
  updatedByUserId: number | null;
}
