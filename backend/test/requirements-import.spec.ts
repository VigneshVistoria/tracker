import { ImportContext, matchAssignee, parseEstimate, parsePriority, parseSourceRef, planImport, roleToKind, splitLines, storyParts, textToHtml, UNASSIGNED } from '../src/requirements/srs-import';
import { TaskPriority } from '../src/tasks/task-priority.enum';

// Requirements work-item import (2026-12-01): the pure planner behind both
// the preview and the import.
const HEADER = ['ID', 'Parent ID', 'Level', 'Work Item Type', 'Role', 'Title', 'Description', 'Acceptance Criteria', 'Open Decisions', 'Source Ref', 'Priority', 'Estimate', 'Assignee', 'Status', 'QA Result'];
type Row = Partial<Record<(typeof HEADER)[number], string>>;
const sheet = (rows: Row[], name = 'Tracker Import') => ({ name, rows: [HEADER, ...rows.map((r) => HEADER.map((h) => r[h] ?? ''))] });

const USERS = [
  { id: 1, email: 'pm@x.io', fullName: 'Vignesh Selvaraj', role: 'program_manager' },
  { id: 2, email: 'bhavani@x.io', fullName: 'Bhavani S', role: 'qa' },
  { id: 3, email: 'emmanuel@x.io', fullName: 'Emmanuel Joseph', role: 'developer' },
  { id: 4, email: 'admin@x.io', fullName: 'Admin Person', role: 'admin' },
  { id: 5, email: 'ravi@x.io', fullName: 'Ravi Kumar', role: 'developer' },
  { id: 6, email: 'ravi.k@x.io', fullName: 'Ravi Krishnan', role: 'developer' },
];

const ctx = (over: Partial<ImportContext> = {}): ImportContext => ({
  trackingOn: true,
  users: USERS,
  projectUserIds: [1, 2, 3, 5],
  keys: [],
  epics: [],
  stories: [],
  requirements: [
    { id: 101, code: 'LN-01' },
    { id: 102, code: 'LN-02' },
  ],
  tasks: [{ id: 500, title: 'Existing work', assigneeUserId: 3, status: 'Development' }],
  clientItems: [],
  assigneeChoices: {},
  ...over,
});

const BASE: Row[] = [
  { ID: 'EP-1', Level: '1', 'Work Item Type': 'Epic', Title: 'Formal lien', 'Source Ref': 'SRS 4.1' },
  { ID: 'US-1', 'Parent ID': 'EP-1', Level: '2', 'Work Item Type': 'User Story', Title: 'Record a lien', Description: 'As a clerk, I want to record a lien so that it is tracked.', 'Acceptance Criteria': '1. Lien saved\n2. Deed locked', 'Source Ref': 'LN-01, TRK-500' },
  { ID: 'T-1', 'Parent ID': 'US-1', Level: '3', 'Work Item Type': 'Task', Role: 'Backend Developer', Title: 'Lien API', Assignee: 'emmanuel@x.io', Priority: 'High', Estimate: '8h', 'Source Ref': 'LN-02' },
  { ID: 'T-2', 'Parent ID': 'US-1', Level: '3', 'Work Item Type': 'Task', Role: 'QA', Title: 'Test lien API', Assignee: 'Bhavani', Priority: 'Low' },
];

