# 매크로 브리프 대시보드 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 달러인덱스, 원/달러, 금, 은, 금은비, CNN Fear & Greed를 같은 기간으로 맞춰 보여주는 정적 대시보드를 GitHub Pages에 배포하고, 매일 자동으로 갱신한다.

**Architecture:** Python 배치(`pipeline/`)가 `fdr` CLI와 CNN API로 원천 값을 받아 `data/raw/*.csv`에 누적 저장한다. 그다음 DXY 영업일 달력에 맞춰 정렬하고 `site/data/dashboard.json`을 만든다. 정적 페이지(`site/`)는 이 JSON을 읽어 이평선, 차이, 금은비를 브라우저에서 계산하고 ECharts로 그린다. GitHub Actions가 매일 배치를 실행하고 Pages에 배포한다.

**Tech Stack:** Python 3.12, uv, pandas, requests, pytest, `fdr` CLI(finance-datareader), 바닐라 JS(ES modules), Apache ECharts 5.5.1(CDN), `node --test`, GitHub Actions, GitHub Pages

**Spec:** `PRD.md`

## Global Constraints

- 원천 티커: DXY `DX-Y.NYB`, 원/달러 `USD/KRW`, 금 `GC=F`, 은 `SI=F`. 모두 `fdr price <심볼> -s <시작일> -f csv`로 받는다. `FinanceDataReader`를 import하지 않는다.
- CNN API: `https://production.dataviz.cnn.io/index/fearandgreed/graphdata/{YYYY-MM-DD}`
- 기준 달력은 DXY 거래일이다. 결측은 직전 값으로 최대 3영업일까지 채우고(`filled` 플래그), 그보다 긴 공백은 null로 둔다.
- warm-up은 1,000영업일이다. 이평선 입력 범위는 2~1,000 정수이고, 기본값은 DXY N=200, 금 M=200이다.
- 1년 = 252영업일, 3년 = 756영업일이다.
- 이격률 = `(값 / 이평선 − 1) × 100`, 절대 차이 = `값 − 이평선`, 금은비 = `금 / 은`
- Fear & Greed 병합: 겹치는 날짜는 CNN 값을 우선한다. 출처는 `"cnn"` 또는 `"archive"`로 기록한다. 겹치는 기간의 평균 절대 차이(MAE)가 2.0을 넘으면 경고한다.
- DXY 공식 산식: `50.14348112 × EURUSD^-0.576 × USDJPY^0.136 × GBPUSD^-0.119 × USDCAD^0.091 × USDSEK^0.042 × USDCHF^0.036`. 허용 오차는 0.5%이다.
- 미완성 봉 제외: 뉴욕 시간 18:00 이후면 뉴욕 기준 당일까지, 그 전이면 전날까지만 쓴다.
- Fear & Greed 구간: 0–25 극단적 공포, 25–45 공포, 45–55 중립, 55–75 탐욕, 75–100 극단적 탐욕
- 화면 문구는 한국어로 쓴다. 차트를 만드는 Task(8)는 시작 전에 `dataviz` 스킬을 로드한다.
- 파생 계산은 JS 한 곳에서만 한다. Python은 원천 값 정렬까지만 한다.
- CNN 요청에는 브라우저 형태의 `User-Agent`와 `Referer: https://edition.cnn.com/` 헤더를 붙인다. 이 요청이 권한 확인 단계에서 막히면 사용자에게 승인을 요청한다.

## Review Focus

1. CNN이나 Yahoo가 요청을 거부하는 경우(HTTP 403/418, JSON이 아닌 응답, 타임아웃). 파이프라인은 저장된 데이터로 계속 진행하고 `stale`에 해당 소스를 기록하며 종료 코드 0을 낸다. 저장 데이터조차 없을 때만 실패한다. → Task 6 `test_run_marks_stale_and_keeps_old_data`, `test_run_fails_when_no_data_at_all`
2. 이평선 입력란에 빈 값, `abc`, `2.5`, `0`, `1001`, ` 20 `을 넣는 경우. 앞의 다섯은 오류 메시지를 띄우고 이전 값을 유지한다. ` 20 `은 앞뒤 공백을 제거해 20으로 받아들인다. → Task 7 `parseWindowInput` 테스트
3. 4영업일 이상 이어지는 공백(예: Fear & Greed 1주일 결측). 처음 3일만 채우고 나머지는 null로 둔다. 차트에서 보간하지 않는다. → Task 5 `test_align_ffill_limit`
4. 미국 장 마감 전에 배치가 실행되는 경우. 당일 미완성 봉이 섞이지 않아야 한다. → Task 5 `test_last_complete_date`
5. CNN 응답에서 같은 날짜가 두 번 나오는 경우(마지막 점이 장중 시각), 그리고 증분 수집이 이미 저장된 날짜와 겹치는 경우. 날짜는 중복 없이 정렬되고, 겹치면 나중 값이 이긴다. → Task 2 `test_append_raw_overrides_overlap`, Task 3 `test_parse_cnn_dedupes_same_day`

---

## File Structure

