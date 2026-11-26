import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/router';
import { ChevronRight, ChevronLeft, X } from 'lucide-react';
import styles from '../styles/issues.module.css';
import dashboardStyles from '../styles/dashboard.module.css';
import { effectiveDueDate, isOverdueTask, todayISO } from '../lib/developerTaskStats';
import { readCardParam, readPassedParams, syncedQuery, sameQuery } from '../lib/listPresets';
import {
  buildRowTintClass, buildRowRailClass, visibleStatusTabs,
  priorityStripeColor, statusBadgeStyle,
  HOLD_CLOSED_STATUSES, STATUS_TAB_GROUPS,
} from '../lib/taskTableShared';
import {
  buildTaskColumns, useSectionSort, TaskSectionsTable, TaskSectionsTiles, ViewToggle, isDependencyRow,
} from './taskViews/TaskSections';
import { formatDate } from '../lib/formatDate';
import {
  workStatusFilterOptions, waitingDetailParts, readWorkStatusFilter, saveWorkStatusFilter, sinceText, setWorkStatusParam, withWorkStatusColumn,
} from '../lib/workStatus';
import ColHeader from './ColHeader';
import { apiFetch } from '../lib/api';
import { useToast } from '../lib/toast';
import JunkReasonModal from './JunkReasonModal';
import TeamTasksExportMenu from './TeamTasksExportMenu';
import Button from './ui/Button';

// Team Tasks - every team member's assigned tasks in one place, for
// Admin/Executive/Program Manager. Modeled directly on
// DeveloperTaskWorkboard (My Tasks): same icon-header/sortable table
// (components/ui/Table), same row-tint-by-status, same stat-cards-as-
// filter-presets pattern. Unlike My Tasks, completed tasks (Pass/Junk/
// Released) are always hidden here - confirmed with the user 2026-09 when
// the "Show completed tasks" toggle was removed, no per-user override.
//
// The one structural difference: My Tasks fetches its (necessarily small,
// one-person) task list once and does all filtering/sorting/"pagination"
// (there is none) client-side. Team Tasks spans every assignee in the
// tenant, so filtering, the stat card counts, and pagination itself all
// happen server-side (GET /tasks/team) - every filter change or page
// change here triggers a re-fetch instead of a client-side recompute.
// Sorting is the one thing that stays client-side, exactly like My
// Tasks - it applies only within whichever page is currently loaded,
// the standard trade-off for a paginated table.
//
// Table view and tile view share this exact same fetch/filter/pagination
// state - the toggle only swaps which of the two render blocks below is
// used for the current page's rows, so the two views can never drift out
// of sync with each other. Both views' building blocks live in
// components/taskViews/TaskSections.js, shared with My Tasks.

const PAGE_SIZE_OPTIONS = [25, 50, 100];
const DEFAULT_PAGE_SIZE = 50;

const ROW_TINT_CLASS = buildRowTintClass(styles);
const ROW_RAIL_CLASS = buildRowRailClass(styles);

// Workload view - calendar weeks (Monday-Sunday), 6 shown at a time.
// Confirmed with the user 2026-09.
const WORKLOAD_WEEK_COUNT = 6;

// Local-date-safe formatting (no UTC conversion, unlike toISOString) - see
// lib/formatDate.js's identical reasoning for why this matters for a
// date-only value like ProjectTask.dueDate.
function toDateOnlyString(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function startOfWeek(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  const day = d.getDay(); // 0=Sun, 1=Mon, ... 6=Sat
  const diffToMonday = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diffToMonday);
  return d;
}

// The WORKLOAD_WEEK_COUNT calendar weeks starting at weekOffset weeks from
// this week's Monday - weekOffset shifts the whole window backward/forward
// via the Workload view's "prev/next" buttons.
function buildWorkloadWeeks(weekOffset) {
  const base = startOfWeek(new Date());
  base.setDate(base.getDate() + weekOffset * 7);
  const weeks = [];
  for (let i = 0; i < WORKLOAD_WEEK_COUNT; i++) {
    const start = new Date(base);
    start.setDate(start.getDate() + i * 7);
    const end = new Date(start);
    end.setDate(end.getDate() + 6);
    weeks.push({ key: toDateOnlyString(start), start: toDateOnlyString(start), end: toDateOnlyString(end) });
  }
  return weeks;
}

// Keys match TeamTasksResult.statCounts exactly (TasksService.findTeam) -
// 'total' rather than 'all', since it's a count field there, not a filter
// preset key. `accent` is only set for the two that indicate a problem
// (Rejected/Overdue) - Team Tasks/Waiting on Dependency are neutral
// counts, no accent color. 'openDependency' is labeled "Waiting on
// Dependency" (renamed 2026-10, confirmed with the user) so it reads as
// the opposite direction from the Development / Failed tab's "N to
// clear" count - this card counts the selected person's own *tasks* that
// are blocked on someone else, that tab counts open *tickets* the
// selected person owns and is blocking others with.
//
// 'passed' (Passed testing, 2026-11-04) only appears while a completedAt
// period is set - it comes from the leadership dashboard's card
// (?card=passed&passedFrom=&passedTo=), and statCounts.passed is only
// returned for a period.
const CARD_DEFS = [
  { key: 'total', label: 'Team Tasks' },
  { key: 'rejected', label: 'Rejected', accent: 'danger' },
  { key: 'openDependency', label: 'Waiting on Dependency' },
  { key: 'overdue', label: 'Overdue', accent: 'warning' },
  { key: 'defects', label: 'Defects' },
  { key: 'passed', label: 'Passed testing' },
];
const CARD_KEYS = CARD_DEFS.map((c) => c.key);
// URL params this page owns (see lib/listPresets.js).
const URL_PRESET_KEYS = ['card', 'passedFrom', 'passedTo'];

