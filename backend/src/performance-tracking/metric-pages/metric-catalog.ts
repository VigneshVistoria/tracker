// CC-009 Part B (26-11-2026): one page per Weekly-figures metric code -
// definition, how it is measured, score bands, Automated/Manual, data
// captured vs missing, evidence. The text comes from docs/metric-
// dictionary.md (Part A, approved). Pure - no Nest/TypeORM imports.
//
// Per-metric score bands 0-5 (the user's decision, 26-11-2026): five
// thresholds for scores 5, 4, 3, 2 and 1; a value meeting none scores 0.
// "Meets" = at or above for higher-is-better metrics, at or below for
// lower-is-better ones. The fifth threshold may be null = "anything else
// scores 1" (no 0 band) - that is how the bands are seeded from the old
// shared lists, so no score changes until someone edits them.
import { METRIC_INFO, TrackingMetric } from '../metrics/tracking-metrics';
import { C6_INFO } from '../../meeting-attendance/meeting-attendance';
import { UserRole } from '../../users/user.entity';

export const METRIC_PAGES_AUDIT = {
  VIEWED: 'performance_metric_page_viewed',
  EXPORTED: 'performance_metric_page_exported',
  BANDS_UPDATED: 'performance_metric_bands_updated',
  SWITCH_UPDATED: 'metric_pages_switch_updated',
} as const;

// Switch "metric_pages" = performance_tracking_settings.metricPagesRoles:
// the roles that may open the pages ([] = OFF). Choices: PM and Admin.
export const METRIC_PAGES_ROLE_CHOICES: UserRole[] = [UserRole.PROGRAM_MANAGER, UserRole.ADMIN];
// Who may edit the per-metric bands (when they can open the page).
export const METRIC_BANDS_EDIT_ROLES: UserRole[] = [UserRole.PROGRAM_MANAGER, UserRole.ADMIN];

export type PageMetric = TrackingMetric | 'C6';
// The 20 Weekly-figures codes (same order as the Weekly figures table).
export const PAGE_METRICS: PageMetric[] = ['D1', 'D2', 'D3', 'D4', 'Q1', 'Q2', 'Q3', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'O1', 'O2', 'O3', 'O4', 'O5', 'L1', 'L2'];

// Metrics that get a 1-5 score from bands. Q5/L5 are already 1-5 scores;
// O5, L1, L2 are never scored.
export const BANDED_METRICS: PageMetric[] = ['D1', 'D2', 'D3', 'D4', 'Q1', 'Q2', 'Q3', 'Q4', 'P1', 'P2', 'P3', 'P4', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'O1', 'O2', 'O3', 'O4', 'L3', 'L4'];

export type Bands = [number, number, number, number, number | null];

export const infoOf = (m: PageMetric) => (m === 'C6' ? C6_INFO : { metric: m, ...METRIC_INFO[m] });
export const higherIsBetter = (m: PageMetric) => infoOf(m).higherIsBetter;
export const isPercent = (m: PageMetric) => infoOf(m).unit === 'percent';

// The bands the old shared lists give a metric (what is seeded).
export function seedBands(metric: PageMetric, shared: { percentBands: number[]; breachBands: number[] }): Bands {
  if (isPercent(metric)) {
    const p = shared.percentBands;
    // Q3 (lower is better) was scored on 100 minus the value.
    return higherIsBetter(metric) ? [p[0], p[1], p[2], p[3], null] : [100 - p[0], 100 - p[1], 100 - p[2], 100 - p[3], null];
  }
  const b = shared.breachBands;
  return [b[0], b[1], b[2], b[3], null];
}

// Score 0-5 for a value.
export function scoreWithBands(metric: PageMetric, value: number, bands: Bands): number {
  const higher = higherIsBetter(metric);
  for (let i = 0; i < 5; i++) {
    const b = bands[i];
    if (b === null) return 1;
    if (higher ? value >= b : value <= b) return 5 - i;
  }
  return 0;
}

