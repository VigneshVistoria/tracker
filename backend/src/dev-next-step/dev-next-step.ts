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

  const busy = inProgressStep(i);
  if (busy) return busy;
  const n = i.criteriaCount;
  return {
    title: n ? `Self-test the ${plural(n, 'point')} in "Done when", then Send to QA` : 'Self-test your work, then Send to QA',
    detail: null,
    tone: 'action',
    current: 3,
  };
}

// In progress (Development or any working status): due date, then the
// first open dependency, then a progress note. Null = none of these.
function inProgressStep(i: NextStepInput): NextStep | null {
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
  return null;
}

// ---- [CC-024] Designer: share the final design, get it linked to its
// story, then change requests go via the PM. A design task = a task whose
// assignee is a Designer (as for design handovers).
export const DESIGN_STEPS = ['Assigned', 'Due date', 'Design', 'Share final design', 'Linked to story', 'Changes via PM'] as const;

export interface DesignStepInput extends NextStepInput {
  storyCodes: string[]; // user stories this task is linked to (US-xx)
  handover: 'none' | 'pending' | 'accepted'; // latest "Hand over to development"
}

export function designStep(i: DesignStepInput): NextStep | null {
  const s = i.status;
  if (s === 'Junk') return null;
  const codes = i.storyCodes.join(', ');
  const shared = i.handover === 'accepted' || i.stage === 'production' || s === PASSED_STATUS || s === 'Closed' || RELEASED_STATUSES.includes(s);
  if (shared) {
    if (!i.storyCodes.length) return { title: 'Get the design linked to its story', detail: 'Ask the PM or BA to link this task to its user story.', tone: 'action', current: 5 };
    return { title: 'Change requests go via PM', detail: `The final design is linked to ${codes}. Any change to it comes as a request from the PM.`, tone: 'done', current: 6 };
  }
  if (i.handover === 'pending') return { title: 'Waiting for the developer to accept your design', detail: null, tone: 'wait', current: 4 };
  if (FIX_STATUSES.includes(s)) {
    const who = s === 'PM Feedback' ? "the PM's" : "QA's";
    return { title: `Read ${who} reason, fix, share again`, detail: i.reason ? `Reason: ${i.reason}` : null, tone: 'problem', current: 3 };
  }
  if (WITH_QA_STATUSES.includes(s)) return { title: 'QA is checking – nothing to do', detail: null, tone: 'wait', current: 4 };
  if (PEER_STATUSES.includes(s)) return { title: 'Your peer reviewer is checking – nothing to do', detail: null, tone: 'wait', current: 4 };
  if (s === 'Pending PM Review') return { title: 'The PM is checking – nothing to do', detail: null, tone: 'wait', current: 4 };
  if (s === 'Hold') return { title: 'On hold – wait for the PM', detail: 'The PM will tell you when to continue.', tone: 'wait', current: 3 };
  if (s === 'Escalated' || s === 'Disputed') return { title: 'With the PM – nothing to do now', detail: null, tone: 'wait', current: 3 };
  const busy = inProgressStep(i);
  if (busy) return busy;
  return {
    title: codes ? `Share final design for ${codes}` : 'Share the final design',
    detail: 'Attach the final design and use "Hand over to development".',
    tone: 'action',
    current: 4,
  };
}

// ---- [CC-024] QA, while the task is with QA (Feedback / Re-Feedback /
// Returned to QA): test the "Done when" points, then Pass or Fail; a
// reminder once it has waited QA_REMINDER_WORKING_DAYS working days.
export const QA_REMINDER_WORKING_DAYS = 2;

export interface QaStepInput {
  criteriaCount: number | null;
  waitingWorkingDays: number; // since it was sent to QA
}

export function qaStep(i: QaStepInput): NextStep {
  const n = i.criteriaCount;
  const late = i.waitingWorkingDays >= QA_REMINDER_WORKING_DAYS;
  return {
    title: n ? `Test the ${plural(n, 'point')} in "Done when", then Pass or Fail` : 'Test the task, then Pass or Fail',
    detail: late ? `Reminder: waiting for QA for ${plural(i.waitingWorkingDays, 'working day')}.` : null,
    tone: late ? 'problem' : 'action',
    current: 5,
  };
}

export function resolveProjectIds(stored: unknown): number[] {
  if (!Array.isArray(stored)) return [];
  return [...new Set(stored.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
}
