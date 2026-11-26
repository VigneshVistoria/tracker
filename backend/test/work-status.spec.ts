import { countWorkStatuses, dependencyDue, parseWorkStatusFilter, workStatusFor } from '../src/tasks/work-status';

// Work status (2026-11-26, switch "mywork_work_status") - pure rule.
describe('workStatusFor', () => {
  const ticket = (id: number, extra: any = {}) => ({ id, ownerUserId: 20, ownerName: 'Sara', linkedTaskId: 100 + id, createdAt: '2026-11-20', ...extra });

  it('no blocker, no open dependency, no review = Own task', () => {
    expect(workStatusFor({})).toEqual({ kind: 'own', label: 'Own task', since: null });
  });

  it('open dependency: Waiting on the assignee of the task it depends on, since it was filed', () => {
    expect(workStatusFor({ tickets: [ticket(1)] })).toEqual({ kind: 'waiting', label: 'Waiting on Sara · #101', since: '2026-11-20' });
  });

  it('more than one: the oldest first + "+N more"', () => {
    const s = workStatusFor({ tickets: [ticket(2, { ownerName: 'Ahmed', createdAt: '2026-11-22' }), ticket(3, { createdAt: '2026-11-18' }), ticket(4)] });
    expect(s).toEqual({ kind: 'waiting', label: 'Waiting on Sara · #103 +2 more', since: '2026-11-18' });
  });

  it('my own dependency reads "Waiting on you"; no linked task = the dependency number', () => {
    expect(workStatusFor({ tickets: [ticket(5, { ownerUserId: 7 })], viewerUserId: 7 }).label).toBe('Waiting on you · #105');
    expect(workStatusFor({ tickets: [ticket(6, { linkedTaskId: null, ownerName: null })] }).label).toBe('Waiting on someone · Dependency #6');
  });

  it('a blocker wins over dependencies and review, with its reason and date', () => {
    const s = workStatusFor({
      blocker: { reason: 'Client has not sent the API keys', setAt: '2026-11-19' },
      tickets: [ticket(1)],
      review: { reviewerName: 'Ahmed', assigneeName: 'Sara' },
    });
    expect(s).toEqual({ kind: 'blocked', label: 'Blocked: Client has not sent the API keys', since: '2026-11-19' });
    expect(workStatusFor({ blocker: { reason: 'x'.repeat(200), setAt: null } }).label).toHaveLength('Blocked: '.length + 80);
  });

  it('pending peer review: "<reviewer> reviewing <assignee>\'s work"', () => {
    expect(workStatusFor({ review: { reviewerName: 'Ahmed', assigneeName: 'Sara' } })).toEqual({
      kind: 'reviewing',
      label: "Ahmed reviewing Sara's work",
      since: null,
    });
  });

  it('counts and filter values', () => {
    const c = countWorkStatuses([workStatusFor({}), workStatusFor({}), workStatusFor({ tickets: [ticket(1)] })]);
    expect(c).toEqual({ all: 3, own: 2, waiting: 1, blocked: 0, reviewing: 0 });
    expect(parseWorkStatusFilter('blocked')).toBe('blocked');
    expect(parseWorkStatusFilter('all')).toBeNull();
    expect(parseWorkStatusFilter('nope')).toBeNull();
  });

  // [CC-008] the task being waited for (EAT dates).
  describe('waiting detail line', () => {
    const today = '2026-11-26';
    const linked = (extra: any = {}) => ({ id: 353, title: 'Build refund API', status: 'Development', dueDate: '2026-11-30', completedOn: null, ...extra });
    const detail = (t: any) => workStatusFor({ tickets: [ticket(1, { linkedTaskId: 353, title: 'Need API', ...t })], today }).detail;

    it('linked task: "#<id> <title> · <status>", due in N days, waiting since', () => {
      expect(detail({ linkedTask: linked() })).toEqual({
        text: '#353 Build refund API · Development',
        due: { text: 'Due 30-11-2026 (in 4 days)', tone: 'normal' },
        since: 'waiting since 20-11-2026',
      });
    });

    it('overdue in red, today, 1 day, no due date in grey, done in green', () => {
      expect(detail({ linkedTask: linked({ dueDate: '2026-11-20' }) })!.due).toEqual({ text: 'Overdue · due 20-11-2026 (6 days)', tone: 'late' });
      expect(detail({ linkedTask: linked({ dueDate: '2026-11-25' }) })!.due).toEqual({ text: 'Overdue · due 25-11-2026 (1 day)', tone: 'late' });
      expect(detail({ linkedTask: linked({ dueDate: '2026-11-26' }) })!.due).toEqual({ text: 'Due 26-11-2026 (today)', tone: 'normal' });
      expect(detail({ linkedTask: linked({ dueDate: '2026-11-27' }) })!.due).toEqual({ text: 'Due 27-11-2026 (in 1 day)', tone: 'normal' });
      expect(detail({ linkedTask: linked({ dueDate: null }) })!.due).toEqual({ text: 'No due date', tone: 'none' });
      expect(detail({ linkedTask: linked({ status: 'Pass', dueDate: '2026-11-01', completedOn: '2026-11-24' }) })!.due).toEqual({ text: 'Done 24-11-2026', tone: 'done' });
      // Junk is not done.
      expect(detail({ linkedTask: linked({ status: 'Junk', dueDate: null }) })!.due.tone).toBe('none');
    });

    it('external party (no task): the ticket, Open, its needed-by date', () => {
      const s = workStatusFor({ tickets: [ticket(116, { linkedTaskId: null, ownerName: 'Client', title: 'Deed lock decision', needByDate: '2026-11-24' })], today });
      expect(s.label).toBe('Waiting on Client · Dependency #116');
      expect(s.detail).toEqual({
        text: 'Dependency #116 Deed lock decision · Open',
        due: { text: 'Overdue · due 24-11-2026 (2 days)', tone: 'late' },
        since: 'waiting since 20-11-2026',
      });
    });

    it('only on Waiting; long titles shortened', () => {
      expect(workStatusFor({ today }).detail).toBeUndefined();
      expect(workStatusFor({ blocker: { reason: 'x'.repeat(20), setAt: null }, tickets: [ticket(1)], today }).detail).toBeUndefined();
      expect(detail({ linkedTask: linked({ title: 'y'.repeat(100) }) })!.text).toBe(`#353 ${'y'.repeat(57)}... · Development`);
      expect(dependencyDue('2026-12-01', '2026-11-30')).toEqual({ text: 'Due 01-12-2026 (in 1 day)', tone: 'normal' });
    });
  });
});