// The problem with a band list, or null when valid.
export function bandsProblem(metric: PageMetric, bands: unknown): string | null {
  if (!BANDED_METRICS.includes(metric)) return `${metric} is not scored, so it has no bands.`;
  if (!Array.isArray(bands) || bands.length !== 5) return 'Give 5 thresholds: for scores 5, 4, 3, 2 and 1 (the last may be empty).';
  const nums = bands.slice(0, 4);
  const last = bands[4];
  const ok = (x: unknown) => typeof x === 'number' && Number.isFinite(x) && Math.round(x * 100) === x * 100;
  if (!nums.every(ok) || (last !== null && !ok(last))) return 'Thresholds must be numbers with at most 2 decimals.';
  const list = (last === null ? nums : [...nums, last]) as number[];
  const max = isPercent(metric) ? 100 : 1000;
  if (list.some((x) => x < 0 || x > max)) return `Thresholds must be between 0 and ${max}.`;
  const higher = higherIsBetter(metric);
  if (list.some((x, i) => i > 0 && (higher ? x >= list[i - 1] : x <= list[i - 1]))) {
    return higher ? 'Higher is better here: each threshold must be lower than the one before (e.g. 95, 85, 70, 50, 30).' : 'Lower is better here: each threshold must be higher than the one before (e.g. 0, 1, 2, 3, 5).';
  }
  return null;
}

// What a page tells about a metric. `sources` are the data-capture counts
// the service fills in (keys of CAPTURE_SOURCES).
export interface MetricText {
  definition: string;
  measured: string[];
  automation: 'automated' | 'depends';
  dependsOn: string | null;
  sources: string[];
  missing: string[];
}

