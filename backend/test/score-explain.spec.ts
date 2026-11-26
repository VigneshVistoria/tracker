// CC-014 (26-11-2026): Scorecard side panel data - display only.
import { evidenceWeekFor, scoreExplain, scorecardDescription } from '../src/performance-tracking/scorecard/score-explain';
import { TRACKING_METRICS } from '../src/performance-tracking/metrics/tracking-metrics';

describe('Scorecard score explain (pure)', () => {
  it('every scorecard metric has a plain description that never says "this week"', () => {
    for (const m of [...TRACKING_METRICS, 'C6']) {
      const d = scorecardDescription(m);
      expect([m, !!d]).toEqual([m, true]);
      expect([m, /this week/.test(d!)]).toEqual([m, false]);
    }
    expect(scorecardDescription('D1')).toBe('Of your tasks QA passed in the period, how many you sent to QA on or before the due date.');
  });

  it('minimum sample, bands and page link per metric', () => {
    const ex = scoreExplain(['D1', 'C3', 'P1', 'Q5', 'C6'], {
      minSample: 5, releaseMinSample: 3, securityMinSample: 3, clientMinSample: 3, c6MinSample: 4,
      metricBands: { D1: [95, 85, 70, 50, null], C6: [95, 85, 70, 50, null] },
    });
    expect(ex.D1).toMatchObject({ minSample: 5, bands: [95, 85, 70, 50, null], hasPage: true });
    expect(ex.C3.minSample).toBe(1);
    expect(ex.P1).toMatchObject({ minSample: 3, hasPage: false });
    expect(ex.Q5.bands).toBeNull();
    expect(ex.C6).toMatchObject({ minSample: 4, hasPage: true });
  });

  it('evidence week = last completed Monday-Sunday week on or before the snapshot day', () => {
    expect(evidenceWeekFor('2026-11-26')).toBe('2026-11-16'); // Thursday -> the week before
    expect(evidenceWeekFor('2026-11-22')).toBe('2026-11-16'); // Sunday -> its own week
    expect(evidenceWeekFor('2026-11-23')).toBe('2026-11-16'); // Monday -> the week before
  });
});
