from pathlib import Path

import pandas as pd


def test_archive_file_shape():
    df = pd.read_csv(Path("data/raw/fng_archive.csv"), parse_dates=["date"])
    assert list(df.columns) == ["date", "value"]
    assert df["date"].min() <= pd.Timestamp("2011-12-31")
    assert df["date"].is_monotonic_increasing and df["date"].is_unique
    assert df["value"].between(0, 100).all()
