// ECharts option builders. Pure functions of the derived table (see derive.js),
// so they can be unit-tested without a DOM. Two measures with different scales are
// never put on two y-scales of one plot: they get stacked panels sharing the x axis.

export const LIGHT = {
  surface: '#ffffff', ink: '#191919', ink2: '#666666', grid: '#e7e7e7', axis: '#c2c2c2',
  series: { dxy: '#257de0', gold: '#f47230', silver: '#00b894', usdkrw: '#f2a600', ratio: '#ee7fac', fng: '#191919' },
  fear: '#ec4647', greed: '#257de0', neutral: '#efefef',
};

export const META = {
  dxy: { label: '달러인덱스', digits: 2 },
  usdkrw: { label: '원/달러', digits: 2, unit: '원' },
  gold: { label: '금', digits: 1, unit: 'USD/oz' },
  silver: { label: '은', digits: 2, unit: 'USD/oz' },
  gold_silver_ratio: { label: '금은비', digits: 2 },
  fng: { label: 'Fear & Greed', digits: 1 },
};

export const FNG_ZONES = [
  { from: 0, to: 25, label: '극단적 공포' },
  { from: 25, to: 45, label: '공포' },
  { from: 45, to: 55, label: '중립' },
  { from: 55, to: 75, label: '탐욕' },
  { from: 75, to: 100, label: '극단적 탐욕' },
];

export function fngRating(v) {
  if (v === null || v === undefined) return '';
  const zone = FNG_ZONES.find((z) => v < z.to) ?? FNG_ZONES[FNG_ZONES.length - 1];
  return zone.label;
}

