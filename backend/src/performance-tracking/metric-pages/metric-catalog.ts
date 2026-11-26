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
  // CC-015 (26-11-2026): who acts and what to do for a value to appear -
  // shown on the page, in the Weekly figures legend and under "n/a".
  // automation: the user's tagging - 'depends' = "Needs a person" (D1, Q1,
  // Q2, Q3, C4, O4, O5), the rest "Automatic".
  toGetValue: string;
  notScored?: boolean;
  sources: string[];
  missing: string[];
}

// CC-013 (26-11-2026): plain-English rewrite - one short sentence per
// definition (max 20 words, talks to the person), 2-4 bullets per "How it
// is measured" (what counts, what doesn't, one example). Text only: the
// numbers quoted (1 day, 2 days, 4 hours, 30 days, 10, 2 minutes, 50%) are
// the prod settings on 26-11-2026 - update this text if a setting changes.
const QA_DEP = 'QA giving a verdict (Pass, Test failed or Not ready) in QA Review.';
export const METRIC_TEXT: Partial<Record<PageMetric, MetricText>> = {
  D1: {
    definition: 'Of your tasks QA passed this week, how many you sent to QA on or before the due date.',
    measured: [
      'Counts: every QA pass this week, for the person who sent the task to QA. The due date used is the one the task had on the day you sent it.',
      'Time waiting in the QA queue is not held against you. A task with no due date counts as late.',
      'Does not count: tasks with an external Blocker flag raised before you sent them to QA.',
      'Example: QA passed 5 of your tasks; 4 were sent on time = 80%.',
    ],
    automation: 'depends',
    dependsOn: QA_DEP,
    sources: ['qaVerdicts', 'qaPasses', 'qaPending', 'passByStatus'],
    toGetValue: 'QA records Pass or Fail on every task you send to QA.',
    missing: [],
  },
  D2: {
    definition: 'How often you set your own due date by the end of the next working day after getting a task.',
    measured: [
      'Counts: every task assigned to you. Working days follow your own calendar (weekends, holidays and leave are skipped). Each task counts in the week of its deadline, so a Friday task counts in the week of its Monday deadline.',
      'Only your own date counts, or you pressing Confirm on a date someone proposed. A proposed date you never confirm counts as missed.',
      'Does not count: Junk or Hold tasks, dependency and design tasks, tasks moved to someone else before your deadline, and deadlines not reached yet.',
      'Example: you got 5 tasks and set a date in time on 4 = 80%.',
    ],
    automation: 'automated',
    dependsOn: 'You setting (or confirming) the due date on the task.',
    sources: ['assignments', 'dueDateEvents'],
    toGetValue: 'You set or confirm a due date on each task assigned to you.',
    missing: [],
  },
  D3: {
    definition: 'When your task slips, how often you raised a Risk flag at least 2 working days before the due date.',
    measured: [
      'Slipped: QA passed the task this week but you sent it late (see D1), or you moved its due date later this week (see D4).',
      'Warned: you raised a Risk flag yourself at least 2 working days before the due date the task had then.',
      'Example: 4 of your tasks slipped; you warned early on 1 = 25%.',
    ],
    automation: 'automated',
    dependsOn: 'You raising a Risk flag on the task; also QA passes (D1).',
    sources: ['riskFlags', 'qaPasses'],
    toGetValue: 'It appears once a task of yours slips; you warn by raising a Risk flag early.',
    missing: [],
  },
  D4: {
    definition: 'How many due date changes you started this week, after the first date was set.',
    measured: [
      'Counts: each due date change you made, and each change request of yours that was approved.',
      'Does not count: setting the first date, clearing a date, or changes a PM or Admin made directly.',
      'Details also show: later vs earlier moves, tasks moved 2 or more times, and days lost to late deliveries.',
      'Example: you moved one task\'s date twice and another once = 3. Lower is better.',
    ],
    automation: 'automated',
    dependsOn: null,
    sources: ['dueDateEvents'],
    toGetValue: 'Nothing extra: due date changes are counted as they happen.',
    missing: [],
  },
  Q1: {
    definition: 'Of your tasks that got their first QA verdict this week, how many passed first time.',
    measured: [
      'Counts: the first QA verdict on each task (Pass, Test failed or Not ready), given this week, for the person who sent it to QA.',
      'Does not count: a Not ready caused by a dependency someone else owns (when that setting is on).',
      'Example: 5 of your tasks got their first verdict; 3 were Pass = 60%.',
    ],
    automation: 'depends',
    dependsOn: QA_DEP,
    sources: ['qaVerdicts', 'qaPending', 'passByStatus'],
    toGetValue: 'QA records a verdict (Pass, Test failed or Not ready) on every task you send to QA.',
    missing: [],
  },
  Q2: {
    definition: 'Like Q1, but Not ready is ignored: of your tasks first tested this week, how many passed.',
    measured: [
      'Counts: the first Pass or Test failed verdict on each task, given this week, for the person who sent it to QA.',
      'Does not count: Not ready verdicts.',
      'Example: 5 of your tasks were tested for the first time; 4 passed = 80%.',
    ],
    automation: 'depends',
    dependsOn: QA_DEP,
    sources: ['qaVerdicts', 'qaPending', 'passByStatus'],
    toGetValue: 'QA records Pass or Test failed on every task you send to QA.',
    missing: [],
  },
  Q3: {
    definition: 'Your tasks reopened after a Pass this week, as a percent of your QA passes this week.',
    measured: [
      'Counts: each "Reopen after Pass" by a PM or Admin this week that is held against you, if it is within 30 days of the Pass.',
      'Divided by your QA passes this week. The reopened task may have passed in an earlier week, so this can go over 100%.',
      'Example: QA passed 10 of your tasks; 1 task was reopened = 10%. Lower is better.',
    ],
    automation: 'depends',
    dependsOn: 'A PM or Admin using "Reopen after Pass"; QA passes.',
    sources: ['reopens', 'qaPasses'],
    toGetValue: 'QA records Pass on your tasks; a PM or Admin uses Reopen after Pass if one comes back.',
    missing: [],
  },
  C1: {
    definition: 'How often you answered requests sent to you within 4 of your working hours.',
    measured: [
      'Counts: "Ask" requests to you on a task, and dependency tickets you own that someone else raised. Answered = you reply, or the ticket is resolved.',
      'Time runs only in your working hours (your time zone and core hours; weekends, holidays and leave are skipped).',
      'Not answered yet: left out until 4 working hours pass, then it counts as late.',
      'Example: 5 requests; you answered 4 within 4 working hours = 80%.',
    ],
    automation: 'automated',
    dependsOn: 'Someone using "Ask" on a task, or raising a dependency ticket.',
    sources: ['markedRequests', 'dependencyTickets'],
    toGetValue: 'Others use Ask on a task or raise a dependency ticket for you; you reply in the tracker.',
    missing: ['Questions asked in Teams chat, calls or email are not seen.'],
  },
  C2: {
    definition: 'Working days other people\'s tasks were stuck this week, waiting on something you own.',
    measured: [
      'Counts: each working day a task was held up by a Blocker flag naming you as owner, or by an overdue dependency ticket you own.',
      'Days follow the waiting person\'s working days. A day counts once per task, even if both apply.',
      'Does not count: your own tasks, and Blocker flags marked external.',
      'Example: 2 tasks each waited 3 days on your ticket = 6. Lower is better.',
    ],
    automation: 'automated',
    dependsOn: 'Blocker flags that name an owner; dependency tickets with a due date.',
    sources: ['blockerFlagsWithOwner', 'dependencyTicketsOverdue'],
    toGetValue: 'People name you as owner on a Blocker flag, or your dependency tickets go past their due date.',
    missing: [],
  },
  C3: {
    definition: 'How often you sent your weekly report by the Thursday 15:30 EAT deadline.',
    measured: [
      'Counts: each week whose deadline has passed. A report never sent counts as late. Counted for you as a person, not per project; one week is enough.',
      'Does not count: a deadline that falls on your leave, holiday or day off, and the weeks of 02-11-2026 and 09-11-2026.',
      'Example: 4 weeks; you were on time in 3 = 75%.',
    ],
    automation: 'automated',
    dependsOn: 'You sending "My weekly report".',
    sources: ['weeklyReports'],
    toGetValue: 'You submit My weekly report before the Thursday 15:30 EAT deadline.',
    missing: [],
  },
  C4: {
    definition: 'Of your handovers decided this week, how many the next owner accepted.',
    measured: [
      'Counts: owner handovers you sent with the Handover form that the next owner accepted or rejected this week.',
      'Does not count: cancelled handovers, or ones still waiting for a decision.',
      'Example: 3 handovers decided; 2 accepted = 67%.',
    ],
    automation: 'depends',
    dependsOn: 'Using the Handover form, and the next owner accepting or rejecting it.',
    sources: ['handoversDecided'],
    toGetValue: 'You use the Handover form, and the next owner accepts or rejects it.',
    missing: [],
  },
  C5: {
    definition: 'How often your active tasks had a fresh update within the last 2 working days.',
    measured: [
      'Counts: on each of your working days, each task you hold in Development, Failed or PM Feedback is checked once.',
      'Fresh = in the last 2 working days you changed its status or added a progress note, it moved into an active status, or it was assigned to you.',
      'Example: 2 tasks over 5 days = 10 checks; 8 were fresh = 80%.',
    ],
    automation: 'automated',
    dependsOn: null,
    sources: ['statusEvents', 'progressNotes'],
    toGetValue: 'It appears when you hold tasks in Development, Failed or PM Feedback.',
    missing: [],
  },
  C6: {
    definition: 'How often you joined your tracked stand-ups on time this week.',
    measured: [
      'Read each night at 01:30 EAT from Microsoft Teams attendance. Late = joined more than 2 minutes after the start; short = stayed under 50% of it; absent = did not join.',
      'Does not count: meetings a PM excused. Shown only, not in scores, unless "Count C6 in scores" is on.',
      'Example: 5 stand-ups, 1 excused; on time in 3 of the other 4 = 75%.',
    ],
    automation: 'automated',
    dependsOn: 'A PM excusing an absence, with a reason (manual).',
    sources: ['meetingsImported', 'attendanceRows', 'excused'],
    toGetValue: 'A PM switches C6 on for the project; Teams attendance is then read each night.',
    missing: [],
  },
  O1: {
    definition: 'When a dependency on your task goes overdue, how many working days until you raise a Blocker flag.',
    measured: [
      'The clock starts when a dependency ticket on your task goes overdue. It stops when you raise a Blocker flag, or the ticket is resolved, or at the end of the week (or now, if the week is not over).',
      'A Blocker flag you raise with no dependency ticket counts as 0 days.',
      'The figure is the middle value (median). Example: waits of 0, 1 and 4 days = 1. Lower is better.',
    ],
    automation: 'automated',
    dependsOn: 'Dependency tickets with a due date; you raising Blocker flags.',
    sources: ['dependencyTicketsOverdue', 'blockerFlags'],
    toGetValue: 'It appears when a dependency on your task goes overdue, or you raise a Blocker flag.',
    missing: [],
  },
  O2: {
    definition: 'On average, how many working days the Blocker flags on your tasks have been open.',
    measured: [
      'Counts: every Blocker flag on your tasks that was open at any time this week.',
      'Age = working days from raised to cleared; if still open, up to the end of the week (or now, if the week is not over).',
      'Example: two flags, open 1 and 3 days = 2. Lower is better.',
    ],
    automation: 'automated',
    dependsOn: 'Blocker flags being raised and cleared.',
    sources: ['blockerFlags'],
    toGetValue: 'It appears when a Blocker flag is raised on one of your tasks.',
    missing: [],
  },
  O3: {
    definition: 'How often others pressed Chase on your tasks, per 10 of your tasks due this week.',
    measured: [
      'Counts: Chase button presses on your tasks this week.',
      'Divided by the tasks assigned to you now with a due date this week, then times 10.',
      'Example: 2 chases and 5 tasks due = 2 ÷ 5 × 10 = 4. Lower is better.',
    ],
    automation: 'automated',
    dependsOn: 'Someone pressing "Chase" on the task.',
    sources: ['chases'],
    toGetValue: 'It appears when you have tasks due this week; others press Chase to follow up.',
    missing: ['Follow-ups in Teams chat or calls are not seen.'],
  },
  O4: {
    definition: 'How often QA had to go to the PM about your task for a reason you could have avoided.',
    measured: [
      'Counts QA escalations with an "avoidable" reason.',
      'Shown per 10 QA checks of your tasks this week.',
      'Example: 1 avoidable escalation in 5 QA checks = 2 per 10. Lower is better.',
    ],
    automation: 'depends',
    dependsOn: 'QA decisions, and QA picking an escalation reason.',
    sources: ['qaVerdicts', 'escalations'],
    toGetValue: 'QA records decisions on your tasks and picks a reason when escalating to the PM.',
    missing: [],
  },
  O5: {
    definition: 'How many Improvement tasks you created were accepted by a PM this week.',
    measured: [
      'Counts: Improvement tasks you created that a PM accepted this week.',
      'Does not count: Improvements turned down or not decided yet. Shown as a number, never scored.',
      'Example: a PM accepted 2 of your Improvements this week = 2.',
    ],
    automation: 'depends',
    dependsOn: 'You logging an Improvement; a PM deciding on it.',
    sources: ['improvementsDecided'],
    toGetValue: 'You log Improvement tasks, and a PM accepts or turns them down.',
    notScored: true,
    missing: [],
  },
  L1: {
    definition: 'Of your Feature tasks first sent to QA or Peer Review this week, how many have a Requirement ID.',
    measured: [
      'Counts: Feature tasks (not defects) first sent to QA or Peer Review this week. Requirement ID filled in = counted.',
      'Shown only, never scored (the field is optional since 12-11-2026).',
      'Example: you sent 4 Feature tasks; 3 have a Requirement ID = 75%.',
    ],
    automation: 'automated',
    dependsOn: 'The task set as a Feature, and the Requirement ID filled in.',
    sources: ['typedTasks', 'featureTasks', 'featureWithRequirement'],
    toGetValue: 'You set the task type to Feature and fill in the Requirement ID.',
    notScored: true,
    missing: ['Tasks with no type set are not seen.'],
  },
  L2: {
    definition: 'Of your Feature and Improvement tasks first sent this week, how many explain the client impact (20+ characters).',
    measured: [
      'Counts: Feature and Improvement tasks (not defects) first sent to QA or Peer Review this week. Client impact of 20 or more characters = counted.',
      'Shown only, never scored (the field is optional since 12-11-2026).',
      'Example: you sent 5 such tasks; 4 explain the client impact = 80%.',
    ],
    automation: 'automated',
    dependsOn: 'The task set as a Feature or Improvement, and Client impact filled in.',
    sources: ['typedTasks', 'featureImprovementWithImpact'],
    toGetValue: 'You set the task type to Feature or Improvement and fill in Client impact.',
    notScored: true,
    missing: ['Tasks with no type set are not seen.'],
  },
};

