from datetime import UTC, date, datetime

import numpy as np
import pandas as pd

from pipeline.align import SERIES_KEYS, Aligned, align, common_window, last_complete_date, trim_incomplete


def _s(values, dates):
    return pd.Series(values, index=pd.DatetimeIndex(dates, name="date"), dtype=float)


def _bdays(start, n):
    return pd.bdate_range(start, periods=n)


def test_last_complete_date():
    # Daily futures/index bars close at 17:00 New York time.
    # 2026-12-01 22:30 UTC = New York 17:30 -> that day is complete
    assert last_complete_date(datetime(2026, 12, 1, 22, 30, tzinfo=UTC)) == date(2026, 12, 1)
    # 2026-12-01 21:30 UTC = New York 16:30 -> only the previous day is complete
    assert last_complete_date(datetime(2026, 12, 1, 21, 30, tzinfo=UTC)) == date(2026, 11, 30)
    # scheduled run: 00:30 UTC Tuesday = Monday 19:30 New York -> Monday complete
    assert last_complete_date(datetime(2026, 12, 1, 0, 30, tzinfo=UTC)) == date(2026, 11, 30)


def test_trim_incomplete():
    s = _s([1, 2, 3], ["2026-11-27", "2026-11-30", "2026-12-01"])
    assert trim_incomplete(s, date(2026, 11, 30)).index[-1] == pd.Timestamp("2026-11-30")


def test_common_window():
    series = {
        "dxy": _s([1, 2, 3], ["2000-01-03", "2026-11-27", "2026-11-30"]),
        "fng": _s([1, 2], ["2011-01-03", "2026-11-27"]),
    }
    assert common_window(series) == (pd.Timestamp("2011-01-03"), pd.Timestamp("2026-11-27"))


def _five(cal, **override):
    base = {k: _s(np.arange(len(cal)) + 1.0, cal) for k in SERIES_KEYS}
    base.update(override)
    return base


def test_align_ffill_limit():
    cal = _bdays("2024-01-01", 10)
    fng = _s([1.0, 2.0, 3.0, 10.0], [cal[0], cal[1], cal[2], cal[9]])
    a = align(_five(cal, fng=fng), warmup_days=0)
    v, f = a.values["fng"], a.filled["fng"]
    assert v.iloc[3:6].tolist() == [3.0, 3.0, 3.0]          # days 4-6 filled
    assert f.iloc[3:6].tolist() == [True, True, True]
    assert v.iloc[6:9].isna().all()                          # days 7-9 stay empty
    assert not f.iloc[6:9].any() and not f.iloc[[0, 1, 2, 9]].any()


def test_align_warmup_and_equal_length():
    cal = _bdays("2010-01-01", 2000)
    fng = _s(np.ones(501), cal[1499:])
    a = align(_five(cal, fng=fng), warmup_days=1000)
    assert isinstance(a, Aligned)
    assert a.window == (cal[1499], cal[-1])
    assert len(a.dates) == 1000 + 501 and a.dates[0] == cal[499]
    assert all(len(v) == len(a.dates) for v in a.values.values())
    assert all(len(v) == len(a.dates) for v in a.filled.values())
    assert a.values["fng"].iloc[:1000].isna().all()
    assert a.warmup_days == 1000


def test_align_warmup_shorter_than_history_starts_at_beginning():
    cal = _bdays("2024-01-01", 20)
    fng = _s(np.ones(10), cal[10:])
    a = align(_five(cal, fng=fng), warmup_days=1000)
    assert a.dates[0] == cal[0]


def test_align_drops_non_calendar_dates():
    cal = _bdays("2024-01-01", 5)                            # Mon..Fri
    krw = _s([1, 2, 3, 4, 5, 6], list(cal) + [pd.Timestamp("2024-01-06")])  # Saturday extra
    a = align(_five(cal, usdkrw=krw), warmup_days=0)
    assert pd.Timestamp("2024-01-06") not in a.dates


def test_window_ends_at_calendar_end_and_lagging_series_fill_then_go_empty():
    # A series that stops early (stale source) must not hold the others back:
    # it is carried for up to 3 days (flagged) and then left empty.
    cal = _bdays("2024-01-01", 10)
    fng = _s([1.0, 2.0, 3.0, 4.0, 5.0], cal[:5])
    a = align(_five(cal, fng=fng), warmup_days=0)
    assert a.window[1] == cal[-1] and a.dates[-1] == cal[-1]
    assert a.values["dxy"].iloc[-1] == 10.0
    assert a.values["fng"].iloc[5:8].tolist() == [5.0, 5.0, 5.0]
    assert a.filled["fng"].iloc[5:8].all()
    assert a.values["fng"].iloc[8:].isna().all()


def test_align_window_start_snaps_to_calendar():
    cal = _bdays("2024-01-01", 5)
    dxy = _s([1, 2, 4, 5], [cal[0], cal[1], cal[3], cal[4]])  # DXY closed on cal[2]
    fng = _s([1, 1, 1], cal[2:])                             # F&G starts on that day
    a = align(_five(cal, dxy=dxy, fng=fng), warmup_days=0)
    assert a.window[0] == cal[3]
