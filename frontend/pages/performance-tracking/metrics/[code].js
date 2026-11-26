import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import AppShell from '../../../components/AppShell';
import LoadingState from '../../../components/ui/LoadingState';
import Button from '../../../components/ui/Button';
import styles from '../../../styles/weeklyFigures.module.css';
import mp from '../../../styles/metricPage.module.css';
import { apiDownload, apiFetch } from '../../../lib/api';
import { redirectToSignIn } from '../../../lib/session';
import { useToast } from '../../../lib/toast';
import { formatDateTimeEAT } from '../../../lib/formatDate';
import { cellText, dmy, evidenceGroups, visibleItems, weekLabel } from '../../../lib/weeklyFigures';
import { bandRows, capturedText, parseBands } from '../../../lib/metricPage';
import { metricTags } from '../../../lib/metricTags';

const ROLE_TEXT = { developer: 'Developer', designer: 'Designer', devops: 'DevOps' };

// Metric pages (CC-009 Part B, 26-11-2026): one page per Weekly figures
// code - definition, how it is measured, score bands (PM/Admin edit,
// audited), Automated/Manual, data captured vs missing, and the evidence
// for one week with an Excel export. Behind switch "metric_pages"; the
// backend refuses anyone the switch doesn't include (403).
export default function MetricPage() {
  const router = useRouter();
  const { showToast } = useToast();
  const { code, week, projectId, person } = router.query;
  const [access, setAccess] = useState(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const params = useCallback(
    (extra = {}) => {
      const q = new URLSearchParams();
      if (week) q.set('week', String(week));
      if (projectId) q.set('projectId', String(projectId));
      for (const [k, v] of Object.entries(extra)) q.set(k, String(v));
      const s = q.toString();
      return s ? `?${s}` : '';
    },
    [week, projectId],
  );

  useEffect(() => {
    if (!router.isReady) return;
    if (!localStorage.getItem('user')) {
      redirectToSignIn(router);
      return;
    }
    apiFetch('/performance-tracking/metric-pages/me')
      .then(setAccess)
      .catch((err) => setError(err.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router.isReady]);

  const load = useCallback(() => {
    if (!access?.canOpen || !code) return;
    setError('');
    apiFetch(`/performance-tracking/metric-pages/${encodeURIComponent(String(code))}${params()}`)
      .then(setData)
      .catch((err) => setError(err.message));
  }, [access, code, params]);

  useEffect(() => {
    setData(null);
    load();
  }, [load]);

  const pick = (changes) => {
    const query = { ...router.query, ...changes };
    for (const k of Object.keys(query)) if (!query[k]) delete query[k];
    router.push({ query }, undefined, { shallow: true });
  };

  const exportExcel = async () => {
    const ev = data?.evidence;
    if (!ev?.project) return;
    setBusy(true);
    try {
      await apiDownload(
        `/performance-tracking/metric-pages/${data.metric}/export${params({ week: ev.week.monday, projectId: ev.project.id })}`,
        `metric-${data.metric}-${dmy(ev.week.monday)}.xlsx`,
      );
      showToast('Evidence exported - the export has been recorded', 'success');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const backHref = { pathname: '/performance-tracking/weekly-figures', query: Object.fromEntries(Object.entries({ week, projectId }).filter(([, v]) => v)) };

  return (
    <AppShell>
      <div className={styles.wrap}>
        <Link href={backHref} className={styles.back}>
          Back to Weekly figures
        </Link>
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        {access && !access.canOpen && (
          <div className={styles.panel}>
            <p className={styles.notice}>Metric pages are not switched on for your role.</p>
          </div>
        )}
        {access?.canOpen && !data && !error && <LoadingState />}
        {data && (
          <>
            <div className={styles.header}>
              <div>
                <h1 className={styles.title}>
                  {data.metric} {data.info.label}
                </h1>
                <p className={styles.subtitle}>{data.text.definition}</p>
                <p className={styles.subtitle}>
                  {metricTags(data.text).map((t) => (
                    <span key={t} className={styles.tag}>
                      {t}
                    </span>
                  ))}
                </p>
                {data.text.toGetValue && (
                  <p className={styles.subtitle}>
                    <strong>To get a value:</strong> {data.text.toGetValue}
                  </p>
                )}
              </div>
            </div>

            <section className={styles.panel} aria-labelledby="mp-how">
              <h2 id="mp-how" className={styles.panelHead}>
                How it is measured
              </h2>
              <ul className={mp.list}>
                {data.text.measured.map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ul>
            </section>

            <BandsPanel data={data} onSaved={(bands) => setData((d) => ({ ...d, bands }))} />

            <section className={styles.panel} aria-labelledby="mp-captured">
              <h2 id="mp-captured" className={styles.panelHead}>
                Data captured vs missing
              </h2>
              {data.captured ? (
                <>
                  <p className={styles.panelNote}>
                    {data.evidence.project.name}, since tracking started on {formatDateTimeEAT(data.captured.since)} EAT.
                  </p>
                  <ul className={mp.list}>
                    {data.captured.items.map((i) => (
                      <li key={i.key} className={i.count === 0 ? mp.missing : undefined}>
                        {capturedText(i)}
                      </li>
                    ))}
                    {data.text.missing.map((m, i) => (
                      <li key={`m${i}`} className={mp.missing}>
                        Not captured: {m}
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className={styles.notice}>{data.evidenceNote || 'No tracked project.'}</p>
              )}
            </section>

            {data.evidence && <Evidence data={data} pick={pick} busy={busy} exportExcel={exportExcel} person={person ? Number(person) : null} />}
          </>
        )}
      </div>
    </AppShell>
  );
}

function BandsPanel({ data, onSaved }) {
  const { showToast } = useToast();
  const b = data.bands;
  const [editing, setEditing] = useState(false);
  const [inputs, setInputs] = useState([]);
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);
  const start = () => {
    setInputs(b.values.map((v) => (v === null ? '' : String(v))));
    setProblem('');
    setEditing(true);
  };
  const save = async (e) => {
    e.preventDefault();
    const parsed = parseBands(inputs);
    if (parsed.error) {
      setProblem(parsed.error);
      return;
    }
    setSaving(true);
    try {
      const saved = await apiFetch(`/performance-tracking/metric-pages/${data.metric}/bands`, { method: 'PATCH', body: JSON.stringify({ bands: parsed.bands }) });
      onSaved(saved);
      setEditing(false);
      showToast('Bands saved - the change has been recorded', 'success');
    } catch (err) {
      setProblem(err.message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <section className={styles.panel} aria-labelledby="mp-bands">
      <h2 id="mp-bands" className={styles.panelHead}>
        Score bands (0-5)
      </h2>
      {!b.banded ? (
        <p className={styles.notice}>{b.notScoredReason}</p>
      ) : (
        <>
          <p className={styles.panelNote}>
            {b.higherIsBetter ? 'Higher is better.' : 'Lower is better.'} Scores appear on the Scorecard only, after the Baseline; Weekly figures never shows scores.
            {b.notScoredReason ? ` ${b.notScoredReason}` : ''}
            {b.updatedAt ? ` Last changed ${formatDateTimeEAT(b.updatedAt)} EAT by ${b.updatedBy}.` : ' Not changed yet - same as the shared list.'}
          </p>
          {!editing ? (
            <>
              <table className={mp.bands}>
                <caption className="sr-only">
                  Score bands for {data.metric}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Score</th>
                    <th scope="col">Value</th>
                  </tr>
                </thead>
                <tbody>
                  {bandRows(b.values, data.info.unit, b.higherIsBetter).map((r) => (
                    <tr key={r.score}>
                      <th scope="row">{r.score}</th>
                      <td>{r.text}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {b.canEdit && (
                <p className={styles.panelNote}>
                  <button type="button" className={mp.linkButton} onClick={start}>
                    Edit bands
                  </button>
                </p>
              )}
            </>
          ) : (
            <form className={mp.form} onSubmit={save}>
              <p className={mp.formNote}>
                {b.higherIsBetter ? 'At or above' : 'At or below'} each value gives that score. Leave score 1 empty for &quot;anything else scores 1&quot; (no 0 band). Changing bands changes the scores shown on the Scorecard, including past nights.
              </p>
              <div className={mp.inputs}>
                {[5, 4, 3, 2, 1].map((score, i) => (
                  <label key={score} className={styles.field}>
                    Score {score}
                    <input
                      className={mp.input}
                      inputMode="decimal"
                      value={inputs[i] ?? ''}
                      onChange={(e) => setInputs((xs) => xs.map((x, j) => (j === i ? e.target.value : x)))}
                      aria-describedby={problem ? 'mp-band-problem' : undefined}
                    />
                  </label>
                ))}
              </div>
              {problem && (
                <p id="mp-band-problem" className={styles.error} role="alert">
                  {problem}
                </p>
              )}
              <div className={mp.actions}>
                <Button type="submit" loading={saving}>
                  Save bands
                </Button>
                <Button type="button" variant="secondary" onClick={() => setEditing(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          )}
        </>
      )}
    </section>
  );
}

function EvidenceList({ items, label }) {
  const [expanded, setExpanded] = useState(false);
  const { shown, collapsible, total } = visibleItems(items, expanded);
  return (
    <>
      <ul>
        {shown.map((t, i) => (
          <li key={i}>{t}</li>
        ))}
      </ul>
      {collapsible && (
        <button type="button" className={styles.showAll} aria-expanded={expanded} aria-label={`${expanded ? 'Show fewer' : `Show all ${total}`}: ${label}`} onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Show fewer' : `Show all (${total})`}
        </button>
      )}
    </>
  );
}

function Evidence({ data, pick, busy, exportExcel, person }) {
  const ev = data.evidence;
  // CC-014: ?person= (from the Scorecard panel) shows that person only.
  const people = person ? ev.people.filter((p) => p.userId === person) : ev.people;
  const min = data.metric === 'C6' ? ev.c6MinSample ?? 4 : ev.minSample;
  return (
    <section className={styles.panel} aria-labelledby="mp-evidence">
      <h2 id="mp-evidence" className={styles.panelHead}>
        Evidence
      </h2>
      <div className={`${styles.filters} ${mp.filters}`}>
        <label className={styles.field}>
          Week
          <select className={styles.select} value={ev.week.monday} onChange={(e) => pick({ week: e.target.value })}>
            {ev.choices.weeks.map((w) => (
              <option key={w} value={w}>
                {weekLabel(w)}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          Project
          <select className={styles.select} value={ev.project?.id ?? ''} onChange={(e) => pick({ projectId: e.target.value })} disabled={ev.choices.projects.length === 0}>
            {ev.choices.projects.length === 0 && <option value="">No tracked project</option>}
            {ev.choices.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        {ev.project && (
          <div className={styles.exportCell}>
            <Button variant="secondary" onClick={exportExcel} loading={busy}>
              Export to Excel
            </Button>
          </div>
        )}
      </div>
      {person && ev.project && (
        <p className={styles.panelNote}>
          Showing one person only.{' '}
          <button type="button" className={styles.showAll} onClick={() => pick({ person: '' })}>
            Show everyone
          </button>
        </p>
      )}
      {!ev.project ? (
        <p className={styles.notice}>You are not a member of any project with Performance Tracking switched on.</p>
      ) : people.length === 0 ? (
        <p className={styles.empty}>{person ? 'No figures for this person in this week and project. Try another week or project.' : 'No figures for this week.'}</p>
      ) : (
        <ul className={styles.metricList}>
          {people.map((p) => {
            const groups = evidenceGroups(data.metric, p.details, ev.taskTitles);
            return (
              <li key={p.userId} className={styles.metric}>
                <div className={styles.metricHead}>
                  <h3 className={styles.metricName}>
                    {p.name} <span className={styles.role}>{ROLE_TEXT[p.role] || p.role}</span>
                  </h3>
                  <span className={styles.metricValue}>{cellText(p.cell, data.info.unit, min)}</span>
                </div>
                {p.cell.state === 'na' && data.text.toGetValue && <p className={styles.toGet}>To get a value: {data.text.toGetValue}</p>}
                {groups.length > 0 ? (
                  <dl className={styles.evidence}>
                    {groups.map((g) => (
                      <div key={g.label}>
                        <dt>{g.label}</dt>
                        <dd>
                          <EvidenceList items={g.items} label={`${p.name} ${g.label}`} />
                        </dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <p className={styles.noEvidence}>{p.cell.state === 'off' ? 'C6 is not switched on for this project.' : 'Nothing counted this week.'}</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
