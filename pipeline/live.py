"""Intraday snapshot: the session in progress and the session that last closed.

Written to site/data/live.json at deploy time (about every 10 minutes on weekdays); never committed.
The page appends its rows dated after the daily (closed) data as provisional last rows.

- The closed row (closed = true, labelled 마감) is the session that last closed. The daily data only
  gets it at the 09:30 KST run, so from the close (17:00 New York) until then it fills the gap.
- The live row (closed = false, labelled 실시간) is the session in progress. Futures (gold, silver,
  S&P) open a bar for it when they reopen at 18:00 New York. Yahoo dates DXY bars by New York
  calendar day, so DXY has no bar for the new session until New York midnight (14:00 KST);
  until then its latest price stands in.
- From the futures reopen until UTC midnight, fdr dates the new session's futures bar with the date
  that just closed (see align.futures_reopened_on). The live row takes those bars as the new session,
  and the closed row takes gold and silver from the stored daily data instead.
"""
import json
import logging
import sys
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Callable
from zoneinfo import ZoneInfo

import pandas as pd

from pipeline.align import DAILY_CLOSE_HOUR_NY, NY, futures_reopened_on
from pipeline.errors import FetchError
from pipeline.fetch_cnn import fetch_cnn_current
from pipeline.fetch_fdr import fetch_fdr
from pipeline.store import read_raw

log = logging.getLogger("pipeline.live")
KST = ZoneInfo("Asia/Seoul")

SYMBOLS = {"dxy": "DX-Y.NYB", "gold": "GC=F", "silver": "SI=F", "usdkrw": "USD/KRW", "spx": "^GSPC"}
SPX_FUTURES = "ES=F"
FUTURES_KEYS = ("gold", "silver")
RAW_DIR = Path("data/raw")


@dataclass
class LiveFetchers:
    fdr: Callable[[str, str], pd.Series] = fetch_fdr
    cnn_now: Callable[[], float] = fetch_cnn_current
    stored: Callable[[str], pd.Series] = lambda key: read_raw(key, RAW_DIR)   # committed daily data


def live_session_date(now_utc: datetime) -> date:
    """The trading session in progress: after 17:00 New York the next session has begun."""
    ny = now_utc.astimezone(NY)
    d = ny.date() + timedelta(days=1 if ny.hour >= DAILY_CLOSE_HOUR_NY else 0)
    while d.weekday() >= 5:
        d += timedelta(days=1)
    return d


def _on(series: pd.Series | None, day: date) -> float | None:
    if series is None:
        return None
    ts = pd.Timestamp(day)
    if ts not in series.index or pd.isna(series[ts]):
        return None
    return float(series[ts])


def _latest(series: pd.Series | None) -> float | None:
    if series is None:
        return None
    s = series.dropna()
    return float(s.iloc[-1]) if len(s) else None


def _last_day_before(series: pd.Series | None, day: date) -> date | None:
    if series is None:
        return None
    s = series.dropna()
    s = s[s.index < pd.Timestamp(day)]
    return s.index[-1].date() if len(s) else None


def _session_value(series: pd.Series | None, session: date, reopened: date | None) -> float | None:
    """A futures price for the session in progress. Right after the reopen its bar is dated
    with the day that just closed (reopened), so a bar on or after that day is the new session."""
    v = _on(series, session)
    if v is not None or reopened is None or series is None:
        return v
    s = series.dropna()
    s = s[s.index >= pd.Timestamp(reopened)]
    return float(s.iloc[-1]) if len(s) else None


def _spx_estimate(spx: pd.Series | None, es: pd.Series | None, day: date, es_now: float | None,
                  reopened: date | None) -> float | None:
    """S&P 500 before the cash open: the index on the latest day that also has a futures close,
    moved by the futures change since then."""
    if spx is None or es_now is None:
        return None
    before = min(day, reopened) if reopened else day     # after the reopen that day's bar is the new session
    for ts in reversed(spx.dropna().index):
        if ts.date() < before and _on(es, ts.date()) is not None:
            return float(spx[ts]) * es_now / _on(es, ts.date())
    return None


def _round(values: dict[str, float | None]) -> dict[str, float | None]:
    return {k: (round(v, 4) if v is not None else None) for k, v in values.items()}


def build_live(now_utc: datetime, fetchers: LiveFetchers | None = None) -> dict:
    fetchers = fetchers or LiveFetchers()
    session = live_session_date(now_utc)
    reopened = futures_reopened_on(now_utc)
    start = (session - timedelta(days=10)).isoformat()
    errors: list[str] = []

    def fetch(symbol: str, key: str) -> pd.Series | None:
        try:
            return fetchers.fdr(symbol, start)
        except FetchError as e:
            log.warning("live %s failed: %s", symbol, e)
            if key not in errors:
                errors.append(key)
            return None

    s = {key: fetch(symbol, key) for key, symbol in SYMBOLS.items()}
    es = fetch(SPX_FUTURES, "spx")
    try:
        fng = float(fetchers.cnn_now())
    except FetchError as e:
        log.warning("live fng failed: %s", e)
        fng = None
        errors.append("fng")
    usdkrw = _latest(s["usdkrw"])      # FX: always the latest price

    rows = []
    closed_day = _last_day_before(s["dxy"], session)        # DXY is the calendar series
    if closed_day is not None:
        closes = {}
        for key in FUTURES_KEYS:
            if reopened is not None and closed_day >= reopened:   # fetched bar is the new session
                closes[key] = _on(fetchers.stored(key), closed_day)
            else:
                closes[key] = _on(s[key], closed_day)
        rows.append({
            "date": closed_day.isoformat(), "closed": True, "estimated": [],
            "values": _round({"dxy": _on(s["dxy"], closed_day), **closes, "usdkrw": usdkrw,
                              "spx": _on(s["spx"], closed_day), "fng": fng}),
        })

    now = {key: _session_value(s[key], session, reopened) for key in FUTURES_KEYS}
    es_now = _session_value(es, session, reopened)
    if _on(s["dxy"], session) is not None or any(v is not None for v in (*now.values(), es_now)):
        estimated = []
        spx = _on(s["spx"], session)                        # cash market open
        if spx is None:                                     # before the open: futures-implied
            spx = _spx_estimate(s["spx"], es, session, es_now, reopened)
            if spx is not None:
                estimated.append("spx")
        dxy = _on(s["dxy"], session)
        rows.append({
            "date": session.isoformat(), "closed": False, "estimated": estimated,
            "values": _round({"dxy": dxy if dxy is not None else _latest(s["dxy"]), **now,
                              "usdkrw": usdkrw, "spx": spx, "fng": fng}),
        })

    return {"as_of": now_utc.astimezone(KST).isoformat(timespec="seconds"), "rows": rows, "errors": errors}


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    live = build_live(datetime.now(UTC))
    out = Path("site/data/live.json")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(live, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    log.info("wrote %s: %s", out, live)
    return 0


if __name__ == "__main__":
    sys.exit(main())
