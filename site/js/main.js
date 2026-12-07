import { deriveTable, liveRow, mergeLive } from './derive.js';
import { toCsv } from './csv.js';
import { parseWindowInput } from './indicators.js';
import {
  LIGHT, META, viz1, viz2, viz3, viz4, viz5, viz6, summaryCards, cardMovement, chartHeight, formatNumber, fngRating, logAxisTicks,
} from './charts.js';

const echarts = window.echarts;
const GROUP = 'macro';
const VIZ_SOURCES = {           // which raw series each chart depends on (for stale badges)
  viz1: ['dxy', 'gold'], viz2: ['dxy', 'gold'], viz3: ['gold', 'silver'],
  viz4: ['gold', 'silver'], viz5: ['dxy', 'usdkrw'], viz6: ['fng', 'spx'],
};
const CARD_SOURCES = { dxy: ['dxy'], usdkrw: ['usdkrw'], gold: ['gold'], silver: ['silver'], gold_silver_ratio: ['gold', 'silver'], fng: ['fng'] };
const SERIES_VAR = { dxy: '--series-dxy', usdkrw: '--series-usdkrw', gold: '--series-gold', silver: '--series-silver', gold_silver_ratio: '--series-ratio', fng: '--series-fng' };

const state = { base: null, live: null, payload: null, table: null, crises: [], dxyN: 20, goldM: 20, ratioK: 100, mode: 'pct', zoom: { start: 0, end: 100 } };
const DEFAULT_RANGE = '1';   // 1Y
const charts = {};
const options = {};   // last option built per chart (knows which y axes are log scale)

const $ = (sel) => document.querySelector(sel);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  for (const c of children) node.append(c);
  return node;
};

function readTheme() {
  const cs = getComputedStyle($('.viz-root'));
  const v = (name) => cs.getPropertyValue(name).trim();
  return {
    ...LIGHT,
    surface: v('--surface-1'), ink: v('--text-primary'), ink2: v('--text-secondary'), grid: v('--grid'), axis: v('--axis'),
    series: { dxy: v('--series-dxy'), gold: v('--series-gold'), silver: v('--series-silver'), usdkrw: v('--series-usdkrw'), ratio: v('--series-ratio'), fng: v('--series-fng'), spx: v('--series-spx') },
    crisis: v('--crisis'),
  };
}

function buildOption(id, theme) {
  const t = state.table;
  const opts = { dxyN: state.dxyN, goldM: state.goldM };
  switch (id) {
    case 'viz1': return viz1(t, opts, theme);
    case 'viz2': return viz2(t, { ...opts, mode: state.mode }, theme);
    case 'viz3': return viz3(t, theme);
    case 'viz4': return viz4(t, { ratioK: state.ratioK }, theme);
    case 'viz5': return viz5(t, theme);
    case 'viz6': return viz6(t, { crises: state.crises }, theme);
    default: throw new Error(id);
  }
}

function renderCharts(ids = Object.keys(VIZ_SOURCES)) {
  const theme = readTheme();
  for (const id of ids) {
    const option = buildOption(id, theme);
    for (const dz of option.dataZoom) Object.assign(dz, state.zoom);
    const node = document.getElementById(id);
    node.style.height = `${chartHeight(option)}px`;
    if (!charts[id]) {
      charts[id] = echarts.init(node);
      charts[id].group = GROUP;
      charts[id].on('datazoom', () => {
        const dz = charts[id].getOption().dataZoom[0];
        state.zoom = { start: dz.start, end: dz.end };
        markRange(null);
        scheduleLogTicks();
      });
    }
    options[id] = option;
    charts[id].resize();
    charts[id].setOption(option, { notMerge: true });
  }
  echarts.connect(GROUP);
  updateLogTicks();
}

// Log axes tick on round numbers inside the visible range, so re-tick after every zoom.
let logTicksPending = false;
function scheduleLogTicks() {
  if (logTicksPending) return;
  logTicksPending = true;
  requestAnimationFrame(() => { logTicksPending = false; updateLogTicks(); });
}

function updateLogTicks() {
  const n = state.table.dates.length;
  const from = Math.max(0, Math.floor((state.zoom.start / 100) * (n - 1)));
  const to = Math.min(n - 1, Math.ceil((state.zoom.end / 100) * (n - 1)));
  for (const [id, option] of Object.entries(options)) {
    if (option._logAxes.length) charts[id].setOption({ yAxis: logAxisTicks(option, state.table, from, to) });
  }
}

