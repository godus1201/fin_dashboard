"""Trim incomplete bars, find the common window, and align series to the DXY calendar."""
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import pandas as pd

SERIES_KEYS = ("dxy", "usdkrw", "gold", "silver", "fng", "spx")
NY = ZoneInfo("America/New_York")


@dataclass
class Aligned:
    dates: pd.DatetimeIndex
    values: dict[str, pd.Series]
    filled: dict[str, pd.Series]
    window: tuple[pd.Timestamp, pd.Timestamp]
    warmup_days: int


DAILY_CLOSE_HOUR_NY = 17  # daily futures / ICE index bars close at 17:00 New York time
FUTURES_REOPEN_HOUR_NY = 18  # CME/COMEX futures reopen for the next session at 18:00 New York (Sun-Thu)


def futures_reopened_on(now_utc: datetime) -> date | None:
    """The New York date whose session has closed and whose futures already trade the next session.

    From the reopen until UTC midnight, fdr (which dates Yahoo bars in UTC) puts the new session's
    live bar on this date, and afterwards Yahoo leaves this date's daily bar empty for a while.
    A futures value for this date fetched then is the new session's price, not the close.
    Futures do not reopen on Friday or Saturday evening.
    """
    ny = now_utc.astimezone(NY)
    reopens = ny.weekday() in (6, 0, 1, 2, 3)          # Sun-Thu
    return ny.date() if reopens and ny.hour >= FUTURES_REOPEN_HOUR_NY else None


def last_complete_date(now_utc: datetime) -> date:
    ny = now_utc.astimezone(NY)
    return ny.date() if ny.hour >= DAILY_CLOSE_HOUR_NY else ny.date() - timedelta(days=1)


def trim_incomplete(s: pd.Series, cutoff: date) -> pd.Series:
    return s[s.index <= pd.Timestamp(cutoff)]


def common_window(series: dict[str, pd.Series]) -> tuple[pd.Timestamp, pd.Timestamp]:
    valid = [s.dropna() for s in series.values()]
    return max(s.index.min() for s in valid), min(s.index.max() for s in valid)


def align(series: dict[str, pd.Series], calendar_key: str = "dxy",
          warmup_days: int = 1000, max_ffill: int = 3) -> Aligned:
    # The window starts when every series has data and ends on the calendar's last day.
    # A series that stops earlier (stale source) is carried up to max_ffill days, then empty,
    # so one failing source does not hold the whole dashboard back.
    start, _ = common_window(series)
    cal = series[calendar_key].dropna().sort_index().index
    first = int(cal.searchsorted(start))           # first calendar day >= common start
    dates = cal[max(0, first - warmup_days):]
    values, filled = {}, {}
    for key, s in series.items():
        s = s[~s.index.duplicated(keep="last")].sort_index()
        raw = s.reindex(dates)
        values[key] = raw.ffill(limit=max_ffill)
        filled[key] = raw.isna() & values[key].notna()
    return Aligned(dates=dates, values=values, filled=filled,
                   window=(cal[first], dates[-1]), warmup_days=warmup_days)