```
pyproject.toml              # uv 프로젝트, pandas/requests/pytest
package.json                # {"type":"module"}, npm test = node --test tests_js/
.gitignore
README.md                   # 실행 방법, Pages 설정, 워크플로 재활성화
pipeline/
  __init__.py
  errors.py                 # FetchError
  store.py                  # 원천 CSV 누적 저장/읽기
  fetch_fdr.py              # fdr CLI 호출과 CSV 파싱
  fetch_cnn.py              # CNN API 호출과 파싱
  fng_merge.py              # 아카이브 로드, CNN과 병합, 겹침 MAE
  dxy_check.py              # ICE 산식 재계산과 오차
  align.py                  # 미완성 봉 제외, 공통 구간, 달력 정렬
  build.py                  # 오케스트레이션, payload 생성, CLI 진입점
tests/                      # pytest
  fixtures/cnn_sample.json
  fixtures/fdr_sample.csv
data/raw/                   # 누적 CSV (dxy.csv, usdkrw.csv, gold.csv, silver.csv, fng_cnn.csv, fng_archive.csv, SOURCES.md)
site/
  index.html
  css/style.css
  js/indicators.js          # sma, gap, gapPct, ratio, parseWindowInput
  js/derive.js              # payload → 화면 기간 테이블
  js/csv.js                 # 테이블 → CSV 문자열
  js/charts.js              # 시각화 6종 option 빌더 + 요약 카드
  js/main.js                # 로드, 입력 연결, 렌더링
  data/dashboard.json       # 배치 산출물
tests_js/                   # node --test
.github/workflows/update-data.yml
```

---

### Task 1: 프로젝트 골격과 데이터 소스 확인

PRD에서 "미확인"으로 남긴 항목을 실제로 확인하고, Fear & Greed 아카이브를 저장소에 고정한다.

**Files:**
- Create: `pyproject.toml`, `package.json`, `.gitignore`, `pipeline/__init__.py`, `tests/__init__.py`
- Create: `data/raw/fng_archive.csv`, `data/raw/SOURCES.md`
- Test: `tests/test_archive_file.py`

**Interfaces:**
- Produces: `data/raw/fng_archive.csv` (헤더 `date,value`, 날짜 `YYYY-MM-DD`, 0~100 실수, 날짜 오름차순, 중복 없음)

- [ ] **Step 1: 저장소 초기화**

`git init -b main`을 실행한다. `pyproject.toml`에는 `requires-python = ">=3.12"`과 의존성 `pandas`, `requests`, dev 의존성 `pytest`를 넣는다. `package.json`은 `{"type":"module","private":true,"scripts":{"test":"node --test tests_js/"}}`이다. `.gitignore`에는 `.venv/`, `__pycache__/`, `.pytest_cache/`, `node_modules/`를 넣는다. 그다음 `uv sync`를 실행한다.

- [ ] **Step 2: CNN API 확인**

`requests.get(CNN_URL.format(start="2010-01-01"), headers=...)`로 요청하고 다음을 기록한다: HTTP 상태, 첫 날짜와 마지막 날짜, 같은 날짜 중복 여부, `x`가 UTC 자정인지. 결과는 `SOURCES.md`의 "CNN API" 절에 적는다.

- [ ] **Step 3: fdr로 FX 심볼 확인**

`fdr price EUR/USD -s 2026-11-01 -f csv`를 실행하고, `USD/JPY`, `GBP/USD`, `USD/CAD`, `USD/SEK`, `USD/CHF`도 같은 방식으로 확인한다. 기대 결과는 각각 `Close` 열에 11월 값이 있는 것이다. 안 되는 심볼이 있으면 동작하는 대체 표기(예: `EURUSD=X`)를 찾아 `SOURCES.md`에 적는다.

- [ ] **Step 4: 아카이브 선정과 저장**

GitHub에서 공개된 CNN Fear & Greed 히스토리 CSV 후보를 2~3개 찾는다. 비교 기준은 시작일(2011년 이전), 결측일 수, 라이선스, Step 2 데이터와 겹치는 구간의 MAE다. 하나를 고르고 `date,value` 형식으로 정규화해 `data/raw/fng_archive.csv`에 저장한다. 내려받은 원본은 스크래치패드의 빈 디렉터리에 두고, 정규화 스크립트는 `python -I`로 실행한다. `SOURCES.md`에 URL, 커밋 해시, 라이선스, 가져온 날짜, 후보별 비교표를 기록한다.

조건을 만족하는 아카이브가 없으면 여기서 멈추고 사용자에게 보고한다. 공통 구간이 CNN API 시작일로 줄어들기 때문이다.

- [ ] **Step 5: 아카이브 파일 테스트 작성과 실행**

```python
# tests/test_archive_file.py
import pandas as pd
from pathlib import Path

def test_archive_file_shape():
    df = pd.read_csv(Path("data/raw/fng_archive.csv"), parse_dates=["date"])
    assert list(df.columns) == ["date", "value"]
    assert df["date"].min() <= pd.Timestamp("2011-12-31")
    assert df["date"].is_monotonic_increasing and df["date"].is_unique
    assert df["value"].between(0, 100).all()
```