// The filters each tile applies when clicked (Phase/Assignee are left as
// they are). Overdue (2026-11-04) is its own filter (overdue=Yes, the
// exact rule behind its count) rather than "Due to yesterday", which also
// caught tasks waiting for QA/a peer/the PM. Every tile but Passed testing
// clears the Passed period.
function cardPreset(key) {
  const base = { status: 'All', dependency: 'All', defect: 'All', dueFrom: '', dueTo: '', overdue: 'All' };
  switch (key) {
    case 'total': return base;
    case 'rejected': return { ...base, status: 'Failed' };
    case 'openDependency': return { ...base, dependency: 'Yes' };
    case 'overdue': return { ...base, overdue: 'Yes' };
    case 'defects': return { ...base, defect: 'Yes' };
    case 'passed': return base;
    default: return null;
  }
}

function presetMatches(key, f) {
  const p = cardPreset(key);
  if (!p) return false;
  if ((key === 'passed') !== f.passedActive) return false;
  return (
    f.status === p.status &&
    f.dependency === p.dependency &&
    f.defect === p.defect &&
    f.dueFrom === p.dueFrom &&
    f.dueTo === p.dueTo &&
    f.overdue === p.overdue
  );
}

// Performance Tracking S3 (2026-10-28): merges each task's open risk/
// blocker flags (projects with tracking on only) into the rows as
// `openFlags`, for the badges in the Title column. Dependency rows have no
// flags of their own. A failure just leaves the rows without badges.
function withOpenFlags(rows, isCancelled, setRows) {
  const ids = [...new Set(rows.filter((t) => !isDependencyRow(t)).map((t) => t.id))];
  if (ids.length === 0) return;
  const chunks = [];
  for (let i = 0; i < ids.length; i += 500) chunks.push(ids.slice(i, i + 500));
  Promise.all(chunks.map((c) => apiFetch(`/task-flags/open?taskIds=${c.join(',')}`)))
    .then((results) => {
      if (isCancelled()) return;
      const byTask = new Map();
      results.flatMap((r) => r.items).forEach((f) => byTask.set(f.taskId, [...(byTask.get(f.taskId) || []), f]));
      // Proposed Due dates (not yet confirmed by the assignee) - same call.
      const proposed = new Set(results.flatMap((r) => r.proposedTaskIds || []));
      if (byTask.size === 0 && proposed.size === 0) return;
      setRows((prev) =>
        prev.map((t) =>
          !isDependencyRow(t) && (byTask.has(t.id) || proposed.has(t.id))
            ? { ...t, openFlags: byTask.get(t.id) || [], dateProposed: proposed.has(t.id) }
            : t,
        ),
      );
    })
    .catch(() => {});
}

// Workload view chip - status fill (same statusBadgeStyle used by the
// Status column/badge elsewhere on this page) + a colored left-edge stripe
// for Priority. Opens the task the same way every other click-to-open spot
// on this page does (new tab).
function WorkloadChip({ task }) {
  return (
    <button
      type="button"
      className={styles.workloadChip}
      style={{ ...statusBadgeStyle(task.status), borderLeftColor: priorityStripeColor(task.priority) }}
      title={`#${task.id} (${task.isDefect ? 'Defect' : 'Task'}) ${task.title}`}
      onClick={() => window.open(`/tasks/${task.id}`, '_blank', 'noopener,noreferrer')}
    >
      #{task.id}
    </button>
  );
}

// One assignee×week (or Overdue/Later/No Due Date) cell - fixed height
// with its own internal scrollbar once it has more chips than fit, so
// every cell in the grid stays the same height regardless of how many
// tasks are in it (confirmed with the user 2026-09, over a "+N more"
// popover alternative).
function WorkloadCell({ tasks }) {
  return (
    <div className={styles.workloadCell}>
      <div className={styles.workloadCellBody}>
        {tasks.length === 0 ? (
          <span className={styles.workloadCellEmpty}>—</span>
        ) : (
          tasks.map((t) => <WorkloadChip key={t.id} task={t} />)
        )}
      </div>
    </div>
  );
}

// An active filter with no field of its own (Overdue, Passed testing),
// shown in the filter bar so it's visible and can be cleared.
function FilterChip({ label, clearLabel, onClear }) {
  return (
    <div className={styles.filterGroup}>
      <span className={styles.filterLabel}>Active filter</span>
      <span className={styles.filterChip}>
        <span>{label}</span>
        <button type="button" className={styles.filterChipClear} aria-label={clearLabel} onClick={onClear}>
          <X size={13} aria-hidden="true" />
        </button>
      </span>
    </div>
  );
}

// `canMarkJunk` (Program Manager only - the backend enforces the same
// rule) adds a checkbox column to the Table view and a "Mark as Junk" bar
// for the selection. The selection is kept by id across pages, tabs and
// filters until it's cleared or acted on, so tickets spread over several
// views can be handled in one go.
// Work status (2026-11-26, switch "mywork_work_status"): who each task
// is waiting on. Worked out on the server (findTeam), display only.
const WORK_STATUS_STORAGE_KEY = 'teamTasksWorkStatusFilter';
const NARROW_QUERY = '(max-width: 640px)';

function WorkStatusText({ status, className }) {
  if (!status) return null;
  const since = sinceText(status);
  // [CC-008] Waiting: a second line about the task being waited for.
  const detail = waitingDetailParts(status);
  return (
    <span className={className} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <span title={since || undefined} style={status.kind === 'blocked' ? { color: 'var(--ds-color-error-dark)', fontWeight: 600 } : undefined}>
        {status.label}
        {!detail && since && <span className="sr-only"> ({since})</span>}
      </span>
      {detail && (
        <span style={{ fontSize: 'var(--ds-text-xs, 0.75rem)', color: 'var(--ds-text-secondary)' }}>
          {detail.text} · <span style={detail.color ? { color: detail.color, fontWeight: detail.tone === 'normal' ? undefined : 600 } : undefined}>{detail.due}</span>
          {detail.since && ` · ${detail.since}`}
        </span>
      )}
    </span>
  );
}

