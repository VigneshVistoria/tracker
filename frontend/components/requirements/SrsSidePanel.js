import { useEffect, useState } from 'react';
import Link from 'next/link';
import { apiFetch } from '../../lib/api';
import { formatDateTimeEAT } from '../../lib/formatDate';
import { STORY_STATUS_LABEL } from '../../lib/requirementsTree';
import { PRIORITY_LABEL, coverageLabel, defaultEpicFor, describeHistory, storyTitleFrom, threadsFor, wordDiff } from '../../lib/srsEditor';
import styles from '../../styles/srsEditor.module.css';
import tree from '../../styles/requirements.module.css';
import forms from '../../styles/issues.module.css';

function Diff({ before, after }) {
  if (before == null && after == null) return null;
  if (before == null) return <p className={styles.diff}><ins>{after}</ins></p>;
  if (after == null) return <p className={styles.diff}><del>{before}</del></p>;
  return (
    <p className={styles.diff}>
      {wordDiff(before, after).map((p, i) => (p.type === 'same' ? <span key={i}>{p.text}</span> : p.type === 'add' ? <ins key={i}>{p.text}</ins> : <del key={i}>{p.text}</del>))}
    </p>
  );
}

// Newest first. Additions underlined, removals struck through.
export function HistoryList({ rows }) {
  if (!rows) return <p className={tree.muted}>Loading history…</p>;
  if (!rows.length) return <p className={tree.muted}>No changes yet.</p>;
  return (
    <ol className={styles.history}>
      {rows.map((h) => {
        const d = describeHistory(h);
        return (
          <li key={h.id}>
            <div className={styles.historyHead}>
              <b>{d.title}</b>
              <span className={tree.muted}>
                {h.user} · {formatDateTimeEAT(h.createdAt)}
              </span>
            </div>
            {d.detail && <p className={styles.historyDetail}>{d.detail}</p>}
            {d.priority && <p className={styles.historyDetail}>Priority: {d.priority}</p>}
            <Diff before={d.before} after={d.after} />
          </li>
        );
      })}
    </ol>
  );
}

