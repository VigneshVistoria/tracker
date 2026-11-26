import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import AppShell from '../../components/AppShell';
import LoadingState from '../../components/ui/LoadingState';
import styles from '../../styles/issues.module.css';
import { apiFetch } from '../../lib/api';
import { useToast } from '../../lib/toast';
import { useConfirm } from '../../lib/confirm';
import { redirectToSignIn } from '../../lib/session';
import { formatDate, formatDateTime } from '../../lib/formatDate';

// Matches PERFORMANCE_TRACKING_SETTINGS_ROLES (backend/src/performance-
// tracking/performance-tracking.ts).
const EDIT_ROLES = ['admin', 'program_manager'];

const RUN_STATUS_LABEL = { running: 'Running', done: 'Done', failed: 'Failed', skipped: 'Skipped (another run was going)' };

const PHASE_LABEL = { off: 'Off', baseline: 'Baseline (no scores yet)', scoring: 'Scoring' };
const CLOCK_LABEL = {
  dependency_overdue_or_blocker: 'When a dependency goes overdue or a blocker flag is set (default)',
  blocker_flag: 'Only when a blocker flag is set',
  dependency_created: 'When the dependency ticket is filed',
};
const NC_LABEL = {
  side_by_side: 'Keep the Non-Compliance report next to the scorecard (default)',
  scorecard_only: 'Scorecard only',
};
const SOURCE_LABEL = {
  owned_dependency: 'A dependency ticket the person owns',
  marked_request: 'An item marked as a request to the person',
};
const ROLE_LABEL = { admin: 'Admin', program_manager: 'Program Manager', executive: 'Executive', qa: 'QA', developer: 'Developer' };

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const NUMBER_FIELDS = [
  ['baselineDays', 'Baseline length after switch-on (days)', 'Scores show "Baseline" until this many days after a project is first switched on.'],
  ['earlyWarningWorkingDays', 'D3 early warning: risk raised at least (working days) before the Due date', ''],
  ['dateMovesFlagCount', 'D4: count tasks whose committed date moved at least (times)', ''],
  ['statusFreshWorkingDays', 'C5: an in-progress task is fresh if updated within (working days)', ''],
  ['chasesPerTasks', 'O3: report chases per (tasks due)', ''],
  ['reopenWindowDays', 'Q3: a reopen counts within (days) of the Pass', ''],
  ['chaseCooldownHours', 'Chase: one per task per person within (hours)', ''],
  ['progressNoteMin', 'Progress note: at least (characters)', ''],
  ['responseTargetWorkingHours', 'C1: a request answered within (working hours) is on time', 'Counted in the person\'s own working hours (Work Calendars).'],
  ['escapeWindowDays', 'Q4: a production defect counts if found within (days) of its release', ''],
  ['escapedPerTasks', 'Q4: report escaped defects per (tasks released)', ''],
  ['techReviewsPerMonth', 'Q5: technical reviews per person per month', 'More than this are refused.'],
  ['weeklyReportMinLength', 'C3: weekly report "Done" and "Plan" at least (characters)', ''],
  ['handoverFieldMin', 'C4: every handover field (and a rejection reason) at least (characters)', ''],
  ['escalationsPerRounds', 'O4: report avoidable escalations per (QA rounds)', ''],
  ['releaseWindowDays', 'P1/P2: window (days of release dates)', 'Releases are few, so P1 and P2 look back further than the other measures.'],
  ['releaseMinSample', 'P1/P2: minimum releases before a score', 'Below this, P1 and P2 show "Not enough data".'],
  ['securityWindowDays', 'P3/P4: window (days)', 'Security findings are few, so P3 and P4 look back further than the other measures.'],
  ['clientWindowDays', 'L4/L5: window (days)', 'UAT results and release responses are few, so L4 and L5 look back further than the other measures.'],
  ['clientMinSample', 'L4/L5: minimum UAT tasks / release responses before a score', 'Below this, L4 and L5 show "Not enough data".'],
  ['securityMinSample', 'P3: minimum verified fixes before a score', 'Below this, P3 shows "Not enough data". P4 (SLA breaches) is shown from one finding due.'],
];

