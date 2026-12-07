// ECharts option builders. Pure functions of the derived table (see derive.js),
// so they can be unit-tested without a DOM.
// Charts 1, 2, 3 and 6 put two measures on one plot with a left and a right y axis
// (the user asked for this explicitly). Y axes show labels only, no axis line.

import { liveRow } from './derive.js';

export const LIGHT = {
  surface: '#ffffff', ink: '#191919', ink2: '#666666', grid: '#e7e7e7', axis: '#c2c2c2',
  series: {
    dxy: '#257de0', gold: '#b8860b', silver: '#6e6e6e', usdkrw: '#f2a600',
    ratio: '#ee7fac', fng: '#191919', spx: '#008a17',
  },
  crisis: 'rgba(150, 150, 150, 0.18)',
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
 *   axis   - 0 = left y axis, 1 = right y axis (dual-axis panels only)
 *   filled - table.filled key whose 1s get "(직전값)" in the tooltip
 *   digits - decimals in tooltip and end label
 *   endLabel - show the last value at the line end (single-axis panels only)
 */
const line = (key, name, color, extra = {}) => ({ key, name, color, style: 'solid', axis: 0, digits: 2, ...extra });

// ---- log scale -------------------------------------------------------------
// ECharts' own log axis only ticks at powers of ten, which is useless for a range like
// DXY 70–120. Log-scaled lines are therefore drawn as log10(value) on a value axis whose
// ticks are placed on round numbers (customValues) and labelled with the real value.

const round = (v) => Number(v.toPrecision(12));

/** Round tick values for a log axis covering [lo, hi]. */
export function logTicks(lo, hi) {
  if (!(lo > 0) || !(hi >= lo)) return [];
  // Across less than ~half a decade, evenly spaced round numbers read best.
  for (const mantissas of (hi / lo < 3 ? [] : [[1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 5], [1]])) {
    const ticks = [];
    for (let k = Math.floor(Math.log10(lo)); k <= Math.ceil(Math.log10(hi)); k++) {
      for (const m of mantissas) {
        const v = round(m * 10 ** k);
        if (v >= lo && v <= hi) ticks.push(v);
      }
    }
    if (ticks.length > 10) continue;
    if (ticks.length >= 3) return ticks;
    break;
  }
  // narrow range: evenly spaced round numbers still sit at their true log positions
  const raw = (hi - lo) / 5 || hi / 10;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
  const ticks = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) ticks.push(round(v));
  return ticks;
}

const formatTick = (v) => round(v).toLocaleString('ko-KR', { maximumFractionDigits: 2 });
const toLog = (values) => values.map((v) => (v !== null && v !== undefined && v > 0 ? Math.log10(v) : null));

function extent(table, keys, from = 0, to = table.dates.length - 1) {
  let lo = Infinity, hi = -Infinity;
  for (const k of keys) {
    const col = table.columns[k];
    for (let i = from; i <= to; i++) {
      const v = col[i];
      if (v !== null && v !== undefined && v > 0) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    }
  }
  return [lo, hi];
}

function logAxisLabels(table, keys, from, to) {
  const values = logTicks(...extent(table, keys, from, to)).map(Math.log10);
  return { axisLabel: { customValues: values }, axisTick: { customValues: values } };
}

/** yAxis updates (one per y axis, {} for linear ones) for the visible index range. */
export function logAxisTicks(option, table, from, to) {
  return option.yAxis.map((_, idx) => {
    const spec = option._logAxes.find((a) => a.axisIndex === idx);
    return spec ? logAxisLabels(table, spec.keys, from, to) : {};
  });
}

const symmetric = {
  min: (v) => -Math.max(Math.abs(v.min), Math.abs(v.max)),
  max: (v) => Math.max(Math.abs(v.min), Math.abs(v.max)),
};

/**
 * panels: [{ title, lines, yRange? }]                            single y axis
 *         [{ axes: [{ title, color, range? }, { ... }], lines }] left + right y axes
 */
