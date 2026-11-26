// Metric pages (CC-009 Part B, 26-11-2026): plain-text helpers, tested in
// lib/__tests__/metricPage.test.mjs.

const unitText = (v, unit) => (unit === 'percent' ? `${v}%` : unit === 'days' ? `${v} working day${v === 1 ? '' : 's'}` : unit === 'rate' ? `${v} per 10` : String(v));

// Per-metric bands: thresholds for scores 5, 4, 3, 2, 1 (last may be null),
// "at or above" when higher is better, "at or below" otherwise; meeting
// none scores 0. Returns [{ score, text }] from 5 down to 0.
export function bandRows(values, unit, higherIsBetter) {
  if (!values) return [];
  const cmp = higherIsBetter ? 'or more' : 'or less';
  const rows = [];
  for (let i = 0; i < 5; i++) {
    const v = values[i];
    if (v === null || v === undefined) {
      rows.push({ score: 5 - i, text: `anything else (${higherIsBetter ? 'below' : 'above'} ${unitText(values[i - 1], unit)})` });
      rows.push({ score: 0, text: 'never - there is no 0 band' });
      return rows;
    }
    rows.push({ score: 5 - i, text: `${unitText(v, unit)} ${cmp}` });
  }
  rows.push({ score: 0, text: `${higherIsBetter ? 'below' : 'above'} ${unitText(values[4], unit)}` });
  return rows;
}

// Five text inputs -> the bands to send. The last may be blank (= null).
// Returns { bands } or { error }.
export function parseBands(inputs) {
  if (!Array.isArray(inputs) || inputs.length !== 5) return { error: 'Give 5 thresholds.' };
  const out = [];
  for (let i = 0; i < 5; i++) {
    const raw = String(inputs[i] ?? '').trim();
    if (raw === '') {
      if (i === 4) {
        out.push(null);
        continue;
      }
      return { error: `Score ${5 - i} needs a threshold.` };
    }
    const n = Number(raw);
    if (!Number.isFinite(n)) return { error: `Score ${5 - i}: "${raw}" is not a number.` };
    out.push(n);
  }
  return { bands: out };
}

// One data-capture line, e.g. "Risk flags raised: 3" or "... : 71 of 317".
export function capturedText(item) {
  return `${item.label}: ${item.count}${item.of !== null && item.of !== undefined ? ` of ${item.of}` : ''}${item.count === 0 ? ' - none recorded' : ''}`;
}
