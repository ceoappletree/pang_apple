// 레벨 생성기 (Node 전용)
//
// "풀이를 먼저 만들고 문제를 뒤에 만든다": 빈 주차장에 규칙대로 버스를 세우고,
// 규칙대로 내보내고 들여보내는 과정을 무작위로 시뮬레이션한 다음,
// 버스가 떠난 순서를 그대로 손님 줄로 삼는다. 그래서 만들어진 레벨은 항상 풀린다.
//
// 주차장 배치는 두 가지:
//   - 격자 지도(LAYOUTS)            : 가로·세로 칸만
//   - packLot()으로 만든 자유 배치   : 대각선 칸이 섞인 빽빽한 주차장
import { Game, capOf, validateLevel, setBayRule, setEntryRule, AXIS_DIRS, DIR_VEC, rectsOverlap, WALL, WORK } from '../src/logic.js';
import { solve, replay, casualWinRate, trapAnalysis, describePath, mulberry32, newGame } from '../src/solver.js';

if (process.env.RULE) setBayRule(process.env.RULE);
if (process.env.ENTRY) setEntryRule(process.env.ENTRY);

export const LAYOUTS = {
  s1: ['AABB', 'C..D', 'C..D', 'EEFF'],
  s2: ['AABB.', 'C.DDE', 'C.FFE', 'GGHH.'],
  s3: ['AABBCC', 'DDEEFF', 'G....H', 'G....H'],
  m1: ['AABBC', 'D.E.C', 'D.EFF', 'GG.HH', 'IIIJJ'],
  m2: ['AAABBC', 'D.EE.C', 'D.FFGG', 'HHH.I.', 'JJKKI.'],
  m3: ['AABBCC', 'DEEEFG', 'DHHIFG', 'JJ.IKK', 'LLLMMM'],
  l1: ['AABBCC', 'D.EE.F', 'D.GG.F', 'HHH.II', 'J.KKK.', 'J.LLMM'],
  l2: ['AAABBB', 'C.DD.E', 'C.FF.E', 'GGHHII', 'J.KK.L', 'J.MM.L', 'NNNOOO'],
  l3: ['ABCDEF', 'ABCDEF', 'GGHHII', 'JKLMNO', 'JKLMNO', 'PPPQQQ'],
  l4: ['AABBBC', 'DEEFFC', 'DGGGHH', 'IIJKKK', 'LLJMMN', 'OOOPPN', 'QQRRSS'],
};

const COLORS = ['r', 'b', 'g', 'y', 'p', 'o', 'k', 'c'];
const round2 = (v) => Math.round(v * 100) / 100;

// ───────────── 주차장 배치 만들기 (대각선 포함) ─────────────

/**
 * 주차 칸 n개를 겹치지 않게 빽빽이 놓는다. 이미 놓인 칸 옆·끝·직각·대각선 자리에 새 칸을 붙여 나간다.
 *   n      칸 수
 *   diag   대각선 칸을 새로 시작할 확률 (0~1). 한번 생기면 옆에 나란히 붙으며 무리를 이룬다
 *   long   긴 칸(3)의 비율
 *   rx, ry 주차장이 차지할 수 있는 반폭·반높이
 * → [[x, y, 길이, 각도], ...] (가운데가 원점)
 */
export function packLot({ n, diag = 0.2, long = 0.4, rx = 5, ry = 6 }, seed) {
  let best = null;
  for (let attempt = 0; attempt < 24; attempt++) {
    const lot = packOnce({ n, diag, long, rx, ry }, seed * 131 + attempt);
    if (!lot) continue;
    if (!best || lot.score < best.score) best = lot;
  }
  return best ? best.spaces : null;
}

