import { NextStepInput, STEPS, nextStep, stageOf } from '../src/dev-next-step/dev-next-step';

// [CC-023] "Your next step" rules.
const base: NextStepInput = { status: 'Development', dueDate: '2026-12-10', daysSinceUpdate: 0, freshWorkingDays: 2, waiting: null, reason: null, criteriaCount: 5, stage: 'none' };
const step = (o: Partial<NextStepInput>) => nextStep({ ...base, ...o });

describe('dev next step', () => {
  it('ten steps to production', () => {
    expect(STEPS).toEqual(['Assigned', 'Due date', 'Build', 'Self-test', 'With QA', 'QA passed', 'Test', 'Training', 'Production', 'Done']);
  });

  it('in progress: due date first, then dependency, then progress note, then self-test', () => {
    expect(step({ dueDate: null })).toMatchObject({ title: 'Set your due date (by end of next working day)', current: 2, tone: 'action' });
    expect(step({ waiting: { who: 'Talha', ref: '#302', overdue: false } })).toMatchObject({ title: 'Waiting on Talha #302 – raise a Blocker if overdue', tone: 'wait', current: 3, detail: null });
    expect(step({ waiting: { who: 'Client', ref: 'Dependency #7', overdue: true } })).toMatchObject({ tone: 'problem', detail: expect.stringMatching(/overdue/) });
    expect(step({ daysSinceUpdate: 2 })).toMatchObject({ title: 'Add a progress note', detail: 'No update for 2 working days.' });
    expect(step({ daysSinceUpdate: 1 })).toMatchObject({ title: 'Self-test the 5 points in "Done when", then Send to QA', current: 3 });
    expect(step({ criteriaCount: 1 }).title).toBe('Self-test the 1 point in "Done when", then Send to QA');
    expect(step({ criteriaCount: null }).title).toBe('Self-test your work, then Send to QA');
  });

  it('with QA / peer / PM: nothing to do', () => {
    for (const s of ['Feedback', 'Re-Feedback', 'Returned to QA']) expect(step({ status: s })).toMatchObject({ title: 'QA is checking – nothing to do', current: 5, tone: 'wait' });
    expect(step({ status: 'Peer Review' }).title).toMatch(/peer reviewer/);
    expect(step({ status: 'Pending PM Review' }).title).toMatch(/PM is checking/);
  });

  it('failed / not ready: read the reason, fix, send again', () => {
    expect(step({ status: 'Failed', reason: 'Upload accepts empty files' })).toMatchObject({ title: "Read QA's reason, fix, send again", detail: 'Reason: Upload accepts empty files', tone: 'problem', current: 3 });
    expect(step({ status: 'Not Ready for Testing', reason: null }).detail).toBeNull();
    expect(step({ status: 'PM Feedback' }).title).toBe("Read the PM's reason, fix, send again");
  });

  it('passed: waiting for release, by stage; production = Done', () => {
    expect(step({ status: 'Pass' })).toMatchObject({ title: 'Waiting for release (Test → Training → Production)', current: 6 });
    expect(step({ status: 'Pass', stage: 'test' })).toMatchObject({ current: 7 });
    expect(step({ status: 'Pass', stage: 'training' })).toMatchObject({ current: 8 });
    expect(step({ status: 'Pass', stage: 'production' })).toMatchObject({ title: 'Done', current: 10, tone: 'done' });
    expect(step({ status: 'Released - No Showstoppers', stage: 'production' }).title).toBe('Done');
    expect(step({ status: 'Junk' })).toBeNull();
  });

  it('stage from deploys, Release Log and Released status', () => {
    expect(stageOf([], false, false)).toBe('none');
    expect(stageOf(['test', 'Test'], false, false)).toBe('test');
    expect(stageOf(['test', 'training', 'Training'], false, false)).toBe('training');
    expect(stageOf(['production'], false, false)).toBe('production');
    expect(stageOf([], true, false)).toBe('production');
    expect(stageOf([], false, true)).toBe('production');
  });
});
