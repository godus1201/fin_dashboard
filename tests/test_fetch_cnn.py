import json
from pathlib import Path

import pandas as pd
import pytest
import requests

from pipeline import fetch_cnn
from pipeline.errors import FetchError
from pipeline.fetch_cnn import CNN_HEADERS, CNN_RELIABLE_FROM, fetch_cnn_fng, parse_cnn_payload

SAMPLE = json.loads(Path("tests/fixtures/cnn_sample.json").read_text())


def test_parse_cnn_dedupes_same_day():
    s = parse_cnn_payload(SAMPLE)
    assert s.index.is_unique and s.index.is_monotonic_increasing
    assert s.index.strftime("%Y-%m-%d").tolist() == ["2026-11-26", "2026-11-27", "2026-11-30", "2026-12-01"]
    assert s.iloc[-1] == pytest.approx(31.25)  # intraday point (01:00 UTC) wins over 00:00


def test_parse_cnn_drops_unreliable_early_values():
    s = parse_cnn_payload(SAMPLE)
    assert CNN_RELIABLE_FROM == "2021-02-01"
    assert s.index.min() >= pd.Timestamp(CNN_RELIABLE_FROM)


class _Resp:
    def __init__(self, status, text):
        self.status_code, self.text = status, text

    def json(self):
        return json.loads(self.text)


def test_fetch_cnn_raises_on_non_json(monkeypatch):
    monkeypatch.setattr(fetch_cnn.requests, "get", lambda *a, **k: _Resp(200, "<html>blocked</html>"))
    with pytest.raises(FetchError):
        fetch_cnn_fng("2024-01-01")


def test_fetch_cnn_raises_on_http_error(monkeypatch):
    monkeypatch.setattr(fetch_cnn.requests, "get", lambda *a, **k: _Resp(418, "I'm a teapot"))
    with pytest.raises(FetchError):
        fetch_cnn_fng("2024-01-01")


def test_fetch_cnn_raises_on_network_error(monkeypatch):
    def boom(*a, **k):
        raise requests.ConnectionError("down")
    monkeypatch.setattr(fetch_cnn.requests, "get", boom)
    with pytest.raises(FetchError):
        fetch_cnn_fng("2024-01-01")


def test_fetch_cnn_sends_browser_headers_and_start(monkeypatch):
    seen = {}

    def fake_get(url, headers=None, timeout=None):
        seen.update(url=url, headers=headers)
        return _Resp(200, json.dumps(SAMPLE))
    monkeypatch.setattr(fetch_cnn.requests, "get", fake_get)
    s = fetch_cnn_fng("2026-11-20")
    assert seen["url"].endswith("/graphdata/2026-11-20")
    assert seen["headers"] == CNN_HEADERS and "Mozilla" in CNN_HEADERS["User-Agent"]
    assert len(s) == 4


def test_fetch_cnn_raises_when_no_usable_points(monkeypatch):
    early_only = {"fear_and_greed_historical": {"data": [SAMPLE["fear_and_greed_historical"]["data"][0]]}}  # 2021-01-04
    monkeypatch.setattr(fetch_cnn.requests, "get", lambda *a, **k: _Resp(200, json.dumps(early_only)))
    with pytest.raises(FetchError):
        fetch_cnn_fng("2024-01-01")


def test_parse_cnn_current_score():
    from pipeline.fetch_cnn import parse_cnn_current
    assert parse_cnn_current(SAMPLE) == pytest.approx(SAMPLE["fear_and_greed"]["score"])
