// Requirements work-item import from Excel (2026-12-01, plan approved by the
// user). A Program Manager uploads an .xlsx - sheet "Tracker Import" (ID,
// Parent ID, Level 1 Epic / 2 User Story / 3 Task, Work Item Type, Role,
// Title, Description, Acceptance Criteria, Open Decisions, Source Ref,
// Priority, Estimate, Assignee, Status, QA Result) and optionally sheet
// "Open Decisions" - into the EXISTING Requirements tables of one SRS:
//
//   Level 1 Epic       -> srs_epics (Source Ref -> srsSection)
//   Level 2 User Story -> srs_stories (Draft) + srs_criteria (one per line of
//                         Acceptance Criteria, Not run)
//   Level 3 Task       -> a real Tracker task (project_tasks, status
//                         Development, in the Module/Phase the PM picks) +
//                         srs_story_tickets to its story (Role: QA -> qa,
//                         else dev)
//   Open Decisions     -> srs_client_items + srs_client_item_stories (open
//                         ones show the story as Blocked)
//   Source Ref         -> an SRS requirement ID links the story
//                         (srs_story_requirements); TRK-123 / #123 links that
//                         EXISTING task to the story (never edits it)
//   ID                 -> srs_import_keys: a re-upload updates instead of
//                         duplicating. Tasks that already exist are never
//                         changed - only linked; differences are warnings.
//
// Not imported (warnings): Status and QA Result (new tasks always start in
// Development; a Pass/Fail needs a real QA), priority Low (tasks have only
// Immediate/High/Medium), estimates that are not hours, epic descriptions.
// Nothing is ever deleted by an import.
//
// Pure - no Nest/TypeORM imports. The preview and the import both call
// planImport(); the import refuses while there is any error.
import { TaskPriority } from '../tasks/task-priority.enum';
import { REQUIREMENT_ID_MAX } from '../tasks/task-fields';
import { TASK_TITLE_MAX_LENGTH } from '../tasks/task-title.constants';
import { TEXT_MAX, TITLE_MAX, RESOLUTION_MIN, nextCode, parseTrk } from './requirements';
import { UserRole } from '../users/user.entity';

export const IMPORT_SHEET = 'Tracker Import';
export const DECISIONS_SHEET = 'Open Decisions';
export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const IMPORT_MAX_ROWS = 2000;
export const EXTERNAL_ID_MAX = 100;
export const CODE_MAX = 20;
export const SRS_SECTION_MAX = 100;
export const OWNER_MAX = 255;
export const ESTIMATE_MAX = 999.99;
// Roles a Tracker task can be assigned to by the import.
export const ASSIGNABLE_ROLES: UserRole[] = [UserRole.DEVELOPER, UserRole.QA, UserRole.DESIGNER, UserRole.DEVOPS, UserRole.PROGRAM_MANAGER];
// "Leave unassigned" in the assignee picker.
export const UNASSIGNED = 0;

export type Level = 1 | 2 | 3;
export type Severity = 'error' | 'warning';
export type TicketKind = 'dev' | 'qa';

export interface ImportIssue {
  severity: Severity;
  sheet: string;
  row: number | null; // spreadsheet row number (1 = first row)
  id: string | null; // the row's ID
  field: string | null;
  message: string;
}

export interface ImportUser {
  id: number;
  email: string;
  fullName: string | null;
  role: string;
}

export interface ExistingCriterion {
  id: number;
  position: number;
  text: string;
  result: string;
}

export interface ExistingStory {
  id: number;
  code: string;
  epicId: number;
  title: string;
  asA: string | null;
  iWant: string | null;
  soThat: string | null;
  status: string;
  deleted: boolean;
  criteria: ExistingCriterion[]; // live only, by position
  requirementIds: number[];
  tickets: Array<{ taskId: number; kind: TicketKind }>;
}

export interface ExistingEpic {
  id: number;
  code: string;
  name: string;
  srsSection: string | null;
  deleted: boolean;
}

export interface ExistingTask {
  id: number;
  title: string;
  assigneeUserId: number | null;
  status: string;
}

export interface ExistingClientItem {
  id: number;
  question: string;
  owner: string | null;
  baseline: string | null;
  status: 'open' | 'closed';
  deleted: boolean;
  storyIds: number[];
}

export interface ImportContext {
  trackingOn: boolean;
  users: ImportUser[]; // every user of the tenant
  projectUserIds: number[]; // users on the project
  keys: Array<{ kind: 'epic' | 'story' | 'task' | 'decision'; externalId: string; entityId: number }>;
  epics: ExistingEpic[]; // every epic of the SRS, deleted too
  stories: ExistingStory[]; // every story of the SRS, deleted too
  requirements: Array<{ id: number; code: string }>; // live requirement IDs of the SRS
  tasks: ExistingTask[]; // tasks of the project (not Junk)
  clientItems: ExistingClientItem[]; // client items of the SRS
  // Assignee picker answers: name as written in the file (any case) ->
  // user id, or UNASSIGNED.
  assigneeChoices: Record<string, number>;
}

export type Action = 'create' | 'update' | 'unchanged';

export interface PlannedEpic {
  row: number;
  extId: string;
  action: Action;
  existingId: number | null;
  code: string;
  name: string;
  srsSection: string | null;
}

export interface PlannedCriterion {
  position: number;
  text: string;
  action: Action;
  existingId: number | null;
  resetsResult: boolean;
}

export interface PlannedStory {
  row: number;
  extId: string;
  parentExtId: string;
  action: Action;
  existingId: number | null;
  code: string;
  title: string;
  asA: string | null;
  iWant: string | null;
  soThat: string | null;
  criteria: PlannedCriterion[];
  addRequirementIds: number[];
  addTickets: Array<{ taskId: number; kind: TicketKind }>; // existing tasks
}

export interface PlannedTask {
  row: number;
  extId: string;
  parentExtId: string;
  action: 'create' | 'link' | 'unchanged';
  existingTaskId: number | null;
  kind: TicketKind;
  title: string;
  description: string; // plain text; the service turns it into safe HTML
  assigneeUserId: number | null;
  assigneeName: string | null;
  assigneeRole: string | null;
  priority: TaskPriority | null;
  estimatedHours: number | null;
  taskType: 'feature' | null;
  requirementId: string | null;
}

