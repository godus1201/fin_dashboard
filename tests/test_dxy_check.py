import numpy as np
import pandas as pd
import pytest

from pipeline.dxy_check import DXY_CONST, DXY_TOLERANCE, FX_SYMBOLS, ICE_WEIGHTS, compute_dxy, max_rel_error

D1 = pd.to_datetime(["2024-01-02"])


def test_constants():
    assert DXY_CONST == 50.14348112
    assert ICE_WEIGHTS == {"EURUSD": -0.576, "USDJPY": 0.136, "GBPUSD": -0.119,
                           "USDCAD": 0.091, "USDSEK": 0.042, "USDCHF": 0.036}
    assert set(FX_SYMBOLS) == set(ICE_WEIGHTS) and FX_SYMBOLS["GBPUSD"] == "GBPUSD=X"
    assert DXY_TOLERANCE == 0.005


def test_compute_dxy_unit_rates():
    fx = pd.DataFrame({k: [1.0] for k in ICE_WEIGHTS}, index=D1)
    assert compute_dxy(fx).iloc[0] == pytest.approx(50.14348112)


def test_compute_dxy_known_values():
    rates = {"EURUSD": 1.10, "USDJPY": 150.0, "GBPUSD": 1.27, "USDCAD": 1.35, "USDSEK": 10.4, "USDCHF": 0.88}
    expected = (50.14348112 * 1.10**-0.576 * 150**0.136 * 1.27**-0.119
                * 1.35**0.091 * 10.4**0.042 * 0.88**0.036)
    fx = pd.DataFrame({k: [v] for k, v in rates.items()}, index=D1)
    assert compute_dxy(fx).iloc[0] == pytest.approx(expected)


def test_compute_dxy_drops_incomplete_rows():
    idx = pd.to_datetime(["2024-01-02", "2024-01-03"])
    fx = pd.DataFrame({k: [1.0, 1.0] for k in ICE_WEIGHTS}, index=idx)
    fx.loc[idx[1], "USDSEK"] = np.nan
    assert compute_dxy(fx).index.tolist() == [idx[0]]


def test_max_rel_error():
    off = pd.Series([100.0, 100.0], index=pd.to_datetime(["2024-01-02", "2024-01-03"]))
    comp = pd.Series([100.2, 99.0], index=off.index)
    assert max_rel_error(off, comp) == pytest.approx(0.01)


def test_mean_rel_error_ignores_single_spike_scale():
    off = pd.Series([100.0] * 4, index=pd.to_datetime(["2024-01-02", "2024-01-03", "2024-01-04", "2024-01-05"]))
    comp = pd.Series([100.0, 100.0, 100.0, 102.0], index=off.index)
    from pipeline.dxy_check import mean_rel_error
    assert mean_rel_error(off, comp) == pytest.approx(0.005)