// Performance Tracking settings (B1, 2026-10-30) - Admin and Program
// Manager (backend: PerformanceTrackingController). The per-project switch
// and every rule still waiting for the Technical Director, each with its
// default. Saving is audited (before and after).
export default function PerformanceTrackingSettingsPage() {
  const router = useRouter();
  const { showToast } = useToast();
  const confirmAction = useConfirm();
  const [page, setPage] = useState(null);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');
  const [runs, setRuns] = useState([]);
  const [isAdmin, setIsAdmin] = useState(false);
  // "Show own performance metrics to team members" (2026-11-11) - Admin only.
  const [ownMetrics, setOwnMetrics] = useState(null);
  // CC-009 Part B: switch "metric_pages" - Admin and Program Manager.
  const [metricPages, setMetricPages] = useState(null);
  // CC-012: switch "score_preview" - Admin and Program Manager.
  const [scorePreview, setScorePreview] = useState(null);

  const loadRuns = () =>
    apiFetch('/performance-tracking/runs')
      .then(setRuns)
      .catch(() => setRuns([]));
  const load = () =>
    apiFetch('/performance-tracking/settings')
      .then((p) => {
        setPage(p);
        setForm(JSON.parse(JSON.stringify(p.settings)));
        loadRuns();
      })
      .catch((err) => setError(err.message));

  useEffect(() => {
    const stored = localStorage.getItem('user');
    if (!stored) {
      redirectToSignIn(router);
      return;
    }
    const role = JSON.parse(stored).role;
    if (!EDIT_ROLES.includes(role)) {
      router.replace('/dashboard');
      return;
    }
    setIsAdmin(role === 'admin');
    load();
    apiFetch('/performance-tracking/metric-pages/switch')
      .then(setMetricPages)
      .catch(() => setMetricPages(null));
    apiFetch('/performance-tracking/scorecard/preview-switch')
      .then(setScorePreview)
      .catch(() => setScorePreview(null));
    if (role === 'admin') {
      apiFetch('/own-metrics-visibility')
        .then(setOwnMetrics)
        .catch(() => setOwnMetrics(null));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  const toggle = async (project) => {
    const enabled = !project.performanceTrackingEnabled;
    const ok = await confirmAction(
      enabled
        ? {
            title: `Switch Performance Tracking on for ${project.name}?`,
            message: `${project.performanceTrackingSince ? 'Tracking resumes - the Baseline is not restarted.' : 'This starts the Baseline.'} From now on in ${project.name}: the assignee's Due date is a commitment that needs approval to change; risk/blocker flags, Chase and progress notes appear; new dependency tickets need a needed-by date; new tasks need a type, and Features need a requirement ID and client impact before QA.`,
            confirmLabel: 'Switch on',
          }
        : {
            title: `Switch Performance Tracking off for ${project.name}?`,
            message: 'The tracking cards disappear and nothing new is collected. History is kept, and the go-live date stays if you switch it on again.',
            confirmLabel: 'Switch off',
          },
    );
    if (!ok) return;
    setBusy(`p${project.id}`);
    setError('');
    try {
      await apiFetch(`/performance-tracking/projects/${project.id}`, { method: 'PATCH', body: JSON.stringify({ enabled }) });
      showToast(`Performance Tracking is ${enabled ? 'on' : 'off'} for ${project.name}`, 'success');
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  };

  // Admin only (backend checks too) - for testing; the nightly run is at
  // 02:00 East Africa Time for the day that just ended.
  const recalculate = async () => {
    setBusy('recalc');
    setError('');
    try {
      const res = await apiFetch('/performance-tracking/recalculate', { method: 'POST', body: JSON.stringify({}) });
      if (res.status === 'done') {
        showToast(`Recalculated ${formatDate(res.snapshotDate)}: ${res.projects} ${res.projects === 1 ? 'project' : 'projects'}, ${res.rowsWritten} rows`, 'success');
      } else {
        setError(res.status === 'skipped' ? 'Another run is still going - try again in a minute.' : `The run failed: ${res.error || 'unknown error'}`);
      }
      await loadRuns();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  };

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const setBand = (key, i, value) => setForm((f) => ({ ...f, [key]: f[key].map((b, j) => (j === i ? value : b)) }));
  const toggleIn = (key, value) =>
    setForm((f) => ({ ...f, [key]: f[key].includes(value) ? f[key].filter((v) => v !== value) : [...f[key], value] }));

  const save = async (e) => {
    e.preventDefault();
    const body = { ...form };
    for (const [key] of NUMBER_FIELDS) {
      const [min, max] = page.limits[key];
      const n = Number(body[key]);
      if (!Number.isInteger(n) || n < min || n > max) {
        setError(`${NUMBER_FIELDS.find(([k]) => k === key)[1]} must be a whole number from ${min} to ${max}.`);
        return;
      }
      body[key] = n;
    }
    body.percentBands = body.percentBands.map(Number);
    body.breachBands = body.breachBands.map(Number);
    delete body.overrideRoles;
    body.techReviewCriteria = body.techReviewCriteria.map((c) => c.trim()).filter(Boolean);
    body.clientPriorityTiers = body.clientPriorityTiers.map((c) => c.trim()).filter(Boolean);
    body.satisfactionQuestions = body.satisfactionQuestions.map((c) => c.trim()).filter(Boolean);
    body.weeklyReportDeadlineDay = Number(body.weeklyReportDeadlineDay);
    body.securitySlaDays = Object.fromEntries(Object.entries(body.securitySlaDays).map(([k, v]) => [k, Number(v)]));
    if (body.securityRoles.length === 0) {
      setError('Pick at least one role that records and verifies security findings.');
      return;
    }
    body.escalationReasons = body.escalationReasons.filter((r) => r.label.trim()).map((r) => ({ ...(r.code ? { code: r.code } : {}), label: r.label.trim(), avoidable: !!r.avoidable }));
    if (body.requestSources.length === 0 || body.chaseRoles.length === 0) {
      setError('Pick at least one request source and at least one role that can chase.');
      return;
    }
    setBusy('save');
    setError('');
    try {
      await apiFetch('/performance-tracking/settings', { method: 'PATCH', body: JSON.stringify(body) });
      showToast('Performance Tracking settings saved', 'success');
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  };

  const fieldset = { border: 0, padding: 0, margin: '0 0 var(--ds-space-4)' };
  const inline = { display: 'flex', gap: 'var(--ds-space-2)', alignItems: 'center' };

  return (
    <AppShell>
      <div className={styles.pageHeader}>
        <div>
          <h1 className={styles.pageTitle}>Performance Tracking Settings</h1>
          <p className={styles.pageSubtitle}>
            Switch tracking on per project, and set the rules the scorecard uses. Rules marked &quot;default&quot; are waiting for the
            Technical Director&apos;s review - change them here at any time; every save is recorded. C6 meeting attendance has its own page:{' '}
            <Link href="/admin/meeting-attendance">Meeting Attendance</Link>.
          </p>
        </div>
      </div>

      {error && <div className={styles.error} role="alert">{error}</div>}
      {!page && !error && <LoadingState />}

      {page && form && (
        <>
          <div className={styles.card} style={{ marginBottom: 'var(--space-4)' }}>
            <h2 className={styles.cardTitle}>Projects</h2>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Project</th>
                    <th>Tracking</th>
                    <th>Go-live date</th>
                    <th>Baseline ends</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {page.projects.length === 0 && (
                    <tr>
                      <td colSpan={5} className={styles.empty}>No projects yet.</td>
                    </tr>
                  )}
                  {page.projects.map((p) => (
                    <tr key={p.id}>
                      <td>{p.name}</td>
                      <td>{PHASE_LABEL[p.phase]}</td>
                      <td>{p.performanceTrackingSince ? formatDate(p.performanceTrackingSince) : '-'}</td>
                      <td>{p.baselineEndsAt ? formatDate(p.baselineEndsAt) : '-'}</td>
                      <td>
                        <button
                          className={p.performanceTrackingEnabled ? styles.buttonSecondary : `${styles.button} ${styles.buttonAccent}`}
                          type="button"
                          disabled={busy !== null}
                          onClick={() => toggle(p)}
                          aria-label={`${p.performanceTrackingEnabled ? 'Switch off' : 'Switch on'} Performance Tracking for ${p.name}`}
                        >
                          {busy === `p${p.id}` ? 'Saving...' : p.performanceTrackingEnabled ? 'Switch off' : 'Switch on'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className={styles.card} style={{ marginBottom: 'var(--space-4)' }}>
            <h2 className={styles.cardTitle}>Nightly metrics</h2>
            <p className={styles.helpText} style={{ marginTop: 0 }}>
              Calculated every night at 02:00 East Africa Time for the day that just ended, only for projects with tracking on. Results show
              &quot;Baseline&quot; until {page.settings.baselineDays} days after a project&apos;s go-live date.
            </p>
            {isAdmin && (
              <div className={styles.actions} style={{ marginTop: 0 }}>
                <button className={styles.buttonSecondary} type="button" disabled={busy !== null} onClick={recalculate}>
                  {busy === 'recalc' ? 'Recalculating...' : 'Recalculate now'}
                </button>
              </div>
            )}
            {runs.length > 0 ? (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Started</th>
                      <th>Day</th>
                      <th>Type</th>
                      <th>Result</th>
                      <th>Projects</th>
                      <th>Rows</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runs.map((r) => (
                      <tr key={r.id}>
                        <td>{formatDateTime(r.startedAt)}</td>
                        <td>{formatDate(r.snapshotDate)}</td>
                        <td>{r.trigger === 'manual' ? 'Recalculate now' : 'Nightly'}</td>
                        <td title={r.error || undefined}>
                          {RUN_STATUS_LABEL[r.status] || r.status}
                          {r.status === 'failed' && r.error ? `: ${r.error}` : ''}
                        </td>
                        <td>{r.projects}</td>
                        <td>{r.rowsWritten}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className={styles.helpText}>No runs yet.</p>
            )}
          </div>

          {isAdmin && ownMetrics && (
            <form
              className={styles.card}
              style={{ marginBottom: 'var(--ds-space-4)' }}
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy('ownMetrics');
                setError('');
                try {
                  setOwnMetrics(await apiFetch('/own-metrics-visibility', { method: 'PATCH', body: JSON.stringify({ roles: ownMetrics.roles }) }));
                  showToast('Saved - team members may need to reload to see the change', 'success');
                } catch (err) {
                  setError(err.message);
                } finally {
                  setBusy(null);
                }
              }}
            >
              <h2 className={styles.cardTitle}>Show own performance metrics to team members</h2>
              <p className={styles.helpText} style={{ marginTop: 0 }}>
                Ticked roles see their <strong>own</strong> figures only (scorecard, performance metrics, KPI, performance dashboard, technical
                reviews). Unticked roles see none. Admin, Program Manager and Executive are not affected. Figures are recorded either way. Every
                save is recorded. Default: no role.
              </p>
              <fieldset style={{ border: 0, padding: 0, margin: '0 0 var(--ds-space-3)' }}>
                <legend className={styles.label}>Roles that see their own figures</legend>
                {ownMetrics.choices.map((r) => (
                  <label key={r} style={{ display: 'flex', gap: 'var(--ds-space-2)', alignItems: 'center' }}>
                    <input
                      type="checkbox"
                      checked={ownMetrics.roles.includes(r)}
                      onChange={() =>
                        setOwnMetrics((o) => ({ ...o, roles: o.roles.includes(r) ? o.roles.filter((x) => x !== r) : [...o.roles, r] }))
                      }
                    />
                    {{ developer: 'Developer', designer: 'Designer', devops: 'DevOps', qa: 'QA' }[r] || r}
                  </label>
                ))}
              </fieldset>
              <div className={styles.actions}>
                <button className={styles.button} type="submit" disabled={busy !== null}>
                  {busy === 'ownMetrics' ? 'Saving...' : 'Save'}
                </button>
              </div>
            </form>
          )}

          {metricPages && (
            <form
              className={styles.card}
              style={{ marginBottom: 'var(--ds-space-4)' }}
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy('metricPages');
                setError('');
                try {
                  setMetricPages(await apiFetch('/performance-tracking/metric-pages/switch', { method: 'PATCH', body: JSON.stringify({ roles: metricPages.roles }) }));
                  showToast('Saved - people may need to reload to see the change', 'success');
                } catch (err) {
                  setError(err.message);
                } finally {
                  setBusy(null);
                }
              }}
            >
              <h2 className={styles.cardTitle}>Metric pages (metric_pages)</h2>
              <p className={styles.helpText} style={{ marginTop: 0 }}>
                One page per Weekly figures code: definition, how it is measured, score bands (editable there, recorded), data captured, and
                the evidence with an Excel export. The codes in the Weekly figures legend become links. Evidence is for Program Managers only.
                Nothing ticked = off. Every save is recorded.
              </p>
              <fieldset style={{ border: 0, padding: 0, margin: '0 0 var(--ds-space-3)' }}>
                <legend className={styles.label}>Roles that can open the metric pages</legend>
                {metricPages.choices.map((r) => (
                  <label key={r} style={{ display: 'flex', gap: 'var(--ds-space-2)', alignItems: 'center' }}>
                    <input
                      type="checkbox"
                      checked={metricPages.roles.includes(r)}
                      onChange={() =>
                        setMetricPages((o) => ({ ...o, roles: o.roles.includes(r) ? o.roles.filter((x) => x !== r) : [...o.roles, r] }))
                      }
                    />
                    {{ program_manager: 'Program Manager', admin: 'Admin' }[r] || r}
                  </label>
                ))}
              </fieldset>
              <div className={styles.actions}>
                <button className={styles.button} type="submit" disabled={busy !== null}>
                  {busy === 'metricPages' ? 'Saving...' : 'Save'}
                </button>
              </div>
            </form>
          )}

          {scorePreview && (
            <form
              className={styles.card}
              style={{ marginBottom: 'var(--ds-space-4)' }}
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy('scorePreview');
                setError('');
                try {
                  setScorePreview(await apiFetch('/performance-tracking/scorecard/preview-switch', { method: 'PATCH', body: JSON.stringify({ roles: scorePreview.roles }) }));
                  showToast('Saved - people may need to reload to see the change', 'success');
                } catch (err) {
                  setError(err.message);
                } finally {
                  setBusy(null);
                }
              }}
            >
              <h2 className={styles.cardTitle}>Preview scores during the Baseline (score_preview)</h2>
              <p className={styles.helpText} style={{ marginTop: 0 }}>
                Adds a &quot;Preview scores&quot; toggle to the Scorecard while a project is in its Baseline: scores from the data so far with the
                current bands, labelled &quot;Preview – not official&quot;. Nothing is saved; the Baseline end date and the official scores do not
                change. Nothing ticked = off. Every preview and every save here is recorded.
              </p>
              <fieldset style={{ border: 0, padding: 0, margin: '0 0 var(--ds-space-3)' }}>
                <legend className={styles.label}>Roles that can preview scores</legend>
                {scorePreview.choices.map((r) => (
                  <label key={r} style={{ display: 'flex', gap: 'var(--ds-space-2)', alignItems: 'center' }}>
                    <input
                      type="checkbox"
                      checked={scorePreview.roles.includes(r)}
                      onChange={() =>
                        setScorePreview((o) => ({ ...o, roles: o.roles.includes(r) ? o.roles.filter((x) => x !== r) : [...o.roles, r] }))
                      }
                    />
                    {{ program_manager: 'Program Manager', admin: 'Admin' }[r] || r}
                  </label>
                ))}
              </fieldset>
              <div className={styles.actions}>
                <button className={styles.button} type="submit" disabled={busy !== null}>
                  {busy === 'scorePreview' ? 'Saving...' : 'Save'}
                </button>
              </div>
            </form>
          )}

          <form className={styles.card} onSubmit={save}>
            <h2 className={styles.cardTitle}>Rules</h2>
            <p className={styles.helpText} style={{ marginTop: 0 }}>
              {page.isDefault ? 'Nothing has been saved yet - all rules are at their defaults.' : `Last saved ${formatDate(page.updatedAt)}.`}
            </p>

            <fieldset style={fieldset}>
              <legend className={styles.label}>Q1 first-time QA acceptance</legend>
              <label style={inline}>
                <input type="checkbox" checked={form.notReadyDeclaredDependencyExempt} onChange={(e) => set('notReadyDeclaredDependencyExempt', e.target.checked)} />
                &quot;Not ready for testing&quot; does not count against the submitter when the cause is a dependency recorded on the task beforehand and
                owned by someone else (default: on)
              </label>
            </fieldset>

            <fieldset style={fieldset}>
              <legend className={styles.label}>Release Log data from GitHub</legend>
              <label style={inline}>
                <input type="checkbox" checked={!!form.countGithubReleases} onChange={(e) => set('countGithubReleases', e.target.checked)} />
                Count GitHub releases in scores (default: off). While off, releases GitHub recorded, the tasks it added to a release and a
                &quot;released by&quot; it filled in are left out of P1, P2, Q4 and L5. Entries a person makes in the Release Log always count.
              </label>
            </fieldset>

            <div className={styles.field} style={{ maxWidth: 560 }}>
              <label className={styles.label} htmlFor="ptClock">O1 blocker raise lag: the clock starts</label>
              <select id="ptClock" className={styles.input} value={form.blockerLagClockStart} onChange={(e) => set('blockerLagClockStart', e.target.value)}>
                {page.choices.blockerLagClockStart.map((v) => (
                  <option key={v} value={v}>{CLOCK_LABEL[v] || v}</option>
                ))}
              </select>
            </div>

            <p className={styles.helpText}>
              Since 26-11-2026 every scored metric has its own bands (0-5), set on its metric page and copied from the two lists below on
              that day. The lists below now only apply to a metric that has no bands of its own.
            </p>
            <fieldset style={fieldset}>
              <legend className={styles.label}>Score bands for percent metrics (score 5, 4, 3, 2 at or above; below the last = 1). Default 95 / 85 / 70 / 50</legend>
              <div style={inline}>
                {form.percentBands.map((b, i) => (
                  <input
                    key={i}
                    className={styles.input}
                    style={{ width: '6rem' }}
                    type="number"
                    min={0}
                    max={100}
                    value={b}
                    onChange={(e) => setBand('percentBands', i, e.target.value)}
                    aria-label={`Percent needed for score ${5 - i}`}
                  />
                ))}
              </div>
            </fieldset>

            <fieldset style={fieldset}>
              <legend className={styles.label}>Score bands for breach counts (score 5, 4, 3, 2 at or below; more than the last = 1). Default 0 / 1 / 2 / 3</legend>
              <div style={inline}>
                {form.breachBands.map((b, i) => (
                  <input
                    key={i}
                    className={styles.input}
                    style={{ width: '6rem' }}
                    type="number"
                    min={0}
                    value={b}
                    onChange={(e) => setBand('breachBands', i, e.target.value)}
                    aria-label={`Most breaches allowed for score ${5 - i}`}
                  />
                ))}
              </div>
            </fieldset>

            <div className={styles.field} style={{ maxWidth: 560 }}>
              <label className={styles.label} htmlFor="ptNc">Non-Compliance report</label>
              <select id="ptNc" className={styles.input} value={form.nonComplianceDisplay} onChange={(e) => set('nonComplianceDisplay', e.target.value)}>
                {page.choices.nonComplianceDisplay.map((v) => (
                  <option key={v} value={v}>{NC_LABEL[v] || v}</option>
                ))}
              </select>
            </div>

            <fieldset style={fieldset}>
              <legend className={styles.label}>C1 response time: a &quot;request&quot; to a person is (default: both)</legend>
              {page.choices.requestSources.map((v) => (
                <label key={v} style={inline}>
                  <input type="checkbox" checked={form.requestSources.includes(v)} onChange={() => toggleIn('requestSources', v)} />
                  {SOURCE_LABEL[v] || v}
                </label>
              ))}
            </fieldset>

            <fieldset style={fieldset}>
              <legend className={styles.label}>Who can Chase a task&apos;s assignee (never the assignee; default: all of these)</legend>
              {page.choices.chaseRoles.map((v) => (
                <label key={v} style={inline}>
                  <input type="checkbox" checked={form.chaseRoles.includes(v)} onChange={() => toggleIn('chaseRoles', v)} />
                  {ROLE_LABEL[v] || v}
                </label>
              ))}
            </fieldset>

            <fieldset style={fieldset}>
              <legend className={styles.label}>P3/P4: who records security findings and verifies fixes (never the owner)</legend>
              {page.choices.securityRoles.map((v) => (
                <label key={v} style={inline}>
                  <input type="checkbox" checked={form.securityRoles.includes(v)} onChange={() => toggleIn('securityRoles', v)} />
                  {ROLE_LABEL[v] || v}
                </label>
              ))}
            </fieldset>

            <fieldset style={fieldset}>
              <legend className={styles.label}>P4: security fix SLA, working days after the day a finding was found (1-60)</legend>
              <div style={{ ...inline, flexWrap: 'wrap' }}>
                {['critical', 'high', 'medium', 'low'].map((s) => (
                  <label key={s} style={inline}>
                    {s[0].toUpperCase() + s.slice(1)}
                    <input
                      className={styles.input}
                      style={{ width: '5rem' }}
                      type="number"
                      min={1}
                      max={60}
                      value={form.securitySlaDays[s]}
                      onChange={(e) => set('securitySlaDays', { ...form.securitySlaDays, [s]: e.target.value })}
                    />
                  </label>
                ))}
              </div>
            </fieldset>

            <fieldset style={fieldset}>
              <legend className={styles.label}>Who can override a score (named people; Admin, Executive or Program Manager accounts)</legend>
              {page.choices.overrideUsers.map((u) => (
                <label key={u.id} style={inline}>
                  <input type="checkbox" checked={form.overrideUserIds.includes(u.id)} onChange={() => toggleIn('overrideUserIds', u.id)} />
                  {u.name} ({ROLE_LABEL[u.role] || u.role})
                </label>
              ))}
              {form.overrideUserIds.length === 0 && <p className={styles.helpText}>Nobody can override scores.</p>}
            </fieldset>

            <fieldset style={fieldset}>
              <legend className={styles.label}>O4: reasons QA picks on &quot;Escalate to PM&quot; (past escalations keep the reason and flag they had)</legend>
              {form.escalationReasons.map((r, i) => (
                <div key={r.code || `new${i}`} style={{ ...inline, marginBottom: 'var(--space-1)' }}>
                  <input
                    aria-label={`Escalation reason ${i + 1}`}
                    className={styles.input}
                    style={{ width: '22rem' }}
                    maxLength={80}
                    value={r.label}
                    onChange={(e) => set('escalationReasons', form.escalationReasons.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
                  />
                  <label style={inline}>
                    <input type="checkbox" checked={!!r.avoidable} onChange={() => set('escalationReasons', form.escalationReasons.map((x, j) => (j === i ? { ...x, avoidable: !x.avoidable } : x)))} />
                    Avoidable
                  </label>
                  <button className={styles.buttonSecondary} type="button" onClick={() => set('escalationReasons', form.escalationReasons.filter((_, j) => j !== i))} disabled={form.escalationReasons.length <= 1}>
                    Remove
                  </button>
                </div>
              ))}
              <button className={styles.buttonSecondary} type="button" onClick={() => set('escalationReasons', [...form.escalationReasons, { label: '', avoidable: false }])} disabled={form.escalationReasons.length >= 20}>
                Add reason
              </button>
            </fieldset>

            <fieldset style={fieldset}>
              <legend className={styles.label}>C3: weekly status report deadline (team time zone; the first submission time counts)</legend>
              <div style={{ ...inline, flexWrap: 'wrap' }}>
                <label className={styles.label} htmlFor="ptWeeklyDay">Day</label>
                <select id="ptWeeklyDay" className={styles.input} style={{ width: '9rem' }} value={form.weeklyReportDeadlineDay} onChange={(e) => set('weeklyReportDeadlineDay', e.target.value)}>
                  {DAY_NAMES.map((d, i) => (
                    <option key={d} value={i}>{d}</option>
                  ))}
                </select>
                <label className={styles.label} htmlFor="ptWeeklyTime">Time</label>
                <input id="ptWeeklyTime" type="time" className={styles.input} style={{ width: '8rem' }} value={form.weeklyReportDeadlineTime} onChange={(e) => set('weeklyReportDeadlineTime', e.target.value)} />
              </div>
            </fieldset>

            <fieldset style={fieldset}>
              <legend className={styles.label}>Q5: technical reviewers (Technical Director, architect; Admin, Executive or Program Manager accounts)</legend>
              {page.choices.overrideUsers.map((u) => (
                <label key={u.id} style={inline}>
                  <input type="checkbox" checked={form.techReviewerUserIds.includes(u.id)} onChange={() => toggleIn('techReviewerUserIds', u.id)} />
                  {u.name} ({ROLE_LABEL[u.role] || u.role})
                </label>
              ))}
              {form.techReviewerUserIds.length === 0 && <p className={styles.helpText}>Nobody can write technical reviews.</p>}
              <label className={styles.label} htmlFor="ptRubric" style={{ marginTop: 'var(--space-2)' }}>
                Rubric, one item per line (each scored 1-5; existing reviews keep the rubric they were scored on)
              </label>
              <textarea
                id="ptRubric"
                className={styles.textarea}
                rows={5}
                value={form.techReviewCriteria.join('\n')}
                onChange={(e) => set('techReviewCriteria', e.target.value.split('\n'))}
              />
            </fieldset>

            <fieldset style={fieldset}>
              <legend className={styles.label}>L3-L5: client measures (recorded by the Program Manager)</legend>
              <label className={styles.label} htmlFor="ptTiers">
                L3: client priority tiers, most urgent first, one per line (a task&apos;s tier is its position - rename freely, but keep as many tiers as tasks use)
              </label>
              <textarea id="ptTiers" className={styles.textarea} rows={4} value={form.clientPriorityTiers.join('\n')} onChange={(e) => set('clientPriorityTiers', e.target.value.split('\n'))} />
              <label className={styles.label} htmlFor="ptQuestions" style={{ marginTop: 'var(--space-2)' }}>
                L5: satisfaction questions after a release, one per line (each answered 1-5; saved responses keep the questions they answered)
              </label>
              <textarea id="ptQuestions" className={styles.textarea} rows={3} value={form.satisfactionQuestions.join('\n')} onChange={(e) => set('satisfactionQuestions', e.target.value.split('\n'))} />
            </fieldset>

            <fieldset style={fieldset}>
              <legend className={styles.label}>
                Default working calendar (anyone without their own - edit people on <Link href="/admin/work-calendars">Work Calendars</Link>)
              </legend>
              <div style={{ ...inline, flexWrap: 'wrap' }}>
                <label className={styles.label} htmlFor="ptCalZone">Time zone</label>
                <input id="ptCalZone" className={styles.input} style={{ width: '14rem' }} value={form.calendarTimeZone} onChange={(e) => set('calendarTimeZone', e.target.value)} />
                <label className={styles.label} htmlFor="ptCalStart">From</label>
                <input id="ptCalStart" className={styles.input} type="time" value={form.calendarWorkStart} onChange={(e) => set('calendarWorkStart', e.target.value)} />
                <label className={styles.label} htmlFor="ptCalEnd">to</label>
                <input id="ptCalEnd" className={styles.input} type="time" value={form.calendarWorkEnd} onChange={(e) => set('calendarWorkEnd', e.target.value)} />
              </div>
              <div style={{ ...inline, flexWrap: 'wrap', marginTop: 'var(--ds-space-2)' }}>
                <span className={styles.label}>Days off:</span>
                {DAY_NAMES.map((name, d) => (
                  <label key={d} style={inline}>
                    <input type="checkbox" checked={form.calendarWeekendDays.includes(d)} onChange={() => toggleIn('calendarWeekendDays', d)} />
                    {name}
                  </label>
                ))}
              </div>
            </fieldset>

            {NUMBER_FIELDS.map(([key, label, help]) => (
              <div key={key} className={styles.field} style={{ maxWidth: 560 }}>
                <label className={styles.label} htmlFor={`pt-${key}`}>{label}</label>
                <input
                  id={`pt-${key}`}
                  className={styles.input}
                  style={{ width: '8rem' }}
                  type="number"
                  min={page.limits[key][0]}
                  max={page.limits[key][1]}
                  value={form[key]}
                  onChange={(e) => set(key, e.target.value)}
                  aria-describedby={help ? `pt-${key}-help` : undefined}
                />
                {help && <p id={`pt-${key}-help`} className={styles.helpText}>{help}</p>}
              </div>
            ))}

            <div className={styles.actions}>
              <button className={`${styles.button} ${styles.buttonAccent}`} type="submit" disabled={busy !== null}>
                {busy === 'save' ? 'Saving...' : 'Save'}
              </button>
            </div>
          </form>
        </>
      )}
    </AppShell>
  );
}
