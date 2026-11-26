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

export type WorkStatusKind = 'own' | 'blocked' | 'waiting' | 'reviewing';
export const WORK_STATUS_KINDS: WorkStatusKind[] = ['own', 'waiting', 'blocked', 'reviewing'];

export interface WorkStatus {
  kind: WorkStatusKind;
  label: string;
  // YYYY-MM-DD in the team's time zone, for the "since DD-MM-YYYY" tooltip.
  since: string | null;
}

export interface WorkStatusBlocker {
  reason: string;
  setAt: string | null; // YYYY-MM-DD
}

export interface WorkStatusTicket {
  id: number;
  ownerUserId: number | null;
  ownerName: string | null; // full name, email or external party
  linkedTaskId: number | null;
  createdAt: string | null; // YYYY-MM-DD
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
}): WorkStatus {
  const { blocker, review, viewerUserId } = input;
  if (blocker) {
    return { kind: 'blocked', label: `Blocked: ${short(blocker.reason.trim() || 'no reason given')}`, since: blocker.setAt };
  }
  const tickets = [...(input.tickets || [])].sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || '') || a.id - b.id);
  if (tickets.length) {
    const first = tickets[0];
    const who = viewerUserId != null && first.ownerUserId === viewerUserId ? 'you' : first.ownerName || 'someone';
    const ref = first.linkedTaskId != null ? `#${first.linkedTaskId}` : `Dependency #${first.id}`;
    const more = tickets.length > 1 ? ` +${tickets.length - 1} more` : '';
    return { kind: 'waiting', label: `Waiting on ${who} (${ref})${more}`, since: first.createdAt };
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
