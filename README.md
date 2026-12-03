# 매크로 브리프 대시보드

달러인덱스, 원/달러 환율, 금, 은, 금은비, CNN Fear & Greed Index를 같은 기간(2011-01 ~ 최근 영업일)으로 맞춰 한 페이지에 보여주는 정적 대시보드입니다.
GitHub Actions가 평일 아침마다 데이터를 갱신하고 GitHub Pages에 배포합니다.

- 요구사항: [`PRD.md`](PRD.md)
- 데이터 출처와 검증 기록: [`data/raw/SOURCES.md`](data/raw/SOURCES.md)

## 구조

| 경로 | 내용 |
|---|---|
| `pipeline/` | 데이터 수집(`fdr` CLI, CNN API), 원천 CSV 누적, 날짜 정렬, `dashboard.json` 생성 |
| `data/raw/` | 누적 원천 데이터(`date,value` CSV)와 Fear & Greed 과거 아카이브 |
| `site/` | 정적 웹페이지. 이평선, 차이, 금은비는 브라우저에서 계산 |
| `.github/workflows/update-data.yml` | 매일 갱신과 Pages 배포 |

## 로컬 실행

```bash
uv sync
uv tool install finance-datareader     # fdr CLI
uv run python -m pipeline.build        # data/raw 갱신 + site/data/dashboard.json 생성
python3 -m http.server 8000 -d site    # http://localhost:8000
```

## 테스트

```bash
uv run pytest -q   # 파이프라인
npm test           # 브라우저 계산 모듈과 차트 설정 (Node 22 이상)
```

## GitHub Pages 배포 설정 (최초 1회)

1. GitHub에서 **public** 저장소를 만들고 이 저장소를 푸시합니다.
2. 저장소 **Settings → Pages → Build and deployment → Source**를 **GitHub Actions**로 설정합니다.
3. **Actions** 탭 → `update-data` → **Run workflow**로 한 번 수동 실행합니다.
4. 실행이 끝나면 `https://<사용자명>.github.io/<저장소명>/`에서 페이지를 볼 수 있습니다.

이후에는 한국시간 화~토 09:30(미국 월~금 장 마감 후)에 자동으로 실행됩니다. GitHub 사정으로 수십 분 늦어질 수 있습니다.
`main`에 코드를 푸시해도 자동으로 실행되어 바로 배포됩니다(데이터·문서만 바뀐 푸시는 제외).
그와 별도로 평일(월~금, UTC 기준) 10분마다(매시 5·15·25·35·45·55분) **오늘 실시간 값**만 받아 다시 배포합니다(`pipeline/live.py` → `site/data/live.json`, 커밋하지 않음).
페이지는 이 값을 종가 데이터 뒤에 "실시간" 행으로 붙입니다. 미국 현물 장이 열리기 전의 S&P 500은 S&P 선물(ES) 등락률로 추정한 값입니다.
`live.json`에는 진행 중인 세션("실시간" 행)과 마지막으로 마감한 세션("마감" 행)이 함께 들어 있고, 페이지는 종가 데이터보다 날짜가 늦은 행만 붙입니다.
그래서 장 마감(뉴욕 17:00) 뒤부터 09:30 종가 갱신 전까지는 방금 마감한 세션이 "마감" 행으로 보이고, 선물이 다시 열리는 한국시간 08:00부터는 오늘 "실시간" 행도 보입니다.
GitHub 예약 실행은 수 분~수십 분 늦어질 수 있어서, 실시간 값도 그만큼 늦을 수 있습니다.

### 자동 실행이 멈췄을 때

public 저장소에서 60일 동안 커밋이 없으면 GitHub가 schedule 워크플로를 자동으로 끕니다.
보통은 매일 데이터 커밋이 생기므로 꺼지지 않지만, 수집이 계속 실패하면 꺼질 수 있습니다.
**Actions** 탭 → `update-data` → **Enable workflow**를 누르면 다시 켜집니다.

### 수집이 실패했을 때

어떤 소스의 수집이 실패하면 저장된 데이터로 페이지를 만들고, 해당 카드와 차트에 "갱신 실패" 배지를 표시합니다.
다른 시계열은 계속 갱신됩니다. 멈춘 소스는 최대 3영업일까지 직전 값으로 이어 그리고("직전값" 표시), 그 뒤로는 빈칸으로 둡니다.
CNN이나 Yahoo가 GitHub Actions 서버의 요청을 계속 막으면, 로컬 PC에서 `uv run python -m pipeline.build`를 실행한 뒤 `data/`와 `site/data/`를 커밋해 푸시하면 됩니다.

## 예약 실행 (aiserver cron)

GitHub 자체 예약 실행(schedule)은 실행이 보장되지 않아서(지연되거나 건너뜀), 항상 켜져 있는 aiserver의 cron이 GitHub에 실행을 요청합니다(`workflow_dispatch`).
GitHub은 이런 요청은 바로 실행합니다. 워크플로 안의 `schedule`은 예비용으로 남겨 두었습니다.

| 시각 (KST) | 명령 | 하는 일 |
|---|---|---|
| 화~토 06:20, 07:20 | `scripts/trigger-workflow.sh full` | 금·은 종가를 선물 재개(뉴욕 18:00) 전에 받기. 서머타임에는 06:20, 아니면 07:20이 뉴욕 17:20이고, 다른 한 번은 아무것도 바꾸지 않음 |
| 화~토 09:30 | `scripts/trigger-workflow.sh full` | 종가 갱신(원/달러 포함), 데이터 커밋, 배포 |
| 화~토 14:20 | `scripts/trigger-workflow.sh full` | 예비 실행. 뉴욕 자정 뒤 Yahoo가 다시 채운 전날 금·은 종가 받기(06:20·07:20 실행이 빠졌을 때) |
| 월~금 + 토 오전, 10분마다 | `scripts/trigger-workflow.sh live` | 오늘 실시간 값만 받아 배포 |

토큰은 `~/.config/fin_dashboard/github_token`(권한 600)에 둡니다. GitHub fine-grained token이고, 이 저장소만, **Actions: Read and write** 권한만 줍니다.
토큰이 제대로 동작하는지는 `scripts/trigger-workflow.sh check`로 확인합니다. 실행 기록은 `~/.local/state/fin_dashboard/trigger.log`에 남습니다.
