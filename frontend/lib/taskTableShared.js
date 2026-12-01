// Shared between DeveloperTaskWorkboard (My Tasks) and TeamTaskWorkboard
// (Team Tasks) - the task status vocabulary, which statuses count as
// "done" (hidden by default, toggled via "Show completed tasks"), and the
// row-tint/legend color mapping, so the two tables can never visually
// drift apart from each other.

// Mirrors TASK_STATUSES on the backend (task-status-percent.entity.ts) -
// the two Released statuses are dormant (no code path sets them anymore)
// but existing tasks can still carry one, so they stay selectable here.
export const TASK_STATUSES = [
  'Development',
  'Feedback',
  'Re-Feedback',
  'Peer Review',
  'Re-Peer-Review',
  // PM review gate (2026-10-13) - see backend/src/tasks/pm-review.ts.
  'Pending PM Review',
  'PM Feedback',
  // Return to QA (2026-10-18) - see backend/src/tasks/return-to-qa.ts.
  'Returned to QA',
  // QA could not start testing (2026-10-27) - see backend/src/tasks/qa-not-ready.ts.
  'Not Ready for Testing',
  // Disputed defect, waiting for the PM (2026-10-27) - see backend/src/tasks/defect-triage.ts.
  'Disputed',
  'Escalated',
  'Failed',
  'Pass',
  'Junk',
  'Hold',
  'Closed',
  'Released - No Showstoppers',
  'Released - With Showstoppers',
];

// Tasks in these statuses are done - they stay in the table forever
// (nothing ever deletes/archives a task). Hidden by default; the "Show
// completed tasks" toggle reveals them. Mirrors COMPLETED_STATUSES on the
// backend (TasksService) - keep both lists in sync by hand, there's no
// shared constants module across frontend/backend in this codebase. Junk
// is terminal (a PM closed it, nothing left to do) so it's grouped here
// too - Escalated is not, since it's still awaiting a PM decision.
export const COMPLETED_STATUSES = ['Pass', 'Junk', 'Released - No Showstoppers', 'Released - With Showstoppers'];

// PM/Admin can force any task to Hold or Closed from any status (added
// 2026-09) - neither is "completed" (Hold is a pause, expected to resume;
// Closed is a force-end, not a resolution), so they get their own
// "hidden by default, toggle to reveal" pair, independent of
// COMPLETED_STATUSES/"Show completed tasks" above. Mirrors
// HOLD_CLOSED_STATUSES on the backend (TasksService) - keep in sync by
// hand, same as COMPLETED_STATUSES.
export const HOLD_CLOSED_STATUSES = ['Hold', 'Closed'];

// Junk (2026-10-09): a ticket created by mistake. The backend leaves it
// out of every list and count for every role (JUNK_STATUS in
// TasksService); it only shows on the Junk list page (/tasks/junk) and on
// the task page for leadership.
export const JUNK_STATUS = 'Junk';

// Display text for a task status. The stored/API value stays 'Escalated'
// (filters, colors, backend checks all key off it) - only what users read
// is "Intervention" (renamed 2026-10, label-only per the user).
const STATUS_LABELS = { Escalated: 'Intervention' };

// Pass the task as the second argument where it's at hand: a dependency
// task (task.dependencyTicketId set, 2026-11-05) is worked in Development,
// which its people read as "In progress" - label only, no new status.
export function statusLabel(status, task) {
  if (task?.dependencyTicketId != null && status === 'Development') return 'In progress';
  return STATUS_LABELS[status] || status;
}

