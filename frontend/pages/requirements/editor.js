import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { ChevronDown, ChevronUp, History as HistoryIcon, Lock, MessageSquare, Plus, Trash2 } from 'lucide-react';
import AppShell from '../../components/AppShell';
import LoadingState from '../../components/ui/LoadingState';
import Modal from '../../components/ui/Modal';
import RequirementsTabs from '../../components/requirements/RequirementsTabs';
import SlashMenu from '../../components/requirements/SlashMenu';
import SrsSidePanel, { HistoryList } from '../../components/requirements/SrsSidePanel';
import styles from '../../styles/srsEditor.module.css';
import tree from '../../styles/requirements.module.css';
import forms from '../../styles/issues.module.css';
import { apiFetch } from '../../lib/api';
import { useToast } from '../../lib/toast';
import { useRequirementsSrs } from '../../lib/useRequirementsSrs';
import { SRS_STATUS_LABEL } from '../../lib/requirementsTree';
import { formatDateTimeEAT } from '../../lib/formatDate';
import {
  AUTOSAVE_MS,
  PRIORITIES,
  PRIORITY_LABEL,
  SLASH_ITEMS,
  UNLOCK_REASON_MIN,
  coverageLabel,
  isGap,
  moveSection,
  openThreads,
  pendingDrafts,
  readDrafts,
  suggestSectionNumber,
  writeDraft,
} from '../../lib/srsEditor';

// TipTap measures the DOM, so text blocks render in the browser only.
const SrsTextBlock = dynamic(() => import('../../components/requirements/SrsTextBlock'), { ssr: false, loading: () => <div className={styles.textPlaceholder} /> });

