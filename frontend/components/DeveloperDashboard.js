import { useEffect, useState } from 'react';
import AppShell from './AppShell';
import DeveloperTaskWorkboard from './DeveloperTaskWorkboard';
import { DashboardHeader } from './dashboard/DashboardParts';
import issueStyles from '../styles/issues.module.css';
import { apiFetch } from '../lib/api';
import DeveloperMyWork from './DeveloperMyWork';
import MyStoriesLink from './requirements/MyStoriesLink';

const ACTIVE_CARD_STORAGE_KEY = 'dashboardActiveCard';

// Developer-only Dashboard: shows the same summary tiles (Open tasks/
// Rejected/You're waiting on/Waiting on you/Overdue tasks/Defects) and collapsible task table as My
// Tasks (components/DeveloperTaskWorkboard.js), built from the same 3
// fetches - My Tasks (/tasks/mine), Dependency Clearance's own
// "Outbound" queue (/task-dependency-tickets/mine), and the mirror-image
// "Inbound" endpoint (/task-dependency-tickets/created-by-me).
// "New My work screen" setting (2026-11-17, Admin/PM in Settings, default
// OFF - replaced the DEV_MY_WORK code flag): when GET /my-work-screen/me
// says on (everyone, or this user as a pilot), the Working / Submitted
// "My work" view (components/DeveloperMyWork.js) replaces the tiles.
// Off, still asking, or the call fails = the previous dashboard, unchanged.
export default function DeveloperDashboard({ user }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let cancelled = false;
    apiFetch('/my-work-screen/me')
      .then((r) => { if (!cancelled) setOn(r?.on === true); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [user.id]);
  return on ? <DeveloperMyWork user={user} /> : <LegacyDeveloperDashboard user={user} />;
}

function LegacyDeveloperDashboard({ user }) {
  const [tasks, setTasks] = useState([]);
  const [outbound, setOutbound] = useState([]);
  const [inbound, setInbound] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    setLoading(true);
    setError('');
    Promise.all([
      apiFetch('/tasks/mine'),
      apiFetch('/task-dependency-tickets/mine'),
      apiFetch('/task-dependency-tickets/created-by-me'),
    ])
      .then(([taskList, outboundList, inboundList]) => {
        setTasks(taskList);
        setOutbound(outboundList);
        setInbound(inboundList);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  return (
    <AppShell>
      <DashboardHeader user={user} summary="Here’s what’s on your plate right now." />
      {/* [CC-022] the user stories behind my tasks */}
      <MyStoriesLink style={{ marginBottom: 'var(--space-3)' }} />

      {error && <div className={issueStyles.error}>{error}</div>}

      <DeveloperTaskWorkboard
        tasks={tasks}
        outbound={outbound}
        inbound={inbound}
        loading={loading}
        storageKey={ACTIVE_CARD_STORAGE_KEY}
        userId={user.id}
        hideEmptyCards
      />
    </AppShell>
  );
}