export interface PlannedDecision {
  sheet: string;
  row: number;
  extId: string;
  storyExtId: string;
  action: Action;
  existingId: number | null;
  question: string;
  owner: string | null;
  baseline: string | null;
  close: boolean;
  resolution: string | null;
}

export interface UnknownAssignee {
  name: string;
  rows: number[];
  suggestions: Array<{ id: number; name: string; email: string; role: string; onProject: boolean }>;
}

export interface ImportPlan {
  epics: PlannedEpic[];
  stories: PlannedStory[];
  tasks: PlannedTask[];
  decisions: PlannedDecision[];
  issues: ImportIssue[];
  unknownAssignees: UnknownAssignee[];
  counts: ImportCounts;
}

export interface ImportCounts {
  rows: number;
  epics: Record<Action, number>;
  stories: Record<Action, number>;
  tasks: { create: number; link: number; unchanged: number };
  criteria: { create: number; update: number };
  decisions: Record<Action, number>;
  requirementLinks: number;
  existingTaskLinks: number;
  errors: number;
  warnings: number;
}

// ---- cells and headers ----

export function clean(v: unknown): string {
  if (v == null) return '';
  return String(v).replace(/\r\n?/g, '\n').replace(/ /g, ' ').trim();
}

function norm(v: string): string {
  return v.toLowerCase().replace(/[^a-z0-9]/g, '');
}

const MAIN_COLUMNS: Record<string, (h: string) => boolean> = {
  id: (h) => h === 'id' || h === 'itemid' || h === 'workitemid',
  parent: (h) => h === 'parentid' || h === 'parent',
  level: (h) => h === 'level',
  type: (h) => h === 'workitemtype' || h === 'type' || h === 'itemtype',
  role: (h) => h === 'role',
  title: (h) => h === 'title' || h === 'name',
  description: (h) => h === 'description',
  criteria: (h) => h.startsWith('acceptancecriteria') || h === 'ac',
  decisions: (h) => h === 'opendecisions' || h === 'decisions',
  sourceRef: (h) => h === 'sourceref' || h === 'sourcereference' || h === 'source',
  priority: (h) => h === 'priority',
  estimate: (h) => h.startsWith('estimate'),
  assignee: (h) => h === 'assignee' || h === 'assignedto' || h === 'owner',
  status: (h) => h === 'status',
  qaResult: (h) => h === 'qaresult',
};

const DECISION_COLUMNS: Record<string, (h: string) => boolean> = {
  story: (h) => h.includes('story') || h === 'parentid' || h === 'parent',
  id: (h) => h === 'id' || h === 'decisionid' || h === 'ref' || h === 'no' || h === 'decisionno',
  question: (h) => (h.includes('decision') || h.includes('question')) && !h.endsWith('id') && !h.endsWith('no'),
  owner: (h) => h.includes('owner'),
  baseline: (h) => h.includes('baseline') || h.includes('default') || h.includes('assumption') || h.includes('recommend') || h.includes('proposed'),
  status: (h) => h === 'status',
  resolution: (h) => h.includes('resolution') || h.includes('answer') || h.includes('outcome'),
};

// Finds the header row (within the first 10 rows) that has every required
// column, and maps column names to indexes.
export function findHeader(rows: string[][], spec: Record<string, (h: string) => boolean>, required: string[]): { headerRow: number; cols: Record<string, number> } | null {
  for (let r = 0; r < Math.min(rows.length, 10); r++) {
    const cols: Record<string, number> = {};
    rows[r].forEach((cell, i) => {
      // "#" (a number column) counts as "no".
      const h = norm(clean(cell)) || (clean(cell) === '#' ? 'no' : '');
      if (!h) return;
      for (const [key, test] of Object.entries(spec)) {
        if (cols[key] === undefined && test(h)) {
          cols[key] = i;
          break;
        }
      }
    });
    if (required.every((k) => cols[k] !== undefined)) return { headerRow: r, cols };
  }
  return null;
}

export function parseLevel(level: string): Level | null {
  const m = /^\s*([123])\b/.exec(level);
  if (m) return Number(m[1]) as Level;
  const l = level.toLowerCase();
  if (/epic/.test(l)) return 1;
  if (/story/.test(l)) return 2;
  if (/task/.test(l)) return 3;
  return null;
}

// The Work Item Type must agree with the Level (empty is fine).
export function typeMatchesLevel(level: Level, type: string): boolean {
  const t = type.toLowerCase();
  if (!t) return true;
  if (level === 1) return /epic/.test(t);
  if (level === 2) return /story/.test(t);
  return !/epic|story/.test(t);
}

export function roleToKind(role: string): TicketKind {
  return /\bqa\b|test|quality/i.test(role) ? 'qa' : 'dev';
}

// One acceptance criterion per line; leading numbering / bullets dropped.
export function splitLines(text: string): string[] {
  return clean(text)
    .split(/\n+/)
    .map((l) => l.replace(/^\s*(?:AC[\s-]*\d+\s*[:.)-]?|\d+\s*[.)]|[-*•▪●]|\(\w\))\s*/i, '').trim())
    .filter(Boolean);
}

// "As a X, I want Y so that Z" -> three parts; anything else -> I want.
export function storyParts(description: string): { asA: string | null; iWant: string | null; soThat: string | null } {
  const d = clean(description);
  if (!d) return { asA: null, iWant: null, soThat: null };
  // "I want to X" keeps "to X" (as the Lien stories store it).
  const m = /^as an?\s+([\s\S]+?),?\s+I\s+(?:want|need|can|would like)\s+([\s\S]+?)(?:,?\s+so\s+that\s+([\s\S]+?))?\.?$/i.exec(d);
  if (m) return { asA: m[1].trim(), iWant: m[2].trim(), soThat: m[3] ? m[3].trim() : null };
  return { asA: null, iWant: d, soThat: null };
}

const PRIORITY_WORDS: Record<string, TaskPriority> = {
  immediate: TaskPriority.IMMEDIATE,
  critical: TaskPriority.IMMEDIATE,
  urgent: TaskPriority.IMMEDIATE,
  highest: TaskPriority.IMMEDIATE,
  p0: TaskPriority.IMMEDIATE,
  high: TaskPriority.HIGH,
  p1: TaskPriority.HIGH,
  medium: TaskPriority.MEDIUM,
  normal: TaskPriority.MEDIUM,
  p2: TaskPriority.MEDIUM,
};