export default function TeamTaskWorkboard({ storageKey, fullScreen = false, canMarkJunk = false, canExport = false }) {
  const { showToast } = useToast();
  const router = useRouter();
  // Nothing is fetched until the URL/remembered preset has been applied,
  // so the first list shown is already the right one.
  const [initialized, setInitialized] = useState(false);
  const initRef = useRef(false);
  const [selected, setSelected] = useState(() => new Map());
  const [junkOpen, setJunkOpen] = useState(false);
  const [activeCard, setActiveCard] = useState(null);

  const [statusFilter, setStatusFilter] = useState('All');
  const [phaseFilter, setPhaseFilter] = useState('All');
  const [dependencyFilter, setDependencyFilter] = useState('All');
  // 'All' | 'Yes' | 'No' - only ever set to 'Yes' today, by clicking the
  // Defects stat card, same as Rejected/Overdue reusing statusFilter/dueTo
  // rather than exposing this as its own dropdown.
  const [defectFilter, setDefectFilter] = useState('All');
  // Performance Tracking S4b: 'All' | 'feature' | 'improvement' | 'other'.
  const [typeFilter, setTypeFilter] = useState('All');
  const [assigneeFilter, setAssigneeFilter] = useState('All');
  const [dueFrom, setDueFrom] = useState('');
  const [dueTo, setDueTo] = useState('');
  // 'All' | 'Yes' - set by the Overdue card (no dropdown of its own; shown
  // as a clearable chip while on).
  const [overdueFilter, setOverdueFilter] = useState('All');
  // Passed testing period (completedAt, YYYY-MM-DD) - set by the
  // dashboard's Passed testing card, shown as a clearable chip.
  const [passedFrom, setPassedFrom] = useState('');
  const [passedTo, setPassedTo] = useState('');
  const passedActive = Boolean(passedFrom || passedTo);
  // Completed tasks (Pass/Junk/Released) stay always-hidden here, same as
  // ever (see this file's top comment - no per-user override, confirmed
  // with the user 2026-09). Hold/Closed get their own independent
  // "hidden by default, toggle to reveal" pair instead, since neither is
  // "completed" work - see HOLD_CLOSED_STATUSES in taskTableShared.js.
  const [showHoldClosed, setShowHoldClosed] = useState(false);
  // Work status filter ('all' | 'own' | 'waiting' | 'blocked' |
  // 'reviewing'), remembered per user in this browser. Shown only while
  // the server says the switch is on.
  const [wsFilter, setWsFilter] = useState('all');
  const [wsOn, setWsOn] = useState(false);
  const [wsCounts, setWsCounts] = useState(null);
  const [narrow, setNarrow] = useState(false);
  const wsUserId = () => {
    try {
      return JSON.parse(localStorage.getItem('user'))?.id ?? 'anon';
    } catch {
      return 'anon';
    }
  };
  useEffect(() => {
    setWsFilter(readWorkStatusFilter(WORK_STATUS_STORAGE_KEY, wsUserId()));
    const mq = window.matchMedia(NARROW_QUERY);
    const update = () => setNarrow(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  const chooseWsFilter = (key) => {
    setWsFilter(key);
    saveWorkStatusFilter(WORK_STATUS_STORAGE_KEY, wsUserId(), key);
  };
  const [viewMode, setViewMode] = useState('table');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [expandedTaskIds, setExpandedTaskIds] = useState(() => new Set());
  // Workload view's 6-week window, in whole-week steps from this week -
  // shifted by the view's own prev/next buttons, independent of page/
  // pageSize which Table/Tiles use instead.
  const [weekOffset, setWeekOffset] = useState(0);

  const [tasks, setTasks] = useState([]);
  const [total, setTotal] = useState(0);
  const [statCounts, setStatCounts] = useState({ total: 0, rejected: 0, openDependency: 0, overdue: 0, defects: 0, hold: 0 });
  const [assignees, setAssignees] = useState([]);
  const [phases, setPhases] = useState([]);
  // Open dependency tickets the selected assignee owns - the Development /
  // Failed tab's "N to clear" label, always fetched regardless of tab.
  const [dependenciesToClearCount, setDependenciesToClearCount] = useState(0);
  // How many of `total` are dependency rows (0 unless they're included -
  // see includeDependencies below), for the pagination footer.
  const [includedDependencyCount, setIncludedDependencyCount] = useState(0);
  const [dependencyCountsByFiler, setDependencyCountsByFiler] = useState({});
  const [sectionCounts, setSectionCounts] = useState({ tasks: 0, defects: 0, dependencies: 0 });
  // Bumped whenever this browser tab regains focus, to re-fetch - a
  // ticket is usually resolved from its parent task page in another tab,
  // and its card should disappear (and the count drop) on return.
  const [refreshKey, setRefreshKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // Workload view's own data - every matching task (all=true, no
  // pagination), fetched separately from Table/Tiles' paginated `tasks`
  // above and only while that view is active, so switching to/from
  // Workload never adds a wasted request to the other two views.
  const [workloadTasks, setWorkloadTasks] = useState([]);
  const [workloadLoading, setWorkloadLoading] = useState(false);

  const viewModeStorageKey = `${storageKey}ViewMode`;
  const pageSizeStorageKey = `${storageKey}PageSize`;
  const showHoldClosedStorageKey = `${storageKey}ShowHoldClosed`;

  useEffect(() => {
    if (!router.isReady || initRef.current) return;
    initRef.current = true;
    // A card in the URL (a dashboard tile's link) wins over the remembered
    // one. It shows exactly the rows the tile counted, so Hold/Closed are
    // hidden for this visit whatever the saved toggle says (the tile's
    // count leaves them out); the saved toggle itself isn't changed.
    const urlCard = readCardParam(router.query, CARD_KEYS);
    const urlPassed = readPassedParams(router.query);
    const fromUrl = urlCard && (urlCard !== 'passed' || urlPassed);
    const stored = localStorage.getItem(storageKey);
    const card = fromUrl ? urlCard : stored && stored !== 'passed' && cardPreset(stored) ? stored : null;
    if (card) {
      // Re-apply the tile's filters too, so it never opens highlighted
      // while showing a different (default) filter set.
      setActiveCard(card);
      applyFilters(cardPreset(card));
    }
    if (urlPassed) {
      setPassedFrom(urlPassed.passedFrom);
      setPassedTo(urlPassed.passedTo);
    }
    const storedViewMode = localStorage.getItem(viewModeStorageKey);
    if (storedViewMode === 'tile' || storedViewMode === 'table' || storedViewMode === 'workload') setViewMode(storedViewMode);
    const storedPageSize = Number(localStorage.getItem(pageSizeStorageKey));
    if (PAGE_SIZE_OPTIONS.includes(storedPageSize)) setPageSize(storedPageSize);
    setShowHoldClosed(fromUrl ? false : localStorage.getItem(showHoldClosedStorageKey) === 'true');
    setInitialized(true);
    // storageKey is a static prop per page, not expected to change at runtime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router.isReady]);

  // Same "reset statusFilter if it becomes invalid" reasoning as My Tasks'
  // handleShowCompletedChange (DeveloperTaskWorkboard.js) - turning the
  // toggle off while filtered to a tab it just hid would otherwise leave
  // the table stuck empty with no visible way back.
  const handleShowHoldClosedChange = (checked) => {
    setShowHoldClosed(checked);
    localStorage.setItem(showHoldClosedStorageKey, String(checked));
    if (!checked && HOLD_CLOSED_STATUSES.includes(statusFilter)) setStatusFilter('All');
  };

  // Dependency rows only join the grid on the Development / Failed tab.
  // Tickets carry no phase/due date/defect flag of their own, so while
  // any of those (or the task-side Dependency filter) is active they're
  // left out, with a one-line note instead - confirmed with the user
  // 2026-10 - rather than silently ignoring the filter.
  const devFailedTab = STATUS_TAB_GROUPS.find((g) => g.key === 'DevelopmentFailed');
  const devFailedTabValue = devFailedTab.statuses.join(',');
  const onDevFailedTab = statusFilter === devFailedTabValue;
  const taskOnlyFiltersActive =
    phaseFilter !== 'All' || dependencyFilter !== 'All' || defectFilter !== 'All' || typeFilter !== 'All' || Boolean(dueFrom) || Boolean(dueTo) ||
    overdueFilter !== 'All' || passedActive || (wsOn && wsFilter !== 'all');
  const includeDependencies = onDevFailedTab && !taskOnlyFiltersActive;

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') setRefreshKey((k) => k + 1);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  // The filters every request below sends (list, Workload, export) - one
  // place, so the three can't drift apart.
  // statusFilter is either 'All' or a raw status/comma-joined status list
  // ready to send straight through - set directly by the status tabs
  // (tab.statuses.join(',')) below, or a single exact status when a stat
  // card sets it (e.g. 'Failed' for the Rejected card, which must stay a
  // precise match to that card's own count - see handleCardClick).
  const filterParams = () => {
    const params = new URLSearchParams();
    if (statusFilter !== 'All') params.set('status', statusFilter);
    if (phaseFilter !== 'All') params.set('phaseId', phaseFilter);
    if (dependencyFilter !== 'All') params.set('dependency', dependencyFilter);
    if (defectFilter !== 'All') params.set('isDefect', defectFilter);
    if (typeFilter !== 'All') params.set('taskType', typeFilter);
    if (assigneeFilter !== 'All') params.set('assigneeUserId', assigneeFilter);
    if (dueFrom) params.set('dueFrom', dueFrom);
    if (dueTo) params.set('dueTo', dueTo);
    if (overdueFilter !== 'All') params.set('overdue', overdueFilter);
    if (passedFrom) params.set('passedFrom', passedFrom);
    if (passedTo) params.set('passedTo', passedTo);
    if (showHoldClosed) params.set('showHoldClosed', 'true');
    // Ignored by the server while the switch is OFF.
    return setWorkStatusParam(params, wsFilter);
  };

  useEffect(() => {
    if (!initialized) return undefined;
    const params = filterParams();
    params.set('page', String(page));
    params.set('pageSize', String(pageSize));
    if (includeDependencies) params.set('includeDependencies', 'true');

    let cancelled = false;
    setLoading(true);
    apiFetch(`/tasks/team?${params.toString()}`)
      .then((res) => {
        if (cancelled) return;
        setTasks(res.tasks);
        withOpenFlags(res.tasks, () => cancelled, setTasks);
        setTotal(res.total);
        setStatCounts(res.statCounts);
        setAssignees(res.assignees);
        setPhases(res.phases || []);
        setDependenciesToClearCount(res.dependenciesToClearCount || 0);
        setIncludedDependencyCount(res.includedDependencyCount || 0);
        setDependencyCountsByFiler(res.includedDependencyCountsByFiler || {});
        setSectionCounts(res.sectionCounts || { tasks: 0, defects: 0, dependencies: 0 });
        setWsOn(res.workStatus?.on === true);
        setWsCounts(res.workStatus?.counts || null);
        setError('');
      })
      .catch((err) => {
        if (!cancelled) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // filterParams reads exactly the filter state listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialized, statusFilter, phaseFilter, dependencyFilter, defectFilter, typeFilter, assigneeFilter, dueFrom, dueTo, overdueFilter, passedFrom, passedTo, showHoldClosed, wsFilter, page, pageSize, includeDependencies, refreshKey]);

  // Workload view's own fetch - same filters as above, minus page/pageSize
  // (all=true instead, see TasksService.findTeam()) since the weekly grid
  // needs every matching task to bucket correctly. Only runs while
  // Workload is the active view.
  useEffect(() => {
    if (viewMode !== 'workload' || !initialized) return undefined;
    const params = filterParams();
    params.set('all', 'true');

    let cancelled = false;
    setWorkloadLoading(true);
    apiFetch(`/tasks/team?${params.toString()}`)
      .then((res) => {
        if (cancelled) return;
        setWorkloadTasks(res.tasks);
        setError('');
      })
      .catch((err) => {
        if (!cancelled) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setWorkloadLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialized, viewMode, statusFilter, phaseFilter, dependencyFilter, defectFilter, typeFilter, assigneeFilter, dueFrom, dueTo, overdueFilter, passedFrom, passedTo, showHoldClosed, wsFilter]);

  // Any filter (or page size) change invalidates the current page -
  // jumping back to page 1 avoids landing on a now out-of-range page
  // (e.g. page 3 of a filter that now only has 1 page of results).
  useEffect(() => {
    setPage(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter, phaseFilter, dependencyFilter, defectFilter, typeFilter, assigneeFilter, dueFrom, dueTo, overdueFilter, passedFrom, passedTo, showHoldClosed, wsFilter, pageSize]);

  const handleViewModeChange = (mode) => {
    setViewMode(mode);
    localStorage.setItem(viewModeStorageKey, mode);
  };

  const handlePageSizeChange = (size) => {
    setPageSize(size);
    localStorage.setItem(pageSizeStorageKey, String(size));
  };

  const toggleExpanded = (taskId) => {
    setExpandedTaskIds((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  };

  // Completed tasks (Pass/Junk/Released) are always hidden on Team Tasks
  // now - confirmed with the user 2026-09 when the "Show completed tasks"
  // toggle was removed - so the tabs that are entirely completed statuses
  // (Pass, Released - No Showstoppers) never show here. The one exception
  // is a Passed testing period, which is only completed tasks.
  const visibleTabs = visibleStatusTabs(passedActive, showHoldClosed);

  const cards = useMemo(
    () =>
      CARD_DEFS.filter((c) => c.key !== 'passed' || statCounts.passed !== undefined).map((c) => ({
        ...c,
        count: statCounts[c.key] ?? 0,
        kind: 'table',
      })),
    [statCounts],
  );

  // Full Name is already fetched for the Assignee filter dropdown - reused
  // here so the table/tile Assignee display shows the same name instead of
  // the raw email, falling back to email for anyone with no Full Name set.
  const assigneeLabelById = useMemo(() => new Map(assignees.map((a) => [a.id, a.fullName || a.email])), [assignees]);

  // Same Full Name preference, keyed by email instead - dependency
  // tickets only carry owner/creator emails, not user ids.
  const labelForEmail = useMemo(() => {
    const byEmail = new Map(assignees.map((a) => [a.email, a.fullName || a.email]));
    return (email) => byEmail.get(email) || email || '—';
  }, [assignees]);

  // "Filed by X (n)" uses the filer's total across all pages, from the API.
  const filerCount = (row) => dependencyCountsByFiler[row.createdByEmail] || 0;

  const workloadWeeks = useMemo(() => buildWorkloadWeeks(weekOffset), [weekOffset]);
  const today = todayISO();

  // Groups workloadTasks by assignee, then buckets each assignee's tasks
  // into Overdue / one column per visible week / Later / No Due Date - see
  // buildWorkloadWeeks above for the week boundaries. Rows are only built
  // for assignees who actually appear in the current (filtered) task set,
  // not TasksService.findTeamAssignees()'s full tenant-wide, all-time
  // roster - otherwise the grid would show rows for people with zero open
  // work right now.
  const workloadRows = useMemo(() => {
    const byAssignee = new Map();
    for (const t of workloadTasks) {
      if (t.assigneeUserId == null) continue;
      if (!byAssignee.has(t.assigneeUserId)) {
        byAssignee.set(t.assigneeUserId, {
          id: t.assigneeUserId,
          label: assigneeLabelById.get(t.assigneeUserId) || t.assigneeEmail || `#${t.assigneeUserId}`,
          total: 0,
          overdue: [],
          withReviewer: [],
          earlier: [],
          weekBuckets: workloadWeeks.map(() => []),
          later: [],
          noDueDate: [],
        });
      }
      const row = byAssignee.get(t.assigneeUserId);
      row.total += 1;
      // Overdue = the Overdue card's rule (2026-11-04), not just "due
      // before this window": past-due work that is with QA/a peer/the PM
      // or paused (Hold/Closed) isn't the assignee's overdue work, so it
      // gets its own column and every row still adds up. Weeks use the
      // effective due date (+ PM wait), same as overdue does.
      const due = effectiveDueDate(t);
      if (isOverdueTask(t, today)) {
        row.overdue.push(t);
      } else if (!due) {
        row.noDueDate.push(t);
      } else if (due < today && due < workloadWeeks[0].start) {
        row.withReviewer.push(t);
      } else if (due < workloadWeeks[0].start) {
        row.earlier.push(t);
      } else if (due > workloadWeeks[workloadWeeks.length - 1].end) {
        row.later.push(t);
      } else {
        const weekIndex = workloadWeeks.findIndex((w) => due >= w.start && due <= w.end);
        row.weekBuckets[weekIndex].push(t);
      }
    }
    return Array.from(byAssignee.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [workloadTasks, workloadWeeks, assigneeLabelById, today]);
  // "Earlier" only exists while looking ahead (Next week): due before the
  // window but not yet past due.
  const showEarlier = workloadRows.some((r) => r.earlier.length > 0);

  function applyFilters(preset) {
    setStatusFilter(preset.status);
    setDependencyFilter(preset.dependency);
    setDefectFilter(preset.defect);
    setDueFrom(preset.dueFrom);
    setDueTo(preset.dueTo);
    setOverdueFilter(preset.overdue);
  }

  const clearPassed = () => {
    setPassedFrom('');
    setPassedTo('');
    // Its card goes with the period - fall back to all team tasks rather
    // than collapsing the list.
    setActiveCard((prev) => (prev === 'passed' ? 'total' : prev));
  };

  const applyCardPreset = (key) => {
    const preset = cardPreset(key);
    if (!preset) return;
    applyFilters(preset);
    // The Passed period only belongs to its own card.
    if (key !== 'passed') clearPassed();
  };

  // A tile only looks selected while the filters it applied are still in
  // effect - changing a filter afterwards (or a stale remembered tile)
  // no longer leaves a tile shaded that isn't actually active.
  const currentFilters = { status: statusFilter, dependency: dependencyFilter, defect: defectFilter, dueFrom, dueTo, overdue: overdueFilter, passedActive };
  const isCardSelected = (key) => activeCard === key && presetMatches(key, currentFilters);
  const selectedCard = activeCard && presetMatches(activeCard, currentFilters) ? activeCard : null;

  // Keep the URL in step with the selected card (and Passed period), so a
  // reload or a copied link shows the same rows. Shallow - no refetch of
  // the page itself.
  useEffect(() => {
    if (!initialized) return;
    const next = syncedQuery(router.query, URL_PRESET_KEYS, {
      card: selectedCard,
      passedFrom,
      passedTo,
    });
    if (!sameQuery(router.query, next)) router.replace({ pathname: router.pathname, query: next }, undefined, { shallow: true });
    // router.query changes with every replace; reacting to it would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialized, selectedCard, passedFrom, passedTo]);

  const handleCardClick = (card) => {
    // Clicking the open tile again closes the section - unless its filters
    // were changed since, in which case it re-applies them instead.
    if (activeCard === card.key && !presetMatches(card.key, currentFilters)) {
      applyCardPreset(card.key);
      return;
    }
    const next = activeCard === card.key ? null : card.key;
    setActiveCard(next);
    // Passed testing needs its period, which only the URL carries - it
    // isn't remembered across visits.
    localStorage.setItem(storageKey, next && next !== 'passed' ? next : '');
    if (next) applyCardPreset(next);
  };

  const assigneeLabel = useMemo(
    () => (t) => assigneeLabelById.get(t.assigneeUserId) || t.assigneeEmail || (t.ownerExternal ? `${t.ownerExternal} (external)` : null),
    [assigneeLabelById],
  );
  const { displayRows, sort, handleSortChange } = useSectionSort(tasks, assigneeLabel);

  // The Assignee column/card line is dropped while a single assignee is
  // selected, since every row would repeat it.
  const showAssignee = assigneeFilter === 'All';
  const selectableRows = displayRows.filter((t) => t.kind !== 'dependency');
  const allOnPageSelected = selectableRows.length > 0 && selectableRows.every((t) => selected.has(t.id));
  const toggleSelected = (t) =>
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(t.id)) next.delete(t.id);
      else next.set(t.id, { id: t.id, title: t.title, status: t.status });
      return next;
    });
  const togglePage = () =>
    setSelected((prev) => {
      const next = new Map(prev);
      if (allOnPageSelected) selectableRows.forEach((t) => next.delete(t.id));
      else selectableRows.forEach((t) => next.set(t.id, { id: t.id, title: t.title, status: t.status }));
      return next;
    });

  // Export (Table view only, PM/Admin): the same filters as the table's
  // fetch above, minus paging (the server exports every matching row),
  // plus the current column sort so the file matches the screen.
  const exportParams = useMemo(() => {
    const params = filterParams();
    if (includeDependencies) params.set('includeDependencies', 'true');
    if (sort) {
      params.set('sortKey', sort.key);
      params.set('sortDir', sort.dir);
    }
    return params.toString();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter, phaseFilter, dependencyFilter, defectFilter, typeFilter, assigneeFilter, dueFrom, dueTo, overdueFilter, passedFrom, passedTo, showHoldClosed, wsFilter, includeDependencies, sort]);

  const baseColumns = useMemo(
    () => {
      const cols = buildTaskColumns({ assigneeLabel: showAssignee ? assigneeLabel : null, labelForEmail, expandedTaskIds, toggleExpanded });
      return withWorkStatusColumn(cols, { on: wsOn, narrow }, {
        column: {
          key: 'workStatus',
          header: <ColHeader label="Work status" showLabel />,
          width: 200,
          render: (t) => (isDependencyRow(t) ? null : <WorkStatusText status={t.workStatus} />),
        },
        // Phones: a line under the title instead of its own column.
        lineUnderTitle: (title) => ({
          ...title,
          render: (t, ctx) => (
            <>
              {title.render(t, ctx)}
              {!isDependencyRow(t) && <WorkStatusText status={t.workStatus} className={styles.issueMeta} />}
            </>
          ),
        }),
      });
    },
    // toggleExpanded only calls a state setter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [expandedTaskIds, assigneeLabel, labelForEmail, showAssignee, wsOn, narrow],
  );
  const columns = canMarkJunk
    ? [
        {
          key: 'select',
          width: 44,
          header: (
            <input
              type="checkbox"
              checked={allOnPageSelected}
              disabled={selectableRows.length === 0}
              onChange={togglePage}
              aria-label="Select all tasks on this page"
            />
          ),
          render: (t) =>
            t.kind === 'dependency' ? null : (
              <input
                type="checkbox"
                checked={selected.has(t.id)}
                onClick={(e) => e.stopPropagation()}
                onChange={() => toggleSelected(t)}
                aria-label={`Select task #${t.id}`}
              />
            ),
        },
        ...baseColumns,
      ]
    : baseColumns;

  const submitJunk = async (reason) => {
    const taskIds = [...selected.keys()];
    await apiFetch('/tasks/bulk-junk', { method: 'PATCH', body: JSON.stringify({ taskIds, reason }) });
    setJunkOpen(false);
    setSelected(new Map());
    setRefreshKey((k) => k + 1);
    showToast(taskIds.length === 1 ? `Task #${taskIds[0]} marked as Junk` : `${taskIds.length} tasks marked as Junk`, 'success');
  };

  const activeCardDef = cards.find((c) => c.key === activeCard);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className={fullScreen ? styles.fullScreenPage : undefined}>
      <div className={dashboardStyles.statsStrip}>
        {cards.map((card) => (
          <button
            key={card.key}
            type="button"
            className={`${dashboardStyles.statStripSegment} ${isCardSelected(card.key) ? dashboardStyles.selected : ''}`}
            aria-pressed={isCardSelected(card.key)}
            onClick={() => handleCardClick(card)}
          >
            {/* Red/amber only for a real problem (non-zero); 0 stays neutral. */}
            <div
              className={`${dashboardStyles.statStripValue} ${
                loading || !card.count
                  ? dashboardStyles.statStripZero
                  : card.accent === 'danger'
                    ? dashboardStyles.accentDanger
                    : card.accent === 'warning'
                      ? dashboardStyles.accentWarning
                      : ''
              }`}
            >
              {loading ? '–' : card.count}
            </div>
            <div className={dashboardStyles.statStripLabel}>{card.label}</div>
          </button>
        ))}
      </div>

      {error && <div className={styles.error}>{error}</div>}

      {activeCard && activeCardDef && (
        <div className={fullScreen ? styles.fullScreenSection : undefined}>
          <div className={styles.statusTabs}>
            {visibleTabs.map((tab) => {
              const tabValue = tab.key === 'All' ? 'All' : tab.statuses.join(',');
              return (
                <button
                  key={tab.key}
                  type="button"
                  className={`${styles.statusTab} ${statusFilter === tabValue ? styles.statusTabActive : ''}`}
                  onClick={() => setStatusFilter(tabValue)}
                >
                  {tab.label}
                  {tab.key === 'DevelopmentFailed' && dependenciesToClearCount > 0 && (
                    <> · {dependenciesToClearCount} to clear</>
                  )}
                </button>
              );
            })}
          </div>

          <label className={styles.filterLabel}>Assignee</label>
          <div className={styles.statusTabs}>
            <button
              type="button"
              className={`${styles.statusTab} ${assigneeFilter === 'All' ? styles.statusTabActive : ''}`}
              onClick={() => setAssigneeFilter('All')}
            >
              All
            </button>
            {assignees.map((a) => (
              <button
                key={a.id}
                type="button"
                className={`${styles.statusTab} ${assigneeFilter === String(a.id) ? styles.statusTabActive : ''}`}
                onClick={() => setAssigneeFilter(String(a.id))}
              >
                {a.fullName || a.email}
              </button>
            ))}
          </div>

          <div className={`${styles.filterBar} ${styles.teamFilterBar}`}>
            <div className={styles.filterGroup}>
              <label className={styles.filterLabel} htmlFor="teamPhaseFilter">Project Phase</label>
              <select
                id="teamPhaseFilter"
                className={styles.filterSelect}
                value={phaseFilter}
                onChange={(e) => setPhaseFilter(e.target.value)}
              >
                <option value="All">All</option>
                {phases.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </div>

            <div className={styles.filterGroup}>
              <label className={styles.filterLabel} htmlFor="teamDependencyFilter">Dependency</label>
              <select
                id="teamDependencyFilter"
                className={styles.filterSelect}
                value={dependencyFilter}
                onChange={(e) => setDependencyFilter(e.target.value)}
              >
                <option value="All">All</option>
                <option value="Yes">Yes</option>
                <option value="No">No</option>
              </select>
            </div>

            {wsOn && wsCounts && (
              <div className={styles.filterGroup}>
                <label className={styles.filterLabel} htmlFor="teamWorkStatusFilter">Work status</label>
                <select id="teamWorkStatusFilter" className={styles.filterSelect} value={wsFilter} onChange={(e) => chooseWsFilter(e.target.value)}>
                  {workStatusFilterOptions(wsCounts).map((o) => (
                    <option key={o.key} value={o.key}>{o.label}</option>
                  ))}
                </select>
              </div>
            )}

            {/* Performance Tracking S4b - only typed tasks (tracked projects) match a type. */}
            <div className={styles.filterGroup}>
              <label className={styles.filterLabel} htmlFor="teamTypeFilter">Type</label>
              <select id="teamTypeFilter" className={styles.filterSelect} value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
                <option value="All">All</option>
                <option value="feature">Feature</option>
                <option value="improvement">Improvement</option>
                <option value="other">Other</option>
              </select>
            </div>

            <div className={styles.filterGroup}>
              <label className={styles.filterLabel} htmlFor="teamDueFrom">Task due from</label>
              <div className={styles.dateFieldWrap}>
                <input
                  id="teamDueFrom"
                  type="date"
                  className={styles.filterSelect}
                  style={dueFrom ? { paddingRight: '2.5rem' } : undefined}
                  value={dueFrom}
                  onChange={(e) => setDueFrom(e.target.value)}
                />
                {dueFrom && (
                  <button
                    type="button"
                    className={styles.dateFieldClear}
                    aria-label="Clear due from"
                    onClick={() => setDueFrom('')}
                  >
                    <X size={13} aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>

            <div className={styles.filterGroup}>
              <label className={styles.filterLabel} htmlFor="teamDueTo">Task due to</label>
              <div className={styles.dateFieldWrap}>
                <input
                  id="teamDueTo"
                  type="date"
                  className={styles.filterSelect}
                  style={dueTo ? { paddingRight: '2.5rem' } : undefined}
                  value={dueTo}
                  onChange={(e) => setDueTo(e.target.value)}
                />
                {dueTo && (
                  <button
                    type="button"
                    className={styles.dateFieldClear}
                    aria-label="Clear due to"
                    onClick={() => setDueTo('')}
                  >
                    <X size={13} aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>

            <div className={styles.filterGroup}>
              <span className={styles.filterLabel} id="teamHoldClosedLabel">Hold/Closed</span>
              <label className={styles.teamCheckChip}>
                <input
                  type="checkbox"
                  checked={showHoldClosed}
                  aria-labelledby="teamHoldClosedLabel teamHoldClosedText"
                  onChange={(e) => handleShowHoldClosedChange(e.target.checked)}
                />
                <span id="teamHoldClosedText">Show</span>
              </label>
            </div>

            <ViewToggle id="teamViewLabel" value={viewMode} onChange={handleViewModeChange} modes={['table', 'tile', 'workload']} />

            {overdueFilter === 'Yes' && (
              <FilterChip label="Overdue only" clearLabel="Clear the Overdue filter" onClear={() => setOverdueFilter('All')} />
            )}
            {passedActive && (
              <FilterChip
                label={`Passed testing: ${passedFrom ? formatDate(passedFrom) : 'any date'} – ${passedTo ? formatDate(passedTo) : 'any date'}`}
                clearLabel="Clear the Passed testing period"
                onClear={clearPassed}
              />
            )}

            {canExport && viewMode === 'table' && <TeamTasksExportMenu params={exportParams} />}
          </div>

          {canMarkJunk && selected.size > 0 && (
            <div
              className={styles.card}
              role="region"
              aria-label="Selected tasks"
              style={{ marginBottom: 'var(--ds-space-4)', display: 'flex', gap: 'var(--ds-space-3)', alignItems: 'center', flexWrap: 'wrap' }}
            >
              <strong>{selected.size} selected</strong>
              <Button variant="danger" size="sm" onClick={() => setJunkOpen(true)}>
                Mark as Junk
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setSelected(new Map())}>
                Clear selection
              </Button>
              {viewMode !== 'table' && <span className={styles.issueMeta}>Switch to Table view to change the selection.</span>}
            </div>
          )}

          <JunkReasonModal open={junkOpen} tasks={[...selected.values()]} onClose={() => setJunkOpen(false)} submit={submitJunk} />

          {onDevFailedTab && viewMode !== 'workload' && taskOnlyFiltersActive && dependenciesToClearCount > 0 && (
            <p className={styles.issueMeta}>
              {dependenciesToClearCount === 1 ? '1 dependency to clear is' : `${dependenciesToClearCount} dependencies to clear are`} hidden while Project Phase, Dependency, {wsOn ? 'Work status, ' : ''}Defect, Type, Due date, Overdue or Passed testing filters are active.
            </p>
          )}

          {viewMode === 'workload' ? (
            <>
              <div className={styles.workloadNav}>
                <button
                  type="button"
                  className={`${styles.button} ${styles.buttonSecondary}`}
                  onClick={() => setWeekOffset((w) => w - 1)}
                >
                  <ChevronLeft size={16} aria-hidden="true" />
                  Previous week
                </button>
                {weekOffset !== 0 && (
                  <button
                    type="button"
                    className={`${styles.button} ${styles.buttonSecondary}`}
                    onClick={() => setWeekOffset(0)}
                  >
                    This week
                  </button>
                )}
                <button
                  type="button"
                  className={`${styles.button} ${styles.buttonSecondary}`}
                  onClick={() => setWeekOffset((w) => w + 1)}
                >
                  Next week
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              </div>

              <div className={`${styles.workloadWrap} ${fullScreen ? styles.fullScreenTableWrap : ''}`}>
                {workloadRows.length === 0 ? (
                  <div className={styles.card}>{workloadLoading ? 'Loading...' : 'No tasks match these filters.'}</div>
                ) : (
                  <div
                    className={styles.workloadGrid}
                    style={{ gridTemplateColumns: `220px repeat(${workloadWeeks.length + 4 + (showEarlier ? 1 : 0)}, minmax(140px, 1fr))` }}
                  >
                    <div className={`${styles.workloadCell} ${styles.workloadHeaderCell}`}>Assignee</div>
                    <div className={`${styles.workloadCell} ${styles.workloadHeaderCell}`}>Overdue</div>
                    <div
                      className={`${styles.workloadCell} ${styles.workloadHeaderCell}`}
                      title="Past the due date but not overdue: with QA, a peer reviewer or the PM (or on Hold/Closed when shown)"
                    >
                      With reviewer
                    </div>
                    {showEarlier && <div className={`${styles.workloadCell} ${styles.workloadHeaderCell}`}>Earlier</div>}
                    {workloadWeeks.map((w) => (
                      <div key={w.key} className={`${styles.workloadCell} ${styles.workloadHeaderCell}`}>
                        {formatDate(w.start)} – {formatDate(w.end)}
                      </div>
                    ))}
                    <div className={`${styles.workloadCell} ${styles.workloadHeaderCell}`}>Later</div>
                    <div className={`${styles.workloadCell} ${styles.workloadHeaderCell}`}>No Due Date</div>

                    {workloadRows.map((row) => (
                      <Fragment key={row.id}>
                        <div className={`${styles.workloadCell} ${styles.workloadAssigneeCell}`}>
                          <div className={styles.workloadAssigneeName}>{row.label}</div>
                          <div className={styles.workloadAssigneeCount}>{row.total} open</div>
                        </div>
                        <WorkloadCell tasks={row.overdue} />
                        <WorkloadCell tasks={row.withReviewer} />
                        {showEarlier && <WorkloadCell tasks={row.earlier} />}
                        {row.weekBuckets.map((bucket, i) => (
                          <WorkloadCell key={workloadWeeks[i].key} tasks={bucket} />
                        ))}
                        <WorkloadCell tasks={row.later} />
                        <WorkloadCell tasks={row.noDueDate} />
                      </Fragment>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : viewMode === 'tile' ? (
            <TaskSectionsTiles
              rows={displayRows}
              sectionCounts={sectionCounts}
              filerCount={filerCount}
              labelForEmail={labelForEmail}
              assigneeLabel={assigneeLabel}
              railClass={ROW_RAIL_CLASS}
              expandedTaskIds={expandedTaskIds}
              toggleExpanded={toggleExpanded}
              emptyState={loading ? 'Loading...' : 'No tasks match these filters.'}
              className={fullScreen ? styles.fullScreenTableWrap : undefined}
            />
          ) : (
            <TaskSectionsTable
              rows={displayRows}
              columns={columns}
              sort={sort}
              onSortChange={handleSortChange}
              sectionCounts={sectionCounts}
              filerCount={filerCount}
              labelForEmail={labelForEmail}
              rowTintClass={ROW_TINT_CLASS}
              expandedTaskIds={expandedTaskIds}
              emptyState={loading ? 'Loading...' : 'No tasks match these filters.'}
              className={fullScreen ? styles.fullScreenTableWrap : undefined}
            />
          )}

          {viewMode !== 'workload' && (
            <div className={styles.filterBar} style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <span className={styles.issueMeta}>
                {total === 0
                  ? '0 tasks'
                  : `Showing ${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} of ${total}${
                      includedDependencyCount > 0
                        ? ` (incl. ${includedDependencyCount} ${includedDependencyCount === 1 ? 'dependency' : 'dependencies'})`
                        : ''
                    }`}
              </span>
              <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center' }}>
                <div className={styles.filterGroup} style={{ minWidth: 90 }}>
                  <label className={styles.filterLabel} htmlFor="teamPageSize">Per page</label>
                  <select
                    id="teamPageSize"
                    className={styles.filterSelect}
                    value={pageSize}
                    onChange={(e) => handlePageSizeChange(Number(e.target.value))}
                  >
                    {PAGE_SIZE_OPTIONS.map((n) => (
                      <option key={n} value={n}>{n}</option>
                    ))}
                  </select>
                </div>
                <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
                  <button
                    type="button"
                    className={`${styles.button} ${styles.buttonSecondary}`}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    disabled={page <= 1 || loading}
                  >
                    <ChevronLeft size={16} aria-hidden="true" />
                    Previous
                  </button>
                  <button
                    type="button"
                    className={`${styles.button} ${styles.buttonSecondary}`}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    disabled={page >= totalPages || loading}
                  >
                    Next
                    <ChevronRight size={16} aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
