"""Recompute the ICE US Dollar Index from its six component FX rates."""
import numpy as np
import pandas as pd

DXY_CONST = 50.14348112
ICE_WEIGHTS = {"EURUSD": -0.576, "USDJPY": 0.136, "GBPUSD": -0.119,
               "USDCAD": 0.091, "USDSEK": 0.042, "USDCHF": 0.036}
FX_SYMBOLS = {"EURUSD": "EUR/USD", "USDJPY": "USD/JPY", "GBPUSD": "GBPUSD=X",
              "USDCAD": "USD/CAD", "USDSEK": "USD/SEK", "USDCHF": "USD/CHF"}
DXY_TOLERANCE = 0.005


def compute_dxy(fx: pd.DataFrame) -> pd.Series:
    fx = fx[list(ICE_WEIGHTS)].dropna()
    log_sum = sum(w * np.log(fx[k]) for k, w in ICE_WEIGHTS.items())
    s = DXY_CONST * np.exp(log_sum)
    s.name = "dxy"
    return s


def max_rel_error(official: pd.Series, computed: pd.Series) -> float:
    shared = official.index.intersection(computed.index)
    return float((computed[shared] / official[shared] - 1).abs().max())


def mean_rel_error(official: pd.Series, computed: pd.Series) -> float:
    shared = official.index.intersection(computed.index)
    return float((computed[shared] / official[shared] - 1).abs().mean())
