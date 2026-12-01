import { useEffect, useState } from 'react';
import Link from 'next/link';
import styles from '../../styles/storyView.module.css';
import { apiFetch } from '../../lib/api';
import { dueText, progressWidth, resultTone, storyStatusText, taskOwnerText } from '../../lib/storyView';

// [CC-022] "What to build": one user story in plain English, read-only.
// Used on the task page (TaskStories below) and on the story page
// (pages/my-stories/[id].js). `headingLevel` keeps the page outline right.
export function StoryDetail({ story, headingLevel = 2, showOpenLink = false }) {
  const H = `h${headingLevel}`;
  const H2 = `h${headingLevel + 1}`;
  const s = story;
  return (
    <section className={styles.card} aria-labelledby={`story-${s.id}-title`}>
      <p className={styles.eyebrow}>
        <span>
          <b>{s.code}</b> · {s.epic.name}
        </span>
        <span className={styles.pill}>{storyStatusText(s.status)}</span>
        {showOpenLink && <Link href={`/my-stories/${s.id}`}>Open the story page</Link>}
      </p>
      <H id={`story-${s.id}-title`} className={styles.cardTitle}>
        What to build
      </H>
      <p className={styles.sentence}>{s.sentence}</p>

      <div className={styles.section}>
        <H2 className={styles.sectionTitle}>Done when QA can confirm all of these</H2>
        <div className={styles.progress} style={{ marginBottom: 'var(--ds-space-3)' }}>
          <span>{s.progress.text}</span>
          {s.progress.total > 0 && (
            <span className={styles.bar} aria-hidden="true">
              <span className={styles.barFill} style={{ display: 'block', width: `${progressWidth(s.progress)}%` }} />
            </span>
          )}
        </div>
        {s.criteria.length === 0 ? (
          <p className={styles.muted}>No acceptance criteria written yet - ask the BA or PM.</p>
        ) : (
          <ol className={styles.criteria}>
            {s.criteria.map((c) => (
              <li key={c.position} className={styles.criterion}>
                <span>
                  {c.text}
                  {c.reason && <span className={styles.reason}>QA: {c.reason}</span>}
                </span>
                <span className={`${styles.pill} ${resultTone(c.result) ? styles[resultTone(c.result)] : ''}`}>{c.resultText}</span>
              </li>
            ))}
          </ol>
        )}
      </div>

      {s.openQuestions.length > 0 && (
        <div className={styles.section}>
          <H2 className={styles.sectionTitle}>Still open with the client</H2>
          <ul className={styles.plain}>
            {s.openQuestions.map((q) => (
              <li key={q.number}>
                <span className={styles.code}>#{q.number}</span>
                {q.question}
              </li>
            ))}
          </ul>
        </div>
      )}

      {s.requirements.length > 0 && (
        <div className={styles.section}>
          <H2 className={styles.sectionTitle}>From the SRS</H2>
          <ul className={styles.plain}>
            {s.requirements.map((r) => (
              <li key={r.code}>
                <span className={styles.code}>{r.code}</span>
                {r.text}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className={styles.section}>
        <H2 className={styles.sectionTitle}>Tasks for this story</H2>
        {s.tasks.length === 0 ? (
          <p className={styles.muted}>No tasks linked yet.</p>
        ) : (
          <ul className={styles.plain}>
            {s.tasks.map((t) => (
              <li key={t.id} className={t.current ? styles.current : undefined}>
                <span className={styles.taskRow}>
                  <span>
                    {t.mine ? <Link href={`/tasks/${t.id}`}>#{t.id} {t.title}</Link> : `#${t.id} ${t.title}`}
                    {t.current && <span className={styles.muted}> (this task)</span>}
                  </span>
                  <span className={styles.muted}>
                    {t.work} · {taskOwnerText(t)} · {t.status} · {dueText(t.dueDate)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <p className={styles.muted} style={{ marginTop: 'var(--ds-space-5)', marginBottom: 0 }}>
        Business analyst: {s.baOwner || 'not set'} · {s.srs.name} v{s.srs.version}
      </p>
    </section>
  );
}

// Task page: the stories behind this task. Shows nothing when the
// dev_story_view switch is off or there is no linked story.
export default function TaskStories({ taskId }) {
  const [stories, setStories] = useState([]);
  useEffect(() => {
    let live = true;
    apiFetch(`/requirements/story-view/tasks/${taskId}`)
      .then((r) => live && setStories(r.stories || []))
      .catch(() => live && setStories([]));
    return () => {
      live = false;
    };
  }, [taskId]);
  if (!stories.length) return null;
  return (
    <div id="what-to-build">
      {stories.map((s) => (
        <StoryDetail key={s.id} story={s} headingLevel={2} showOpenLink />
      ))}
    </div>
  );
}