Run: `uv run pytest tests/test_archive_file.py -v`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add -A && git commit -m "chore: scaffold project and pin Fear & Greed archive"
```

---

### Task 2: 원천 저장소와 fdr 수집기

**Files:**
- Create: `pipeline/errors.py`, `pipeline/store.py`, `pipeline/fetch_fdr.py`, `tests/fixtures/fdr_sample.csv`
- Test: `tests/test_store.py`, `tests/test_fetch_fdr.py`

**Interfaces:**
- Produces:
  - `class FetchError(Exception)` (`pipeline/errors.py`)
  - `read_raw(name: str, raw_dir: Path) -> pd.Series`: `raw_dir/{name}.csv`(`date,value`)를 읽는다. 인덱스는 `DatetimeIndex`(이름 `date`), 값은 float이고 Series 이름은 `name`이다. 파일이 없으면 빈 Series를 반환한다.
  - `append_raw(name: str, new: pd.Series, raw_dir: Path) -> pd.Series`: 기존 데이터와 `new`를 합친다(겹치는 날짜는 `new`가 이김). 정렬하고 중복을 없앤 뒤 파일에 쓰고, 합친 결과를 반환한다.
  - `parse_fdr_csv(text: str) -> pd.Series`: 첫 열은 날짜, `Close` 열을 값으로 쓴다. NaN 행은 버린다.
  - `fetch_fdr(symbol: str, start: str, retries: int = 3) -> pd.Series`: `["fdr","price",symbol,"-s",start,"-f","csv"]`를 timeout 120초로 실행한다. 실패하면 2초, 4초 간격으로 다시 시도한다. 끝까지 종료 코드가 0이 아니거나 결과가 비면 `FetchError`를 던진다. (테스트에서는 `retries=1`로 호출)

- [ ] **Step 1: 실패하는 테스트 작성**

```python
# tests/test_store.py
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

# tests/test_fetch_fdr.py  (fixture = 2026-12-01에 실제 받은 DX-Y.NYB 출력 3행 + 빈 줄)
def test_parse_fdr_csv_uses_close():
    s = parse_fdr_csv(Path("tests/fixtures/fdr_sample.csv").read_text())
    assert s.index[0] == pd.Timestamp("2026-11-27")
    assert s.iloc[-1] == pytest.approx(104.4020004272461)
    assert len(s) == 3

def test_fetch_fdr_raises_on_bad_symbol():
    with pytest.raises(FetchError):
        fetch_fdr("NO_SUCH_SYMBOL_XYZ", "2026-11-01", retries=1)
```

`fdr_sample.csv`는 `fdr price DX-Y.NYB -s 2026-11-27 -f csv`의 실제 출력을 잘라서 만든다.

- [ ] **Step 2: 실패 확인**

Run: `uv run pytest tests/test_store.py tests/test_fetch_fdr.py -v`
Expected: FAIL (ImportError)

- [ ] **Step 3: `store.py`, `errors.py`, `fetch_fdr.py` 구현**

- [ ] **Step 4: 통과 확인**

Run: `uv run pytest tests/test_store.py tests/test_fetch_fdr.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add pipeline tests && git commit -m "feat: raw series store and fdr fetcher"
```

---

### Task 3: CNN 수집기와 Fear & Greed 병합

**Files:**
- Create: `pipeline/fetch_cnn.py`, `pipeline/fng_merge.py`, `tests/fixtures/cnn_sample.json`
- Test: `tests/test_fetch_cnn.py`, `tests/test_fng_merge.py`

**Interfaces:**
- Consumes: `FetchError`, `read_raw`
- Produces:
  - `CNN_URL: str`, `CNN_HEADERS: dict[str, str]`
  - `parse_cnn_payload(payload: dict) -> pd.Series`: `payload["fear_and_greed_historical"]["data"]`의 `{x: ms, y: score}`를 읽는다. 날짜는 `x`의 UTC 날짜다(Task 1 Step 2 결과가 다르면 그에 맞춤). 같은 날짜는 마지막 값만 남긴다.
  - `fetch_cnn_fng(start: str, timeout: float = 30) -> pd.Series`: 200이 아니거나 JSON 파싱에 실패하면 `FetchError`를 던진다.
  - `load_fng_archive(path: Path) -> pd.Series`
  - `merge_fng(cnn: pd.Series, archive: pd.Series) -> tuple[pd.Series, pd.Series]`: (값, 출처). 출처는 `"cnn"` 또는 `"archive"`다.
  - `overlap_mae(cnn: pd.Series, archive: pd.Series) -> float | None`: 겹치는 날짜가 없으면 None
  - `FNG_MAE_WARN = 2.0`

- [ ] **Step 1: 실패하는 테스트 작성**

`cnn_sample.json`은 Task 1 Step 2에서 받은 응답의 앞부분 3점과, 마지막 날짜와 같은 날의 장중 시각 1점을 이어 붙여 만든다.

```python
def test_parse_cnn_dedupes_same_day():
    s = parse_cnn_payload(json.loads(Path("tests/fixtures/cnn_sample.json").read_text()))
    assert s.index.is_unique and s.index.is_monotonic_increasing
    assert len(s) == 3          # 4점 중 2점이 같은 날짜
    assert s.iloc[-1] == <장중 점의 y>

