// 장치(기믹) 규칙 시험: 화단 · 공사 중 · 얼음 · 물음표 · 자물쇠와 열쇠.   npm test
import { Game, validateLevel, WALL, WORK } from '../src/logic.js';
import { solve, replay } from '../src/solver.js';
let fails = 0;
const ok = (cond, msg) => { if (!cond) { fails++; console.log('FAIL', msg); } else console.log('ok  ', msg); };
const play = (def) => { const g = new Game(def); const ev = []; g.onEvent = (e) => ev.push(e); g.start(); g.settle(); return { g, ev }; };

// 1) 화단: 세 칸이 한 줄, 맨 오른쪽이 화단
{
  const base = { spaces: [[0, 0, 2, 0], [2, 0, 2, 0], [4, 0, 2, 0], [0, 2, 2, 0]], slots: 2, extra: 0, blocks: [2] };
  ok(validateLevel({ ...base, parked: [[0, 'r', 'R']], convoy: [], queue: 'r4' }).some((p) => p.includes('deadlocked')), 'wall: bus facing a planter is flagged');
  ok(validateLevel({ ...base, parked: [[0, 'r', 'L']], convoy: [], queue: 'r4' }).length === 0, 'wall: bus facing away is fine');
  const { g } = play({ ...base, parked: [[3, 'b', 'L']], convoy: [['r', 2, 'R', 0]], queue: 'b4 r4' });
  const bay = g.bayBus();
  ok(g.entryInfo(bay, g.spaces[0]).reason === 'wall' && g.entryInfo(bay, g.spaces[1]).reason === 'wall', 'wall: cannot park facing the planter');
  ok(g.entryInfo(bay, g.spaces[2]).reason === 'occupied', 'wall: planter space is occupied');
  ok(g.eligibleSpaces(bay).length === 0, 'wall: only space 3 is taken, nothing eligible');
  const { g: g2 } = play({ ...base, parked: [], convoy: [['r', 2, 'L', 0]], queue: 'r4' });
  ok(g2.eligibleSpaces(g2.bayBus()).join() === '0,1,3', 'wall: facing away, spaces 0,1,3 eligible');
}
// 2) 얼음
{
  const def = { spaces: [[0, 0, 2, 0], [0, 2, 2, 0], [0, 4, 2, 0]], slots: 2, extra: 0, parked: [[0, 'r', 'R', { ice: 1 }], [1, 'b', 'R'], [2, 'g', 'R', { ice: 2 }]], convoy: [], queue: 'b4 r4 g4' };
  ok(validateLevel(def).length === 0, 'ice: level valid');
  const { g, ev } = play(def);
  ok(g.legalMoves().map((m) => m.id).join() === '1', 'ice: only the unfrozen bus can move');
  ok(g.tapBus(0).reason === 'frozen' && ev.some((e) => e.type === 'frozen' && e.left === 1), 'ice: tapping a frozen bus reports it');
  g.apply({ t: 'bus', id: 1 });
  ok(ev.some((e) => e.type === 'thaw' && e.id === 0), 'ice: thaws after one departure');
  ok(g.legalMoves().map((m) => m.id).join() === '0', 'ice: bus 0 free, bus 2 still frozen');
  g.apply({ t: 'bus', id: 0 }); g.apply({ t: 'bus', id: 2 });
  ok(g.status === 'won', 'ice: level can be finished');
  const bad = { ...def, parked: [[0, 'r', 'R', { ice: 1 }], [1, 'b', 'R', { ice: 1 }], [2, 'g', 'R', { ice: 2 }]] };
  const { g: g3 } = play(bad);
  ok(g3.status === 'lost' && g3.failReason === 'stuck', 'ice: everything frozen = stuck');
  ok(solve(def).solved && !solve(bad).solved, 'ice: solver agrees');
}
// 3) 열쇠와 자물쇠
{
  const def = { spaces: [[0, 0, 2, 0], [0, 2, 2, 0], [2, 2, 2, 0]], slots: 2, extra: 0, parked: [[0, 'r', 'R', { lock: 1 }], [1, 'b', 'L', { key: 1 }]], convoy: [], queue: 'b4 r4' };
  ok(validateLevel(def).length === 0, 'lock: level valid');
  const { g, ev } = play(def);
  ok(g.tapBus(0).reason === 'locked' && ev.some((e) => e.type === 'locked' && e.key === 1), 'lock: locked bus points at its key bus');
  g.apply({ t: 'bus', id: 1 });
  ok(ev.some((e) => e.type === 'unlock' && e.ids.join() === '0'), 'lock: key bus leaving unlocks');
  g.apply({ t: 'bus', id: 0 });
  ok(g.status === 'won', 'lock: finished');
  // 열쇠 버스가 자물쇠 버스 뒤에 갇힌 배치는 못 푼다
  const dead = { spaces: [[0, 0, 2, 0], [2, 0, 2, 0]], slots: 2, extra: 0, parked: [[0, 'b', 'R', { key: 1 }], [1, 'r', 'R', { lock: 1 }]], convoy: [], queue: 'b4 r4' };
  ok(validateLevel(dead).some((p) => p.includes('deadlocked')), 'lock: key stuck behind its lock is flagged');
  // 들어오는 열쇠 버스를 자물쇠 버스 뒤에 세울 수 없다
  const arr = { spaces: [[0, 0, 2, 0], [2, 0, 2, 0], [0, 2, 2, 0]], slots: 2, extra: 0, parked: [[1, 'r', 'R', { lock: 1 }]], convoy: [['b', 2, 'R', 0, { key: 1 }]], queue: 'b4 r4' };
  ok(validateLevel(arr).length === 0, 'lock: arriving key level valid');
  const { g: g2 } = play(arr);
  ok(g2.entryInfo(g2.bayBus(), g2.spaces[0]).reason === 'deadlock' && g2.eligibleSpaces(g2.bayBus()).join() === '2', 'lock: key bus may not park behind its lock');
  ok(validateLevel({ ...def, parked: [[0, 'r', 'R', { lock: 2 }], [1, 'b', 'L', { key: 1 }]] }).some((p) => p.includes('no key')), 'lock: missing key is flagged');
}
// 4) 공사 중
{
  const def = { spaces: [[0, 0, 2, 0], [2, 0, 2, 0], [0, 2, 2, 0]], slots: 2, extra: 0, works: [[1, 1]], parked: [[0, 'r', 'R'], [2, 'b', 'R']], convoy: [['g', 2, 'R', 1]], queue: 'b4 r4 g4' };
  ok(validateLevel(def).length === 0, 'work: level valid (bus facing roadworks is allowed)');
  const { g, ev } = play(def);
  ok(g.obstacleAt(1) === 'work' && g.workLeft(1) === 1, 'work: space is under construction');
  ok(g.tapBus(0).reason === 'blocked', 'work: blocks the lane');
  g.apply({ t: 'bus', id: 1 });
  ok(ev.some((e) => e.type === 'workDone' && e.space === 1) && g.obstacleAt(1) === null, 'work: cleared after one departure');
  ok(g.eligibleSpaces(g.bayBus()).includes(1), 'work: cleared space can be parked on');
  ok(solve(def).solved, 'work: solvable');
}
// 5) 물음표
{
  const def = { spaces: [[0, 0, 2, 0], [2, 0, 2, 0], [0, 2, 2, 0]], slots: 2, extra: 0, parked: [[0, 'r', 'R', { q: true }], [1, 'b', 'R'], [2, 'g', 'R', { q: true }]], convoy: [], queue: 'b4 r4 g4' };
  const { g, ev } = play(def);
  ok(ev.some((e) => e.type === 'reveal' && e.id === 2) && !g.buses[0].revealed, 'mystery: open-lane bus shows its colour at once, blocked one stays hidden');
  g.apply({ t: 'bus', id: 1 });
  ok(g.buses[0].revealed && ev.filter((e) => e.type === 'reveal').length === 2, 'mystery: revealed when the lane opens');
}
// 6) 복제해도 장치 상태가 유지되는가
{
  const def = { spaces: [[0, 0, 2, 0], [2, 0, 2, 0], [0, 2, 2, 0]], slots: 2, extra: 0, works: [[1, 1]], parked: [[0, 'r', 'R', { ice: 1 }], [2, 'b', 'R']], convoy: [], queue: 'b4 r4' };
  const { g } = play(def);
  const c = g.clone();
  c.apply({ t: 'bus', id: 1 });
  ok(g.obstacleAt(1) === 'work' && c.obstacleAt(1) === null && c.legalMoves().length === 1, 'clone: independent state');
  ok(replay(def, [{ t: 'bus', id: 1 }, { t: 'bus', id: 0 }]).ok, 'replay works with gimmicks');
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
