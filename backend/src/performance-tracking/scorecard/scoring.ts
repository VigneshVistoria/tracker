// Performance Tracking B3 (2026-10-30, fast-track plan approved by the
// user) - turning the nightly rows (../metrics/) into 1-5 scores. Pure -
// no Nest/TypeORM imports.
//
//  * A person's rows from every tracked project are combined: percent
//    metrics by adding numerators and denominators, counts by adding, O1/O2
//    (working days) as a sample-weighted average, O3 as total chases per
//    chasesPerTasks tasks due, Q4 as total escaped defects per
//    escapedPerTasks tasks released. Only rows from projects past their Baseline
//    count; if a person has none yet, the card says "Baseline - no scores
//    yet" and shows no score at all.
//  * Below the minimum sample (shared setting, default 5) a metric says
//    "Not enough data" and has no score.
//  * Bands (settings): percent metrics 5/4/3/2 at or above each of
//    percentBands (default 95/85/70/50), else 1 - for "lower is better"
//    percents (Q3 reopen rate) on 100 minus the value. Counts, working days
//    and rates where lower is better: 5/4/3/2 at or below each of
//    breachBands (default 0/1/2/3), else 1.
//  * O5 (self-initiated improvements) is shown as a count and not scored:
//    no band makes sense for "more is better" with no ceiling (default,
//    for the Technical Director to review).
//  * Competency score = the average of its scored metrics; overall = the
//    average of the competency scores. One decimal.
//  * A Technical Director override replaces one metric's score (reason
//    required, audited); the computed score is kept and shown next to it.
import { METRIC_INFO, TrackingMetric, TRACKING_METRICS } from '../metrics/tracking-metrics';
import { Bands as MetricBands, scoreWithBands } from '../metric-pages/metric-catalog';

export const COMPETENCIES: Record<string, { label: string; metrics: TrackingMetric[] }> = {
  D: { label: 'Delivery', metrics: ['D1', 'D2', 'D3', 'D4'] },
  Q: { label: 'Quality', metrics: ['Q1', 'Q2', 'Q3', 'Q4', 'Q5'] },
  P: { label: 'Process', metrics: ['P1', 'P2', 'P3', 'P4'] },
  C: { label: 'Collaboration', metrics: ['C1', 'C2', 'C3', 'C4', 'C5'] },
  O: { label: 'Ownership', metrics: ['O1', 'O2', 'O3', 'O4', 'O5'] },
  L: { label: 'Client focus', metrics: ['L1', 'L2', 'L3', 'L4', 'L5'] },
};

// L1 / L2 (Requirement ID / Client impact) are optional since 2026-11-12
// (the user's decision): still recorded and shown, never scored, so a blank
// field can't lower anyone's Client focus or overall score.
export const UNSCORED_METRICS: TrackingMetric[] = ['O5', 'L1', 'L2'];

// 'no_access' (CC-018): the person is not measured - see ../measured-access.ts.
export type MetricState = 'scored' | 'baseline' | 'not_enough_data' | 'not_scored' | 'no_access';

export interface SnapshotRowLike {
  projectId: number;
  userId: number;
  metric: string;
  phase: 'baseline' | 'scoring';
  value: number | null;
  numerator: number | null;
  denominator: number | null;
  sample: number;
  details: Record<string, any>;
}

export interface Bands {
  percentBands: number[];
  breachBands: number[];
}

export interface ActiveOverride {
  id: number;
  metric: string;
  overrideScore: number;
  originalScore: number | null;
  reason: string;
  createdByUserId: number;
  createdAt: Date;
  effectiveFrom: string;
}

export interface MetricScore {
  metric: TrackingMetric;
  label: string;
  unit: string;
  higherIsBetter: boolean;
  state: MetricState;
  value: number | null;
  sample: number;
  numerator: number | null;
  denominator: number | null;
  computedScore: number | null;
  score: number | null;
  override: ActiveOverride | null;
  projects: number[];
}

