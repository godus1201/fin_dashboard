import pandas as pd

from pipeline.store import append_raw, read_raw


def test_read_raw_missing_returns_empty(tmp_path):
    assert read_raw("dxy", tmp_path).empty


def test_append_raw_overrides_overlap(tmp_path):
    a = pd.Series([1.0, 2.0], index=pd.to_datetime(["2024-01-02", "2024-01-03"]))
    b = pd.Series([9.0, 4.0, 3.0], index=pd.to_datetime(["2024-01-03", "2024-01-05", "2024-01-04"]))
    append_raw("x", a, tmp_path)
    out = append_raw("x", b, tmp_path)
    assert out.index.strftime("%Y-%m-%d").tolist() == ["2024-01-02", "2024-01-03", "2024-01-04", "2024-01-05"]
    assert out.tolist() == [1.0, 9.0, 3.0, 4.0]
    assert read_raw("x", tmp_path).equals(out)


def test_append_raw_creates_dir_and_names_series(tmp_path):
    raw = tmp_path / "nested" / "raw"
    out = append_raw("gold", pd.Series([1.5], index=pd.to_datetime(["2024-01-02"])), raw)
    assert (raw / "gold.csv").read_text().splitlines()[0] == "date,value"
    assert out.name == "gold" and read_raw("gold", raw).name == "gold"
