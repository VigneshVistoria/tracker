import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import AppShell from '../../components/AppShell';
import LoadingState from '../../components/ui/LoadingState';
import { StoryDetail } from '../../components/requirements/StoryWhatToBuild';
import req from '../../styles/requirements.module.css';
import forms from '../../styles/issues.module.css';
import { apiFetch } from '../../lib/api';
import { redirectToSignIn } from '../../lib/session';

// [CC-022] One user story, read-only: the story, acceptance criteria with
// QA results, tasks with assignee and due date, SRS requirements. A
// developer can open only stories behind their own tasks (else "not found").
export default function StoryPage() {
  const router = useRouter();
  const [story, setStory] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!router.isReady) return;
    if (!localStorage.getItem('user')) {
      redirectToSignIn(router);
      return;
    }
    apiFetch(`/requirements/story-view/stories/${Number(router.query.id)}`)
      .then(setStory)
      .catch((err) => setError(err.status === 404 ? 'This story is not available to you - only stories behind your own tasks can be opened.' : err.message));
  }, [router.isReady, router.query.id]);

  return (
    <AppShell>
      <p style={{ margin: '0 0 var(--ds-space-3)' }}>
        <Link href="/my-stories">← My stories</Link>
      </p>
      {story && (
        <div className={req.header}>
          <h1 className={req.title}>
            {story.code} · {story.title}
          </h1>
          <p className={req.subtitle}>
            {story.projectName} · {story.epic.code} {story.epic.name}
          </p>
        </div>
      )}
      {error && (
        <div className={forms.error} role="alert">
          {error}
        </div>
      )}
      {!story && !error && <LoadingState />}
      {story && <StoryDetail story={story} headingLevel={2} />}
    </AppShell>
  );
}
