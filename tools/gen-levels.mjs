// 레벨 생성기 (Node 전용)
//
// "풀이를 먼저 만들고 문제를 뒤에 만든다": 빈 주차장에 규칙대로 버스를 세우고,
// 규칙대로 내보내고 들여보내는 과정을 무작위로 시뮬레이션한 다음,
// 버스가 떠난 순서를 그대로 손님 줄로 삼는다. 그래서 만들어진 레벨은 항상 풀린다.
//
// 사용:  node tools/gen-levels.mjs <layout> <nInit> <nConvoy> <nColors> <slots> [count] [seed0] [startArrivals]
//        환경변수 SLACK(여유 슬롯), HOLD(슬롯에 미리 빼 두는 빈도), PRINT=seed,seed (레벨 정의 출력)
import { Game, capOf, validateLevel, setBayRule, setEntryRule } from '../src/logic.js';
import { solve, replay, casualWinRate, trapAnalysis, describePath, mulberry32 } from '../src/solver.js';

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

export function generate(opts, seed) {
  const { map, slots, nInit, nConvoy, nColors, startArrivals = 0, extra = 1, slack = 0, holdBias = 0.4, heldServeBias = 0.5 } = opts;
  const rnd = mulberry32(seed);
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  // 규칙 검사는 실제 게임 로직을 그대로 빌려 쓴다
  const g = new Game({ map, slots, parked: [], convoy: [], queue: '' });
  const spaces = g.spaces;
  const dirsOf = (sp) => (sp.axis === 'h' ? ['L', 'R'] : ['U', 'D']);
  const parkOptions = () => {
    const out = [];
    for (const sp of spaces) {
      for (const d of dirsOf(sp)) {
        const probe = { id: g.buses.length, len: sp.len, dir: d };
        if (g.entryInfo(probe, sp).ok) out.push([sp, d]);
      }
    }
    return out;
  };
  const place = (sp, dir, init, after) => {
    const b = { id: g.buses.length, color: null, len: sp.len, dir, cap: capOf(sp.len), seated: 0, state: 'parked', space: sp.id, key: sp.key, slot: -1, dock: 0, after, init };
    g.buses.push(b);
    for (const c of sp.cells) g.occ[c] = b.id;
    return b;
  };
  const inLot = () => g.buses.filter((b) => b.state === 'parked');
  const exitableNow = () => inLot().filter((b) => g.exitInfo(b).blocker < 0);

  // 1) 처음부터 서 있는 버스
  for (let i = 0; i < nInit; i++) {
    const o = parkOptions();
    if (!o.length) return null;
    const [sp, d] = pick(o);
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
    for (const c of spaces[b.space].cells) g.occ[c] = -1;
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
    return toArrive > 0 ? arrive() : true;
  };
  for (let i = 0; i < startArrivals && toArrive > 0; i++) if (!arrive()) return null;
  let guard = 0;
  while (guard++ < 1000) {
    if (!inLot().length && !held.length) {
      if (toArrive > 0) { if (!arrive()) return null; continue; }
      break;
    }
    let ex = exitableNow();
    if (held.length && (rnd() < heldServeBias || !ex.length)) {
      const b = held.splice(Math.floor(rnd() * held.length), 1)[0];
      if (!serve(b)) return null;
      continue;
    }
    if (!ex.length) return null;
    while (held.length < maxHold && ex.length > 1 && rnd() < holdBias) {
      const b = pick(ex);
      send(b);
      held.push(b);
      ex = exitableNow();
    }
    const s = pick(ex);
    send(s);
    if (!serve(s)) return null;
  }
  if (toArrive > 0) return null;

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
    if (!ok.length) return null;
    // 덜 쓰인 색을 조금 더 선호해 색이 고르게 나오게 한다
    const used = (c) => order.filter((o) => o.color === c).length;
    ok.sort((a, c) => used(a) - used(c));
    b.color = rnd() < 0.6 ? ok[0] : pick(ok);
    prev = b.color;
  }

  // 4) 손님 줄: 떠난 순서 그대로
  const queue = order.map((b) => b.color + capOf(b.len)).join(' ');

  const def = {
    map,
    slots,
    extra,
    parked: g.buses.filter((b) => b.init).map((b) => [b.key, b.color, b.dir]),
    convoy: g.buses.filter((b) => !b.init).map((b) => [b.color, b.len, b.dir, b.after]),
    queue,
  };
  // 의도한 풀이를 Game의 수(move)로 옮긴다. Game에서 버스 id는 [처음 서 있는 버스들, 들어올 버스들] 순서다.
  const idMap = new Map();
  let n = 0;
  for (const b of g.buses) if (b.init) idMap.set(b.id, n++);
  for (const b of g.buses) if (!b.init) idMap.set(b.id, n++);
  const intended = actions.map((a) => (a.t === 'bus' ? { t: 'bus', id: idMap.get(a.bus) } : { t: 'space', id: a.space }));
  Object.defineProperty(def, 'intended', { value: intended, enumerable: false, writable: true });
  return def;
}

