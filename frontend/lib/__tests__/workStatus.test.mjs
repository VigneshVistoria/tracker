import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMyWork, OWN_TASK } from '../developerWorkGroups.js';
import { countByWorkStatus, filterByWorkStatus, dueLabel, sinceText, readWorkStatusFilter, saveWorkStatusFilter } from '../workStatus.js';

// Work status (2026-11-26, switch "mywork_work_status").
const today = '2026-11-17';
const ME = 7;
let nextId = 500;
const task = (status, extra = {}) => ({ id: nextId++, status, title: status, projectId: 1, projectName: 'LMS', dueDate: null, assigneeUserId: ME, dueDateCommittedByUserId: ME, pmWaitWorkingDays: 0, ...extra });

test('switch ON: a task blocked by someone else stays in Working, never late, Blocked lines give way to Work status', () => {
  const t = task('Development', { dueDate: '2026-11-10' });
  const inboundTickets = [{ id: 1, status: 'open', parentTaskId: t.id, ownerUserId: 44, ownerName: 'Asha', title: 'DB access' }];
  const off = buildMyWork({ tasks: [t], inboundTickets, userId: ME, today });
  const ws = new Map([[t.id, { kind: 'waiting', label: 'Waiting on Asha (#9)', since: '2026-11-12' }]]);
  const on = buildMyWork({ tasks: [t], inboundTickets, userId: ME, today, workStatus: ws });
  assert.equal(off.working.length, 0);
  assert.equal(on.submitted.length, 0);
  const row = on.working[0];
  // Lateness exactly as with the switch OFF.
  assert.equal(row.late, off.submitted[0].late);
  assert.equal(row.late, 0);
  assert.deepEqual([row.status, row.blockedStatus, row.blocked, row.doFirst], ['Working on it', false, [], []]);
  assert.deepEqual(row.workStatus, ws.get(t.id));
  assert.equal(dueLabel(row, today).text, 'Due 10-11-2026');
});

test('switch ON: lateness of every other row is unchanged', () => {
  const tasks = [task('Development', { dueDate: '2026-11-10' }), task('Failed', { dueDate: '2026-11-15' }), task('Feedback', { dueDate: '2026-11-01' })];
  const off = buildMyWork({ tasks, userId: ME, today });
  const on = buildMyWork({ tasks, userId: ME, today, workStatus: new Map() });
  const lates = (w) => [...w.working, ...w.submitted].map((r) => [r.key, r.late]).sort();
  assert.deepEqual(lates(on), lates(off));
  assert.ok(on.working.every((r) => r.workStatus.kind === 'own'));
});

test('switch ON: peer reviews are Reviewing; dependency, handover and confirm rows are Own task', () => {
  const sub = task('Feedback', { dueDate: '2026-11-25', dueDateCommittedByUserId: null, projectId: 2 });
  const { working } = buildMyWork({
    tasks: [sub],
    trackingProjects: new Set([2]),
    peerReviews: [{ id: 90, title: 'Login', assigneeUserId: 3, assigneeFullName: 'Ahmed', projectId: 1, qaReviewDueDate: '2026-11-18' }],
    handovers: [{ id: 1, taskId: 91, taskTitle: 'Design', projectId: 1 }],
    ownedTickets: [{ id: 5, status: 'open', parentTaskId: 92, title: 'Keys', createdByUserId: 3, createdByName: 'Nadia', needByDate: '2026-11-20' }],
    userId: ME,
    today,
    workStatus: new Map(),
  });
  const peer = working.find((r) => r.key === 'peer-90');
  assert.deepEqual([peer.status, peer.workStatus.label, peer.workStatus.kind], ['Peer review', "Reviewing Ahmed's work", 'reviewing']);
  for (const key of ['handover-1', 'dep-5', `commit-${sub.id}`]) assert.deepEqual(working.find((r) => r.key === key).workStatus, OWN_TASK);
  assert.deepEqual(countByWorkStatus(working), { all: 4, own: 3, waiting: 0, blocked: 0, reviewing: 1 });
  assert.deepEqual(filterByWorkStatus(working, 'reviewing').map((r) => r.key), ['peer-90']);
  assert.equal(filterByWorkStatus(working, 'all').length, 4);
});

