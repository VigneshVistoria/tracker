// CC-016 (26-11-2026): switch qa_auto_verdict - pure parts.
import { roundsToRemind } from '../src/task-qa-reviews/qa-verdict-reminder.service';
import { automationFor } from '../src/performance-tracking/metric-pages/metric-catalog';

describe('QA verdict reminder (pure)', () => {
  const since = new Date('2026-11-26T16:00:00Z');
  const sinceByProject = new Map([[6, since]]);
  const tasks = new Map([
    [1, { status: 'Feedback', projectId: 6 }],
    [2, { status: 'Re-Feedback', projectId: 6 }],
    [3, { status: 'Pass', projectId: 6 }],
    [4, { status: 'Feedback', projectId: 7 }],
  ]);
  const round = (id: number, taskId: number, submittedAt: string, reminderSentAt: Date | null = null) => ({ id, taskId, submittedAt: new Date(submittedAt), reminderSentAt });

  it('reminds after 2+ working days, once, only from the switch-on time, only while waiting in QA', () => {
    const rounds = [
      round(10, 1, '2026-11-26T17:00:00Z'), // Thu -> Mon = 2 working days
      round(11, 2, '2026-11-27T09:00:00Z'), // Fri -> Mon = 1 working day
      round(12, 1, '2026-11-20T09:00:00Z'), // before the switch: no backfill
      round(13, 3, '2026-11-26T17:00:00Z'), // already passed
      round(14, 4, '2026-11-26T17:00:00Z'), // project without the switch
      round(15, 2, '2026-11-26T17:00:00Z', new Date()), // already reminded
    ];
    expect(roundsToRemind(rounds, tasks, sinceByProject, new Date('2026-11-30T08:00:00Z'))).toEqual([{ id: 10, taskId: 1, waited: 2 }]);
    expect(roundsToRemind(rounds, tasks, sinceByProject, new Date('2026-11-27T08:00:00Z'))).toEqual([]);
  });
});

describe('Metric tags follow the switch', () => {
  it('D1/Q1/Q2/Q3 are Automatic only when qa_auto_verdict is on', () => {
    for (const m of ['D1', 'Q1', 'Q2', 'Q3'] as const) {
      expect(automationFor(m, false)).toBe('depends');
      expect(automationFor(m, true)).toBe('automated');
    }
    expect(automationFor('C4', true)).toBe('depends');
    expect(automationFor('D2', false)).toBe('automated');
  });
});
