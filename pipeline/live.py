"""Intraday snapshot for "today": latest prices of the session in progress.

Written to site/data/live.json at deploy time (about every 10 minutes on weekdays); never committed.
The page appends it as a provisional last row after the daily (closed) data.

Between a session's close (17:00 New York) and the next daily run (09:30 KST) the daily data
does not have the session that just closed yet, and Yahoo has no bar for the next session.
The snapshot then uses the latest DXY bar so that session still shows up, with closed = true
so the page labels it 마감 instead of 실시간.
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

from pipeline.align import DAILY_CLOSE_HOUR_NY, NY
from pipeline.errors import FetchError
from pipeline.fetch_cnn import fetch_cnn_current
from pipeline.fetch_fdr import fetch_fdr

log = logging.getLogger("pipeline.live")
KST = ZoneInfo("Asia/Seoul")

# Futures / index bars dated with the session they belong to.
SESSION_SYMBOLS = {"dxy": "DX-Y.NYB", "gold": "GC=F", "silver": "SI=F"}
SPX, SPX_FUTURES, USDKRW = "^GSPC", "ES=F", "USD/KRW"


@dataclass
class LiveFetchers:
    fdr: Callable[[str, str], pd.Series] = fetch_fdr
    cnn_now: Callable[[], float] = fetch_cnn_current


def live_session_date(now_utc: datetime) -> date:
    """The trading session in progress: after 17:00 New York the next session has begun."""
    ny = now_utc.astimezone(NY)
    d = ny.date() + timedelta(days=1 if ny.hour >= DAILY_CLOSE_HOUR_NY else 0)
    while d.weekday() >= 5:
        d += timedelta(days=1)
    return d


def latest_bar_day(dxy: pd.Series, session: date) -> date | None:
    """The session's own bar if it exists, otherwise the latest earlier one (the session that just closed)."""
    bars = dxy.dropna()
    bars = bars[bars.index <= pd.Timestamp(session)]
    return bars.index[-1].date() if len(bars) else None


def _on(series: pd.Series, day: date) -> float | None:
    ts = pd.Timestamp(day)
    return float(series[ts]) if ts in series.index else None


def build_live(now_utc: datetime, fetchers: LiveFetchers | None = None) -> dict:
    fetchers = fetchers or LiveFetchers()
    session = live_session_date(now_utc)
    start = (session - timedelta(days=10)).isoformat()
    values: dict[str, float | None] = {}
    errors: list[str] = []
    estimated: list[str] = []

    def fetch(symbol: str, key: str) -> pd.Series | None:
        try:
            return fetchers.fdr(symbol, start)
        except FetchError as e:
            log.warning("live %s failed: %s", symbol, e)
            if key not in errors:
                errors.append(key)
            return None

    dxy = fetch(SESSION_SYMBOLS["dxy"], "dxy")             # DXY is the calendar series
    bar_day = None if dxy is None else latest_bar_day(dxy, session)
    day = bar_day or session
    values["dxy"] = None if dxy is None else _on(dxy, day)
    for key, symbol in SESSION_SYMBOLS.items():
        if key != "dxy":
            s = fetch(symbol, key)
            values[key] = None if s is None else _on(s, day)

    krw = fetch(USDKRW, "usdkrw")
    values["usdkrw"] = None if krw is None or krw.empty else float(krw.iloc[-1])

    spx = fetch(SPX, "spx")
    values["spx"] = None
    if spx is not None and not spx.empty:
        if _on(spx, day) is not None:                    # cash market open
            values["spx"] = _on(spx, day)
        else:                                            # before the open: futures-implied
            es = fetch(SPX_FUTURES, "spx")
            prev_day = spx.index[-1].date()
            if es is not None and _on(es, day) is not None and _on(es, prev_day) is not None:
                values["spx"] = float(spx.iloc[-1]) * _on(es, day) / _on(es, prev_day)
                estimated.append("spx")

    try:
        values["fng"] = float(fetchers.cnn_now())
    except FetchError as e:
        log.warning("live fng failed: %s", e)
        values["fng"] = None
        errors.append("fng")

    return {
        "as_of": now_utc.astimezone(KST).isoformat(timespec="seconds"),
        "date": bar_day.isoformat() if bar_day else None,
        "closed": bar_day is not None and bar_day < session,
        "values": {k: (round(v, 4) if v is not None else None) for k, v in values.items()},
        "estimated": estimated,
        "errors": errors,
    }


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
