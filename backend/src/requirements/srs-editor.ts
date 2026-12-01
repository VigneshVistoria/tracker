// Requirements traceability Stage 3 (2026-11-25, plan + answers approved by
// the user): the SRS editor. Pure - no Nest/TypeORM imports.
//
// Decided by the user:
//   Edit the SRS     BA, PM, Admin while Draft or In review (no "Request
//                    changes" step; the reviewer sees edits in History).
//   Locked           Signed off or Client signed off: nothing in the SRS
//                    text changes. Stories, criteria, results and ticket
//                    links carry on as before.
//   Send for review  BA, PM, Admin: Draft -> In review.
//   Sign off         the SRS reviewer(s), PM, Admin: In review -> Signed off,
//                    refused while any comment thread is open.
//   Unlock           PM, Admin, reason >= 10 characters (audited), ONLY
//                    while not client-signed: Signed off -> Draft. Once the
//                    client has signed, changes wait for a new version
//                    (Stage 4).
//   Comment          BA, PM, Admin, QA and the reviewer(s). Executive is
//                    view-only.
//   Delete a requirement  refused while any story is linked to it.
//   Conflicts        every save sends the version it started from; an older
//                    version gets 409 with the current copy ("Reload theirs"
//                    / "Keep mine"). No presence / heartbeat.
//   History          append-only; autosave writes at most one row per item,
//                    person and 10 minutes.
import sanitizeHtml from 'sanitize-html';
import { UserRole } from '../users/user.entity';
import { CriterionResult, RequirementPriority, SrsStatus, canApprove, canWrite } from './requirements';

export const UNLOCK_REASON_MIN = 10;
export const COMMENT_MAX = 5000;
export const SECTION_NUMBER_MAX = 20;
export const BLOCK_HTML_MAX = 200_000;
export const HISTORY_COALESCE_MS = 10 * 60 * 1000;
export const PRIORITIES: RequirementPriority[] = ['high', 'medium', 'low'];

export const REQUIREMENTS_EDITOR_AUDIT = {
  SECTION_CREATED: 'requirements_section_created',
  SECTION_DELETED: 'requirements_section_deleted',
  REQUIREMENT_CREATED: 'requirements_requirement_created',
  REQUIREMENT_DELETED: 'requirements_requirement_deleted',
  SRS_SUBMITTED: 'requirements_srs_submitted',
  SRS_SIGNED_OFF: 'requirements_srs_signed_off',
  SRS_UNLOCKED: 'requirements_srs_unlocked',
} as const;

const COMMENT_ROLES: UserRole[] = [UserRole.BA, UserRole.PROGRAM_MANAGER, UserRole.ADMIN, UserRole.QA];

export function isLocked(status: SrsStatus): boolean {
  return status === 'signed_off' || status === 'client_signed_off';
}

export function isReviewer(userId: number, reviewerUserIds: number[] | null | undefined): boolean {
  return (reviewerUserIds || []).map(Number).includes(userId);
}

export function canEditSrs(role: UserRole, status: SrsStatus): boolean {
  return canWrite(role) && !isLocked(status);
}

export function canComment(role: UserRole, userId: number, reviewerUserIds: number[] | null | undefined): boolean {
  return COMMENT_ROLES.includes(role) || isReviewer(userId, reviewerUserIds);
}

export function canSubmitForReview(role: UserRole, status: SrsStatus): boolean {
  return canWrite(role) && status === 'draft';
}

export function canSignOffSrs(role: UserRole, userId: number, reviewerUserIds: number[] | null | undefined, status: SrsStatus): boolean {
  return status === 'in_review' && (canApprove(role) || isReviewer(userId, reviewerUserIds));
}

export function canUnlockSrs(role: UserRole, status: SrsStatus): boolean {
  return canApprove(role) && status === 'signed_off';
}

// Why an unlock is refused, for a friendly message; null when allowed.
export function unlockProblem(role: UserRole, status: SrsStatus): string | null {
  if (!canApprove(role)) return 'Only a Program Manager or Admin can unlock the SRS.';
  if (status === 'client_signed_off') return 'The client has signed off this SRS, so it stays locked. Changes go into a new version.';
  if (status !== 'signed_off') return 'Only a signed-off SRS can be unlocked.';
  return null;
}

export function normalisePrefix(value: unknown): string | null {
  const p = String(value ?? '').trim().toUpperCase();
  return /^[A-Z]{1,10}$/.test(p) ? p : null;
}

// The next requirement ID for a prefix, never reusing one (deleted rows
// count). The number is padded like the existing IDs of that prefix
// (LN-01 -> LN-13, NFR-1 -> NFR-5); a new prefix gets two digits.
export function nextRequirementCode(prefix: string, existing: Array<{ code: string; seq: number }>): { code: string; seq: number } {
  const seq = existing.reduce((m, r) => Math.max(m, Number(r.seq) || 0), 0) + 1;
  const widths = existing.map((r) => /-(\d+)$/.exec(r.code)?.[1]).filter((d): d is string => !!d);
  const padded = widths.some((d) => d.length > 1 && d.startsWith('0'));
  const width = widths.length && !padded ? 1 : 2;
  return { code: `${prefix}-${String(seq).padStart(width, '0')}`, seq };
}

