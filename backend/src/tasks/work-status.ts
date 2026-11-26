// "Work status" (2026-11-26, user request): one line per task saying
// whose move it is - My work (developer roles) and Team tasks (PM).
// Behind the "mywork_work_status" switch (team_settings.myWorkScreen.
// workStatus, OFF). Display only: built from existing data, never stored,
// and it changes no lateness, due date, metric or score. Pure - no Nest.
//
// Precedence (user, 2026-11-26):
//   Blocked   - an open blocker flag (projects with Performance Tracking
//               on): "Blocked: <reason>", since the flag was set.
//   Waiting   - open dependency tickets on the task: "Waiting on <person>
//               (#<task>)", person = the assignee of the task it depends
//               on (the ticket owner, who that task is always assigned
//               to), "you" when that is the viewer. Oldest first; the rest
//               as "+N more". Since the ticket was filed.
//   Reviewing - Team tasks: a pending peer review round ("<reviewer>
//               reviewing <assignee>'s work"). My work builds its own
//               "Reviewing <author>'s work" rows from the review queue.
//   Own task  - everything else.
// A blocker always wins, so a flag linked to one of the task's tickets
// is shown once, as Blocked.
//
// [CC-008] (2026-11-26): every dependency reads "Waiting on <person> ·
// #<task>" (an external party's ticket has no task: "Dependency #<id>"),
// plus a second line about what is being waited for (`detail`):
//   "#<task> <title> · <status> · Due DD-MM-YYYY (in N days)" and
//   "waiting since DD-MM-YYYY". Overdue -> "Overdue · due DD-MM-YYYY (N
//   days)" (red), no date -> "No due date" (grey), done -> "Done
//   DD-MM-YYYY" (green). Dates in the team's time zone (EAT). Due = the
//   effective due date (PM waits added), as on My work. Ticket with no
//   task: the ticket's title, "Open" and its needed-by date.

export type WorkStatusKind = 'own' | 'blocked' | 'waiting' | 'reviewing';
export const WORK_STATUS_KINDS: WorkStatusKind[] = ['own', 'waiting', 'blocked', 'reviewing'];

export type WorkStatusTone = 'normal' | 'late' | 'none' | 'done';

export interface WorkStatusDetail {
  text: string; // "#353 Build API · Development"
  due: { text: string; tone: WorkStatusTone }; // "Due 30-11-2026 (in 4 days)"
  since: string | null; // "waiting since 20-11-2026"
}

export interface WorkStatus {
  kind: WorkStatusKind;
  label: string;
  // YYYY-MM-DD in the team's time zone, for the "since DD-MM-YYYY" tooltip.
  since: string | null;
  // Waiting only: the first task being waited for.
  detail?: WorkStatusDetail;
}

export interface WorkStatusBlocker {
  reason: string;
  setAt: string | null; // YYYY-MM-DD
}

export interface WorkStatusLinkedTask {
  id: number;
  title: string;
  status: string;
  dueDate: string | null; // effective due date, YYYY-MM-DD
  completedOn: string | null; // YYYY-MM-DD, team time zone
}

export interface WorkStatusTicket {
  id: number;
  ownerUserId: number | null;
  ownerName: string | null; // full name, email or external party
  linkedTaskId: number | null;
  createdAt: string | null; // YYYY-MM-DD
  title?: string;
  needByDate?: string | null;
  linkedTask?: WorkStatusLinkedTask | null;
}

// Done for the "Done DD-MM-YYYY" text (Junk is not done).
export const WORK_STATUS_DONE_STATUSES = ['Pass', 'Closed', 'Released - No Showstoppers', 'Released - With Showstoppers'];

export function formatDmy(iso: string | null): string {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}-${m}-${y}`;
}

const dayNo = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000;
const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

// The due part of the second line. `today` = YYYY-MM-DD in the team's zone.
export function dependencyDue(
  due: string | null,
  today: string,
  done: { done: boolean; on: string | null } = { done: false, on: null },
): { text: string; tone: WorkStatusTone } {
  if (done.done) return { text: done.on ? `Done ${formatDmy(done.on)}` : 'Done', tone: 'done' };
  if (!due) return { text: 'No due date', tone: 'none' };
  const diff = Math.round(dayNo(due) - dayNo(today));
  if (diff < 0) return { text: `Overdue · due ${formatDmy(due)} (${days(-diff)})`, tone: 'late' };
  if (diff === 0) return { text: `Due ${formatDmy(due)} (today)`, tone: 'normal' };
  return { text: `Due ${formatDmy(due)} (in ${days(diff)})`, tone: 'normal' };
}

function waitingDetail(t: WorkStatusTicket, today: string): WorkStatusDetail {
  const since = t.createdAt ? `waiting since ${formatDmy(t.createdAt)}` : null;
  const task = t.linkedTask;
  if (task) {
    return {
      text: `#${task.id} ${short(task.title, 60)} · ${task.status}`,
      due: dependencyDue(task.dueDate, today, { done: WORK_STATUS_DONE_STATUSES.includes(task.status), on: task.completedOn }),
      since,
    };
  }
  return { text: `Dependency #${t.id}${t.title ? ` ${short(t.title, 60)}` : ''} · Open`, due: dependencyDue(t.needByDate ?? null, today), since };
}

export interface WorkStatusReview {
  reviewerName: string | null;
  assigneeName: string | null;
}

const short = (text: string, max = 80) => (text.length > max ? `${text.slice(0, max - 3)}...` : text);

export function workStatusFor(input: {
  blocker?: WorkStatusBlocker | null;
  tickets?: WorkStatusTicket[];
  review?: WorkStatusReview | null;
  viewerUserId?: number | null;
  today?: string; // YYYY-MM-DD, team time zone - needed for `detail`
}): WorkStatus {
  const { blocker, review, viewerUserId, today } = input;
  if (blocker) {
    return { kind: 'blocked', label: `Blocked: ${short(blocker.reason.trim() || 'no reason given')}`, since: blocker.setAt };
  }
  const tickets = [...(input.tickets || [])].sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || '') || a.id - b.id);
  if (tickets.length) {
    const first = tickets[0];
    const who = viewerUserId != null && first.ownerUserId === viewerUserId ? 'you' : first.ownerName || 'someone';
    const ref = first.linkedTaskId != null ? `#${first.linkedTaskId}` : `Dependency #${first.id}`;
    const more = tickets.length > 1 ? ` +${tickets.length - 1} more` : '';
    return {
      kind: 'waiting',
      label: `Waiting on ${who} · ${ref}${more}`,
      since: first.createdAt,
      ...(today ? { detail: waitingDetail(first, today) } : {}),
    };
  }
  if (review) {
    const reviewer = review.reviewerName || 'Reviewer';
    const author = review.assigneeName ? `${review.assigneeName}'s` : 'the';
    return { kind: 'reviewing', label: `${reviewer} reviewing ${author} work`, since: null };
  }
  return { kind: 'own', label: 'Own task', since: null };
}

export function parseWorkStatusFilter(value: unknown): WorkStatusKind | null {
  return typeof value === 'string' && (WORK_STATUS_KINDS as string[]).includes(value) ? (value as WorkStatusKind) : null;
}

export function countWorkStatuses(statuses: Iterable<WorkStatus>): Record<WorkStatusKind | 'all', number> {
  const counts = { all: 0, own: 0, waiting: 0, blocked: 0, reviewing: 0 };
  for (const s of statuses) {
    counts.all += 1;
    counts[s.kind] += 1;
  }
  return counts;
}
