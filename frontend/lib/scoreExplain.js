// CC-014 (26-11-2026): plain-text helpers for the Scorecard side panel -
// why a score is what it is. Display only. Tested in
// lib/__tests__/scoreExplain.test.mjs.

const unitText = (v, unit) => (unit === 'percent' ? `${v}%` : unit === 'days' ? `${v} working day${v === 1 ? '' : 's'}` : unit === 'rate' ? `${v} per 10` : String(v));

// What one item is, per metric: [one, many].
const NOUNS = {
  D1: ['QA pass', 'QA passes'],
  D2: ['assigned task', 'assigned tasks'],
  D3: ['slipped task', 'slipped tasks'],
  D4: ['task', 'tasks'],
  Q1: ['first QA verdict', 'first QA verdicts'],
  Q2: ['first test', 'first tests'],
  Q3: ['QA pass', 'QA passes'],
  Q4: ['released task', 'released tasks'],
  Q5: ['technical review', 'technical reviews'],
  P1: ['release', 'releases'],
  P2: ['release', 'releases'],
  P3: ['checked security fix', 'checked security fixes'],
  P4: ['security fix due', 'security fixes due'],
  C1: ['request', 'requests'],
  C2: ['blocking item', 'blocking items'],
  C3: ['weekly report deadline', 'weekly report deadlines'],
  C4: ['decided handover', 'decided handovers'],
  C5: ['task-day', 'task-days'],
  C6: ['stand-up', 'stand-ups'],
  O1: ['wait', 'waits'],
  O2: ['Blocker flag', 'Blocker flags'],
  O3: ['task due', 'tasks due'],
  O4: ['QA check', 'QA checks'],
  O5: ['decided Improvement', 'decided Improvements'],
  L1: ['Feature task sent', 'Feature tasks sent'],
  L2: ['Feature or Improvement task sent', 'Feature or Improvement tasks sent'],
  L3: ['task with a client priority sent', 'tasks with a client priority sent'],
  L4: ['UAT result', 'UAT results'],
  L5: ['client response', 'client responses'],
};
const noun = (metric, n) => (NOUNS[metric] || ['item', 'items'])[n === 1 ? 0 : 1];

// "n of d ..." for metrics that are a share; other wording for the rest.
const SHARE = {
  D1: 'passed tasks sent to QA on time',
  D2: 'tasks given a due date in time',
  D3: 'slipped tasks warned about early',
  Q1: 'tasks passed at the first verdict',
  Q2: 'tasks passed at the first test',
  P1: 'releases signed off on staging in time',
  P2: 'releases with a change ticket',
  P3: 'security fixes passed at the first check',
  C1: 'requests answered in time',
  C3: 'weekly reports on time',
  C4: 'handovers accepted',
  C5: 'task-days with a fresh update',
  C6: 'stand-ups joined on time',
  L1: 'Feature tasks with a Requirement ID',
  L2: 'tasks with a client impact',
  L4: 'tasks passed UAT first time',
};

// The numbers behind a value, e.g. "3 of 10 weekly reports on time".
export function countedText(m) {
  const n = m.numerator;
  const d = m.denominator;
  if (m.value === null || m.value === undefined) return null;
  if (SHARE[m.metric] && d !== null && d !== undefined) return `${n} of ${d} ${SHARE[m.metric]}`;
  switch (m.metric) {
    case 'Q3':
      return `${n} reopened for ${d} QA ${d === 1 ? 'pass' : 'passes'}`;
    case 'Q4':
      return `${n} production defect${n === 1 ? '' : 's'} for ${d} released task${d === 1 ? '' : 's'}`;
    case 'O3':
      return `${n} chase${n === 1 ? '' : 's'} for ${d} task${d === 1 ? '' : 's'} due`;
    case 'O4':
      return `${n} avoidable escalation${n === 1 ? '' : 's'} in ${d} QA check${d === 1 ? '' : 's'}`;
    case 'D4':
      return `${m.value} due date change${m.value === 1 ? '' : 's'} you started`;
    case 'C2':
      return `${m.value} working day${m.value === 1 ? '' : 's'} others waited on you`;
    case 'P4':
      return `${m.value} security fix${m.value === 1 ? '' : 'es'} past the deadline`;
    case 'L3':
      return `${m.value} time${m.value === 1 ? '' : 's'} a more urgent task was waiting`;
    case 'O5':
      return `${m.value} Improvement${m.value === 1 ? '' : 's'} accepted`;
    case 'O1':
      return `middle value of ${m.sample} ${noun('O1', m.sample)}`;
    case 'O2':
      return `average of ${m.sample} ${noun('O2', m.sample)}`;
    case 'Q5':
    case 'L5':
      return `average of ${m.sample} ${noun(m.metric, m.sample)}`;
    default:
      return null;
  }
}

// Why there is no score: what data is missing.
export function notEnoughText(m, minSample) {
  if (!m.sample) return `Not enough data: no ${noun(m.metric, 0)} in the period yet.`;
  if (minSample && m.sample < minSample) return `Not enough data: only ${m.sample} ${noun(m.metric, m.sample)}; a score needs at least ${minSample}.`;
  return `Not enough data: no value could be worked out from the ${m.sample} ${noun(m.metric, m.sample)}.`;
}

// The band a score came from, e.g. "85% to under 95%". Null when the
// metric has no bands (Q5/L5 are already 1-5 scores).
export function bandText(score, bands, unit, higherIsBetter) {
  if (!bands || score === null || score === undefined) return null;
  const u = (v) => unitText(v, unit);
  if (score === 5) return `${u(bands[0])} or ${higherIsBetter ? 'more' : 'less'}`;
  if (score === 0) return `${higherIsBetter ? 'below' : 'above'} ${u(bands[4])}`;
  const i = 5 - score;
  const here = bands[i];
  const prev = bands[i - 1];
  if (here === null || here === undefined) return `${higherIsBetter ? 'below' : 'above'} ${u(prev)} (anything else)`;
  return higherIsBetter ? `${u(here)} to under ${u(prev)}` : `over ${u(prev)} up to ${u(here)}`;
}

// How Overall was worked out from the competency scores.
export function overallExplain(card) {
  const used = card.competencies.filter((c) => c.score !== null && c.score !== undefined);
  const skipped = card.competencies.filter((c) => c.score === null || c.score === undefined);
  const sum = used.reduce((s, c) => s + c.score, 0);
  return {
    used,
    skipped,
    total: card.competencies.length,
    sumText: used.map((c) => c.score).join(' + '),
    average: used.length ? Math.round((sum / used.length) * 10) / 10 : null,
  };
}

// CC-018: a person not measured (no login, or not assigned to the project).
export const NO_ACCESS_TEXT = 'Not measured – no access';
const NO_ACCESS_REASON = { never_logged_in: 'has never logged in', not_assigned: 'is not assigned to the project' };
export function noAccessText(card) {
  const why = NO_ACCESS_REASON[card.noAccessReason];
  return why ? `${NO_ACCESS_TEXT}: ${card.name || 'this person'} ${why}.` : `${NO_ACCESS_TEXT}.`;
}

export function basedOnText(card) {
  const { used, total } = overallExplain(card);
  return `Based on ${used.length} of ${total} competencies`;
}