// ---- coverage ----

export type CoverageState = 'gap' | 'not_tested' | 'partial' | 'failed' | 'passed';

export interface Coverage {
  state: CoverageState;
  stories: number;
  passed: number;
  total: number;
}

// One requirement: from the criteria results of the stories traced to it.
export function requirementCoverage(stories: Array<{ results: CriterionResult[] }>): Coverage {
  const all = stories.flatMap((s) => s.results);
  const passed = all.filter((r) => r === 'pass').length;
  const base = { stories: stories.length, passed, total: all.length };
  if (!stories.length) return { state: 'gap', ...base };
  if (all.includes('fail')) return { state: 'failed', ...base };
  if (all.length && passed === all.length) return { state: 'passed', ...base };
  if (!all.some((r) => r !== 'not_run')) return { state: 'not_tested', ...base };
  return { state: 'partial', ...base };
}

// A section: share of its requirements with at least one story.
export function sectionCoverage(coverages: Coverage[]): { covered: number; total: number; percent: number } {
  const covered = coverages.filter((c) => c.state !== 'gap').length;
  return { covered, total: coverages.length, percent: coverages.length ? Math.round((100 * covered) / coverages.length) : 0 };
}

// ---- history ----

// Autosave: write a row unless the item's latest row is this person's own
// 'updated' row from the last 10 minutes. ageMs = how long ago that row was
// written (worked out by the database, so clocks and time zones agree).
export function shouldWriteHistory(last: { userId: number | null; action: string; ageMs: number } | null | undefined, userId: number): boolean {
  if (!last) return true;
  if (last.action !== 'updated' || Number(last.userId) !== userId) return true;
  return Number(last.ageMs) >= HISTORY_COALESCE_MS;
}

// ---- outline ----

// The new outline: every live section exactly once, parents are top-level
// sections listed earlier, at most one level deep. Returns a problem or null.
export function outlineProblem(items: Array<{ id: number; parentId: number | null }>, liveIds: number[]): string | null {
  const ids = items.map((i) => i.id);
  if (new Set(ids).size !== ids.length) return 'A section is listed twice.';
  if (ids.length !== liveIds.length || !liveIds.every((id) => ids.includes(id))) return 'The outline must list every section once.';
  const topLevel = new Set<number>();
  for (const i of items) {
    if (i.parentId == null) {
      topLevel.add(i.id);
      continue;
    }
    if (i.parentId === i.id) return 'A section cannot be inside itself.';
    if (!topLevel.has(i.parentId)) return 'A subsection must come after its parent, and only one level deep.';
  }
  return null;
}

// ---- text ----

// SRS text blocks: the rich-text set used elsewhere plus a sub-heading and
// basic tables (header row, rows, columns). Anything else is dropped.
const SRS_TAGS = ['p', 'strong', 'em', 'u', 'h2', 'h3', 'ul', 'ol', 'li', 'br', 'table', 'colgroup', 'col', 'thead', 'tbody', 'tr', 'th', 'td'];

function cell(tagName: string) {
  return (_tag: string, attribs: Record<string, string>) => {
    const keep: Record<string, string> = {};
    for (const k of ['colspan', 'rowspan']) if (/^[1-9]\d?$/.test(attribs[k] ?? '')) keep[k] = attribs[k];
    return { tagName, attribs: keep };
  };
}

export function sanitizeSrsHtml(value: string): string {
  return sanitizeHtml(String(value ?? ''), {
    allowedTags: SRS_TAGS,
    allowedAttributes: {
      p: ['style'],
      h2: ['style'],
      h3: ['style'],
      ul: ['style'],
      ol: ['style'],
      li: ['style'],
      th: ['colspan', 'rowspan'],
      td: ['colspan', 'rowspan'],
    },
    allowedStyles: { '*': { 'text-align': [/^(left|center|right|justify)$/] } },
    // colspan / rowspan: whole numbers 1-99 only.
    transformTags: { th: cell('th'), td: cell('td') },
    selfClosing: ['br', 'col'],
    disallowedTagsMode: 'discard',
  }).trim();
}

export function plainText(value: string): string {
  return sanitizeHtml(String(value ?? '').replace(/<\/(p|li|h2|h3|th|td)>|<br\s*\/?>/gi, '$& '), { allowedTags: [], allowedAttributes: {} })
    .replace(/\s+/g, ' ')
    .trim();
}

export function commentProblem(body: unknown): string | null {
  const t = typeof body === 'string' ? body.trim() : '';
  if (!t) return 'Write a comment first.';
  if (t.length > COMMENT_MAX) return `A comment can be at most ${COMMENT_MAX} characters.`;
  return null;
}
