"""Combine CNN Fear & Greed values with the pinned historical archive."""
from pathlib import Path

import pandas as pd

FNG_MAE_WARN = 2.0


def load_fng_archive(path: Path) -> pd.Series:
    df = pd.read_csv(path, parse_dates=["date"])
    return pd.Series(df["value"].astype(float).to_numpy(), index=pd.DatetimeIndex(df["date"], name="date"), name="fng")


def merge_fng(cnn: pd.Series, archive: pd.Series) -> tuple[pd.Series, pd.Series]:
    """CNN wins on shared dates; the archive fills every date CNN lacks."""
    arc_only = archive[~archive.index.isin(cnn.index)]
    values = pd.concat([arc_only, cnn]).sort_index().astype(float)
    source = pd.Series(["archive"] * len(arc_only) + ["cnn"] * len(cnn), index=arc_only.index.append(cnn.index)).sort_index()
    values.name, source.name = "fng", "fng_source"
    return values, source


def overlap_mae(cnn: pd.Series, archive: pd.Series) -> float | None:
    shared = cnn.index.intersection(archive.index)
    if len(shared) == 0:
        return None
    return float((cnn[shared] - archive[shared]).abs().mean())
