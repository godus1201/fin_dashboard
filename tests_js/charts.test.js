import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as chartModule from '../site/js/charts.js';
import { LIGHT, viz1, viz2, viz3, viz4, viz5, viz6, summaryCards, chartHeight, fngRating, logTicks, logAxisTicks } from '../site/js/charts.js';

test('card price marks rises and falls but not flat or missing changes', () => {
  const { cardMovement } = chartModule;
  assert.equal(typeof cardMovement, 'function', 'card movement presentation is missing');
  const cards = summaryCards(t);
  assert.deepEqual(cardMovement(cards.find((c) => c.key === 'dxy').change), { direction: 'up', arrow: '↑' });
  assert.deepEqual(cardMovement(cards.find((c) => c.key === 'gold_silver_ratio').change), { direction: 'down', arrow: '↓' });
  assert.equal(cardMovement(0), null);
  assert.equal(cardMovement(null), null);
});

const dates = ['2024-01-02', '2024-01-03', '2024-01-04'];
const t = {
  dates,
  columns: {
    dxy: [100, 101, 102], usdkrw: [1300, 1310, null], gold: [2000, 2010, 2020], silver: [25, 25.5, 26], fng: [20, 50, 80],
    fng_source: ['archive', 'cnn', 'cnn'],
    dxy_ma_200: [99, 99.5, 100], dxy_gap_200: [1, 1.5, 2], dxy_gap_pct_200: [1.01, 1.5, 2],
    gold_ma_50: [1990, 2000, 2005], gold_gap_50: [10, 10, 15], gold_gap_pct_50: [0.5, 0.5, 0.75],
    gold_silver_ratio: [80, 78.8, 77.7], gold_silver_ratio_ma_20: [79, 79, 79], spx: [4700, 4750, 4800], dxy_ma_1y: [98, 98, 98], dxy_ma_3y: [97, 97, 97],
    usdkrw_ma_1y: [1290, 1290, 1290], usdkrw_ma_3y: [1280, 1280, 1280],
  },
  filled: { dxy: [0, 0, 0], usdkrw: [0, 0, 0], gold: [0, 0, 0], silver: [0, 0, 0], fng: [0, 0, 0] },
};
const opts = { dxyN: 200, goldM: 50 };
const axes = (o) => [].concat(o.yAxis);

const dual = (o) => {
  const ax = axes(o);
  assert.equal(ax.length, 2);
  assert.deepEqual(ax.map((a) => a.gridIndex ?? 0), [0, 0]);          // one plot
  assert.deepEqual(ax.map((a) => a.position), ['left', 'right']);
  return ax;
};
const onRight = (o) => o.series.filter((s) => s.yAxisIndex === 1).map((s) => s.name);

test('viz1: DXY on the left axis, gold on the right axis, each with its MA from chart 2', () => {
  const o = viz1(t, opts);
  dual(o);
  assert.deepEqual(o.series.map((s) => s.name), ['달러인덱스', '달러인덱스 200일 이평선', '금', '금 50일 이평선']);
  assert.deepEqual(onRight(o), ['금', '금 50일 이평선']);
  assert.equal(o.series[1].lineStyle.type, 'dashed');
  assert.equal(o.series[1].lineStyle.color, LIGHT.series.dxy);
  assert.deepEqual(o.series[3].data, t.columns.gold_ma_50.map((v) => Math.log10(v)));
});

test('viz2: DXY gap left, gold gap right, both modes, zero aligned in the middle', () => {
  const pct = viz2(t, { ...opts, mode: 'pct' });
  const ax = dual(pct);
  assert.deepEqual(pct.series[0].data, [1.01, 1.5, 2]);
  assert.deepEqual(onRight(pct), ['금 (50일)']);
  assert.equal(ax[0].min({ min: -3, max: 1 }), -3);
  assert.equal(ax[0].max({ min: -3, max: 1 }), 3);
  assert.ok(pct.series[0].markLine.data.some((d) => d.yAxis === 0));
  const abs = viz2(t, { ...opts, mode: 'abs' });
  dual(abs);
  assert.deepEqual(abs.series[1].data, [10, 10, 15]);
});

