// [CC-022] Story view for developers - display helpers (pure). The data
// comes from GET /requirements/story-view/* (read-only).
import { dmy } from './requirementsTree';

// Tone for an acceptance criterion's QA result.
export function resultTone(result) {
  if (result === 'pass') return 'ok';
  if (result === 'fail') return 'late';
  return '';
}

// "Due 10-12-2026" / "No due date".
export function dueText(date) {
  return date ? `Due ${dmy(date)}` : 'No due date';
}

const STORY_STATUS = { draft: 'Draft', approved: 'Approved', in_progress: 'In progress', done: 'Done' };
export function storyStatusText(status) {
  return STORY_STATUS[status] || status || '';
}

// "Your task" / the assignee's name / "Not assigned".
export function taskOwnerText(task) {
  if (task.mine) return 'You';
  return task.assigneeName || 'Not assigned';
}

// Progress bar width, 0-100.
export function progressWidth(progress) {
  const p = Number(progress?.percent) || 0;
  return Math.max(0, Math.min(100, p));
}
