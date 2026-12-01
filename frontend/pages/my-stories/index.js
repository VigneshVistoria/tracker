import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import AppShell from '../../components/AppShell';
import LoadingState from '../../components/ui/LoadingState';
import styles from '../../styles/storyView.module.css';
import req from '../../styles/requirements.module.css';
import forms from '../../styles/issues.module.css';
import { apiFetch } from '../../lib/api';
import { redirectToSignIn } from '../../lib/session';
import { progressWidth, storyStatusText } from '../../lib/storyView';

// [CC-022] My stories: the user stories behind my open tasks, with how far
// QA has got. Developers only; read-only. Switch dev_story_view.
export default function MyStoriesPage() {
  const router = useRouter();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!router.isReady) return;
    if (!localStorage.getItem('user')) {
      redirectToSignIn(router);
      return;
    }
    apiFetch('/requirements/story-view/mine')
      .then(setData)
      .catch((err) => setError(err.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router.isReady]);

  return (
    <AppShell>
      <div className={req.header}>
        <h1 className={req.title}>My stories</h1>
        <p className={req.subtitle}>The user stories behind your tasks: what to build, and how far QA has got.</p>
      </div>
      {error && (
        <div className={forms.error} role="alert">
          {error}
        </div>
      )}
      {!data && !error && <LoadingState />}
      {data && !data.on && <p className={styles.card}>Stories are not switched on for your projects yet.</p>}
      {data && data.on && data.stories.length === 0 && <p className={styles.card}>None of your open tasks is linked to a user story yet.</p>}
      {data && data.stories.length > 0 && (
        <ul className={styles.list}>
          {data.stories.map((s) => (
            <li key={s.id}>
              <Link href={`/my-stories/${s.id}`} className={styles.listItem}>
                <p className={styles.eyebrow}>
                  <span>
                    <b>{s.code}</b> · {s.epic.name} · {s.projectName}
                  </span>
                  <span className={styles.pill}>{storyStatusText(s.status)}</span>
                </p>
                <p className={styles.listTitle}>{s.title}</p>
                <div className={styles.progress}>
                  <span>{s.progress.text}</span>
                  {s.progress.total > 0 && (
                    <span className={styles.bar} aria-hidden="true">
                      <span className={styles.barFill} style={{ display: 'block', width: `${progressWidth(s.progress)}%` }} />
                    </span>
                  )}
                </div>
                <p className={styles.muted} style={{ margin: 'var(--ds-space-2) 0 0' }}>
                  Your task{s.myTasks.length === 1 ? '' : 's'}: {s.myTasks.map((t) => `#${t.id} ${t.title} (${t.status})`).join(' · ')}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </AppShell>
  );
}