export function formatNumber(v, digits = 2) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '–';
  return v.toLocaleString('ko-KR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ---- layout ----------------------------------------------------------------

const TOP = 64;        // one-row (scrolling) legend + first panel title
const PANEL_H = 190;
const PANEL_GAP = 46;  // room for the next panel's title
const BOTTOM = 56;     // x-axis labels + zoom slider

export function chartHeight(option) {
  const last = [].concat(option.grid).at(-1);
  return last.top + last.height + BOTTOM;
}

/**
 * line(): one series definition.
 *   key    - column name in the table
 *   name   - legend / tooltip name
 *   color  - stroke colour
 *   style  - 'solid' | 'dashed' | 'dotted'
 *   filled - table.filled key whose 1s get "(직전값)" in the tooltip
 *   digits - decimals in tooltip and end label
 *   endLabel - show the last value at the line end (selective direct label)
 */
const line = (key, name, color, extra = {}) => ({ key, name, color, style: 'solid', digits: 2, ...extra });

function buildPanels(table, panels, theme, { markLines = {}, right = 84 } = {}) {
  const n = panels.length;
  // A lone panel takes the height of two, so every chart card lines up in the grid.
  const panelH = n === 1 ? 2 * PANEL_H + PANEL_GAP : PANEL_H;
  const grid = [], xAxis = [], yAxis = [], series = [], titles = [];
  const lookup = {};
  panels.forEach((panel, i) => {
    const top = TOP + i * (panelH + PANEL_GAP);
    grid.push({ left: 64, right, top, height: panelH });
    xAxis.push({
      type: 'category', gridIndex: i, data: table.dates, boundaryGap: false,
      axisLine: { lineStyle: { color: theme.axis } }, axisTick: { show: false },
      axisLabel: { show: i === n - 1, color: theme.ink2, hideOverlap: true },
      splitLine: { show: false },
    });
    yAxis.push({
      type: 'value', gridIndex: i, scale: true, name: panel.title, nameLocation: 'end',
      nameTextStyle: { color: theme.ink2, align: 'left', padding: [0, 0, 4, -56] },
      axisLabel: { color: theme.ink2 }, axisLine: { show: false },
      splitLine: { lineStyle: { color: theme.grid, type: 'solid', width: 1 } },
      ...(panel.yRange ?? {}),
    });
    panel.lines.forEach((l) => {
      lookup[l.name] = l;
      series.push({
        name: l.name, type: 'line', xAxisIndex: i, yAxisIndex: i,
        data: table.columns[l.key], showSymbol: false, connectNulls: false,
        lineStyle: { color: l.color, width: l.style === 'solid' ? 2 : 1.5, ...(l.style === 'solid' ? {} : { type: l.style }) },
        itemStyle: { color: l.color },
        emphasis: { disabled: true },
        endLabel: l.endLabel
          ? { show: true, color: theme.ink, fontWeight: 600, formatter: (p) => formatNumber(p.value, l.digits) }
          : { show: false },
        ...(markLines[l.key] ?? {}),
      });
    });
  });
  const allX = panels.map((_, i) => i);
  return {
    animation: false,
    backgroundColor: 'transparent',
    textStyle: { fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif' },
    legend: { type: 'scroll', top: 4, left: 56, right: 16, pageIconColor: theme.ink2, pageTextStyle: { color: theme.ink2 }, icon: 'path://M0,4 L16,4 L16,6 L0,6 Z', itemWidth: 16, itemHeight: 6, textStyle: { color: theme.ink2 } },
    grid, xAxis, yAxis, series, title: titles,
    axisPointer: { link: [{ xAxisIndex: 'all' }], lineStyle: { color: theme.axis } },
    tooltip: {
      trigger: 'axis', axisPointer: { type: 'line' }, confine: true,
      backgroundColor: theme.surface, borderColor: theme.grid, textStyle: { color: theme.ink },
      formatter: (params) => tooltipHtml(params, table, lookup, theme),
    },
    dataZoom: [
      { type: 'inside', xAxisIndex: allX, zoomOnMouseWheel: 'ctrl', moveOnMouseWheel: false, moveOnMouseMove: true },
      { type: 'slider', xAxisIndex: allX, height: 18, bottom: 8, showDetail: false, borderColor: theme.grid,
        textStyle: { color: theme.ink2 } },
    ],
  };
}

function tooltipHtml(params, table, lookup, theme) {
  const list = [].concat(params);
  if (!list.length) return '';
  const i = list[0].dataIndex;
  const rows = list.map((p) => {
    const l = lookup[p.seriesName] ?? {};
    const notes = [];
    if (l.filled && table.filled[l.filled]?.[i] === 1) notes.push('직전값');
    if (l.key === 'fng' && table.columns.fng_source?.[i] === 'archive') notes.push('아카이브');
    if (l.key === 'fng' && p.value !== null && p.value !== undefined) notes.push(fngRating(p.value));
    const dash = l.style === 'dashed' ? '4 3' : l.style === 'dotted' ? '1.5 2.5' : '';
    const key = `<svg width="16" height="8" aria-hidden="true"><line x1="0" y1="4" x2="16" y2="4" stroke="${esc(l.color ?? p.color)}" stroke-width="2"${dash ? ` stroke-dasharray="${dash}"` : ''}/></svg>`;
    const note = notes.length ? ` <span style="color:${theme.ink2}">(${esc(notes.join(', '))})</span>` : '';
    return `<div style="display:flex;align-items:center;gap:8px;line-height:1.6">${key}<strong>${esc(formatNumber(p.value, l.digits ?? 2))}</strong><span style="color:${theme.ink2}">${esc(p.seriesName)}</span>${note}</div>`;
  });
  return `<div style="font-size:12px"><div style="color:${theme.ink2};margin-bottom:2px">${esc(table.dates[i])}</div>${rows.join('')}</div>`;
}

const zeroLine = (theme) => ({
  markLine: { silent: true, symbol: 'none', lineStyle: { color: theme.axis, type: 'solid', width: 1 }, label: { show: false }, data: [{ yAxis: 0 }] },
});

// ---- the six visualisations ------------------------------------------------

export function viz1(table, { dxyN, goldM }, theme = LIGHT) {
  const c = theme.series;
  return buildPanels(table, [
    { title: '달러인덱스', lines: [
      line('dxy', '달러인덱스', c.dxy, { filled: 'dxy', endLabel: true }),
      line(`dxy_ma_${dxyN}`, `달러인덱스 ${dxyN}일 이평선`, c.dxy, { style: 'dashed' }),
    ] },
    { title: '금 (USD/oz)', lines: [
      line('gold', '금', c.gold, { filled: 'gold', digits: 1, endLabel: true }),
      line(`gold_ma_${goldM}`, `금 ${goldM}일 이평선`, c.gold, { style: 'dashed', digits: 1 }),
    ] },
  ], theme);
}

export function viz2(table, { mode, dxyN, goldM }, theme = LIGHT) {
  const c = theme.series;
  if (mode === 'pct') {
    const dk = `dxy_gap_pct_${dxyN}`;
    return buildPanels(table, [
      { title: '이평선 대비 이격률 (%)', lines: [
        line(dk, `달러인덱스 (${dxyN}일)`, c.dxy, { endLabel: true }),
        line(`gold_gap_pct_${goldM}`, `금 (${goldM}일)`, c.gold, { endLabel: true }),
      ] },
    ], theme, { markLines: { [dk]: zeroLine(theme) } });
  }
  const dk = `dxy_gap_${dxyN}`, gk = `gold_gap_${goldM}`;
  return buildPanels(table, [
    { title: `달러인덱스 − ${dxyN}일 이평선`, lines: [line(dk, `달러인덱스 차이 (${dxyN}일)`, c.dxy, { endLabel: true })] },
    { title: `금 − ${goldM}일 이평선 (USD/oz)`, lines: [line(gk, `금 차이 (${goldM}일)`, c.gold, { digits: 1, endLabel: true })] },
  ], theme, { markLines: { [dk]: zeroLine(theme), [gk]: zeroLine(theme) } });
}

export function viz3(table, theme = LIGHT) {
  const c = theme.series;
  return buildPanels(table, [
    { title: '금 (USD/oz)', lines: [line('gold', '금', c.gold, { filled: 'gold', digits: 1, endLabel: true })] },
    { title: '은 (USD/oz)', lines: [line('silver', '은', c.silver, { filled: 'silver', endLabel: true })] },
  ], theme);
}

export function viz4(table, theme = LIGHT) {
  const color = theme.series.ratio;
  return buildPanels(table, [
    { title: '금은비 (금 ÷ 은)', lines: [line('gold_silver_ratio', '금은비', color, { endLabel: true })] },
  ], theme, {
    markLines: {
      gold_silver_ratio: {
        markLine: {
          silent: true, symbol: 'none', lineStyle: { color: theme.ink2, type: 'solid', width: 1 },
          label: { color: theme.ink2, position: 'insideEndTop', formatter: (p) => `표시 구간 평균 ${formatNumber(p.value, 1)}` },
          data: [{ type: 'average' }],
        },
      },
    },
  });
}

export function viz5(table, theme = LIGHT) {
  const c = theme.series;
  return buildPanels(table, [
    { title: '달러인덱스', lines: [
      line('dxy', '달러인덱스', c.dxy, { filled: 'dxy', endLabel: true }),
      line('dxy_ma_1y', '달러인덱스 1년 이평선', c.dxy, { style: 'dashed' }),
      line('dxy_ma_3y', '달러인덱스 3년 이평선', c.dxy, { style: 'dotted' }),
    ] },
    { title: '원/달러 (원)', lines: [
      line('usdkrw', '원/달러', c.usdkrw, { filled: 'usdkrw', endLabel: true }),
      line('usdkrw_ma_1y', '원/달러 1년 이평선', c.usdkrw, { style: 'dashed' }),
      line('usdkrw_ma_3y', '원/달러 3년 이평선', c.usdkrw, { style: 'dotted' }),
    ] },
  ], theme);
}

export function viz6(table, theme = LIGHT) {
  const tint = [theme.fear, theme.fear, theme.neutral, theme.greed, theme.greed];
  const alpha = ['33', '14', '', '14', '33'];
  const option = buildPanels(table, [
    { title: 'CNN Fear & Greed', yRange: { min: 0, max: 100, scale: false, interval: 25 },
      lines: [line('fng', 'Fear & Greed', theme.series.fng, { filled: 'fng', digits: 1 })] },
  ], theme, { right: 96 });
  option.series[0].lineStyle.width = 1;
  option.legend = { show: false };
  option.series[0].markArea = {
    silent: true,
    label: { position: 'right', distance: 8, color: theme.ink2, fontSize: 11 },
    data: FNG_ZONES.map((z, i) => [
      { yAxis: z.from, name: z.label, itemStyle: { color: alpha[i] ? tint[i] + alpha[i] : tint[i], opacity: alpha[i] ? 1 : 0.6 } },
      { yAxis: z.to },
    ]),
  };
  return option;
}

// ---- summary cards ---------------------------------------------------------

function lastTwo(values, filled = []) {
  let last = -1, prev = -1;
  for (let i = values.length - 1; i >= 0; i--) {
    if (values[i] === null || values[i] === undefined || filled[i] === 1) continue;
    if (last < 0) last = i; else { prev = i; break; }
  }
  return [last, prev];
}

export function summaryCards(table) {
  return Object.entries(META).map(([key, meta]) => {
    const col = table.columns[key];
    // forward-filled days are not observations: the card shows the last real value and its date
    const filled = key === 'gold_silver_ratio'
      ? col.map((_, i) => (table.filled.gold?.[i] || table.filled.silver?.[i] ? 1 : 0))
      : table.filled[key] ?? [];
    const [last, prev] = lastTwo(col, filled);
    const value = last >= 0 ? col[last] : null;
    const change = last >= 0 && prev >= 0 ? col[last] - col[prev] : null;
    const changePct = change !== null && col[prev] !== 0 ? (change / col[prev]) * 100 : null;
    return { key, label: meta.label, digits: meta.digits, unit: meta.unit ?? '', value, change, changePct, date: last >= 0 ? table.dates[last] : null };
  });
}
