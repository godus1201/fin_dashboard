import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sma, gap, gapPct, ratio, parseWindowInput } from '../site/js/indicators.js';

test('sma basic', () => assert.deepEqual(sma([1, 2, 3, 4], 2), [null, 1.5, 2.5, 3.5]));
test('sma null in window yields null', () =>
  assert.deepEqual(sma([1, null, 3, 4, 5], 2), [null, null, null, 3.5, 4.5]));
test('sma matches naive mean on long input', () => {
  const v = Array.from({ length: 300 }, (_, i) => Math.sin(i) * 10 + i);
  const out = sma(v, 50);
  const naive = v.slice(250, 300).reduce((a, b) => a + b, 0) / 50;
  assert.ok(Math.abs(out[299] - naive) < 1e-9);
  assert.equal(out[48], null);
});
test('gap', () => assert.deepEqual(gap([110, 5, null], [100, null, 1]), [10, null, null]));
test('gapPct', () => assert.deepEqual(gapPct([110, null], [100, 100]), [10, null]));
test('ratio zero denominator', () => assert.deepEqual(ratio([10, 10, null], [2, 0, 1]), [5, null, null]));
test('parseWindowInput rejects bad input', () => {
  for (const bad of ['', '   ', 'abc', '2.5', '0', '1', '1001', '-5', '1e2']) {
    const r = parseWindowInput(bad);
    assert.equal(r.ok, false, bad);
    assert.equal(r.error, '2~1000 사이의 정수를 입력하세요');
  }
});
test('parseWindowInput accepts trimmed integers', () => {
  assert.deepEqual(parseWindowInput(' 20 '), { ok: true, value: 20 });
  assert.deepEqual(parseWindowInput('2'), { ok: true, value: 2 });
  assert.deepEqual(parseWindowInput('1000'), { ok: true, value: 1000 });
});
test('sma performance: 4 x 5000 points, n=1000 under 50ms', () => {
  const v = Array.from({ length: 5000 }, (_, i) => i);
  const t0 = performance.now();
  for (let k = 0; k < 4; k++) sma(v, 1000);
  assert.ok(performance.now() - t0 < 50);
});
