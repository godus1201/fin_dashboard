# 데이터 출처

조사일: 2026-12-01

## 원천 시계열 (`fdr` CLI, Yahoo Finance 경유)

| 파일 | 심볼 | 비고 |
|---|---|---|
| `dxy.csv` | `DX-Y.NYB` | ICE 달러인덱스. Yahoo 원본에는 매주 일요일 행(종가 NaN)이 있으며 수집 시 제거한다 |
| `usdkrw.csv` | `USD/KRW` | |
| `gold.csv` | `GC=F` | COMEX 금 연속 선물 |
| `silver.csv` | `SI=F` | COMEX 은 연속 선물 |

DXY 검증용 FX 심볼: `EUR/USD`, `USD/JPY`, `GBPUSD=X`, `USD/CAD`, `USD/SEK`, `USD/CHF`.
`GBP/USD` 표기는 fdr에서 404 오류가 나서 `GBPUSD=X`를 쓴다.
2026-12-01 값으로 ICE 산식을 계산하면 104.40으로, `DX-Y.NYB` 종가 104.40과 일치한다.

## CNN Fear & Greed API (`fng_cnn.csv`)

- URL: `https://production.dataviz.cnn.io/index/fearandgreed/graphdata/{YYYY-MM-DD}`
- 브라우저 형태의 `User-Agent`와 `Referer` 헤더가 필요하다. 헤더 없이 요청하면 JSON이 아닌 응답이 온다.
- 시작일을 2020-07-01 이전으로 주면 HTTP 500이 난다. 2020-07-15부터는 응답한다. 시작일 없이 요청하면 최근 1년만 준다.
- `x`는 UTC 자정 타임스탬프(ms)이고, 날짜는 UTC 날짜로 해석한다.
- 응답 끝에는 같은 날짜의 장중 시각 점(예: 01:00 UTC)이 붙는다. 같은 날짜는 마지막 값만 남긴다.
- **2020-09 ~ 2021-01-21 구간의 값은 신뢰할 수 없다.** 정확히 50.0인 자리표시 값이 88개 있고, 2.6이나 3.8 같은 이상값도 섞여 있다. 따라서 CNN API 값은 **2021-02-01부터만** 쓴다.

## Fear & Greed 과거 아카이브 (`fng_archive.csv`)

- 출처: https://github.com/whit3rabbit/fear-greed-data (`fear-greed.csv`)
- 커밋: `3d54afdae7a2e5a3e6e1b1ce13be26b845383350` (2026-11-28)
- 라이선스: MIT
- 가져온 날짜: 2026-12-01
- 기간: 2011-01-03 ~ 2026-11-27, 3,978행
- 정규화: `Date, Fear Greed, Rating` 열을 `date, value`로 바꾸고, 소수점 4자리에서 반올림했다.

### 후보 비교

| 후보 | 기간 | 라이선스 | DXY 달력 대비 결측 (2011 ~ 2021-01) | CNN API(2021-02 이후)와 MAE |
|---|---|---|---|---|
| whit3rabbit/fear-greed-data | 2011-01-03 ~ 2026-11-27 | MIT | 23일 (2020-06-05 ~ 2020-07-09 연속 22영업일 포함) | 0.003 (1,464일) |
| hackingthemarkets/sentiment-fear-and-greed | 2011-01-03 ~ 2020-09-18 | 없음 | 1일 | 겹치는 기간 없음 |

두 아카이브가 겹치는 2,423일에서 서로의 MAE는 0.52, 최대 차이는 27이다.

**선택: whit3rabbit.**
- 라이선스가 명확하다(MIT). public 저장소에 다시 배포해도 문제가 없다.
- 지금도 갱신되고 있다.
- CNN API 값과 사실상 같다(MAE 0.003).

알려진 한계:
- 2020-06-05 ~ 2020-07-09에 22영업일이 연속으로 빠져 있다. 차트에서는 이 구간이 빈칸으로 표시된다(3영업일까지만 직전 값으로 채움).
- 2021-02-01 이전 값은 커뮤니티가 여러 출처를 모아 만든 것이다. CNN 공식 값과 다를 수 있다.
