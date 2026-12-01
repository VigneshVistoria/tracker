import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import AppShell from '../../components/AppShell';
import LoadingState from '../../components/ui/LoadingState';
import RequirementsTabs from '../../components/requirements/RequirementsTabs';
import styles from '../../styles/requirements.module.css';
import forms from '../../styles/issues.module.css';
import { apiFetch, apiUpload } from '../../lib/api';
import { useToast } from '../../lib/toast';
import { useConfirm } from '../../lib/confirm';
import { redirectToSignIn } from '../../lib/session';
import { formatDateTimeEAT } from '../../lib/formatDate';
import { actionLabel, choicesPayload, countText, fileProblem, issueWhere, unresolvedNames } from '../../lib/srsImport';

// Requirements work-item import from Excel (2026-12-01). Program Manager,
// Admin and BA ([CC-021b]; a BA only their own projects), behind the
// "requirementsImport" switch (Requirements Settings).
// Choose the SRS (project), the Module and Phase the new Tracker tasks go
// into, upload the .xlsx, see the preview (a dry run: nothing is saved),
// pick people for names that did not match, then Import - all or nothing.
// A re-upload of the same file updates by ID; tasks already in Tracker are
// never changed, only linked.
function Pill({ action }) {
  const l = actionLabel(action);
  return <span className={`${styles.pill} ${l.tone ? styles[l.tone] : ''}`}>{l.text}</span>;
}

