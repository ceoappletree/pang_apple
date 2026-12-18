// 버스 주차 게임 — 규칙 로직 (렌더링과 무관한 순수 모듈)
//
// 핵심 규칙
//  1. 주차장에는 주차 칸이 그려져 있고(가로·세로·대각선), 일부 칸에는 버스가 서 있다.
//  2. 주차된 버스를 탭하면 화살표 방향으로 나간다. 화살표 쪽 길에 다른 버스가 있으면 못 나간다.
//  3. 나간 버스는 승차 슬롯에 서고, 대기줄 맨 앞 손님이 같은 색이면 탄다. 다 차면 떠난다.
//  4. 버스가 한 대 떠나면 새 버스가 한 대 들어온다(레벨이 정한 순서). 타고 온 손님은 내려서 떠난다.
//  5. 들어온 버스는 플레이어가 고른 칸에 선다. 자기 줄의 뚫린 쪽 끝으로만 들어갈 수 있다.
//     세우는 것과 다른 버스를 보내는 것은 순서가 자유다 (하차장이 비어야 다음 버스가 들어온다).
//  6. 손님을 모두 태우면 클리어. 슬롯이 막히거나 들어온 버스가 설 칸이 없으면 실패.
//
// 주차 칸은 격자에 매이지 않는다: 중심 (x, y), 길이, 각도(0·45·90·135도)를 가진 사각형이고,
// "길"은 그 사각형을 앞뒤로 길게 늘인 띠다. 띠에 걸치는 다른 칸에 버스가 있으면 길이 막힌 것이다.
//
// 장치(기믹)
//  화단      칸 하나를 차지하는 치울 수 없는 장애물. 버스처럼 길을 막는다 (그쪽을 보고는 설 수 없다)
//  공사 중   버스가 n대 떠나면 치워지는 장애물. 치워진 뒤에는 보통 칸이 된다
//  얼음      버스가 n대 떠나기 전에는 움직이지 못하는 버스
//  물음표    색을 숨긴 버스. 화살표 앞길이 뚫리면 색이 드러난다 (규칙은 그대로, 정보만 가린다)
//  자물쇠    같은 번호의 열쇠 버스가 주차장을 나가야 움직일 수 있는 버스

export const COLOR_KEYS = ['r', 'b', 'g', 'y', 'o', 'p', 'k', 'c'];
const S2 = Math.SQRT1_2;
/** 화살표 → 진행 방향 (x 오른쪽, y 아래쪽이 양수) */
export const DIR_VEC = { R: [1, 0], UR: [S2, -S2], U: [0, -1], UL: [-S2, -S2], L: [-1, 0], DL: [-S2, S2], D: [0, 1], DR: [S2, S2] };
export const OPPOSITE = { R: 'L', L: 'R', U: 'D', D: 'U', UR: 'DL', DL: 'UR', UL: 'DR', DR: 'UL' };
export const DIR_DEG = { R: 0, UR: 45, U: 90, UL: 135, L: 180, DL: 225, D: 270, DR: 315 };
/** 칸의 각도 → 그 칸에 설 수 있는 두 방향 (첫 번째가 칸의 +축) */
export const AXIS_DIRS = { 0: ['R', 'L'], 45: ['UR', 'DL'], 90: ['U', 'D'], 135: ['UL', 'DR'] };
/** 화살표가 놓이는 축의 각도 (0·45·90·135) */
export const axisOf = (dir) => DIR_DEG[dir] % 180;

export const BOARD_INTERVAL = 0.075; // 손님 한 명이 타는 간격(초)
// 칸을 차지한 것이 버스가 아니라 장애물일 때 spaceBus에 넣는 값 (버스 번호보다 훨씬 크다)
export const WALL = 30000; // 화단: 치울 수 없다
export const WORK = 30001; // 공사 중: 버스가 정해진 수만큼 떠나면 치워진다
/** 주차장을 벗어난(슬롯으로 나갔거나 떠난) 버스의 상태 */
const OUT_STATES = new Set(['toSlot', 'docked', 'leaving', 'gone']);
// 도착한 버스 처리: 'free' 세우든 다른 버스를 보내든 자유 / 'hybrid' 설 칸이 있으면 먼저 세워야 함 / 'strict' 바로 세워야 하고 칸이 없으면 실패
export let BAY_RULE = 'free';
export function setBayRule(r) { BAY_RULE = r; }
// 주차 진입 규칙: 'arrow' 화살표 쪽에서 후진으로만 / 'lane' 줄의 어느 쪽 끝에서든 / 'any' 빈 칸이면 어디든
export let ENTRY_RULE = 'lane';
export function setEntryRule(r) { ENTRY_RULE = r; }

// 차체 크기 (칸은 길이 len × 폭 1, 차체는 그보다 조금 작다)
export const BODY_GAP = 0.26;        // 칸 길이 − 차체 길이
export const BODY_HALF_W = 0.39;     // 차체 반폭
const LANE_HALF_W = 0.34;            // 길(띠)의 반폭: 옆 차를 스치는 정도는 봐준다

