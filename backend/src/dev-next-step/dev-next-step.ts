// [CC-023] "Your next step" on the task page, for the developer the task is
// assigned to (2026-12-01, deliver mode). Switch "dev_next_step" =
// team_settings."devNextStepProjectIds" (per project; ON for LMS by the
// migration). Display only - reads the task, its dependencies, QA rounds,
// progress notes and release stages; never writes.
// Pure - no Nest/TypeORM imports.

// The "Steps to production" strip, in order (1-based "current").
export const STEPS = ['Assigned', 'Due date', 'Build', 'Self-test', 'With QA', 'QA passed', 'Test', 'Training', 'Production', 'Done'] as const;

export const WITH_QA_STATUSES = ['Feedback', 'Re-Feedback', 'Returned to QA'];
export const PEER_STATUSES = ['Peer Review', 'Re-Peer-Review'];
export const FIX_STATUSES = ['Failed', 'Not Ready for Testing', 'PM Feedback'];
export const RELEASED_STATUSES = ['Released - No Showstoppers', 'Released - With Showstoppers'];
export const PASSED_STATUS = 'Pass';

export type Tone = 'action' | 'wait' | 'problem' | 'done';
export type Stage = 'none' | 'test' | 'training' | 'production';

export interface NextStepInput {
  status: string;
  dueDate: string | null; // effective due date, YYYY-MM-DD
  // Working days since the assignee last touched the task (note, status
  // change, assignment); null = not worked out (not in progress).
  daysSinceUpdate: number | null;
  freshWorkingDays: number; // Performance Tracking "status fresh" (2)
  waiting: { who: string; ref: string; overdue: boolean } | null;
  // QA's (or the PM's) reason on the latest Failed / Not ready round.
  reason: string | null;
  // Acceptance criteria of the linked stories ("Done when"); null = no
  // story view for this project.
  criteriaCount: number | null;
  stage: Stage;
}

export interface NextStep {
  title: string;
  detail: string | null;
  tone: Tone;
  current: number; // 1..10 in STEPS
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function stageOf(names: string[], releasedStatus: boolean, inReleaseLog: boolean): Stage {
  if (releasedStatus || inReleaseLog || names.some((n) => /prod/i.test(n))) return 'production';
  if (names.some((n) => /train/i.test(n))) return 'training';
  if (names.length) return 'test';
  return 'none';
}

export function nextStep(i: NextStepInput): NextStep | null {
  const s = i.status;
  if (s === 'Junk') return null;
  if (i.stage === 'production' || s === 'Closed') {
    return { title: 'Done', detail: 'This task is in Production. Nothing more to do.', tone: 'done', current: 10 };
  }
  if (s === PASSED_STATUS) {
    if (i.stage === 'training') return { title: 'Waiting for release to Production', detail: 'It is on Training now. Next: Production.', tone: 'wait', current: 8 };
    if (i.stage === 'test') return { title: 'Waiting for release (Training → Production)', detail: 'It is on Test now. Next: Training, then Production.', tone: 'wait', current: 7 };
    return { title: 'Waiting for release (Test → Training → Production)', detail: 'QA passed it. Nothing to do until it is released.', tone: 'wait', current: 6 };
  }
  if (FIX_STATUSES.includes(s)) {
    const who = s === 'PM Feedback' ? "the PM's" : "QA's";
    return { title: `Read ${who} reason, fix, send again`, detail: i.reason ? `Reason: ${i.reason}` : null, tone: 'problem', current: 3 };
  }
  if (WITH_QA_STATUSES.includes(s)) return { title: 'QA is checking – nothing to do', detail: null, tone: 'wait', current: 5 };
  if (PEER_STATUSES.includes(s)) return { title: 'Your peer reviewer is checking – nothing to do', detail: null, tone: 'wait', current: 5 };
  if (s === 'Pending PM Review') return { title: 'The PM is checking – nothing to do', detail: null, tone: 'wait', current: 5 };
  if (s === 'Hold') return { title: 'On hold – wait for the PM', detail: 'The PM will tell you when to continue.', tone: 'wait', current: 3 };
  if (s === 'Escalated' || s === 'Disputed') return { title: 'With the PM – nothing to do now', detail: null, tone: 'wait', current: 3 };

  // In progress (Development or any working status).
  if (!i.dueDate) return { title: 'Set your due date (by end of next working day)', detail: null, tone: 'action', current: 2 };
  if (i.waiting) {
    return {
      title: `Waiting on ${i.waiting.who} ${i.waiting.ref} – raise a Blocker if overdue`,
      detail: i.waiting.overdue ? 'It is overdue now: raise a Blocker on this task.' : null,
      tone: i.waiting.overdue ? 'problem' : 'wait',
      current: 3,
    };
  }
  if (i.daysSinceUpdate !== null && i.daysSinceUpdate >= i.freshWorkingDays) {
    return { title: 'Add a progress note', detail: `No update for ${plural(i.daysSinceUpdate, 'working day')}.`, tone: 'action', current: 3 };
  }
  const n = i.criteriaCount;
  return {
    title: n ? `Self-test the ${plural(n, 'point')} in "Done when", then Send to QA` : 'Self-test your work, then Send to QA',
    detail: null,
    tone: 'action',
    current: 3,
  };
}

export function resolveProjectIds(stored: unknown): number[] {
  if (!Array.isArray(stored)) return [];
  return [...new Set(stored.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
}
