"""Re-date Yahoo FX daily bars to the New York close they represent.

Yahoo's daily FX bar for London day L holds the price at the bar's start
(London midnight, about 19:00 New York), i.e. roughly the New York close of
the previous business day. During UK summer time the bar is also labelled one
calendar day early (L - 1), because London midnight falls on the previous UTC
day. See data/raw/SOURCES.md for the evidence (DXY formula error and FRED fit).
"""
from datetime import datetime
from zoneinfo import ZoneInfo

import pandas as pd

LONDON = ZoneInfo("Europe/London")


def _london_bar_day(label: pd.Timestamp) -> pd.Timestamp:
    nxt = label + pd.Timedelta(days=1)
    in_summer_time = bool(datetime(nxt.year, nxt.month, nxt.day, 12, tzinfo=LONDON).dst())
    return nxt if in_summer_time else label


# A bar still in progress shows the live price, not the price at its start. Within a few
# hours of London midnight the two are close; after that the bar is dropped until it ends.
MAX_IN_PROGRESS_HOURS = 3


def to_ny_close_dates(s: pd.Series, now_utc: datetime | None = None) -> pd.Series:
    bar_days = pd.DatetimeIndex([_london_bar_day(d) for d in s.index])
    keep = pd.Series(True, index=range(len(s)))
    if now_utc is not None:
        london_now = now_utc.astimezone(LONDON)
        today = pd.Timestamp(london_now.date())
        drifted = london_now.hour >= MAX_IN_PROGRESS_HOURS
        keep = pd.Series([(d < today) or (d == today and not drifted) for d in bar_days])
    mask = keep.to_numpy()
    out = pd.Series(s.to_numpy()[mask], index=pd.DatetimeIndex(bar_days[mask] - pd.offsets.BDay(1), name="date"), name=s.name)
    return out[~out.index.duplicated(keep="last")].sort_index()