export function parsePriority(text: string): { priority: TaskPriority | null; warning: string | null } {
  const t = clean(text).toLowerCase();
  if (!t) return { priority: null, warning: null };
  const word = t.split(/[\s\-:]+/)[0];
  if (PRIORITY_WORDS[t]) return { priority: PRIORITY_WORDS[t], warning: null };
  if (PRIORITY_WORDS[word]) return { priority: PRIORITY_WORDS[word], warning: null };
  if (/^(low|lowest|minor|p3|p4)/.test(t)) return { priority: null, warning: `Priority "${clean(text)}": Tracker tasks have no Low - saved as Not set.` };
  return { priority: null, warning: `Priority "${clean(text)}" is not Immediate, High or Medium - saved as Not set.` };
}

export function parseEstimate(text: string): { hours: number | null; warning: string | null } {
  const t = clean(text);
  if (!t) return { hours: null, warning: null };
  const m = /^(\d+(?:[.,]\d+)?)\s*(?:h|hr|hrs|hour|hours)?$/i.exec(t);
  if (!m) return { hours: null, warning: `Estimate "${t}" is not a number of hours - not saved.` };
  const n = Math.round(Number(m[1].replace(',', '.')) * 100) / 100;
  if (!(n > 0) || n > ESTIMATE_MAX) return { hours: null, warning: `Estimate "${t}" must be more than 0 and at most ${ESTIMATE_MAX} hours - not saved.` };
  return { hours: n, warning: null };
}

const TODO_STATUSES = ['', 'to do', 'todo', 'new', 'not started', 'open', 'backlog', 'draft', 'planned', '-'];
const NOT_RUN_RESULTS = ['', 'not run', 'notrun', 'not tested', 'pending', '-', 'n/a', 'na'];

function isClosedStatus(s: string): boolean {
  return /\b(closed|resolved|decided|done|answered|agreed|confirmed)\b/i.test(s);
}

// ---- Source Ref ----

export interface SourceRefs {
  requirementIds: number[];
  taskIds: number[];
  unmatched: string[];
}

