import { bandScore } from '../src/performance-tracking/scorecard/scoring';
import { BANDED_METRICS, CAPTURE_SOURCES, METRIC_TEXT, PAGE_METRICS, bandsProblem, scoreWithBands, seedBands } from '../src/performance-tracking/metric-pages/metric-catalog';
import { TRACKING_METRICS } from '../src/performance-tracking/metrics/tracking-metrics';

// CC-009 Part B (26-11-2026): per-metric bands 0-5, seeded from the shared
// lists so that NO score changes until someone edits them.
describe('Metric pages - per-metric bands (pure)', () => {
  const shared = { percentBands: [95, 85, 70, 50], breachBands: [0, 1, 2, 3] };
  const values = [...Array.from({ length: 1001 }, (_, i) => i / 10), 0.01, 4.99, 5.01, 49.99, 50.01, 94.99, 95.01, 150, 1000];

  it('seeded bands give exactly the old score for every banded metric and value', () => {
    for (const m of BANDED_METRICS.filter((x) => x !== 'C6')) {
      const metric = m as (typeof TRACKING_METRICS)[number];
      for (const v of values) {
        expect([metric, v, scoreWithBands(metric, v, seedBands(metric, shared))]).toEqual([metric, v, bandScore(metric, v, shared)]);
        expect(bandScore(metric, v, shared, { [metric]: seedBands(metric, shared) })).toBe(bandScore(metric, v, shared));
      }
    }
  });

  it('seeds: percent up, Q3 as 100 minus, counts as breach bands; also from edited shared lists', () => {
    expect(seedBands('D2', shared)).toEqual([95, 85, 70, 50, null]);
    expect(seedBands('Q3', shared)).toEqual([5, 15, 30, 50, null]);
    expect(seedBands('C2', shared)).toEqual([0, 1, 2, 3, null]);
    expect(seedBands('D1', { percentBands: [90, 80, 60, 40], breachBands: [1, 2, 4, 8] })).toEqual([90, 80, 60, 40, null]);
  });

  it('a fifth threshold makes a 0 band', () => {
    expect(scoreWithBands('D2', 40, [95, 85, 70, 50, 30])).toBe(1);
    expect(scoreWithBands('D2', 29.99, [95, 85, 70, 50, 30])).toBe(0);
    expect(scoreWithBands('C2', 5, [0, 1, 2, 3, 5])).toBe(1);
    expect(scoreWithBands('C2', 6, [0, 1, 2, 3, 5])).toBe(0);
    expect(scoreWithBands('Q3', 60, [5, 15, 30, 50, 75])).toBe(1);
    expect(scoreWithBands('Q3', 80, [5, 15, 30, 50, 75])).toBe(0);
    expect(bandScore('D2', 10, shared, { D2: [95, 85, 70, 50, 30] })).toBe(0);
  });

  it('validation', () => {
    expect(bandsProblem('D2', [95, 85, 70, 50, null])).toBeNull();
    expect(bandsProblem('D2', [95, 85, 70, 50, 30])).toBeNull();
    expect(bandsProblem('D2', [95, 85, 70, 50])).toMatch(/5 thresholds/);
    expect(bandsProblem('D2', [95, 95, 70, 50, null])).toMatch(/lower than the one before/);
    expect(bandsProblem('D2', [101, 85, 70, 50, null])).toMatch(/between 0 and 100/);
    expect(bandsProblem('C2', [0, 1, 2, 3, 5])).toBeNull();
    expect(bandsProblem('C2', [0, 1, 1, 3, 5])).toMatch(/higher than the one before/);
    expect(bandsProblem('O3', [0.5, 1.25, 2, 3, null])).toBeNull();
    expect(bandsProblem('O3', [0.555, 1, 2, 3, null])).toMatch(/2 decimals/);
    expect(bandsProblem('D2', [95, null, 70, 50, 30])).toMatch(/numbers/);
    expect(bandsProblem('O5', [0, 1, 2, 3, null])).toMatch(/never scored|not scored/);
    expect(bandsProblem('L1', [95, 85, 70, 50, null])).toMatch(/not scored/);
  });

  // CC-011 (26-11-2026): the D1/Q1/Q2 pages returned 500 - qaPending used
  // only $1 and $2 but is always given 3 parameters.
  it('every data-capture query uses exactly $1, $2 and $3; every page source exists', () => {
    for (const [key, src] of Object.entries(CAPTURE_SOURCES)) {
      expect([key, [...new Set(src.sql.match(/\$\d+/g))].sort()]).toEqual([key, ['$1', '$2', '$3']]);
    }
    for (const code of PAGE_METRICS) {
      const text = METRIC_TEXT[code];
      expect([code, !!text]).toEqual([code, true]);
      for (const key of text!.sources) expect([code, key, !!CAPTURE_SOURCES[key]]).toEqual([code, key, true]);
    }
  });

  // CC-013 (26-11-2026): plain-English texts - one sentence of at most 20
  // words, 2-4 "How it is measured" bullets, one of them an example.
  it('every page text is short and plain', () => {
    for (const code of PAGE_METRICS) {
      const t = METRIC_TEXT[code]!;
      expect([code, t.definition.split(/\s+/).length <= 20]).toEqual([code, true]);
      expect([code, t.measured.length >= 2 && t.measured.length <= 4]).toEqual([code, true]);
      expect([code, t.measured.some((m) => /Example:/.test(m))]).toEqual([code, true]);
      expect([code, /\b(in force|submission|ratio|coverage window|n\/a)\b/i.test([t.definition, ...t.measured].join(' '))]).toEqual([code, false]);
    }
  });

  // CC-015 (26-11-2026): tags + "To get a value:" (the user's tagging).
  it('every page has a tag and a one-sentence "To get a value"', () => {
    const person = PAGE_METRICS.filter((c) => METRIC_TEXT[c]!.automation === 'depends');
    expect(person).toEqual(['D1', 'Q1', 'Q2', 'Q3', 'C4', 'O4', 'O5']);
    expect(PAGE_METRICS.filter((c) => METRIC_TEXT[c]!.notScored)).toEqual(['O5', 'L1', 'L2']);
    for (const code of PAGE_METRICS) {
      const t = METRIC_TEXT[code]!.toGetValue;
      expect([code, !!t && t.split(/\s+/).length <= 20 && t.endsWith('.')]).toEqual([code, true]);
    }
  });
});