def test_fetch_cnn_raises_on_non_json(monkeypatch):
    # requests.get을 status 418, text "<html>"로 패치
    with pytest.raises(FetchError):
        fetch_cnn_fng("2024-01-01")

def test_merge_prefers_cnn_and_labels_source():
    arc = pd.Series([10.0, 20.0, 30.0], index=pd.to_datetime(["2024-01-02", "2024-01-03", "2024-01-04"]))
    cnn = pd.Series([21.0, 40.0], index=pd.to_datetime(["2024-01-03", "2024-01-05"]))
    vals, src = merge_fng(cnn, arc)
    assert vals.tolist() == [10.0, 21.0, 30.0, 40.0]
    assert src.tolist() == ["archive", "cnn", "archive", "cnn"]

def test_overlap_mae():
    arc = pd.Series([10.0, 20.0], index=pd.to_datetime(["2024-01-02", "2024-01-03"]))
    cnn = pd.Series([13.0, 21.0], index=pd.to_datetime(["2024-01-02", "2024-01-03"]))
    assert overlap_mae(cnn, arc) == pytest.approx(2.0)
    assert overlap_mae(cnn.iloc[:0], arc) is None
```

병합 규칙에 따르면 2024-01-04처럼 CNN 시작 이후라도 CNN에 값이 없는 날짜는 아카이브 값을 쓴다. 이렇게 하면 PRD의 "겹치면 CNN 우선"을 만족하면서 데이터 공백이 줄어든다.

- [ ] **Step 2: 실패 확인** — Run: `uv run pytest tests/test_fetch_cnn.py tests/test_fng_merge.py -v` → FAIL
- [ ] **Step 3: `fetch_cnn.py`, `fng_merge.py` 구현**
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS
- [ ] **Step 5: Commit** — `git commit -m "feat: CNN Fear & Greed fetcher and archive merge"`

---

### Task 4: DXY 공식 산식 검증

**Files:**
- Create: `pipeline/dxy_check.py`
- Test: `tests/test_dxy_check.py`

**Interfaces:**
- Produces:
  - `DXY_CONST = 50.14348112`, `ICE_WEIGHTS = {"EURUSD": -0.576, "USDJPY": 0.136, "GBPUSD": -0.119, "USDCAD": 0.091, "USDSEK": 0.042, "USDCHF": 0.036}`
  - `FX_SYMBOLS: dict[str, str]`: 키는 `ICE_WEIGHTS`와 같고, 값은 Task 1 Step 3에서 확인한 fdr 심볼
  - `DXY_TOLERANCE = 0.005`
  - `compute_dxy(fx: pd.DataFrame) -> pd.Series`: 열은 `ICE_WEIGHTS`의 키다. 한 열이라도 NaN인 행은 버린다.
  - `max_rel_error(official: pd.Series, computed: pd.Series) -> float`: 공통 날짜에서 `|computed/official − 1|`의 최대값

- [ ] **Step 1: 실패하는 테스트 작성**

```python
def test_compute_dxy_unit_rates():
    fx = pd.DataFrame({k: [1.0] for k in ICE_WEIGHTS}, index=pd.to_datetime(["2024-01-02"]))
    assert compute_dxy(fx).iloc[0] == pytest.approx(50.14348112)

def test_compute_dxy_known_values():
    # EURUSD=1.10, USDJPY=150, GBPUSD=1.27, USDCAD=1.35, USDSEK=10.4, USDCHF=0.88
    # 기대값 = 50.14348112 * 1.10**-0.576 * 150**0.136 * 1.27**-0.119 * 1.35**0.091 * 10.4**0.042 * 0.88**0.036
    ...

def test_compute_dxy_drops_incomplete_rows():
    # 한 행에서 USDSEK가 NaN이면 결과에 그 날짜가 없어야 한다

def test_max_rel_error():
    off = pd.Series([100.0, 100.0], index=pd.to_datetime(["2024-01-02", "2024-01-03"]))
    comp = pd.Series([100.2, 99.0], index=off.index)
    assert max_rel_error(off, comp) == pytest.approx(0.01)
