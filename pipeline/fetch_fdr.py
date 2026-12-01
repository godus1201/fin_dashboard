"""Fetch daily closes through the `fdr` CLI (FinanceDataReader)."""
import io
import subprocess
import time

import pandas as pd

from pipeline.errors import FetchError


def parse_fdr_csv(text: str) -> pd.Series:
    """Parse `fdr price ... -f csv` output into a Close series, dropping empty rows."""
    if not text.strip():
        return pd.Series(dtype=float, index=pd.DatetimeIndex([], name="date"))
    df = pd.read_csv(io.StringIO(text), index_col=0, parse_dates=True)
    s = df["Close"].dropna().astype(float)
    s.index = pd.DatetimeIndex(s.index, name="date")
    return s


def fetch_fdr(symbol: str, start: str, retries: int = 3) -> pd.Series:
    last_error = "unknown"
    for attempt in range(retries):
        if attempt:
            time.sleep(2 * attempt)
        try:
            proc = subprocess.run(
                ["fdr", "price", symbol, "-s", start, "-f", "csv"],
                capture_output=True, text=True, timeout=120,
            )
        except (OSError, subprocess.TimeoutExpired) as e:
            last_error = repr(e)
            continue
        if proc.returncode == 0:
            try:
                s = parse_fdr_csv(proc.stdout)
            except (KeyError, ValueError) as e:
                last_error = f"unparseable output: {e!r}"
                continue
            if not s.empty:
                return s
            last_error = "empty result"
        else:
            last_error = (proc.stderr or proc.stdout).strip()[-300:]
    raise FetchError(f"fdr {symbol} from {start}: {last_error}")
