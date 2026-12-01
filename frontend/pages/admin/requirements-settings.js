import { useEffect, useState } from 'react';
import { useRouter } from 'next/router';
import AppShell, { resetRequirementsMe } from '../../components/AppShell';
import LoadingState from '../../components/ui/LoadingState';
import styles from '../../styles/issues.module.css';
import { apiFetch } from '../../lib/api';
import { useToast } from '../../lib/toast';
import { useConfirm } from '../../lib/confirm';
import { redirectToSignIn } from '../../lib/session';
import { resetCanImport } from '../../components/requirements/RequirementsTabs';

// Requirements traceability switch "requirements_tree" (2026-11-25) - Admin
// and Program Manager (backend: REQUIREMENTS_SETTINGS_ROLES, audited).
// Default OFF: no Requirements link, and every Requirements page and API
// answers "not found". On: Admin, PM and Executive see every project's SRS;
// QA only the projects they are on.
const EDIT_ROLES = ['admin', 'program_manager'];

export default function RequirementsSettingsPage() {
  const router = useRouter();
  const { showToast } = useToast();
  const confirmAction = useConfirm();
  const [saved, setSaved] = useState(null);
  const [on, setOn] = useState(false);
  // Work-item import switch (2026-12-01): Program Manager imports Excel.
  const [savedImport, setSavedImport] = useState(false);
  const [importOn, setImportOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const stored = localStorage.getItem('user');
    if (!stored) {
      redirectToSignIn(router);
      return;
    }
    if (!EDIT_ROLES.includes(JSON.parse(stored).role)) {
      router.replace('/dashboard');
      return;
    }
    apiFetch('/requirements/settings')
      .then((body) => {
        setSaved(body.requirementsTree);
        setOn(body.requirementsTree);
        setSavedImport(!!body.requirementsImport);
        setImportOn(!!body.requirementsImport);
      })
      .catch((err) => setError(err.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  const save = async () => {
    const treeChanged = on !== saved;
    const ok = await confirmAction(!treeChanged ? {
      title: importOn ? 'Switch work-item import on?' : 'Switch work-item import off?',
      message: importOn
        ? 'Program Managers, Admins and Business Analysts get an Import tab under Requirements (a BA only for the projects they are on): upload an Excel work-item tree, preview it, then import epics, stories, decisions and real Tracker tasks. Everyone else cannot import.'
        : 'The Import tab disappears. Nothing that was imported is removed.',
      confirmLabel: importOn ? 'Switch on' : 'Switch off',
    } : {
      title: on ? 'Switch Requirements on?' : 'Switch Requirements off?',
      message: on
        ? 'Admin, Program Manager and Executive will see Requirements for every project; QA and BA for the projects they are on. BA, PM and Admin edit stories; QA, PM and Admin record Pass/Fail. The BA role can be given to users.'
        : 'The Requirements link and pages disappear for everyone, and BA users have nothing to use. Nothing is deleted; switching it back on shows everything as it was.',
      confirmLabel: on ? 'Switch on' : 'Switch off',
    });
    if (!ok) return;
    setBusy(true);
    setError('');
    try {
      const body = await apiFetch('/requirements/settings', { method: 'PUT', body: JSON.stringify({ requirementsTree: on, requirementsImport: importOn }) });
      setSaved(body.requirementsTree);
      setOn(body.requirementsTree);
      setSavedImport(!!body.requirementsImport);
      setImportOn(!!body.requirementsImport);
      resetRequirementsMe();
      resetCanImport();
      showToast(treeChanged ? `Requirements switched ${body.requirementsTree ? 'on' : 'off'}` : `Work-item import switched ${body.requirementsImport ? 'on' : 'off'}`, 'success');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell>
      <div className={styles.pageHeader}>
        <div>
          <h1 className={styles.pageTitle}>Requirements</h1>
          <p className={styles.pageSubtitle}>
            The SRS traceability tree: SRS → Epic → User story → Acceptance criteria → linked tickets, with progress from criteria passed. Off by default.
            The menu link appears on the next page you open.
          </p>
        </div>
      </div>

      {error && <div className={styles.error} role="alert">{error}</div>}
      {saved === null && !error && <LoadingState />}

      {saved !== null && (
        <div className={styles.card}>
          <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className={styles.cardTitle}>Requirements (requirements_tree)</legend>
            <label className={styles.checkboxRow}>
              <input type="radio" name="requirements-tree" checked={!on} onChange={() => setOn(false)} disabled={busy} />
              Off - nobody sees Requirements
            </label>
            <label className={styles.checkboxRow}>
              <input type="radio" name="requirements-tree" checked={on} onChange={() => setOn(true)} disabled={busy} />
              On - Admin, Program Manager, Executive, and QA and BA on their projects
            </label>
          </fieldset>
          <fieldset style={{ border: 0, padding: 0, margin: 'var(--space-4) 0 0' }}>
            <legend className={styles.cardTitle}>Work-item import from Excel (requirementsImport)</legend>
            <label className={styles.checkboxRow}>
              <input type="radio" name="requirements-import" checked={!importOn} onChange={() => setImportOn(false)} disabled={busy} />
              Off - nobody can import
            </label>
            <label className={styles.checkboxRow}>
              <input type="radio" name="requirements-import" checked={importOn} onChange={() => setImportOn(true)} disabled={busy} />
              On - Program Managers, Admins and BAs can import (needs Requirements on)
            </label>
          </fieldset>
          <div style={{ marginTop: 'var(--space-4)' }}>
            <button type="button" className={`${styles.button} ${styles.buttonAccent}`} disabled={(on === saved && importOn === savedImport) || busy} onClick={save}>
              {busy ? 'Saving...' : 'Save'}
            </button>
          </div>
        </div>
      )}
      {saved !== null && <StoryViewSettings />}
      {saved !== null && (
        <ProjectSwitchSettings
          endpoint="/dev-next-step/settings"
          title="Your next step for developers (dev_next_step)"
          help="On these projects the developer a task is assigned to sees &quot;Your next step&quot; at the top of the task page, with the steps to production. Display only."
          saved="Your next step saved"
        />
      )}
    </AppShell>
  );
}

// [CC-022] dev_story_view: per project, developers see the user stories
// behind their own tasks (task page "What to build", My stories). Read-only
// for them. Needs Requirements on. Audited.
function StoryViewSettings() {
  return (
    <ProjectSwitchSettings
      endpoint="/requirements/story-view/settings"
      title="Story view for developers (dev_story_view)"
      help="Developers on these projects see, read-only, the user story behind each of their tasks: a &quot;What to build&quot; card on the task page and &quot;My stories&quot; on My work. They never get the Requirements area, edits or Pass/Fail."
      saved="Story view for developers saved"
    />
  );
}

// A per-project switch (Admin / PM, audited by the backend).
function ProjectSwitchSettings({ endpoint, title, help, saved }) {
  const { showToast } = useToast();
  const [data, setData] = useState(null);
  const [chosen, setChosen] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    apiFetch(endpoint)
      .then((d) => {
        setData(d);
        setChosen(d.projectIds);
      })
      .catch((err) => setError(err.message));
  }, [endpoint]);
  const toggle = (id) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  const changed = data && (chosen.length !== data.projectIds.length || chosen.some((id) => !data.projectIds.includes(id)));
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const d = await apiFetch(endpoint, { method: 'PUT', body: JSON.stringify({ projectIds: chosen }) });
      setData(d);
      setChosen(d.projectIds);
      showToast(saved, 'success');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={styles.card} style={{ marginTop: 'var(--space-4)' }}>
      {error && <div className={styles.error} role="alert">{error}</div>}
      {data && (
        <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className={styles.cardTitle}>{title}</legend>
          <p className={styles.helpText} style={{ marginTop: 0 }}>
            {help}
          </p>
          {data.projects.map((p) => (
            <label key={p.id} className={styles.checkboxRow}>
              <input type="checkbox" checked={chosen.includes(p.id)} onChange={() => toggle(p.id)} disabled={busy} />
              {p.name}
            </label>
          ))}
          <div style={{ marginTop: 'var(--space-4)' }}>
            <button type="button" className={`${styles.button} ${styles.buttonAccent}`} disabled={!changed || busy} onClick={save}>
              {busy ? 'Saving...' : 'Save'}
            </button>
          </div>
        </fieldset>
      )}
    </div>
  );
}
