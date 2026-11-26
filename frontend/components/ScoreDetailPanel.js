import Link from 'next/link';
import Modal from './ui/Modal';
import Badge from './ui/Badge';
import styles from '../styles/scoreDetailPanel.module.css';
import { formatDate } from '../lib/formatDate';
import { bandText, countedText, noAccessText, notEnoughText, overallExplain } from '../lib/scoreExplain';

// CC-014 (26-11-2026): Scorecard side panel - why a competency or Overall
// score is what it is. Display only; the numbers come from the same card
// the table shows (official or preview).
//  target = { card, kind: 'competency' | 'overall', key? }
//  info   = the Scorecard list/person response (competencies, explain,
//           windowDays, snapshotDate, evidenceWeek, canOpenMetricPages)

function valueText(m) {
  if (m.value === null || m.value === undefined) return '-';
  if (m.unit === 'percent') return `${m.value}%`;
  if (m.unit === 'days') return `${m.value} working day${m.value === 1 ? '' : 's'}`;
  if (m.unit === 'rate') return `${m.value} per 10`;
  if (m.unit === 'score') return `${m.value} of 5`;
  return String(m.value);
}

function MetricRow({ m, ex, card, info }) {
  const counted = countedText(m);
  let status;
  if (m.state === 'baseline') status = <p className={styles.reason}>Baseline: no scores yet.</p>;
  else if (m.state === 'not_scored') status = <p className={styles.reason}>Shown only, never scored.</p>;
  else if (m.state === 'not_enough_data') status = <p className={styles.reason}>{notEnoughText(m, ex?.minSample)}</p>;
  else {
    const band = bandText(m.override ? m.computedScore : m.score, ex?.bands, m.unit, m.higherIsBetter);
    status = (
      <p className={styles.line}>
        {m.override ? (
          <>
            Score <strong>{m.score}</strong> / 5 <Badge tone="info">Overridden</Badge> (worked out: {m.computedScore ?? 'none'}
            {band ? `, band ${band}` : ''}). Reason: &quot;{m.override.reason}&quot;
          </>
        ) : (
          <>
            Score <strong>{m.score}</strong> / 5{band ? <> - band {band}</> : m.unit === 'score' ? ' - the average, rounded' : ''}
          </>
        )}
      </p>
    );
  }
  const link =
    info.canOpenMetricPages && ex?.hasPage && info.evidenceWeek
      ? { pathname: `/performance-tracking/metrics/${m.metric}`, query: { week: info.evidenceWeek, person: card.userId } }
      : null;
  return (
    <li className={styles.metric}>
      <div className={styles.metricHead}>
        <span className={styles.metricName}>
          <strong>{m.metric}</strong> {m.label}
        </span>
        <span className={styles.metricValue}>{valueText(m)}</span>
      </div>
      {ex?.description && <p className={styles.description}>{ex.description}</p>}
      {counted && m.state !== 'baseline' && <p className={styles.line}>Counted: {counted}.</p>}
      {status}
      {link && (
        // CC-017: opens in a new tab, same URL and filters.
        <Link href={link} className={styles.evidenceLink} target="_blank" rel="noopener">
          {m.metric} evidence for {card.name}, week of {formatDate(info.evidenceWeek)}
          <span className="sr-only"> (opens in a new tab)</span>
        </Link>
      )}
    </li>
  );
}

export default function ScoreDetailPanel({ target, info, preview, onClose }) {
  if (!target) return null;
  const { card, kind } = target;
  const period = info.snapshotDate ? `Counted over the ${info.windowDays} days up to ${formatDate(info.snapshotDate)}` : null;
  const comp = kind === 'competency' ? info.competencies.find((c) => c.key === target.key) : null;
  const title = kind === 'overall' ? `${card.name} · Overall` : `${card.name} · ${comp?.label}`;
  const cardComp = comp ? card.competencies.find((c) => c.key === comp.key) : null;
  const metrics = comp ? comp.metrics.map((code) => card.metrics.find((m) => m.metric === code)).filter(Boolean) : [];
  const scoredInComp = metrics.filter((m) => m.score !== null && m.score !== undefined);
  const o = kind === 'overall' ? overallExplain(card) : null;

  return (
    <Modal open onClose={onClose} title={title} size="side">
      {preview && <p className={styles.preview}>Preview – not official.</p>}
      {period && <p className={styles.period}>{period} (P1-P4, L4 and L5 use their own longer windows).</p>}

      {card.state === 'baseline' && <p className={styles.reason}>Baseline: no scores yet. Scores start when the Baseline ends.</p>}
      {card.state === 'no_access' && (
        <p className={styles.summary}>
          {noAccessText(card)} A person is measured only with an active account, at least one login, and the project assigned.
        </p>
      )}

      {kind === 'overall' && card.state !== 'baseline' && card.state !== 'no_access' && (
        <section>
          <p className={styles.summary}>
            {o.average === null ? (
              <>Not enough data: none of the {o.total} competencies has a score yet.</>
            ) : (
              <>
                Overall <strong>{card.overall}</strong> / 5 = the average of the competency scores: ({o.sumText}) ÷ {o.used.length} = {o.average}.
              </>
            )}
          </p>
          <p className={styles.line}>
            <strong>
              Based on {o.used.length} of {o.total} competencies.
            </strong>
          </p>
          <ul className={styles.compList}>
            {o.used.map((c) => (
              <li key={c.key}>
                {c.label}: <strong>{c.score}</strong> / 5 - used
              </li>
            ))}
            {o.skipped.map((c) => (
              <li key={c.key} className={styles.skipped}>
                {c.label}: not enough data - left out
              </li>
            ))}
          </ul>
          <p className={styles.line}>Click a competency score in the table to see its measures.</p>
        </section>
      )}

      {kind === 'competency' && comp && card.state !== 'no_access' && (
        <section>
          {card.state !== 'baseline' && (
            <p className={styles.summary}>
              {cardComp?.score === null || cardComp?.score === undefined ? (
                <>Not enough data: none of these measures has a score yet. The reasons are below.</>
              ) : (
                <>
                  {comp.label} <strong>{cardComp.score}</strong> / 5 = the average of its scored measures: (
                  {scoredInComp.map((m) => m.score).join(' + ')}) ÷ {scoredInComp.length}.
                </>
              )}
            </p>
          )}
          <ul className={styles.metricList}>
            {metrics.map((m) => (
              <MetricRow key={m.metric} m={m} ex={info.explain?.[m.metric]} card={card} info={info} />
            ))}
          </ul>
        </section>
      )}
    </Modal>
  );
}