function buildPanels(table, panels, theme, { markLines = {} } = {}) {
  const n = panels.length;
  // A lone panel takes the height of two, so every chart card lines up in the grid.
  const panelH = n === 1 ? 2 * PANEL_H + PANEL_GAP : PANEL_H;
  const grid = [], xAxis = [], yAxis = [], series = [], logAxes = [];
  const lookup = {};
  panels.forEach((panel, i) => {
    const dualAxis = Boolean(panel.axes);
    const top = TOP + i * (panelH + PANEL_GAP);
    grid.push({ left: 64, right: dualAxis ? 72 : 84, top, height: panelH });
    xAxis.push({
      type: 'category', gridIndex: i, data: table.dates, boundaryGap: false,
      axisLine: { lineStyle: { color: theme.axis } }, axisTick: { show: false },
      axisLabel: { show: i === n - 1, color: theme.ink2, hideOverlap: true },
      splitLine: { show: false },
    });
    const axisDefs = panel.axes ?? [{ title: panel.title, range: panel.yRange }];
    const firstAxis = yAxis.length;
    axisDefs.forEach((a, k) => {
      const right = k === 1;
      const axisIndex = yAxis.length;
      const keys = panel.lines.filter((l) => (dualAxis ? l.axis : 0) === k).map((l) => l.key);
      const log = a.log ? logAxisLabels(table, keys) : null;
      if (log) logAxes.push({ axisIndex, keys });
      yAxis.push({
        type: 'value', gridIndex: i, position: right ? 'right' : 'left', scale: true,
        name: a.title, nameLocation: 'end',
        nameTextStyle: { color: theme.ink2, align: right ? 'right' : 'left', padding: right ? [0, -56, 4, 0] : [0, 0, 4, -56] },
        axisLabel: { color: theme.ink2, ...(log ? { ...log.axisLabel, formatter: (v) => formatTick(10 ** v) } : {}) },
        axisTick: { show: false, ...(log ? log.axisTick : {}) },
        axisLine: { show: false },
        splitLine: { show: !right, lineStyle: { color: theme.grid, type: 'solid', width: 1 } },
        ...(a.range ?? {}),
      });
    });
    panel.lines.forEach((l) => {
      lookup[l.name] = l;
      const onLog = Boolean(axisDefs[dualAxis ? l.axis : 0].log);
      series.push({
        name: l.name, type: 'line', xAxisIndex: i, yAxisIndex: firstAxis + (dualAxis ? l.axis : 0),
        data: onLog ? toLog(table.columns[l.key]) : table.columns[l.key], showSymbol: false, connectNulls: false,
        lineStyle: { color: l.color, width: l.style === 'solid' ? 2 : 1.5, ...(l.style === 'solid' ? {} : { type: l.style }) },
        itemStyle: { color: l.color },
        emphasis: { disabled: true },
        endLabel: l.endLabel && !dualAxis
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
    legend: {
      type: 'scroll', top: 4, left: 56, right: 16, pageIconColor: theme.ink2, pageTextStyle: { color: theme.ink2 },
      icon: 'path://M0,4 L16,4 L16,6 L0,6 Z', itemWidth: 16, itemHeight: 6, textStyle: { color: theme.ink2 },
    },
    grid, xAxis, yAxis, series, _logAxes: logAxes,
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
    const row = liveRow(table, i);
    if (row) {
      notes.push(row.closed ? '마감' : '실시간');
      if (row.estimated.includes(l.key)) notes.push('선물 기준 추정');
    }
    if (l.key === 'fng' && p.value !== null && p.value !== undefined) notes.push(fngRating(p.value));
    const dash = l.style === 'dashed' ? '4 3' : l.style === 'dotted' ? '1.5 2.5' : '';
    const key = `<svg width="16" height="8" aria-hidden="true"><line x1="0" y1="4" x2="16" y2="4" stroke="${esc(l.color ?? p.color)}" stroke-width="2"${dash ? ` stroke-dasharray="${dash}"` : ''}/></svg>`;
    const note = notes.length ? ` <span style="color:${theme.ink2}">(${esc(notes.join(', '))})</span>` : '';
    const value = l.key ? table.columns[l.key][i] : p.value;   // real value, also on log axes
    return `<div style="display:flex;align-items:center;gap:8px;line-height:1.6">${key}<strong>${esc(formatNumber(value, l.digits ?? 2))}</strong><span style="color:${theme.ink2}">${esc(p.seriesName)}</span>${note}</div>`;
  });
  return `<div style="font-size:12px"><div style="color:${theme.ink2};margin-bottom:2px">${esc(table.dates[i])}</div>${rows.join('')}</div>`;
}

const zeroLine = (theme) => ({
  markLine: { silent: true, symbol: 'none', lineStyle: { color: theme.axis, type: 'solid', width: 1 }, label: { show: false }, data: [{ yAxis: 0 }] },
});

// ---- the six visualisations ------------------------------------------------

/** Chart 1 draws the moving averages whose lengths are entered above chart 2. */
export function viz1(table, { dxyN, goldM }, theme = LIGHT) {
  const c = theme.series;
  return buildPanels(table, [{
    axes: [{ title: '달러인덱스 (로그)', color: c.dxy, log: true }, { title: '금 (USD/oz, 로그)', color: c.gold, log: true }],
    lines: [
      line('dxy', '달러인덱스', c.dxy, { filled: 'dxy' }),
      line(`dxy_ma_${dxyN}`, `달러인덱스 ${dxyN}일 이평선`, c.dxy, { style: 'dashed' }),
      line('gold', '금', c.gold, { filled: 'gold', digits: 1, axis: 1 }),
      line(`gold_ma_${goldM}`, `금 ${goldM}일 이평선`, c.gold, { style: 'dashed', digits: 1, axis: 1 }),
    ],
  }], theme);
}

export function viz2(table, { mode, dxyN, goldM }, theme = LIGHT) {
  const c = theme.series;
  const pct = mode === 'pct';
  const dk = pct ? `dxy_gap_pct_${dxyN}` : `dxy_gap_${dxyN}`;
  const gk = pct ? `gold_gap_pct_${goldM}` : `gold_gap_${goldM}`;
  // Both axes are symmetric around zero, so the two zero lines coincide.
  return buildPanels(table, [{
    axes: [
      { title: pct ? '달러인덱스 이격률 (%)' : `달러인덱스 − ${dxyN}일선`, color: c.dxy, range: symmetric },
      { title: pct ? '금 이격률 (%)' : `금 − ${goldM}일선 (USD/oz)`, color: c.gold, range: symmetric },
    ],
    lines: [
      line(dk, `달러인덱스 (${dxyN}일)`, c.dxy),
      line(gk, `금 (${goldM}일)`, c.gold, { axis: 1, digits: pct ? 2 : 1 }),
    ],
  }], theme, { markLines: { [dk]: zeroLine(theme) } });
}

export function viz3(table, theme = LIGHT) {
  const c = theme.series;
  return buildPanels(table, [{
    axes: [{ title: '금 (USD/oz, 로그)', color: c.gold, log: true }, { title: '은 (USD/oz, 로그)', color: c.silver, log: true }],
    lines: [
      line('gold', '금', c.gold, { filled: 'gold', digits: 1 }),
      line('silver', '은', c.silver, { filled: 'silver', axis: 1 }),
    ],
  }], theme);
}

export function viz4(table, { ratioK }, theme = LIGHT) {
  const color = theme.series.ratio;
  return buildPanels(table, [{
    title: '금은비 (금 ÷ 은)',
    lines: [
      line('gold_silver_ratio', '금은비', color, { endLabel: true }),
      line(`gold_silver_ratio_ma_${ratioK}`, `금은비 ${ratioK}일 이평선`, color, { style: 'dashed' }),
    ],
  }], theme, {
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

/** Map crisis periods onto the table's dates; periods outside the data are dropped. */
export function crisisAreas(dates, crises) {
  const out = [];
  for (const c of crises) {
    const s = dates.find((d) => d >= c.start);
    const e = [...dates].reverse().find((d) => d <= c.end);
    if (s && e && s <= e) out.push([{ xAxis: s, name: c.label }, { xAxis: e }]);
  }
  return out;
}

export function viz6(table, { crises = [] } = {}, theme = LIGHT) {
  const c = theme.series;
  const option = buildPanels(table, [{
    axes: [
      { title: 'Fear & Greed', color: c.fng, range: { min: 0, max: 100, scale: false, interval: 25 } },
      { title: 'S&P 500 (로그)', color: c.spx, log: true },
    ],
    lines: [
      line('fng', 'Fear & Greed', c.fng, { filled: 'fng', digits: 1 }),
      line('spx', 'S&P 500', c.spx, { filled: 'spx', axis: 1 }),
    ],
  }], theme);
  const [fng, spx] = option.series;
  fng.lineStyle.width = 1;
  fng.markLine = {
    silent: true, symbol: 'none', label: { show: false },
    lineStyle: { color: theme.axis, type: 'solid', width: 1 },
    data: FNG_ZONES.slice(1).map((z) => ({ yAxis: z.from })),
  };
  spx.markArea = {
    silent: true, label: { show: false },
    itemStyle: { color: theme.crisis },
    data: crisisAreas(table.dates, crises),
  };
  return option;
}

// ---- summary cards ---------------------------------------------------------

export function cardMovement(change) {
  if (change > 0) return { direction: 'up', arrow: '↑' };
  if (change < 0) return { direction: 'down', arrow: '↓' };
  return null;
}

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
    const row = last >= 0 ? liveRow(table, last) : null;
    return {
      key, label: meta.label, digits: meta.digits, unit: meta.unit ?? '', value, change, changePct,
      date: last >= 0 ? table.dates[last] : null,
      live: Boolean(row), closed: Boolean(row?.closed), estimated: Boolean(row?.estimated.includes(key)),
    };
  });
}
