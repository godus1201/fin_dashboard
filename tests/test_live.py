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


def fake(bars=BARS, cnn=lambda: 29.06, fail=(), stored=None):
    def fdr(symbol, start):
        if symbol in fail:
            raise FetchError(symbol)
        return bars[symbol]
    stored = stored or {}
    return LiveFetchers(fdr=fdr, cnn_now=cnn, stored=lambda key: stored.get(key, _s([])))


def rows_by_date(live):
    return {r["date"]: r for r in live["rows"]}


def test_live_session_date():
    assert live_session_date(datetime(2026, 12, 1, 8, 0, tzinfo=UTC)) == date(2026, 12, 1)     # NY 03:00 Tue
    assert live_session_date(datetime(2026, 12, 1, 23, 0, tzinfo=UTC)) == date(2026, 12, 2)    # NY 18:00 Tue
    assert live_session_date(datetime(2026, 12, 4, 23, 0, tzinfo=UTC)) == date(2026, 12, 7)    # NY 18:00 Fri -> Mon
    assert live_session_date(datetime(2026, 12, 5, 15, 0, tzinfo=UTC)) == date(2026, 12, 7)    # Saturday -> Mon


def test_build_live_before_us_cash_open():
    live = build_live(NOW, fake())
    assert live["as_of"] == "2026-12-01T17:00:00+09:00" and live["errors"] == []
    assert [r["date"] for r in live["rows"]] == ["2026-11-30", "2026-12-01"]
    today = rows_by_date(live)["2026-12-01"]
    assert today["closed"] is False
    v = today["values"]
    assert v["dxy"] == 104.27 and v["gold"] == 3674.6 and v["silver"] == 44.07
    assert v["usdkrw"] == 1325.03 and v["fng"] == 29.06
    assert v["spx"] == pytest.approx(7344.73 * 7371.25 / 7351.0)        # futures-implied
    assert today["estimated"] == ["spx"]


def test_build_live_uses_cash_index_when_open():
    bars = dict(BARS, **{"^GSPC": _s([("2026-11-30", 7344.73), ("2026-12-01", 7360.0)])})
    today = rows_by_date(build_live(NOW, fake(bars=bars)))["2026-12-01"]
    assert today["values"]["spx"] == 7360.0 and today["estimated"] == []


def test_previous_session_is_a_closed_row():
    # the page drops it when the daily data already has that date
    prev = rows_by_date(build_live(NOW, fake()))["2026-11-30"]
    assert prev["closed"] is True and prev["estimated"] == []
    assert prev["values"]["dxy"] == 104.39 and prev["values"]["gold"] == 3665.8
    assert prev["values"]["spx"] == 7344.73


# New York 18:30 Tue (KST 08:30 Wed): 12-01 closed, futures already trade the 12-02 session,
# DXY has no 12-02 bar yet (Yahoo dates it by New York calendar day) and is paused at the close.
AFTER_REOPEN = datetime(2026, 12, 1, 23, 30, tzinfo=UTC)
REOPEN_BARS = dict(BARS, **{
    "GC=F": _s([("2026-11-30", 3665.8), ("2026-12-01", 3629.4), ("2026-12-02", 3623.3)]),
    "SI=F": _s([("2026-11-30", 42.92), ("2026-12-01", 43.35), ("2026-12-02", 43.21)]),
    "ES=F": _s([("2026-11-30", 7351.0), ("2026-12-02", 7409.5)]),            # 12-01 bar missing
    "^GSPC": _s([("2026-11-30", 7344.73), ("2026-12-01", 7404.2)]),
    "DX-Y.NYB": _s([("2026-11-30", 104.39), ("2026-12-01", 104.729)]),
    "USD/KRW": _s([("2026-12-01", 1325.03), ("2026-12-02", 1328.36)]),
})


def test_after_utc_midnight_has_closed_and_live_rows():
    after_utc_midnight = datetime(2026, 12, 2, 0, 30, tzinfo=UTC)     # NY 19:30: fdr dates the new bar 12-02
    live = build_live(after_utc_midnight, fake(bars=REOPEN_BARS, stored=STORED))
    assert [r["date"] for r in live["rows"]] == ["2026-12-01", "2026-12-02"]
    closed, today = live["rows"]
    assert closed["closed"] is True
    assert closed["values"]["gold"] == 3632.0 and closed["values"]["spx"] == 7404.2   # stored close
    assert closed["values"]["dxy"] == 104.729
    assert today["closed"] is False
    assert today["values"]["gold"] == 3623.3 and today["values"]["silver"] == 43.21
    assert today["values"]["dxy"] == 104.729                            # latest DXY price
    assert today["values"]["usdkrw"] == 1328.36
    # ES has no 12-01 bar: estimate from the latest day with both the index and futures
    assert today["values"]["spx"] == pytest.approx(7344.73 * 7409.5 / 7351.0)
    assert today["estimated"] == ["spx"]