```

- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인** (`uv run pytest tests/test_dxy_check.py -v`)
- [ ] **Step 5: Commit** — `git commit -m "feat: ICE DXY formula cross-check"`

---

### Task 5: 미완성 봉 제외, 공통 구간, 달력 정렬

**Files:**
- Create: `pipeline/align.py`
- Test: `tests/test_align.py`

**Interfaces:**
- Produces:
  - `SERIES_KEYS = ("dxy", "usdkrw", "gold", "silver", "fng")`
  - `last_complete_date(now_utc: datetime) -> date`
  - `trim_incomplete(s: pd.Series, cutoff: date) -> pd.Series`
  - `common_window(series: dict[str, pd.Series]) -> tuple[pd.Timestamp, pd.Timestamp]`: (각 시계열 첫 유효일 중 최대값, 마지막 유효일 중 최소값)
  - `@dataclass Aligned`: `dates: pd.DatetimeIndex`, `values: dict[str, pd.Series]`, `filled: dict[str, pd.Series]`(bool), `window: tuple[pd.Timestamp, pd.Timestamp]`, `warmup_days: int`
  - `align(series: dict[str, pd.Series], calendar_key: str = "dxy", warmup_days: int = 1000, max_ffill: int = 3) -> Aligned`

달력 = `calendar_key` 시계열의 날짜 중 `window[1]` 이하인 것들이다. window 시작일 이상인 첫 날짜에서 `warmup_days`행 앞부터 시작하고, 앞쪽 데이터가 부족하면 처음부터 쓴다. 나머지 시계열은 달력에 `reindex`한 뒤 `ffill(limit=max_ffill)`로 채운다. `filled`는 원래 값이 NaN이었는데 채워진 위치다. `window[0]`은 달력에서 공통 구간 시작일 이상인 첫 날짜로 맞춘다.

- [ ] **Step 1: 실패하는 테스트 작성**

```python
def test_last_complete_date():
    # 2026-12-01 23:30 UTC = 뉴욕 18:30 → 당일
    assert last_complete_date(datetime(2026, 12, 1, 23, 30, tzinfo=UTC)) == date(2026, 12, 1)
    # 2026-12-01 22:30 UTC = 뉴욕 17:30 → 전날
    assert last_complete_date(datetime(2026, 12, 1, 22, 30, tzinfo=UTC)) == date(2026, 11, 30)

def test_common_window():
    # dxy 2000~2026-11-30, fng 2011-01-03~2026-11-27 → (2011-01-03, 2026-11-27)

def test_align_ffill_limit():
    # 달력 10영업일, fng는 3번째 날 이후 값이 없다가 10번째 날에만 값이 있음
    # → 4,5,6번째 날은 채워지고 filled=True, 7,8,9번째 날은 NaN

def test_align_warmup_and_equal_length():
    # dxy 2,000행, fng는 1,500번째 날짜부터 → window[0] = 1,500번째 날짜
    a = align(series, warmup_days=1000)
    assert len(a.dates) == 1000 + 501
    assert all(len(v) == len(a.dates) for v in a.values.values())
    assert a.values["fng"].iloc[:1000].isna().all()

def test_align_drops_non_calendar_dates():
    # usdkrw에만 있는 날짜(DXY 휴장일)는 결과에 없다
```

- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인** (`uv run pytest tests/test_align.py -v`)
- [ ] **Step 5: Commit** — `git commit -m "feat: calendar alignment with warm-up and ffill limit"`

---

### Task 6: 파이프라인 오케스트레이션과 dashboard.json

**Files:**
- Create: `pipeline/build.py`
- Create (산출물): `data/raw/{dxy,usdkrw,gold,silver,fng_cnn}.csv`, `site/data/dashboard.json`
- Test: `tests/test_build.py`

**Interfaces:**
- Consumes: Task 2~5의 모든 Produces
- Produces:
  - `SERIES_SYMBOLS = {"dxy": "DX-Y.NYB", "usdkrw": "USD/KRW", "gold": "GC=F", "silver": "SI=F"}`
  - `SOURCE_LABELS: dict[str, str]`: 화면에 표시할 출처 문구, 키는 `SERIES_KEYS`
  - `@dataclass Fetchers`: `fdr: Callable[[str, str], pd.Series] = fetch_fdr`, `cnn: Callable[[str], pd.Series] = fetch_cnn_fng`
  - `build_payload(aligned: Aligned, fng_source: pd.Series, stale: list[str], generated_at: datetime) -> dict`
  - `run(raw_dir: Path, out_path: Path, now_utc: datetime, fetchers: Fetchers = Fetchers()) -> dict`
  - CLI: `uv run python -m pipeline.build` (기본 `raw_dir=data/raw`, `out_path=site/data/dashboard.json`)

**payload 스키마** (Task 7이 그대로 소비):
```
generated_at: ISO8601 (+09:00)
window: {start: "YYYY-MM-DD", end: "YYYY-MM-DD"}
warmup_days: 1000
sources: {dxy|usdkrw|gold|silver|fng: str}
dates: ["YYYY-MM-DD", ...]                       # warm-up 포함 전체
series: {dxy|usdkrw|gold|silver|fng: [float|null]}   # 소수점 4자리 반올림
filled: {키 동일: [0|1]}
fng_source: ["cnn"|"archive"|null]               # 달력 기준, ffill(limit=3)
stale: ["fng", ...]                              # 이번 실행에서 수집에 실패한 소스
```

**`run` 동작:**
1. 각 fdr 시계열의 시작일은 저장된 마지막 날짜 − 10일이다. 저장된 데이터가 없으면 `"2005-01-01"`부터 받는다. 받은 값은 `append_raw`로 누적한다. `FetchError`가 나면 `stale`에 추가하고 `read_raw` 값을 쓴다.
2. DXY 수집에 실패하면 FX 6개를 최근 1년치 받아 `compute_dxy`로 계산하고 `append_raw("dxy", ...)`에 넣는다. 이때도 `stale`에는 `"dxy"`를 기록한다. DXY 수집에 성공하면 FX 최근 1년치로 `max_rel_error`를 계산하고, `DXY_TOLERANCE`를 넘으면 `logging.warning`을 남긴다. FX 수집 실패는 경고만 남기고 넘어간다.
3. CNN 시작일은 저장된 `fng_cnn` 마지막 날짜 − 10일이다. 저장된 데이터가 없으면 `"2020-01-01"`부터 받는다. 받은 값은 누적하고, 실패하면 `stale`에 기록한다. 그다음 `merge_fng(fng_cnn, archive)`로 병합하고, `overlap_mae`가 `FNG_MAE_WARN`을 넘으면 경고한다.
4. 모든 시계열에 `trim_incomplete(last_complete_date(now_utc))`를 적용하고 `align`을 호출한다.
5. 어떤 시계열이 비어 있으면(저장 데이터도 없고 수집도 실패한 경우) `RuntimeError`를 던진다. CLI는 이때 종료 코드 1을 낸다.
6. JSON 파일에 쓴다(`ensure_ascii=False`, `separators=(",", ":")`).

- [ ] **Step 1: 실패하는 테스트 작성** (fetchers는 가짜 함수로 주입해 네트워크 없이 테스트)

```python
def test_payload_lengths_and_window(tmp_path):
    p = run(tmp_path/"raw", tmp_path/"out.json", NOW, fake_fetchers())
    n = len(p["dates"])
    assert all(len(v) == n for v in p["series"].values())
    assert all(len(v) == n for v in p["filled"].values())
    assert len(p["fng_source"]) == n
    assert p["window"]["start"] in p["dates"] and p["window"]["end"] == p["dates"][-1]
    assert p["stale"] == []

