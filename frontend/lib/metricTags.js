// CC-015 (26-11-2026): the tags a metric gets in the Weekly figures legend
// and on its metric page. automation 'depends' = "Needs a person".
export function metricTags(info) {
  if (!info || !info.automation) return [];
  const tags = [info.automation === 'depends' ? 'Needs a person' : 'Automatic'];
  if (info.notScored) tags.push('Not scored');
  return tags;
}
