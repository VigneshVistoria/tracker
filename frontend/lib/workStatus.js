import { formatDmy } from './developerWorkGroups.js';

// "Work status" (2026-11-26, user request) - behind the
// "mywork_work_status" switch (Settings -> New My work screen, OFF).
// The status itself is worked out on the server (backend/src/tasks/
// work-status.ts) from existing data; this file only labels, counts and
// filters it. Display only: no lateness, due date, metric or score
// changes.

export const WORK_STATUS_FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'own', label: 'Own task' },
  { key: 'waiting', label: 'Waiting' },
  { key: 'blocked', label: 'Blocked' },
  { key: 'reviewing', label: 'Reviewing' },
];
const KEYS = WORK_STATUS_FILTERS.map((f) => f.key);

// "since 20-11-2026" (tooltip), or null.
export function sinceText(status) {
  return status?.since ? `since ${formatDmy(status.since)}` : null;
}

export function countByWorkStatus(rows) {
  const counts = { all: 0, own: 0, waiting: 0, blocked: 0, reviewing: 0 };
  for (const r of rows) {
    counts.all += 1;
    counts[r.workStatus?.kind || 'own'] += 1;
  }
  return counts;
}

export function filterByWorkStatus(rows, key) {
  return key && key !== 'all' ? rows.filter((r) => (r.workStatus?.kind || 'own') === key) : rows;
}

// The last filter choice, per user, in this browser (no new server field).
export function readWorkStatusFilter(storageKey, userId) {
  try {
    const v = localStorage.getItem(`${storageKey}:${userId}`);
    return KEYS.includes(v) ? v : 'all';
  } catch {
    return 'all';
  }
}
export function saveWorkStatusFilter(storageKey, userId, key) {
  try {
    localStorage.setItem(`${storageKey}:${userId}`, key);
  } catch {
    // Private mode etc. - just not remembered.
  }
}

// Due label (user, 2026-11-26). `late` is the row's existing lateness
// (only work in the developer's hands can be late), so a Submitted or
// waiting row never reads "Overdue".
//   no date -> "No due date" (grey); late -> "Overdue · due DD-MM-YYYY"
//   (red); today -> "Due today"; else "Due DD-MM-YYYY".
export function dueLabel({ date, late }, today) {
  if (!date) return { text: 'No due date', tone: 'none' };
  if (late > 0) return { text: `Overdue · due ${formatDmy(date)}`, tone: 'late' };
  if (String(date).slice(0, 10) === today) return { text: 'Due today', tone: 'normal' };
  return { text: `Due ${formatDmy(date)}`, tone: 'normal' };
}

// Filter choices with their counts: "Waiting (3)". Both screens use this.
export function workStatusFilterOptions(counts) {
  return WORK_STATUS_FILTERS.map((f) => ({ key: f.key, label: `${f.label} (${counts?.[f.key] ?? 0})` }));
}

// Team tasks request: ?workStatus=<kind>, nothing for All.
export function setWorkStatusParam(params, key) {
  if (key && key !== 'all') params.set('workStatus', key);
  return params;
}

// Team tasks table: switch ON adds a "Work status" column right after
// Title; on phones (narrow) there is no extra column - the Title cell gets
// the line under the title instead. Switch OFF = the columns unchanged.
export function withWorkStatusColumn(cols, { on, narrow }, { column, lineUnderTitle }) {
  if (!on) return cols;
  const at = cols.findIndex((c) => c.key === 'title');
  if (at < 0) return cols;
  const next = [...cols];
  if (narrow) next[at] = lineUnderTitle(cols[at]);
  else next.splice(at + 1, 0, column);
  return next;
}

// [CC-008] Waiting rows: second line about the task being waited for,
// built on the server (backend/src/tasks/work-status.ts, `detail`):
//   "#353 Build API · Development · Due 30-11-2026 (in 4 days) · waiting since 20-11-2026"
// Only the due part is coloured: late = red, none = grey, done = green.
export const DUE_TONE_COLOR = {
  late: 'var(--ds-color-error-dark)',
  none: 'var(--ds-text-secondary)',
  done: 'var(--ds-color-success-dark)',
  normal: undefined,
};

export function waitingDetailParts(status) {
  const d = status?.kind === 'waiting' ? status.detail : null;
  if (!d) return null;
  return { text: d.text, due: d.due.text, tone: d.due.tone, color: DUE_TONE_COLOR[d.due.tone], since: d.since || null };
}
