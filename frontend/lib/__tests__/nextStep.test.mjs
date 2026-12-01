import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepStates, toneClass, toneLabel, boxLabel } from '../nextStep.js';

test('step states around the current one', () => {
  const s = stepStates(['A', 'B', 'C', 'D'], 3);
  assert.deepEqual(s.map((x) => x.state), ['done', 'done', 'current', 'todo']);
  assert.equal(s[2].n, 3);
  assert.deepEqual(stepStates(null, 1), []);
});

test('tones', () => {
  assert.equal(toneClass('problem'), 'problem');
  assert.equal(toneClass('odd'), 'wait');
  assert.equal(toneLabel('action'), 'Your move');
  assert.equal(toneLabel('done'), 'Finished');
});

test('label for the assignee vs PM / Admin', () => {
  assert.equal(boxLabel({ viewer: 'assignee', assigneeName: 'Wasay' }), 'Your next step');
  assert.equal(boxLabel({ viewer: 'manager', assigneeName: 'Wasay' }), "Developer's next step (what Wasay sees)");
  assert.equal(boxLabel({ viewer: 'manager' }), "Developer's next step (what the assignee sees)");
  assert.equal(boxLabel({ viewer: 'manager', subject: 'designer', assigneeName: 'Asha' }), "Designer's next step (what Asha sees)");
  assert.equal(boxLabel({ viewer: 'manager', subject: 'qa', assigneeName: 'Bhavani' }), "QA's next step (what Bhavani sees)");
  assert.equal(boxLabel({ viewer: 'manager', subject: 'qa', assigneeName: null }), "QA's next step (what QA sees)");
  assert.equal(boxLabel({ viewer: 'assignee', subject: 'qa' }), 'Your next step');
});
