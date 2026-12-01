import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  coverageLabel,
  filterSlash,
  isEmptyHtml,
  suggestSectionNumber,
  storyTitleFrom,
  defaultEpicFor,
  moveSection,
  wordDiff,
  htmlToText,
  describeHistory,
  threadsFor,
  openThreads,
  readDrafts,
  writeDraft,
  pendingDrafts,
} from '../srsEditor.js';

const SECTIONS = [
  { id: 1, number: '4.1', parentId: null },
  { id: 2, number: '4.2', parentId: null },
  { id: 3, number: '6', parentId: null },
  { id: 4, number: '6.1', parentId: 3 },
  { id: 5, number: '3, 9', parentId: null },
];

test('coverage labels', () => {
  assert.deepEqual(coverageLabel({ state: 'gap', stories: 0, passed: 0, total: 0 }), { text: 'No story', tone: 'late' });
  assert.deepEqual(coverageLabel({ state: 'not_tested', stories: 1, passed: 0, total: 3 }), { text: 'Story, not tested', tone: 'warn' });
  assert.equal(coverageLabel({ state: 'not_tested', stories: 2, passed: 0, total: 3 }).text, '2 stories, not tested');
  assert.deepEqual(coverageLabel({ state: 'partial', stories: 1, passed: 1, total: 3 }), { text: '1/3 passed', tone: 'warn' });
  assert.deepEqual(coverageLabel({ state: 'failed', stories: 1, passed: 1, total: 3 }), { text: 'Failed · 1/3 passed', tone: 'late' });
  assert.deepEqual(coverageLabel({ state: 'passed', stories: 1, passed: 3, total: 3 }), { text: '3/3 passed', tone: 'ok' });
});

test('"/" menu filters by what is typed', () => {
  assert.equal(filterSlash('').length, 4);
  assert.deepEqual(filterSlash('req').map((i) => i.key), ['requirement']);
  assert.deepEqual(filterSlash('T').map((i) => i.key), ['text', 'table']);
  assert.deepEqual(filterSlash('zzz'), []);
});

test('empty text', () => {
  assert.equal(isEmptyHtml('<p></p>'), true);
  assert.equal(isEmptyHtml('<p>&nbsp; </p>'), true);
  assert.equal(isEmptyHtml('<p>x</p>'), false);
  assert.equal(isEmptyHtml('<table><tr><td></td></tr></table>'), false);
});

test('suggested section numbers', () => {
  assert.equal(suggestSectionNumber(SECTIONS), '10');
  assert.equal(suggestSectionNumber(SECTIONS.slice(0, 4)), '7');
  assert.equal(suggestSectionNumber(SECTIONS, 3), '6.2');
  assert.equal(suggestSectionNumber(SECTIONS, 1), '4.1.1');
});

test('story title from requirement text', () => {
  assert.equal(storyTitleFrom('  Lien release;  after approval the lock is removed '), 'Lien release; after approval the lock is removed');
  const long = 'A formal lien can be recorded only against a registered title deed; the title deed reference is mandatory and is checked against the register';
  const t = storyTitleFrom(long);
  assert.ok(t.length <= 121 && t.endsWith('…'));
  assert.ok(!t.includes('register…') || t.length < long.length);
});

test('default epic for a section', () => {
  const epics = [
    { id: 1, srsSection: 'SRS 4.1, 4.3, 4.4' },
    { id: 2, srsSection: 'SRS 4.2' },
    { id: 6, srsSection: 'SRS 3, 9' },
  ];
  assert.equal(defaultEpicFor(epics, '4.1').id, 1);
  assert.equal(defaultEpicFor(epics, '4.2').id, 2);
  assert.equal(defaultEpicFor(epics, '3, 9').id, 6);
  assert.equal(defaultEpicFor(epics, '7').id, 1);
  assert.equal(defaultEpicFor([], '7'), null);
});