// `swatch` is the light row tint; `dot` is the same status's solid hue
// (the tile rail colour), which the legend draws as the visible dot with
// the tint as a ring (StatusLegend in components/taskViews/TaskSections.js)
// - the tints alone were too faint to see (2026-10-07). Junk gets a darker
// grey than Development so the two dots can be told apart.
export const LEGEND_ITEMS = [
  { label: 'Development', swatch: 'var(--color-slate-tint)', dot: 'var(--color-slate)' },
  { label: 'Feedback / Re-Feedback', swatch: 'var(--color-plum-tint)', dot: 'var(--color-plum)' },
  { label: statusLabel('Escalated'), swatch: 'var(--color-amber-tint)', dot: 'var(--color-amber)' },
  { label: 'Pass', swatch: 'var(--color-moss-tint)', dot: 'var(--color-moss)' },
  { label: 'Failed / Released - With Showstoppers', swatch: 'var(--color-red-tint)', dot: 'var(--color-red)' },
  { label: 'Junk', swatch: 'var(--color-slate-tint)', dot: 'var(--ds-color-gray-700)' },
  { label: 'Released - No Showstoppers', swatch: 'var(--color-teal-tint)', dot: 'var(--color-teal)' },
  // Hold/Closed use --ds-* tokens directly rather than adding new legacy
  // --color-* aliases (STYLE.md: new values target --ds-* tokens, the
  // existing rowTint*/rail*/STATUS_BADGE_STYLE entries above are already
  // using every one of the 6 legacy hues this app has).
  { label: 'Hold', swatch: 'var(--status-hold-tint, var(--ds-color-info-tint))', dot: 'var(--status-hold, var(--ds-color-info))' },
  { label: 'Closed', swatch: 'var(--ds-color-gray-300)', dot: 'var(--ds-color-gray-500)' },
  // PM review gate (2026-10-13) - --ds-* tokens, same reason as Hold/Closed.
  // Disputed (2026-10-27) shares Pending PM Review's hue - both wait for a PM.
  { label: 'Pending PM Review / Disputed', swatch: 'var(--ds-color-warning-tint)', dot: 'var(--ds-color-warning)' },
  // Not Ready for Testing (2026-10-27) shares PM Feedback's hue - both are
  // "sent back to the developer, not a QA rejection".
  { label: 'PM Feedback / Not Ready for Testing', swatch: 'var(--ds-color-error-tint)', dot: 'var(--ds-color-error)' },
  // Return to QA (2026-10-18) - --ds-* tokens, same reason as Hold/Closed.
  { label: 'Returned to QA', swatch: 'var(--status-returned-tint, var(--ds-color-primary-100))', dot: 'var(--status-returned, var(--ds-color-primary-500))' },
];

// Status is expressed as row background color in every task list except
// Team Tasks, which also shows a colored Status badge (see
// statusBadgeStyle below) - confirmed with the user 2026-09, scoped to
// Team Tasks only for now. Takes the importing component's own `styles`
// (issues.module.css) import so the returned class names resolve against
// that module instance.
export function buildRowTintClass(styles) {
  return {
    Feedback: styles.rowTintPlum,
    'Re-Feedback': styles.rowTintPlum,
    Escalated: styles.rowTintAmber,
    Pass: styles.rowTintMoss,
    Failed: styles.rowTintRed,
    Junk: styles.rowTintSlate,
    'Released - With Showstoppers': styles.rowTintRed,
    'Released - No Showstoppers': styles.rowTintTeal,
    Hold: styles.rowTintHold,
    Closed: styles.rowTintClosed,
    'Pending PM Review': styles.rowTintPmReview,
    Disputed: styles.rowTintPmReview,
    'PM Feedback': styles.rowTintPmFeedback,
    'Not Ready for Testing': styles.rowTintPmFeedback,
    'Returned to QA': styles.rowTintReturnedToQa,
  };
}

// Same status->color mapping as buildRowTintClass above, but for Team
// Tasks' tile/card view (a left rail accent instead of a full-row tint) -
// same reasoning, takes the importing component's own styles import.
export function buildRowRailClass(styles) {
  return {
    Feedback: styles.railPlum,
    'Re-Feedback': styles.railPlum,
    Escalated: styles.railAmber,
    Pass: styles.railMoss,
    Failed: styles.railRed,
    Junk: styles.railSlate,
    'Released - With Showstoppers': styles.railRed,
    'Released - No Showstoppers': styles.railTeal,
    Hold: styles.railHold,
    Closed: styles.railClosed,
    'Pending PM Review': styles.railPmReview,
    Disputed: styles.railPmReview,
    'PM Feedback': styles.railPmFeedback,
    'Not Ready for Testing': styles.railPmFeedback,
    'Returned to QA': styles.railReturnedToQa,
  };
}

