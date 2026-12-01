import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resultTone, dueText, storyStatusText, taskOwnerText, progressWidth } from '../storyView.js';

test('result tones', () => {
  assert.equal(resultTone('pass'), 'ok');
  assert.equal(resultTone('fail'), 'late');
  assert.equal(resultTone('not_run'), '');
});

test('due text is DD-MM-YYYY', () => {
  assert.equal(dueText('2026-12-10'), 'Due 10-12-2026');
  assert.equal(dueText(null), 'No due date');
});

test('story status and owner', () => {
  assert.equal(storyStatusText('in_progress'), 'In progress');
  assert.equal(storyStatusText('odd'), 'odd');
  assert.equal(taskOwnerText({ mine: true, assigneeName: 'X' }), 'You');
  assert.equal(taskOwnerText({ mine: false, assigneeName: 'Wasay' }), 'Wasay');
  assert.equal(taskOwnerText({ mine: false, assigneeName: null }), 'Not assigned');
});

test('progress width is clamped', () => {
  assert.equal(progressWidth({ percent: 67 }), 67);
  assert.equal(progressWidth({ percent: 140 }), 100);
  assert.equal(progressWidth(null), 0);
});