function packOnce({ n, diag, long, rx, ry }, seed) {
  const rnd = mulberry32(seed);
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const mk = (x, y, len, angle) => {
    const [ux, uy] = DIR_VEC[AXIS_DIRS[angle][0]];
    return { x, y, len, angle, ux, uy };
  };
  // 가운데에서 바깥으로 자라게 한다: 허용 범위(rho)가 조금씩 넓어진다
  let rho = 0.28;
  const inside = (s) => {
    const hl = s.len / 2, nx = -s.uy, ny = s.ux;
    for (const [a, b] of [[hl, 0.5], [hl, -0.5], [-hl, 0.5], [-hl, -0.5]]) {
      const px = s.x + s.ux * a + nx * b, py = s.y + s.uy * a + ny * b;
      if (Math.pow(Math.abs(px / rx), 4) + Math.pow(Math.abs(py / ry), 4) > 1) return false;
    }
    return (s.x / rx) ** 2 + (s.y / ry) ** 2 <= rho * rho;
  };
  const len = () => (rnd() < long ? 3 : 2);
  const spaces = [];
  const beside = (p, L, angle) => {
    const nx = -p.uy, ny = p.ux, sgn = rnd() < 0.5 ? 1 : -1;
    const k = pick([-1, 0, 1]) * (p.len - L) / 2;
    return mk(p.x + nx * sgn + p.ux * k, p.y + ny * sgn + p.uy * k, L, angle);
  };
  const after = (p, L, angle) => {
    const d = (p.len + L) / 2 * (rnd() < 0.5 ? 1 : -1);
    return mk(p.x + p.ux * d, p.y + p.uy * d, L, angle);
  };
  const across = (p, L) => {
    const nx = -p.uy, ny = p.ux, sgn = rnd() < 0.5 ? 1 : -1;
    const angle = (p.angle + 90) % 180;
    if (rnd() < 0.5) {
      const d = p.len / 2 + 0.5, k = pick([-1, 0, 1]) * (L - 1) / 2;
      return mk(p.x + p.ux * d * sgn + nx * k, p.y + p.uy * d * sgn + ny * k, L, angle);
    }
    const d = 0.5 + L / 2, k = pick([-1, 0, 1]) * (p.len - 1) / 2;
    return mk(p.x + nx * d * sgn + p.ux * k, p.y + ny * d * sgn + p.uy * k, L, angle);
  };
  const near = (p, L, angle) => {
    const dist = 1.15 + rnd() * 1.5, th = rnd() * Math.PI * 2;
    return mk(Math.round((p.x + Math.cos(th) * dist) * 4) / 4, Math.round((p.y + Math.sin(th) * dist) * 4) / 4, L, angle);
  };
  const grow = (target, diagonal) => {
    let fails = 0, tries = 0;
    while (spaces.length < target && tries++ < target * 900) {
      const p = pick(spaces);
      const L = len();
      const pDiag = p.angle % 90 !== 0;
      const r = rnd();
      let c;
      if (pDiag === diagonal) c = r < 0.46 ? beside(p, L, p.angle) : r < 0.7 ? after(p, L, p.angle) : across(p, L);
      else if (diagonal) continue; // 대각선 무리는 대각선 칸에서만 자란다
      else c = near(p, L, rnd() < 0.5 ? 0 : 90); // 대각선 칸 곁에 가로·세로 칸을 놓는다
      if (!inside(c) || spaces.some((s) => rectsOverlap(s, c, 0.012))) {
        if (++fails > 70) { fails = 0; rho = Math.min(1.05, rho + 0.06); }
        continue;
      }
      fails = 0;
      spaces.push(c);
    }
    return spaces.length >= target;
  };
  // 1) 대각선 무리를 먼저 가운데에 만든다  2) 그 둘레를 가로·세로 칸으로 채운다
  const nDiag = Math.round(n * diag);
  if (nDiag > 0) {
    spaces.push(mk(0, 0, len(), rnd() < 0.5 ? 45 : 135));
    if (!grow(nDiag, true)) return null;
  } else spaces.push(mk(0, 0, len(), rnd() < 0.5 ? 0 : 90));
  if (!grow(n, false)) return null;

  // 가운데로 옮기고, 얼마나 오밀조밀한지 점수를 매긴다
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const s of spaces) {
    const ex = Math.abs(s.ux) * s.len / 2 + Math.abs(s.uy) * 0.5, ey = Math.abs(s.uy) * s.len / 2 + Math.abs(s.ux) * 0.5;
    x0 = Math.min(x0, s.x - ex); x1 = Math.max(x1, s.x + ex);
    y0 = Math.min(y0, s.y - ey); y1 = Math.max(y1, s.y + ey);
  }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const area = spaces.reduce((a, s) => a + s.len, 0);
  const score = ((x1 - x0) * (y1 - y0)) / area;
  return { spaces: spaces.map((s) => [round2(s.x - cx), round2(s.y - cy), s.len, s.angle]), score };
}

// ───────────── 레벨 만들기 ─────────────