// Same status->color grouping as buildRowTintClass/buildRowRailClass above,
// for Team Tasks' colored Status badge (table column + tile) - an inline
// style object rather than a CSS module class, since these pair a tint
// background with a matching dark foreground rather than reusing an
// existing class. Development (and any unrecognized status) falls through
// to the same neutral slate LEGEND_ITEMS gives it.
const STATUS_BADGE_STYLE = {
  Feedback: { background: 'var(--color-plum-tint)', color: 'var(--color-plum-dark)' },
  'Re-Feedback': { background: 'var(--color-plum-tint)', color: 'var(--color-plum-dark)' },
  Escalated: { background: 'var(--color-amber-tint)', color: 'var(--color-amber-dark)' },
  Pass: { background: 'var(--color-moss-tint)', color: 'var(--color-moss-dark)' },
  Failed: { background: 'var(--color-red-tint)', color: 'var(--color-red-dark)' },
  Junk: { background: 'var(--color-slate-tint)', color: 'var(--color-ink-soft)' },
  'Released - With Showstoppers': { background: 'var(--color-red-tint)', color: 'var(--color-red-dark)' },
  'Released - No Showstoppers': { background: 'var(--color-teal-tint)', color: 'var(--color-teal-dark)' },
  // --ds-* tokens directly (not a new legacy --color-* alias) per
  // STYLE.md - see the LEGEND_ITEMS comment above.
  Hold: { background: 'var(--status-hold-tint, var(--ds-color-info-tint))', color: 'var(--status-hold-text, var(--ds-color-info-dark))' },
  Closed: { background: 'var(--ds-color-gray-300)', color: 'var(--ds-text-primary)' },
  // PM review gate (2026-10-13) - mirrored in tasks/[id].js's STATUS_COLOR.
  'Pending PM Review': { background: 'var(--ds-color-warning-tint)', color: 'var(--ds-color-warning-dark)' },
  Disputed: { background: 'var(--ds-color-warning-tint)', color: 'var(--ds-color-warning-dark)' },
  'PM Feedback': { background: 'var(--ds-color-error-tint)', color: 'var(--ds-color-error-dark)' },
  'Returned to QA': { background: 'var(--status-returned-tint, var(--ds-color-primary-100))', color: 'var(--status-returned-text, var(--ds-color-primary-800))' },
  'Not Ready for Testing': { background: 'var(--ds-color-error-tint)', color: 'var(--ds-color-error-dark)' },
};

export function statusBadgeStyle(status) {
  return STATUS_BADGE_STYLE[status] || { background: 'var(--color-slate-tint)', color: 'var(--color-ink-soft)' };
}

// Team Tasks' status tabs (TeamTaskWorkboard.js) - mostly one tab per
// LEGEND_ITEMS entry above, plus 'All', except that Development and
// Failed/Released - With Showstoppers share one "Development / Failed" tab
// so PM sees everything a developer is currently expected to work on as
// one number (confirmed with the user 2026-09), and Feedback/Re-Feedback's
// tab is labeled just "QA". `statuses` is what gets comma-joined and sent
// to GET /tasks/team's `status` param.
export const STATUS_TAB_GROUPS = [
  { key: 'All', label: 'All', statuses: [] },
  {
    key: 'DevelopmentFailed',
    label: 'Development / Failed',
    // PM Feedback: the PM sent it back - the developer's to work on too.
    // Not Ready for Testing (2026-10-27): QA could not test it - same.
    statuses: ['Development', 'Failed', 'Released - With Showstoppers', 'PM Feedback', 'Not Ready for Testing'],
  },
  // PM review gate (2026-10-13) - waiting for a Program Manager before QA.
  { key: 'PmReview', label: 'PM Review', statuses: ['Pending PM Review'] },
  // Defect triage (2026-10-27) - a disputed defect waiting for the PM.
  { key: 'Disputed', label: 'Disputed', statuses: ['Disputed'] },
  { key: 'Feedback', label: 'QA', statuses: ['Feedback', 'Re-Feedback'] },
  // Return to QA (2026-10-18) - a PM sent it back to QA.
  { key: 'ReturnedToQa', label: 'Returned to QA', statuses: ['Returned to QA'] },
  { key: 'Escalated', label: statusLabel('Escalated'), statuses: ['Escalated'] },
  { key: 'Pass', label: 'Pass', statuses: ['Pass'] },
  { key: 'ReleasedNoShowstoppers', label: 'Released - No Showstoppers', statuses: ['Released - No Showstoppers'] },
  { key: 'Hold', label: 'Hold', statuses: ['Hold'] },
  { key: 'Closed', label: 'Closed', statuses: ['Closed'] },
];

