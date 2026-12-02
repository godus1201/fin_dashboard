// Turn the pipeline payload into the table every chart and the CSV read from.
import { sma, gap, gapPct, ratio, ffill } from './indicators.js';

export const MA_1Y = 252;
export const MA_3Y = 756;

/**
 * Moving averages are computed over the full payload (warm-up included) and the
 * result is then cut to payload.window, so every column covers the same dates.
 */
export function deriveTable(payload, { dxyN, goldM, ratioK = 200 }) {
  const s = payload.series;
  // Averages run over a forward-filled copy, so a data hole (e.g. a 3-week gap in
  // 2008 USD/KRW) does not blank a 3-year average for 3 years. Raw values stay as-is.
  const ma = (values, n) => sma(ffill(values), n);
  const dxyMa = ma(s.dxy, dxyN);
  const goldMa = ma(s.gold, goldM);
  const goldSilver = ratio(s.gold, s.silver);
  const full = {
    dxy: s.dxy,
    usdkrw: s.usdkrw,
    gold: s.gold,
    silver: s.silver,
    fng: s.fng,
    fng_source: payload.fng_source,
    spx: s.spx,
    [`dxy_ma_${dxyN}`]: dxyMa,
    [`dxy_gap_${dxyN}`]: gap(s.dxy, dxyMa),
    [`dxy_gap_pct_${dxyN}`]: gapPct(s.dxy, dxyMa),
    [`gold_ma_${goldM}`]: goldMa,
    [`gold_gap_${goldM}`]: gap(s.gold, goldMa),
    [`gold_gap_pct_${goldM}`]: gapPct(s.gold, goldMa),
    gold_silver_ratio: goldSilver,
    [`gold_silver_ratio_ma_${ratioK}`]: ma(goldSilver, ratioK),
    dxy_ma_1y: ma(s.dxy, MA_1Y),
    dxy_ma_3y: ma(s.dxy, MA_3Y),
    usdkrw_ma_1y: ma(s.usdkrw, MA_1Y),
    usdkrw_ma_3y: ma(s.usdkrw, MA_3Y),
  };
  const from = payload.dates.indexOf(payload.window.start);
  const to = payload.dates.indexOf(payload.window.end) + 1;
  const cut = (arr) => arr.slice(from, to);
  const columns = Object.fromEntries(Object.entries(full).map(([k, v]) => [k, cut(v)]));
  const filled = Object.fromEntries(Object.entries(payload.filled).map(([k, v]) => [k, cut(v)]));
  const dates = cut(payload.dates);
  const live = payload.live
    ? { ...payload.live, rows: payload.live.rows.map((r) => ({ ...r, index: dates.indexOf(r.date) })) }
    : null;
  return { dates, columns, filled, live };
}

/** The snapshot row (마감 or 실시간) shown at table index i, or null for a daily (closed) row. */
export function liveRow(table, i) {
  return table.live?.rows.find((r) => r.index === i) ?? null;
}

/**
 * Append the snapshot rows (site/data/live.json) as provisional last rows: the session that
 * last closed (closed = true, before the daily run adds it) and the session in progress.
 * Only rows dated after the last day of the daily data are used; with none, the payload
 * comes back unchanged with live = null.
 */
export function mergeLive(payload, live) {
  const rows = (live?.rows ?? [])
    .filter((r) => r.date && r.date > payload.window.end)
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  if (!rows.length) return { ...payload, live: null };
  const keys = Object.keys(payload.series);
  return {
    ...payload,
    dates: [...payload.dates, ...rows.map((r) => r.date)],
    window: { ...payload.window, end: rows.at(-1).date },
    series: Object.fromEntries(keys.map((k) => [k, [...payload.series[k], ...rows.map((r) => r.values?.[k] ?? null)]])),
    filled: Object.fromEntries(Object.entries(payload.filled).map(([k, v]) => [k, [...v, ...rows.map(() => 0)]])),
    fng_source: [...payload.fng_source, ...rows.map(() => 'live')],
    live: {
      as_of: live.as_of,
      rows: rows.map((r) => ({ date: r.date, closed: Boolean(r.closed), estimated: r.estimated ?? [] })),
    },
  };
}
