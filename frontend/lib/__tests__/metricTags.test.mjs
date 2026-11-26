import { test } from 'node:test';
import assert from 'node:assert/strict';
import { metricTags } from '../metricTags.js';

test('tags', () => {
  assert.deepEqual(metricTags({ automation: 'depends' }), ['Needs a person']);
  assert.deepEqual(metricTags({ automation: 'automated', notScored: true }), ['Automatic', 'Not scored']);
  assert.deepEqual(metricTags({ automation: null }), []);
});
