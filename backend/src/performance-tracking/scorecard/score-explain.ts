// CC-014 (26-11-2026): what the Scorecard side panel needs to explain a
// score - per metric: a plain one-sentence description, the minimum number
// of items for a score, and the bands in use. Display only: nothing here
// changes a score. Pure - no Nest/TypeORM imports.
import { addCalendarDays } from '../../performance-metrics/working-days';
import { mondayOf } from '../../weekly-status/weekly-status';
import { METRIC_TEXT, PAGE_METRICS, PageMetric } from '../metric-pages/metric-catalog';
import { PerMetricBands, minSampleFor } from './scoring';
import { TrackingMetric } from '../metrics/tracking-metrics';

// Scorecard-only metrics (no metric page). Same plain style as METRIC_TEXT;
// meaning from the header of ../metrics/tracking-metrics.ts.
const SCORECARD_ONLY_TEXT: Record<string, string> = {
  Q4: 'Defects found in production on your released tasks, per 10 of your tasks released.',
  Q5: 'The average score of the technical reviews written about your work.',
  P1: 'Of your releases, how many were signed off on staging on or before the release date.',
  P2: 'Of your releases, how many had a change ticket.',
  P3: 'Of your security fixes, how many passed their first check.',
  P4: 'How many of your security fixes missed their deadline.',
  L3: 'How often you first sent a task for review while a more urgent client task of yours was waiting.',
  L4: 'Of your tasks with a UAT result, how many the client passed the first time.',
  L5: 'The average client satisfaction score for releases with your tasks.',
};

// The Weekly-figures texts say "this week"; the Scorecard counts a rolling
// window, so the panel says "in the period" instead (the panel names it).
export function scorecardDescription(metric: string): string | null {
  const text = METRIC_TEXT[metric as PageMetric]?.definition ?? SCORECARD_ONLY_TEXT[metric] ?? null;
  return text ? text.replace(/\bthis week\b/g, 'in the period') : null;
}

export interface MetricExplain {
  description: string | null;
  minSample: number;
  bands: (number | null)[] | null;
  hasPage: boolean;
}

export function scoreExplain(
  metrics: string[],
  o: { minSample: number; releaseMinSample: number; securityMinSample: number; clientMinSample: number; c6MinSample: number | null; metricBands: PerMetricBands },
): Record<string, MetricExplain> {
  return Object.fromEntries(
    metrics.map((m) => [
      m,
      {
        description: scorecardDescription(m),
        minSample: m === 'C6' ? o.c6MinSample ?? o.minSample : minSampleFor(m as TrackingMetric, o.minSample, o.releaseMinSample, o.securityMinSample, o.clientMinSample),
        bands: (o.metricBands[m] as (number | null)[] | undefined) ?? null,
        hasPage: PAGE_METRICS.includes(m as PageMetric),
      },
    ]),
  );
}

// The metric pages show completed weeks only: the last completed week
// (Monday) on or before the snapshot day.
export function evidenceWeekFor(snapshotDate: string): string {
  const monday = mondayOf(snapshotDate);
  return addCalendarDays(monday, 6) <= snapshotDate ? monday : addCalendarDays(monday, -7);
}