function Comments({ srsId, comments, target, canComment, onChanged, title }) {
  const [body, setBody] = useState('');
  const [replyTo, setReplyTo] = useState(null);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const threads = threadsFor(comments, target);

  const send = async (payload, done) => {
    setBusy(true);
    setError('');
    try {
      await apiFetch(`/requirements/srs/${srsId}/comments`, { method: 'POST', body: JSON.stringify(payload) });
      done();
      await onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const act = async (fn) => {
    setError('');
    try {
      await fn();
      await onChanged();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <section className={styles.panelSection} aria-label={title}>
      <h3 className={styles.panelHeading}>
        {title} {threads.some((t) => !t.resolved) && <span className={tree.warn}>· {threads.filter((t) => !t.resolved).length} open</span>}
      </h3>
      {!threads.length && <p className={tree.muted}>No comments.</p>}
      <ul className={styles.comments}>
        {threads.map((t) => (
          <li key={t.id} className={t.resolved ? styles.resolved : ''}>
            <p className={styles.commentBody}>{t.body}</p>
            <span className={tree.note}>
              {t.author} · {formatDateTimeEAT(t.createdAt)}
              {t.resolved && ` · Resolved by ${t.resolvedBy || 'someone'}`}
            </span>
            {t.replies.map((r) => (
              <div key={r.id} className={styles.reply}>
                <p className={styles.commentBody}>{r.body}</p>
                <span className={tree.note}>
                  {r.author} · {formatDateTimeEAT(r.createdAt)}
                  {r.canDelete && (
                    <button type="button" className={tree.inlineLink} onClick={() => act(() => apiFetch(`/requirements/comments/${r.id}`, { method: 'DELETE' }))}>
                      Delete
                    </button>
                  )}
                </span>
              </div>
            ))}
            <span className={tree.note}>
              {canComment && !t.resolved && (
                <button type="button" className={tree.inlineLink} style={{ marginLeft: 0 }} onClick={() => setReplyTo(replyTo === t.id ? null : t.id)}>
                  Reply
                </button>
              )}
              {canComment && (
                <button type="button" className={tree.inlineLink} onClick={() => act(() => apiFetch(`/requirements/comments/${t.id}/resolved`, { method: 'PUT', body: JSON.stringify({ resolved: !t.resolved }) }))}>
                  {t.resolved ? 'Reopen' : 'Resolve'}
                </button>
              )}
              {t.canDelete && (
                <button type="button" className={tree.inlineLink} onClick={() => act(() => apiFetch(`/requirements/comments/${t.id}`, { method: 'DELETE' }))}>
                  Delete
                </button>
              )}
            </span>
            {replyTo === t.id && (
              <form
                className={styles.commentForm}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (reply.trim()) send({ body: reply, parentId: t.id }, () => { setReply(''); setReplyTo(null); });
                }}
              >
                <label className={styles.srOnly} htmlFor={`reply-${t.id}`}>Reply</label>
                <textarea id={`reply-${t.id}`} className={forms.textarea} rows={2} value={reply} maxLength={5000} onChange={(e) => setReply(e.target.value)} />
                <button type="submit" className={forms.buttonSecondary} disabled={busy || !reply.trim()}>Reply</button>
              </form>
            )}
          </li>
        ))}
      </ul>
      {canComment && (
        <form
          className={styles.commentForm}
          onSubmit={(e) => {
            e.preventDefault();
            if (body.trim()) send({ body, ...target }, () => setBody(''));
          }}
        >
          <label className={styles.srOnly} htmlFor={`comment-${target.requirementId ?? target.sectionId ?? 'srs'}`}>Add a comment</label>
          <textarea
            id={`comment-${target.requirementId ?? target.sectionId ?? 'srs'}`}
            className={forms.textarea}
            rows={2}
            placeholder="Add a review comment"
            value={body}
            maxLength={5000}
            onChange={(e) => setBody(e.target.value)}
          />
          <button type="submit" className={forms.buttonSecondary} disabled={busy || !body.trim()}>Comment</button>
        </form>
      )}
      {error && <div className={tree.fieldError} role="alert">{error}</div>}
    </section>
  );
}

function CreateStory({ requirement, section, epics, onCreated }) {
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!epics.length) return <p className={tree.muted}>Add an epic in the Tree view first, then create stories here.</p>;
  if (!form) {
    return (
      <button
        type="button"
        className={forms.buttonSecondary}
        onClick={() => {
          setError('');
          setForm({ epicId: defaultEpicFor(epics, section?.number)?.id ?? epics[0].id, title: storyTitleFrom(requirement.text), asA: '', iWant: '', soThat: '' });
        }}
      >
        Create story from this requirement
      </button>
    );
  }
  const submit = async (e) => {
    e.preventDefault();
    if (!form.title.trim()) return setError('Give the story a title.');
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch(`/requirements/epics/${form.epicId}/stories`, {
        method: 'POST',
        body: JSON.stringify({ title: form.title.trim(), asA: form.asA, iWant: form.iWant, soThat: form.soThat, requirementIds: [requirement.id] }),
      });
      setForm(null);
      await onCreated(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const field = (key, label, rows) => (
    <div className={forms.field}>
      <label className={forms.label} htmlFor={`cs-${key}`}>{label}</label>
      {rows ? (
        <textarea id={`cs-${key}`} className={forms.textarea} rows={rows} value={form[key]} maxLength={5000} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
      ) : (
        <input id={`cs-${key}`} className={forms.input} value={form[key]} maxLength={255} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
      )}
    </div>
  );
  return (
    <form onSubmit={submit} className={styles.createStory} aria-label={`New story for ${requirement.code}`}>
      <div className={forms.field}>
        <label className={forms.label} htmlFor="cs-epic">Epic</label>
        <select id="cs-epic" className={forms.input} value={form.epicId} onChange={(e) => setForm({ ...form, epicId: Number(e.target.value) })}>
          {epics.map((ep) => (
            <option key={ep.id} value={ep.id}>
              {ep.code} {ep.name}
            </option>
          ))}
        </select>
      </div>
      {field('title', 'Story title')}
      {field('asA', 'As a (optional)', 1)}
      {field('iWant', 'I want (optional)', 2)}
      {field('soThat', 'So that (optional)', 2)}
      <p className={forms.helpText}>The story starts as Draft, traced to {requirement.code}.</p>
      {error && <div className={tree.fieldError} role="alert">{error}</div>}
      <div className={tree.actionsRow}>
        <button type="submit" className={forms.button} disabled={busy}>{busy ? 'Creating…' : 'Create story'}</button>
        <button type="button" className={forms.buttonSecondary} onClick={() => setForm(null)}>Cancel</button>
      </div>
    </form>
  );
}

// Right-hand panel: the selected requirement (details, coverage, stories,
// "Create story from this requirement", comments, history), or the selected
// section's / whole SRS's comments.
export default function SrsSidePanel({ srsId, data, selected, onChanged, onStoryCreated, onClose }) {
  const [history, setHistory] = useState(null);
  const block = selected?.type === 'requirement' ? data.blocks.find((b) => b.kind === 'requirement' && b.requirement.id === selected.id) : null;
  const requirement = block?.requirement;
  const section = selected?.type === 'section' ? data.sections.find((s) => s.id === selected.id) : block ? data.sections.find((s) => s.id === block.sectionId) : null;

  useEffect(() => {
    if (!requirement) return undefined;
    let live = true;
    setHistory(null);
    apiFetch(`/requirements/srs/${srsId}/history?type=requirement&entityId=${requirement.id}`)
      .then((rows) => live && setHistory(rows))
      .catch(() => live && setHistory([]));
    return () => {
      live = false;
    };
  }, [srsId, requirement?.id, requirement?.version]); // eslint-disable-line react-hooks/exhaustive-deps

  if (requirement) {
    const cov = coverageLabel(requirement.coverage);
    return (
      <aside className={styles.panel} aria-label={`Requirement ${requirement.code}`}>
        <div className={styles.panelTop}>
          <h2 className={styles.panelTitle}>{requirement.code}</h2>
          <button type="button" className={tree.textButton} onClick={onClose}>Close</button>
        </div>
        <p className={styles.panelText}>{requirement.text}</p>
        <p className={tree.note}>
          Priority {PRIORITY_LABEL[requirement.priority]} · Section {section ? `${section.number} ${section.title}` : '—'}
        </p>
        <p className={`${styles.coverage} ${tree[cov.tone] || ''}`}>{cov.text}</p>

        <section className={styles.panelSection} aria-label="Stories">
          <h3 className={styles.panelHeading}>Stories ({requirement.stories.length})</h3>
          {!requirement.stories.length && <p className={tree.muted}>No story covers this requirement yet.</p>}
          <ul className={styles.storyList}>
            {requirement.stories.map((s) => (
              <li key={s.id}>
                <Link href={`/requirements/stories/${s.id}`}>{s.code}</Link> {s.title}
                <span className={tree.note}>
                  {STORY_STATUS_LABEL[s.status] || s.status} · {s.total ? `${s.passed}/${s.total} criteria passed` : 'no criteria yet'} · {s.tickets} ticket{s.tickets === 1 ? '' : 's'}
                </span>
              </li>
            ))}
          </ul>
          {data.permissions.canCreateStory && <CreateStory key={requirement.id} requirement={requirement} section={section} epics={data.epics} onCreated={onStoryCreated} />}
        </section>

        <Comments srsId={srsId} comments={data.comments} target={{ requirementId: requirement.id }} canComment={data.permissions.canComment} onChanged={onChanged} title="Comments" />

        <section className={styles.panelSection} aria-label="History">
          <h3 className={styles.panelHeading}>History</h3>
          <HistoryList rows={history} />
        </section>
      </aside>
    );
  }

  return (
    <aside className={styles.panel} aria-label={section ? `Section ${section.number}` : 'Whole SRS'}>
      <div className={styles.panelTop}>
        <h2 className={styles.panelTitle}>{section ? `${section.number} ${section.title}` : 'Whole SRS'}</h2>
        {section && <button type="button" className={tree.textButton} onClick={onClose}>Show whole SRS</button>}
      </div>
      {section ? (
        <p className={tree.note}>
          {section.coverage.covered} of {section.coverage.total} requirements have a story ({section.coverage.percent}%){section.prefix ? ` · new IDs ${section.prefix}-…` : ' · no ID prefix yet'}
        </p>
      ) : (
        <p className={tree.note}>Select a requirement to see its stories, comments and history.</p>
      )}
      <Comments
        srsId={srsId}
        comments={data.comments}
        target={section ? { sectionId: section.id } : {}}
        canComment={data.permissions.canComment}
        onChanged={onChanged}
        title={section ? 'Section comments' : 'General comments'}
      />
    </aside>
  );
}