test('viz3: gold (dark gold) left, silver (dark grey) right on one plot', () => {
  const o = viz3(t);
  dual(o);
  assert.deepEqual(onRight(o), ['은']);
  assert.equal(o.series[0].lineStyle.color, LIGHT.series.gold);
  assert.equal(o.series[1].lineStyle.color, LIGHT.series.silver);
  assert.equal(LIGHT.series.gold, '#b8860b');
  assert.equal(LIGHT.series.silver, '#6e6e6e');
});

test('viz4: ratio with its moving average and an average line', () => {
  const o = viz4(t, { ratioK: 20 });
  assert.deepEqual(o.series.map((s) => s.name), ['금은비', '금은비 20일 이평선']);
  assert.deepEqual(o.series[1].data, [79, 79, 79]);
  assert.equal(o.series[1].lineStyle.type, 'dashed');
  assert.equal(o.series[0].markLine.data[0].type, 'average');
});

test('viz5 has six series with line styles', () => {
  const s = viz5(t).series;
  assert.equal(s.length, 6);
  assert.deepEqual(s.map((x) => x.lineStyle?.type ?? 'solid'), ['solid', 'dashed', 'dotted', 'solid', 'dashed', 'dotted']);
});

test('viz6: F&G left 0-100 with zone lines, S&P 500 on the right', () => {
  const o = viz6(t, { crises: [] });
  const ax = dual(o);
  assert.equal(ax[0].min, 0);
  assert.equal(ax[0].max, 100);
  assert.deepEqual(onRight(o), ['S&P 500']);
  assert.deepEqual(o.series[0].markLine.data.map((d) => d.yAxis), [25, 45, 55, 75]);
});

test('viz6: crisis periods shaded light grey, clipped to the visible dates', () => {
  const crises = [
    { start: '2023-12-01', end: '2024-01-03', label: 'A' },   // starts before the data
    { start: '2024-01-04', end: '2024-02-01', label: 'B' },   // ends after the data
    { start: '2020-01-01', end: '2020-02-01', label: 'C' },   // entirely outside
  ];
  const area = viz6(t, { crises }).series[1].markArea;
  assert.deepEqual(area.data.map((d) => [d[0].xAxis, d[1].xAxis, d[0].name]),
    [['2024-01-02', '2024-01-03', 'A'], ['2024-01-04', '2024-01-04', 'B']]);
  assert.match(area.itemStyle.color, /^rgba\(1\d\d, 1\d\d, 1\d\d, 0\.\d+\)$/);
});

test('fngRating boundaries', () => {
  assert.equal(fngRating(10), '극단적 공포');
  assert.equal(fngRating(25), '공포');
  assert.equal(fngRating(50), '중립');
  assert.equal(fngRating(75), '극단적 탐욕');
});

test('summaryCards change uses previous valid value', () => {
  const cards = summaryCards(t);
  assert.deepEqual(cards.map((c) => c.key), ['dxy', 'usdkrw', 'gold', 'silver', 'gold_silver_ratio', 'fng']);
  const krw = cards.find((c) => c.key === 'usdkrw');
  assert.equal(krw.value, 1310);
  assert.equal(krw.change, 10);
  assert.equal(krw.date, '2024-01-03');
  assert.equal(cards.find((c) => c.key === 'dxy').change, 1);
});


test('all charts share one height so cards line up', () => {
  const h = chartHeight(viz5(t));
  for (const o of [viz1(t, opts), viz2(t, { ...opts, mode: 'pct' }), viz3(t), viz4(t, { ratioK: 20 }), viz6(t, { crises: [] })]) assert.equal(chartHeight(o), h);
});

test('summaryCards skip forward-filled values', () => {
  const t2 = { ...t, columns: { ...t.columns, usdkrw: [1300, 1310, 1310] }, filled: { ...t.filled, usdkrw: [0, 0, 1] } };
  const krw = summaryCards(t2).find((c) => c.key === 'usdkrw');
  assert.equal(krw.date, '2024-01-03');
  assert.equal(krw.change, 10);
});


test('logTicks picks round numbers that fit the range', () => {
  assert.deepEqual(logTicks(70, 124), [70, 80, 90, 100, 110, 120]);   // < 3x range: even steps
  assert.deepEqual(logTicks(12, 121), [20, 30, 40, 50, 60, 70, 80, 90, 100]);
  assert.deepEqual(logTicks(1067, 7931), [2000, 3000, 4000, 5000, 6000, 7000]);
  assert.deepEqual(logTicks(0.5, 5000), [1, 10, 100, 1000]);
  assert.deepEqual(logTicks(96, 106), [96, 98, 100, 102, 104, 106]);   // narrow: linear steps
});

