// SRS editor (Requirements Stage 3, 2026-11-25) - pure helpers for
// pages/requirements/editor.js. Rules live on the server
// (backend/src/requirements/srs-editor.ts); these only shape the screen.

export const AUTOSAVE_MS = 1500;
export const UNLOCK_REASON_MIN = 10;
export const PRIORITY_LABEL = { high: 'High', medium: 'Medium', low: 'Low' };
export const PRIORITIES = ['high', 'medium', 'low'];

// Coverage of one requirement -> label + tone (ok / warn / late / muted).
export function coverageLabel(c) {
  if (!c) return { text: '—', tone: 'muted' };
  switch (c.state) {
    case 'gap':
      return { text: 'No story', tone: 'late' };
    case 'not_tested':
      return { text: c.stories === 1 ? 'Story, not tested' : `${c.stories} stories, not tested`, tone: 'warn' };
    case 'failed':
      return { text: `Failed · ${c.passed}/${c.total} passed`, tone: 'late' };
    case 'passed':
      return { text: `${c.passed}/${c.total} passed`, tone: 'ok' };
    default:
      return { text: `${c.passed}/${c.total} passed`, tone: 'warn' };
  }
}

// "/" menu.
export const SLASH_ITEMS = [
  { key: 'requirement', label: 'Requirement', hint: 'A new requirement with the next ID' },
  { key: 'text', label: 'Text', hint: 'A paragraph of text' },
  { key: 'table', label: 'Table', hint: 'A table with a header row' },
  { key: 'subsection', label: 'Subsection', hint: 'A new subsection under this section' },
];

export function filterSlash(query, items = SLASH_ITEMS) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return items;
  return items.filter((i) => i.label.toLowerCase().startsWith(q) || i.key.startsWith(q));
}

// Text with no words and no table counts as empty.
export function isEmptyHtml(html) {
  const s = String(html || '');
  if (/<table/i.test(s)) return false;
  return !s.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim();
}

// Number for a new section: next whole number at the top level ("7" after
// "6"), or parent.N for a subsection ("4.1.1"? no - "4.2" under "4" or
// "7.2" under "7" when 7.1 exists).
export function suggestSectionNumber(sections, parentId = null) {
  if (parentId == null) {
    const max = sections.filter((s) => !s.parentId).reduce((m, s) => Math.max(m, ...String(s.number).split(/[^\d.]+/).map((p) => parseInt(p, 10) || 0)), 0);
    return String(max + 1);
  }
  const parent = sections.find((s) => s.id === parentId);
  const kids = sections.filter((s) => s.parentId === parentId).length;
  return parent ? `${String(parent.number).split(/[,\s]+/)[0]}.${kids + 1}` : '';
}

// A story title from requirement text: up to 120 characters, cut at a word.
export function storyTitleFrom(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t.length <= 120) return t;
  const cut = t.slice(0, 120);
  const at = cut.lastIndexOf(' ');
  return `${(at > 60 ? cut.slice(0, at) : cut).replace(/[,;:.\s]+$/, '')}…`;
}

// The epic that covers a section ("4.1" -> epic with srsSection "SRS 4.1,
// 4.3, 4.4"; "3, 9" -> "SRS 3, 9"), else the first epic.
export function defaultEpicFor(epics, sectionNumber) {
  const tokens = (s) => String(s || '').replace(/srs/gi, '').split(/[,\s]+/).filter(Boolean);
  const want = tokens(sectionNumber);
  const hit = want.length ? epics.find((e) => want.every((t) => tokens(e.srsSection).includes(t))) : null;
  return hit || epics[0] || null;
}

// Move a section up or down. A top-level section moves with its
// subsections, past whole neighbouring groups; a subsection moves only
// among its siblings. Returns the new outline [{id, parentId}] or null
// when it cannot move that way.
export function moveSection(sections, id, dir) {
  const me = sections.find((s) => s.id === id);
  if (!me) return null;
  const flat = sections.map((s) => ({ id: s.id, parentId: s.parentId ?? null }));
  if (me.parentId) {
    const sibs = flat.filter((s) => s.parentId === me.parentId).map((s) => s.id);
    const i = sibs.indexOf(id);
    const j = dir === 'up' ? i - 1 : i + 1;
    if (j < 0 || j >= sibs.length) return null;
    const a = flat.findIndex((s) => s.id === sibs[i]);
    const b = flat.findIndex((s) => s.id === sibs[j]);
    [flat[a], flat[b]] = [flat[b], flat[a]];
    return flat;
  }
  const groups = [];
  for (const s of flat) {
    if (!s.parentId) groups.push([s]);
    else groups[groups.length - 1].push(s);
  }
  const i = groups.findIndex((g) => g[0].id === id);
  const j = dir === 'up' ? i - 1 : i + 1;
  if (j < 0 || j >= groups.length) return null;
  [groups[i], groups[j]] = [groups[j], groups[i]];
  return groups.flat();
}