/** 버스 길이(칸) → 좌석 수 */
export function capOf(len) {
  return len === 2 ? 4 : len === 3 ? 8 : 12;
}

/** "r4 b8 y4" → ['r','r','r','r','b', ...] */
export function expandQueue(spec) {
  if (Array.isArray(spec)) return spec.slice();
  const out = [];
  for (const tok of spec.trim().split(/\s+/)) {
    if (!tok) continue;
    const color = tok[0];
    const n = parseInt(tok.slice(1), 10);
    if (!COLOR_KEYS.includes(color) || !(n > 0)) throw new Error('bad queue token: ' + tok);
    for (let i = 0; i < n; i++) out.push(color);
  }
  return out;
}

function makeSpace(id, key, x, y, len, angle) {
  if (!AXIS_DIRS[angle]) throw new Error(`space ${key}: angle must be 0, 45, 90 or 135`);
  if (len < 2 || len > 3) throw new Error(`space ${key} must be 2 or 3 long`);
  const [ux, uy] = DIR_VEC[AXIS_DIRS[angle][0]];
  return { id, key, x, y, len, angle, ux, uy };
}

/**
 * 레벨 정의에서 주차 칸을 읽는다.
 *   def.spaces: [[x, y, 길이, 각도], ...]  자유 배치
 *   def.map:    ['AAB.', ...]              격자 지도 (같은 글자가 이어진 곳이 칸 하나, '.'은 통로)
 * → { spaces, bounds:{x0,y0,x1,y1} }
 */
export function parseSpaces(def) {
  const spaces = [];
  let bounds;
  if (def.spaces) {
    def.spaces.forEach(([x, y, len, angle], i) => spaces.push(makeSpace(i, String(i), x, y, len, angle)));
    bounds = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (const sp of spaces) {
      for (const [px, py] of rectCorners(sp.x, sp.y, sp.ux, sp.uy, sp.len / 2, 0.5)) {
        bounds.x0 = Math.min(bounds.x0, px); bounds.x1 = Math.max(bounds.x1, px);
        bounds.y0 = Math.min(bounds.y0, py); bounds.y1 = Math.max(bounds.y1, py);
      }
    }
  } else {
    const map = def.map;
    const rows = map.length, cols = map[0].length;
    const groups = new Map();
    for (let r = 0; r < rows; r++) {
      if (map[r].length !== cols) throw new Error('map rows must have equal length');
      for (let c = 0; c < cols; c++) {
        const ch = map[r][c];
        if (ch === '.' || ch === ' ') continue;
        if (!groups.has(ch)) groups.set(ch, []);
        groups.get(ch).push([c, r]);
      }
    }
    for (const [key, cells] of groups) {
      const cs = cells.map((p) => p[0]), rs = cells.map((p) => p[1]);
      const c0 = Math.min(...cs), c1 = Math.max(...cs), r0 = Math.min(...rs), r1 = Math.max(...rs);
      if (r0 === r1 && c1 - c0 + 1 === cells.length) spaces.push(makeSpace(spaces.length, key, c0 + cells.length / 2, r0 + 0.5, cells.length, 0));
      else if (c0 === c1 && r1 - r0 + 1 === cells.length) spaces.push(makeSpace(spaces.length, key, c0 + 0.5, r0 + cells.length / 2, cells.length, 90));
      else throw new Error(`space ${key} is not a straight run`);
    }
    bounds = { x0: 0, y0: 0, x1: cols, y1: rows };
  }
  return { spaces, bounds };
}

function rectCorners(cx, cy, ux, uy, hl, hw) {
  const nx = -uy, ny = ux;
  return [
    [cx + ux * hl + nx * hw, cy + uy * hl + ny * hw],
    [cx + ux * hl - nx * hw, cy + uy * hl - ny * hw],
    [cx - ux * hl - nx * hw, cy - uy * hl - ny * hw],
    [cx - ux * hl + nx * hw, cy - uy * hl + ny * hw],
  ];
}