/**
 * 주차를 아무 데나 해도 풀리는가? — 주차는 무작위, 나머지는 솔버가 최선으로 둔다.
 * → 끝까지 풀 수 있었던 비율 (낮을수록 "어디에 세우느냐"가 중요한 레벨)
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
    while (g.status === 'playing' && guard++ < 300) {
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
  let path = def.intended;
  if (path) {
    if (!replay(def, path).ok) return { ok: false, problems: ['intended solution does not replay'] };
  } else {
    const s = solve(def, { maxNodes: 300000 });
    if (!s.solved) return { ok: false, problems: [s.limit ? 'solver limit' : 'unsolvable'] };
    path = s.path;
    if (!replay(def, path).ok) return { ok: false, problems: ['replay failed'] };
  }
  const traps = trapAnalysis(def, path, { maxNodes: opts.trapNodes ?? 30000 });
  const win = casualWinRate(def, 200, 7);
  const survive = opts.survival === false ? NaN : randomParkSurvival(def, opts.survivalRuns ?? 24);
  return { ok: true, moves: path.length, traps, win, survive, path };
}

export function formatDef(def) {
  const lines = [];
  lines.push('  {');
  lines.push(`    map: [${def.map.map((r) => `'${r}'`).join(', ')}],`);
  lines.push(`    slots: ${def.slots}, extra: ${def.extra ?? 0},`);
  lines.push(`    parked: [${def.parked.map((p) => `['${p[0]}', '${p[1]}', '${p[2]}']`).join(', ')}],`);
  lines.push(`    convoy: [${def.convoy.map((p) => `['${p[0]}', ${p[1]}, '${p[2]}', ${p[3]}]`).join(', ')}],`);
  lines.push(`    queue: '${def.queue}',`);
  lines.push('  },');
  return lines.join('\n');
}

// ───────────── CLI ─────────────
if (import.meta.url === `file://${process.argv[1]}`) {
  const [layout, nInit, nConvoy, nColors, slots, count = '20', seed0 = '1', startArr = '0'] = process.argv.slice(2);
  if (!LAYOUTS[layout]) {
    console.log('layouts:', Object.keys(LAYOUTS).join(', '));
    process.exit(1);
  }
  const rows = [];
  for (let i = 0; i < +count; i++) {
    const seed = +seed0 + i;
    const def = generate({ map: LAYOUTS[layout], slots: +slots, nInit: +nInit, nConvoy: +nConvoy, nColors: +nColors, startArrivals: +startArr, slack: +(process.env.SLACK ?? 0), holdBias: +(process.env.HOLD ?? 0.4) }, seed);
    if (!def) continue;
    const a = analyze(def);
    if (!a.ok) { rows.push({ seed, bad: a.problems.join('; ') }); continue; }
    rows.push({ seed, a, def });
  }
  for (const r of rows) {
    if (r.bad) { console.log(`seed ${r.seed}: BAD ${r.bad}`); continue; }
    const t = r.a.traps;
    console.log(`seed ${String(r.seed).padStart(3)}: 수 ${r.a.moves} | 캐주얼 승률 ${r.a.win.toFixed(2)} | 아무데나 주차 생존 ${r.a.survive.toFixed(2)} | 주차결정 ${t.parkDecisions}(선택지 ${t.parkChoices}) 함정결정 ${t.parkTrapDecisions} 함정칸 ${t.parkTraps} | 보내기함정 ${t.busTrapDecisions} ?${t.unknown}`);
  }
  if (process.env.PRINT) {
    const want = process.env.PRINT.split(',').map(Number);
    for (const r of rows) {
      if (!want.includes(r.seed) || !r.def) continue;
      console.log(formatDef(r.def));
      console.log('   // ' + describePath(r.def, r.a.path).join(' · '));
    }
  }
}
