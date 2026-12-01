import pandas as pd
import pytest

from pipeline.fng_merge import FNG_MAE_WARN, load_fng_archive, merge_fng, overlap_mae


def test_merge_prefers_cnn_and_labels_source():
    arc = pd.Series([10.0, 20.0, 30.0], index=pd.to_datetime(["2024-01-02", "2024-01-03", "2024-01-04"]))
    cnn = pd.Series([21.0, 40.0], index=pd.to_datetime(["2024-01-03", "2024-01-05"]))
    vals, src = merge_fng(cnn, arc)
    assert vals.tolist() == [10.0, 21.0, 30.0, 40.0]
    assert src.tolist() == ["archive", "cnn", "archive", "cnn"]
    assert vals.index.equals(src.index)


def test_merge_with_empty_cnn_uses_archive_only():
    arc = pd.Series([10.0], index=pd.to_datetime(["2024-01-02"]))
    vals, src = merge_fng(pd.Series(dtype=float, index=pd.DatetimeIndex([])), arc)
    assert vals.tolist() == [10.0] and src.tolist() == ["archive"]


def test_overlap_mae():
    arc = pd.Series([10.0, 20.0], index=pd.to_datetime(["2024-01-02", "2024-01-03"]))
    cnn = pd.Series([13.0, 21.0], index=pd.to_datetime(["2024-01-02", "2024-01-03"]))
    assert overlap_mae(cnn, arc) == pytest.approx(2.0)
    assert overlap_mae(cnn.iloc[:0], arc) is None
    assert FNG_MAE_WARN == 2.0


def test_load_fng_archive_real_file():
    s = load_fng_archive("data/raw/fng_archive.csv")
    assert s.index[0] == pd.Timestamp("2011-01-03") and s.iloc[0] == 68.0