def test_run_marks_stale_and_keeps_old_data(tmp_path):
    run(raw, out, NOW, fake_fetchers())                      # 첫 실행 성공
    p = run(raw, out, NOW + 1일, fake_fetchers(cnn=raises))  # CNN만 실패
    assert p["stale"] == ["fng"]
    assert p["series"]["fng"][...] 는 첫 실행 값과 같음

def test_run_fails_when_no_data_at_all(tmp_path):
    with pytest.raises(RuntimeError):
        run(tmp_path/"raw", tmp_path/"out.json", NOW, fake_fetchers(gold=raises))

def test_dxy_fallback_uses_formula(tmp_path):
    # dxy fetch 실패, FX 성공 → dxy.csv에 compute_dxy 값이 추가되고 stale == ["dxy"]
```

- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인** (`uv run pytest tests/test_build.py -v`)

- [ ] **Step 5: 실제 데이터로 실행**

Run: `uv run python -m pipeline.build && python3 -c "import json;p=json.load(open('site/data/dashboard.json'));print(p['window'],len(p['dates']),p['stale'])"`
Expected: `window.start`가 2011년, `window.end`가 최근 영업일, `stale == []`. 경고 로그에 DXY 오차나 F&G MAE 경고가 없어야 한다. 경고가 있으면 값을 기록하고 사용자에게 보고한다.

- [ ] **Step 6: 전체 테스트 후 Commit**

```bash
uv run pytest -q && git add -A && git commit -m "feat: pipeline orchestration and dashboard.json"
```

---

### Task 7: 프론트엔드 계산 모듈 (이평선, 차이, 금은비, CSV)

**Files:**
- Create: `site/js/indicators.js`, `site/js/derive.js`, `site/js/csv.js`
- Test: `tests_js/indicators.test.js`, `tests_js/derive.test.js`, `tests_js/csv.test.js`

**Interfaces:**
- Consumes: Task 6 payload 스키마
- Produces:
  - `sma(values: (number|null)[], n: number): (number|null)[]`: 누적합 방식, O(len). 앞쪽 n−1개나 창 안에 null이 있으면 null
  - `gap(values, ma)`, `gapPct(values, ma)`, `ratio(a, b)`: 원소별로 계산하고, 어느 한쪽이 null이거나 분모가 0이면 null
  - `parseWindowInput(text: string): {ok: true, value: number} | {ok: false, error: string}`: 앞뒤 공백을 제거한 뒤 `/^\d+$/`이고 2~1000이면 ok. 아니면 error `"2~1000 사이의 정수를 입력하세요"`
  - `MA_1Y = 252`, `MA_3Y = 756`
  - `deriveTable(payload, {dxyN, goldM}): {dates: string[], columns: Record<string, (number|string|null)[]>, filled: Record<string, number[]>}`. 전체 배열에서 계산한 뒤 `payload.window`로 자른다. `columns` 키 순서는 다음과 같다:
    `dxy, usdkrw, gold, silver, fng, fng_source, dxy_ma_{N}, dxy_gap_{N}, dxy_gap_pct_{N}, gold_ma_{M}, gold_gap_{M}, gold_gap_pct_{M}, gold_silver_ratio, dxy_ma_1y, dxy_ma_3y, usdkrw_ma_1y, usdkrw_ma_3y`
  - `toCsv(table): string`: 헤더는 `date` + columns 키 순서, null은 빈칸, 줄바꿈은 `\n`

- [ ] **Step 1: 실패하는 테스트 작성**

```js
test('sma basic and null window', () => {
  assert.deepEqual(sma([1,2,3,4], 2), [null,1.5,2.5,3.5]);
  assert.deepEqual(sma([1,null,3,4,5], 2), [null,null,null,3.5,4.5]);
});
test('gapPct', () => assert.deepEqual(gapPct([110, null], [100, 100]), [10, null]));
test('ratio zero denominator', () => assert.deepEqual(ratio([10, 10], [2, 0]), [5, null]));
test('parseWindowInput', () => {
  for (const bad of ['', 'abc', '2.5', '0', '1', '1001', '-5']) assert.equal(parseWindowInput(bad).ok, false);
  assert.deepEqual(parseWindowInput(' 20 '), {ok: true, value: 20});
  assert.deepEqual(parseWindowInput('1000'), {ok: true, value: 1000});
});
test('deriveTable uses warm-up then slices to window', () => {
  // 합성 payload: 1,000행 warm-up + 10행 window, dxy = 0..1009
  const t = deriveTable(p, {dxyN: 200, goldM: 50});
  assert.equal(t.dates.length, 10);
  assert.equal(t.columns.dxy_ma_200[0], mean(dxy[801..1000]));   // 첫날부터 값이 있음
  assert.notEqual(t.columns.dxy_ma_3y[0], null);
  assert.deepEqual(Object.keys(t.columns), [...위 순서]);
});
test('sma perf', () => { /* 5,000개 배열, n=1000을 4번 계산 → 50ms 이하 */ });
test('toCsv', () => /* 2행 테이블 → 헤더 + 빈칸 null 확인 */);
```

- [ ] **Step 2: 실패 확인** — Run: `npm test` → FAIL
- [ ] **Step 3: 세 모듈 구현**
- [ ] **Step 4: 통과 확인** — Run: `npm test` → PASS
- [ ] **Step 5: Commit** — `git commit -m "feat: client-side indicators, table derivation, CSV export"`

---

### Task 8: 대시보드 페이지 (요약 카드 + 시각화 6종)

시작 전에 `dataviz` 스킬을 로드한다. 색상, 이중 축, 범례, 툴팁 규칙은 그 스킬을 따른다.

**Files:**
- Create: `site/index.html`, `site/css/style.css`, `site/js/charts.js`, `site/js/main.js`
- Test: `tests_js/charts.test.js`

**Interfaces:**
- Consumes: `deriveTable`, `toCsv`, `parseWindowInput`, payload의 `sources`, `stale`, `generated_at`, `fng_source`, `filled`
- Produces (`charts.js`, 순수 함수, ECharts option 객체를 반환):
  - `viz1(table)`: DXY(왼쪽 축)와 금(오른쪽 축)
  - `viz2(table, {mode: 'pct'|'abs', dxyN, goldM})`: pct면 축 1개와 0 기준선(markLine), abs면 축 2개
  - `viz3(table)`: 금(왼쪽)과 은(오른쪽)
  - `viz4(table)`: 금은비와 평균선(markLine type `average`)
  - `viz5(table)`: DXY와 1년·3년 이평선(왼쪽), 원/달러와 1년·3년 이평선(오른쪽). 같은 계열은 같은 색을 쓰고, 원선은 `solid`, 1년선은 `dashed`, 3년선은 `dotted`
  - `viz6(table)`: 0~100 축과 Global Constraints의 5개 구간 markArea
  - `summaryCards(table): {key, label, value, change, date}[]`: 6개(dxy, usdkrw, gold, silver, gold_silver_ratio, fng). 각 열의 마지막 유효값과 그 직전 유효값의 차이

**페이지 동작 (`main.js`):**
- `fetch('data/dashboard.json')`로 데이터를 읽는다. 실패하면 오류 문구를 표시한다.
- 이평선 입력란 2개(DXY N, 금 M, 기본 200)는 `input` 이벤트를 200ms debounce한다. `parseWindowInput`이 실패하면 입력란 아래에 오류를 보이고 이전 값을 유지한다. 성공하면 `deriveTable`을 다시 계산하고 viz1, viz2, CSV를 갱신한다.
- viz2에는 pct/abs 토글이 있다.
- 기간 버튼(1Y/3Y/5Y/전체)은 모든 차트의 dataZoom을 함께 바꾼다. 차트들은 `echarts.connect`로 묶어 확대·이동을 동기화한다.
- 툴팁에서 `filled`가 1인 값에는 "(직전값)"을, `fng_source`가 `archive`인 F&G 값에는 "(아카이브)"를 붙인다.
- `stale`에 들어 있는 소스는 해당 카드와 차트 제목에 "갱신 실패" 배지를 표시한다.
- 하단에 `sources`와 `generated_at`(한국시간)을 표시한다.
- CSV 다운로드 버튼은 Blob으로 파일을 만든다. 파일명은 `macro-brief_{window.end}_N{dxyN}_M{goldM}.csv`이다.
- ECharts는 `<script src="https://cdn.jsdelivr.net/npm/echarts@5.5.1/dist/echarts.min.js">`로 불러온다.

- [ ] **Step 1: 실패하는 테스트 작성**

```js
test('viz2 axes by mode', () => {
  assert.equal(viz2(t, {mode:'pct', dxyN:200, goldM:200}).yAxis.length ?? 1, 1);
  assert.equal(viz2(t, {mode:'abs', dxyN:200, goldM:200}).yAxis.length, 2);
});
test('viz5 has six series with line styles', () => {
  const s = viz5(t).series;
  assert.equal(s.length, 6);
  assert.deepEqual(s.map(x => x.lineStyle?.type ?? 'solid'), ['solid','dashed','dotted','solid','dashed','dotted']);
});
test('viz6 has five zones', () => assert.equal(viz6(t).series[0].markArea.data.length, 5));
test('summaryCards change uses previous valid value', () => { /* 마지막이 null인 열 → 그 앞의 유효값 2개로 계산 */ });
```

- [ ] **Step 2: 실패 확인** — Run: `npm test` → FAIL
- [ ] **Step 3: `charts.js` 구현 후 테스트 통과 확인** — Run: `npm test` → PASS
- [ ] **Step 4: `index.html`, `style.css`, `main.js` 구현**

- [ ] **Step 5: 브라우저 확인**

Run: `python3 -m http.server 8000 -d site` (백그라운드)

Playwright로 `http://localhost:8000`을 열고 다음을 확인한다.
- 콘솔 오류가 0건이다.
- 차트 6개와 카드 6개가 렌더링된다.
- N에 `50`을 입력하면 viz2 범례가 `dxy_ma_50` 기준으로 바뀐다.
- `abc`를 입력하면 오류 문구가 나오고 차트가 그대로다.
- "1Y"를 누르면 모든 차트의 x축 범위가 같이 바뀐다.
- `performance.now()`로 잰 N 변경부터 렌더 완료까지의 시간이 1초 미만이다.

