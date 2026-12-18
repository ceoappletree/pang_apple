# 로컬에서 이어서 작업하기

클라우드 세션에서 하던 작업을 PC(로컬)에서 이어 가기 위한 메모다.
게임의 규칙과 근거는 [GDD.md](GDD.md)에, 여기에는 **받는 법 · 돌리는 법 · 코드 지도 · 지금 상태**만 적는다.

---

## 1. 받기

저장소 `ceoappletree/pang_apple`, 브랜치 `claude/gracious-bell-qno1t0`.

```
git clone https://github.com/ceoappletree/pang_apple.git
cd pang_apple
git checkout claude/gracious-bell-qno1t0
npm install
```

이미 받아 둔 폴더가 있으면 `git fetch origin && git checkout claude/gracious-bell-qno1t0 && git pull` 만 하면 된다.

## 2. 돌리기

| 하려는 것 | 명령 |
|---|---|
| 게임 실행 | `npm run serve` → 브라우저에서 http://localhost:8123 |
| 소스 고친 뒤 반영 | `npm run build` (→ `game.js`) 후 브라우저 새로고침 |
| 모든 레벨이 풀리는지 확인 | `npm run verify` |
| 장치(기믹) 규칙 시험 | `npm test` |
| 화면에서 실제로 끝까지 플레이되는지 확인 | `node tools/autoplay.mjs` (처음 한 번 `npm i -D playwright && npx playwright install chromium`) |

`index.html`은 같은 폴더의 `game.js`를 불러온다. 서버 없이 `index.html`을 더블클릭해 열어도 된다 (글꼴만 인터넷에서 받는다).

휴대폰으로 보려면 PC와 같은 와이파이에서 `http://<PC의 IP>:8123` 을 연다.

## 3. Claude Code로 이어 가기

저장소 폴더에서 Claude Code를 열고, 먼저 `docs/GDD.md`와 이 문서를 읽게 하면 지금까지의 결정과 구조를 그대로 이어받을 수 있다.
작업 흐름은 **`src/` 수정 → `npm run build` → `npm run verify` · `npm test` → (화면이 바뀌었으면) `node tools/autoplay.mjs`** 다.

## 4. 코드 지도

| 파일 | 역할 | 고칠 일이 생기는 경우 |
|---|---|---|
| `src/logic.js` | 규칙 전부. 화면과 무관한 순수 모듈 | 규칙 변경 (위쪽의 `ENTRY_RULE`, `BAY_RULE`), 승패 판정 `checkEnd`, 장치(`heldBy`, `facesWall`, `departStarted`) |
| `src/levels.js` | 레벨 데이터 | 레벨 추가·교체 |
| `src/solver.js` | 풀이 탐색(힌트), 난이도 지표 | 힌트 동작, 지표 |
| `src/view/stage.js` | 무대: 카메라, 조명, 바닥, 길, 승강장, 주차 칸 그리기 | 화면 구성, 카메라 각도(`PITCH`), 길 폭(`ROAD`) |
| `src/view/world.js` | 진행: 로직의 사건을 받아 버스·손님을 움직이고 탭을 로직에 전달 | 연출, 주행 속도, 탭 판정 |
| `src/view/route.js` | 주차장을 두르는 길 위의 경로 찾기 | 버스가 다니는 길 |
| `src/view/models.js` | 버스·사람·장치 모델(화단, 공사 고깔, 얼음, 사슬, 열쇠), 바닥 무늬 (모두 코드로 생성) | 모델 모양, 재질 |
| `src/view/crowd.js` | 손님 수백 명을 한 번에 그리기 | 군중 |
| `src/view/config.js` | 색, 배치 숫자 | 색상, 크기, 간격 |
| `src/ui.js`, `index.html` | 버튼, 카드, 꼬리표 (HTML/CSS) | UI 디자인 |
| `src/audio.js` | 합성 효과음 | 소리 |
| `tools/gen-levels.mjs` | 주차장 배치(`packLot`), 레벨 생성(`generate`, 화단·공사 포함), 버스 장치 얹기(`decorate`) | 레벨 만드는 방식 |
| `tools/find-levels.mjs` | 조건에 맞는 레벨 후보 찾기 (장치 조건 포함) | 새 레벨 뽑기 |
| `tools/test-gimmicks.mjs` | 장치 규칙 시험 (`npm test`) | 장치 규칙을 바꿀 때 |

로직과 화면은 한 방향으로만 이어진다: 화면이 `game.tapBus()` / `game.tapSpace()`를 부르면, 로직이 `onEvent`로 사건(`exit`, `board`, `arrive`, `park`, `lose` …)을 알려 주고 화면이 그걸 연출한다. 연출이 끝난 시점은 화면이 `busDocked()`, `slotCleared()`, `parked()` 등으로 로직에 알려 준다.

## 5. 지금 상태 (v0.5)

- 한 장의 탑뷰. 버스가 주차 칸에서 나와 둘레 길을 따라 슬롯까지 달리고, 들어오는 버스도 길을 따라 칸으로 들어간다 (필요하면 후진 주차)
- 주차 칸은 가로·세로·대각선. 레벨 30개, 버스 최대 50대
- 장치(기믹) 다섯 가지: 화단 · 얼음 · 물음표 · 열쇠와 자물쇠 · 공사 중. 6·9·12·18·22번이 각 장치의 입문 레벨이고 30번에 모두 나온다 (GDD 2.8, 4장)
- 세우기와 보내기는 순서 자유
- 슬롯이 가득 차면 게임 오버. 열 수 있는 슬롯이 남아 있으면 실패 화면에서 "슬롯 열고 계속하기". 내보낼 버스가 하나도 없으면(얼음·자물쇠에 묶임) "꼼짝 못 해요!"
- 레벨 고르기: 위쪽 레벨 이름, 아래 "레벨" 버튼, 시작·결과 카드에서 모두 열린다

## 6. 다음에 손볼 만한 것

GDD의 "열린 질문과 다음 단계" 참고. 그 밖에:

- 실제 휴대폰에서 40~50대 레벨의 프레임과 탭 정확도 확인 (느리면 `stage.js`의 화질 단계가 자동으로 내려간다)
- 큰 주차장에서 버스가 슬롯까지 가는 시간이 길게 느껴지면 `world.js`의 `pathToSlot` 주행 시간(`path.length / 15`)을 조절
- 유니티로 옮길 경우: 규칙(`logic.js`)과 레벨 데이터는 그대로 가져가고 화면은 새로 만든다 (GDD 7.1)
