// CC-018 (26-11-2026, the user's rule): a person is measured only if they
// have an active account AND have logged in at least once AND are
// assigned to the project (user_projects). Otherwise the Scorecard (also
// preview) and Weekly figures show "Not measured – no access" instead of
// a score. Missed weekly reports (C3) and stand-ups (C6) before their first
// login are not counted. Display only - stored rows are never changed.
// "Active account": the app has no deactivation, so every existing
// account is active. Pure - no Nest/TypeORM imports.

export const NO_ACCESS_TEXT = 'Not measured – no access';

export type NoAccessReason = 'never_logged_in' | 'not_assigned';

export const NO_ACCESS_REASON_TEXT: Record<NoAccessReason, string> = {
  never_logged_in: 'has never logged in',
  not_assigned: 'is not assigned to the project',
};

export interface PersonAccess {
  firstLoginAt: Date | null;
  projectIds: Set<number>;
}

// Why a person is not measured (for these projects), or null when they are.
export function noAccessReason(access: PersonAccess | undefined, projectIds: number[]): NoAccessReason | null {
  if (!access || !access.firstLoginAt) return 'never_logged_in';
  if (!projectIds.some((id) => access.projectIds.has(id))) return 'not_assigned';
  return null;
}

// C3 without the missed weeks whose deadline was before the first login.
// The row's numerator (on-time weeks) is unchanged - a report on time
// before ever logging in can't happen.
export function c3WithoutWeeksBeforeFirstLogin<
  R extends { value: number | null; numerator: number | null; denominator: number | null; sample: number; details: Record<string, any> },
>(row: R, firstLoginAt: Date | null, deadlineOf: (monday: string) => Date): R {
  if (!firstLoginAt) return row;
  const missing: string[] = Array.isArray(row.details?.missing) ? row.details.missing : [];
  const before = missing.filter((monday) => deadlineOf(monday).getTime() < firstLoginAt.getTime());
  if (before.length === 0) return row;
  const denominator = Math.max(0, Number(row.denominator ?? 0) - before.length);
  const numerator = Number(row.numerator ?? 0);
  return {
    ...row,
    denominator,
    sample: Math.max(0, row.sample - before.length),
    value: denominator > 0 ? Math.round((numerator / denominator) * 10000) / 100 : null,
    details: { ...row.details, missing: missing.filter((m) => !before.includes(m)), leftOutBeforeFirstLogin: before },
  };
}

// C6 counts meetings from the first login on.
export function c6From(windowFrom: Date, firstLoginAt: Date | null): Date {
  return firstLoginAt && firstLoginAt.getTime() > windowFrom.getTime() ? firstLoginAt : windowFrom;
}