const QA_DEP = 'QA giving a verdict (Pass / Test failed / Not ready) in QA Review.';
export const METRIC_TEXT: Partial<Record<PageMetric, MetricText>> = {
  D1: {
    definition: 'Share of the person\'s QA Passes this week that they submitted to QA on or before the Due date in force at submission.',
    measured: [
      'On time ÷ QA Passes. Each QA round passed this week (task_qa_reviews: reviewType qa, status approved, reviewedAt in the week) is charged to whoever submitted it.',
      'On time = submitted (EAT day) on or before the Due date in force at submission (last Due date event before it, else the task\'s Due date). QA queue time is not charged. No Due date = late.',
      'Left out: tasks with an external blocker flag raised before the submission.',
    ],
    automation: 'depends',
    dependsOn: QA_DEP,
    sources: ['qaVerdicts', 'qaPasses', 'qaPending', 'passByStatus'],
    missing: [],
  },
  D2: {
    definition: 'Share of the person\'s assignments where they set their own Due date by the end of the next working day.',
    measured: [
      '(On time + already dated) ÷ assignments. Every assignment starts a clock: the Due date must be set by the end of dueDateWorkingDays (1) working day(s) after the assignment day, on the person\'s own calendar (weekend, holidays, leave).',
      'Tracked projects: only the assignee\'s own date (or their Confirm of a proposed one) counts. Never set = not set; a proposal never confirmed = not confirmed.',
      'Left out: tasks in Junk or Hold, dependency and design tasks, clocks stopped by reassigning before the deadline, deadlines not passed yet.',
      'Weekly figures: an assignment counts in the week of its deadline day (CC-010), so a Friday assignment counts in the week of its Monday deadline.',
    ],
    automation: 'automated',
    dependsOn: 'The developer setting (or confirming) the Due date on the task.',
    sources: ['assignments', 'dueDateEvents'],
    missing: [],
  },
  D3: {
    definition: 'Of the person\'s slipped tasks, the share where they raised a Risk flag at least 2 working days before the date.',
    measured: [
      'Warned ÷ slipped. Slipped = a late delivery (D1) or a later Due date change they started (D4) in the week.',
      'Warned = a Risk flag the assignee raised at least earlyWarningWorkingDays (2) working days before the committed date.',
    ],
    automation: 'depends',
    dependsOn: 'The developer raising a Risk flag on the task; also QA Passes (D1).',
    sources: ['riskFlags', 'qaPasses'],
    missing: [],
  },
  D4: {
    definition: 'Number of Due date changes the person started this week.',
    measured: [
      'Count of Due date changes after the first commitment, charged to whoever started them (an approved change request counts for the requester; PM/Admin direct changes never count).',
      'Setting a date the first time is not a change; clearing one is not either.',
      'Details: later/earlier, tasks moved dateMovesFlagCount (2)+ times, slippage from late deliveries.',
    ],
    automation: 'automated',
    dependsOn: null,
    sources: ['dueDateEvents'],
    missing: [],
  },
  Q1: {
    definition: 'Share of the person\'s tasks whose first QA verdict this week was Pass.',
    measured: [
      'Each task\'s first QA verdict (Pass, Test failed or Not ready) given this week, charged to its submitter. A Not ready caused by a declared dependency owned by someone else is skipped (setting on).',
    ],
    automation: 'depends',
    dependsOn: QA_DEP,
    sources: ['qaVerdicts', 'qaPending', 'passByStatus'],
    missing: [],
  },
  Q2: {
    definition: 'Like Q1, but Not ready never counts as a test: share of first tests (Pass or Test failed) that passed.',
    measured: ['Each task\'s first Pass or Test failed QA verdict given this week, charged to its submitter.'],
    automation: 'depends',
    dependsOn: QA_DEP,
    sources: ['qaVerdicts', 'qaPending', 'passByStatus'],
    missing: [],
  },
  Q3: {
    definition: 'Reopens after Pass charged to the person, per QA Pass of theirs this week.',
    measured: ['Reopens (PM/Admin "Reopen after Pass", with a reason) this week within reopenWindowDays (30) of the Pass ÷ the person\'s QA Passes this week.'],
    automation: 'depends',
    dependsOn: 'A PM/Admin using "Reopen after Pass"; QA Passes.',
    sources: ['reopens', 'qaPasses'],
    missing: [],
  },
  C1: {
    definition: 'Share of requests to the person answered within 4 of their working hours.',
    measured: [
      'Requests = "Ask" requests made to them on a task, and dependency tickets they own (not created by them). Answered = their reply, or the ticket resolved.',
      'Time counted in their own working hours (time zone, core hours, weekend, holidays, leave); target responseTargetWorkingHours (4). Unanswered ones count once past the target.',
    ],
    automation: 'depends',
    dependsOn: 'Someone using "Ask" on a task, or raising a dependency ticket.',
    sources: ['markedRequests', 'dependencyTickets'],
    missing: ['Questions asked in Teams chat, calls or email are not read.'],
  },
  C2: {
    definition: 'Working days other people\'s tasks sat blocked this week on something this person owns.',
    measured: [
      'For each task: the working days (of the waiting person) on which an internal Blocker flag naming this person as owner was open, or a dependency ticket they own was overdue. A day counts once per task; their own tasks and external owners never count.',
    ],
    automation: 'depends',
    dependsOn: 'Blocker flags naming an owner; dependency tickets with a due date.',
    sources: ['blockerFlagsWithOwner', 'dependencyTicketsOverdue'],
    missing: [],
  },
  C3: {
    definition: 'Share of the person\'s weekly-report deadlines (Thursday 15:30 EAT) met.',
    measured: [
      'Weeks whose deadline passed in the window; skipped if it fell on their leave, holiday or day off. Not submitted = late. One week is enough data. Person-level (not per project). Weeks of 02-11 and 09-11-2026 are not counted.',
    ],
    automation: 'depends',
    dependsOn: 'The person submitting "My weekly report".',
    sources: ['weeklyReports'],
    missing: [],
  },
  C4: {
    definition: 'Of the handovers the person gave that were decided this week, the share accepted.',
    measured: ['Owner handovers (Handover form) from this person, accepted ÷ (accepted + rejected) by the next owner this week. Cancelled ones are left out.'],
    automation: 'depends',
    dependsOn: 'Using the Handover form, and the next owner accepting or rejecting it.',
    sources: ['handoversDecided'],
    missing: [],
  },
  C5: {
    definition: 'Share of task-days where the person\'s active task had been updated within 2 working days.',
    measured: [
      'Each of their working days, each task they hold in Development, Failed or PM Feedback is one sample. Fresh = a status change or progress note by them, a move into an active status, or the assignment, within statusFreshWorkingDays (2) working days.',
    ],
    automation: 'automated',
    dependsOn: null,
    sources: ['statusEvents', 'progressNotes'],
    missing: [],
  },
  C6: {
    definition: 'Share of the person\'s tracked stand-ups this week attended on time.',
    measured: [
      'On time ÷ meetings (excused ones left out). Read from Microsoft Teams attendance reports (nightly import 01:30 EAT). Late = joined more than meetingLateMinutes after the start; short = stayed under meetingMinStayPercent; absent = did not join.',
      'Shown only - not part of the scores unless "Count C6 in scores" is on.',
    ],
    automation: 'automated',
    dependsOn: 'Excusing an absence is manual (PM, with a reason).',
    sources: ['meetingsImported', 'attendanceRows', 'excused'],
    missing: [],
  },
  O1: {
    definition: 'How long after a dependency went overdue the person raised a Blocker flag (median working days).',
    measured: [
      'Clock starts when a dependency ticket on their task goes overdue (blockerLagClockStart); stops at the first Blocker flag they raise, else the ticket\'s resolution, else now. A blocker raised without a ticket = 0 days.',
    ],
    automation: 'depends',
    dependsOn: 'Dependency tickets with a due date; developers raising Blocker flags.',
    sources: ['dependencyTicketsOverdue', 'blockerFlags'],
    missing: [],
  },
  O2: {
    definition: 'Average age, in working days, of Blocker flags on the person\'s tasks open at some point this week.',
    measured: ['Each Blocker flag on their tasks open during the week: working days from raised to cleared (or the end of the day).'],
    automation: 'depends',
    dependsOn: 'Blocker flags being raised and cleared.',
    sources: ['blockerFlags'],
    missing: [],
  },
  O3: {
    definition: 'How often others had to chase the person, per 10 of their tasks due this week.',
    measured: ['Chases (the "Chase" button) on their tasks this week ÷ tasks currently assigned to them with a Due date this week × chasesPerTasks (10).'],
    automation: 'depends',
    dependsOn: 'Someone pressing "Chase" on the task.',
    sources: ['chases'],
    missing: ['Follow-ups in Teams chat or calls are not read.'],
  },
  O4: {
    definition: 'QA escalations to the PM with an avoidable reason, per 10 of the person\'s decided QA rounds.',
    measured: ['Avoidable escalations ÷ their QA rounds decided this week (Pass, Test failed, Not ready or Escalated) × escalationsPerRounds (10). Avoidable comes from the reason QA picks.'],
    automation: 'depends',
    dependsOn: 'QA decisions, and QA picking an escalation reason.',
    sources: ['qaVerdicts', 'escalations'],
    missing: [],
  },
  O5: {
    definition: 'Improvements the person created that a PM accepted this week.',
    measured: ['Count of Improvement tasks they created that a PM accepted this week. Shown as a count - never scored.'],
    automation: 'depends',
    dependsOn: 'The developer logging an Improvement; the PM deciding on it.',
    sources: ['improvementsDecided'],
    missing: [],
  },
  L1: {
    definition: 'Share of the person\'s Feature tasks first submitted this week that carry a requirement ID.',
    measured: ['Feature tasks (not defects) first submitted to QA or Peer Review this week; counted if the Requirement ID is filled in. Never scored (optional field since 12-11-2026).'],
    automation: 'depends',
    dependsOn: 'The task typed as Feature and the Requirement ID filled in.',
    sources: ['typedTasks', 'featureTasks', 'featureWithRequirement'],
    missing: ['Untyped tasks are invisible to this metric.'],
  },
  L2: {
    definition: 'Share of the person\'s Feature and Improvement tasks first submitted this week with a client-impact statement of 20+ characters.',
    measured: ['Feature and Improvement tasks first submitted this week; counted if Client impact has 20 or more characters. Never scored (optional since 12-11-2026).'],
    automation: 'depends',
    dependsOn: 'The task typed as Feature/Improvement and Client impact filled in.',
    sources: ['typedTasks', 'featureImprovementWithImpact'],
    missing: ['Untyped tasks are invisible to this metric.'],
  },
};

