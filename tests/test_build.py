import json
from datetime import UTC, datetime, timedelta

import pandas as pd
import pytest

from pipeline.build import SERIES_SYMBOLS, SOURCE_LABELS, Fetchers, run
from pipeline.errors import FetchError
from pipeline.store import read_raw

NOW = datetime(2026, 12, 1, 23, 30, tzinfo=UTC)       # NY 18:30 -> 2026-12-01 complete
SCHEDULED = datetime(2026, 12, 2, 0, 30, tzinfo=UTC)  # cron time: London bar of 12-02 is 30 min old
CAL = pd.bdate_range("2005-01-03", "2026-12-02")


def _series(start, end, value):
    idx = CAL[(CAL >= pd.Timestamp(start)) & (CAL <= pd.Timestamp(end))]
    return pd.Series(value, index=pd.DatetimeIndex(idx, name="date"), dtype=float)


def _raises(*_a, **_k):
    raise FetchError("blocked")


def fake_fetchers(fail=(), cnn=None, fx=False):
    def fdr(symbol, start):
        key = {v: k for k, v in SERIES_SYMBOLS.items()}.get(symbol)
        if key in fail or (key is None and not fx):
            raise FetchError(f"{symbol} blocked")
        base = {"dxy": 100.0, "usdkrw": 1300.0, "gold": 2000.0, "silver": 25.0, "spx": 5000.0}.get(key, 1.0)
        s = _series("2005-01-03", "2026-12-02", base)
        return s[s.index >= pd.Timestamp(start)]

    def cnn_fetch(start):
        s = _series("2021-02-01", "2026-12-02", 55.0)
        return s[s.index >= pd.Timestamp(start)]

    return Fetchers(fdr=fdr, cnn=cnn or cnn_fetch)


@pytest.fixture
def raw(tmp_path):
    d = tmp_path / "raw"
    d.mkdir()
    arc = _series("2011-01-03", "2021-01-29", 40.0)
    pd.DataFrame({"date": arc.index.strftime("%Y-%m-%d"), "value": arc.values}).to_csv(d / "fng_archive.csv", index=False)
    return d


def test_payload_lengths_and_window(raw, tmp_path):
    out = tmp_path / "site" / "dashboard.json"
    p = run(raw, out, NOW, fake_fetchers())
    assert json.loads(out.read_text()) == p
    n = len(p["dates"])
    assert set(p["series"]) == set(p["filled"]) == {"dxy", "usdkrw", "gold", "silver", "fng", "spx"}
    assert SERIES_SYMBOLS["spx"] == "^GSPC" and p["series"]["spx"][-1] == 5000.0
    assert all(len(v) == n for v in p["series"].values())
    assert all(len(v) == n for v in p["filled"].values())
    assert len(p["fng_source"]) == n
    assert p["window"] == {"start": "2011-01-03", "end": "2026-12-01"}   # 12-02 is incomplete
    assert p["dates"][-1] == "2026-12-01" and p["dates"].index("2011-01-03") == 1000
    assert p["warmup_days"] == 1000 and p["stale"] == []
    assert p["sources"] == SOURCE_LABELS
    assert p["generated_at"] == "2026-12-02T08:30:00+09:00"
    i = p["dates"].index("2021-01-29")
    assert p["fng_source"][i] == "archive" and p["fng_source"][i + 1] == "cnn"
    assert p["series"]["fng"][0] is None and p["fng_source"][0] is None


def test_run_marks_stale_and_keeps_old_data(raw, tmp_path):
    out = tmp_path / "out.json"
    first = run(raw, out, NOW, fake_fetchers())
    p = run(raw, out, NOW + timedelta(days=1), fake_fetchers(cnn=_raises))
    assert p["stale"] == ["fng"]
    assert p["window"]["end"] == "2026-12-02"                 # healthy series keep advancing
    assert p["series"]["fng"][:-1] == first["series"]["fng"]  # stored F&G kept as-is
    assert p["series"]["fng"][-1] == first["series"]["fng"][-1] and p["filled"]["fng"][-1] == 1


def test_run_fails_when_no_data_at_all(raw, tmp_path):
    with pytest.raises(RuntimeError, match="gold"):
        run(raw, tmp_path / "out.json", NOW, fake_fetchers(fail=("gold",)))


def test_incomplete_bar_is_never_stored(raw, tmp_path):
    run(raw, tmp_path / "out.json", NOW, fake_fetchers())    # fetchers return 2026-12-02 too
    for key in ("dxy", "fng_cnn"):
        assert read_raw(key, raw).index.max() == pd.Timestamp("2026-12-01")
    assert read_raw("gold", raw).index.max() == pd.Timestamp("2026-11-30")    # futures reopened at NY 18:00


