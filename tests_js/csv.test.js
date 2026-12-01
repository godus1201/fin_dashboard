import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toCsv } from '../site/js/csv.js';

test('toCsv writes header, blanks for null, newline rows', () => {
  const t = { dates: ['2024-01-02', '2024-01-03'], columns: { dxy: [101.5, null], fng_source: ['cnn', null] } };
  assert.equal(toCsv(t), 'date,dxy,fng_source\n2024-01-02,101.5,cnn\n2024-01-03,,\n');
});