// CC-016 (26-11-2026): on a project with switch qa_auto_verdict on, QA's
// verdict comes from a one-click Pass / Fail, so these show "Automatic".
export const QA_AUTO_VERDICT_METRICS: PageMetric[] = ['D1', 'Q1', 'Q2', 'Q3'];
export function automationFor(metric: PageMetric, qaAutoVerdictOn: boolean): MetricText['automation'] | null {
  if (qaAutoVerdictOn && QA_AUTO_VERDICT_METRICS.includes(metric)) return 'automated';
  return METRIC_TEXT[metric]?.automation ?? null;
}

// Data-capture counts for one project since go-live. $1 tenant, $2
// project, $3 go-live. Label + SQL returning one row { n }. EVERY query
// must use all of $1, $2 and $3 - Postgres refuses a query given more
// parameters than it uses (CC-011: qaPending used only $1-$2, so the D1,
// Q1 and Q2 pages returned 500). test/metric-pages.spec.ts checks this.
const T = `SELECT id FROM project_tasks WHERE "tenantId" = $1 AND "projectId" = $2 AND "dependencyTicketId" IS NULL AND "designHandoverId" IS NULL`;
export const CAPTURE_SOURCES: Record<string, { label: string; sql: string }> = {
  qaVerdicts: { label: 'QA verdicts given', sql: `SELECT count(*)::int AS n FROM task_qa_reviews WHERE "tenantId" = $1 AND "taskId" IN (${T}) AND "reviewType" = 'qa' AND status IN ('approved', 'rejected', 'not_ready', 'escalated') AND "reviewedAt" >= $3` },
  qaPasses: { label: 'QA Passes', sql: `SELECT count(*)::int AS n FROM task_qa_reviews WHERE "tenantId" = $1 AND "taskId" IN (${T}) AND "reviewType" = 'qa' AND status = 'approved' AND "reviewedAt" >= $3` },
  qaPending: { label: 'QA checks still waiting for a verdict (all time)', sql: `SELECT count(*)::int AS n FROM task_qa_reviews WHERE "tenantId" = $1 AND "taskId" IN (${T}) AND "reviewType" = 'qa' AND status = 'pending' AND $3::timestamptz IS NOT NULL` },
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