/** 볼록 다각형을 반평면 f(p) >= 0 으로 자른다 */
function clipPoly(poly, f) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const fp = f(p), fq = f(q);
    if (fp >= 0) out.push(p);
    if ((fp >= 0) !== (fq >= 0)) {
      const t = fp / (fp - fq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return out;
}

/**
 * 칸마다 앞쪽(+축)·뒤쪽(−축) 길에 걸치는 다른 칸을 미리 구한다.
 * → lanes[칸][0|1] = [{ t: 걸치는 칸, dist: 차체 앞에서 그 칸의 차체까지 거리 }, ...] (가까운 순)
 */
export function computeLanes(spaces) {
  return spaces.map((s) => [1, -1].map((sign) => {
    const dx = s.ux * sign, dy = s.uy * sign;
    const nx = -dy, ny = dx;
    const front = (s.len - BODY_GAP) / 2;
    const list = [];
    for (const t of spaces) {
      if (t === s) continue;
      // t의 차체를 s 기준 좌표(a = 진행 방향, b = 옆 방향)로 옮겨 길 띠와 겹치는 부분만 남긴다
      let poly = rectCorners(t.x, t.y, t.ux, t.uy, (t.len - BODY_GAP) / 2, BODY_HALF_W)
        .map(([px, py]) => [(px - s.x) * dx + (py - s.y) * dy, (px - s.x) * nx + (py - s.y) * ny]);
      poly = clipPoly(poly, (p) => LANE_HALF_W - p[1]);
      poly = clipPoly(poly, (p) => p[1] + LANE_HALF_W);
      poly = clipPoly(poly, (p) => p[0] - (front - 0.02));
      if (poly.length < 3) continue;
      let a0 = Infinity, b0 = Infinity, b1 = -Infinity;
      for (const [a, b] of poly) { a0 = Math.min(a0, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b); }
      if (b1 - b0 < 0.06) continue; // 모서리만 스친다
      list.push({ t: t.id, dist: Math.max(0, a0 - front) });
    }
    list.sort((p, q) => p.dist - q.dist);
    return list;
  }));
}

export class Game {
  /**
   * @param {object} def 레벨 정의
   *   spaces | map             주차 칸 (parseSpaces 참고)
   *   slots: number            승차 슬롯 수
   *   extra?: number           추가로 열 수 있는 슬롯 수
   *   parked: [칸, 색, 화살표, 장치?][]          처음부터 서 있는 버스 (칸 = map의 글자 또는 spaces의 번호)
   *   convoy: [색, 길이, 화살표, after, 장치?][]  들어올 버스 (after = 그때까지 떠난 버스 수)
   *   queue: string            대기줄 ("r4 b8 ...")
   *   blocks?: 칸[]            화단이 놓인 칸
   *   works?: [칸, n][]        공사 중인 칸 (버스 n대가 떠나면 치워진다)
   *   장치 = { ice: n } 얼음 | { q: true } 물음표 | { lock: k } 자물쇠 | { key: k } 열쇠  (k = 짝 번호)
   */
  constructor(def) {
    this.def = def;
    if (!def) return; // clone()용
    const { spaces, bounds } = parseSpaces(def);
    this.spaces = spaces;
    this.bounds = bounds;
    this.lanes = computeLanes(spaces);
    this.spaceBus = new Int16Array(spaces.length).fill(-1); // 칸마다 서 있는(또는 들어오는 중인) 버스
    this.buses = [];
    this.slots = new Array(def.slots).fill(-1);
    this.extraSlots = def.extra ?? 0;
    this.queue = expandQueue(def.queue);
    this.qHead = 0;
    this.convoy = [];
    this.convoyHead = 0;
    this.departures = 0;
    this.bay = -1;
    this.dockSeq = 0;
    this.status = 'playing';
    this.failReason = null;
    this.canRevive = false;
    this.boardTimer = 0;
    this.onEvent = null;
    this.bayRule = def.bayRule ?? BAY_RULE;
    this.entryRule = def.entryRule ?? ENTRY_RULE;

    const byKey = new Map(spaces.map((s) => [s.key, s]));
    const spaceOf = (key) => {
      const sp = byKey.get(String(key));
      if (!sp) throw new Error('unknown space ' + key);
      if (this.spaceBus[sp.id] >= 0) throw new Error(`space ${key} used twice`);
      return sp;
    };
    // 장애물
    this.works = [];
    for (const key of def.blocks ?? []) this.spaceBus[spaceOf(key).id] = WALL;
    for (const [key, n] of def.works ?? []) {
      const sp = spaceOf(key);
      if (!(n > 0)) throw new Error(`work on ${key} needs a positive count`);
      this.spaceBus[sp.id] = WORK;
      this.works.push({ space: sp.id, n });
    }
    // 버스 (장치: 얼음 ice, 물음표 q, 자물쇠 lock, 열쇠 key)
    const gimmick = (g) => ({ ice: g?.ice ?? 0, mystery: !!g?.q, revealed: !g?.q, lock: g?.lock ?? 0, key: g?.key ?? 0 });
    for (const [key, color, dir, gim] of def.parked) {
      const sp = spaceOf(key);
      if (axisOf(dir) !== sp.angle) throw new Error(`bus in ${key} has wrong axis`);
      const id = this.buses.length;
      this.buses.push({ id, color, len: sp.len, dir, cap: capOf(sp.len), seated: 0, state: 'parked', space: sp.id, slot: -1, dock: 0, after: 0, counted: false, ...gimmick(gim) });
      this.spaceBus[sp.id] = id;
    }
    for (const [color, len, dir, after, gim] of def.convoy ?? []) {
      const id = this.buses.length;
      this.buses.push({ id, color, len, dir, cap: capOf(len), seated: 0, state: 'convoy', space: -1, slot: -1, dock: 0, after: after ?? 0, counted: false, ...gimmick(gim) });
      this.convoy.push(id);
    }
    this.keyOf = {}; // 짝 번호 → 열쇠 버스
    for (const b of this.buses) if (b.key) this.keyOf[b.key] = b.id;
  }

  clone() {
    const g = new Game(null);
    g.def = this.def;
    g.spaces = this.spaces;
    g.bounds = this.bounds;
    g.lanes = this.lanes;
    g.spaceBus = this.spaceBus.slice();
    g.buses = this.buses.map((b) => ({ ...b }));
    g.slots = this.slots.slice();
    g.extraSlots = this.extraSlots;
    g.queue = this.queue;
    g.qHead = this.qHead;
    g.convoy = this.convoy;
    g.convoyHead = this.convoyHead;
    g.departures = this.departures;
    g.bay = this.bay;
    g.dockSeq = this.dockSeq;
    g.status = this.status;
    g.failReason = this.failReason;
    g.boardTimer = 0;
    g.onEvent = null;
    g.bayRule = this.bayRule;
    g.entryRule = this.entryRule;
    g.works = this.works;
    g.keyOf = this.keyOf;
    return g;
  }

  emit(type, data) {
    if (this.onEvent) this.onEvent({ type, ...data });
  }

  // ───────────── 조회 ─────────────

  /** 그 방향이 칸의 +축 쪽이면 0, −축 쪽이면 1 */
  laneIndex(space, dir) {
    const v = DIR_VEC[dir];
    return v[0] * space.ux + v[1] * space.uy > 0 ? 0 : 1;
  }

  /** 길 검사 → { blocker: 막는 버스 id(-1이면 뚫림), dist: 막히기 전까지 갈 수 있는 거리 } */
  rayInfo(space, dir, ignoreBus = -1) {
    for (const { t, dist } of this.lanes[space.id][this.laneIndex(space, dir)]) {
      const o = this.spaceBus[t];
      if (o >= 0 && o !== ignoreBus) return { blocker: o, dist };
    }
    return { blocker: -1, dist: 99 };
  }

  exitInfo(bus) {
    return this.rayInfo(this.spaces[bus.space], bus.dir, bus.id);
  }

  isSpaceFree(space) {
    return this.spaceBus[space.id] < 0;
  }

  /** 칸에 놓인 장애물 → 'wall' 화단 | 'work' 공사 중 | null */
  obstacleAt(spaceId) {
    const v = this.spaceBus[spaceId];
    return v === WALL ? 'wall' : v === WORK ? 'work' : null;
  }

  /** 공사 중인 칸이 치워지기까지 더 떠나야 하는 버스 수 (공사 중이 아니면 0) */
  workLeft(spaceId) {
    if (this.spaceBus[spaceId] !== WORK) return 0;
    const w = this.works.find((x) => x.space === spaceId);
    return w ? Math.max(0, w.n - this.departures) : 0;
  }

  /** 얼음이 녹기까지 더 떠나야 하는 버스 수 (0이면 얼어 있지 않다) */
  iceLeft(bus) {
    return Math.max(0, bus.ice - this.departures);
  }

  /** 이 번호의 열쇠 버스가 이미 주차장을 나갔는가 */
  keyUsed(k) {
    const kb = this.buses[this.keyOf[k]];
    return !!kb && OUT_STATES.has(kb.state);
  }

  /** 길이 뚫려 있어도 이 버스를 붙잡아 두는 장치 → 'ice' | 'lock' | null */
  heldBy(bus) {
    if (bus.ice > this.departures) return 'ice';
    if (bus.lock && !this.keyUsed(bus.lock)) return 'lock';
    return null;
  }

  /** 주차된 버스가 지금 나갈 수 있는가 (길도 뚫렸고 장치에도 안 묶였다) */
  canExit(bus) {
    return bus.state === 'parked' && !this.heldBy(bus) && this.exitInfo(bus).blocker < 0;
  }

  fits(bus, space) {
    return space.len === bus.len && space.angle === axisOf(bus.dir);
  }

  /**
   * 버스가 이 칸에 들어갈 수 있는지 검사.
   * → { ok, via: 'front'(화살표 쪽에서 후진) | 'back'(뒤쪽에서 전진) | 'any', reason, blocker, exitBlocker }
   *   reason: 'shape' 모양이 다름 / 'occupied' / 'path' 들어갈 길이 막힘 / 'deadlock' 세우면 서로 영영 못 나감
   *           'wall' 화살표 앞에 화단이 있어 세우면 영영 못 나감
   */
  entryInfo(bus, space) {
    if (!this.fits(bus, space)) return { ok: false, reason: 'shape' };
    if (!this.isSpaceFree(space)) return { ok: false, reason: 'occupied' };
    if (this.facesWall(space, bus.dir)) return { ok: false, reason: 'wall', blocker: WALL };
    const front = this.rayInfo(space, bus.dir);
    let via = null;
    let blocker = -1;
    if (this.entryRule === 'any') via = 'any';
    else if (front.blocker < 0) via = 'front';
    else if (this.entryRule === 'lane') {
      const back = this.rayInfo(space, OPPOSITE[bus.dir]);
      if (back.blocker < 0) via = 'back';
      else blocker = front.dist <= back.dist ? front.blocker : back.blocker;
    } else blocker = front.blocker;
    if (!via) return { ok: false, reason: 'path', blocker };
    if (front.blocker >= 0 && this._wouldDeadlock(bus, space)) return { ok: false, reason: 'deadlock', blocker: front.blocker };
    return { ok: true, via, exitBlocker: front.blocker };
  }

  /** 이 칸에서 dir 쪽으로 나가는 길에 화단이 있는가 (있으면 그쪽으로는 영영 못 나간다) */
  facesWall(space, dir) {
    for (const { t } of this.lanes[space.id][this.laneIndex(space, dir)]) if (this.spaceBus[t] === WALL) return true;
    return false;
  }

  /** 이 칸에 세우면 "서로가 서로를 막는" 고리가 생기는가 */
  _wouldDeadlock(bus, space) {
    const sb = this.spaceBus;
    sb[space.id] = bus.id;
    const seen = new Set();
    const stack = [];
    // sp에 dir 방향으로 선 버스(self)를 막는 버스들을 쌓는다. 그중에 새 버스가 있으면 고리다
    const blockedBy = (sp, dir, self) => {
      for (const { t } of this.lanes[sp.id][this.laneIndex(sp, dir)]) {
        const o = sb[t];
        if (o < 0 || o === self || o === WORK) continue; // 공사 중인 칸은 언젠가 치워진다
        if (o === WALL) return true;                      // 화단은 영영 막는다
        if (o === bus.id) return true;
        if (!seen.has(o)) { seen.add(o); stack.push(o); }
      }
      return false;
    };
    // 자물쇠가 걸린 버스는 열쇠 버스가 먼저 나가야 한다 → 열쇠 버스에게도 "막혀" 있는 셈이다
    const lockedBy = (o) => {
      if (!o.lock || this.keyUsed(o.lock)) return false;
      const k = this.keyOf[o.lock];
      if (k === undefined) return false;
      if (k === bus.id) return true;
      if (this.buses[k].space >= 0 && !seen.has(k)) { seen.add(k); stack.push(k); }
      return false;
    };
    let cycle = blockedBy(space, bus.dir, bus.id) || lockedBy(bus);
    while (!cycle && stack.length) {
      const o = this.buses[stack.pop()];
      if (!o || o.space < 0) continue;
      cycle = blockedBy(this.spaces[o.space], o.dir, o.id) || lockedBy(o);
    }
    sb[space.id] = -1;
    return cycle;
  }

  /** 대기 중인(도착한) 버스가 들어갈 수 있는 칸 id 목록 */
  eligibleSpaces(bus) {
    const out = [];
    for (const sp of this.spaces) if (this.entryInfo(bus, sp).ok) out.push(sp.id);
    return out;
  }

  /** 모양은 맞고 비어 있지만 못 들어가는 칸 → [{space, reason, blocker}] */
  blockedSpaces(bus) {
    const out = [];
    for (const sp of this.spaces) {
      const info = this.entryInfo(bus, sp);
      if (!info.ok && (info.reason === 'path' || info.reason === 'deadlock' || info.reason === 'wall')) out.push({ space: sp.id, reason: info.reason, blocker: info.blocker });
    }
    return out;
  }

  freeSlot() {
    return this.slots.indexOf(-1);
  }

  bayBus() {
    return this.bay >= 0 ? this.buses[this.bay] : null;
  }

  remainingPassengers() {
    return this.queue.length - this.qHead;
  }

  /** 아직 들어오지 않은 버스들 */
  upcoming() {
    const out = [];
    for (let i = this.convoyHead; i < this.convoy.length; i++) out.push(this.buses[this.convoy[i]]);
    return out;
  }

  /** 도착한 버스를 먼저 세워야 해서, 지금은 다른 버스를 내보낼 수 없는가 */
  mustParkFirst() {
    const bay = this.bayBus();
    if (!bay || this.bayRule === 'free') return false;
    if (bay.state === 'arriving') return true;
    if (bay.state !== 'bay') return false;
    if (this.bayRule === 'strict') return true;
    return this.eligibleSpaces(bay).length > 0;
  }

  // ───────────── 플레이어 행동 ─────────────

  /** 주차된 버스를 탭: 나갈 수 있으면 슬롯으로 보낸다 */
  tapBus(id) {
    const b = this.buses[id];
    if (this.status !== 'playing' || !b || b.state !== 'parked') return { ok: false, reason: 'state' };
    if (this.mustParkFirst()) {
      this.emit('parkFirst', { id, bay: this.bay });
      return { ok: false, reason: 'parkFirst' };
    }
    const held = this.heldBy(b);
    if (held === 'ice') {
      this.emit('frozen', { id, left: this.iceLeft(b) });
      return { ok: false, reason: 'frozen' };
    }
    if (held === 'lock') {
      this.emit('locked', { id, key: this.keyOf[b.lock] ?? -1 });
      return { ok: false, reason: 'locked' };
    }
    const info = this.exitInfo(b);
    if (info.blocker >= 0) {
      this.emit('bump', { id, blocker: info.blocker, dist: info.dist });
      return { ok: false, reason: 'blocked', blocker: info.blocker };
    }
    const s = this.freeSlot();
    if (s < 0) {
      this.emit('noSlot', { id });
      return { ok: false, reason: 'noSlot' };
    }
    const from = b.space;
    this.spaceBus[from] = -1;
    b.space = -1;
    b.state = 'toSlot';
    b.slot = s;
    this.slots[s] = id;
    this.emit('exit', { id, slot: s, space: from });
    if (b.key) {
      // 열쇠 버스가 나갔다 → 같은 번호의 자물쇠가 풀린다
      const ids = this.buses.filter((o) => o.lock === b.key).map((o) => o.id);
      this.emit('unlock', { key: b.key, id, ids });
    }
    this._reveal();
    return { ok: true };
  }

  /** 물음표 버스: 화살표 앞길이 뚫리면 색이 드러난다 */
  _reveal() {
    for (const b of this.buses) {
      if (!b.mystery || b.revealed || b.state !== 'parked') continue;
      if (this.exitInfo(b).blocker >= 0) continue;
      b.revealed = true;
      this.emit('reveal', { id: b.id });
    }
  }

  /** 빈 칸을 탭: 도착해 기다리는 버스를 그 칸에 세운다 */
  tapSpace(spaceId) {
    const b = this.bayBus();
    if (this.status !== 'playing' || !b || b.state !== 'bay') return { ok: false, reason: 'noBus' };
    const sp = this.spaces[spaceId];
    if (!sp) return { ok: false, reason: 'occupied' };
    const info = this.entryInfo(b, sp);
    if (!info.ok) {
      if (info.reason !== 'occupied') this.emit('parkDenied', { id: b.id, space: spaceId, reason: info.reason, blocker: info.blocker ?? -1 });
      return { ok: false, reason: info.reason, blocker: info.blocker };
    }
    this.spaceBus[spaceId] = b.id;
    b.space = spaceId;
    b.state = 'parking';
    this.emit('park', { id: b.id, space: spaceId, via: info.via });
    return { ok: true };
  }

  /** 잠긴 슬롯 하나를 연다 */
  unlockSlot() {
    if (this.status !== 'playing' || this.extraSlots <= 0) return false;
    this.extraSlots--;
    this.slots.push(-1);
    this.emit('slotUnlocked', { index: this.slots.length - 1 });
    return true;
  }

  // ───────────── 화면(또는 즉시 진행기)이 알려주는 완료 시점 ─────────────

  start() {
    this._reveal();
    this._checkArrival();
    this.checkEnd();
  }

  busDocked(id) {
    const b = this.buses[id];
    if (b.state !== 'toSlot') return;
    b.state = 'docked';
    b.dock = ++this.dockSeq;
    this.emit('docked', { id, slot: b.slot });
    this.checkEnd();
  }

  /** 다 찬 버스가 출발하기 시작했다 → 다음 버스가 들어올 차례 */
  departStarted(id) {
    const b = this.buses[id];
    if (b.state !== 'leaving' || b.counted) return;
    b.counted = true;
    this.departures++;
    this.emit('departed', { id });
    // 떠난 버스 수에 맞춰 장치가 풀린다: 공사가 끝나고, 얼음이 녹는다
    for (const w of this.works) {
      if (w.n <= this.departures && this.spaceBus[w.space] === WORK) {
        this.spaceBus[w.space] = -1;
        this.emit('workDone', { space: w.space });
      }
    }
    for (const o of this.buses) {
      if (o.ice && o.ice === this.departures && o.state === 'parked') this.emit('thaw', { id: o.id });
    }
    this._reveal();
    this._checkArrival();
  }

  /** 다 찬 버스가 슬롯을 비웠다 */
  slotCleared(id) {
    const b = this.buses[id];
    if (b.state !== 'leaving') return;
    this.departStarted(id);
    this.slots[b.slot] = -1;
    b.slot = -1;
    b.state = 'gone';
    this.checkEnd();
  }

  /** 도착한 버스의 손님이 다 내렸다 */
  arrivalReady(id) {
    const b = this.buses[id];
    if (b.state !== 'arriving') return;
    b.state = 'bay';
    this.emit('bayReady', { id });
    this.checkEnd();
  }

  /** 주차하러 떠난 버스가 하차장을 비웠다 */
  bayCleared(id) {
    if (this.bay !== id) return;
    this.bay = -1;
    this._checkArrival();
  }

  /** 버스가 칸에 다 들어갔다 */
  parked(id) {
    const b = this.buses[id];
    if (b.state !== 'parking') return;
    b.state = 'parked';
    this.emit('parked', { id, space: b.space });
    this.checkEnd();
  }

  _checkArrival() {
    if (this.bay >= 0 || this.convoyHead >= this.convoy.length) return;
    const b = this.buses[this.convoy[this.convoyHead]];
    if (b.after > this.departures) return;
    this.convoyHead++;
    this.bay = b.id;
    b.state = 'arriving';
    this.emit('arrive', { id: b.id });
  }

  // ───────────── 승차 ─────────────

  /** 맨 앞 손님이 탈 수 있는 버스(같은 색, 빈 좌석, 먼저 도착한 순) */
  boardingBus() {
    if (this.qHead >= this.queue.length) return null;
    const color = this.queue[this.qHead];
    let best = null;
    for (const id of this.slots) {
      if (id < 0) continue;
      const b = this.buses[id];
      if (b.state !== 'docked' || b.color !== color || b.seated >= b.cap) continue;
      if (!best || b.dock < best.dock) best = b;
    }
    return best;
  }

  boardOne() {
    const b = this.boardingBus();
    if (!b) return false;
    const passenger = this.qHead++;
    b.seated++;
    this.emit('board', { passenger, id: b.id, seated: b.seated });
    if (b.seated >= b.cap) {
      b.state = 'leaving';
      this.emit('full', { id: b.id, slot: b.slot });
    }
    return true;
  }

  /** 실시간 진행: 일정 간격으로 한 명씩 태운다 */
  tick(dt) {
    if (this.status !== 'playing') return;
    this.boardTimer += dt;
    let guard = 0;
    while (this.boardTimer >= BOARD_INTERVAL && guard++ < 8) {
      if (this.boardOne()) this.boardTimer -= BOARD_INTERVAL;
      else { this.boardTimer = BOARD_INTERVAL; break; }
    }
  }

  // ───────────── 승패 ─────────────

  hasTransient() {
    for (const b of this.buses) {
      if (b.state === 'toSlot' || b.state === 'leaving' || b.state === 'arriving' || b.state === 'parking') return true;
    }
    return false;
  }

  canAnyExit() {
    for (const b of this.buses) if (this.canExit(b)) return true;
    return false;
  }

  checkEnd() {
    if (this.status !== 'playing') return;
    if (this.qHead >= this.queue.length && this.buses.every((b) => b.state === 'gone')) {
      this.status = 'won';
      this.emit('win', {});
      return;
    }
    if (this.hasTransient() || this.boardingBus()) return;
    const slotFree = this.freeSlot() >= 0;
    const bay = this.bayBus();
    const bayStuck = !!bay && bay.state === 'bay' && this.eligibleSpaces(bay).length === 0;
    const canPark = !!bay && bay.state === 'bay' && !bayStuck;
    if (bayStuck && this.bayRule === 'strict') return this._lose('parking');
    // 슬롯이 꽉 찼고 아무도 탈 수 없으면 실패다. 주차로는 풀리지 않는다.
    // (더 열 수 있는 슬롯이 남아 있으면, 실패 화면에서 슬롯을 열고 이어 갈 수 있다 → revive)
    if (!slotFree) return this._lose(bayStuck ? 'parking' : 'slots');
    const canExit = this.canAnyExit();
    if (canPark || canExit) return;
    // 슬롯은 비어 있는데 내보낼 수 있는 버스가 없다 (모두 막혔거나 장치에 묶였다)
    this._lose(bayStuck ? 'parking' : 'stuck');
  }

  _lose(reason) {
    this.status = 'lost';
    this.failReason = reason;
    // 슬롯이 모자라서 진 것이고 열 수 있는 슬롯이 남아 있을 때만 이어 하기가 가능하다
    this.canRevive = this.extraSlots > 0 && this.freeSlot() < 0;
    this.emit('lose', { reason, canRevive: this.canRevive });
  }

  /** 실패한 판을, 잠긴 슬롯 하나를 열어 이어 간다 */
  revive() {
    if (this.status !== 'lost' || !this.canRevive) return false;
    this.extraSlots--;
    this.slots.push(-1);
    this.status = 'playing';
    this.failReason = null;
    this.canRevive = false;
    this.emit('slotUnlocked', { index: this.slots.length - 1, revived: true });
    return true;
  }

  // ───────────── 즉시 진행 (솔버·검증용) ─────────────

  /** 애니메이션 없이 결과가 안정될 때까지 진행 */
  settle() {
    let changed = true;
    let guard = 0;
    while (changed && guard++ < 10000) {
      changed = false;
      for (const b of this.buses) {
        if (b.state === 'toSlot') { this.busDocked(b.id); changed = true; }
      }
      while (this.boardOne()) changed = true;
      for (const b of this.buses) {
        if (b.state === 'leaving') { this.slotCleared(b.id); changed = true; }
      }
      const bay = this.bayBus();
      if (bay && bay.state === 'arriving') { this.arrivalReady(bay.id); changed = true; }
      for (const b of this.buses) {
        if (b.state === 'parking') { this.bayCleared(b.id); this.parked(b.id); changed = true; }
      }
    }
    this.checkEnd();
  }

  /** 지금 둘 수 있는 수 목록: {t:'bus',id} | {t:'space',id} */
  legalMoves() {
    const moves = [];
    if (this.status !== 'playing') return moves;
    const bay = this.bayBus();
    if (bay && bay.state === 'bay') for (const s of this.eligibleSpaces(bay)) moves.push({ t: 'space', id: s });
    if (this.freeSlot() >= 0 && !this.mustParkFirst()) {
      for (const b of this.buses) if (this.canExit(b)) moves.push({ t: 'bus', id: b.id });
    }
    return moves;
  }

  apply(move) {
    const res = move.t === 'bus' ? this.tapBus(move.id) : this.tapSpace(move.id);
    this.settle();
    return res;
  }

  /** 탐색용 상태 키 */
  key() {
    let k = this.qHead + '|' + this.departures + '|' + this.slots.length + '|';
    const docked = [];
    for (const b of this.buses) {
      if (b.state === 'parked') k += 'p' + b.space + ',';
      else if (b.state === 'docked') { docked.push(b); k += 'd' + b.seated + ','; }
      else if (b.state === 'bay') k += 'b,';
      else if (b.state === 'gone') k += 'g,';
      else k += 'c,';
    }
    if (docked.length > 1) {
      docked.sort((a, b) => a.dock - b.dock);
      k += '|' + docked.map((b) => b.id).join('.');
    }
    return k;
  }
}

/** 레벨 정의의 기본 정합성 검사. 문제가 있으면 메시지 배열을 돌려준다. */
export function validateLevel(def) {
  const problems = [];
  let g;
  try { g = new Game(def); } catch (e) { return [String(e.message || e)]; }
  const seats = {};
  for (const b of g.buses) seats[b.color] = (seats[b.color] || 0) + b.cap;
  const people = {};
  for (const c of g.queue) people[c] = (people[c] || 0) + 1;
  for (const c of new Set([...Object.keys(seats), ...Object.keys(people)])) {
    if ((seats[c] || 0) !== (people[c] || 0)) problems.push(`color ${c}: seats ${seats[c] || 0} != passengers ${people[c] || 0}`);
  }
  for (const b of g.buses) {
    if (b.state !== 'convoy') continue;
    if (!g.spaces.some((sp) => g.fits(b, sp) && g.spaceBus[sp.id] !== WALL && !g.facesWall(sp, b.dir))) problems.push(`convoy bus ${b.color}/${b.len}/${b.dir} fits no space`);
  }
  // 장치: 자물쇠마다 열쇠가 하나씩 있어야 하고, 얼음·물음표·자물쇠는 처음부터 서 있는 버스에만 쓴다
  const keys = {};
  for (const b of g.buses) if (b.key) keys[b.key] = (keys[b.key] || 0) + 1;
  for (const k of Object.keys(keys)) if (keys[k] > 1) problems.push(`key ${k} is on more than one bus`);
  for (const b of g.buses) {
    if (b.lock && !keys[b.lock]) problems.push(`lock ${b.lock} has no key bus`);
    if (b.lock && b.key === b.lock) problems.push(`bus ${b.id} holds its own key`);
    if (b.state === 'convoy' && (b.ice || b.mystery || b.lock)) problems.push(`arriving bus ${b.id} cannot be frozen, hidden or locked`);
    if (b.ice < 0) problems.push(`bus ${b.id} has a negative ice count`);
  }
  let prev = 0;
  for (const id of g.convoy) {
    const a = g.buses[id].after;
    if (a < prev) problems.push('convoy "after" must not decrease');
    prev = a;
  }
  // 주차 칸끼리 겹치면 안 된다
  for (const a of g.spaces) for (const b of g.spaces) {
    if (a.id < b.id && rectsOverlap(a, b)) problems.push(`spaces ${a.key} and ${b.key} overlap`);
  }
  // 처음 배치가 서로 맞물려 영영 못 나가는 상태면 안 된다.
  // (공사 중인 칸과 얼음은 언젠가 풀리므로 없는 셈 치고, 자물쇠는 열쇠 버스가 먼저 나가야 풀린다)
  const left = g.clone();
  for (const w of left.works) left.spaceBus[w.space] = -1;
  const keyFree = (b) => {
    if (!b.lock) return true;
    const kb = left.buses[left.keyOf[b.lock]];
    return !kb || kb.state !== 'parked'; // 열쇠 버스가 이미 나갔거나, 아직 들어오지 않았다
  };
  let moved = true;
  while (moved) {
    moved = false;
    for (const b of left.buses) {
      if (b.state === 'parked' && keyFree(b) && left.exitInfo(b).blocker < 0) { left.spaceBus[b.space] = -1; b.state = 'gone'; moved = true; }
    }
  }
  if (left.buses.some((b) => b.state === 'parked')) problems.push('initial buses are deadlocked');
  return problems;
}

/** 두 주차 칸(길이 × 1 사각형)이 겹치는가 — 분리축 검사. 살짝 맞닿는 것은 허용 */
export function rectsOverlap(a, b, shrink = 0.03) {
  const A = rectCorners(a.x, a.y, a.ux, a.uy, a.len / 2 - shrink, 0.5 - shrink);
  const B = rectCorners(b.x, b.y, b.ux, b.uy, b.len / 2 - shrink, 0.5 - shrink);
  for (const [ax, ay] of [[a.ux, a.uy], [-a.uy, a.ux], [b.ux, b.uy], [-b.uy, b.ux]]) {
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const [x, y] of A) { const d = x * ax + y * ay; a0 = Math.min(a0, d); a1 = Math.max(a1, d); }
    for (const [x, y] of B) { const d = x * ax + y * ay; b0 = Math.min(b0, d); b1 = Math.max(b1, d); }
    if (a1 <= b0 || b1 <= a0) return false;
  }
  return true;
}
