// 레벨 솔버 / 난이도 분석 (게임의 힌트와 검증 도구가 함께 쓴다)
import { Game } from './logic.js';

const LIMIT = Symbol('limit');

function orderMoves(g, moves) {
  const front = g.qHead < g.queue.length ? g.queue[g.qHead] : null;
  const score = (m) => {
    if (m.t === 'bus') return g.buses[m.id].color === front ? 0 : 2;
    return 1;
  };
  return moves.slice().sort((a, b) => score(a) - score(b));
}

function newGame(def) {
  const g = new Game(def);
  g.extraSlots = 0; // 추가 슬롯 없이 풀려야 한다
  g.start();
  g.settle();
  return g;
}

/** 깊이 우선 탐색으로 해답을 찾는다. → { solved, path, nodes, limit } */
export function solve(defOrGame, opts = {}) {
  const maxNodes = opts.maxNodes ?? 300000;
  const start = defOrGame instanceof Game ? defOrGame.clone() : newGame(defOrGame);
  const dead = new Set();
  const path = [];
  let nodes = 0;
  function dfs(g) {
    if (g.status === 'won') return true;
    if (g.status === 'lost') return false;
    const k = g.key();
    if (dead.has(k)) return false;
    if (++nodes > maxNodes) throw LIMIT;
    for (const m of orderMoves(g, g.legalMoves())) {
      const n = g.clone();
      n.apply(m);
      path.push(m);
      if (dfs(n)) return true;
      path.pop();
    }
    dead.add(k);
    return false;
  }
  try {
    const solved = dfs(start);
    return { solved, path: solved ? path.slice() : null, nodes, limit: false };
  } catch (e) {
    if (e === LIMIT) return { solved: false, path: null, nodes, limit: true };
    throw e;
  }
}

/** 해답 경로를 다시 실행해 본다 (검증) */
export function replay(def, path) {
  const g = newGame(def);
  for (const m of path) {
    const res = g.apply(m);
    if (!res.ok) return { ok: false, at: m, status: g.status };
  }
  return { ok: g.status === 'won', status: g.status };
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 가벼운 플레이어 흉내: 들어온 버스가 있으면 먼저 아무 가능한 칸에 세우고,
 * 맨 앞 손님 색 버스가 나갈 수 있으면 보내고, 아니면 아무 버스나 보낸다.
 * → 승률(0~1). 낮을수록 "어디에 세울지"와 "무엇을 보낼지"를 생각해야 하는 레벨.
 * (세우기와 보내기의 순서가 자유여도, 이 흉내는 항상 먼저 세운다. 규칙 설정과 무관하게 같은 잣대로 재기 위해서다)
 */
export function casualWinRate(def, runs = 300, seed = 1) {
  const rnd = mulberry32(seed);
  let wins = 0;
  for (let i = 0; i < runs; i++) {
    const g = newGame(def);
    let guard = 0;
    while (g.status === 'playing' && guard++ < 500) {
      const moves = g.legalMoves();
      if (!moves.length) break;
      const front = g.queue[g.qHead];
      const parks = moves.filter((m) => m.t === 'space');
      const good = moves.filter((m) => m.t === 'bus' && g.buses[m.id].color === front);
      let pick;
      if (parks.length) pick = parks[Math.floor(rnd() * parks.length)];
      else if (good.length && rnd() < 0.9) pick = good[Math.floor(rnd() * good.length)];
      else pick = moves[Math.floor(rnd() * moves.length)];
      g.apply(pick);
    }
    if (g.status === 'won') wins++;
  }
  return wins / runs;
}

/**
 * 해답 경로를 따라가며, 각 결정 지점에서 "다르게 뒀다면 더는 못 푸는 수"(함정)를 센다.
 * parkTraps: 주차 위치 선택의 함정, busTraps: 보낼 버스 선택의 함정
 */
export function trapAnalysis(def, path, opts = {}) {
  const maxNodes = opts.maxNodes ?? 60000;
  const g = newGame(def);
  const out = { parkChoices: 0, parkDecisions: 0, parkTrapDecisions: 0, parkTraps: 0, busDecisions: 0, busTrapDecisions: 0, busTraps: 0, unknown: 0 };
  for (const m of path) {
    const moves = g.legalMoves().filter((x) => x.t === m.t);
    if (moves.length > 1) {
      let traps = 0;
      for (const alt of moves) {
        if (alt.id === m.id) continue;
        const n = g.clone();
        n.apply(alt);
        const r = solve(n, { maxNodes });
        if (r.limit) out.unknown++;
        else if (!r.solved) traps++;
      }
      if (m.t === 'space') {
        out.parkDecisions++;
        out.parkChoices += moves.length;
        out.parkTraps += traps;
        if (traps) out.parkTrapDecisions++;
      } else {
        out.busDecisions++;
        out.busTraps += traps;
        if (traps) out.busTrapDecisions++;
      }
    }
    g.apply(m);
  }
  return out;
}

export function describeMove(def, g, m) {
  if (m.t === 'bus') {
    const b = g.buses[m.id];
    return `보내기 ${b.color}${b.len}${b.dir}`;
  }
  const b = g.bayBus();
  return `주차 ${b.color}${b.len}${b.dir}→${g.spaces[m.id].key}`;
}

export function describePath(def, path) {
  const g = newGame(def);
  const out = [];
  for (const m of path) {
    out.push(describeMove(def, g, m));
    g.apply(m);
  }
  return out;
}

export { newGame, mulberry32 };
