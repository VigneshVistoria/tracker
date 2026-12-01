import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import AppShell from './AppShell';
import { DashboardHeader } from './dashboard/DashboardParts';
import LoadingState from './ui/LoadingState';
import MyStoriesLink from './requirements/MyStoriesLink';
import styles from '../styles/myWork.module.css';
import { apiFetch } from '../lib/api';
import { todayISO } from '../lib/developerTaskStats';
import { buildMyWork, needsDueDateCommit, statusInfo, fixReason, formatDmy } from '../lib/developerWorkGroups';
import { weeklyReportReminder } from '../lib/weeklyReportReminder';
import {
  workStatusFilterOptions, waitingDetailParts, countByWorkStatus, filterByWorkStatus, readWorkStatusFilter, saveWorkStatusFilter, sinceText, dueLabel,
} from '../lib/workStatus';

const WORK_STATUS_STORAGE_KEY = 'myWorkWorkStatusFilter';

// Developer home "My work" (NEW_UI only, 2026-11-17): one Working /
// Submitted toggle over one list. Grouping, labels, sorting and counts
// all live in lib/developerWorkGroups.js. Text only, no icons.

const TABS = [
  { key: 'working', label: 'Working', empty: 'Nothing to work on right now.' },
  { key: 'submitted', label: 'Submitted', empty: 'Nothing submitted.' },
];

const settled = (r, fallback) => (r.status === 'fulfilled' ? r.value : fallback);

