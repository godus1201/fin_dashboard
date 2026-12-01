export function toCsv(table) {
  const keys = Object.keys(table.columns);
  const cell = (v) => (v === null || v === undefined ? '' : String(v));
  const rows = table.dates.map((d, i) => [d, ...keys.map((k) => cell(table.columns[k][i]))].join(','));
  return ['date', ...keys].join(',') + '\n' + rows.join('\n') + '\n';
}