// Data-capture counts for one project since go-live. $1 tenant, $2
// project, $3 go-live. Label + SQL returning one row { n }. EVERY query
// must use all of $1, $2 and $3 - Postgres refuses a query given more
// parameters than it uses (CC-011: qaPending used only $1-$2, so the D1,
// Q1 and Q2 pages returned 500). test/metric-pages.spec.ts checks this.
const T = `SELECT id FROM project_tasks WHERE "tenantId" = $1 AND "projectId" = $2 AND "dependencyTicketId" IS NULL AND "designHandoverId" IS NULL`;
export const CAPTURE_SOURCES: Record<string, { label: string; sql: string }> = {
  qaVerdicts: { label: 'QA verdicts given', sql: `SELECT count(*)::int AS n FROM task_qa_reviews WHERE "tenantId" = $1 AND "taskId" IN (${T}) AND "reviewType" = 'qa' AND status IN ('approved', 'rejected', 'not_ready', 'escalated') AND "reviewedAt" >= $3` },
  qaPasses: { label: 'QA Passes', sql: `SELECT count(*)::int AS n FROM task_qa_reviews WHERE "tenantId" = $1 AND "taskId" IN (${T}) AND "reviewType" = 'qa' AND status = 'approved' AND "reviewedAt" >= $3` },
  qaPending: { label: 'QA rounds still waiting for a verdict (all time)', sql: `SELECT count(*)::int AS n FROM task_qa_reviews WHERE "tenantId" = $1 AND "taskId" IN (${T}) AND "reviewType" = 'qa' AND status = 'pending' AND $3::timestamptz IS NOT NULL` },
  passByStatus: { label: 'Tasks moved to Pass by a plain status change (not a QA verdict)', sql: `SELECT count(*)::int AS n FROM task_status_events WHERE "tenantId" = $1 AND "taskId" IN (${T}) AND "toStatus" = 'Pass' AND "occurredAt" >= $3` },
  assignments: { label: 'Assignments recorded', sql: `SELECT count(*)::int AS n FROM task_commitment_events WHERE "tenantId" = $1 AND "taskId" IN (${T}) AND kind = 'assigned' AND "occurredAt" >= $3` },
  dueDateEvents: { label: 'Due date events recorded', sql: `SELECT count(*)::int AS n FROM task_commitment_events WHERE "tenantId" = $1 AND "taskId" IN (${T}) AND kind IN ('due_set', 'due_changed', 'due_cleared', 'due_committed') AND "occurredAt" >= $3` },
  riskFlags: { label: 'Risk flags raised', sql: `SELECT count(*)::int AS n FROM task_flags WHERE "tenantId" = $1 AND "taskId" IN (${T}) AND kind = 'risk' AND "setAt" >= $3` },
  blockerFlags: { label: 'Blocker flags raised', sql: `SELECT count(*)::int AS n FROM task_flags WHERE "tenantId" = $1 AND "taskId" IN (${T}) AND kind = 'blocker' AND "setAt" >= $3` },
  blockerFlagsWithOwner: { label: 'Internal Blocker flags naming an owner', sql: `SELECT count(*)::int AS n FROM task_flags WHERE "tenantId" = $1 AND "taskId" IN (${T}) AND kind = 'blocker' AND NOT external AND "blockingOwnerUserId" IS NOT NULL AND "setAt" >= $3` },
  dependencyTickets: { label: 'Dependency tickets raised', sql: `SELECT count(*)::int AS n FROM task_dependency_tickets WHERE "tenantId" = $1 AND "parentTaskId" IN (${T}) AND "createdAt" >= $3` },
  dependencyTicketsOverdue: { label: 'Dependency tickets that went overdue', sql: `SELECT count(*)::int AS n FROM task_dependency_tickets WHERE "tenantId" = $1 AND "parentTaskId" IN (${T}) AND "overdueAt" IS NOT NULL AND "createdAt" >= $3` },
  markedRequests: { label: '"Ask" requests on tasks', sql: `SELECT count(*)::int AS n FROM task_requests WHERE "tenantId" = $1 AND "taskId" IN (${T}) AND source = 'request' AND "requestedAt" >= $3` },
  chases: { label: 'Chases', sql: `SELECT count(*)::int AS n FROM task_chases WHERE "tenantId" = $1 AND "taskId" IN (${T}) AND "createdAt" >= $3` },
  progressNotes: { label: 'Progress notes', sql: `SELECT count(*)::int AS n FROM task_progress_notes WHERE "tenantId" = $1 AND "taskId" IN (${T}) AND "createdAt" >= $3` },
  statusEvents: { label: 'Status changes', sql: `SELECT count(*)::int AS n FROM task_status_events WHERE "tenantId" = $1 AND "taskId" IN (${T}) AND "occurredAt" >= $3` },
  reopens: { label: 'Reopens after Pass', sql: `SELECT count(*)::int AS n FROM task_reopens WHERE "tenantId" = $1 AND "taskId" IN (${T}) AND "reopenedAt" >= $3` },
  handoversDecided: { label: 'Handovers accepted or rejected', sql: `SELECT count(*)::int AS n FROM task_handovers WHERE "tenantId" = $1 AND "projectId" = $2 AND kind = 'owner' AND status IN ('accepted', 'rejected') AND "decidedAt" >= $3` },
  weeklyReports: { label: 'Weekly reports submitted (everyone, all projects)', sql: `SELECT count(*)::int AS n FROM weekly_status_reports WHERE "tenantId" = $1 AND $2::int IS NOT NULL AND "submittedAt" >= $3` },
  escalations: { label: 'QA escalations with a reason', sql: `SELECT count(*)::int AS n FROM task_qa_reviews WHERE "tenantId" = $1 AND "taskId" IN (${T}) AND status = 'escalated' AND "escalationReasonCode" IS NOT NULL AND "reviewedAt" >= $3` },
  improvementsDecided: { label: 'Improvements decided by a PM', sql: `SELECT count(*)::int AS n FROM project_tasks WHERE "tenantId" = $1 AND "projectId" = $2 AND "taskType" = 'improvement' AND "improvementDecidedAt" >= $3` },
  typedTasks: { label: 'Tasks with a type (of all tasks)', sql: `SELECT count(*) FILTER (WHERE "taskType" IS NOT NULL)::int AS n, count(*)::int AS "of" FROM project_tasks WHERE "tenantId" = $1 AND "projectId" = $2 AND $3::timestamptz IS NOT NULL` },
  featureTasks: { label: 'Feature tasks (all time)', sql: `SELECT count(*)::int AS n FROM project_tasks WHERE "tenantId" = $1 AND "projectId" = $2 AND "taskType" = 'feature' AND $3::timestamptz IS NOT NULL` },
  featureWithRequirement: { label: 'Feature tasks with a Requirement ID (all time)', sql: `SELECT count(*)::int AS n FROM project_tasks WHERE "tenantId" = $1 AND "projectId" = $2 AND "taskType" = 'feature' AND coalesce(trim("requirementId"), '') <> '' AND $3::timestamptz IS NOT NULL` },
  featureImprovementWithImpact: { label: 'Feature/Improvement tasks with a client impact of 20+ characters (all time)', sql: `SELECT count(*) FILTER (WHERE length(trim(coalesce("clientImpact", ''))) >= 20)::int AS n, count(*)::int AS "of" FROM project_tasks WHERE "tenantId" = $1 AND "projectId" = $2 AND "taskType" IN ('feature', 'improvement') AND $3::timestamptz IS NOT NULL` },
  meetingsImported: { label: 'Stand-ups imported (all C6 projects)', sql: `SELECT count(*)::int AS n FROM meeting_occurrences WHERE "tenantId" = $1 AND $2::int IS NOT NULL AND status = 'imported' AND "startAt" >= $3` },
  attendanceRows: { label: 'Attendance records (all C6 projects)', sql: `SELECT count(*)::int AS n FROM meeting_attendance a JOIN meeting_occurrences o ON o.id = a."occurrenceId" WHERE a."tenantId" = $1 AND $2::int IS NOT NULL AND o."startAt" >= $3` },
  excused: { label: 'Excused meetings', sql: `SELECT count(*)::int AS n FROM meeting_attendance a JOIN meeting_occurrences o ON o.id = a."occurrenceId" WHERE a."tenantId" = $1 AND $2::int IS NOT NULL AND a.excused AND o."startAt" >= $3` },
};