function renderCards() {
  const box = $('#cards');
  box.replaceChildren();
  const stale = new Set(state.payload.stale);
  const cs = getComputedStyle($('.viz-root'));
  for (const c of summaryCards(state.table)) {
    const label = el('div', { className: 'label' });
    const key = el('span', { className: 'key' });
    key.style.background = cs.getPropertyValue(SERIES_VAR[c.key]).trim();
    label.append(key, c.label);
    if (CARD_SOURCES[c.key].some((k) => stale.has(k))) label.append(el('span', { className: 'badge', textContent: '갱신 실패' }));
    const movement = cardMovement(c.change);
    const value = el('div', { className: 'value' });
    const price = el('span', { className: 'price', textContent: formatNumber(c.value, c.digits) });
    if (movement) {
      price.classList.add(`price-${movement.direction}`);
      const arrow = el('span', { className: 'price-arrow', textContent: movement.arrow });
      arrow.setAttribute('aria-hidden', 'true'); // the delta below already includes the sign
      price.append(arrow);
    }
    value.append(price);
    if (c.key === 'fng') value.append(el('small', { textContent: fngRating(c.value) }));
    else if (c.unit) value.append(el('small', { textContent: c.unit }));
    const sign = c.change > 0 ? '+' : c.change < 0 ? '−' : '';
    const base = c.live ? '전일 종가 대비' : '전일 대비';
    const delta = c.change === null ? `${base} –`
      : `${base} ${sign}${formatNumber(Math.abs(c.change), c.digits)} (${sign}${formatNumber(Math.abs(c.changePct), 2)}%)`;
    const estimated = c.estimated ? ' · 선물 기준 추정' : '';
    const when = c.live ? `${liveLabel(c)} · ${liveTime()} 기준${estimated}` : c.date ? `기준일 ${c.date}` : '';
    box.append(el('div', { className: `tile${c.live ? ' live' : ''}` }, label, value,
      el('div', { className: 'delta', textContent: delta }),
      el('div', { className: 'date', textContent: when })));
  }
}

function renderBadges() {
  const stale = new Set(state.payload.stale);
  for (const [id, keys] of Object.entries(VIZ_SOURCES)) {
    const header = document.querySelector(`[data-viz="${id}"] > header`);
    header.querySelector('.badge')?.remove();
    if (keys.some((k) => stale.has(k))) header.querySelector('h2').after(el('span', { className: 'badge', textContent: '갱신 실패' }));
  }
}

function renderTable() {
  const t = state.table;
  const cols = [
    ['dxy', '달러인덱스', 2], ['usdkrw', '원/달러', 2], ['gold', '금', 1], ['silver', '은', 2],
    ['gold_silver_ratio', '금은비', 2], [`gold_silver_ratio_ma_${state.ratioK}`, `금은비 ${state.ratioK}일선`, 2], ['fng', 'F&G', 1], ['spx', 'S&P 500', 2],
    [`dxy_gap_pct_${state.dxyN}`, `DXY 이격률(${state.dxyN}일) %`, 2], [`gold_gap_pct_${state.goldM}`, `금 이격률(${state.goldM}일) %`, 2],
    ['dxy_ma_1y', 'DXY 1년선', 2], ['usdkrw_ma_1y', '원/달러 1년선', 2],
  ];
  const head = el('tr', {}, el('th', { textContent: '날짜', scope: 'col' }), ...cols.map(([, h]) => el('th', { textContent: h, scope: 'col' })));
  const rows = [];
  for (let i = t.dates.length - 1; i >= Math.max(0, t.dates.length - 30); i--) {
    const row = liveRow(t, i);
    rows.push(el('tr', {}, el('td', { textContent: row ? `${t.dates[i]} (${liveLabel(row)})` : t.dates[i] }), ...cols.map(([k, , d]) => {
      const filled = t.filled[k]?.[i] === 1;
      return el('td', { textContent: formatNumber(t.columns[k][i], d) + (filled ? ' *' : ''), className: filled ? 'filled' : '' });
    })));
  }
  $('#table').replaceChildren(el('thead', {}, head), el('tbody', {}, ...rows));
}

function renderMeta() {
  const p = state.payload;
  const generated = new Date(p.generated_at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'short' });
  const live = !p.live ? '' : p.live.rows.map((r) => (r.closed
    ? ` · ${r.date} 값은 마감 시세(${liveTime()} 기준, 종가 데이터 반영 전)`
    : ` · ${r.date} 값은 실시간 시세(${liveTime()} 기준, 평일 약 10분마다 갱신)`)).join('');
  $('#asof').textContent = `기간 ${p.window.start} ~ ${p.window.end} · 종가 데이터 갱신 ${generated} (한국시간)${live}`;
  const names = { spx: 'S&P 500' };
  $('#sources').replaceChildren(...Object.entries(p.sources).map(([k, s]) => el('li', { textContent: `${META[k]?.label ?? names[k] ?? k}: ${s}` })));
}

// A snapshot row of the session that last closed (before the daily run adds it) is 마감, not 실시간.
function liveLabel(row) {
  return row.closed ? '마감' : '실시간';
}

function liveTime() {
  return new Date(state.payload.live.as_of).toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit' });
}