const log10 = (a) => a.map((v) => (v > 0 ? Math.log10(v) : null));
const isLogAxis = (a) => a.type === 'value' && Array.isArray(a.axisLabel.customValues);

test('viz1: both axes are log scale and lines carry log10 values', () => {
  const o = viz1(t, opts);
  assert.ok(axes(o).every(isLogAxis));
  assert.deepEqual(o.series[0].data, log10(t.columns.dxy));
  assert.deepEqual(o.series[2].data, log10(t.columns.gold));
  assert.equal(axes(o)[0].axisLabel.formatter(2), '100');
});

test('viz3: gold and silver on log axes', () => {
  const o = viz3(t);
  assert.ok(axes(o).every(isLogAxis));
  assert.deepEqual(o.series[1].data, log10(t.columns.silver));
});

test('viz6: only the S&P 500 axis is log scale', () => {
  const o = viz6(t, { crises: [] });
  assert.ok(!isLogAxis(axes(o)[0]));
  assert.ok(isLogAxis(axes(o)[1]));
  assert.deepEqual(o.series[0].data, t.columns.fng);
  assert.deepEqual(o.series[1].data, log10(t.columns.spx));
});

test('log axes re-tick for the zoomed range', () => {
  const o = viz1(t, opts);
  const upd = logAxisTicks(o, t, 1, 2);            // left axis: dxy 101..102 and its MA 99.5..100
  assert.equal(upd.length, 2);
  assert.ok(upd[0].axisLabel.customValues.length >= 2);
  assert.ok(upd[0].axisLabel.customValues.every((v) => v >= Math.log10(99.5) - 1e-9 && v <= Math.log10(102) + 1e-9));
});

test('tooltip shows real values on log axes', () => {
  const o = viz1(t, opts);
  const html = o.tooltip.formatter([{ dataIndex: 1, seriesName: '달러인덱스', value: Math.log10(101), color: '#000' }]);
  assert.match(html, /101\.00/);
});

test('live row: tooltip and cards say it is real-time, S&P marked as estimate', () => {
  const tl = { ...t, live: { as_of: '2024-01-04T17:00:00+09:00', rows: [{ index: 2, date: '2024-01-04', closed: false, estimated: ['spx'] }] } };
  const o = viz6(tl, { crises: [] });
  const html = o.tooltip.formatter([
    { dataIndex: 2, seriesName: 'Fear & Greed', value: 80, color: '#000' },
    { dataIndex: 2, seriesName: 'S&P 500', value: Math.log10(4800), color: '#000' },
  ]);
  assert.match(html, /실시간/);
  assert.match(html, /선물 기준 추정/);
  const dxy = summaryCards(tl).find((c) => c.key === 'dxy');
  assert.equal(dxy.live, true);
  assert.equal(dxy.closed, false);
  assert.equal(summaryCards(t).find((c) => c.key === 'dxy').live, false);
});

test('live row of a session that already closed: tooltip says 마감, not 실시간', () => {
  const tl = { ...t, live: { as_of: '2024-01-05T08:40:00+09:00', rows: [
    { index: 1, date: '2024-01-03', closed: true, estimated: [] },
    { index: 2, date: '2024-01-04', closed: false, estimated: [] },
  ] } };
  const tip = (i) => viz6(tl, { crises: [] }).tooltip.formatter([{ dataIndex: i, seriesName: 'Fear & Greed', value: 80, color: '#000' }]);
  assert.match(tip(1), /마감/);
  assert.doesNotMatch(tip(1), /실시간/);
  assert.match(tip(2), /실시간/);
  assert.doesNotMatch(tip(0), /마감|실시간/);
  const card = summaryCards(tl).find((c) => c.key === 'usdkrw');     // usdkrw is null on the live row
  assert.equal(card.live, true);
  assert.equal(card.closed, true);
});

test('y axes have no axis line or ticks (only labels and grid)', () => {
  for (const o of [viz1(t, opts), viz2(t, { ...opts, mode: 'pct' }), viz3(t), viz4(t, { ratioK: 20 }), viz5(t), viz6(t, { crises: [] })]) {
    for (const a of axes(o)) {
      assert.equal(a.axisLine.show, false);
      assert.notEqual(a.axisTick?.show, true);
    }
  }
});
