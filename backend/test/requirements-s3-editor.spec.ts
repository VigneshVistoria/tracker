import { UserRole } from '../src/users/user.entity';
import {
  HISTORY_COALESCE_MS,
  canComment,
  canEditSrs,
  canSignOffSrs,
  canSubmitForReview,
  canUnlockSrs,
  commentProblem,
  isLocked,
  nextRequirementCode,
  normalisePrefix,
  outlineProblem,
  plainText,
  requirementCoverage,
  sanitizeSrsHtml,
  sectionCoverage,
  shouldWriteHistory,
  unlockProblem,
} from '../src/requirements/srs-editor';

// Requirements traceability Stage 3 - the SRS editor's pure rules
// (src/requirements/srs-editor.ts).
describe('SRS editor rules', () => {
  const R = UserRole;

  it('locked = signed off or client signed off', () => {
    expect(isLocked('draft')).toBe(false);
    expect(isLocked('in_review')).toBe(false);
    expect(isLocked('signed_off')).toBe(true);
    expect(isLocked('client_signed_off')).toBe(true);
  });

  it('BA/PM/Admin edit while Draft or In review; nobody edits a locked SRS', () => {
    for (const role of [R.BA, R.PROGRAM_MANAGER, R.ADMIN]) {
      expect(canEditSrs(role, 'draft')).toBe(true);
      expect(canEditSrs(role, 'in_review')).toBe(true);
      expect(canEditSrs(role, 'signed_off')).toBe(false);
      expect(canEditSrs(role, 'client_signed_off')).toBe(false);
    }
    for (const role of [R.QA, R.EXECUTIVE, R.DEVELOPER]) expect(canEditSrs(role, 'draft')).toBe(false);
  });

  it('comment: BA, PM, Admin, QA and the reviewer; Executive is view-only', () => {
    for (const role of [R.BA, R.PROGRAM_MANAGER, R.ADMIN, R.QA]) expect(canComment(role, 1, [])).toBe(true);
    expect(canComment(R.EXECUTIVE, 1, [])).toBe(false);
    expect(canComment(R.EXECUTIVE, 7, [7])).toBe(true);
  });

  it('send for review from Draft; sign off from In review by reviewer/PM/Admin', () => {
    expect(canSubmitForReview(R.BA, 'draft')).toBe(true);
    expect(canSubmitForReview(R.BA, 'in_review')).toBe(false);
    expect(canSubmitForReview(R.QA, 'draft')).toBe(false);
    expect(canSignOffSrs(R.PROGRAM_MANAGER, 1, [], 'in_review')).toBe(true);
    expect(canSignOffSrs(R.ADMIN, 1, [], 'in_review')).toBe(true);
    expect(canSignOffSrs(R.BA, 1, [], 'in_review')).toBe(false);
    expect(canSignOffSrs(R.BA, 4, [4], 'in_review')).toBe(true);
    expect(canSignOffSrs(R.PROGRAM_MANAGER, 1, [], 'draft')).toBe(false);
  });

  it('unlock: PM/Admin, only while signed off and not client-signed', () => {
    expect(canUnlockSrs(R.PROGRAM_MANAGER, 'signed_off')).toBe(true);
    expect(canUnlockSrs(R.ADMIN, 'signed_off')).toBe(true);
    expect(canUnlockSrs(R.BA, 'signed_off')).toBe(false);
    expect(canUnlockSrs(R.PROGRAM_MANAGER, 'client_signed_off')).toBe(false);
    expect(unlockProblem(R.PROGRAM_MANAGER, 'client_signed_off')).toMatch(/client has signed off/);
    expect(unlockProblem(R.PROGRAM_MANAGER, 'in_review')).toMatch(/Only a signed-off SRS/);
    expect(unlockProblem(R.BA, 'signed_off')).toMatch(/Program Manager or Admin/);
    expect(unlockProblem(R.PROGRAM_MANAGER, 'signed_off')).toBeNull();
  });

  it('requirement IDs: next number for the prefix, never reused, padded like the existing ones', () => {
    expect(nextRequirementCode('LN', [{ code: 'LN-01', seq: 1 }, { code: 'LN-12', seq: 12 }])).toEqual({ code: 'LN-13', seq: 13 });
    expect(nextRequirementCode('NFR', [{ code: 'NFR-1', seq: 1 }, { code: 'NFR-4', seq: 4 }])).toEqual({ code: 'NFR-5', seq: 5 });
    expect(nextRequirementCode('MS', [])).toEqual({ code: 'MS-01', seq: 1 });
    // A deleted LN-13 still counts.
    expect(nextRequirementCode('LN', [{ code: 'LN-01', seq: 1 }, { code: 'LN-13', seq: 13 }])).toEqual({ code: 'LN-14', seq: 14 });
    expect(nextRequirementCode('LN', [{ code: 'LN-09', seq: 9 }])).toEqual({ code: 'LN-10', seq: 10 });
  });

  it('prefix: 1-10 letters, upper-cased', () => {
    expect(normalisePrefix(' ln ')).toBe('LN');
    expect(normalisePrefix('NFR')).toBe('NFR');
    expect(normalisePrefix('L-N')).toBeNull();
    expect(normalisePrefix('')).toBeNull();
    expect(normalisePrefix('ABCDEFGHIJK')).toBeNull();
  });

  it('coverage per requirement: gap, not tested, partial, failed, passed', () => {
    expect(requirementCoverage([])).toEqual({ state: 'gap', stories: 0, passed: 0, total: 0 });
    expect(requirementCoverage([{ results: [] }]).state).toBe('not_tested');
    expect(requirementCoverage([{ results: ['not_run', 'not_run'] }]).state).toBe('not_tested');
    expect(requirementCoverage([{ results: ['pass', 'not_run'] }])).toEqual({ state: 'partial', stories: 1, passed: 1, total: 2 });
    expect(requirementCoverage([{ results: ['pass'] }, { results: ['fail'] }]).state).toBe('failed');
    expect(requirementCoverage([{ results: ['pass'] }, { results: ['pass', 'pass'] }])).toEqual({ state: 'passed', stories: 2, passed: 3, total: 3 });
  });

  it('section coverage = share of requirements with a story', () => {
    expect(sectionCoverage([])).toEqual({ covered: 0, total: 0, percent: 0 });
    const gap = requirementCoverage([]);
    const ok = requirementCoverage([{ results: [] }]);
    expect(sectionCoverage([gap, ok, ok])).toEqual({ covered: 2, total: 3, percent: 67 });
  });

  it('history: one autosave row per item, person and 10 minutes', () => {
    expect(shouldWriteHistory(null, 1)).toBe(true);
    expect(shouldWriteHistory({ userId: 1, action: 'updated', ageMs: 60_000 }, 1)).toBe(false);
    expect(shouldWriteHistory({ userId: 1, action: 'updated', ageMs: HISTORY_COALESCE_MS }, 1)).toBe(true);
    expect(shouldWriteHistory({ userId: 2, action: 'updated', ageMs: 60_000 }, 1)).toBe(true);
    expect(shouldWriteHistory({ userId: 1, action: 'created', ageMs: 1_000 }, 1)).toBe(true);
  });

  it('outline: every section once, subsections one level deep after their parent', () => {
    expect(outlineProblem([{ id: 1, parentId: null }, { id: 2, parentId: 1 }, { id: 3, parentId: null }], [1, 2, 3])).toBeNull();
    expect(outlineProblem([{ id: 1, parentId: null }, { id: 1, parentId: null }], [1])).toMatch(/twice/);
    expect(outlineProblem([{ id: 1, parentId: null }], [1, 2])).toMatch(/every section/);
    expect(outlineProblem([{ id: 2, parentId: 1 }, { id: 1, parentId: null }], [1, 2])).toMatch(/after its parent/);
    expect(outlineProblem([{ id: 1, parentId: null }, { id: 2, parentId: 1 }, { id: 3, parentId: 2 }], [1, 2, 3])).toMatch(/one level/);
  });

  it('text: keeps headings, lists and basic tables; drops scripts, links, styles and odd cell spans', () => {
    const table = '<table style="min-width: 50px"><colgroup><col style="min-width:25px"></colgroup><tbody><tr><th colspan="1" rowspan="1"><p>Field</p></th><th colspan="2"><p>Rule</p></th></tr><tr><td colspan="x" onclick="alert(1)"><p>Amount</p></td><td><p>&gt; 0</p></td></tr></tbody></table>';
    expect(sanitizeSrsHtml(table)).toBe(
      '<table><colgroup><col /></colgroup><tbody><tr><th colspan="1" rowspan="1"><p>Field</p></th><th colspan="2"><p>Rule</p></th></tr><tr><td><p>Amount</p></td><td><p>&gt; 0</p></td></tr></tbody></table>',
    );
    expect(sanitizeSrsHtml('<h3>Lists</h3><p style="text-align: center; color: red">x<script>alert(1)</script><a href="javascript:x">y</a></p>')).toBe('<h3>Lists</h3><p style="text-align:center">xy</p>');
    expect(plainText('<p>A</p><table><tr><td>B</td><td>C</td></tr></table>')).toBe('A B C');
  });

  it('comments: not blank, at most 5000 characters', () => {
    expect(commentProblem('  ')).toMatch(/Write a comment/);
    expect(commentProblem('x'.repeat(5001))).toMatch(/5000/);
    expect(commentProblem('Looks good')).toBeNull();
  });
});