1440×900 스크린샷을 저장해 사용자에게 보여준다.

- [ ] **Step 6: Commit** — `git commit -m "feat: dashboard page with six charts and summary cards"`

---

### Task 9: GitHub Actions 자동 갱신과 GitHub Pages 배포

**Files:**
- Create: `.github/workflows/update-data.yml`, `README.md`

**Interfaces:**
- Consumes: `uv run python -m pipeline.build`, `uv run pytest`, `npm test`, `site/`

**워크플로 구성:**
- `on`: `schedule: cron "30 22 * * 0-4"`(한국시간 월~금 07:30), `workflow_dispatch`
- `permissions`: `contents: write`, `pages: write`, `id-token: write`
- `concurrency`: 그룹 `pages`, `cancel-in-progress: false`
- job `update`:
  - `actions/checkout@v4` → `astral-sh/setup-uv@v5` → `uv sync` → `uv tool install finance-datareader`
  - `uv run python -m pipeline.build` → `uv run pytest -q` → `actions/setup-node@v4`(node 20) → `npm test`
  - `git diff --quiet data site/data`로 변경이 있는지 보고, 있을 때만 `github-actions[bot]` 이름으로 커밋·푸시한다. 커밋 메시지는 `data: update {날짜}`이다.
- job `deploy` (needs: update): `actions/configure-pages@v5` → `actions/upload-pages-artifact@v3`(path `site`) → `actions/deploy-pages@v4`. 저장소의 최신 main을 다시 checkout해서 방금 커밋한 데이터가 포함되게 한다.