def test_dxy_fallback_uses_formula_without_touching_official_data(raw, tmp_path):
    first = run(raw, tmp_path / "out.json", NOW - timedelta(days=3), fake_fetchers())   # official to 11-27
    stored = read_raw("dxy", raw)
    p = run(raw, tmp_path / "out.json", SCHEDULED, fake_fetchers(fail=("dxy",), fx=True))
    assert p["stale"] == ["dxy"]
    assert read_raw("dxy", raw).equals(stored)                       # official file untouched
    i = p["dates"].index("2026-11-27")
    assert p["series"]["dxy"][i] == 100.0                            # official value kept
    assert p["series"]["dxy"][-1] == pytest.approx(50.14348112)     # formula only after it (FX = 1.0)
    assert p["dates"][-2:] == ["2026-11-30", "2026-12-01"]           # weekdays only
    assert first["stale"] == []


def test_incremental_fetch_starts_ten_days_before_last_stored(raw, tmp_path):
    run(raw, tmp_path / "out.json", NOW, fake_fetchers())
    seen = []
    f = fake_fetchers()
    inner = f.fdr
    f.fdr = lambda sym, start: seen.append((sym, start)) or inner(sym, start)
    run(raw, tmp_path / "out.json", NOW, f)
    assert ("DX-Y.NYB", "2026-11-21") in seen                 # stored last 2026-12-01 - 10 days


def test_usdkrw_is_redated_to_ny_close(raw, tmp_path):
    f = fake_fetchers()
    inner = f.fdr

    def fdr(sym, start):
        s = inner(sym, start)
        if sym == "USD/KRW":                                   # value encodes the Yahoo label
            s = pd.Series([float(d.strftime("%Y%m%d")) for d in s.index], index=s.index)
        return s
    f.fdr = fdr
    run(raw, tmp_path / "out.json", SCHEDULED, f)
    krw = read_raw("usdkrw", raw)
    assert krw[pd.Timestamp("2026-11-27")] == 20261130.0     # Monday's bar -> Friday's NY close
    assert krw.index.max() == pd.Timestamp("2026-12-01")      # label 12-02 -> NY close 12-01


def test_usdkrw_in_progress_bar_not_stored_midday(raw, tmp_path):
    midday = datetime(2026, 12, 1, 12, 0, tzinfo=UTC)      # London bar of 12-01 is 12h old
    f = fake_fetchers()
    inner = f.fdr
    f.fdr = lambda sym, start: inner(sym, start)[lambda s: s.index <= "2026-12-01"]
    run(raw, tmp_path / "out.json", midday, f)
    assert read_raw("usdkrw", raw).index.max() == pd.Timestamp("2026-11-27")


# Futures reopen at 18:00 New York for the next session. Until UTC midnight fdr (which dates Yahoo
# bars in UTC) puts that session's live bar on the date that just closed, so a gold/silver value
# for that date fetched then is the new session's price, not the close.
CLEAN = datetime(2026, 12, 1, 22, 30, tzinfo=UTC)      # NY 17:30 Tue: 12-01 closed, futures not reopened


def _futures_fetchers(gold_on_dec1):
    base = fake_fetchers()

    def fdr(symbol, start):
        s = base.fdr(symbol, start)
        if symbol in ("GC=F", "SI=F"):
            s = s.copy()
            s[pd.Timestamp("2026-12-01")] = gold_on_dec1
        return s
    return Fetchers(fdr=fdr, cnn=base.cnn)


def test_futures_close_taken_before_reopen_is_kept_after_reopen(raw, tmp_path):
    run(raw, tmp_path / "out.json", CLEAN, _futures_fetchers(3632.0))
    assert read_raw("gold", raw)[pd.Timestamp("2026-12-01")] == 3632.0
    p = run(raw, tmp_path / "out.json", NOW, _futures_fetchers(3621.0))       # NY 18:30: live price
    assert read_raw("gold", raw)[pd.Timestamp("2026-12-01")] == 3632.0
    assert read_raw("silver", raw)[pd.Timestamp("2026-12-01")] == 3632.0
    assert p["series"]["gold"][-1] == 3632.0 and p["filled"]["gold"][-1] == 0
    assert read_raw("dxy", raw).index.max() == pd.Timestamp("2026-12-01")    # other series unaffected


def test_futures_close_is_overwritten_by_the_next_days_refetch(raw, tmp_path):
    run(raw, tmp_path / "out.json", CLEAN, _futures_fetchers(3632.0))
    run(raw, tmp_path / "out.json", CLEAN + timedelta(days=1), _futures_fetchers(3630.5))
    assert read_raw("gold", raw)[pd.Timestamp("2026-12-01")] == 3630.5


def test_no_reopen_on_friday_evening(raw, tmp_path):
    friday_evening = datetime(2026, 11, 27, 23, 30, tzinfo=UTC)              # NY 18:30 Fri
    run(raw, tmp_path / "out.json", friday_evening, fake_fetchers())
    assert read_raw("gold", raw).index.max() == pd.Timestamp("2026-11-27")