def test_between_close_and_reopen_only_the_closed_row():
    bars = dict(REOPEN_BARS, **{"GC=F": BARS["GC=F"], "SI=F": BARS["SI=F"], "ES=F": BARS["ES=F"]})
    live = build_live(datetime(2026, 12, 1, 22, 30, tzinfo=UTC), fake(bars=bars))   # NY 17:30
    assert [(r["date"], r["closed"]) for r in live["rows"]] == [("2026-12-01", True)]


def test_weekend_only_the_closed_row():
    bars = {k: s[s.index <= "2026-12-04"] for k, s in REOPEN_BARS.items()}
    bars = dict(bars, **{"DX-Y.NYB": _s([("2026-12-03", 104.5), ("2026-12-04", 104.6)])})
    live = build_live(datetime(2026, 12, 5, 15, 0, tzinfo=UTC), fake(bars=bars))    # Saturday
    assert [(r["date"], r["closed"]) for r in live["rows"]] == [("2026-12-04", True)]


def test_no_rows_without_any_session_bars():
    live = build_live(NOW, fake(fail=("DX-Y.NYB", "GC=F", "SI=F", "ES=F")))
    assert live["rows"] == []
    assert live["errors"][:3] == ["dxy", "gold", "silver"]


def test_failed_source_is_null_and_reported():
    def boom():
        raise FetchError("cnn blocked")
    live = build_live(NOW, fake(cnn=boom, fail=("SI=F",)))
    today = rows_by_date(live)["2026-12-01"]
    assert today["values"]["fng"] is None and today["values"]["silver"] is None
    assert sorted(live["errors"]) == ["fng", "silver"]


# NY 18:30 Tue (KST 08:30 Wed), before UTC midnight: fdr dates the new 12-02 session's live bar 12-01
# (UTC), so GC=F/SI=F/ES=F "12-01" hold the new session's price, and there is no 12-02 bar yet.
BEFORE_UTC_MIDNIGHT = dict(REOPEN_BARS, **{
    "GC=F": _s([("2026-11-30", 3665.8), ("2026-12-01", 3626.6)]),
    "SI=F": _s([("2026-11-30", 42.92), ("2026-12-01", 43.30)]),
    "ES=F": _s([("2026-11-30", 7351.0), ("2026-12-01", 7409.5)]),
})
STORED = {"gold": _s([("2026-12-01", 3632.0)]), "silver": _s([("2026-12-01", 43.38)])}


def test_reopen_before_utc_midnight_live_row_uses_the_misdated_bar():
    live = build_live(AFTER_REOPEN, fake(bars=BEFORE_UTC_MIDNIGHT, stored=STORED))
    assert [(r["date"], r["closed"]) for r in live["rows"]] == [("2026-12-01", True), ("2026-12-02", False)]
    closed, today = live["rows"]
    assert closed["values"]["gold"] == 3632.0 and closed["values"]["silver"] == 43.38   # stored close
    assert today["values"]["gold"] == 3626.6 and today["values"]["silver"] == 43.30     # new session price
    # anchor on 11-30: the 12-01 futures bar is the new session, not the 12-01 close
    assert today["values"]["spx"] == pytest.approx(7344.73 * 7409.5 / 7351.0)


def test_reopen_closed_row_without_stored_close_is_null():
    closed = build_live(AFTER_REOPEN, fake(bars=BEFORE_UTC_MIDNIGHT))["rows"][0]
    assert closed["values"]["gold"] is None and closed["values"]["silver"] is None


def test_before_reopen_closed_row_uses_fetched_close():
    bars = dict(BEFORE_UTC_MIDNIGHT, **{"GC=F": _s([("2026-11-30", 3665.8), ("2026-12-01", 3632.5)])})
    live = build_live(datetime(2026, 12, 1, 22, 30, tzinfo=UTC), fake(bars=bars, stored=STORED))   # NY 17:30
    assert [(r["date"], r["closed"]) for r in live["rows"]] == [("2026-12-01", True)]
    assert live["rows"][0]["values"]["gold"] == 3632.5