/**
 * @param opts
 *   layout        { map: [...] } 또는 { spaces: [[x,y,len,angle], ...] }
 *   slots, extra  슬롯 수 / 더 열 수 있는 슬롯 수
 *   nInit         처음부터 서 있는 버스 수
 *   nConvoy       들어올 버스 수
 *   nColors       색 수
 *   startArrivals 시작하자마자 들어오는 버스 수
 *   slack         풀이가 비워 두는 슬롯 수 (클수록 쉬움)
 *   nWalls        화단(치울 수 없는 장애물)을 놓을 칸 수
 *   nWorks        공사 중인 칸 수. workAt = [a, b]: 전체 버스의 a~b 비율만큼 떠났을 때 치워진다
 * 얼음·물음표·자물쇠는 만든 뒤에 decorate()로 얹는다.
 */
export function generate(opts, seed) {
  const { layout, slots, nInit, nConvoy, nColors, startArrivals = 0, extra = 1, slack = 0, holdBias = 0.4, heldServeBias = 0.5, nWalls = 0, nWorks = 0, workAt = [0.2, 0.55] } = opts;
  const rnd = mulberry32(seed);
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  // 규칙 검사는 실제 게임 로직을 그대로 빌려 쓴다
  const g = new Game({ ...layout, slots, parked: [], convoy: [], queue: '' });
  const spaces = g.spaces;
  const fail0 = (why) => { if (opts.onFail) opts.onFail(why); return null; };

  // 0) 장애물. 화단은 어느 칸도 "양쪽이 다 화단에 막힌" 죽은 칸으로 만들지 않게 고른다
  const blocks = [];
  const works = [];
  if (nWalls + nWorks > 0) {
    const order = spaces.map((sp) => sp.id).sort(() => rnd() - 0.5);
    for (const id of order) {
      if (blocks.length >= nWalls) break;
      g.spaceBus[id] = WALL;
      const dead = spaces.some((sp) => g.spaceBus[sp.id] < 0 && AXIS_DIRS[sp.angle].every((d) => g.facesWall(sp, d)));
      if (dead) { g.spaceBus[id] = -1; continue; }
      blocks.push(id);
    }
    if (blocks.length < nWalls) return fail0('walls');
    const total = nInit + nConvoy;
    for (const id of order) {
      if (works.length >= nWorks) break;
      if (g.spaceBus[id] >= 0) continue;
      const n = Math.max(1, Math.round(total * (workAt[0] + rnd() * (workAt[1] - workAt[0]))));
      g.spaceBus[id] = WORK;
      works.push([id, n]);
    }
    if (works.length < nWorks) return fail0('works');
  }
  const parkOptions = () => {
    const out = [];
    for (const sp of spaces) {
      for (const d of AXIS_DIRS[sp.angle]) {
        const probe = { id: g.buses.length, len: sp.len, dir: d };
        if (g.entryInfo(probe, sp).ok) out.push([sp, d]);
      }
    }
    return out;
  };
  const place = (sp, dir, init, after) => {
    const b = { id: g.buses.length, color: null, len: sp.len, dir, cap: capOf(sp.len), seated: 0, state: 'parked', space: sp.id, home: sp.id, slot: -1, dock: 0, after, init };
    g.buses.push(b);
    g.spaceBus[sp.id] = b.id;
    return b;
  };
  const fail = (why) => { if (opts.onFail) opts.onFail(why); return null; };
  const inLot = () => g.buses.filter((b) => b.state === 'parked');
  const exitableNow = () => inLot().filter((b) => g.exitInfo(b).blocker < 0);

  // 1) 처음부터 서 있는 버스. 길에 걸리는 칸이 많은(= 안쪽) 자리부터 채워야 빽빽하게 채울 수 있다
  const depth = (sp) => g.lanes[sp.id][0].length + g.lanes[sp.id][1].length;
  for (let i = 0; i < nInit; i++) {
    const o = parkOptions();
    if (!o.length) return fail('init');
    let total = 0;
    const w = o.map(([sp]) => { const v = (depth(sp) + 1) ** 2; total += v; return v; });
    let r = rnd() * total, k = 0;
    while (k < o.length - 1 && (r -= w[k]) > 0) k++;
    const [sp, d] = o[k];
    place(sp, d, true, 0);
  }

  // 2) 풀이 시뮬레이션.
  //    한 라운드 = [슬롯에서 기다리던 버스가 손님을 태우고 떠남] 또는
  //               [버스 몇 대를 슬롯에 미리 빼 둠(hold) → 한 대를 보내 바로 태워 떠나보냄]
  //    버스가 떠날 때마다 새 버스가 들어와 가능한 칸 중 한 곳에 선다.
  const maxHold = Math.max(0, slots - 1 - slack);
  const held = [];
  const order = [];
  const actions = [];
  let step = 0;
  let departures = 0;
  let toArrive = nConvoy;
  const arrive = () => {
    const o = parkOptions();
    if (!o.length) return false;
    const [sp, d] = pick(o);
    const b = place(sp, d, false, departures);
    actions.push({ t: 'space', bus: b.id, space: sp.id });
    toArrive--;
    return true;
  };
  const send = (b) => {
    g.spaceBus[b.space] = -1;
    b.space = -1;
    b.state = 'docked';
    b.sendStep = step++;
    actions.push({ t: 'bus', bus: b.id });
  };
  const serve = (b) => {
    b.serveStep = step++;
    b.state = 'gone';
    order.push(b);
    departures++;
    g.departures = departures;
    for (const [id, n] of works) if (n <= departures && g.spaceBus[id] === WORK) g.spaceBus[id] = -1; // 공사가 끝난 칸
    return toArrive > 0 ? arrive() : true;
  };
  for (let i = 0; i < startArrivals && toArrive > 0; i++) if (!arrive()) return fail('arrive');
  let guard = 0;
  while (guard++ < 2000) {
    if (!inLot().length && !held.length) {
      if (toArrive > 0) { if (!arrive()) return fail('arrive'); continue; }
      break;
    }
    let ex = exitableNow();
    if (held.length && (rnd() < heldServeBias || !ex.length)) {
      const b = held.splice(Math.floor(rnd() * held.length), 1)[0];
      if (!serve(b)) return fail('arrive');
      continue;
    }
    if (!ex.length) return fail('stuck');
    while (held.length < maxHold && ex.length > 1 && rnd() < holdBias) {
      const b = pick(ex);
      send(b);
      held.push(b);
      ex = exitableNow();
    }
    const s = pick(ex);
    send(s);
    if (!serve(s)) return fail('arrive');
  }
  if (toArrive > 0) return fail('left');

  // 3) 색: 슬롯에 함께 머무는 버스끼리, 그리고 줄에서 이웃한 묶음끼리는 다른 색
  const palette = COLORS.slice(0, nColors);
  let prev = null;
  for (const b of order) {
    const banned = new Set();
    if (prev) banned.add(prev);
    for (const o of order) {
      if (o === b || !o.color) continue;
      if (!(o.serveStep < b.sendStep || b.serveStep < o.sendStep)) banned.add(o.color);
    }
    const ok = palette.filter((c) => !banned.has(c));
    if (!ok.length) return fail('color');
    // 덜 쓰인 색을 조금 더 선호해 색이 고르게 나오게 한다
    const used = (c) => order.filter((o) => o.color === c).length;
    ok.sort((a, c) => used(a) - used(c));
    b.color = rnd() < 0.6 ? ok[0] : pick(ok);
    prev = b.color;
  }

  // 4) 손님 줄: 떠난 순서 그대로
  const queue = order.map((b) => b.color + capOf(b.len)).join(' ');

  // Game에서 버스 id는 [처음 서 있는 버스들, 들어올 버스들] 순서다
  const idMap = new Map();
  let n = 0;
  for (const b of g.buses) if (b.init) idMap.set(b.id, n++);
  for (const b of g.buses) if (!b.init) idMap.set(b.id, n++);
  const keyOf = (id) => (layout.spaces ? id : spaces[id].key);
  // 공사가 끝나기 전에 판이 끝나 버리면 그 공사는 그냥 화단과 다를 바 없다 → 버린다
  if (works.some(([, n]) => n >= departures)) return fail('works-late');
  const def = {
    ...layout,
    slots,
    extra,
    ...(blocks.length ? { blocks: blocks.slice().sort((a, b) => a - b).map(keyOf) } : {}),
    ...(works.length ? { works: works.slice().sort((a, b) => a[0] - b[0]).map(([id, n]) => [keyOf(id), n]) } : {}),
    parked: g.buses.filter((b) => b.init).map((b) => [keyOf(b.home), b.color, b.dir]),
    convoy: g.buses.filter((b) => !b.init).map((b) => [b.color, b.len, b.dir, b.after]),
    queue,
    // 의도한 풀이: b번호 = 그 버스를 보낸다, s번호 = 들어온 버스를 그 칸에 세운다
    sol: actions.map((a) => (a.t === 'bus' ? 'b' + idMap.get(a.bus) : 's' + a.space)).join(' '),
  };
  return def;
}