describe('Requirements import planner', () => {
  it('plans a clean tree: epic -> story (criteria, links) -> tasks', () => {
    const p = planImport([sheet(BASE)], ctx());
    expect(p.issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(p.epics).toEqual([expect.objectContaining({ extId: 'EP-1', action: 'create', code: 'EP-1', srsSection: 'SRS 4.1' })]);
    const s = p.stories[0];
    expect(s).toMatchObject({ extId: 'US-1', action: 'create', code: 'US-1', asA: 'clerk', iWant: 'to record a lien', soThat: 'it is tracked' });
    expect(s.criteria.map((c) => c.text)).toEqual(['Lien saved', 'Deed locked']);
    // LN-01 from the story row, LN-02 from the task row; TRK-500 linked (existing task, not copied).
    expect(s.addRequirementIds.sort()).toEqual([101, 102]);
    expect(s.addTickets).toEqual([{ taskId: 500, kind: 'dev' }]);
    expect(p.tasks.map((t) => [t.extId, t.action, t.kind, t.assigneeUserId, t.priority, t.estimatedHours])).toEqual([
      ['T-1', 'create', 'dev', 3, TaskPriority.HIGH, 8],
      ['T-2', 'create', 'qa', 2, null, null],
    ]);
    expect(p.tasks[0]).toMatchObject({ taskType: 'feature', requirementId: 'LN-02' });
    // Bhavani -> Bhavani S (partial) and Low -> Not set are warnings.
    const warnings = p.issues.filter((i) => i.severity === 'warning').map((i) => i.message);
    expect(warnings).toEqual(expect.arrayContaining([expect.stringContaining('matched to Bhavani S'), expect.stringContaining('no Low')]));
    expect(p.counts).toMatchObject({ rows: 4, epics: { create: 1 }, stories: { create: 1 }, tasks: { create: 2 }, criteria: { create: 2 }, requirementLinks: 2, existingTaskLinks: 1, errors: 0 });
  });

  it('errors: missing / wrong-level parent, duplicate ID, level vs type, title too long', () => {
    const p = planImport(
      [
        sheet([
          ...BASE,
          { ID: 'T-1', 'Parent ID': 'US-1', Level: '3', Title: 'dup' },
          { ID: 'T-3', 'Parent ID': 'EP-1', Level: '3', Title: 'Under an epic' },
          { ID: 'T-4', 'Parent ID': 'NOPE', Level: '3', Title: 'Orphan' },
          { ID: 'US-2', 'Parent ID': 'EP-1', Level: '2', 'Work Item Type': 'Task', Title: 'Wrong type' },
          { ID: 'EP-2', Level: '4', Title: 'Bad level' },
          { ID: 'T-5', 'Parent ID': 'US-1', Level: '3', Title: 'x'.repeat(151) },
          { ID: '', 'Parent ID': 'US-1', Level: '3', Title: 'No id' },
        ]),
      ],
      ctx(),
    );
    const errs = p.issues.filter((i) => i.severity === 'error').map((i) => `${i.id}|${i.field}|${i.message}`);
    expect(errs).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^T-1\|ID\|Duplicate ID - also on row 4/),
        expect.stringMatching(/^T-3\|Parent ID\|.*must be a User Story/),
        expect.stringMatching(/^T-4\|Parent ID\|Parent ID "NOPE" is not in the file/),
        expect.stringMatching(/^US-2\|Work Item Type\|/),
        expect.stringMatching(/^EP-2\|Level\|/),
        expect.stringMatching(/^T-5\|Title\|.*150/),
        expect.stringMatching(/^null\|ID\|ID is required/),
      ]),
    );
    expect(p.counts.errors).toBe(7);
  });

  it('unknown assignee (Emmunavel) is an error with suggestions until the PM picks someone', () => {
    const rows = [...BASE.slice(0, 2), { ID: 'T-9', 'Parent ID': 'US-1', Level: '3', Title: 'Work', Assignee: 'Emmunavel' }];
    const p = planImport([sheet(rows)], ctx());
    expect(p.unknownAssignees).toEqual([{ name: 'Emmunavel', rows: [4], suggestions: [expect.objectContaining({ id: 3, name: 'Emmanuel Joseph', onProject: true })] }]);
    expect(p.counts.errors).toBe(1);
    const picked = planImport([sheet(rows)], ctx({ assigneeChoices: { emmunavel: 3 } }));
    expect(picked.counts.errors).toBe(0);
    expect(picked.tasks[0].assigneeUserId).toBe(3);
    const none = planImport([sheet(rows)], ctx({ assigneeChoices: { Emmunavel: UNASSIGNED } }));
    expect(none.counts.errors).toBe(0);
    expect(none.tasks[0].assigneeUserId).toBeNull();
  });

  it('matchAssignee: email, full name, unique words; ambiguous and non-assignable roles are unknown', () => {
    expect(matchAssignee('BHAVANI@x.io', USERS, {})).toMatchObject({ kind: 'user', via: 'email', user: { id: 2 } });
    expect(matchAssignee('vignesh  selvaraj', USERS, {})).toMatchObject({ kind: 'user', via: 'name', user: { id: 1 } });
    expect(matchAssignee('Ravi', USERS, {})).toMatchObject({ kind: 'unknown' });
    expect((matchAssignee('Ravi', USERS, {}) as any).suggestions.map((u: any) => u.id).sort()).toEqual([5, 6]);
    expect(matchAssignee('Admin Person', USERS, {})).toMatchObject({ kind: 'unknown' });
    // A pick of an admin is ignored (not assignable).
    expect(matchAssignee('Admin Person', USERS, { 'Admin Person': 4 })).toMatchObject({ kind: 'unknown' });
  });

  it('re-upload: matches by ID, updates changed rows, never changes existing tasks, keeps extra criteria', () => {
    const c = ctx({
      keys: [
        { kind: 'epic', externalId: 'EP-1', entityId: 10 },
        { kind: 'story', externalId: 'US-1', entityId: 20 },
        { kind: 'task', externalId: 'T-1', entityId: 500 },
      ],
      epics: [{ id: 10, code: 'EP-1', name: 'Formal lien', srsSection: 'SRS 4.1', deleted: false }],
      stories: [
        {
          id: 20,
          code: 'US-1',
          epicId: 10,
          title: 'Record a lien',
          asA: 'clerk',
          iWant: 'to record a lien',
          soThat: 'it is tracked',
          status: 'approved',
          deleted: false,
          criteria: [
            { id: 1, position: 1, text: 'Lien saved', result: 'pass' },
            { id: 2, position: 2, text: 'Deed locked (old)', result: 'pass' },
            { id: 3, position: 3, text: 'Extra', result: 'not_run' },
          ],
          requirementIds: [101],
          tickets: [{ taskId: 500, kind: 'dev' }],
        },
      ],
    });
    const p = planImport([sheet(BASE)], c);
    expect(p.counts.errors).toBe(0);
    expect(p.epics[0]).toMatchObject({ action: 'unchanged', existingId: 10 });
    expect(p.stories[0]).toMatchObject({ action: 'update', existingId: 20, addRequirementIds: [102], addTickets: [] });
    expect(p.stories[0].criteria.map((x) => [x.action, x.resetsResult])).toEqual([
      ['unchanged', false],
      ['update', true],
    ]);
    // T-1 is TRK-500: already linked as dev -> unchanged; its title differs -> warning only.
    expect(p.tasks[0]).toMatchObject({ extId: 'T-1', action: 'unchanged', existingTaskId: 500 });
    const msgs = p.issues.map((i) => i.message);
    expect(msgs).toEqual(expect.arrayContaining([expect.stringContaining('TRK-500 - its title differs'), expect.stringContaining('extra ones are kept'), expect.stringContaining('goes back to Not run')]));
    expect(p.tasks[1]).toMatchObject({ extId: 'T-2', action: 'create' });
  });

  it('a story moved to a NEW epic counts as an update', () => {
    const c = ctx({
      keys: [{ kind: 'story', externalId: 'US-1', entityId: 20 }],
      stories: [{ id: 20, code: 'US-1', epicId: 99, title: 'Record a lien', asA: 'clerk', iWant: 'to record a lien', soThat: 'it is tracked', status: 'draft', deleted: false, criteria: [{ id: 1, position: 1, text: 'Lien saved', result: 'not_run' }, { id: 2, position: 2, text: 'Deed locked', result: 'not_run' }], requirementIds: [101], tickets: [{ taskId: 500, kind: 'dev' }] }],
    });
    expect(planImport([sheet(BASE.slice(0, 2))], c).stories[0].action).toBe('update');
  });

  it('a deleted imported story is an error; a new ID colliding with an existing code gets the next code', () => {
    const c = ctx({
      keys: [{ kind: 'story', externalId: 'US-1', entityId: 20 }],
      stories: [{ id: 20, code: 'US-1', epicId: 1, title: 't', asA: null, iWant: null, soThat: null, status: 'draft', deleted: true, criteria: [], requirementIds: [], tickets: [] }],
    });
    const p = planImport([sheet(BASE)], c);
    expect(p.issues.find((i) => i.id === 'US-1' && i.severity === 'error')!.message).toMatch(/deleted in Tracker/);
    const c2 = ctx({ stories: [{ id: 20, code: 'US-1', epicId: 1, title: 't', asA: null, iWant: null, soThat: null, status: 'draft', deleted: false, criteria: [], requirementIds: [], tickets: [] }] });
    const p2 = planImport([sheet(BASE)], c2);
    expect(p2.stories[0]).toMatchObject({ action: 'create', code: 'US-02' });
  });

  it('Open Decisions sheet -> client items linked to the story; closed ones need a resolution', () => {
    const dec = { name: 'Open Decisions', rows: [['Decision ID', 'Story ID', 'Decision', 'Owner', 'Baseline', 'Status'], ['D-1', 'US-1', 'Which court fees?', 'Client', 'Use 2025 table', 'Open'], ['D-2', 'US-1', 'Deed lock scope', 'PM', '', 'Closed'], ['D-3', 'US-9', 'Unknown story', '', '', '']] };
    const p = planImport([sheet(BASE), dec], ctx());
    expect(p.decisions.map((d) => [d.extId, d.storyExtId, d.action, d.close, d.owner])).toEqual([
      ['D-1', 'US-1', 'create', false, 'Client'],
      ['D-2', 'US-1', 'create', true, 'PM'],
    ]);
    expect(p.decisions[1].resolution!.length).toBeGreaterThanOrEqual(10);
    expect(p.issues.find((i) => i.id === 'D-3')!.message).toMatch(/Story "US-9" is not a User Story/);
  });

  it('Open Decisions column is used when there is no sheet', () => {
    const rows = BASE.map((r) => (r.ID === 'US-1' ? { ...r, 'Open Decisions': '- Fee table?\n- Lock scope?' } : r));
    const p = planImport([sheet(rows)], ctx());
    expect(p.decisions.map((d) => [d.extId, d.question])).toEqual([
      ['US-1#1', 'Fee table?'],
      ['US-1#2', 'Lock scope?'],
    ]);
  });

  it('Status / QA Result are reported once, not imported', () => {
    const rows = BASE.map((r) => ({ ...r, Status: 'In Progress', 'QA Result': 'Pass' }));
    const p = planImport([sheet(rows)], ctx());
    const notes = p.issues.filter((i) => i.field === 'Status' || i.field === 'QA Result');
    expect(notes).toHaveLength(2);
    expect(p.counts.errors).toBe(0);
  });

  it('no tracking: no type / requirement ID on tasks', () => {
    const p = planImport([sheet(BASE)], ctx({ trackingOn: false }));
    expect(p.tasks[0]).toMatchObject({ taskType: null, requirementId: null });
  });

  it('real-file shapes: TRK refs on an epic, the same TRK on every task row, "#" decision IDs', () => {
    const rows: Row[] = [
      { ID: 'G01', Level: '1', 'Work Item Type': 'Epic', Title: 'Guided visit', 'Source Ref': '#500; #352' },
      { ID: 'VIS-01', 'Parent ID': 'G01', Level: '2', 'Work Item Type': 'User Story', Title: 'Start', 'Source Ref': '#500' },
      { ID: 'VIS-01-UX', 'Parent ID': 'VIS-01', Level: '3', Role: 'Designer', Title: 'UX', Assignee: 'pm@x.io', 'Source Ref': '#500; #352' },
      { ID: 'VIS-01-QA', 'Parent ID': 'VIS-01', Level: '3', Role: 'QA', Title: 'QA', Assignee: 'pm@x.io', 'Source Ref': '#500; #352', 'Open Decisions': 'x' },
    ];
    const dec = { name: 'Open Decisions', rows: [['#', 'Story ID', 'Decision needed', 'Raised in task', 'Decision owner', 'Due date', 'Decision / outcome', 'Status'], ['1', 'VIS-01', 'Confirm +252', 'VIS-01-MOB', '', '', '', 'Open']] };
    const p = planImport([sheet(rows), dec], ctx());
    expect(p.counts.errors).toBe(0);
    expect(p.epics[0].srsSection).toBeNull();
    expect(p.issues.find((i) => i.id === 'G01' && i.field === 'Source Ref')!.message).toMatch(/TRK-500, TRK-352: an epic has no tickets/);
    // TRK-500 linked once to the story (TRK-352 is not in the project).
    expect(p.stories[0].addTickets).toEqual([{ taskId: 500, kind: 'dev' }]);
    expect(p.decisions.map((d) => [d.extId, d.question])).toEqual([['1', 'Confirm +252']]);
    expect(p.issues.find((i) => i.id === 'VIS-01-QA' && i.field === 'Open Decisions')!.message).toMatch(/sheet is used/);
    // TRK-352 is not in the project: ONE warning listing rows 4 and 5 (not one per row).
    const trk = p.issues.filter((i) => i.message.startsWith('TRK-352 is not a task'));
    expect(trk.map((i) => i.message)).toEqual(['TRK-352 is not a task of this project (or is Junk) - not linked. Rows: 4, 5.']);
  });

  it('missing sheet / header', () => {
    expect(planImport([sheet(BASE, 'Other')], ctx()).issues[0].message).toMatch(/no sheet called "Tracker Import"/);
    expect(planImport([{ name: 'Tracker Import', rows: [['a', 'b']] }], ctx()).issues[0].message).toMatch(/header row/);
  });

  it('helpers', () => {
    expect(splitLines('AC1: one\n2) two\n• three\n\n')).toEqual(['one', 'two', 'three']);
    expect(storyParts('Plain text')).toEqual({ asA: null, iWant: 'Plain text', soThat: null });
    expect(roleToKind('QA Engineer')).toBe('qa');
    expect(roleToKind('Tester')).toBe('qa');
    expect(roleToKind('Frontend')).toBe('dev');
    expect(parsePriority('Critical').priority).toBe(TaskPriority.IMMEDIATE);
    expect(parsePriority('P2 - normal').priority).toBe(TaskPriority.MEDIUM);
    expect(parsePriority('whatever').warning).toMatch(/not Immediate/);
    expect(parseEstimate('2d')).toEqual({ hours: null, warning: expect.stringContaining('not a number of hours') });
    expect(parseEstimate('1,5')).toEqual({ hours: 1.5, warning: null });
    expect(parseEstimate('1000').warning).toMatch(/at most/);
    const refs = parseSourceRef('LN-01; SRS 4.1, #500, ln-02', new Map([['LN-01', 1], ['LN-02', 2]]));
    expect(refs).toEqual({ requirementIds: [1, 2], taskIds: [500], unmatched: ['SRS 4.1'] });
    expect(textToHtml('a <b>\n\nline1\nline2')).toBe('<p>a &lt;b&gt;</p><p>line1<br>line2</p>');
  });
});