**README.md**에는 다음을 적는다: 로컬 실행 방법(`uv sync`, `uv run python -m pipeline.build`, `python3 -m http.server -d site`), 테스트 명령, 데이터 출처(`data/raw/SOURCES.md` 링크), 배포 설정 순서(아래 Step 2), 60일 비활성으로 schedule이 꺼졌을 때 다시 켜는 방법(Actions 탭 → 워크플로 → Enable workflow).

- [ ] **Step 1: 워크플로와 README 작성 후 Commit** — `git commit -m "ci: daily data update and GitHub Pages deploy"`

- [ ] **Step 2: GitHub 저장소 연결 (사용자 작업)**

`gh` CLI가 없으므로 사용자에게 다음을 요청한다.
1. GitHub에서 **public** 저장소를 만든다.
2. 저장소 이름을 알려준다.
3. Settings → Pages → Source를 "GitHub Actions"로 설정한다.

이름을 받으면 `git remote add origin ...`, `git push -u origin main`을 실행한다. 푸시하기 전에 사용자에게 확인을 받는다.

- [ ] **Step 3: 배포 검증**

사용자가 Actions 탭에서 `update-data`를 수동 실행(workflow_dispatch)한다. 기대 결과: `update`와 `deploy` job이 모두 성공한다. `https://<user>.github.io/<repo>/`에서 페이지가 열리고, 하단 "최종 갱신 시각"이 방금 실행한 시각이다.

CNN이나 Yahoo 수집이 Actions 러너에서 막히면 `stale` 배지가 표시된다. 이 경우 PRD 8장의 대안(로컬 PC에서 수집해 푸시)을 사용자와 상의한다.
