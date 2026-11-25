# lotto-duel — 로또 대결 기록

매주 **우리 기계** 번호, **아무렇게나 고른 번호**, **추천 2줄**을 추첨 전에 잠그고(시각 + SHA-256 지문),
추첨이 끝나면 결과를 가져와 채점해 기록합니다. 의존성 없음, Node 22 이상.

```
lotto-duel/
├─ server.js                 API·화면 서버 + tick(채점·잠금) — 백엔드 전부
├─ public/index.html         대결 기록: 이번 주 잠금 번호·지문 확인, 누적 전적, 회차별 기록
├─ public/lab.html           추첨기 실험실: 채점, 몇 번 돌려야 1등이 나오나, 잠가두기
├─ data/draws.json           1회~최신 당첨번호 [회차, 날짜, n1..n6, 보너스, 1등 인원, 1등 1인당]
├─ data/records.json         회차별 잠금·결과·채점
├─ .github/workflows/tick.yml 매주 토요일 밤 자동 실행
└─ test.js                   가짜 시계로 채점·잠금 흐름 확인
```

## 회사 PC와 집 PC에서 같이 쓰기

기록의 원본은 **GitHub 저장소**입니다. 어느 PC도 켜 둘 필요가 없습니다.

- **자동 기록:** GitHub Actions가 토요일 21시대(30분마다)에 결과를 채점하고, 그 즉시 다음 회차 번호를 잠가 `data/`를 커밋합니다. 토요일에 결과를 못 받으면 일·월 12시에 다시 시도합니다.
- **보기:** 두 PC 어디서든 `git pull && node server.js` → http://localhost:3000
- **코드 고치기:** 어느 PC에서든 수정 → 커밋 → `git push`. 다른 PC는 `git pull`.
- `data/`는 Actions만 씁니다. PC에서 `node server.js tick`을 돌렸다면 바로 커밋·푸시해 두세요. 안 그러면 Actions 기록과 충돌합니다.

처음 한 번(PC별):
```bash
git clone https://github.com/J-VITA/lotto-duel.git
cd lotto-duel && node test.js   # ok 가 나오면 정상
node server.js
```

## 일정 (한국 시간)

| 언제 | 하는 일 |
|---|---|
| 토 21:07~00:37 | 결과 조회(동행복권 → 막히면 공개 미러 uriseozz/lotto-data) → 채점 → 다음 회차 잠금 |
| 일·월 12:07 | 토요일에 결과를 못 받았으면 다시 |
| 토 20:00 | 판매 마감. 이후로는 그 회차를 잠그지 않음 |

GitHub 서버는 해외 IP라 동행복권이 막힐 수 있습니다. 그때는 공개 미러가 보통 일요일 새벽에 갱신되므로 일요일 12시 실행에서 채점됩니다. 다음 회차 잠금도 그때 됩니다(추첨 6일 전이라 문제없음).
Actions 탭의 **Run workflow** 버튼으로 언제든 수동 실행할 수 있습니다.

## 지문 확인

잠금 기록의 `hash`를 뺀 나머지를 `JSON.stringify` 한 글의 SHA-256이 지문입니다. 대결 기록 화면이 열릴 때마다 다시 계산해 "내용과 일치"를 표시합니다.
GitHub 커밋 시각이 잠근 시각의 제3자 증거가 됩니다(공개 저장소면 누구나 확인 가능).

## 환경 변수

| 이름 | 기본값 | 설명 |
|---|---|---|
| `PORT` | 3000 | |
| `DATA_DIR` | ./data | |
| `LINES` | 5 | 기계·찍기가 각각 공개하는 줄 수 |
| `BULK` | 100 | 추가로 잠가 두는 기계 줄 수 |
| `MACHINE_CMD` | (없음) | 우리 기계 실행 명령. `${MACHINE_CMD} <줄 수>`의 표준 출력에서 한 줄에 번호 6개씩 읽음. 없거나 실패하면 암호용 난수(실패는 기록에 남김) |

## API

- `GET /api/state` 다음 회차 일정, 최신 당첨번호, 전체 기록
- `GET /api/draws` 전체 당첨번호