/**
 * 이미 풀이가 있는 레벨에 버스 장치(얼음·물음표·자물쇠와 열쇠)를 얹는다. 풀이는 그대로 통하게 고른다.
 *   nIce      얼음 버스 수. 풀이에서 그 버스를 보낼 때까지 떠난 버스 수 이하로 얼린다
 *   nMystery  물음표 버스 수. 처음에 앞이 막혀 있는 버스 중에서 고른다
 *   nLocks    자물쇠·열쇠 짝 수. 풀이에서 열쇠 버스가 자물쇠 버스보다 먼저 나가는 짝만 고른다
 *   keyArrives 열쇠를 들어오는 버스에 준다 (어디에 세울지가 중요해진다)
 * → 새 레벨 정의 (조건에 맞는 버스가 모자라면 null)
 */
export function decorate(def, opts, seed = 1) {
  const { nIce = 0, nMystery = 0, nLocks = 0, keyArrives = false, iceMax = 8 } = opts;
  const rnd = mulberry32(seed * 7919 + 13);
  const shuffle = (arr) => arr.map((v) => [rnd(), v]).sort((a, b) => a[0] - b[0]).map((p) => p[1]);
  const path = parseSolution(def.sol);
  const g = newGame(def);
  const nParked = def.parked.length;
  const blockedAtStart = new Set(g.buses.filter((b) => b.state === 'parked' && g.exitInfo(b).blocker >= 0).map((b) => b.id));
  const sent = new Map(); // 버스 → { at: 몇 번째 수에 보냈나, dep: 그때까지 떠난 버스 수 }
  path.forEach((m, i) => {
    if (m.t === 'bus') sent.set(m.id, { at: i, dep: g.departures });
    g.apply(m);
  });
  if (g.status !== 'won') return null;
  const gim = new Map(); // 버스 → 장치
  for (let id = 0; id < g.buses.length; id++) {
    const old = id < nParked ? def.parked[id][3] : def.convoy[id - nParked][4];
    if (old) gim.set(id, { ...old });
  }
  const free = (id) => !gim.has(id);
  // 자물쇠와 열쇠: 열쇠는 되도록 늦게(그래도 자물쇠 버스보다는 먼저) 나가는 버스에 준다
  let nextKey = 1 + Math.max(0, ...[...gim.values()].map((v) => v.key || v.lock || 0));
  for (let n = 0; n < nLocks; n++) {
    let done = false;
    for (const L of shuffle([...Array(nParked).keys()].filter((id) => free(id) && sent.get(id).dep >= 1))) {
      const atL = sent.get(L).at;
      const keys = [...sent.keys()].filter((id) => id !== L && free(id) && sent.get(id).at < atL && (keyArrives ? id >= nParked : true));
      if (!keys.length) continue;
      keys.sort((a, b) => sent.get(b).at - sent.get(a).at);
      const K = keys[Math.floor(rnd() * Math.max(1, Math.ceil(keys.length / 3)))];
      gim.set(L, { lock: nextKey });
      gim.set(K, { key: nextKey });
      nextKey++;
      done = true;
      break;
    }
    if (!done) return null;
  }
  // 얼음
  const iceable = shuffle([...Array(nParked).keys()].filter((id) => free(id) && sent.get(id).dep >= 1));
  if (iceable.length < nIce) return null;
  for (const id of iceable.slice(0, nIce)) {
    const dep = Math.min(iceMax, sent.get(id).dep);
    gim.set(id, { ice: Math.max(1, Math.ceil(dep / 2) + Math.floor(rnd() * (dep - Math.ceil(dep / 2) + 1))) });
  }
  // 물음표
  const hidable = shuffle([...Array(nParked).keys()].filter((id) => free(id) && blockedAtStart.has(id)));
  if (hidable.length < nMystery) return null;
  for (const id of hidable.slice(0, nMystery)) gim.set(id, { q: true });

  const out = {
    ...def,
    parked: def.parked.map((p, i) => (gim.has(i) ? [p[0], p[1], p[2], gim.get(i)] : [p[0], p[1], p[2]])),
    convoy: def.convoy.map((c, j) => (gim.has(nParked + j) ? [c[0], c[1], c[2], c[3], gim.get(nParked + j)] : [c[0], c[1], c[2], c[3]])),
  };
  if (validateLevel(out).length || !replay(out, path).ok) return null;
  return out;
}