const TABLE_HTML = `<table><tbody><tr>${'<th><p></p></th>'.repeat(3)}</tr>${`<tr>${'<td><p></p></td>'.repeat(3)}</tr>`.repeat(2)}</tbody></table>`;
const escapeHtml = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// SRS editor (Requirements Stage 3, 2026-11-25). Sections on the left; the
// document in the middle (text blocks and requirement blocks; "/" adds a
// requirement with the next ID, text, a table or a subsection); details,
// stories, comments and history on the right. Every change autosaves
// 1.5 s after typing stops, with the version it started from: if someone
// else saved first the server says 409 and the user picks "Reload theirs"
// or "Keep mine". Unsaved edits are also kept in this browser.
// Rules: backend/src/requirements/srs-editor.ts.
export default function SrsEditorPage() {
  const { showToast } = useToast();
  const { list, srsId, chooseSrs, off, error, setError } = useRequirementsSrs();
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState(null); // { type: 'requirement' | 'section', id }
  const [saving, setSaving] = useState({ count: 0, problem: '', savedAt: null });
  const [conflict, setConflict] = useState(null); // { key, current }
  const [resetKeys, setResetKeys] = useState({});
  const [gapsOnly, setGapsOnly] = useState(false);
  const [menuAt, setMenuAt] = useState(null); // { sectionId, afterBlockId }
  const [newReq, setNewReq] = useState(null); // { sectionId, afterBlockId, text, priority }
  const [focusBlock, setFocusBlock] = useState(null);
  const [sectionForm, setSectionForm] = useState(null);
  const [confirm, setConfirm] = useState(null); // { title, body, action, label }
  const [unlockReason, setUnlockReason] = useState(null);
  const [historyRows, setHistoryRows] = useState(undefined);
  const [drafts, setDrafts] = useState([]);
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const dataRef = useRef(null);
  const pending = useRef(new Map()); // key -> { timer, inFlight, again }
  dataRef.current = data;

  const perms = data?.permissions || {};
  const canEdit = !!perms.canEdit;

  // ---- load (keeps edits that are still waiting to be saved) ----

  const load = useCallback(async () => {
    if (!srsId) return;
    try {
      const fresh = await apiFetch(`/requirements/srs/${srsId}/editor`);
      const mine = dataRef.current;
      if (mine && mine.srs.id === fresh.srs.id) {
        fresh.blocks = fresh.blocks.map((b) => {
          const old = mine.blocks.find((x) => x.id === b.id);
          if (!old) return b;
          if (b.kind === 'text' && pending.current.has(`block:${b.id}`)) return { ...b, html: old.html };
          if (b.kind === 'requirement' && pending.current.has(`req:${b.requirement.id}`)) return { ...b, requirement: { ...b.requirement, text: old.requirement.text, priority: old.requirement.priority } };
          return b;
        });
      }
      setData(fresh);
      const waiting = pendingDrafts(readDrafts(window.localStorage, srsId), fresh.blocks).filter((d) => !pending.current.has(d.key));
      setDrafts(fresh.permissions.canEdit ? waiting : []);
    } catch (err) {
      setError(err.message);
    }
  }, [srsId, setError]);

  useEffect(() => {
    setData(null);
    setSelected(null);
    load();
  }, [load]);

  // Warn before leaving with edits not yet saved.
  useEffect(() => {
    const warn = (e) => {
      if (!pending.current.size) return undefined;
      e.preventDefault();
      e.returnValue = '';
      return '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  // ---- autosave ----

  const refreshCount = () => setSaving((s) => ({ ...s, count: pending.current.size }));

  const currentValue = (key) => {
    const d = dataRef.current;
    const [kind, idText] = key.split(':');
    const id = Number(idText);
    if (kind === 'block') {
      const b = d.blocks.find((x) => x.id === id);
      return b && { url: `/requirements/blocks/${id}`, version: b.version, body: { html: b.html }, draft: { html: b.html } };
    }
    const b = d.blocks.find((x) => x.kind === 'requirement' && x.requirement.id === id);
    return b && { url: `/requirements/srs-requirements/${id}`, version: b.requirement.version, body: { text: b.requirement.text, priority: b.requirement.priority }, draft: { text: b.requirement.text, priority: b.requirement.priority } };
  };

  // New server version for one item - into state and straight into the ref
  // the save queue reads, so the next save sends it.
  const setVersion = (key, version, updatedAt) => {
    const [kind, idText] = key.split(':');
    const id = Number(idText);
    const apply = (blocks) =>
      blocks.map((b) => {
        if (kind === 'block' && b.id === id) return { ...b, version };
        if (kind === 'req' && b.kind === 'requirement' && b.requirement.id === id) return { ...b, requirement: { ...b.requirement, version } };
        return b;
      });
    dataRef.current = { ...dataRef.current, blocks: apply(dataRef.current.blocks) };
    setData((d) => ({ ...d, srs: { ...d.srs, lastSavedAt: updatedAt || d.srs.lastSavedAt }, blocks: apply(d.blocks) }));
  };

  const flush = async (key, overrideVersion) => {
    const entry = pending.current.get(key) || {};
    if (entry.inFlight) {
      entry.again = true;
      return;
    }
    const value = currentValue(key);
    if (!value) {
      pending.current.delete(key);
      refreshCount();
      return;
    }
    if (value.body.text !== undefined && !value.body.text.trim()) {
      // An empty requirement is not saved; it stays pending until filled in.
      setSaving((s) => ({ ...s, problem: 'A requirement cannot be empty - it is not saved until it has text.' }));
      return;
    }
    entry.inFlight = true;
    pending.current.set(key, entry);
    const sent = JSON.stringify(value.body);
    try {
      const res = await apiFetch(value.url, { method: 'PATCH', quiet: true, body: JSON.stringify({ version: overrideVersion ?? value.version, ...value.body }) });
      setVersion(key, res.version, res.updatedAt);
      const now = currentValue(key);
      if (now && JSON.stringify(now.body) === sent) writeDraft(window.localStorage, srsId, key, null);
      entry.inFlight = false;
      setSaving((s) => ({ ...s, problem: '', savedAt: new Date() }));
      if (entry.again) {
        entry.again = false;
        // Wait for the new version to land in state, then save again.
        setTimeout(() => flush(key, res.version), 0);
        return;
      }
      pending.current.delete(key);
      refreshCount();
    } catch (err) {
      entry.inFlight = false;
      if (err.status === 409 && err.data?.conflict) {
        pending.current.delete(key);
        refreshCount();
        setConflict({ key, current: err.data.current });
      } else if (err.status === undefined || err.status >= 500) {
        // Connection or server trouble: keep the local copy and try again.
        setSaving((s) => ({ ...s, problem: 'Not saved yet - trying again…' }));
        entry.timer = setTimeout(() => flush(key), 5000);
      } else {
        pending.current.delete(key);
        refreshCount();
        setSaving((s) => ({ ...s, problem: err.message }));
        showToast(err.message, 'error');
        load();
      }
    }
  };

  const schedule = (key) => {
    const entry = pending.current.get(key) || {};
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => flush(key), AUTOSAVE_MS);
    pending.current.set(key, entry);
    refreshCount();
  };

  const onTextChange = (blockId, html) => {
    setData((d) => ({ ...d, blocks: d.blocks.map((b) => (b.id === blockId ? { ...b, html } : b)) }));
    dataRef.current = { ...dataRef.current, blocks: dataRef.current.blocks.map((b) => (b.id === blockId ? { ...b, html } : b)) };
    writeDraft(window.localStorage, srsId, `block:${blockId}`, { html });
    schedule(`block:${blockId}`);
  };

  const onReqChange = (requirementId, patch) => {
    const apply = (blocks) => blocks.map((b) => (b.kind === 'requirement' && b.requirement.id === requirementId ? { ...b, requirement: { ...b.requirement, ...patch } } : b));
    setData((d) => ({ ...d, blocks: apply(d.blocks) }));
    dataRef.current = { ...dataRef.current, blocks: apply(dataRef.current.blocks) };
    const r = dataRef.current.blocks.find((b) => b.kind === 'requirement' && b.requirement.id === requirementId).requirement;
    writeDraft(window.localStorage, srsId, `req:${requirementId}`, { text: r.text, priority: r.priority });
    schedule(`req:${requirementId}`);
  };

  const resolveConflict = (keepMine) => {
    const { key, current } = conflict;
    setConflict(null);
    const [kind, idText] = key.split(':');
    const id = Number(idText);
    if (keepMine) {
      setVersion(key, current.version);
      pending.current.set(key, {});
      flush(key, current.version);
      return;
    }
    writeDraft(window.localStorage, srsId, key, null);
    setData((d) => ({
      ...d,
      blocks: d.blocks.map((b) => {
        if (kind === 'block' && b.id === id) return { ...b, html: current.html, version: current.version };
        if (kind === 'req' && b.kind === 'requirement' && b.requirement.id === id) return { ...b, requirement: { ...b.requirement, text: current.text, priority: current.priority, version: current.version } };
        return b;
      }),
    }));
    if (kind === 'block') setResetKeys((r) => ({ ...r, [id]: (r[id] || 0) + 1 }));
  };

  const restoreDrafts = () => {
    for (const d of drafts) {
      if (d.kind === 'block') {
        onTextChange(d.id, d.value.html);
        setResetKeys((r) => ({ ...r, [d.id]: (r[d.id] || 0) + 1 }));
      } else onReqChange(d.id, { text: d.value.text, priority: d.value.priority });
    }
    setDrafts([]);
  };
  const discardDrafts = () => {
    for (const d of drafts) writeDraft(window.localStorage, srsId, d.key, null);
    setDrafts([]);
  };

  // ---- structure changes (saved at once, then reload) ----

  const run = async (fn, okMessage) => {
    setBusy(true);
    setFormError('');
    try {
      const res = await fn();
      if (okMessage) showToast(typeof okMessage === 'function' ? okMessage(res) : okMessage, 'success');
      await load();
      return res;
    } catch (err) {
      setFormError(err.message);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const addText = async (sectionId, afterBlockId, html = '') => {
    const res = await run(() => apiFetch(`/requirements/sections/${sectionId}/blocks`, { method: 'POST', body: JSON.stringify({ kind: 'text', html, afterBlockId: afterBlockId ?? undefined }) }));
    if (res) setFocusBlock(res.id);
  };

  const chooseFromMenu = (key, at) => {
    setMenuAt(null);
    const { sections: current } = dataRef.current;
    const section = current.find((s) => s.id === at.sectionId);
    if (!section) return;
    if (key === 'text') addText(at.sectionId, at.afterBlockId);
    else if (key === 'table') addText(at.sectionId, at.afterBlockId, TABLE_HTML);
    else if (key === 'requirement') {
      setFormError('');
      setNewReq({ sectionId: at.sectionId, afterBlockId: at.afterBlockId, text: '', priority: '' });
    } else if (key === 'subsection') {
      const parentId = section.parentId ?? section.id;
      setFormError('');
      setSectionForm({ number: suggestSectionNumber(current, parentId), title: '', prefix: section.prefix || '', parentId });
    }
  };

  const submitNewReq = async (e) => {
    e.preventDefault();
    if (!newReq.text.trim()) return setFormError('Write the requirement text.');
    if (!newReq.priority) return setFormError('Choose a priority.');
    const res = await run(
      () => apiFetch(`/requirements/sections/${newReq.sectionId}/blocks`, { method: 'POST', body: JSON.stringify({ kind: 'requirement', text: newReq.text.trim(), priority: newReq.priority, afterBlockId: newReq.afterBlockId ?? undefined }) }),
      (r) => `${r.requirement.code} added`,
    );
    if (res) {
      setNewReq(null);
      setSelected({ type: 'requirement', id: res.requirement.id });
    }
  };

  const moveBlock = (block, dir) => {
    const ids = data.blocks.filter((b) => b.sectionId === block.sectionId).map((b) => b.id);
    const i = ids.indexOf(block.id);
    const j = dir === 'up' ? i - 1 : i + 1;
    if (j < 0 || j >= ids.length) return;
    const rest = ids.filter((x) => x !== block.id);
    const after = dir === 'up' ? (j === 0 ? null : rest[j - 1]) : rest[i];
    run(() => apiFetch(`/requirements/blocks/${block.id}/move`, { method: 'POST', body: JSON.stringify({ sectionId: block.sectionId, afterBlockId: after }) }));
  };

  const moveToSection = (block, sectionId) => {
    const last = data.blocks.filter((b) => b.sectionId === sectionId).slice(-1)[0];
    run(() => apiFetch(`/requirements/blocks/${block.id}/move`, { method: 'POST', body: JSON.stringify({ sectionId, afterBlockId: last ? last.id : null }) }), 'Moved');
  };

  const askDelete = (block) => {
    const what = block.kind === 'requirement' ? block.requirement.code : 'this text';
    setFormError('');
    setConfirm({
      title: `Delete ${what}?`,
      body:
        block.kind === 'requirement'
          ? `${block.requirement.code} is removed from the SRS. Its ID is never used again. A requirement linked to stories cannot be deleted.`
          : 'The text is removed from the SRS. History keeps a copy.',
      label: 'Delete',
      action: async () => {
        pending.current.delete(block.kind === 'requirement' ? `req:${block.requirement.id}` : `block:${block.id}`);
        refreshCount();
        return apiFetch(`/requirements/blocks/${block.id}`, { method: 'DELETE' });
      },
      ok: `${block.kind === 'requirement' ? block.requirement.code : 'Text'} deleted`,
    });
  };

  const moveSectionBy = (id, dir) => {
    const outline = moveSection(data.sections, id, dir);
    if (outline) run(() => apiFetch(`/requirements/srs/${srsId}/outline`, { method: 'PUT', body: JSON.stringify({ sections: outline }) }));
  };

  const submitSection = async (e) => {
    e.preventDefault();
    if (!sectionForm.number.trim() || !sectionForm.title.trim()) return setFormError('Give the section a number and a title.');
    if (sectionForm.prefix && !/^[A-Za-z]{1,10}$/.test(sectionForm.prefix.trim())) return setFormError('The ID prefix must be 1-10 letters, for example LN.');
    const body = { number: sectionForm.number.trim(), title: sectionForm.title.trim(), prefix: sectionForm.prefix.trim().toUpperCase() };
    const res = await run(() =>
      sectionForm.id
        ? apiFetch(`/requirements/sections/${sectionForm.id}`, { method: 'PATCH', body: JSON.stringify({ version: sectionForm.version, ...body }) })
        : apiFetch(`/requirements/srs/${srsId}/sections`, { method: 'POST', body: JSON.stringify({ ...body, prefix: body.prefix || undefined, parentId: sectionForm.parentId ?? undefined }) }),
    );
    if (res) setSectionForm(null);
  };

  const statusAction = (path, okMessage, body) => run(() => apiFetch(`/requirements/srs/${srsId}/${path}`, { method: 'POST', body: body ? JSON.stringify(body) : undefined }), okMessage);

  const openHistory = async () => {
    setHistoryRows(null);
    try {
      setHistoryRows(await apiFetch(`/requirements/srs/${srsId}/history`));
    } catch (err) {
      setHistoryRows(undefined);
      showToast(err.message, 'error');
    }
  };

  // ---- render ----

  if (off) {
    return (
      <AppShell>
        <h1 className={tree.title}>Requirements</h1>
        <p className={tree.subtitle}>Requirements is switched off at the moment.</p>
      </AppShell>
    );
  }

  const srs = data?.srs;
  const sections = data?.sections || [];
  const reqBlocks = (data?.blocks || []).filter((b) => b.kind === 'requirement');
  const gaps = reqBlocks.filter(isGap).length;
  const covered = reqBlocks.length - gaps;
  const visibleBlocks = (sectionId) => data.blocks.filter((b) => b.sectionId === sectionId && (!gapsOnly || isGap(b)));
  const saveText = saving.problem
    ? saving.problem
    : saving.count
      ? 'Saving…'
      : saving.savedAt
        ? `Saved ${formatDateTimeEAT(saving.savedAt)}`
        : srs?.lastSavedAt
          ? `Last saved ${formatDateTimeEAT(srs.lastSavedAt)}`
          : '';

  const blockTools = (block, index, count) =>
    canEdit && (
      <div className={styles.blockTools} role="group" aria-label="Block actions">
        <button type="button" onClick={() => moveBlock(block, 'up')} disabled={busy || index === 0} aria-label="Move up" title="Move up">
          <ChevronUp size={15} aria-hidden="true" />
        </button>
        <button type="button" onClick={() => moveBlock(block, 'down')} disabled={busy || index === count - 1} aria-label="Move down" title="Move down">
          <ChevronDown size={15} aria-hidden="true" />
        </button>
        <button type="button" onClick={() => setMenuAt({ sectionId: block.sectionId, afterBlockId: block.id })} aria-label="Add below" title="Add below">
          <Plus size={15} aria-hidden="true" />
        </button>
        <button type="button" onClick={() => askDelete(block)} disabled={busy} aria-label="Delete" title="Delete">
          <Trash2 size={15} aria-hidden="true" />
        </button>
      </div>
    );

  const newReqForm = (sectionId, afterBlockId) =>
    newReq &&
    newReq.sectionId === sectionId &&
    (newReq.afterBlockId ?? null) === (afterBlockId ?? null) && (
      <form className={styles.newReq} onSubmit={submitNewReq} aria-label="New requirement">
        <span className={styles.reqId}>{sections.find((s) => s.id === sectionId)?.prefix ? `${sections.find((s) => s.id === sectionId).prefix}-…` : 'No prefix'}</span>
        <div className={styles.reqMain}>
          <label className={styles.srOnly} htmlFor="new-req-text">Requirement text</label>
          <textarea id="new-req-text" className={styles.reqText} rows={2} autoFocus value={newReq.text} maxLength={5000} placeholder="The system shall…" onChange={(e) => setNewReq({ ...newReq, text: e.target.value })} />
          <div className={styles.reqMeta}>
            <label htmlFor="new-req-priority">Priority</label>
            <select id="new-req-priority" value={newReq.priority} onChange={(e) => setNewReq({ ...newReq, priority: e.target.value })}>
              <option value="">Choose…</option>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>
              ))}
            </select>
            <button type="submit" className={forms.button} disabled={busy}>{busy ? 'Adding…' : 'Add requirement'}</button>
            <button type="button" className={forms.buttonSecondary} onClick={() => setNewReq(null)}>Cancel</button>
          </div>
          {formError && <div className={tree.fieldError} role="alert">{formError}</div>}
        </div>
      </form>
    );

  const menu = (sectionId, afterBlockId) =>
    menuAt &&
    menuAt.sectionId === sectionId &&
    (menuAt.afterBlockId ?? null) === (afterBlockId ?? null) && <SlashMenu items={SLASH_ITEMS} onChoose={(key) => chooseFromMenu(key, menuAt)} onClose={() => setMenuAt(null)} />;

  return (
    <AppShell>
      <div className={tree.headerRow}>
        <div className={tree.header}>
          <h1 className={tree.title}>SRS editor</h1>
          <p className={tree.subtitle}>
            {srs ? `${srs.projectName} · ${srs.name} v${srs.version} · ` : ''}
            {srs && <span className={styles.statusPill}>{SRS_STATUS_LABEL[srs.status] || srs.status}</span>}
          </p>
          {list && list.length > 1 && (
            <div className={tree.picker}>
              <label className={styles.srOnly} htmlFor="srs-pick">SRS</label>
              <select id="srs-pick" value={srsId || ''} onChange={(e) => chooseSrs(Number(e.target.value))}>
                {list.map((d) => (
                  <option key={d.id} value={d.id}>{d.projectName} · {d.name} v{d.version}</option>
                ))}
              </select>
            </div>
          )}
        </div>
        {srs && (
          <div className={styles.actions}>
            <span className={`${styles.saveState} ${saving.problem ? tree.warn : ''}`} role="status" aria-live="polite">{saveText}</span>
            <button type="button" className={forms.buttonSecondary} onClick={openHistory}>
              <HistoryIcon size={15} aria-hidden="true" /> History
            </button>
            {perms.canSubmit && (
              <button type="button" className={forms.button} disabled={busy} onClick={() => statusAction('submit', 'Sent for review')}>Send for review</button>
            )}
            {perms.canSignOff && (
              <button
                type="button"
                className={forms.button}
                disabled={busy}
                onClick={() => {
                  setFormError('');
                  setConfirm({
                    title: 'Sign off this SRS?',
                    body: data.openThreads
                      ? `${data.openThreads} comment thread${data.openThreads === 1 ? ' is' : 's are'} still open. Resolve them before signing off.`
                      : 'Signing off locks the SRS text. Stories, criteria, results and ticket links carry on as usual.',
                    label: 'Sign off',
                    action: () => apiFetch(`/requirements/srs/${srsId}/sign-off`, { method: 'POST' }),
                    ok: 'SRS signed off and locked',
                  });
                }}
              >
                Sign off
              </button>
            )}
            {perms.canUnlock && (
              <button type="button" className={forms.buttonSecondary} disabled={busy} onClick={() => { setFormError(''); setUnlockReason(''); }}>Unlock</button>
            )}
          </div>
        )}
      </div>
      {srsId && <RequirementsTabs srsId={srsId} canLinkTickets={!!perms.canLinkTickets} />}
      {error && <div className={forms.error} role="alert">{error}</div>}
      {!error && list && list.length === 0 && <div className={`${tree.card} ${tree.empty}`}>No SRS on any project you are on yet.</div>}
      {!error && list?.length > 0 && !data && <LoadingState />}

      {data && (
        <>
          {srs.locked && (
            <div className={styles.lockBanner} role="note">
              <Lock size={15} aria-hidden="true" />
              {srs.status === 'client_signed_off'
                ? `Client signed off${srs.clientName ? ` (${srs.clientName})` : ''}. The text is locked; changes go into a new version.`
                : `Signed off by ${srs.signedOffBy || 'someone'} on ${formatDateTimeEAT(srs.signedOffAt)}. The text is locked.${perms.canUnlock ? ' You can unlock it with a reason.' : ''}`}
            </div>
          )}
          {drafts.length > 0 && (
            <div className={styles.draftBanner} role="alert">
              {drafts.length} change{drafts.length === 1 ? '' : 's'} made in this browser {drafts.length === 1 ? 'was' : 'were'} not saved.
              <button type="button" className={tree.inlineLink} onClick={restoreDrafts}>Restore and save</button>
              <button type="button" className={tree.inlineLink} onClick={discardDrafts}>Discard</button>
            </div>
          )}
          <div className={styles.summaryRow}>
            <span>
              <b>{reqBlocks.length}</b> requirements · <b>{covered}</b> with a story · <b className={gaps ? tree.late : ''}>{gaps}</b> without
            </span>
            <span>
              <MessageSquare size={14} aria-hidden="true" /> {data.openThreads} open comment{data.openThreads === 1 ? '' : 's'}
            </span>
            <label className={styles.gapToggle}>
              <input type="checkbox" checked={gapsOnly} onChange={(e) => setGapsOnly(e.target.checked)} /> Gaps only
            </label>
          </div>

          <div className={styles.layout}>
            <nav className={`${tree.card} ${styles.outline}`} aria-label="Sections">
              <ol>
                {sections.map((s, i) => {
                  const open = openThreads(data.comments, { sectionId: s.id });
                  return (
                    <li key={s.id} className={`${s.parentId ? styles.sub : ''} ${selected?.type === 'section' && selected.id === s.id ? styles.current : ''}`}>
                      <a
                        href={`#section-${s.id}`}
                        onClick={() => setSelected({ type: 'section', id: s.id })}
                      >
                        <span className={styles.secNum}>{s.number}</span> {s.title}
                      </a>
                      <span className={styles.secMeta}>
                        {s.coverage.total ? `${s.coverage.percent}%` : ''}
                        {open > 0 && <span className={tree.warn}> · {open} open</span>}
                      </span>
                      {canEdit && (
                        <span className={styles.secTools}>
                          <button type="button" aria-label={`Move ${s.number} up`} onClick={() => moveSectionBy(s.id, 'up')} disabled={busy || i === 0}>
                            <ChevronUp size={13} aria-hidden="true" />
                          </button>
                          <button type="button" aria-label={`Move ${s.number} down`} onClick={() => moveSectionBy(s.id, 'down')} disabled={busy}>
                            <ChevronDown size={13} aria-hidden="true" />
                          </button>
                          <button type="button" className={tree.inlineLink} onClick={() => { setFormError(''); setSectionForm({ id: s.id, version: s.version, number: s.number, title: s.title, prefix: s.prefix || '' }); }}>
                            Edit
                          </button>
                          <button
                            type="button"
                            className={tree.inlineLink}
                            onClick={() => {
                              setFormError('');
                              setConfirm({ title: `Delete section ${s.number}?`, body: 'Only an empty section (no text, requirements or subsections) can be deleted.', label: 'Delete', action: () => apiFetch(`/requirements/sections/${s.id}`, { method: 'DELETE' }), ok: 'Section deleted' });
                            }}
                          >
                            Delete
                          </button>
                        </span>
                      )}
                    </li>
                  );
                })}
              </ol>
              {canEdit && (
                <button type="button" className={forms.buttonSecondary} onClick={() => { setFormError(''); setSectionForm({ number: suggestSectionNumber(sections), title: '', prefix: '', parentId: null }); }}>
                  Add section
                </button>
              )}
            </nav>

            <div className={styles.doc}>
              {sections.map((s) => {
                const blocks = visibleBlocks(s.id);
                if (gapsOnly && !blocks.length) return null;
                const Heading = s.parentId ? 'h3' : 'h2';
                return (
                  <section key={s.id} id={`section-${s.id}`} className={`${tree.card} ${styles.section}`} aria-labelledby={`section-title-${s.id}`}>
                    <Heading id={`section-title-${s.id}`} className={styles.sectionTitle}>
                      <button type="button" className={styles.sectionLink} onClick={() => setSelected({ type: 'section', id: s.id })}>
                        {s.number} {s.title}
                      </button>
                      <span className={tree.note}>
                        {s.coverage.covered}/{s.coverage.total} with a story{s.prefix ? ` · IDs ${s.prefix}` : ''}
                      </span>
                    </Heading>
                    {newReqForm(s.id, null)}
                    {menu(s.id, null)}
                    {blocks.map((b, i) => (
                      <Fragment key={b.id}>
                        {b.kind === 'text' ? (
                          <div className={styles.block}>
                            <SrsTextBlock
                              html={b.html}
                              readOnly={!canEdit}
                              label={`Text in section ${s.number}`}
                              resetKey={resetKeys[b.id] || 0}
                              autoFocus={focusBlock === b.id}
                              onChange={(html) => onTextChange(b.id, html)}
                              onSlash={(key) => chooseFromMenu(key, { sectionId: s.id, afterBlockId: b.id })}
                            />
                            {blockTools(b, i, blocks.length)}
                          </div>
                        ) : (
                          <RequirementBlock
                            block={b}
                            canEdit={canEdit}
                            selected={selected?.type === 'requirement' && selected.id === b.requirement.id}
                            openComments={openThreads(data.comments, { requirementId: b.requirement.id })}
                            sections={sections}
                            onSelect={() => setSelected({ type: 'requirement', id: b.requirement.id })}
                            onChange={(patch) => onReqChange(b.requirement.id, patch)}
                            onMoveTo={(sectionId) => moveToSection(b, sectionId)}
                            tools={blockTools(b, i, blocks.length)}
                          />
                        )}
                        {newReqForm(s.id, b.id)}
                        {menu(s.id, b.id)}
                      </Fragment>
                    ))}
                    {!blocks.length && !gapsOnly && <p className={tree.muted}>Nothing in this section yet.</p>}
                    {canEdit && !gapsOnly && (
                      <AddLine sectionId={s.id} sectionNumber={s.number} onSlash={() => setMenuAt({ sectionId: s.id, afterBlockId: blocks.slice(-1)[0]?.id ?? null })} onText={(text) => addText(s.id, blocks.slice(-1)[0]?.id ?? null, `<p>${escapeHtml(text)}</p>`)} />
                    )}
                  </section>
                );
              })}
              {gapsOnly && !gaps && <div className={`${tree.card} ${tree.empty}`}>Every requirement has at least one story.</div>}
            </div>

            <SrsSidePanel
              srsId={srsId}
              data={data}
              selected={selected}
              onChanged={load}
              onClose={() => setSelected(null)}
              onStoryCreated={async (res) => {
                showToast(`${res.code} created as Draft`, 'success');
                await load();
              }}
            />
          </div>
        </>
      )}

      <Modal open={!!conflict} onClose={() => {}} title="Someone else saved this first">
        {conflict && (
          <div>
            <p>
              {conflict.current.updatedBy || 'Someone'} saved {conflict.current.code ? conflict.current.code : 'this text'} at {formatDateTimeEAT(conflict.current.updatedAt)} while you were editing it.
            </p>
            <p className={forms.helpText}>Reload theirs: your change here is dropped. Keep mine: your text replaces theirs (History keeps both).</p>
            <div className={tree.actionsRow}>
              <button type="button" className={forms.buttonSecondary} onClick={() => resolveConflict(false)}>Reload theirs</button>
              <button type="button" className={forms.button} onClick={() => resolveConflict(true)}>Keep mine</button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={!!confirm} onClose={() => setConfirm(null)} title={confirm?.title || ''}>
        {confirm && (
          <div>
            <p>{confirm.body}</p>
            {formError && <div className={tree.fieldError} role="alert">{formError}</div>}
            <div className={tree.actionsRow}>
              <button
                type="button"
                className={forms.button}
                disabled={busy}
                onClick={async () => {
                  const res = await run(confirm.action, confirm.ok);
                  if (res) setConfirm(null);
                }}
              >
                {confirm.label}
              </button>
              <button type="button" className={forms.buttonSecondary} onClick={() => setConfirm(null)}>Cancel</button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={unlockReason !== null} onClose={() => setUnlockReason(null)} title="Unlock the SRS">
        {unlockReason !== null && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (unlockReason.trim().length < UNLOCK_REASON_MIN) return setFormError(`Please give a reason (at least ${UNLOCK_REASON_MIN} characters).`);
              const res = await run(() => apiFetch(`/requirements/srs/${srsId}/unlock`, { method: 'POST', body: JSON.stringify({ reason: unlockReason.trim() }) }), 'SRS unlocked - back to Draft');
              if (res) setUnlockReason(null);
              return undefined;
            }}
            noValidate
          >
            <p className={forms.helpText}>The SRS goes back to Draft so it can be edited, then sent for review again. The reason is kept in History and the audit log.</p>
            <div className={tree.field}>
              <label htmlFor="unlock-reason">Why does it need to change?</label>
              <textarea id="unlock-reason" value={unlockReason} maxLength={5000} onChange={(e) => setUnlockReason(e.target.value)} />
            </div>
            {formError && <div className={tree.fieldError} role="alert">{formError}</div>}
            <div className={tree.actionsRow}>
              <button type="submit" className={forms.button} disabled={busy}>Unlock</button>
              <button type="button" className={forms.buttonSecondary} onClick={() => setUnlockReason(null)}>Cancel</button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={!!sectionForm} onClose={() => setSectionForm(null)} title={sectionForm?.id ? 'Edit section' : sectionForm?.parentId ? 'Add subsection' : 'Add section'}>
        {sectionForm && (
          <form onSubmit={submitSection} noValidate>
            <div className={forms.field}>
              <label className={forms.label} htmlFor="sec-number">Number (as in the SRS)</label>
              <input id="sec-number" className={forms.input} value={sectionForm.number} maxLength={20} onChange={(e) => setSectionForm({ ...sectionForm, number: e.target.value })} />
            </div>
            <div className={forms.field}>
              <label className={forms.label} htmlFor="sec-title">Title</label>
              <input id="sec-title" className={forms.input} value={sectionForm.title} maxLength={255} onChange={(e) => setSectionForm({ ...sectionForm, title: e.target.value })} />
            </div>
            <div className={forms.field}>
              <label className={forms.label} htmlFor="sec-prefix">Requirement ID prefix (optional, letters)</label>
              <input id="sec-prefix" className={forms.input} value={sectionForm.prefix} maxLength={10} onChange={(e) => setSectionForm({ ...sectionForm, prefix: e.target.value.toUpperCase() })} />
              <p className={forms.helpText}>New requirements in this section get the next ID with this prefix, e.g. LN-13. Existing IDs never change.</p>
            </div>
            {!sectionForm.id && (
              <div className={forms.field}>
                <label className={forms.label} htmlFor="sec-parent">Inside</label>
                <select id="sec-parent" className={forms.input} value={sectionForm.parentId ?? ''} onChange={(e) => setSectionForm({ ...sectionForm, parentId: e.target.value ? Number(e.target.value) : null })}>
                  <option value="">Top level</option>
                  {sections.filter((s) => !s.parentId).map((s) => (
                    <option key={s.id} value={s.id}>{s.number} {s.title}</option>
                  ))}
                </select>
              </div>
            )}
            {formError && <div className={tree.fieldError} role="alert">{formError}</div>}
            <div className={tree.actionsRow}>
              <button type="submit" className={forms.button} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
              <button type="button" className={forms.buttonSecondary} onClick={() => setSectionForm(null)}>Cancel</button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={historyRows !== undefined} onClose={() => setHistoryRows(undefined)} size="lg" title="SRS history">
        <HistoryList rows={historyRows} />
      </Modal>
    </AppShell>
  );
}

// One requirement: ID, text, priority, coverage. Click the ID for details.
function RequirementBlock({ block, canEdit, selected, openComments, sections, onSelect, onChange, onMoveTo, tools }) {
  const r = block.requirement;
  const cov = coverageLabel(r.coverage);
  const rows = Math.min(8, Math.ceil((r.text.length || 1) / 90) + 1);
  return (
    <div className={`${styles.block} ${styles.reqBlock} ${selected ? styles.selected : ''}`}>
      <button type="button" className={styles.reqId} onClick={onSelect} aria-label={`${r.code}: show details`} aria-pressed={selected}>
        {r.code}
      </button>
      <div className={styles.reqMain}>
        {canEdit ? (
          <>
            <label className={styles.srOnly} htmlFor={`req-${r.id}`}>{r.code} text</label>
            <textarea id={`req-${r.id}`} className={styles.reqText} rows={rows} value={r.text} maxLength={5000} onChange={(e) => onChange({ text: e.target.value })} onFocus={onSelect} />
          </>
        ) : (
          <p className={styles.reqTextRead} onClick={onSelect}>{r.text}</p>
        )}
        <div className={styles.reqMeta}>
          {canEdit ? (
            <>
              <label htmlFor={`req-p-${r.id}`} className={styles.srOnly}>{r.code} priority</label>
              <select id={`req-p-${r.id}`} value={r.priority} onChange={(e) => onChange({ priority: e.target.value })}>
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>
                ))}
              </select>
            </>
          ) : (
            <span>{PRIORITY_LABEL[r.priority]}</span>
          )}
          <span className={`${styles.coverage} ${tree[cov.tone] || ''}`}>{cov.text}</span>
          {openComments > 0 && (
            <span className={tree.warn}>
              <MessageSquare size={13} aria-hidden="true" /> {openComments} open
            </span>
          )}
          {canEdit && (
            <>
              <label htmlFor={`req-m-${r.id}`} className={styles.srOnly}>Move {r.code} to section</label>
              <select id={`req-m-${r.id}`} className={styles.moveSelect} value="" onChange={(e) => e.target.value && onMoveTo(Number(e.target.value))}>
                <option value="">Move to…</option>
                {sections.filter((s) => s.id !== block.sectionId).map((s) => (
                  <option key={s.id} value={s.id}>{s.number} {s.title}</option>
                ))}
              </select>
            </>
          )}
        </div>
      </div>
      {tools}
    </div>
  );
}

// End of a section: type "/" for the menu, or type text and press Enter.
function AddLine({ sectionId, sectionNumber, onSlash, onText }) {
  const [value, setValue] = useState('');
  return (
    <div className={styles.addLine}>
      <label className={styles.srOnly} htmlFor={`add-${sectionId}`}>Add to section {sectionNumber}</label>
      <input
        id={`add-${sectionId}`}
        value={value}
        placeholder="Type / to add a requirement, text, table or subsection - or type text and press Enter"
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === '/' && !value) {
            e.preventDefault();
            onSlash();
          } else if (e.key === 'Enter' && value.trim()) {
            e.preventDefault();
            onText(value.trim());
            setValue('');
          }
        }}
      />
    </div>
  );
}