test('switch OFF: no workStatus on any row (unchanged behaviour)', () => {
  const { working } = buildMyWork({ tasks: [task('Development')], peerReviews: [{ id: 95, assigneeUserId: 3, assigneeFullName: 'Ahmed' }], userId: ME, today });
  assert.ok(working.every((r) => r.workStatus == null));
  assert.equal(working.find((r) => r.key === 'peer-95').status, "Review Ahmed's work");
});

test('due label wording', () => {
  assert.deepEqual(dueLabel({ date: null, late: 0 }, today), { text: 'No due date', tone: 'none' });
  assert.deepEqual(dueLabel({ date: '2026-11-17', late: 0 }, today), { text: 'Due today', tone: 'normal' });
  assert.deepEqual(dueLabel({ date: '2026-11-20', late: 0 }, today), { text: 'Due 20-11-2026', tone: 'normal' });
  assert.deepEqual(dueLabel({ date: '2026-11-12', late: 5 }, today), { text: 'Overdue · due 12-11-2026', tone: 'late' });
  // Submitted rows are never late, so never "Overdue".
  assert.deepEqual(dueLabel({ date: '2026-11-12', late: 0 }, today), { text: 'Due 12-11-2026', tone: 'normal' });
});

test('since tooltip and remembered filter per user', () => {
  assert.equal(sinceText({ since: '2026-11-20' }), 'since 20-11-2026');
  assert.equal(sinceText({ since: null }), null);
  const store = {};
  globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
  assert.equal(readWorkStatusFilter('k', 1), 'all');
  saveWorkStatusFilter('k', 1, 'blocked');
  assert.equal(readWorkStatusFilter('k', 1), 'blocked');
  assert.equal(readWorkStatusFilter('k', 2), 'all');
  store['k:3'] = 'junk';
  assert.equal(readWorkStatusFilter('k', 3), 'all');
  delete globalThis.localStorage;
});

// Team tasks (PM) - column, filter and request (2026-11-26).
import { withWorkStatusColumn, workStatusFilterOptions, setWorkStatusParam } from '../workStatus.js';

const COLS = [{ key: 'id' }, { key: 'assigneeEmail' }, { key: 'title', render: () => 'T' }, { key: 'status' }];
const parts = {
  column: { key: 'workStatus' },
  lineUnderTitle: (title) => ({ ...title, withLine: true }),
};

test('Team tasks column: switch OFF leaves the columns exactly as they were', () => {
  assert.equal(withWorkStatusColumn(COLS, { on: false, narrow: false }, parts), COLS);
  assert.equal(withWorkStatusColumn(COLS, { on: false, narrow: true }, parts), COLS);
});

test('Team tasks column: ON adds "Work status" right after Title; ON on phones puts a line under the title instead', () => {
  const wide = withWorkStatusColumn(COLS, { on: true, narrow: false }, parts);
  assert.deepEqual(wide.map((c) => c.key), ['id', 'assigneeEmail', 'title', 'workStatus', 'status']);
  const phone = withWorkStatusColumn(COLS, { on: true, narrow: true }, parts);
  assert.deepEqual(phone.map((c) => c.key), ['id', 'assigneeEmail', 'title', 'status']);
  assert.equal(phone[2].withLine, true);
  // Never changes the array it was given.
  assert.deepEqual(COLS.map((c) => c.key), ['id', 'assigneeEmail', 'title', 'status']);
  // No Title column: nothing to attach to.
  assert.deepEqual(withWorkStatusColumn([{ key: 'id' }], { on: true, narrow: false }, parts).map((c) => c.key), ['id']);
});

test('filter: All · Own task · Waiting · Blocked · Reviewing, each with its count', () => {
  assert.deepEqual(workStatusFilterOptions({ all: 9, own: 4, waiting: 3, blocked: 1, reviewing: 1 }), [
    { key: 'all', label: 'All (9)' },
    { key: 'own', label: 'Own task (4)' },
    { key: 'waiting', label: 'Waiting (3)' },
    { key: 'blocked', label: 'Blocked (1)' },
    { key: 'reviewing', label: 'Reviewing (1)' },
  ]);
  assert.equal(workStatusFilterOptions(null)[2].label, 'Waiting (0)');
});