/** 레벨에 쓰인 장치를 센다 → { walls, works, ice, mystery, locks } */
export function countGimmicks(def) {
  const all = [...def.parked.map((p) => p[3]), ...(def.convoy ?? []).map((c) => c[4])].filter(Boolean);
  return {
    walls: (def.blocks ?? []).length,
    works: (def.works ?? []).length,
    ice: all.filter((v) => v.ice).length,
    mystery: all.filter((v) => v.q).length,
    locks: all.filter((v) => v.lock).length,
  };
}

/** 'b3 s12 …' → [{t:'bus',id:3}, {t:'space',id:12}, …] */
export function parseSolution(sol) {
  return sol.trim().split(/\s+/).filter(Boolean).map((tok) => ({ t: tok[0] === 'b' ? 'bus' : 'space', id: Number(tok.slice(1)) }));
}

/**
 * 주차를 아무 데나 해도 풀리는가? — 주차는 무작위, 나머지는 솔버가 최선으로 둔다.
 * → 끝까지 풀 수 있었던 비율 (낮을수록 "어디에 세우느냐"가 중요한 레벨). 큰 레벨은 탐색 한도로 NaN이 될 수 있다
 */
export function randomParkSurvival(def, runs = 30, seed = 11, maxNodes = 20000) {
  const rnd = mulberry32(seed);
  let ok = 0, n = 0;
  for (let i = 0; i < runs; i++) {
    const g = new Game(def);
    g.extraSlots = 0;
    g.start();
    g.settle();
    let alive = true;
    let guard = 0;
    while (g.status === 'playing' && guard++ < 400) {
      const moves = g.legalMoves();
      const parks = moves.filter((m) => m.t === 'space');
      if (parks.length) {
        g.apply(parks[Math.floor(rnd() * parks.length)]);
        continue;
      }
      const s = solve(g, { maxNodes });
      if (s.limit) { alive = null; break; }
      if (!s.solved) { alive = false; break; }
      // 다음 주차 결정 전까지 솔버의 수를 따른다
      for (const m of s.path) {
        if (m.t === 'space') break;
        g.apply(m);
      }
    }
    if (alive === null) continue;
    n++;
    if (alive && g.status === 'won') ok++;
  }
  return n ? ok / n : NaN;
}

