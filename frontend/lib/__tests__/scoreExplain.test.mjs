import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bandText, basedOnText, countedText, notEnoughText, overallExplain } from '../scoreExplain.js';

test('band a score fell in', () => {
  const b = [95, 85, 70, 50, null];
  assert.equal(bandText(5, b, 'percent', true), '95% or more');
  assert.equal(bandText(4, b, 'percent', true), '85% to under 95%');
  assert.equal(bandText(1, b, 'percent', true), 'below 50% (anything else)');
  assert.equal(bandText(0, [95, 85, 70, 50, 30], 'percent', true), 'below 30%');
  assert.equal(bandText(5, [0, 1, 2, 3, null], 'count', false), '0 or less');
  assert.equal(bandText(3, [0, 1, 2, 3, null], 'count', false), 'over 1 up to 2');
  assert.equal(bandText(1, [0, 1, 2, 3, null], 'count', false), 'above 3 (anything else)');
  assert.equal(bandText(4, null, 'score', true), null);
});

test('numbers counted', () => {
  assert.equal(countedText({ metric: 'C3', value: 30, numerator: 3, denominator: 10, sample: 10 }), '3 of 10 weekly reports on time');
  assert.equal(countedText({ metric: 'O4', value: 2, numerator: 1, denominator: 5, sample: 5 }), '1 avoidable escalation in 5 QA checks');
  assert.equal(countedText({ metric: 'D4', value: 1, numerator: 1, denominator: null, sample: 4 }), '1 due date change you started');
  assert.equal(countedText({ metric: 'D1', value: null, numerator: 0, denominator: 0, sample: 0 }), null);
});

test('not enough data reasons', () => {
  assert.equal(notEnoughText({ metric: 'D1', sample: 2 }, 5), 'Not enough data: only 2 QA passes; a score needs at least 5.');
  assert.equal(notEnoughText({ metric: 'C1', sample: 1 }, 5), 'Not enough data: only 1 request; a score needs at least 5.');
  assert.equal(notEnoughText({ metric: 'C4', sample: 0 }, 5), 'Not enough data: no decided handovers in the period yet.');
});

test('overall: competencies used, average, based on N of 6', () => {
  const card = {
    competencies: [
      { key: 'D', label: 'Delivery', score: 3.5 },
      { key: 'Q', label: 'Quality', score: null },
      { key: 'P', label: 'Process', score: null },
      { key: 'C', label: 'Collaboration', score: 2.3 },
      { key: 'O', label: 'Ownership', score: 4 },
      { key: 'L', label: 'Client focus', score: null },
    ],
  };
  const o = overallExplain(card);
  assert.equal(o.sumText, '3.5 + 2.3 + 4');
  assert.equal(o.average, 3.3);
  assert.deepEqual(o.skipped.map((c) => c.key), ['Q', 'P', 'L']);
  assert.equal(basedOnText(card), 'Based on 3 of 6 competencies');
});

test('not measured - no access (CC-018)', async () => {
  const { noAccessText } = await import('../scoreExplain.js');
  assert.equal(noAccessText({ name: 'Sadia Anwar', noAccessReason: 'never_logged_in' }), 'Not measured – no access: Sadia Anwar has never logged in.');
  assert.equal(noAccessText({ name: 'X', noAccessReason: 'not_assigned' }), 'Not measured – no access: X is not assigned to the project.');
});
