import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveTable, MA_1Y, MA_3Y } from '../site/js/derive.js';

function payload(warm = 1000, win = 10) {
  const n = warm + win;
  const dates = Array.from({ length: n }, (_, i) => new Date(Date.UTC(2020, 0, 1) + i * 86400000).toISOString().slice(0, 10));
  const seq = Array.from({ length: n }, (_, i) => i);
  return {
    window: { start: dates[warm], end: dates[n - 1] },
    warmup_days: warm,
    dates,
    series: {
      dxy: seq.map(i => 100 + i), usdkrw: seq.map(i => 1000 + i), gold: seq.map(i => 2000 + i),
      silver: seq.map(() => 25), fng: seq.map(i => (i < warm ? null : 50)), spx: seq.map(() => 4000),
    },
    filled: { dxy: seq.map(() => 0), usdkrw: seq.map(() => 0), gold: seq.map(() => 0), silver: seq.map(() => 0), fng: seq.map(() => 0), spx: seq.map(() => 0) },
    fng_source: seq.map(i => (i < warm ? null : 'cnn')),
  };
}

test('constants', () => { assert.equal(MA_1Y, 252); assert.equal(MA_3Y, 756); });

test('deriveTable slices to window after computing with warm-up', () => {
  const p = payload();
  const t = deriveTable(p, { dxyN: 200, goldM: 50, ratioK: 20 });
  assert.equal(t.dates.length, 10);
  assert.equal(t.dates[0], p.window.start);
  // dxy = 100 + i ; first window row i = 1000 ; mean of i = 801..1000 -> 100 + 900.5
  assert.equal(t.columns.dxy_ma_200[0], 1000.5);
  assert.equal(t.columns.dxy_gap_200[0], 1100 - 1000.5);
  assert.ok(Math.abs(t.columns.dxy_gap_pct_200[0] - (1100 / 1000.5 - 1) * 100) < 1e-12);
  assert.equal(t.columns.gold_ma_50[0], 2000 + 975.5);
  assert.notEqual(t.columns.dxy_ma_3y[0], null);
  assert.equal(t.columns.gold_silver_ratio[0], 3000 / 25);
  assert.equal(t.columns.fng_source[0], 'cnn');
  assert.deepEqual(Object.keys(t.columns), [
    'dxy', 'usdkrw', 'gold', 'silver', 'fng', 'fng_source', 'spx',
    'dxy_ma_200', 'dxy_gap_200', 'dxy_gap_pct_200', 'gold_ma_50', 'gold_gap_50', 'gold_gap_pct_50',
    'gold_silver_ratio', 'gold_silver_ratio_ma_20', 'dxy_ma_1y', 'dxy_ma_3y', 'usdkrw_ma_1y', 'usdkrw_ma_3y',
  ]);
  assert.ok(Math.abs(t.columns.gold_silver_ratio_ma_20[0] - (3000 + 2981) / 2 / 25) < 1e-9);   // gold 2981..3000 / 25
  assert.equal(t.columns.spx[0], 4000);
  assert.equal(t.filled.dxy.length, 10);
});

test('deriveTable with short warm-up leaves early MA null', () => {
  const t = deriveTable(payload(100, 10), { dxyN: 200, goldM: 50 });
  assert.equal(t.columns.dxy_ma_200[0], null);
  assert.equal(t.columns.dxy_ma_3y[9], null);
});

test('a gap inside the warm-up does not blank the long MA in the window', () => {
  const p = payload(1000, 10);
  for (let i = 300; i < 316; i++) p.series.usdkrw[i] = null;      // 16-day hole, inside the 3y window
  p.series.dxy[1005] = null;                                       // a hole inside the visible window
  const t = deriveTable(p, { dxyN: 200, goldM: 50 });
  assert.ok(t.columns.usdkrw_ma_3y.every((v) => v !== null));
  assert.equal(t.columns.dxy[5], null);                            // raw value stays empty
  assert.equal(t.columns.dxy_gap_200[5], null);                    // no gap without a value
  assert.notEqual(t.columns.dxy_ma_200[6], null);                  // MA carries on after the hole
});

import { mergeLive } from '../site/js/derive.js';

const LIVE = {
  as_of: '2026-12-01T17:00:00+09:00', date: '2026-12-01', estimated: ['spx'], errors: [],
  values: { dxy: 104.3, usdkrw: 1325, gold: 3674, silver: 44, fng: 29, spx: 7363 },
};

function smallPayload() {
  const p = payload(5, 3);
  p.dates = ['2026-11-20', '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-30'];
  p.window = { start: '2026-11-26', end: '2026-11-30' };
  return p;
}

test('mergeLive appends today as a provisional last row', () => {
  const p = smallPayload();
  const m = mergeLive(p, LIVE);
  assert.equal(m.dates.at(-1), '2026-12-01');
  assert.equal(m.window.end, '2026-12-01');
  assert.equal(m.series.dxy.at(-1), 104.3);
  assert.equal(m.series.spx.at(-1), 7363);
  assert.equal(m.filled.dxy.at(-1), 0);
  assert.equal(m.fng_source.at(-1), 'live');
  assert.deepEqual(m.live, { date: '2026-12-01', as_of: LIVE.as_of, estimated: ['spx'], closed: false });
  assert.equal(mergeLive(p, { ...LIVE, closed: true }).live.closed, true);
  assert.equal(p.dates.length, 8);                                   // input untouched
  const t = deriveTable(m, { dxyN: 2, goldM: 2, ratioK: 2 });
  assert.equal(t.live.index, t.dates.length - 1);
  assert.equal(t.columns.dxy_ma_2.at(-1), (p.series.dxy.at(-1) + 104.3) / 2);
});

test('mergeLive ignores missing, stale or non-trading snapshots', () => {
  const p = smallPayload();
  for (const live of [null, { ...LIVE, date: null }, { ...LIVE, date: '2026-11-30' }]) {
    const m = mergeLive(p, live);
    assert.equal(m.dates.length, 8);
    assert.equal(m.live, null);
    assert.equal(deriveTable(m, { dxyN: 2, goldM: 2 }).live, null);
  }
});
