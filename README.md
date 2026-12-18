# 버스 주차 게임

들어오는 버스를 **어디에** 세울지 고르고, 세워 둔 버스를 내보내 손님을 모두 태우는 3D 터미널 퍼즐.
버스 잼(Bus Jam)류를 뒤집은 방식이다: 원작은 남이 세워 둔 주차를 풀고, 이 게임은 내가 세운 주차를 내가 푼다.

- 플레이: `index.html`을 브라우저로 연다 (같은 폴더의 `game.js`를 불러온다)
- 한 장의 탑뷰: 위쪽 승강장과 아래 주차장이 둘레 길로 이어져 있고, 버스는 그 길을 따라 달린다
- 레벨 13개: 가로·세로·대각선 주차가 섞인 주차장, 버스 최대 50대
- 기획서: [docs/GDD.md](docs/GDD.md) · 로컬에서 이어서 작업하기: [docs/HANDOFF.md](docs/HANDOFF.md)

## 실행

```
npm install
npm run build     # src/ → game.js
npm run serve     # http://localhost:8123
npm run verify    # 모든 레벨이 풀리는지 확인
```

화면에서 실제로 끝까지 플레이되는지 보려면 (처음 한 번 `npm i -D playwright && npx playwright install chromium`):

```
node tools/autoplay.mjs          # 모든 레벨을 브라우저에서 자동 플레이
node tools/autoplay.mjs 4,13     # 고른 레벨만
```

## 구성

| 경로 | 내용 |
|---|---|
| `src/logic.js` | 게임 규칙 (렌더링과 무관한 순수 모듈). 주차 칸은 임의 각도의 사각형 |
| `src/solver.js` | 풀이 탐색, 난이도 지표 |
| `src/levels.js` | 레벨 데이터 |
| `src/view/` | three.js 화면 (무대, 진행 연출, 모델, 군중, 둘레 길 경로) |
| `src/ui.js`, `src/audio.js` | HTML UI, 합성 효과음 |
| `tools/` | 빌드, 레벨 검증, 주차장 배치·레벨 생성기, 브라우저 자동 플레이 |

## 조작

- 주차된 버스를 누르면 화살표 방향으로 나가 길을 따라 승차 슬롯으로 간다
- 새 버스가 들어오면 빛나는 주차 칸을 눌러 세운다 (세우기와 보내기는 순서 자유)
- 슬롯이 가득 차 아무도 못 타면 게임 오버. 열 수 있는 슬롯이 남아 있으면 "슬롯 열고 계속하기"
- 아래 버튼: 힌트(레벨당 3회), 슬롯 추가, 레벨 고르기 (위쪽 레벨 이름을 눌러도 열린다)
