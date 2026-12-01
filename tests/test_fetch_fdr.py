from pathlib import Path

import pandas as pd
import pytest

from pipeline.errors import FetchError
from pipeline.fetch_fdr import fetch_fdr, parse_fdr_csv


def test_parse_fdr_csv_uses_close_and_drops_nan_rows():
    s = parse_fdr_csv(Path("tests/fixtures/fdr_sample.csv").read_text())
    assert s.index[0] == pd.Timestamp("2026-11-27")
    assert s.iloc[-1] == pytest.approx(104.4020004272461)
    assert len(s) == 3
    assert pd.Timestamp("2026-11-29") not in s.index


def test_parse_fdr_csv_empty_text_returns_empty():
    assert parse_fdr_csv("").empty


def test_fetch_fdr_raises_on_bad_symbol():
    with pytest.raises(FetchError):
        fetch_fdr("NO_SUCH_SYMBOL_XYZ", "2026-11-01", retries=1)