// Same "don't dead-end on an empty table" reasoning as selectableStatuses
// above - a tab is hidden only once every status it represents is a
// completed one (so 'Development / Failed' stays visible even with
// completed tasks hidden, since Development/Failed themselves aren't).
// `showHoldClosed` does the same for the Hold/Closed tabs, independently -
// see HOLD_CLOSED_STATUSES.
export function visibleStatusTabs(showCompleted, showHoldClosed) {
  return STATUS_TAB_GROUPS.filter((g) => {
    if (g.key === 'All') return true;
    if (!showCompleted && g.statuses.every((s) => COMPLETED_STATUSES.includes(s))) return false;
    if (!showHoldClosed && g.statuses.every((s) => HOLD_CLOSED_STATUSES.includes(s))) return false;
    return true;
  });
}

// Only offer statuses that can actually appear once completed/Hold/Closed
// tasks are hidden - picking "Pass" from the dropdown would otherwise
// always dead-end on an empty table.
// Junk is never offered - the backend leaves it out of every list, so
// filtering to it would always be empty (it lives on the Junk list page).
export function selectableStatuses(showCompleted, showHoldClosed) {
  return TASK_STATUSES.filter(
    (s) =>
      s !== JUNK_STATUS &&
      (showCompleted || !COMPLETED_STATUSES.includes(s)) &&
      (showHoldClosed || !HOLD_CLOSED_STATUSES.includes(s)),
  );
}

// Task Priority - Program Manager only (TasksService's PRIORITY_MUTATE_ROLES
// check), a separate, narrower vocabulary from the shared Issue/Dependency
// Priority enum (Critical/High/Medium/Low). Mirrors backend/src/tasks/
// task-priority.enum.ts - keep both lists in sync by hand, same as
// TASK_STATUSES above.
export const TASK_PRIORITIES = ['Immediate', 'High', 'Medium'];

const PRIORITY_RANK = { Immediate: 0, High: 1, Medium: 2 };

// Sort weight for My Tasks/Team Tasks/Task Backlog - unset ("Not Set")
// tasks always rank last.
export function priorityRank(priority) {
  return priority != null && priority in PRIORITY_RANK ? PRIORITY_RANK[priority] : 3;
}

// Deliberately not red/amber/teal/plum/moss/slate (the Status row-tint
// palette above) or the red-tint/red-dark Showstopper badge on Issues, so a
// Priority tag never reads as either of those at a glance.
const PRIORITY_TONE = { Immediate: 'error', High: 'warning', Medium: 'info' };

export function priorityTone(priority) {
  return PRIORITY_TONE[priority] || 'neutral';
}

export function priorityLabel(priority) {
  return priority || 'Not Set';
}

// Same three colors as priorityTone above, but as an actual CSS color
// instead of an abstract Badge tone - for Team Tasks' Workload view, whose
// chips use a raw inline style (colored left-edge stripe) rather than the
// Badge component. Pulled from the same --ds-color-error/warning/info
// tokens Badge's tone classes resolve to, so a task's stripe color always
// matches its Priority badge color everywhere else.
const PRIORITY_STRIPE_COLOR = {
  Immediate: 'var(--ds-color-error)',
  High: 'var(--ds-color-warning)',
  Medium: 'var(--ds-color-info)',
};

export function priorityStripeColor(priority) {
  return PRIORITY_STRIPE_COLOR[priority] || 'var(--color-border-strong)';
}
