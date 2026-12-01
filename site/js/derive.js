// Turn the pipeline payload into the table every chart and the CSV read from.
import { sma, gap, gapPct, ratio } from './indicators.js';

export const MA_1Y = 252;
export const MA_3Y = 756;

/**
 * Moving averages are computed over the full payload (warm-up included) and the
 * result is then cut to payload.window, so every column covers the same dates.
 */
export function deriveTable(payload, { dxyN, goldM }) {
  const s = payload.series;
  const dxyMa = sma(s.dxy, dxyN);
  const goldMa = sma(s.gold, goldM);
  const full = {
    dxy: s.dxy,
    usdkrw: s.usdkrw,
    gold: s.gold,
    silver: s.silver,
    fng: s.fng,
    fng_source: payload.fng_source,
    [`dxy_ma_${dxyN}`]: dxyMa,
    [`dxy_gap_${dxyN}`]: gap(s.dxy, dxyMa),
    [`dxy_gap_pct_${dxyN}`]: gapPct(s.dxy, dxyMa),
    [`gold_ma_${goldM}`]: goldMa,
    [`gold_gap_${goldM}`]: gap(s.gold, goldMa),
    [`gold_gap_pct_${goldM}`]: gapPct(s.gold, goldMa),
    gold_silver_ratio: ratio(s.gold, s.silver),
    dxy_ma_1y: sma(s.dxy, MA_1Y),
    dxy_ma_3y: sma(s.dxy, MA_3Y),
    usdkrw_ma_1y: sma(s.usdkrw, MA_1Y),
    usdkrw_ma_3y: sma(s.usdkrw, MA_3Y),
  };
  const from = payload.dates.indexOf(payload.window.start);
  const to = payload.dates.indexOf(payload.window.end) + 1;
  const cut = (arr) => arr.slice(from, to);
  const columns = Object.fromEntries(Object.entries(full).map(([k, v]) => [k, cut(v)]));
  const filled = Object.fromEntries(Object.entries(payload.filled).map(([k, v]) => [k, cut(v)]));
  return { dates: cut(payload.dates), columns, filled };
}
