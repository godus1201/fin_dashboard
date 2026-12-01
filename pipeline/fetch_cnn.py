"""Fetch CNN Fear & Greed history from CNN's (unofficial) dataviz endpoint."""
import datetime as dt

import pandas as pd
import requests

from pipeline.errors import FetchError

CNN_URL = "https://production.dataviz.cnn.io/index/fearandgreed/graphdata/{start}"
CNN_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                  "(KHTML, like Gecko) Chrome/131.0 Safari/537.36",
    "Referer": "https://edition.cnn.com/",
    "Accept": "application/json, text/plain, */*",
}
# CNN's own history before this date contains placeholder 50.0 values and outliers
# (see data/raw/SOURCES.md); the archive covers earlier dates instead.
CNN_RELIABLE_FROM = "2021-02-01"


def parse_cnn_payload(payload: dict) -> pd.Series:
    points = payload["fear_and_greed_historical"]["data"]
    dates = [dt.datetime.fromtimestamp(p["x"] / 1000, dt.UTC).date() for p in points]
    s = pd.Series([float(p["y"]) for p in points], index=pd.DatetimeIndex(pd.to_datetime(dates), name="date"))
    s = s[~s.index.duplicated(keep="last")].sort_index()
    return s[s.index >= pd.Timestamp(CNN_RELIABLE_FROM)]


def fetch_cnn_fng(start: str, timeout: float = 30) -> pd.Series:
    try:
        resp = requests.get(CNN_URL.format(start=start), headers=CNN_HEADERS, timeout=timeout)
    except requests.RequestException as e:
        raise FetchError(f"CNN request failed: {e!r}") from e
    if resp.status_code != 200:
        raise FetchError(f"CNN HTTP {resp.status_code}: {resp.text[:200]}")
    try:
        series = parse_cnn_payload(resp.json())
    except (ValueError, KeyError, TypeError) as e:
        raise FetchError(f"CNN payload unusable: {e!r}") from e
    if series.empty:
        raise FetchError("CNN returned no usable data points")
    return series


def parse_cnn_current(payload: dict) -> float:
    return float(payload["fear_and_greed"]["score"])


def fetch_cnn_current(timeout: float = 30) -> float:
    """Current (intraday) Fear & Greed score."""
    start = (dt.datetime.now(dt.UTC).date() - dt.timedelta(days=7)).isoformat()
    try:
        resp = requests.get(CNN_URL.format(start=start), headers=CNN_HEADERS, timeout=timeout)
    except requests.RequestException as e:
        raise FetchError(f"CNN request failed: {e!r}") from e
    if resp.status_code != 200:
        raise FetchError(f"CNN HTTP {resp.status_code}: {resp.text[:200]}")
    try:
        return parse_cnn_current(resp.json())
    except (ValueError, KeyError, TypeError) as e:
        raise FetchError(f"CNN payload unusable: {e!r}") from e