// Word-level differences for History: [{ type: 'same' | 'add' | 'del', text }].
export function wordDiff(before, after) {
  const a = String(before || '').split(/(\s+)/).filter((x) => x !== '');
  const b = String(after || '').split(/(\s+)/).filter((x) => x !== '');
  if (a.length * b.length > 4_000_000) {
    return [...(a.length ? [{ type: 'del', text: a.join('') }] : []), ...(b.length ? [{ type: 'add', text: b.join('') }] : [])];
  }
  const dp = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = [];
  const push = (type, text) => {
    const last = out[out.length - 1];
    if (last && last.type === type) last.text += text;
    else out.push({ type, text });
  };
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      push('same', a[i]);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) push('del', a[i++]);
    else push('add', b[j++]);
  }
  while (i < a.length) push('del', a[i++]);
  while (j < b.length) push('add', b[j++]);
  return out;
}

export function htmlToText(html) {
  return String(html || '')
    .replace(/<\/(p|li|h2|h3|th|td)>|<br\s*\/?>/gi, '$& ')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

// One History row in words, plus the before/after text to compare.
export function describeHistory(h) {
  const b = h.before || {};
  const a = h.after || {};
  const code = a.code || b.code;
  const section = (x) => [x.number, x.title].filter(Boolean).join(' ');
  switch (h.entityType) {
    case 'srs':
      return {
        seeded: { title: 'Outline set up from the SRS' },
        submitted: { title: 'Sent for review' },
        signed_off: { title: 'Signed off (locked)' },
        unlocked: { title: 'Unlocked', detail: h.reason },
        moved: { title: 'Sections reordered' },
      }[h.action] || { title: h.action };
    case 'requirement':
      if (h.action === 'created') return { title: `Added ${code}`, after: a.text, priority: a.priority };
      if (h.action === 'deleted') return { title: `Deleted ${code}`, before: b.text };
      if (h.action === 'moved') return { title: `Moved ${code} to another section` };
      return {
        title: `Changed ${code}`,
        before: b.text,
        after: a.text,
        priority: a.priority !== b.priority ? `${PRIORITY_LABEL[b.priority] || '—'} → ${PRIORITY_LABEL[a.priority] || '—'}` : null,
      };
    case 'block':
      if (h.action === 'created') return { title: 'Added text', after: htmlToText(a.html) };
      if (h.action === 'deleted') return { title: 'Deleted text', before: htmlToText(b.html) };
      if (h.action === 'moved') return { title: 'Moved text to another section' };
      return { title: 'Changed text', before: htmlToText(b.html), after: htmlToText(a.html) };
    case 'section':
      if (h.action === 'created') return { title: `Added section ${section(a)}` };
      if (h.action === 'deleted') return { title: `Deleted section ${section(b)}` };
      return { title: `Changed section ${section(b)}`, before: `${section(b)}${b.prefix ? ` (IDs ${b.prefix})` : ''}`, after: `${section(a)}${a.prefix ? ` (IDs ${a.prefix})` : ''}` };
    case 'comment':
      return { title: h.action === 'resolved' ? 'Comment resolved' : 'Comment reopened', detail: a.body };
    default:
      return { title: h.action };
  }
}

// Comment threads on one target; SRS-level ones have neither id.
export function threadsFor(comments, { sectionId = null, requirementId = null } = {}) {
  return (comments || []).filter((c) => (c.sectionId ?? null) === sectionId && (c.requirementId ?? null) === requirementId);
}

export function openThreads(comments, target) {
  return threadsFor(comments, target).filter((c) => !c.resolved).length;
}

// Requirements matching the Gaps only filter.
export function isGap(block) {
  return block.kind === 'requirement' && block.requirement?.coverage?.state === 'gap';
}

// Local copies of unsaved edits (lost connection / closed tab).
export const draftKey = (srsId) => `srs-editor-drafts:${srsId}`;

export function readDrafts(storage, srsId) {
  try {
    const raw = storage.getItem(draftKey(srsId));
    const v = raw ? JSON.parse(raw) : {};
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

export function writeDraft(storage, srsId, key, value) {
  const all = readDrafts(storage, srsId);
  if (value == null) delete all[key];
  else all[key] = value;
  try {
    if (Object.keys(all).length) storage.setItem(draftKey(srsId), JSON.stringify(all));
    else storage.removeItem(draftKey(srsId));
  } catch {
    // Storage full or blocked: the server copy still saves.
  }
}

// Drafts that still differ from the server copy: [{ key, kind, id, value }].
export function pendingDrafts(drafts, blocks) {
  const out = [];
  for (const [key, value] of Object.entries(drafts || {})) {
    const [kind, idText] = key.split(':');
    const id = Number(idText);
    if (kind === 'block') {
      const b = blocks.find((x) => x.kind === 'text' && x.id === id);
      if (b && value.html !== b.html) out.push({ key, kind, id, value });
    } else if (kind === 'req') {
      const b = blocks.find((x) => x.kind === 'requirement' && x.requirement.id === id);
      if (b && (value.text !== b.requirement.text || value.priority !== b.requirement.priority)) out.push({ key, kind, id, value });
    }
  }
  return out;
}