test('filter: request sends workStatus only for a real choice', () => {
  assert.equal(setWorkStatusParam(new URLSearchParams(), 'all').toString(), '');
  assert.equal(setWorkStatusParam(new URLSearchParams('status=Development'), 'blocked').toString(), 'status=Development&workStatus=blocked');
});

test('filter on My work: counts match each filtered list, and All is everything', () => {
  const rows = [
    { key: 'a', workStatus: { kind: 'own' } },
    { key: 'b', workStatus: { kind: 'waiting' } },
    { key: 'c', workStatus: { kind: 'waiting' } },
    { key: 'd', workStatus: { kind: 'blocked' } },
    { key: 'e', workStatus: { kind: 'reviewing' } },
  ];
  const counts = countByWorkStatus(rows);
  for (const k of ['own', 'waiting', 'blocked', 'reviewing']) assert.equal(filterByWorkStatus(rows, k).length, counts[k]);
  assert.equal(filterByWorkStatus(rows, 'all').length, counts.all);
});

test('Due labels across Working and Submitted rows from buildMyWork (switch ON)', () => {
  const t = (status, dueDate) => ({ id: nextId++, status, title: status, projectId: 1, dueDate, assigneeUserId: ME, dueDateCommittedByUserId: ME, pmWaitWorkingDays: 0 });
  const late = t('Development', '2026-11-12');
  const due = t('Development', '2026-11-17');
  const future = t('Failed', '2026-11-30');
  const none = t('Development', null);
  const sentLate = t('Feedback', '2026-11-01');
  const w = buildMyWork({ tasks: [late, due, future, none, sentLate], userId: ME, today, workStatus: new Map() });
  const label = (task) => dueLabel([...w.working, ...w.submitted].find((r) => r.key === `task-${task.id}`), today);
  assert.deepEqual(label(late), { text: 'Overdue · due 12-11-2026', tone: 'late' });
  assert.deepEqual(label(due), { text: 'Due today', tone: 'normal' });
  assert.deepEqual(label(future), { text: 'Due 30-11-2026', tone: 'normal' });
  assert.deepEqual(label(none), { text: 'No due date', tone: 'none' });
  // Submitted: never "Overdue", even past its date.
  assert.deepEqual(label(sentLate), { text: 'Due 01-11-2026', tone: 'normal' });
});

// [CC-008] the task being waited for.
import { waitingDetailParts, DUE_TONE_COLOR } from '../workStatus.js';

test('waiting detail: text, coloured due part (red / grey / green), waiting since', () => {
  const ws = (due) => ({
    kind: 'waiting',
    label: 'Waiting on Sara · #353',
    since: '2026-11-20',
    detail: { text: '#353 Build API · Development', due, since: 'waiting since 20-11-2026' },
  });
  assert.deepEqual(waitingDetailParts(ws({ text: 'Due 30-11-2026 (in 4 days)', tone: 'normal' })), {
    text: '#353 Build API · Development', due: 'Due 30-11-2026 (in 4 days)', tone: 'normal', color: undefined, since: 'waiting since 20-11-2026',
  });
  assert.equal(waitingDetailParts(ws({ text: 'Overdue · due 20-11-2026 (6 days)', tone: 'late' })).color, 'var(--ds-color-error-dark)');
  assert.equal(waitingDetailParts(ws({ text: 'No due date', tone: 'none' })).color, 'var(--ds-text-secondary)');
  assert.equal(waitingDetailParts(ws({ text: 'Done 24-11-2026', tone: 'done' })).color, 'var(--ds-color-success-dark)');
  assert.deepEqual(Object.keys(DUE_TONE_COLOR).sort(), ['done', 'late', 'none', 'normal']);
});

test('waiting detail: nothing for other kinds or without detail (switch OFF / older server)', () => {
  assert.equal(waitingDetailParts(null), null);
  assert.equal(waitingDetailParts({ kind: 'own', label: 'Own task' }), null);
  assert.equal(waitingDetailParts({ kind: 'blocked', label: 'Blocked: x', detail: { text: 'x', due: { text: 'y', tone: 'late' } } }), null);
  assert.equal(waitingDetailParts({ kind: 'waiting', label: 'Waiting on Sara · #353' }), null);
});