export default function DeveloperMyWork({ user }) {
  const [data, setData] = useState(null);
  // Weekly report reminder: this week's page (GET /weekly-status). A failed
  // call just shows nothing.
  const [reportPage, setReportPage] = useState(null);
  useEffect(() => {
    let cancelled = false;
    apiFetch('/weekly-status')
      .then((p) => { if (!cancelled) setReportPage(p); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [user.id]);
  const reminder = weeklyReportReminder(reportPage);
  const [error, setError] = useState('');
  const [partial, setPartial] = useState([]);
  const [tab, setTab] = useState('working');
  // "mywork_work_status" switch: the Working list's Work status filter,
  // remembered per user in this browser.
  const [wsFilter, setWsFilter] = useState('all');
  useEffect(() => { setWsFilter(readWorkStatusFilter(WORK_STATUS_STORAGE_KEY, user.id)); }, [user.id]);
  const chooseWsFilter = (key) => {
    setWsFilter(key);
    saveWorkStatusFilter(WORK_STATUS_STORAGE_KEY, user.id, key);
  };
  const tabRefs = useRef({});
  const today = todayISO();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [tasks, ownedTickets, inboundTickets, workStatusRes] = await Promise.all([
          apiFetch('/tasks/mine'),
          apiFetch('/task-dependency-tickets/mine'),
          apiFetch('/task-dependency-tickets/created-by-me'),
          // Work status (switch "mywork_work_status"): { on: false } while
          // OFF. A failed call = the list as with the switch OFF.
          Promise.allSettled([apiFetch('/tasks/mine/work-status')]).then(([r]) => r),
        ]);
        const missing = [];
        if (workStatusRes.status !== 'fulfilled') missing.push('work status');
        const workStatus = workStatusRes.status === 'fulfilled' && workStatusRes.value?.on
          ? new Map(workStatusRes.value.items.map((i) => [i.taskId, i]))
          : null;

        // Performance Tracking is per project: ask once per project that
        // has a date waiting for this person's confirmation.
        const commitByProject = new Map();
        for (const t of tasks) {
          if (statusInfo(t.status) && needsDueDateCommit(t, user.id) && !commitByProject.has(t.projectId)) commitByProject.set(t.projectId, t.id);
        }
        const fixTasks = tasks.filter((t) => statusInfo(t.status)?.fix);
        // Blocker flags (Performance Tracking): one read per Working task.
        const workingTasks = tasks.filter((t) => statusInfo(t.status)?.group === 'working');

        const [activityRes, peer, handovers, tracking, reviews, flags] = await Promise.all([
          Promise.allSettled([apiFetch('/tasks/mine/assignee-activity')]).then(([r]) => r),
          Promise.allSettled([apiFetch('/tasks/peer-review-queue')]).then(([r]) => r),
          Promise.allSettled([apiFetch('/design-handovers/mine')]).then(([r]) => r),
          Promise.allSettled([...commitByProject.entries()].map(([projectId, taskId]) => apiFetch(`/tasks/${taskId}/due-date`).then((s) => [projectId, s.trackingOn]))),
          Promise.allSettled(fixTasks.map((t) => apiFetch(`/tasks/${t.id}/qa-reviews`).then((r) => [t, r]))),
          Promise.allSettled(workingTasks.map((t) => apiFetch(`/task-flags?taskId=${t.id}`).then((r) => [t.id, r]))),
        ]);
        if (peer.status !== 'fulfilled') missing.push('peer reviews to do');
        // Author names for "Review <author>'s work" - the queue has emails only.
        if (peer.status === 'fulfilled' && peer.value.length) {
          const named = await Promise.allSettled(peer.value.map((t) => apiFetch(`/tasks/${t.id}`)));
          peer.value = peer.value.map((t, i) => (named[i].status === 'fulfilled' ? { ...t, assigneeFullName: named[i].value.assigneeFullName } : t));
        }
        if (handovers.status !== 'fulfilled') missing.push('design handovers');
        if (activityRes.status !== 'fulfilled') missing.push('last activity');
        if (tracking.some((r) => r.status !== 'fulfilled')) missing.push('due dates to confirm');
        if (flags.some((r) => r.status !== 'fulfilled')) missing.push('blocker flags');
        const blockerFlags = new Map();
        for (const r of flags) {
          if (r.status === 'fulfilled' && r.value[1]?.trackingOn && r.value[1].blocker) blockerFlags.set(r.value[0], r.value[1].blocker);
        }

        const trackingProjects = new Set(tracking.filter((r) => r.status === 'fulfilled' && r.value[1]).map((r) => r.value[0]));
        const reasons = new Map();
        reviews.forEach((r, i) => {
          const task = fixTasks[i];
          reasons.set(task.id, r.status === 'fulfilled' ? fixReason(task, r.value[1]) : fixReason(task, []));
        });

        if (cancelled) return;
        setPartial(missing);
        setData({
          tasks,
          ownedTickets,
          inboundTickets,
          peerReviews: settled(peer, []),
          handovers: settled(handovers, []),
          trackingProjects,
          reasons,
          blockerFlags,
          workStatus,
          activity: activityRes.status === 'fulfilled' ? new Map(activityRes.value.map((a) => [a.taskId, a])) : null,
        });
      } catch (err) {
        if (!cancelled) setError(err.message);
      }
    })();
    return () => { cancelled = true; };
  }, [user.id]);

  const work = useMemo(() => (data ? buildMyWork({ ...data, userId: user.id, today }) : null), [data, user.id, today]);
  const wsOn = Boolean(data?.workStatus);
  const wsCounts = useMemo(() => (work && wsOn ? countByWorkStatus(work.working) : null), [work, wsOn]);
  const rows = work ? (tab === 'working' && wsOn ? filterByWorkStatus(work.working, wsFilter) : work[tab]) : [];

  const onKeyDown = (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const next = e.key === 'Home' ? 'working' : e.key === 'End' ? 'submitted' : tab === 'working' ? 'submitted' : 'working';
    setTab(next);
    tabRefs.current[next]?.focus();
  };

  return (
    <AppShell>
      <DashboardHeader user={user} summary="Here’s what’s on your plate right now." />

      <section className={styles.wrap} aria-labelledby="my-work-heading">
        <h2 id="my-work-heading" className={styles.heading}>My work</h2>
        {/* [CC-022] the user stories behind my tasks */}
        <MyStoriesLink style={{ marginBottom: 'var(--ds-space-3)' }} />

        {/* This week's weekly report, until it is submitted (2026-11-24). */}
        {reminder && (
          <p className={`${styles.reminder} ${reminder.overdue ? styles.reminderOverdue : ''}`}>
            {reminder.text} · <Link href="/weekly-status" className={styles.reminderLink}>Submit now</Link>
          </p>
        )}

        {error && <p className={styles.error} role="alert">{error}</p>}
        {!error && !work && <LoadingState label="Loading your work" />}

        {work && (
          <>
            <div className={styles.toggle} role="tablist" aria-label="My work" data-active={tab}>
              <span className={styles.thumb} aria-hidden="true" />
              {TABS.map((t) => (
                <button
                  key={t.key}
                  ref={(el) => { tabRefs.current[t.key] = el; }}
                  type="button"
                  role="tab"
                  id={`my-work-tab-${t.key}`}
                  aria-selected={tab === t.key}
                  aria-controls="my-work-panel"
                  tabIndex={tab === t.key ? 0 : -1}
                  className={styles.tab}
                  onClick={() => setTab(t.key)}
                  onKeyDown={onKeyDown}
                >
                  {t.label} ({work[t.key].length})
                </button>
              ))}
            </div>

            {partial.length > 0 && (
              <p className={styles.notice} role="status">
                Couldn’t load {partial.join(', ')} - reload to try again.
              </p>
            )}

            <div id="my-work-panel" role="tabpanel" aria-labelledby={`my-work-tab-${tab}`} className={styles.panel}>
              {tab === 'working' && wsCounts && (
                <div className={styles.wsFilter} role="group" aria-label="Work status">
                  <span className={styles.wsFilterLabel} aria-hidden="true">Work status</span>
                  {workStatusFilterOptions(wsCounts).map((o) => (
                    <button
                      key={o.key}
                      type="button"
                      className={styles.wsFilterButton}
                      aria-pressed={wsFilter === o.key}
                      onClick={() => chooseWsFilter(o.key)}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
              )}
              {rows.length === 0 ? (
                <p className={styles.empty}>
                  {tab === 'working' && wsOn && wsFilter !== 'all'
                    ? 'Nothing with this work status.'
                    : TABS.find((t) => t.key === tab).empty}
                </p>
              ) : (
                <ul className={styles.list}>
                  {rows.map((r) => (
                    <li key={r.key} className={styles.row}>
                      <div className={styles.main}>
                        <Link href={r.href} className={styles.title}>{r.title}</Link>
                        {tab === 'working' && r.workStatus && (() => {
                          const detail = waitingDetailParts(r.workStatus);
                          return (
                            <>
                              <p className={`${styles.workStatus} ${styles[`ws_${r.workStatus.kind}`] || ''}`} title={sinceText(r.workStatus) || undefined}>
                                {r.workStatus.label}
                                {!detail && sinceText(r.workStatus) && <span className="sr-only"> ({sinceText(r.workStatus)})</span>}
                              </p>
                              {/* [CC-008] the task being waited for */}
                              {detail && (
                                <p className={styles.workDetail}>
                                  {detail.text} · <span className={styles[`due_${detail.tone}`] || undefined}>{detail.due}</span>
                                  {detail.since && ` · ${detail.since}`}
                                </p>
                              )}
                            </>
                          );
                        })()}
                        <p className={styles.meta}>
                          <span>{r.ref}</span>
                          {work.multiProject && r.projectName && <span>{r.projectName}</span>}
                          {/* Two labels: the action first, e.g. "Confirm due date · Not started". */}
                          <span className={r.fix || r.blockedStatus ? styles.statusFix : styles.status}>
                            {r.confirmDueDate ? `Confirm due date · ${r.status}` : r.setDueDate ? `Set due date · ${r.status}` : r.status}
                          </span>
                          {r.showstopper && <span className={styles.showstopper}>Showstopper</span>}
                        </p>
                        {r.waiting && <p className={styles.waiting}>{r.waiting}</p>}
                        {r.doFirst?.map((d) => <p key={d} className={styles.waiting}>{d}</p>)}
                        {r.reason && <p className={styles.reason}>{r.reason}</p>}
                        {r.blocked.map((b) => <p key={b} className={styles.blocked}>{b}</p>)}
                      </div>
                      <div className={styles.date}>
                        {wsOn ? (
                          (() => {
                            // Switch ON: "Due ..." wording (lib/workStatus.js dueLabel).
                            const d = dueLabel(r, today);
                            return <span className={d.tone === 'late' ? styles.dateLate : d.tone === 'none' ? styles.noDate : undefined}>{d.text}</span>;
                          })()
                        ) : r.date ? (
                          <>
                            <span className={r.late > 0 ? styles.dateLate : undefined}>{formatDmy(r.date)}</span>
                            {r.late > 0 && <span className={styles.lateText}>{r.late} {r.late === 1 ? 'day' : 'days'} late</span>}
                          </>
                        ) : (
                          <span className={styles.noDate}>No due date</span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </section>
    </AppShell>
  );
}