// GitHub Pages caches files for 10 minutes; a unique query string always gets the latest deploy.
const fresh = (path) => fetch(`${path}?t=${Date.now()}`, { cache: 'no-store' });
const fetchLive = () => fresh('data/live.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);

function recompute() {
  const t0 = performance.now();
  state.payload = mergeLive(state.base, state.live);
  state.table = deriveTable(state.payload, { dxyN: state.dxyN, goldM: state.goldM, ratioK: state.ratioK });
  return t0;
}

function markRange(range) {
  for (const b of document.querySelectorAll('[data-range]')) b.setAttribute('aria-pressed', String(b.dataset.range === range));
}

function rangeStart(range) {
  const dates = state.table.dates;
  if (range === 'all') return 0;
  const last = new Date(dates[dates.length - 1]);
  last.setFullYear(last.getFullYear() - Number(range));
  const cutoff = last.toISOString().slice(0, 10);
  const idx = dates.findIndex((d) => d >= cutoff);
  return (Math.max(0, idx) / (dates.length - 1)) * 100;
}

function applyRange(range) {
  const start = rangeStart(range);
  state.zoom = { start, end: 100 };
  for (const c of Object.values(charts)) c.dispatchAction({ type: 'dataZoom', start, end: 100 });
  markRange(range);
}

function bindWindowInput(id, key, onValid) {
  const input = document.getElementById(id);
  const field = input.closest('.field');
  const err = document.getElementById(`${id}-err`);
  let timer;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const r = parseWindowInput(input.value);
      field.classList.toggle('invalid', !r.ok);
      input.setAttribute('aria-invalid', String(!r.ok));
      err.textContent = r.ok ? '' : `${r.error} (현재 ${state[key]}일 유지)`;
      if (r.ok && r.value !== state[key]) { state[key] = r.value; onValid(); }
    }, 200);
  });
}

function onWindowChange(ids) {
  const t0 = recompute();
  renderCharts(ids);
  renderTable();
  window.__lastRenderMs = performance.now() - t0;
}

function renderCrisisCaption() {
  const box = $('#crisis-caption');
  if (!state.crises.length) { box.textContent = ''; return; }
  const items = state.crises.map((c) => `${c.label} (${c.start} ~ ${c.end})`).join(', ');
  box.replaceChildren(el('span', { className: 'swatch' }), `회색 구간: 주요 금융시장 위기 — ${items}`);
}

function downloadCsv() {
  const blob = new Blob([toCsv(state.table)], { type: 'text/csv;charset=utf-8' });
  const a = el('a', { href: URL.createObjectURL(blob), download: `macro-brief_${state.payload.window.end}_N${state.dxyN}_M${state.goldM}_K${state.ratioK}.csv` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function main() {
  try {
    if (!echarts) throw new Error('차트 라이브러리(ECharts)를 불러오지 못했습니다.');
    const res = await fresh('data/dashboard.json');
    if (!res.ok) throw new Error(`데이터 파일을 불러오지 못했습니다 (HTTP ${res.status}).`);
    state.base = await res.json();
    state.live = await fetchLive();   // optional: today's intraday snapshot
    // crisis periods are optional: the chart still renders without them
    state.crises = await fetch('data/crises.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : [])).catch(() => []);
  } catch (e) {
    const box = $('#load-error');
    box.textContent = e.message;
    box.hidden = false;
    $('#asof').textContent = '';
    return;
  }
  recompute();
  renderMeta();
  renderCards();
  renderBadges();
  state.zoom = { start: rangeStart(DEFAULT_RANGE), end: 100 };   // open on the last year
  markRange(DEFAULT_RANGE);
  renderCharts();
  renderTable();
  renderCrisisCaption();

  bindWindowInput('dxyN', 'dxyN', () => onWindowChange(['viz1', 'viz2']));   // chart 1 shows the same MAs
  bindWindowInput('goldM', 'goldM', () => onWindowChange(['viz1', 'viz2']));
  bindWindowInput('ratioK', 'ratioK', () => onWindowChange(['viz4']));
  for (const b of document.querySelectorAll('[data-range]')) b.addEventListener('click', () => applyRange(b.dataset.range));
  for (const b of document.querySelectorAll('[data-mode]')) {
    b.addEventListener('click', () => {
      state.mode = b.dataset.mode;
      for (const o of document.querySelectorAll('[data-mode]')) o.setAttribute('aria-pressed', String(o === b));
      renderCharts(['viz2']);
    });
  }
  $('#csv').addEventListener('click', downloadCsv);
  window.addEventListener('resize', () => Object.values(charts).forEach((c) => c.resize()));
  // The snapshot is redeployed about every 10 minutes on weekdays; pick it up while the page stays open.
  setInterval(async () => {
    const live = await fetchLive();
    if (!live || live.as_of === state.live?.as_of) return;
    state.live = live;
    recompute();
    renderMeta();
    renderCards();
    renderCharts();
    renderTable();
  }, 5 * 60 * 1000);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { renderCards(); renderCharts(); });
}

main();