test('moving sections keeps subsections with their parent', () => {
  const ids = (o) => o && o.map((s) => `${s.id}${s.parentId ? `<${s.parentId}` : ''}`).join(' ');
  assert.equal(ids(moveSection(SECTIONS, 3, 'up')), '1 3 4<3 2 5');
  assert.equal(ids(moveSection(SECTIONS, 2, 'down')), '1 3 4<3 2 5');
  assert.equal(moveSection(SECTIONS, 1, 'up'), null);
  assert.equal(moveSection(SECTIONS, 4, 'up'), null);
  const two = [...SECTIONS, { id: 7, number: '6.2', parentId: 3 }];
  two.splice(4, 0, two.pop());
  assert.equal(ids(moveSection(two, 7, 'up')), '1 2 3 7<3 4<3 5');
});

test('word diff', () => {
  assert.deepEqual(wordDiff('warned 30 days ahead', 'warned 60 days ahead'), [
    { type: 'same', text: 'warned ' },
    { type: 'del', text: '30' },
    { type: 'add', text: '60' },
    { type: 'same', text: ' days ahead' },
  ]);
  assert.deepEqual(wordDiff('', 'new'), [{ type: 'add', text: 'new' }]);
  assert.deepEqual(wordDiff('old', ''), [{ type: 'del', text: 'old' }]);
});

test('html to text', () => {
  assert.equal(htmlToText('<p>A &amp; B</p><table><tr><td>1</td><td>2</td></tr></table>'), 'A & B 1 2');
});

test('history rows in words', () => {
  assert.deepEqual(describeHistory({ entityType: 'requirement', action: 'updated', before: { code: 'LN-13', text: 'a', priority: 'medium' }, after: { code: 'LN-13', text: 'b', priority: 'high' } }), {
    title: 'Changed LN-13',
    before: 'a',
    after: 'b',
    priority: 'Medium → High',
  });
  assert.equal(describeHistory({ entityType: 'requirement', action: 'updated', before: { code: 'LN-1', text: 'a', priority: 'low' }, after: { code: 'LN-1', text: 'b', priority: 'low' } }).priority, null);
  assert.deepEqual(describeHistory({ entityType: 'srs', action: 'unlocked', reason: 'Client asked' }), { title: 'Unlocked', detail: 'Client asked' });
  assert.equal(describeHistory({ entityType: 'block', action: 'updated', before: { html: '<p>x</p>' }, after: { html: '<p>y</p>' } }).after, 'y');
  assert.equal(describeHistory({ entityType: 'section', action: 'created', after: { number: '7', title: 'Master lists' } }).title, 'Added section 7 Master lists');
});

test('comment threads per target', () => {
  const comments = [
    { id: 1, sectionId: null, requirementId: null, resolved: false },
    { id: 2, sectionId: 4, requirementId: null, resolved: true },
    { id: 3, sectionId: null, requirementId: 9, resolved: false },
  ];
  assert.deepEqual(threadsFor(comments).map((c) => c.id), [1]);
  assert.deepEqual(threadsFor(comments, { requirementId: 9 }).map((c) => c.id), [3]);
  assert.equal(openThreads(comments, { sectionId: 4 }), 0);
});

test('local drafts: saved, read back, cleared, only reported when they differ', () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  writeDraft(storage, 1, 'block:5', { html: '<p>mine</p>' });
  writeDraft(storage, 1, 'req:9', { text: 'same', priority: 'high' });
  assert.deepEqual(Object.keys(readDrafts(storage, 1)), ['block:5', 'req:9']);
  const blocks = [
    { id: 5, kind: 'text', html: '<p>server</p>' },
    { id: 6, kind: 'requirement', requirement: { id: 9, text: 'same', priority: 'high' } },
  ];
  assert.deepEqual(pendingDrafts(readDrafts(storage, 1), blocks).map((d) => d.key), ['block:5']);
  writeDraft(storage, 1, 'block:5', null);
  writeDraft(storage, 1, 'req:9', null);
  assert.equal(store.size, 0);
  store.set('srs-editor-drafts:2', '{bad json');
  assert.deepEqual(readDrafts(storage, 2), {});
});