export interface PersonScorecard {
  userId: number;
  // 'baseline' = no project of theirs is past its Baseline yet.
  state: 'baseline' | 'scored' | 'not_enough_data' | 'no_access';
  // CC-018: why a 'no_access' card is not measured.
  noAccessReason?: 'never_logged_in' | 'not_assigned';
  overall: number | null;
  competencies: Array<{ key: string; label: string; score: number | null }>;
  metrics: MetricScore[];
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;

// CC-009 Part B (26-11-2026): a metric with its own bands (0-5) uses them;
// otherwise the shared lists below (1-5).
export type PerMetricBands = Partial<Record<string, MetricBands>>;

export function bandScore(metric: TrackingMetric, value: number, bands: Bands, perMetric?: PerMetricBands): number {
  const info = METRIC_INFO[metric];
  const own = perMetric?.[metric];
  if (own && info.unit !== 'score') return scoreWithBands(metric, value, own);
  if (info.unit === 'percent') {
    const v = info.higherIsBetter ? value : 100 - value;
    const i = bands.percentBands.findIndex((b) => v >= b);
    return i === -1 ? 1 : 5 - i;
  }
  // Q5 technical review is already a 1-5 score.
  if (info.unit === 'score') return Math.min(5, Math.max(1, Math.round(value)));
  const i = bands.breachBands.findIndex((b) => value <= b);
  return i === -1 ? 1 : 5 - i;
}

// Q5 (2 reviews a month) and C3 (4 weekly deadlines in a 28-day window)
// never reach the shared minimum: one is enough. P1/P2 have their own
// minimum number of releases (setting releaseMinSample, default 3); P3 of
// verified security fixes (securityMinSample, default 3); P4 (SLA
// breaches) is shown from one finding due; L4/L5 have their own
// (clientMinSample, default 3).
export const RELEASE_METRICS: TrackingMetric[] = ['P1', 'P2'];
export const CLIENT_METRICS: TrackingMetric[] = ['L4', 'L5'];
export const minSampleFor = (metric: TrackingMetric, minSample: number, releaseMinSample = 3, securityMinSample = 3, clientMinSample = 3) =>
  RELEASE_METRICS.includes(metric)
    ? releaseMinSample
    : CLIENT_METRICS.includes(metric)
      ? clientMinSample
      : metric === 'P3'
        ? securityMinSample
      : METRIC_INFO[metric].unit === 'score' || metric === 'C3' || metric === 'P4'
        ? 1
        : minSample;

// Person-level metrics (C3): every tracked project carries the same row,
// so the scorecard takes one (the largest sample) instead of adding them.
export const PERSON_LEVEL_METRICS: TrackingMetric[] = ['C3'];

// One metric for one person, from their rows in the scoring phase.
export function combineRows(metric: TrackingMetric, rows: SnapshotRowLike[]): { value: number | null; sample: number; numerator: number | null; denominator: number | null } {
  if (rows.length === 0) return { value: null, sample: 0, numerator: null, denominator: null };
  if (PERSON_LEVEL_METRICS.includes(metric) && rows.length > 1) rows = [[...rows].sort((a, b) => b.sample - a.sample)[0]];
  const sum = (k: 'numerator' | 'denominator' | 'sample' | 'value') => rows.reduce((s, r) => s + Number(r[k] ?? 0), 0);
  const sample = sum('sample');
  const info = METRIC_INFO[metric];
  if (info.unit === 'percent') {
    const n = sum('numerator');
    const d = sum('denominator');
    return { value: d > 0 ? r2((n / d) * 100) : null, sample, numerator: n, denominator: d };
  }
  // Rates (O3 chases, Q4 escaped defects): total per `perTasks` tasks.
  if (info.unit === 'rate') {
    const n = sum('numerator');
    const d = sum('denominator');
    const per = Number(rows[0].details?.perTasks ?? 10);
    return { value: d > 0 ? r2((n / d) * per) : null, sample, numerator: n, denominator: d };
  }
  if (info.unit === 'days' || info.unit === 'score') {
    const valued = rows.filter((r) => r.value !== null && r.sample > 0);
    const w = valued.reduce((s, r) => s + r.sample, 0);
    return { value: w > 0 ? r2(valued.reduce((s, r) => s + Number(r.value) * r.sample, 0) / w) : null, sample, numerator: null, denominator: null };
  }
  // Counts.
  return { value: sum('value'), sample, numerator: sum('numerator'), denominator: null };
}

// CC-012 (26-11-2026) "Preview scores": the rows collected so far scored as
// if their Baseline were over - in memory only, never stored.
export function asPreviewRows<T extends { phase: 'baseline' | 'scoring' }>(rows: T[]): T[] {
  return rows.map((r) => ({ ...r, phase: 'scoring' as const }));
}

export function scorePerson(
  userId: number,
  rows: SnapshotRowLike[],
  options: { bands: Bands; metricBands?: PerMetricBands; minSample: number; releaseMinSample?: number; securityMinSample?: number; clientMinSample?: number; overrides: ActiveOverride[] },
): PersonScorecard {
  const mine = rows.filter((r) => r.userId === userId);
  const scoring = mine.filter((r) => r.phase === 'scoring');
  const inBaseline = mine.length > 0 && scoring.length === 0;
  const metrics: MetricScore[] = TRACKING_METRICS.map((metric) => {
    const info = METRIC_INFO[metric];
    const list = scoring.filter((r) => r.metric === metric);
    const combined = combineRows(metric, list);
    const override = options.overrides.find((o) => o.metric === metric) ?? null;
    let state: MetricState;
    let computed: number | null = null;
    if (inBaseline) state = 'baseline';
    else if (UNSCORED_METRICS.includes(metric)) state = 'not_scored';
    else if (combined.value === null || combined.sample < minSampleFor(metric, options.minSample, options.releaseMinSample, options.securityMinSample, options.clientMinSample)) state = 'not_enough_data';
    else {
      state = 'scored';
      computed = bandScore(metric, combined.value, options.bands, options.metricBands);
    }
    // An override applies only where a score is shown at all (never in
    // Baseline, never on an unscored metric).
    const applies = override && !inBaseline && !UNSCORED_METRICS.includes(metric);
    return {
      metric,
      label: info.label,
      unit: info.unit,
      higherIsBetter: info.higherIsBetter,
      state: applies && state === 'not_enough_data' ? 'scored' : state,
      value: inBaseline ? null : combined.value,
      sample: combined.sample,
      numerator: inBaseline ? null : combined.numerator,
      denominator: inBaseline ? null : combined.denominator,
      computedScore: computed,
      score: applies ? override!.overrideScore : computed,
      override: applies ? override : null,
      projects: [...new Set(list.map((r) => r.projectId))],
    };
  });
  const competencies = Object.entries(COMPETENCIES).map(([key, c]) => {
    const scores = metrics.filter((m) => c.metrics.includes(m.metric) && m.score !== null).map((m) => m.score!);
    return { key, label: c.label, score: scores.length ? r1(scores.reduce((s, x) => s + x, 0) / scores.length) : null };
  });
  const scored = competencies.filter((c) => c.score !== null).map((c) => c.score!);
  return {
    userId,
    state: inBaseline ? 'baseline' : scored.length ? 'scored' : 'not_enough_data',
    overall: scored.length ? r1(scored.reduce((s, x) => s + x, 0) / scored.length) : null,
    competencies,
    metrics,
  };
}
