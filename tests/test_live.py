from datetime import UTC, date, datetime

import pandas as pd
import pytest

from pipeline.errors import FetchError
from pipeline.live import LiveFetchers, build_live, live_session_date

NOW = datetime(2026, 12, 1, 8, 0, tzinfo=UTC)          # New York 03:00 Tue -> session 12-01


def _s(pairs):
    return pd.Series([v for _, v in pairs], index=pd.DatetimeIndex(pd.to_datetime([d for d, _ in pairs]), name="date"))


BARS = {
    "DX-Y.NYB": _s([("2026-11-30", 104.39), ("2026-12-01", 104.27)]),
    "GC=F": _s([("2026-11-30", 3665.8), ("2026-12-01", 3674.6)]),
    "SI=F": _s([("2026-11-30", 42.92), ("2026-12-01", 44.07)]),
    "ES=F": _s([("2026-11-30", 7351.0), ("2026-12-01", 7371.25)]),
    "^GSPC": _s([("2026-11-27", 7297.49), ("2026-11-30", 7344.73)]),
    "USD/KRW": _s([("2026-11-30", 1331.47), ("2026-12-01", 1325.03)]),
}


def fake(bars=BARS, cnn=lambda: 29.06, fail=()):
    def fdr(symbol, start):
        if symbol in fail:
            raise FetchError(symbol)
        return bars[symbol]
    return LiveFetchers(fdr=fdr, cnn_now=cnn)


def test_live_session_date():
    assert live_session_date(datetime(2026, 12, 1, 8, 0, tzinfo=UTC)) == date(2026, 12, 1)     # NY 03:00 Tue
    assert live_session_date(datetime(2026, 12, 1, 23, 0, tzinfo=UTC)) == date(2026, 12, 2)    # NY 18:00 Tue
    assert live_session_date(datetime(2026, 12, 4, 23, 0, tzinfo=UTC)) == date(2026, 12, 7)    # NY 18:00 Fri -> Mon
    assert live_session_date(datetime(2026, 12, 5, 15, 0, tzinfo=UTC)) == date(2026, 12, 7)    # Saturday -> Mon


def test_build_live_before_us_cash_open():
    live = build_live(NOW, fake())
    assert live["date"] == "2026-12-01"
    assert live["as_of"] == "2026-12-01T17:00:00+09:00"
    v = live["values"]
    assert v["dxy"] == 104.27 and v["gold"] == 3674.6 and v["silver"] == 44.07
    assert v["usdkrw"] == 1325.03 and v["fng"] == 29.06
    assert v["spx"] == pytest.approx(7344.73 * 7371.25 / 7351.0)        # futures-implied
    assert live["estimated"] == ["spx"] and live["errors"] == []
    assert live["closed"] is False


def test_build_live_uses_cash_index_when_open():
    bars = dict(BARS, **{"^GSPC": _s([("2026-11-30", 7344.73), ("2026-12-01", 7360.0)])})
    live = build_live(NOW, fake(bars=bars))
    assert live["values"]["spx"] == 7360.0 and live["estimated"] == []


AFTER_CLOSE = datetime(2026, 12, 1, 23, 30, tzinfo=UTC)  # New York 18:30 Tue: 12-01 closed, no 12-02 bar yet


def test_after_close_falls_back_to_session_that_just_closed():
    bars = dict(BARS, **{"^GSPC": _s([("2026-11-30", 7344.73), ("2026-12-01", 7404.2)]),
                         "USD/KRW": _s([("2026-12-01", 1325.03), ("2026-12-02", 1328.36)])})
    live = build_live(AFTER_CLOSE, fake(bars=bars))
    assert live["date"] == "2026-12-01"
    v = live["values"]
    assert v["dxy"] == 104.27 and v["gold"] == 3674.6 and v["silver"] == 44.07
    assert v["spx"] == 7404.2 and live["estimated"] == []
    assert v["usdkrw"] == 1328.36                                       # latest FX price, as before
    assert live["closed"] is True                                       # page labels it 마감, not 실시간


def test_session_without_bar_uses_latest_earlier_bar():
    # holiday / weekend: the page drops it when the daily data already has that date
    bars = dict(BARS, **{"DX-Y.NYB": _s([("2026-11-30", 104.39)])})
    live = build_live(NOW, fake(bars=bars))
    assert live["date"] == "2026-11-30" and live["values"]["dxy"] == 104.39


def test_no_live_point_without_dxy():
    live = build_live(NOW, fake(fail=("DX-Y.NYB",)))
    assert live["date"] is None and live["errors"][0] == "dxy"


def test_failed_source_is_null_and_reported():
    def boom():
        raise FetchError("cnn blocked")
    live = build_live(NOW, fake(cnn=boom, fail=("SI=F",)))
    assert live["date"] == "2026-12-01"
    assert live["values"]["fng"] is None and live["values"]["silver"] is None
    assert sorted(live["errors"]) == ["fng", "silver"]
