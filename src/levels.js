// 레벨 데이터
//
//  map     주차 칸 지도. 같은 글자가 이어진 곳이 칸 하나(2칸=미니버스 4인승, 3칸=버스 8인승), '.'은 통로
//  slots   승차 슬롯 수,  extra  '+'로 더 열 수 있는 슬롯 수
//  parked  처음부터 서 있는 버스  [칸, 색, 화살표]
//  convoy  들어올 버스           [색, 길이, 화살표, after]  (after = 그때까지 떠난 버스 수)
//  queue   손님 줄 (앞에서부터)   'r4 b8' = 빨강 4명, 파랑 8명
//
// 4번 이후 레벨은 tools/find-levels.mjs 로 찾은 것이다 (항상 풀리는 것이 보장됨).
// 모든 레벨은 `npm run verify` 로 검증한다.

export const LEVELS = [
  {
    name: '첫 출발',
    tip: '버스를 눌러 내보내세요. 같은 색 손님이 탑니다.',
    map: ['AAB.', '..BC', 'DD.C'],
    slots: 3, extra: 0,
    parked: [['A', 'r', 'R'], ['B', 'b', 'U'], ['C', 'g', 'D'], ['D', 'y', 'R']],
    convoy: [],
    queue: 'b4 r4 g4 y4',
  },
  {
    name: '들어오는 버스',
    tip: '새 버스가 들어오면 빛나는 칸을 눌러 세워 주세요.',
    map: ['AA.B', '...B', 'CCDD'],
    slots: 3, extra: 0,
    parked: [['A', 'r', 'R'], ['B', 'b', 'U'], ['D', 'g', 'R']],
    convoy: [['y', 2, 'L', 1], ['p', 2, 'R', 2]],
    queue: 'b4 r4 y4 g4 p4',
  },
  {
    name: '한 줄 주차',
    tip: '먼저 태울 버스를 출구 쪽에 세우세요.',
    map: ['AABBCC'],
    slots: 2, extra: 0,
    parked: [],
    convoy: [['y', 2, 'R', 0], ['r', 2, 'R', 0], ['p', 2, 'R', 0]],
    queue: 'r4 p4 y4',
  },
  {
    name: '작은 차고',
    map: ['AABB', 'C..D', 'C..D', 'EEFF'],
    slots: 3, extra: 1,
    parked: [['E', 'r', 'L'], ['A', 'y', 'L'], ['D', 'b', 'U']],
    convoy: [['r', 2, 'R', 1], ['g', 2, 'D', 2], ['b', 2, 'L', 3]],
    queue: 'r4 b4 r4 g4 y4 b4',
  },
  {
    name: '골목길',
    map: ['AABB.', 'C.DDE', 'C.FFE', 'GGHH.'],
    slots: 3, extra: 1,
    parked: [['F', 'r', 'R'], ['C', 'b', 'U'], ['B', 'b', 'R'], ['E', 'p', 'D']],
    convoy: [['b', 2, 'R', 1], ['g', 2, 'R', 2], ['y', 2, 'R', 3], ['r', 2, 'R', 4]],
    queue: 'b4 r4 g4 y4 p4 b4 r4 b4',
  },
  {
    name: '아침 러시',
    map: ['AABBC', 'D.E.C', 'D.EFF', 'GG.HH', 'IIIJJ'],
    slots: 3, extra: 1,
    parked: [['J', 'r', 'L'], ['C', 'b', 'D'], ['B', 'r', 'R'], ['A', 'g', 'R']],
    convoy: [['b', 2, 'U', 0], ['p', 2, 'U', 1], ['g', 2, 'R', 2], ['y', 2, 'L', 3], ['y', 2, 'L', 4], ['p', 2, 'R', 5]],
    queue: 'r4 b4 g4 y4 r4 p4 b4 g4 p4 y4',
  },
  {
    name: '큰 버스 등장',
    map: ['AABBCC', 'DEEEFG', 'DHHIFG', 'JJ.IKK', 'LLLMMM'],
    slots: 3, extra: 1,
    parked: [['I', 'r', 'U'], ['B', 'g', 'R'], ['K', 'p', 'L'], ['E', 'o', 'R'], ['D', 'r', 'D']],
    convoy: [['g', 2, 'L', 0], ['b', 2, 'D', 1], ['y', 2, 'R', 2], ['o', 2, 'U', 3], ['b', 2, 'D', 4], ['p', 3, 'L', 5], ['y', 2, 'D', 6]],
    queue: 'r4 o8 y4 b4 g4 o4 p8 r4 b4 g4 p4 y4',
  },
  {
    name: '환승 센터',
    map: ['AABBCC', 'D.EE.F', 'D.GG.F', 'HHH.II', 'J.KKK.', 'J.LLMM'],
    slots: 3, extra: 1,
    parked: [['I', 'r', 'R'], ['K', 'o', 'L'], ['C', 'o', 'L'], ['H', 'p', 'R'], ['B', 'k', 'L'], ['J', 'k', 'U']],
    convoy: [['b', 2, 'R', 0], ['y', 2, 'R', 0], ['p', 2, 'R', 1], ['g', 2, 'L', 2], ['b', 2, 'R', 3], ['o', 2, 'L', 4], ['r', 3, 'L', 5], ['y', 2, 'L', 6], ['g', 2, 'D', 7]],
    queue: 'r4 y4 b4 p4 g4 k4 o4 r8 b4 g4 y4 p8 o4 k4 o8',
  },
  {
    name: '슬롯이 둘뿐',
    map: ['AAABBC', 'D.EE.C', 'D.FFGG', 'HHH.I.', 'JJKKI.'],
    slots: 2, extra: 1,
    parked: [['H', 'o', 'R'], ['I', 'p', 'D'], ['B', 'b', 'R'], ['F', 'y', 'R'], ['A', 'r', 'R']],
    convoy: [['r', 2, 'R', 1], ['g', 2, 'R', 2], ['b', 2, 'U', 3], ['p', 2, 'D', 4], ['r', 2, 'R', 5], ['g', 2, 'L', 6], ['y', 2, 'R', 7]],
    queue: 'y4 p4 r4 o8 b4 p4 g4 b4 r4 y4 g4 r8',
  },
  {
    name: '종합 터미널',
    map: ['AAABBB', 'C.DD.E', 'C.FF.E', 'GGHHII', 'J.KK.L', 'J.MM.L', 'NNNOOO'],
    slots: 3, extra: 1,
    parked: [['H', 'g', 'R'], ['N', 'p', 'R'], ['J', 'y', 'D'], ['L', 'o', 'U'], ['D', 'r', 'L'], ['C', 'o', 'D'], ['B', 'y', 'L']],
    convoy: [['r', 3, 'L', 0], ['k', 2, 'L', 0], ['b', 3, 'L', 1], ['r', 2, 'R', 2], ['k', 2, 'R', 3], ['b', 3, 'L', 4], ['b', 3, 'R', 5], ['g', 3, 'L', 6], ['b', 2, 'L', 7], ['p', 2, 'R', 8]],
    queue: 'r8 b8 g4 y8 p8 o4 b8 k4 r4 p4 b8 g8 y4 o4 b4 k4 r4',
  },
  {
    name: '막차 대소동',
    map: ['AABBBC', 'DEEFFC', 'DGGGHH', 'IIJKKK', 'LLJMMN', 'OOOPPN', 'QQRRSS'],
    slots: 3, extra: 1,
    parked: [['G', 'y', 'L'], ['S', 'c', 'L'], ['E', 'o', 'R'], ['B', 'p', 'L'], ['K', 'r', 'R'], ['C', 'g', 'D'], ['I', 'o', 'L'], ['L', 'g', 'L']],
    convoy: [['b', 2, 'L', 0], ['b', 3, 'R', 0], ['y', 2, 'L', 1], ['k', 3, 'L', 2], ['c', 2, 'L', 3], ['b', 2, 'L', 4], ['g', 3, 'R', 5], ['o', 3, 'L', 6], ['p', 2, 'L', 7], ['r', 2, 'L', 8], ['k', 2, 'R', 9], ['r', 2, 'L', 10]],
    queue: 'r8 b8 y4 o4 g4 p8 k8 c4 g8 r4 b4 y8 p4 o8 r4 k4 c4 g4 o4 b4',
  },
];