// Splits "LN-01, LN-02; TRK-123" into parts. A part is matched when it
// holds a requirement ID of this SRS or a TRK number; otherwise it is
// reported (never guessed).
export function parseSourceRef(text: string, requirementByCode: Map<string, number>): SourceRefs {
  const out: SourceRefs = { requirementIds: [], taskIds: [], unmatched: [] };
  for (const part of clean(text).split(/[,;\n]+/).map((p) => p.trim()).filter(Boolean)) {
    let hit = false;
    for (const m of part.matchAll(/(?:\bTRK[\s-]*|#)(\d{1,9})\b/gi)) {
      const n = parseTrk(m[0]);
      if (n != null && !out.taskIds.includes(n)) out.taskIds.push(n);
      hit = true;
    }
    for (const m of part.toUpperCase().matchAll(/\b[A-Z]{1,10}-\d{1,4}\b/g)) {
      if (/^TRK-/.test(m[0])) continue;
      const id = requirementByCode.get(m[0]);
      if (id != null) {
        if (!out.requirementIds.includes(id)) out.requirementIds.push(id);
        hit = true;
      }
    }
    if (!hit) out.unmatched.push(part);
  }
  return out;
}

// ---- assignees ----

function nameKey(s: string): string {
  return clean(s).toLowerCase().replace(/\s+/g, ' ');
}

function levenshtein(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return d[a.length][b.length];
}

export type AssigneeMatch =
  | { kind: 'user'; user: ImportUser; via: 'email' | 'name' | 'partial' | 'choice' }
  | { kind: 'unassigned' }
  | { kind: 'unknown'; suggestions: ImportUser[] };

// Email, then exact full name, then a unique name that contains every word
// given ("Bhavani" -> "Bhavani S"). Anything else is unknown, with
// suggestions (same words or a close spelling, e.g. Emmunavel -> Emmanuel).
// The PM's picker answer always wins.
export function matchAssignee(text: string, users: ImportUser[], choices: Record<string, number>): AssigneeMatch {
  const key = nameKey(text);
  const assignable = users.filter((u) => ASSIGNABLE_ROLES.includes(u.role as UserRole));
  const choiceKey = Object.keys(choices).find((k) => nameKey(k) === key);
  if (choiceKey !== undefined) {
    const id = Number(choices[choiceKey]);
    if (id === UNASSIGNED) return { kind: 'unassigned' };
    const u = assignable.find((x) => x.id === id);
    if (u) return { kind: 'user', user: u, via: 'choice' };
  }
  const byEmail = assignable.filter((u) => u.email.toLowerCase() === key);
  if (byEmail.length === 1) return { kind: 'user', user: byEmail[0], via: 'email' };
  const byName = assignable.filter((u) => nameKey(u.fullName || '') === key);
  if (byName.length === 1) return { kind: 'user', user: byName[0], via: 'name' };
  const words = key.split(' ').filter(Boolean);
  const partial = assignable.filter((u) => {
    const parts = nameKey(u.fullName || '').split(' ');
    return words.length > 0 && words.every((w) => parts.includes(w));
  });
  if (partial.length === 1 && !byName.length) return { kind: 'user', user: partial[0], via: 'partial' };
  const first = words[0] || '';
  const close = assignable.filter((u) => {
    const parts = nameKey(u.fullName || '').split(' ');
    return parts.some((p) => p && first && levenshtein(p, first) <= Math.max(2, Math.ceil(first.length / 3)));
  });
  const suggestions = [...byName, ...partial, ...close].filter((u, i, all) => all.findIndex((x) => x.id === u.id) === i);
  return { kind: 'unknown', suggestions };
}

// ---- the plan ----

interface MainRow {
  row: number;
  extId: string;
  parentExtId: string;
  level: Level | null;
  type: string;
  role: string;
  title: string;
  description: string;
  criteria: string;
  decisions: string;
  sourceRef: string;
  priority: string;
  estimate: string;
  assignee: string;
  status: string;
  qaResult: string;
}

const emptyAction = (): Record<Action, number> => ({ create: 0, update: 0, unchanged: 0 });

export function planImport(sheets: Array<{ name: string; rows: unknown[][] }>, ctx: ImportContext): ImportPlan {
  const issues: ImportIssue[] = [];
  const plan: ImportPlan = {
    epics: [],
    stories: [],
    tasks: [],
    decisions: [],
    issues,
    unknownAssignees: [],
    counts: {
      rows: 0,
      epics: emptyAction(),
      stories: emptyAction(),
      tasks: { create: 0, link: 0, unchanged: 0 },
      criteria: { create: 0, update: 0 },
      decisions: emptyAction(),
      requirementLinks: 0,
      existingTaskLinks: 0,
      errors: 0,
      warnings: 0,
    },
  };
  const err = (sheet: string, row: number | null, id: string | null, field: string | null, message: string) => issues.push({ severity: 'error', sheet, row, id, field, message });
  const warn = (sheet: string, row: number | null, id: string | null, field: string | null, message: string) => issues.push({ severity: 'warning', sheet, row, id, field, message });
  const finish = () => {
    plan.counts.errors = issues.filter((i) => i.severity === 'error').length;
    plan.counts.warnings = issues.filter((i) => i.severity === 'warning').length;
    return plan;
  };

  const findSheet = (name: string) => sheets.find((s) => norm(s.name) === norm(name));
  const main = findSheet(IMPORT_SHEET);
  if (!main) {
    err(IMPORT_SHEET, null, null, null, `The file has no sheet called "${IMPORT_SHEET}".`);
    return finish();
  }
  const S = main.name;
  const rows = main.rows.map((r) => (r || []).map(clean));
  const header = findHeader(rows, MAIN_COLUMNS, ['id', 'parent', 'level', 'title']);
  if (!header) {
    err(S, null, null, null, 'Could not find the header row - it needs at least the columns ID, Parent ID, Level and Title.');
    return finish();
  }
  const cell = (r: string[], key: string) => (header.cols[key] === undefined ? '' : r[header.cols[key]] ?? '');

  // ---- read rows ----
  const items: MainRow[] = [];
  for (let i = header.headerRow + 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r.some((c) => c)) continue;
    items.push({
      row: i + 1,
      extId: cell(r, 'id'),
      parentExtId: cell(r, 'parent'),
      level: parseLevel(cell(r, 'level')),
      type: cell(r, 'type'),
      role: cell(r, 'role'),
      title: cell(r, 'title').replace(/\s+/g, ' '),
      description: cell(r, 'description'),
      criteria: cell(r, 'criteria'),
      decisions: cell(r, 'decisions'),
      sourceRef: cell(r, 'sourceRef'),
      priority: cell(r, 'priority'),
      estimate: cell(r, 'estimate'),
      assignee: cell(r, 'assignee'),
      status: cell(r, 'status'),
      qaResult: cell(r, 'qaResult'),
    });
  }
  plan.counts.rows = items.length;
  if (!items.length) {
    err(S, null, null, null, 'The sheet has no rows under the header.');
    return finish();
  }
  if (items.length > IMPORT_MAX_ROWS) {
    err(S, null, null, null, `The sheet has ${items.length} rows - at most ${IMPORT_MAX_ROWS} can be imported at once.`);
    return finish();
  }

  // ---- IDs, levels, parents ----
  const byId = new Map<string, MainRow>();
  const bad = new Set<MainRow>();
  for (const it of items) {
    if (!it.extId) {
      err(S, it.row, null, 'ID', 'ID is required.');
      bad.add(it);
      continue;
    }
    if (it.extId.length > EXTERNAL_ID_MAX) {
      err(S, it.row, it.extId, 'ID', `ID can be at most ${EXTERNAL_ID_MAX} characters.`);
      bad.add(it);
      continue;
    }
    const dup = byId.get(it.extId.toLowerCase());
    if (dup) {
      err(S, it.row, it.extId, 'ID', `Duplicate ID - also on row ${dup.row}.`);
      bad.add(it);
      continue;
    }
    byId.set(it.extId.toLowerCase(), it);
  }

  const keyOf = (kind: string, extId: string) => ctx.keys.find((k) => k.kind === kind && k.externalId.toLowerCase() === extId.toLowerCase());
  const epicById = new Map(ctx.epics.map((e) => [e.id, e]));
  const storyById = new Map(ctx.stories.map((s) => [s.id, s]));
  const taskById = new Map(ctx.tasks.map((t) => [t.id, t]));
  const requirementByCode = new Map(ctx.requirements.map((r) => [r.code.toUpperCase(), r.id]));
  const projectUsers = new Set(ctx.projectUserIds);

  for (const it of items) {
    if (bad.has(it)) continue;
    if (!it.level) {
      err(S, it.row, it.extId, 'Level', 'Level must be 1 (Epic), 2 (User Story) or 3 (Task).');
      bad.add(it);
      continue;
    }
    if (!typeMatchesLevel(it.level, it.type)) {
      err(S, it.row, it.extId, 'Work Item Type', `Work Item Type "${it.type}" does not match Level ${it.level} (${it.level === 1 ? 'Epic' : it.level === 2 ? 'User Story' : 'Task'}).`);
      bad.add(it);
    }
    if (!it.title) {
      err(S, it.row, it.extId, 'Title', 'Title is required.');
      bad.add(it);
    } else {
      const max = it.level === 3 ? TASK_TITLE_MAX_LENGTH : TITLE_MAX;
      if (it.title.length > max) {
        err(S, it.row, it.extId, 'Title', `Title can be at most ${max} characters for a ${it.level === 3 ? 'Tracker task' : it.level === 1 ? 'epic' : 'story'} (it has ${it.title.length}).`);
        bad.add(it);
      }
    }
    if (it.level === 1) {
      if (it.parentExtId) err(S, it.row, it.extId, 'Parent ID', 'An Epic (Level 1) has no parent - leave Parent ID empty.');
      continue;
    }
    const want: Level = it.level === 2 ? 1 : 2;
    const wantName = want === 1 ? 'an Epic (Level 1)' : 'a User Story (Level 2)';
    if (!it.parentExtId) {
      err(S, it.row, it.extId, 'Parent ID', `Parent ID is required - it must be ${wantName}.`);
      bad.add(it);
      continue;
    }
    const parent = byId.get(it.parentExtId.toLowerCase());
    if (parent) {
      if (parent.level !== want) {
        err(S, it.row, it.extId, 'Parent ID', `Parent "${it.parentExtId}" (row ${parent.row}) must be ${wantName}.`);
        bad.add(it);
      }
    } else {
      // A parent from an earlier upload (not in this file) is fine.
      const k = keyOf(want === 1 ? 'epic' : 'story', it.parentExtId);
      const live = k && (want === 1 ? epicById.get(k.entityId) : storyById.get(k.entityId));
      if (!live || live.deleted) {
        err(S, it.row, it.extId, 'Parent ID', `Parent ID "${it.parentExtId}" is not in the file${k ? ' (it was imported before but has been deleted in Tracker)' : ''}.`);
        bad.add(it);
      }
    }
  }
  // A row whose parent is bad cannot be placed either.
  let changed = true;
  while (changed) {
    changed = false;
    for (const it of items) {
      if (bad.has(it) || !it.parentExtId) continue;
      const parent = byId.get(it.parentExtId.toLowerCase());
      if (parent && bad.has(parent)) {
        bad.add(it);
        changed = true;
      }
    }
  }

  // Not imported: Status / QA Result (one note each), epic descriptions.
  const statusRows = items.filter((it) => !TODO_STATUSES.includes(it.status.toLowerCase()));
  if (statusRows.length) warn(S, null, null, 'Status', `Status is not imported (${statusRows.length} row${statusRows.length === 1 ? '' : 's'} say something other than To do): new Tracker tasks start in Development and stories start as Draft.`);
  const qaRows = items.filter((it) => !NOT_RUN_RESULTS.includes(it.qaResult.toLowerCase()));
  if (qaRows.length) warn(S, null, null, 'QA Result', `QA Result is not imported (${qaRows.length} row${qaRows.length === 1 ? '' : 's'}): a Pass/Fail must be recorded by QA in Tracker. Criteria start as Not run.`);

  // ---- codes for new epics / stories ----
  const usedEpicCodes = new Set(ctx.epics.map((e) => e.code.toUpperCase()));
  const usedStoryCodes = new Set(ctx.stories.map((s) => s.code.toUpperCase()));
  const newCode = (extId: string, used: Set<string>, prefix: 'E' | 'US', row: number, what: string) => {
    let code = extId;
    if (code.length > CODE_MAX || used.has(code.toUpperCase())) {
      code = nextCode(prefix, [...used]);
      warn(S, row, extId, 'ID', `ID "${extId}" ${extId.length > CODE_MAX ? `is longer than ${CODE_MAX} characters` : `is already used by another ${what} in this SRS`} - shown in Tracker as ${code} (re-uploads still match by ID).`);
    }
    used.add(code.toUpperCase());
    return code;
  };

  const decisionsSheet = findSheet(DECISIONS_SHEET);
  const decisionSheetHasRows = !!decisionsSheet && decisionsSheet.rows.slice(1).some((r) => (r || []).some((c) => clean(c)));

  // ---- epics ----
  const okEpicIds = new Set<string>();
  for (const it of items.filter((x) => x.level === 1 && !bad.has(x))) {
    // The epic's SRS section is the Source Ref without TRK numbers (an
    // epic has no tickets; its stories and tasks link those).
    const epicRefs = parseSourceRef(it.sourceRef, new Map());
    const sectionText = clean(it.sourceRef)
      .split(/[,;\n]+/)
      .map((x) => x.trim())
      .filter((x) => x && !/^(?:TRK[\s-]*|#)\d{1,9}$/i.test(x))
      .join(', ');
    const srsSection = sectionText ? sectionText.slice(0, SRS_SECTION_MAX) : null;
    if (sectionText.length > SRS_SECTION_MAX) warn(S, it.row, it.extId, 'Source Ref', `Source Ref is longer than ${SRS_SECTION_MAX} characters - shortened for the epic's SRS section.`);
    if (epicRefs.taskIds.length) warn(S, it.row, it.extId, 'Source Ref', `${epicRefs.taskIds.map((n) => `TRK-${n}`).join(', ')}: an epic has no tickets - not linked here (link them on its stories or tasks).`);
    if (it.description) warn(S, it.row, it.extId, 'Description', 'Epics have no description in Tracker - not imported.');
    if (it.criteria) warn(S, it.row, it.extId, 'Acceptance Criteria', 'Acceptance criteria belong to stories - not imported for an epic.');
    const k = keyOf('epic', it.extId);
    const existing = k ? epicById.get(k.entityId) : undefined;
    if (k && (!existing || existing.deleted)) {
      err(S, it.row, it.extId, 'ID', 'This epic was imported before and has since been deleted in Tracker - remove the row (and its stories) or restore the epic.');
      bad.add(it);
      continue;
    }
    okEpicIds.add(it.extId.toLowerCase());
    if (existing) {
      const same = existing.name === it.title && (existing.srsSection || null) === srsSection;
      plan.epics.push({ row: it.row, extId: it.extId, action: same ? 'unchanged' : 'update', existingId: existing.id, code: existing.code, name: it.title, srsSection });
    } else {
      plan.epics.push({ row: it.row, extId: it.extId, action: 'create', existingId: null, code: newCode(it.extId, usedEpicCodes, 'E', it.row, 'epic'), name: it.title, srsSection });
    }
  }

  // A TRK number in Source Ref that is not a task of this project: one
  // warning per number (listing its rows), not one per row.
  const missingTrkRows = new Map<number, number[]>();
  function missingTrk(n: number, row: number) {
    const rows = missingTrkRows.get(n) || [];
    if (!rows.includes(row)) rows.push(row);
    missingTrkRows.set(n, rows);
  }

  // ---- stories ----
  const storyLinks = new Map<string, PlannedStory>(); // extId lower -> story (planned)
  // An existing story (from an earlier upload) or one planned in this file.
  const storyFor = (extId: string): { planned?: PlannedStory; existing?: ExistingStory } | null => {
    const planned = storyLinks.get(extId.toLowerCase());
    if (planned) return { planned };
    if (byId.get(extId.toLowerCase())) return null; // in the file but bad
    const k = keyOf('story', extId);
    const existing = k ? storyById.get(k.entityId) : undefined;
    return existing && !existing.deleted ? { existing } : null;
  };

  // Links to stories that are not in this file (from an earlier upload).
  const extra = new Map<number, { requirementIds: number[]; tickets: Array<{ taskId: number; kind: TicketKind }> }>();
  function extraStoryLinks(storyId: number) {
    if (!extra.has(storyId)) extra.set(storyId, { requirementIds: [], tickets: [] });
    return extra.get(storyId)!;
  }
  for (const it of items.filter((x) => x.level === 2 && !bad.has(x))) {
    if (byId.get(it.parentExtId.toLowerCase()) && !okEpicIds.has(it.parentExtId.toLowerCase())) {
      bad.add(it);
      continue;
    }
    const parts = storyParts(it.description);
    for (const [f, v] of Object.entries(parts)) {
      if (v && v.length > TEXT_MAX) err(S, it.row, it.extId, 'Description', `Description (${f}) can be at most ${TEXT_MAX} characters.`);
    }
    const acLines = splitLines(it.criteria);
    acLines.forEach((l, i) => {
      if (l.length > TEXT_MAX) err(S, it.row, it.extId, 'Acceptance Criteria', `Criterion ${i + 1} can be at most ${TEXT_MAX} characters.`);
    });
    if (!acLines.length) warn(S, it.row, it.extId, 'Acceptance Criteria', 'No acceptance criteria - the story shows 0% and can never be Done until some are added.');
    if (it.assignee) warn(S, it.row, it.extId, 'Assignee', 'Stories have no assignee in Tracker - only tasks (Level 3) are assigned.');
    if (decisionSheetHasRows && it.decisions) warn(S, it.row, it.extId, 'Open Decisions', `The "${DECISIONS_SHEET}" sheet is used for decisions - this column is not imported.`);

    const refs = parseSourceRef(it.sourceRef, requirementByCode);
    const kind = roleToKind(it.role);
    const addTickets: Array<{ taskId: number; kind: TicketKind }> = [];
    for (const n of refs.taskIds) {
      if (!taskById.has(n)) missingTrk(n, it.row);
      else if (!addTickets.some((t) => t.taskId === n)) addTickets.push({ taskId: n, kind });
    }
    for (const u of refs.unmatched) warn(S, it.row, it.extId, 'Source Ref', `Source Ref "${u}" is not a requirement ID of this SRS or a TRK number - not linked.`);

    const k = keyOf('story', it.extId);
    const existing = k ? storyById.get(k.entityId) : undefined;
    if (k && (!existing || existing.deleted)) {
      err(S, it.row, it.extId, 'ID', 'This story was imported before and has since been deleted in Tracker - remove the row (and its tasks) or restore the story.');
      bad.add(it);
      continue;
    }
    let criteria: PlannedCriterion[];
    let action: Action;
    if (existing) {
      criteria = acLines.map((text, i) => {
        const old = existing.criteria[i];
        if (!old) return { position: i + 1, text, action: 'create' as Action, existingId: null, resetsResult: false };
        if (old.text === text) return { position: old.position, text, action: 'unchanged' as Action, existingId: old.id, resetsResult: false };
        return { position: old.position, text, action: 'update' as Action, existingId: old.id, resetsResult: old.result !== 'not_run' };
      });
      criteria.filter((c) => c.resetsResult).forEach((c) => warn(S, it.row, it.extId, 'Acceptance Criteria', `Criterion ${c.position} text changes - its recorded result goes back to Not run (history kept).`));
      if (existing.criteria.length > acLines.length) {
        warn(S, it.row, it.extId, 'Acceptance Criteria', `The story has ${existing.criteria.length} criteria in Tracker and the file has ${acLines.length} - the extra ones are kept, not deleted.`);
      }
      // The epic the file puts it under: an existing one, or -1 for a new one.
      const plannedEpic = plan.epics.find((e) => e.extId.toLowerCase() === it.parentExtId.toLowerCase());
      const parentEpicId = plannedEpic ? plannedEpic.existingId ?? -1 : epicIdFor(it.parentExtId);
      const same =
        existing.title === it.title &&
        (existing.asA || null) === parts.asA &&
        (existing.iWant || null) === parts.iWant &&
        (existing.soThat || null) === parts.soThat &&
        (parentEpicId == null || parentEpicId === existing.epicId) &&
        criteria.every((c) => c.action === 'unchanged');
      action = same ? 'unchanged' : 'update';
    } else {
      criteria = acLines.map((text, i) => ({ position: i + 1, text, action: 'create' as Action, existingId: null, resetsResult: false }));
      action = 'create';
    }
    const story: PlannedStory = {
      row: it.row,
      extId: it.extId,
      parentExtId: it.parentExtId,
      action,
      existingId: existing?.id ?? null,
      code: existing ? existing.code : newCode(it.extId, usedStoryCodes, 'US', it.row, 'story'),
      title: it.title,
      ...parts,
      criteria,
      addRequirementIds: refs.requirementIds.filter((id) => !existing?.requirementIds.includes(id)),
      // An existing ticket is linked to a story once (any kind is enough).
      addTickets: addTickets.filter((t) => !existing?.tickets.some((x) => x.taskId === t.taskId)),
    };
    plan.stories.push(story);
    storyLinks.set(it.extId.toLowerCase(), story);

    // Decisions from the column (only when there is no Open Decisions sheet).
    if (!decisionSheetHasRows && it.decisions) {
      splitLines(it.decisions).forEach((q, i) => addDecision(S, it.row, `${it.extId}#${i + 1}`, it.extId, q, null, null, '', ''));
    }
  }

  // The epic a story's parent ID points at, if it already exists.
  function epicIdFor(parentExtId: string): number | null {
    const k = keyOf('epic', parentExtId);
    return k ? k.entityId : null;
  }

  // ---- tasks ----
  const unknown = new Map<string, UnknownAssignee>();
  for (const it of items.filter((x) => x.level === 3 && !bad.has(x))) {
    const parent = storyFor(it.parentExtId);
    if (!parent) {
      bad.add(it);
      continue;
    }
    const kind = roleToKind(it.role);
    if (!it.role) warn(S, it.row, it.extId, 'Role', 'No Role - linked to the story as Dev work.');
    const refs = parseSourceRef(it.sourceRef, requirementByCode);
    // Requirement IDs and existing TRKs on a task row link its story.
    const parentStory = parent.planned;
    for (const id of refs.requirementIds) {
      if (parentStory) {
        if (!parentStory.addRequirementIds.includes(id) && !(parentStory.existingId && storyById.get(parentStory.existingId)?.requirementIds.includes(id))) parentStory.addRequirementIds.push(id);
      } else if (parent.existing && !parent.existing.requirementIds.includes(id)) {
        extraStoryLinks(parent.existing.id).requirementIds.push(id);
      }
    }
    for (const n of refs.taskIds) {
      if (!taskById.has(n)) {
        missingTrk(n, it.row);
        continue;
      }
      // Once per story, whatever the kind (the same TRK is usually on
      // every task row of the story).
      if (parentStory) {
        const already = parentStory.existingId ? storyById.get(parentStory.existingId)!.tickets.some((t) => t.taskId === n) : false;
        if (!already && !parentStory.addTickets.some((t) => t.taskId === n)) parentStory.addTickets.push({ taskId: n, kind });
      } else if (parent.existing && !parent.existing.tickets.some((t) => t.taskId === n)) {
        const links = extraStoryLinks(parent.existing.id);
        if (!links.tickets.some((t) => t.taskId === n)) links.tickets.push({ taskId: n, kind });
      }
    }
    for (const u of refs.unmatched) warn(S, it.row, it.extId, 'Source Ref', `Source Ref "${u}" is not a requirement ID of this SRS or a TRK number - not linked.`);

    // Assignee
    let assignee: ImportUser | null = null;
    if (it.assignee) {
      const m = matchAssignee(it.assignee, ctx.users, ctx.assigneeChoices);
      if (m.kind === 'user') {
        assignee = m.user;
        if (m.via === 'partial') warn(S, it.row, it.extId, 'Assignee', `"${it.assignee}" matched to ${m.user.fullName} (${m.user.email}).`);
        if (!projectUsers.has(m.user.id)) warn(S, it.row, it.extId, 'Assignee', `${m.user.fullName || m.user.email} is not on this project - the task is still assigned to them.`);
      } else if (m.kind === 'unassigned') {
        warn(S, it.row, it.extId, 'Assignee', `"${it.assignee}" - left unassigned (your choice).`);
      } else {
        const key = nameKey(it.assignee);
        const entry = unknown.get(key) || {
          name: it.assignee,
          rows: [],
          suggestions: m.suggestions.map((u) => ({ id: u.id, name: u.fullName || u.email, email: u.email, role: u.role, onProject: projectUsers.has(u.id) })),
        };
        entry.rows.push(it.row);
        unknown.set(key, entry);
        err(S, it.row, it.extId, 'Assignee', `"${it.assignee}" does not match one Tracker user - pick the right person below.`);
      }
    } else {
      warn(S, it.row, it.extId, 'Assignee', 'No assignee - the task goes to the Backlog, not anyone\'s My work.');
    }
    const pr = parsePriority(it.priority);
    if (pr.warning) warn(S, it.row, it.extId, 'Priority', pr.warning);
    const est = parseEstimate(it.estimate);
    if (est.warning) warn(S, it.row, it.extId, 'Estimate', est.warning);
    if (it.decisions) {
      if (decisionSheetHasRows) warn(S, it.row, it.extId, 'Open Decisions', `The "${DECISIONS_SHEET}" sheet is used for decisions - this column is not imported.`);
      else warn(S, it.row, it.extId, 'Open Decisions', 'Decisions belong to stories - not imported for a task.');
    }

    const descParts = [it.description];
    const ac = splitLines(it.criteria);
    if (ac.length) descParts.push(`Acceptance criteria:\n${ac.map((l, i) => `${i + 1}. ${l}`).join('\n')}`);
    const description = descParts.filter(Boolean).join('\n\n');

    let requirementId: string | null = null;
    if (ctx.trackingOn) {
      if (it.sourceRef && it.sourceRef.length <= REQUIREMENT_ID_MAX) requirementId = it.sourceRef.replace(/\s*\n\s*/g, ', ');
      else if (it.sourceRef) {
        const codes = ctx.requirements.filter((r) => refs.requirementIds.includes(r.id)).map((r) => r.code).join(', ');
        requirementId = codes ? codes.slice(0, REQUIREMENT_ID_MAX) : null;
        warn(S, it.row, it.extId, 'Source Ref', `Source Ref is longer than ${REQUIREMENT_ID_MAX} characters - the task's Requirement ID is ${requirementId ? `"${requirementId}"` : 'left empty'}.`);
      }
    }

    const k = keyOf('task', it.extId);
    const existingTask = k ? taskById.get(k.entityId) : undefined;
    if (k && !existingTask) {
      err(S, it.row, it.extId, 'ID', `This task was imported before as TRK-${k.entityId}, which is no longer in this project (moved or Junk) - remove the row or give it a new ID.`);
      continue;
    }
    const base = {
      row: it.row,
      extId: it.extId,
      parentExtId: it.parentExtId,
      kind,
      title: it.title,
      description,
      assigneeUserId: assignee?.id ?? null,
      assigneeName: assignee ? assignee.fullName || assignee.email : null,
      assigneeRole: assignee?.role ?? null,
      priority: pr.priority,
      estimatedHours: est.hours,
      taskType: ctx.trackingOn ? ('feature' as const) : null,
      requirementId,
    };
    if (existingTask) {
      // Never changed - only linked to its story. Differences are reported.
      const diffs: string[] = [];
      if (existingTask.title !== it.title) diffs.push('title');
      if (assignee && existingTask.assigneeUserId !== assignee.id) diffs.push('assignee');
      if (diffs.length) warn(S, it.row, it.extId, null, `Already in Tracker as TRK-${existingTask.id} - its ${diffs.join(' and ')} differ${diffs.length === 1 ? 's' : ''} from the file; the task is not changed.`);
      const storyExisting = parent.existing || (parentStory?.existingId ? storyById.get(parentStory.existingId) : undefined);
      const linked = !!storyExisting?.tickets.some((t) => t.taskId === existingTask.id && t.kind === kind);
      plan.tasks.push({ ...base, action: linked ? 'unchanged' : 'link', existingTaskId: existingTask.id });
    } else {
      plan.tasks.push({ ...base, action: 'create', existingTaskId: null });
    }
  }
  plan.unknownAssignees = [...unknown.values()];

  // ---- decisions sheet ----
  if (decisionsSheet && decisionSheetHasRows) {
    const D = decisionsSheet.name;
    const drows = decisionsSheet.rows.map((r) => (r || []).map(clean));
    const dh = findHeader(drows, DECISION_COLUMNS, ['story', 'question']);
    if (!dh) {
      err(D, null, null, null, 'Could not find the header row - it needs a story ID column and a decision / question column.');
    } else {
      const dcell = (r: string[], key: string) => (dh.cols[key] === undefined ? '' : r[dh.cols[key]] ?? '');
      const seen = new Map<string, number>();
      for (let i = dh.headerRow + 1; i < drows.length; i++) {
        const r = drows[i];
        if (!r.some((c) => c)) continue;
        const storyExt = dcell(r, 'story');
        const question = dcell(r, 'question');
        const ownId = dcell(r, 'id');
        if (!storyExt) {
          err(D, i + 1, ownId || null, 'Story', 'Story ID is required.');
          continue;
        }
        if (!question) {
          err(D, i + 1, ownId || null, 'Decision', 'The decision / question is empty.');
          continue;
        }
        const extId = (ownId || `${storyExt}#${question.toLowerCase().replace(/\s+/g, ' ').slice(0, 60)}`).slice(0, EXTERNAL_ID_MAX);
        const prev = seen.get(extId.toLowerCase());
        if (prev) {
          err(D, i + 1, ownId || null, 'ID', `Duplicate decision - also on row ${prev}.`);
          continue;
        }
        seen.set(extId.toLowerCase(), i + 1);
        addDecision(D, i + 1, extId, storyExt, question, dcell(r, 'owner') || null, dcell(r, 'baseline') || null, dcell(r, 'status'), dcell(r, 'resolution'));
      }
    }
  }

  function addDecision(sheet: string, row: number, extId: string, storyExtId: string, question: string, owner: string | null, baseline: string | null, status: string, resolution: string) {
    const target = storyFor(storyExtId);
    if (!target) {
      err(sheet, row, extId, 'Story', `Story "${storyExtId}" is not a User Story in the file (or from an earlier upload).`);
      return;
    }
    if (question.length > TEXT_MAX) return err(sheet, row, extId, 'Decision', `The decision can be at most ${TEXT_MAX} characters.`);
    if (baseline && baseline.length > TEXT_MAX) return err(sheet, row, extId, 'Baseline', `The baseline can be at most ${TEXT_MAX} characters.`);
    const ownerText = owner ? owner.slice(0, OWNER_MAX) : null;
    const close = isClosedStatus(status);
    let res: string | null = null;
    if (close) {
      res = resolution && resolution.trim().length >= RESOLUTION_MIN ? resolution.slice(0, TEXT_MAX) : `${resolution ? `${resolution} - ` : ''}Closed in the import file (row ${row}).`;
    }
    const k = keyOf('decision', extId);
    const existing = k ? ctx.clientItems.find((c) => c.id === k.entityId) : undefined;
    if (k && (!existing || existing.deleted)) {
      warn(sheet, row, extId, null, 'This decision was imported before and has since been deleted in Tracker - skipped.');
      return;
    }
    if (existing) {
      if (existing.status === 'closed') {
        if (existing.question !== question) warn(sheet, row, extId, 'Decision', 'Already closed in Tracker - not changed.');
        plan.decisions.push({ sheet, row, extId, storyExtId, action: 'unchanged', existingId: existing.id, question: existing.question, owner: existing.owner, baseline: existing.baseline, close: false, resolution: null });
        return;
      }
      const same = existing.question === question && (existing.owner || null) === ownerText && (existing.baseline || null) === (baseline || null) && !close;
      plan.decisions.push({ sheet, row, extId, storyExtId, action: same ? 'unchanged' : 'update', existingId: existing.id, question, owner: ownerText, baseline: baseline || null, close, resolution: res });
      return;
    }
    plan.decisions.push({ sheet, row, extId, storyExtId, action: 'create', existingId: null, question, owner: ownerText, baseline: baseline || null, close, resolution: res });
  }

  for (const [storyId, links] of extra) {
    const s = storyById.get(storyId)!;
    plan.stories.push({
      row: 0,
      extId: ctx.keys.find((k) => k.kind === 'story' && k.entityId === storyId)!.externalId,
      parentExtId: '',
      action: 'unchanged',
      existingId: storyId,
      code: s.code,
      title: s.title,
      asA: s.asA,
      iWant: s.iWant,
      soThat: s.soThat,
      criteria: [],
      addRequirementIds: [...new Set(links.requirementIds)],
      addTickets: links.tickets.filter((t, i, all) => all.findIndex((x) => x.taskId === t.taskId && x.kind === t.kind) === i),
    });
  }

  for (const [n, rows] of missingTrkRows) {
    const shown = rows.length > 10 ? `${rows.slice(0, 10).join(', ')} and ${rows.length - 10} more` : rows.join(', ');
    warn(S, null, null, 'Source Ref', `TRK-${n} is not a task of this project (or is Junk) - not linked. Rows: ${shown}.`);
  }

  // ---- counts ----
  for (const e of plan.epics) plan.counts.epics[e.action]++;
  for (const s of plan.stories.filter((x) => x.row > 0)) plan.counts.stories[s.action]++;
  for (const t of plan.tasks) plan.counts.tasks[t.action]++;
  for (const s of plan.stories) {
    for (const c of s.criteria) if (c.action !== 'unchanged') plan.counts.criteria[c.action]++;
    plan.counts.requirementLinks += s.addRequirementIds.length;
    plan.counts.existingTaskLinks += s.addTickets.length;
  }
  for (const d of plan.decisions) plan.counts.decisions[d.action]++;
  issues.sort((a, b) => (a.sheet === b.sheet ? (a.row ?? 0) - (b.row ?? 0) : a.sheet === S ? -1 : 1));
  return finish();
}

// Plain text from the file -> simple HTML paragraphs (escaped); the service
// still runs it through sanitizeRichText like any task description.
export function textToHtml(text: string): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  return clean(text)
    .split(/\n{2,}/)
    .filter(Boolean)
    .map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
}