export default function RequirementsImportPage() {
  const router = useRouter();
  const { showToast } = useToast();
  const confirmAction = useConfirm();
  const [opts, setOpts] = useState(null);
  const [error, setError] = useState('');
  const [projectId, setProjectId] = useState('');
  const [srsId, setSrsId] = useState(''); // an SRS id, or 'new'
  const [newSrsName, setNewSrsName] = useState('');
  const [moduleId, setModuleId] = useState('');
  const [phaseId, setPhaseId] = useState('');
  const [file, setFile] = useState(null);
  const [choices, setChoices] = useState({});
  const [preview, setPreview] = useState(null);
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);

  useEffect(() => {
    if (!router.isReady) return;
    if (!localStorage.getItem('user')) {
      redirectToSignIn(router);
      return;
    }
    (async () => {
      try {
        const me = await apiFetch('/requirements/me');
        if (!me.canImport) {
          router.replace(me.canView ? '/requirements' : '/dashboard');
          return;
        }
        const o = await apiFetch('/requirements/import/options');
        setOpts(o);
        const first = o.srs.find((s) => !s.locked);
        if (first) {
          setProjectId(String(first.projectId));
          setSrsId(String(first.id));
        }
      } catch (err) {
        setError(err.message);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router.isReady]);

  const project = opts?.projects.find((p) => String(p.id) === projectId) || null;
  const projectSrs = useMemo(() => (opts && project ? opts.srs.filter((s) => s.projectId === project.id) : []), [opts, project]);
  const srs = projectSrs.find((s) => String(s.id) === srsId) || null;
  const modules = useMemo(() => (opts && project ? opts.modules.filter((m) => m.projectId === project.id) : []), [opts, project]);
  const phases = useMemo(() => (opts && moduleId ? opts.phases.filter((p) => String(p.moduleId) === moduleId) : []), [opts, moduleId]);

  // Anything changed after a preview: it must be run again before Import.
  const touch = () => {
    setStale(true);
    setDone(null);
  };
  const chooseProject = (v) => {
    setProjectId(v);
    const docs = opts.srs.filter((s) => String(s.projectId) === v && !s.locked);
    setSrsId(docs.length ? String(docs[0].id) : 'new');
    setModuleId('');
    setPhaseId('');
    touch();
  };
  const chooseSrs = (v) => {
    setSrsId(v);
    touch();
  };
  const chooseModule = (v) => {
    setModuleId(v);
    setPhaseId('');
    touch();
  };

  const form = () => {
    const fd = new FormData();
    fd.append('projectId', projectId);
    if (srsId === 'new') fd.append('newSrsName', newSrsName.trim());
    else fd.append('srsId', srsId);
    fd.append('moduleId', moduleId);
    fd.append('phaseId', phaseId);
    fd.append('assignees', choicesPayload(choices));
    fd.append('file', file);
    return fd;
  };

  const runPreview = async () => {
    const problem = fileProblem(file) || (!projectId || !srsId || !moduleId || !phaseId ? 'Choose the project, the SRS, the Module and the Phase.' : null);
    if (problem) return setError(problem);
    setBusy(true);
    setError('');
    setDone(null);
    try {
      const p = await apiUpload('/requirements/import/preview', form());
      setPreview(p);
      setStale(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const runImport = async () => {
    const c = preview.counts;
    const ok = await confirmAction({
      title: `Import into ${preview.srs.name} v${preview.srs.version}?`,
      message: `${preview.srs.isNew ? `A new SRS "${preview.srs.name}" (Draft, v1.0) is created for ${preview.srs.projectName}. ` : ''}${c.tasks.create} new Tracker task${c.tasks.create === 1 ? '' : 's'} will be created in ${preview.module.name} / ${preview.phase.name} and appear in each assignee's My work${
        preview.srs.trackingOn ? ' (Performance Tracking is on for this project - they count from today)' : ''
      }. Epics: ${countText(c.epics)}. Stories: ${countText(c.stories)}. Decisions: ${countText(c.decisions)}. Everything is saved together or not at all.`,
      confirmLabel: 'Import',
    });
    if (!ok) return;
    setBusy(true);
    setError('');
    try {
      const r = await apiUpload('/requirements/import', form());
      setDone(r);
      setPreview(null);
      showToast(`Imported: ${r.createdTaskIds.length} new task${r.createdTaskIds.length === 1 ? '' : 's'}`, 'success');
      setOpts(await apiFetch('/requirements/import/options'));
      setSrsId(String(r.srsId));
      setNewSrsName('');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const errors = preview?.issues.filter((i) => i.severity === 'error') || [];
  const warnings = preview?.issues.filter((i) => i.severity === 'warning') || [];
  const waiting = preview ? unresolvedNames(preview.unknownAssignees, choices) : [];
  const assigneeErrorsOnly = errors.length > 0 && errors.every((e) => e.field === 'Assignee') && waiting.length === 0;

  const storyBlock = (s) => (
    <li key={s.id} style={{ padding: 'var(--ds-space-2) 0' }}>
      <div>
        <Pill action={s.action} /> <b>{s.code}</b> {s.title} <span className={styles.muted}>· row {s.row} · {s.criteria} criteria{s.criteriaChanged ? ` (${s.criteriaChanged} changed)` : ''}</span>
        {s.requirementLinks > 0 && <span className={styles.muted}> · +{s.requirementLinks} requirement link{s.requirementLinks === 1 ? '' : 's'}</span>}
        {s.existingTaskLinks.length > 0 && <span className={styles.muted}> · links {s.existingTaskLinks.map((x) => `${x.trk} (${x.kind === 'qa' ? 'QA' : 'Dev'})`).join(', ')}</span>}
      </div>
      {(s.tasks.length > 0 || s.decisions.length > 0) && (
        <ul style={{ margin: 'var(--ds-space-1) 0 0', paddingLeft: 'var(--ds-space-6)' }}>
          {s.tasks.map((t) => (
            <li key={t.id} style={{ padding: '2px 0' }}>
              <Pill action={t.action} /> {t.kind === 'qa' ? 'QA' : 'Dev'} · {t.title}
              <span className={styles.muted}>
                {' '}
                · row {t.row}
                {t.trk ? ` · ${t.trk}` : ''} · {t.assignee || 'Unassigned'}
                {t.priority ? ` · ${t.priority}` : ''}
                {t.estimatedHours ? ` · ${t.estimatedHours} h` : ''}
              </span>
            </li>
          ))}
          {s.decisions.map((d) => (
            <li key={d.id} style={{ padding: '2px 0' }}>
              <Pill action={d.action} /> Decision{d.close ? ' (closed)' : ' (open - story Blocked)'} · {d.question}
            </li>
          ))}
        </ul>
      )}
    </li>
  );

  return (
    <AppShell>
      <div className={styles.headerRow}>
        <div className={styles.header}>
          <h1 className={styles.title}>Import work items</h1>
          <p className={styles.subtitle}>
            Upload the Excel work-item tree (sheet &quot;Tracker Import&quot;: Epic → User Story → Task, optional sheet &quot;Open Decisions&quot;). You see a preview first;
            nothing is saved until you press Import.
          </p>
        </div>
      </div>
      <RequirementsTabs srsId={srs ? srs.id : null} canLinkTickets />
      {error && (
        <div className={forms.error} role="alert">
          {error}
        </div>
      )}
      {!opts && !error && <LoadingState />}

      {opts && (
        <div className={`${styles.card} ${styles.panel}`}>
          <div className={styles.grid2}>
            <div>
              <div className={forms.field}>
                <label className={forms.label} htmlFor="imp-project">
                  Project
                </label>
                <select id="imp-project" className={forms.input} value={projectId} onChange={(e) => chooseProject(e.target.value)} disabled={busy}>
                  <option value="">Choose a project</option>
                  {opts.projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className={forms.field}>
                <label className={forms.label} htmlFor="imp-srs">
                  SRS
                </label>
                <select id="imp-srs" className={forms.input} value={srsId} onChange={(e) => chooseSrs(e.target.value)} disabled={busy || !project}>
                  {projectSrs.map((s) => (
                    <option key={s.id} value={s.id} disabled={s.locked}>
                      {s.name} v{s.version}
                      {s.locked ? ' (signed off - locked)' : ''}
                    </option>
                  ))}
                  <option value="new">New SRS for this project</option>
                </select>
                {srsId === 'new' && project && (
                  <>
                    <label className={forms.label} htmlFor="imp-srs-name" style={{ marginTop: 'var(--ds-space-2)' }}>
                      Name of the new SRS
                    </label>
                    <input
                      id="imp-srs-name"
                      className={forms.input}
                      value={newSrsName}
                      maxLength={255}
                      placeholder={`${project.name} work items`}
                      onChange={(e) => {
                        setNewSrsName(e.target.value);
                        touch();
                      }}
                      disabled={busy}
                    />
                    <p className={forms.helpText}>Created as Draft v1.0 when you import - not at preview.</p>
                  </>
                )}
                {srs?.lastImport && (
                  <p className={forms.helpText}>
                    Last import: {srs.lastImport.fileName} by {srs.lastImport.importedBy || 'unknown'}, {formatDateTimeEAT(srs.lastImport.importedAt)} EAT. A re-upload updates the same items by ID.
                  </p>
                )}
              </div>
              <div className={forms.field}>
                <label className={forms.label} htmlFor="imp-module">
                  Module for the new tasks
                </label>
                <select id="imp-module" className={forms.input} value={moduleId} onChange={(e) => chooseModule(e.target.value)} disabled={busy || !project}>
                  <option value="">Choose a module</option>
                  {modules.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className={forms.field}>
                <label className={forms.label} htmlFor="imp-phase">
                  Phase for the new tasks
                </label>
                <select
                  id="imp-phase"
                  className={forms.input}
                  value={phaseId}
                  onChange={(e) => {
                    setPhaseId(e.target.value);
                    touch();
                  }}
                  disabled={busy || !moduleId}
                >
                  <option value="">Choose a phase</option>
                  {phases.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className={forms.field}>
                <label className={forms.label} htmlFor="imp-file">
                  Excel file (.xlsx, at most 5 MB)
                </label>
                <input
                  id="imp-file"
                  type="file"
                  accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  className={forms.input}
                  disabled={busy}
                  onChange={(e) => {
                    setFile(e.target.files?.[0] || null);
                    setChoices({});
                    setPreview(null);
                    touch();
                  }}
                />
              </div>
            </div>
            <div className={styles.muted} style={{ fontSize: 'var(--ds-text-sm)' }}>
              <p style={{ marginTop: 0 }}>What happens:</p>
              <ul style={{ paddingLeft: 'var(--ds-space-5)', margin: 0 }}>
                <li>Level 1 → epic, Level 2 → user story (Draft) with one acceptance criterion per line.</li>
                <li>Level 3 → a real Tracker task in Development, in the Module and Phase above, linked to its story (Role QA → QA work, else Dev).</li>
                <li>Open Decisions → client items on the story; open ones show it as Blocked.</li>
                <li>Source Ref: requirement IDs (LN-01) and TRK numbers link what already exists - nothing is copied.</li>
                <li>Status and QA Result are not imported. Tasks already in Tracker are never changed.</li>
              </ul>
            </div>
          </div>
          <div className={styles.actionsRow}>
            <button type="button" className={forms.buttonSecondary} onClick={runPreview} disabled={busy}>
              {busy && !preview ? 'Checking...' : preview ? 'Preview again' : 'Preview'}
            </button>
            {preview && (
              <button type="button" className={forms.button} onClick={runImport} disabled={busy || stale || !preview.canImport}>
                {busy ? 'Working...' : 'Import'}
              </button>
            )}
            {preview && stale && <span className={styles.warn}>Something changed - run the preview again before importing.</span>}
          </div>
        </div>
      )}

      {done && (
        <div className={`${styles.card} ${styles.panel}`} role="status">
          <h2 className={styles.panelTitle}>Imported</h2>
          <p style={{ margin: 0 }}>
            Epics: {countText(done.counts.epics)} · Stories: {countText(done.counts.stories)} · Tasks: {countText(done.counts.tasks)} · Decisions: {countText(done.counts.decisions)}.{' '}
            <Link href={`/requirements?srs=${done.srsId}`}>Open the tree</Link>
          </p>
          {done.createdTaskIds.length > 0 && <p className={styles.muted}>New tasks: {done.createdTaskIds.map((id) => `TRK-${id}`).join(', ')}</p>}
        </div>
      )}

      {preview && (
        <>
          <div className={`${styles.card} ${styles.panel}`}>
            <h2 className={styles.panelTitle}>
              <span>
                Preview · {preview.fileName} → {preview.srs.projectName} · {preview.srs.name} v{preview.srs.version}
              </span>
              <span className={preview.canImport ? styles.ok : styles.late}>{preview.canImport ? 'Ready to import' : `${preview.counts.errors} error${preview.counts.errors === 1 ? '' : 's'} to fix`}</span>
            </h2>
            <dl className={styles.summary} style={{ padding: 0, margin: 0 }}>
              <div>
                <dt>
                  <span>Rows</span>
                </dt>
                <dd style={{ margin: 0 }}>
                  <b>{preview.counts.rows}</b>
                </dd>
              </div>
              <div>
                <dt>
                  <span>Epics</span>
                </dt>
                <dd style={{ margin: 0 }}>{countText(preview.counts.epics)}</dd>
              </div>
              <div>
                <dt>
                  <span>Stories</span>
                </dt>
                <dd style={{ margin: 0 }}>{countText(preview.counts.stories)}</dd>
              </div>
              <div>
                <dt>
                  <span>Tracker tasks</span>
                </dt>
                <dd style={{ margin: 0 }}>{countText(preview.counts.tasks)}</dd>
              </div>
              <div>
                <dt>
                  <span>Decisions</span>
                </dt>
                <dd style={{ margin: 0 }}>{countText(preview.counts.decisions)}</dd>
              </div>
            </dl>
            <p className={styles.muted} style={{ marginBottom: 0 }}>
              Criteria: {preview.counts.criteria.create} new, {preview.counts.criteria.update} changed · Requirement links: {preview.counts.requirementLinks} · Links to existing tasks:{' '}
              {preview.counts.existingTaskLinks} · Warnings: {preview.counts.warnings}
            </p>
          </div>

          {preview.unknownAssignees.length > 0 && (
            <div className={`${styles.card} ${styles.panel}`}>
              <h2 className={styles.panelTitle}>Who is this? ({preview.unknownAssignees.length})</h2>
              <p className={styles.muted} style={{ marginTop: 0 }}>
                These names in the Assignee column do not match exactly one Tracker user. Pick the right person (or leave the tasks unassigned), then run the preview again.
              </p>
              {preview.unknownAssignees.map((u) => (
                <div key={u.name} className={forms.field}>
                  <label className={forms.label} htmlFor={`who-${u.name}`}>
                    &quot;{u.name}&quot; <span className={styles.muted}>(rows {u.rows.join(', ')})</span>
                  </label>
                  <select
                    id={`who-${u.name}`}
                    className={forms.input}
                    value={choices[u.name] ?? ''}
                    onChange={(e) => {
                      setChoices((c) => ({ ...c, [u.name]: e.target.value }));
                      touch();
                    }}
                  >
                    <option value="">Choose a person</option>
                    {u.suggestions.length > 0 && (
                      <optgroup label="Suggested">
                        {u.suggestions.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} ({s.email}){s.onProject ? '' : ' - not on this project'}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    <optgroup label="Everyone">
                      {preview.people.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.email}){p.onProject ? '' : ' - not on this project'}
                        </option>
                      ))}
                    </optgroup>
                    <option value="0">Leave unassigned (Backlog)</option>
                  </select>
                </div>
              ))}
              {assigneeErrorsOnly && <p className={styles.warn}>Everyone is picked - run the preview again to check.</p>}
            </div>
          )}

          {errors.length > 0 && (
            <div className={`${styles.card} ${styles.panel}`}>
              <h2 className={`${styles.panelTitle} ${styles.late}`}>Errors ({errors.length}) - nothing can be imported until these are fixed</h2>
              <ul className={styles.plainList} style={{ margin: 0 }}>
                {errors.map((i, n) => (
                  <li key={n} style={{ padding: '2px 0', fontSize: 'var(--ds-text-sm)' }}>
                    <b>{issueWhere(i)}</b>: {i.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {warnings.length > 0 && (
            <details className={`${styles.card} ${styles.panel}`}>
              <summary className={styles.panelTitle} style={{ cursor: 'pointer' }}>
                Warnings ({warnings.length}) - the import can go ahead
              </summary>
              <ul className={styles.plainList} style={{ margin: 0 }}>
                {warnings.map((i, n) => (
                  <li key={n} style={{ padding: '2px 0', fontSize: 'var(--ds-text-sm)' }}>
                    <b>{issueWhere(i)}</b>: {i.message}
                  </li>
                ))}
              </ul>
            </details>
          )}

          <div className={`${styles.card} ${styles.panel}`}>
            <h2 className={styles.panelTitle}>Tree</h2>
            <ul className={styles.plainList} style={{ margin: 0 }}>
              {preview.tree.map((e) => (
                <li key={e.id} style={{ padding: 'var(--ds-space-2) 0', borderTop: '1px solid var(--ds-border)' }}>
                  <div>
                    <Pill action={e.action} /> <b>{e.code}</b> {e.name} <span className={styles.muted}>· row {e.row}{e.srsSection ? ` · ${e.srsSection}` : ''}</span>
                  </div>
                  <ul style={{ margin: 0, paddingLeft: 'var(--ds-space-6)' }}>{e.stories.map(storyBlock)}</ul>
                </li>
              ))}
              {preview.otherStories.length > 0 && (
                <li style={{ padding: 'var(--ds-space-2) 0', borderTop: '1px solid var(--ds-border)' }}>
                  <div className={styles.muted}>Stories under an epic from an earlier upload</div>
                  <ul style={{ margin: 0, paddingLeft: 'var(--ds-space-6)' }}>{preview.otherStories.map(storyBlock)}</ul>
                </li>
              )}
              {preview.otherTasks.length > 0 && (
                <li style={{ padding: 'var(--ds-space-2) 0', borderTop: '1px solid var(--ds-border)' }}>
                  <div className={styles.muted}>Tasks under a story from an earlier upload</div>
                  <ul style={{ margin: 0, paddingLeft: 'var(--ds-space-6)' }}>
                    {preview.otherTasks.map((t) => (
                      <li key={t.id}>
                        <Pill action={t.action} /> {t.parentId} · {t.title} <span className={styles.muted}>· row {t.row} · {t.assignee || 'Unassigned'}</span>
                      </li>
                    ))}
                  </ul>
                </li>
              )}
            </ul>
          </div>
        </>
      )}
    </AppShell>
  );
}
