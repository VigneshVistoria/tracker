import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bandRows, parseBands, capturedText } from '../metricPage.js';

test('bands seeded from the shared list: no 0 band', () => {
  assert.deepEqual(bandRows([95, 85, 70, 50, null], 'percent', true), [
    { score: 5, text: '95% or more' },
    { score: 4, text: '85% or more' },
    { score: 3, text: '70% or more' },
    { score: 2, text: '50% or more' },
    { score: 1, text: 'anything else (below 50%)' },
    { score: 0, text: 'never - there is no 0 band' },
  ]);
  assert.equal(bandRows([0, 1, 2, 3, null], 'count', false)[4].text, 'anything else (above 3)');
});

test('a fifth threshold gives a 0 band', () => {
  const rows = bandRows([5, 15, 30, 50, 75], 'percent', false);
  assert.equal(rows[0].text, '5% or less');
  assert.deepEqual(rows[5], { score: 0, text: 'above 75%' });
  assert.equal(bandRows([0, 1, 2, 3, 5], 'days', false)[1].text, '1 working day or less');
  assert.deepEqual(bandRows(null, 'percent', true), []);
});

test('parsing the five inputs', () => {
  assert.deepEqual(parseBands(['95', '85', '70', '50', '']), { bands: [95, 85, 70, 50, null] });
  assert.deepEqual(parseBands(['0', '1', '2.5', '3', '5']), { bands: [0, 1, 2.5, 3, 5] });
  assert.equal(parseBands(['95', '', '70', '50', '']).error, 'Score 4 needs a threshold.');
  assert.equal(parseBands(['95', 'x', '70', '50', '']).error, 'Score 4: "x" is not a number.');
});

test('captured lines', () => {
  assert.equal(capturedText({ label: 'Risk flags raised', count: 3, of: null }), 'Risk flags raised: 3');
  assert.equal(capturedText({ label: 'Tasks with a type', count: 71, of: 317 }), 'Tasks with a type: 71 of 317');
  assert.equal(capturedText({ label: 'Chases', count: 0, of: null }), 'Chases: 0 - none recorded');
});