export function analyze(def, opts = {}) {
  const problems = validateLevel(def);
  if (problems.length) return { ok: false, problems };
  let path;
  if (def.sol) {
    path = parseSolution(def.sol);
    if (!replay(def, path).ok) return { ok: false, problems: ['intended solution does not replay'] };
  } else {
    const s = solve(def, { maxNodes: 300000 });
    if (!s.solved) return { ok: false, problems: [s.limit ? 'solver limit' : 'unsolvable'] };
    path = s.path;
    if (!replay(def, path).ok) return { ok: false, problems: ['replay failed'] };
  }
  const win = casualWinRate(def, opts.casualRuns ?? 200, 7);
  const traps = opts.traps === false ? null : trapAnalysis(def, path, { maxNodes: opts.trapNodes ?? 30000 });
  const survive = opts.survival === false ? NaN : randomParkSurvival(def, opts.survivalRuns ?? 24);
  return { ok: true, moves: path.length, traps, win, survive, path };
}

export function formatDef(def) {
  const lines = [];
  lines.push('  {');
  if (def.map) lines.push(`    map: [${def.map.map((r) => `'${r}'`).join(', ')}],`);
  else lines.push(`    spaces: [${def.spaces.map((s) => `[${s.join(',')}]`).join(', ')}],`);
  lines.push(`    slots: ${def.slots}, extra: ${def.extra ?? 0},`);
  const key = (k) => (typeof k === 'number' ? k : `'${k}'`);
  const gim = (v) => (v ? `, { ${Object.entries(v).map(([k, x]) => `${k}: ${x}`).join(', ')} }` : '');
  if (def.blocks?.length) lines.push(`    blocks: [${def.blocks.map(key).join(', ')}],`);
  if (def.works?.length) lines.push(`    works: [${def.works.map((w) => `[${key(w[0])}, ${w[1]}]`).join(', ')}],`);
  lines.push(`    parked: [${def.parked.map((p) => `[${key(p[0])}, '${p[1]}', '${p[2]}'${gim(p[3])}]`).join(', ')}],`);
  lines.push(`    convoy: [${def.convoy.map((p) => `['${p[0]}', ${p[1]}, '${p[2]}', ${p[3]}${gim(p[4])}]`).join(', ')}],`);
  lines.push(`    queue: '${def.queue}',`);
  if (def.sol) lines.push(`    sol: '${def.sol}',`);
  lines.push('  },');
  return lines.join('\n');
}

export { describePath };
