import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actionLabel, countText, issueWhere, unresolvedNames, choicesPayload, fileProblem } from '../srsImport.js';

test('action labels', () => {
  assert.deepEqual(actionLabel('create'), { text: 'New', tone: 'ok' });
  assert.deepEqual(actionLabel('link'), { text: 'Link only', tone: 'warn' });
  assert.deepEqual(actionLabel('odd'), { text: 'odd', tone: '' });
});

test('count text', () => {
  assert.equal(countText({ create: 3, update: 1, unchanged: 0 }), '3 new, 1 updated');
  assert.equal(countText({ create: 0, link: 2, unchanged: 5 }), '2 link only, 5 no change');
  assert.equal(countText({ create: 0 }), '0');
  assert.equal(countText(null), '0');
});

test('issue location', () => {
  assert.equal(issueWhere({ sheet: 'Tracker Import', row: 5, id: 'T-1', field: 'Assignee' }), 'row 5 · T-1 · Assignee');
  assert.equal(issueWhere({ sheet: 'Open Decisions', row: 2, id: null, field: null }), 'Open Decisions · row 2');
  assert.equal(issueWhere({ sheet: 'Tracker Import', row: null, id: null, field: null }), 'File');
});

test('assignee choices', () => {
  const unknown = [{ name: 'Emmunavel' }, { name: 'Ravi' }];
  assert.deepEqual(unresolvedNames(unknown, {}), ['Emmunavel', 'Ravi']);
  assert.deepEqual(unresolvedNames(unknown, { Emmunavel: '7', Ravi: '' }), ['Ravi']);
  assert.deepEqual(unresolvedNames(unknown, { Emmunavel: '7', Ravi: '0' }), []);
  assert.equal(choicesPayload({ Emmunavel: '7', Ravi: '0', X: '' }), '{"Emmunavel":7,"Ravi":0}');
});

test('file checks', () => {
  assert.equal(fileProblem(null), 'Choose the .xlsx file.');
  assert.equal(fileProblem({ name: 'a.csv', size: 1 }), 'The file must be an Excel .xlsx workbook.');
  assert.equal(fileProblem({ name: 'a.XLSX', size: 6 * 1024 * 1024 }), 'The file can be at most 5 MB.');
  assert.equal(fileProblem({ name: 'Work_Item_Tree_Import_v5.xlsx', size: 1000 }), null);
});
