// Pure numeric helpers. Arrays may contain null for "no value".

const isNum = (v) => v !== null && v !== undefined && Number.isFinite(v);

/** Simple moving average over the last n values; null until n valid values are in the window. */
export function sma(values, n) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  let nulls = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (isNum(v)) sum += v; else nulls++;
    if (i >= n) {
      const old = values[i - n];
      if (isNum(old)) sum -= old; else nulls--;
    }
    if (i >= n - 1 && nulls === 0) out[i] = sum / n;
  }
  return out;
}

/** Carry the last value forward over nulls (leading nulls stay null). */
export function ffill(values) {
  let last = null;
  return values.map((v) => (isNum(v) ? (last = v) : last));
}

const zip = (a, b, f) => a.map((x, i) => (isNum(x) && isNum(b[i]) ? f(x, b[i]) : null));

export const gap = (values, ma) => zip(values, ma, (v, m) => v - m);
export const gapPct = (values, ma) => zip(values, ma, (v, m) => (m === 0 ? null : ((v - m) / m) * 100));
export const ratio = (a, b) => zip(a, b, (x, y) => (y === 0 ? null : x / y));

export const WINDOW_MIN = 2;
export const WINDOW_MAX = 1000;
const WINDOW_ERROR = '2~1000 사이의 정수를 입력하세요';

export function parseWindowInput(text) {
  const t = String(text ?? '').trim();
  if (!/^\d+$/.test(t)) return { ok: false, error: WINDOW_ERROR };
  const value = Number(t);
  if (value < WINDOW_MIN || value > WINDOW_MAX) return { ok: false, error: WINDOW_ERROR };
  return { ok: true, value };
}
