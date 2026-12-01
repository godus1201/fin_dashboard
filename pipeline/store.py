"""Append-only raw series storage: one `date,value` CSV per series."""
from pathlib import Path

import pandas as pd


def _path(name: str, raw_dir: Path) -> Path:
    return Path(raw_dir) / f"{name}.csv"


def read_raw(name: str, raw_dir: Path) -> pd.Series:
    path = _path(name, raw_dir)
    if not path.exists():
        return pd.Series(dtype=float, index=pd.DatetimeIndex([], name="date"), name=name)
    df = pd.read_csv(path, parse_dates=["date"])
    s = pd.Series(df["value"].astype(float).to_numpy(), index=pd.DatetimeIndex(df["date"], name="date"), name=name)
    return s


def append_raw(name: str, new: pd.Series, raw_dir: Path) -> pd.Series:
    old = read_raw(name, raw_dir)
    new = pd.Series(new.astype(float).to_numpy(), index=pd.DatetimeIndex(new.index, name="date"), name=name)
    combined = pd.concat([old, new])
    combined = combined[~combined.index.duplicated(keep="last")].sort_index()
    combined.name = name
    path = _path(name, raw_dir)
    path.parent.mkdir(parents=True, exist_ok=True)
    pd.DataFrame({"date": combined.index.strftime("%Y-%m-%d"), "value": combined.to_numpy()}).to_csv(path, index=False)
    return combined
