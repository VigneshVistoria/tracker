import { useEffect, useState } from 'react';
import styles from '../styles/nextStep.module.css';
import { apiFetch } from '../lib/api';
import { boxLabel, stepStates, toneClass, toneLabel } from '../lib/nextStep';

// [CC-023/024] "Your next step" at the top of the task page - for the developer, designer or QA
// the task is assigned to, and ([CC-023b]) for PM / Admin as "Developer's
// next step (what <assignee> sees)", while dev_next_step is on for the
// project (the backend decides; otherwise nothing shows). Display only.
// `refreshKey` changes when the task changes, so the step follows it.
export default function NextStepBox({ taskId, refreshKey }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    let live = true;
    apiFetch(`/dev-next-step/tasks/${taskId}`)
      .then((r) => live && setData(r))
      .catch(() => live && setData(null));
    return () => {
      live = false;
    };
  }, [taskId, refreshKey]);
  if (!data || !data.on) return null;
  const { step, steps } = data;
  const tone = toneClass(step.tone);
  return (
    <section className={`${styles.box} ${styles[tone]}`} aria-labelledby="next-step-title" aria-live="polite">
      <p className={styles.label}>
        {boxLabel(data)} · {toneLabel(step.tone)}
      </p>
      <h2 id="next-step-title" className={styles.title}>
        {step.title}
      </h2>
      {step.detail && <p className={styles.detail}>{step.detail}</p>}
      <p className={styles.stripTitle} id="steps-to-production">
        Steps to production
      </p>
      <ol className={styles.strip} aria-labelledby="steps-to-production">
        {stepStates(steps, step.current).map((s) => (
          <li
            key={s.n}
            className={`${styles.step} ${s.state === 'done' ? styles.stepDone : s.state === 'current' ? styles.stepCurrent : ''}`}
            aria-current={s.state === 'current' ? 'step' : undefined}
          >
            <span className={styles.n}>{s.state === 'done' ? '✓' : s.n}</span>
            {s.label}
            {s.state === 'done' && <span className="sr-only"> (done)</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}
