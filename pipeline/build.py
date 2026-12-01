"""Daily pipeline: fetch -> accumulate raw CSVs -> align -> site/data/dashboard.json."""
import json
import logging
import math
import sys
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Callable
from zoneinfo import ZoneInfo

import pandas as pd

from pipeline.align import SERIES_KEYS, Aligned, align, last_complete_date, trim_incomplete
from pipeline.dxy_check import DXY_TOLERANCE, FX_SYMBOLS, compute_dxy, max_rel_error, mean_rel_error
from pipeline.errors import FetchError
from pipeline.fetch_cnn import CNN_RELIABLE_FROM, fetch_cnn_fng
from pipeline.fetch_fdr import fetch_fdr
from pipeline.fx_dates import to_ny_close_dates
from pipeline.fng_merge import FNG_MAE_WARN, load_fng_archive, merge_fng, overlap_mae
from pipeline.store import append_raw, read_raw

log = logging.getLogger("pipeline")

SERIES_SYMBOLS = {"dxy": "DX-Y.NYB", "usdkrw": "USD/KRW", "gold": "GC=F", "silver": "SI=F"}
SOURCE_LABELS = {
    "dxy": "ICE 달러인덱스 (Yahoo Finance DX-Y.NYB)",
    "usdkrw": "원/달러 환율 (Yahoo Finance USD/KRW)",
    "gold": "COMEX 금 연속 선물 (Yahoo Finance GC=F)",
    "silver": "COMEX 은 연속 선물 (Yahoo Finance SI=F)",
    "fng": "CNN Fear & Greed Index (2021-02 이후 CNN, 이전은 whit3rabbit/fear-greed-data 아카이브)",
}
FX_KEYS = {"usdkrw"}  # Yahoo FX bars: re-date to the New York close they represent
DEFAULT_START = "2005-01-01"
REFETCH_DAYS = 10
KST = ZoneInfo("Asia/Seoul")


@dataclass
class Fetchers:
    fdr: Callable[[str, str], pd.Series] = fetch_fdr
    cnn: Callable[[str], pd.Series] = fetch_cnn_fng


def _start_after(stored: pd.Series, default: str) -> str:
    if stored.empty:
        return default
    return (stored.index.max() - timedelta(days=REFETCH_DAYS)).strftime("%Y-%m-%d")


def _fetch_fx(fetchers: Fetchers, start: str) -> pd.DataFrame:
    return pd.DataFrame({k: to_ny_close_dates(fetchers.fdr(sym, start)) for k, sym in FX_SYMBOLS.items()})


def _collect_fdr(key: str, raw_dir: Path, fetchers: Fetchers, stale: list[str], cutoff) -> pd.Series:
    start = _start_after(read_raw(key, raw_dir), DEFAULT_START)
    try:
        fetched = fetchers.fdr(SERIES_SYMBOLS[key], start)
        if key in FX_KEYS:
            fetched = to_ny_close_dates(fetched)
        series = append_raw(key, trim_incomplete(fetched, cutoff), raw_dir)
    except FetchError as e:
        log.warning("%s fetch failed, using stored data: %s", key, e)
        stale.append(key)
        series = read_raw(key, raw_dir)
        if key == "dxy":
            try:
                series = append_raw("dxy", trim_incomplete(compute_dxy(_fetch_fx(fetchers, start)), cutoff), raw_dir)
                log.warning("dxy filled from ICE formula over FX rates since %s", start)
            except FetchError as fx_err:
                log.warning("dxy formula fallback failed: %s", fx_err)
        return series
    if key == "dxy":
        fx_start = (pd.Timestamp(cutoff) - timedelta(days=365)).strftime("%Y-%m-%d")
        try:
            computed = compute_dxy(_fetch_fx(fetchers, fx_start))
            mean_err, max_err = mean_rel_error(series, computed), max_rel_error(series, computed)
            level = logging.WARNING if mean_err > DXY_TOLERANCE else logging.INFO
            log.log(level, "DXY formula relative error over last year: mean %.4f%%, max %.4f%%",
                    mean_err * 100, max_err * 100)
        except FetchError as e:
            log.warning("DXY cross-check skipped: %s", e)
    return series


def _collect_fng(raw_dir: Path, fetchers: Fetchers, stale: list[str], cutoff) -> tuple[pd.Series, pd.Series]:
    start = _start_after(read_raw("fng_cnn", raw_dir), CNN_RELIABLE_FROM)
    try:
        cnn = append_raw("fng_cnn", trim_incomplete(fetchers.cnn(start), cutoff), raw_dir)
    except FetchError as e:
        log.warning("fng fetch failed, using stored data: %s", e)
        stale.append("fng")
        cnn = read_raw("fng_cnn", raw_dir)
    archive = load_fng_archive(Path(raw_dir) / "fng_archive.csv")
    mae = overlap_mae(cnn, archive)
    if mae is not None and mae > FNG_MAE_WARN:
        log.warning("F&G archive vs CNN mean abs diff %.2f exceeds %.1f", mae, FNG_MAE_WARN)
    return merge_fng(cnn, archive)


def _clean(values: pd.Series) -> list:
    return [None if (v is None or (isinstance(v, float) and math.isnan(v))) else round(float(v), 4) for v in values]


def build_payload(aligned: Aligned, fng_source: pd.Series, stale: list[str], generated_at: datetime) -> dict:
    src = fng_source.reindex(aligned.dates).ffill(limit=3)
    src = src.where(aligned.values["fng"].notna())
    fmt = "%Y-%m-%d"
    return {
        "generated_at": generated_at.astimezone(KST).isoformat(timespec="seconds"),
        "window": {"start": aligned.window[0].strftime(fmt), "end": aligned.window[1].strftime(fmt)},
        "warmup_days": aligned.warmup_days,
        "sources": dict(SOURCE_LABELS),
        "dates": aligned.dates.strftime(fmt).tolist(),
        "series": {k: _clean(aligned.values[k]) for k in SERIES_KEYS},
        "filled": {k: aligned.filled[k].astype(int).tolist() for k in SERIES_KEYS},
        "fng_source": [s if isinstance(s, str) else None for s in src],
        "stale": list(stale),
    }


def run(raw_dir: Path, out_path: Path, now_utc: datetime, fetchers: Fetchers | None = None) -> dict:
    fetchers = fetchers or Fetchers()
    cutoff = last_complete_date(now_utc)
    stale: list[str] = []
    series = {k: _collect_fdr(k, raw_dir, fetchers, stale, cutoff) for k in SERIES_SYMBOLS}
    series["fng"], fng_source = _collect_fng(raw_dir, fetchers, stale, cutoff)
    series = {k: trim_incomplete(series[k], cutoff) for k in SERIES_KEYS}
    empty = [k for k, s in series.items() if s.dropna().empty]
    if empty:
        raise RuntimeError(f"no data available for: {', '.join(empty)}")
    payload = build_payload(align(series), fng_source, stale, now_utc)
    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    log.info("wrote %s: window %s..%s, %d rows, stale=%s", out_path, payload["window"]["start"],
             payload["window"]["end"], len(payload["dates"]), stale)
    return payload


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    try:
        run(Path("data/raw"), Path("site/data/dashboard.json"), datetime.now(UTC))
    except RuntimeError as e:
        log.error("%s", e)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
