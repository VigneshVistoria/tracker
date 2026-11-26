import { countWorkStatuses, parseWorkStatusFilter, workStatusFor } from '../src/tasks/work-status';

// Work status (2026-11-26, switch "mywork_work_status") - pure rule.
describe('workStatusFor', () => {
  const ticket = (id: number, extra: any = {}) => ({ id, ownerUserId: 20, ownerName: 'Sara', linkedTaskId: 100 + id, createdAt: '2026-11-20', ...extra });

  it('no blocker, no open dependency, no review = Own task', () => {
    expect(workStatusFor({})).toEqual({ kind: 'own', label: 'Own task', since: null });
  });

  it('open dependency: Waiting on the assignee of the task it depends on, since it was filed', () => {
    expect(workStatusFor({ tickets: [ticket(1)] })).toEqual({ kind: 'waiting', label: 'Waiting on Sara (#101)', since: '2026-11-20' });
  });

  it('more than one: the oldest first + "+N more"', () => {
    const s = workStatusFor({ tickets: [ticket(2, { ownerName: 'Ahmed', createdAt: '2026-11-22' }), ticket(3, { createdAt: '2026-11-18' }), ticket(4)] });
    expect(s).toEqual({ kind: 'waiting', label: 'Waiting on Sara (#103) +2 more', since: '2026-11-18' });
  });

  it('my own dependency reads "Waiting on you"; no linked task = the dependency number', () => {
    expect(workStatusFor({ tickets: [ticket(5, { ownerUserId: 7 })], viewerUserId: 7 }).label).toBe('Waiting on you (#105)');
    expect(workStatusFor({ tickets: [ticket(6, { linkedTaskId: null, ownerName: null })] }).label).toBe('Waiting on someone (Dependency #6)');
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
});
