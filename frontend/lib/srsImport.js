// Requirements work-item import (2026-12-01) - display helpers for the
// upload / preview page (pages/requirements/import.js). Pure.

export const ACTION_LABELS = {
  create: { text: 'New', tone: 'ok' },
  update: { text: 'Updated', tone: 'warn' },
  unchanged: { text: 'No change', tone: '' },
  link: { text: 'Link only', tone: 'warn' },
};

export function actionLabel(action) {
  return ACTION_LABELS[action] || { text: action, tone: '' };
}

// "3 new, 1 updated" from { create, update, unchanged, link }.
export function countText(c) {
  if (!c) return '0';
  const parts = [];
  if (c.create) parts.push(`${c.create} new`);
  if (c.update) parts.push(`${c.update} updated`);
  if (c.link) parts.push(`${c.link} link only`);
  if (c.unchanged) parts.push(`${c.unchanged} no change`);
  return parts.length ? parts.join(', ') : '0';
}

export function issueWhere(i) {
  const bits = [];
  if (i.sheet && i.sheet !== 'Tracker Import') bits.push(i.sheet);
  if (i.row) bits.push(`row ${i.row}`);
  if (i.id) bits.push(i.id);
  if (i.field) bits.push(i.field);
  return bits.join(' · ') || 'File';
}

// Names still needing a person: every unknown assignee without a choice.
// choices: { [name]: '' | '0' | '<user id>' } ('0' = leave unassigned).
export function unresolvedNames(unknownAssignees, choices) {
  return (unknownAssignees || []).filter((u) => !(choices && choices[u.name] !== undefined && choices[u.name] !== '')).map((u) => u.name);
}

// The assignees field sent with the file: only answered names, as numbers.
export function choicesPayload(choices) {
  const out = {};
  for (const [name, v] of Object.entries(choices || {})) {
    if (v === '' || v == null) continue;
    out[name] = Number(v);
  }
  return JSON.stringify(out);
}

export const IMPORT_MAX_MB = 5;

export function fileProblem(file) {
  if (!file) return 'Choose the .xlsx file.';
  if (!/\.xlsx$/i.test(file.name)) return 'The file must be an Excel .xlsx workbook.';
  if (file.size > IMPORT_MAX_MB * 1024 * 1024) return `The file can be at most ${IMPORT_MAX_MB} MB.`;
  return null;
}
