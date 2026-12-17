# 버스 주차 게임

들어오는 버스를 **어디에** 세울지 고르고, 세워 둔 버스를 내보내 손님을 모두 태우는 3D 터미널 퍼즐.
버스 잼(Bus Jam)류를 뒤집은 방식이다: 원작은 남이 세워 둔 주차를 풀고, 이 게임은 내가 세운 주차를 내가 푼다.

- 플레이: `index.html` (같은 폴더의 `game.js`를 불러온다. 웹 서버로 열어야 한다)
- 기획서: [docs/GDD.md](docs/GDD.md)

## 실행

```
npm install
npm run build     # src/ → game.js
npm run serve     # http://localhost:8123
npm run verify    # 모든 레벨이 풀리는지 확인
```

## 구성

| 경로 | 내용 |
|---|---|
| `src/logic.js` | 게임 규칙 (렌더링과 무관한 순수 모듈) |
| `src/solver.js` | 풀이 탐색, 난이도 지표 |
| `src/levels.js` | 레벨 데이터 |
| `src/view/` | three.js 화면 (무대, 진행 연출, 모델, 군중, 경로) |
| `src/ui.js`, `src/audio.js` | HTML UI, 합성 효과음 |
| `tools/` | 빌드, 레벨 검증, 레벨 생성기 |

## 조작

- 주차된 버스를 누르면 화살표 방향으로 나가 승차 슬롯에 선다
- 새 버스가 들어오면 빛나는 주차 칸을 눌러 세운다
- 아래 버튼: 힌트(레벨당 3회), 슬롯 추가, 레벨 고르기
