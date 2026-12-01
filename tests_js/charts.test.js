import { test } from 'node:test';
import assert from 'node:assert/strict';
import { viz1, viz2, viz3, viz4, viz5, viz6, summaryCards, chartHeight, fngRating } from '../site/js/charts.js';

const dates = ['2024-01-02', '2024-01-03', '2024-01-04'];
const t = {
  dates,
  columns: {
    dxy: [100, 101, 102], usdkrw: [1300, 1310, null], gold: [2000, 2010, 2020], silver: [25, 25.5, 26], fng: [20, 50, 80],
    fng_source: ['archive', 'cnn', 'cnn'],
    dxy_ma_200: [99, 99.5, 100], dxy_gap_200: [1, 1.5, 2], dxy_gap_pct_200: [1.01, 1.5, 2],
    gold_ma_50: [1990, 2000, 2005], gold_gap_50: [10, 10, 15], gold_gap_pct_50: [0.5, 0.5, 0.75],
    gold_silver_ratio: [80, 78.8, 77.7], dxy_ma_1y: [98, 98, 98], dxy_ma_3y: [97, 97, 97],
    usdkrw_ma_1y: [1290, 1290, 1290], usdkrw_ma_3y: [1280, 1280, 1280],
  },
  filled: { dxy: [0, 0, 0], usdkrw: [0, 0, 0], gold: [0, 0, 0], silver: [0, 0, 0], fng: [0, 0, 0] },
};
const opts = { dxyN: 200, goldM: 50 };
const axes = (o) => [].concat(o.yAxis);

test('no chart uses two y-scales on one plot: every y axis sits in its own grid', () => {
  for (const o of [viz1(t, opts), viz2(t, { ...opts, mode: 'abs' }), viz3(t), viz5(t)]) {
    const grids = axes(o).map((a) => a.gridIndex ?? 0);
    assert.equal(new Set(grids).size, grids.length);
  }
});

test('viz1 has a DXY panel and a gold panel with their MAs', () => {
  const o = viz1(t, opts);
  assert.equal(axes(o).length, 2);
  assert.deepEqual(o.series.map((s) => s.name), ['달러인덱스', '달러인덱스 200일 이평선', '금', '금 50일 이평선']);
});

test('viz2 axes by mode', () => {
  const pct = viz2(t, { ...opts, mode: 'pct' });
  assert.equal(axes(pct).length, 1);
  assert.deepEqual(pct.series[0].data, [1.01, 1.5, 2]);
  assert.ok(pct.series[0].markLine.data.some((d) => d.yAxis === 0));
  const abs = viz2(t, { ...opts, mode: 'abs' });
  assert.equal(axes(abs).length, 2);
  assert.deepEqual(abs.series[1].data, [10, 10, 15]);
});

test('viz3 gold and silver panels', () => assert.equal(axes(viz3(t)).length, 2));

test('viz4 ratio with average line', () => {
  const o = viz4(t);
  assert.equal(o.series.length, 1);
  assert.equal(o.series[0].markLine.data[0].type, 'average');
});

test('viz5 has six series with line styles', () => {
  const s = viz5(t).series;
  assert.equal(s.length, 6);
  assert.deepEqual(s.map((x) => x.lineStyle?.type ?? 'solid'), ['solid', 'dashed', 'dotted', 'solid', 'dashed', 'dotted']);
});

test('viz6 has five zones', () => {
  const zones = viz6(t).series[0].markArea.data;
  assert.equal(zones.length, 5);
  assert.deepEqual(zones.map((z) => [z[0].yAxis, z[1].yAxis]), [[0, 25], [25, 45], [45, 55], [55, 75], [75, 100]]);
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


test('single-panel charts are as tall as two-panel charts', () => {
  assert.equal(chartHeight(viz4(t)), chartHeight(viz3(t)));
  assert.equal(chartHeight(viz6(t)), chartHeight(viz1(t, opts)));
});

test('summaryCards skip forward-filled values', () => {
  const t2 = { ...t, columns: { ...t.columns, usdkrw: [1300, 1310, 1310] }, filled: { ...t.filled, usdkrw: [0, 0, 1] } };
  const krw = summaryCards(t2).find((c) => c.key === 'usdkrw');
  assert.equal(krw.date, '2024-01-03');
  assert.equal(krw.change, 10);
});
