// [CC-022] Story view for developers (2026-12-01, deliver mode). Switch
// "dev_story_view" = team_settings."devStoryViewProjectIds" (per project;
// ON for LMS by the migration), and only while requirements_tree is ON.
//
// Who sees a story (read-only - nothing here writes):
//   Developers (developer, designer, devops): only stories linked
//     (srs_story_tickets) to a task assigned to them right now (not Junk).
//     Not the Requirements area, no edits, no Pass/Fail - those endpoints
//     keep refusing developers.
//   Requirements viewers (Admin, PM, Executive: every project; QA, BA: their
//     own projects): any story of a switched-on project.
// Shown: the story ("As a ... I want ... so that ..."), acceptance criteria
// with their QA result (Not tested / Passed / Failed + QA reason), the SRS
// requirement IDs with their text, every task for the story, open client
// questions, and the BA owner (the story's author when they are a BA).
// Pure - no Nest/TypeORM imports.
import { DEVELOPER_EQUIVALENT_ROLES, UserRole } from '../users/user.entity';
import { CriterionResult } from './requirements';

export const STORY_VIEW_AUDIT_SETTINGS = 'requirements_story_view_settings_updated';

export function isDeveloperRole(role: UserRole | string): boolean {
  return DEVELOPER_EQUIVALENT_ROLES.includes(role as UserRole);
}

export function storyViewOn(requirementsTree: boolean, projectIds: unknown, projectId: number): boolean {
  return requirementsTree && Array.isArray(projectIds) && projectIds.map(Number).includes(Number(projectId));
}

export function resolveStoryViewProjectIds(stored: unknown): number[] {
  if (!Array.isArray(stored)) return [];
  return [...new Set(stored.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
}

export const RESULT_TEXT: Record<CriterionResult, string> = {
  not_run: 'Not tested',
  pass: 'Passed',
  fail: 'Failed',
};

export interface StoryProgress {
  passed: number;
  failed: number;
  notTested: number;
  total: number;
  percent: number;
  text: string;
}

// "3 of 5 passed" (+ ", 1 failed"); no criteria = "No acceptance criteria yet".
export function storyProgress(results: CriterionResult[]): StoryProgress {
  const passed = results.filter((r) => r === 'pass').length;
  const failed = results.filter((r) => r === 'fail').length;
  const total = results.length;
  const percent = total ? Math.round((100 * passed) / total) : 0;
  const text = !total ? 'No acceptance criteria yet' : `${passed} of ${total} passed${failed ? `, ${failed} failed` : ''}`;
  return { passed, failed, notTested: total - passed - failed, total, percent, text };
}

// The story as one sentence; parts that are missing are left out.
export function storySentence(s: { asA: string | null; iWant: string | null; soThat: string | null; title: string }): string {
  const parts: string[] = [];
  if (s.asA) parts.push(`As ${/^(a|an|the)\s/i.test(s.asA) ? '' : /^[aeiou]/i.test(s.asA) ? 'an ' : 'a '}${s.asA.trim()}`);
  if (s.iWant) parts.push(`I want ${s.iWant.trim()}`);
  if (s.soThat) parts.push(`so that ${s.soThat.trim()}`);
  if (!parts.length) return s.title;
  const text = parts.join(', ').replace(/\.\s*$/, '');
  return `${text}.`;
}
