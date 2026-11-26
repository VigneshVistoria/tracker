// CC-018 (26-11-2026): measured only with a login + the project assigned.
import { c3WithoutWeeksBeforeFirstLogin, c6From, noAccessReason } from '../src/performance-tracking/measured-access';
import { weeklyDeadline } from '../src/weekly-status/weekly-status';

describe('Measured access (pure)', () => {
  it('never logged in / not assigned / measured', () => {
    expect(noAccessReason(undefined, [6])).toBe('never_logged_in');
    expect(noAccessReason({ firstLoginAt: null, projectIds: new Set([6]) }, [6])).toBe('never_logged_in');
    expect(noAccessReason({ firstLoginAt: new Date(), projectIds: new Set([2]) }, [6])).toBe('not_assigned');
    expect(noAccessReason({ firstLoginAt: new Date(), projectIds: new Set([6]) }, [6])).toBeNull();
  });

  it('C3: missed weeks before the first login are left out; later ones still count', () => {
    const deadlineOf = (m: string) => weeklyDeadline(m, 4, '15:30', 'Africa/Nairobi');
    const row = { value: 33.33, numerator: 1, denominator: 3, sample: 3, details: { late: [], missing: ['2026-11-02', '2026-11-16'] } };
    // First login Mon 09-11: the 02-11 week (deadline Thu 05-11) is left out, 16-11 still counts.
    const out = c3WithoutWeeksBeforeFirstLogin(row, new Date('2026-11-09T06:00:00Z'), deadlineOf);
    expect(out).toMatchObject({ value: 50, numerator: 1, denominator: 2, sample: 2, details: { missing: ['2026-11-16'], leftOutBeforeFirstLogin: ['2026-11-02'] } });
    expect(c3WithoutWeeksBeforeFirstLogin(row, new Date('2026-10-01T00:00:00Z'), deadlineOf)).toBe(row);
  });

  it('C6 counts from the first login', () => {
    const from = new Date('2026-11-01T00:00:00Z');
    expect(c6From(from, new Date('2026-11-10T00:00:00Z'))).toEqual(new Date('2026-11-10T00:00:00Z'));
    expect(c6From(from, new Date('2026-10-10T00:00:00Z'))).toBe(from);
  });
});
