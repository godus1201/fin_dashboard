import pandas as pd

from pipeline.fx_dates import to_ny_close_dates


def _s(dates):
    return pd.Series(range(len(dates)), index=pd.DatetimeIndex(pd.to_datetime(dates), name="date"), dtype=float)


def test_summer_labels_sun_to_thu_map_to_previous_ny_close():
    # During UK summer time Yahoo labels London-midnight bars one day early (Sun..Thu).
    s = _s(["2026-10-04", "2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08"])
    out = to_ny_close_dates(s)
    assert out.index.strftime("%Y-%m-%d").tolist() == ["2026-10-02", "2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08"]
    assert out.tolist() == [0.0, 1.0, 2.0, 3.0, 4.0]


def test_winter_labels_mon_to_fri_map_to_previous_business_day():
    s = _s(["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20"])
    out = to_ny_close_dates(s)
    assert out.index.strftime("%Y-%m-%d").tolist() == ["2026-11-13", "2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19"]


def test_mapping_never_produces_duplicate_or_weekend_dates():
    s = _s(pd.date_range("2025-01-01", "2026-11-30", freq="D"))   # every calendar day
    out = to_ny_close_dates(s)
    assert out.index.is_unique and out.index.is_monotonic_increasing
    assert (out.index.day_of_week < 5).all()


from datetime import UTC, datetime


def test_in_progress_bar_dropped_once_it_has_drifted():
    # winter: label 12-01 is the London bar of 12-01, in progress until midnight
    s = _s(["2026-11-30", "2026-12-01"])
    late = to_ny_close_dates(s, now_utc=datetime(2026, 12, 1, 6, 52, tzinfo=UTC))
    assert late.index.strftime("%Y-%m-%d").tolist() == ["2026-11-27"]
    early = to_ny_close_dates(s, now_utc=datetime(2026, 12, 1, 0, 30, tzinfo=UTC))
    assert early.index.strftime("%Y-%m-%d").tolist() == ["2026-11-27", "2026-11-30"]


def test_in_progress_bar_rule_in_summer_time():
    # summer: label 06-30 is the London bar of 07-01 (starts 23:00 UTC on 06-30)
    s = _s(["2026-06-29", "2026-06-30"])
    early = to_ny_close_dates(s, now_utc=datetime(2026, 6, 30, 23, 30, tzinfo=UTC))   # London 00:30
    assert early.index.strftime("%Y-%m-%d").tolist() == ["2026-06-29", "2026-06-30"]
    late = to_ny_close_dates(s, now_utc=datetime(2026, 7, 1, 12, 0, tzinfo=UTC))      # London 13:00
    assert late.index.strftime("%Y-%m-%d").tolist() == ["2026-06-29"]
