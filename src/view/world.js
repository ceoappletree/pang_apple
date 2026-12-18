// 게임 화면: 규칙 로직(Game)의 사건을 받아 버스·승객을 움직이고, 탭을 로직에 전달한다
import * as THREE from 'three';
import { Game, DIR_VEC } from '../logic.js';
import { solve } from '../solver.js';
import { PALETTE, G, busLength, DIR_ANGLE } from './config.js';
import { fillet, sCurve, Path, ease, trapezoid } from './paths.js';
import { turnPenalty } from './route.js';
import { makeBus, makePlanter, makeWorkZone, makeIce, makeChains, makeKey, keyColor, flatRoundedRect, flatRoundedOutline, flatArrow, flatCross } from './models.js';
import { Crowd } from './crowd.js';
import { Stage, disposeGroup } from './stage.js';

const _s = {};
const RED = new THREE.Color(0xff2a2a);
// 장치 꼬리표에 넣는 작은 그림
const ICON = {
  ice: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5v19M3.8 7.2l16.4 9.6M20.2 7.2 3.8 16.8" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/></svg>',
  lock: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 11V7.6a4.5 4.5 0 0 1 9 0V11" fill="none" stroke="currentColor" stroke-width="3"/><rect x="4.5" y="10.5" width="15" height="11" rx="2.6" fill="currentColor"/></svg>',
  key: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="7.3" cy="12" r="4.3" fill="none" stroke="currentColor" stroke-width="3"/><path d="M11.6 12H22M17.6 12v4.2M21.4 12v3.2" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>',
  cone: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5 6.6 17.5h10.8L12 2.5z" fill="currentColor"/><rect x="3.5" y="18.3" width="17" height="3.2" rx="1.2" fill="currentColor"/></svg>',
};
const BADGES = new Set(['ice', 'q', 'lock', 'key', 'work']); // 버스 위가 아니라 버스(칸)에 붙여 그리는 꼬리표
const REDUCED = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

class BusActor {
  constructor(world, bus) {
    this.world = world;
    this.bus = bus;
    this.obj = makeBus(bus.mystery && !bus.revealed ? 'q' : bus.color, bus.len); // 물음표 버스는 색을 숨긴다
    this.inner = this.obj.userData.inner;
    this.len = this.obj.userData.length;
    this.decor = {}; // 장치 장식: ice 얼음 덩어리, chain 사슬, key 열쇠
    this.x = 0; this.z = 0; this.angle = 0;
    this.steps = [];
    this.stepT = 0;
    this.visualSeated = 0;
    this.pop = 0;      // 통통 튀는 연출 (1 → 0)
    this.shake = 0;    // 좌우로 떠는 연출 (초)
    this.flash = 0;    // 빨갛게 번쩍 (1 → 0)
    this.hop = 0;      // 제자리 점프 (1 → 0)
    this.gone = false;
    world.stage.actors.add(this.obj);
    const g = world.game;
    if (bus.key) this.addDecor('key', makeKey(bus.len, bus.key));
    if (bus.lock && !g.keyUsed(bus.lock)) this.addDecor('chain', makeChains(bus.len, bus.lock));
    if (g.iceLeft(bus) > 0) this.addDecor('ice', makeIce(bus.len));
  }

  /** 장치 꼬리표가 놓일 자리: 버스 꽁무니 쪽 (화살표를 가리지 않게) */
  get badgeOffset() {
    const [dx, dz] = DIR_VEC[this.bus.dir];
    const d = this.len / 2 - 0.42;
    return [-dx * d, -dz * d];
  }

  addDecor(name, obj) {
    this.decor[name] = obj;
    this.inner.add(obj);
  }

  /** 장치 장식을 떼어 낸다 (부풀며 흐려진다) */
  dropDecor(name) {
    const obj = this.decor[name];
    if (!obj) return;
    delete this.decor[name];
    const mat = obj.userData.fadeMaterial;
    const o0 = mat ? mat.opacity : 1;
    this.world.tween(0.32, (t) => {
      obj.scale.setScalar(1 + t * (mat ? 0.22 : -0.9));
      if (mat) mat.opacity = o0 * (1 - t);
    }, () => { obj.parent?.remove(obj); mat?.dispose(); });
  }

  /** 차체를 다른 색으로 바꾼다 (물음표 버스의 색이 드러날 때) */
  setModel(colorKey) {
    const old = this.obj;
    const obj = makeBus(colorKey, this.bus.len);
    obj.position.copy(old.position);
    obj.rotation.copy(old.rotation);
    for (const d of Object.values(this.decor)) obj.userData.inner.add(d);
    old.parent?.add(obj);
    old.parent?.remove(old);
    old.userData.bodyMat.dispose();
    this.obj = obj;
    this.inner = obj.userData.inner;
  }

  place(x, z, angle) { this.x = x; this.z = z; this.angle = angle; this.sync(); }
  run(steps) { this.steps = steps.slice(); this.stepT = 0; }
  busy() { return this.steps.length > 0; }

  sync() {
    this.obj.position.set(this.x, 0, this.z);
    this.obj.rotation.y = this.angle;
  }

  update(dt, time) {
    const fdt = dt;
    let guard = 0;
    while (this.steps.length && guard++ < 6) {
      const st = this.steps[0];
      if (st.call) { this.steps.shift(); this.stepT = 0; st.call(); continue; }
      this.stepT += dt;
      dt = 0;
      const dur = st.dur ?? st.wait ?? 0;
      const t = dur > 0 ? Math.min(1, this.stepT / dur) : 1;
      if (st.path) {
        const s = st.path.length * (st.ease ? st.ease(t) : t);
        st.path.at(s, _s);
        this.x = _s.x; this.z = _s.z;
        this.angle = Math.atan2(-_s.tz, _s.tx) + (st.reverse ? Math.PI : 0);
        if (st.onMove) st.onMove(t);
      } else if (st.tween) st.tween(t);
      if (t >= 1) { this.steps.shift(); this.stepT = 0; continue; }
      break;
    }
    // 연출
    let sy = 1, sxz = 1, lift = 0, rot = 0;
    if (this.pop > 0) {
      this.pop = Math.max(0, this.pop - fdt * 5.5);
      const k = Math.sin(this.pop * Math.PI);
      sy += k * 0.11; sxz -= k * 0.05;
    }
    if (this.hop > 0) {
      this.hop = Math.max(0, this.hop - fdt * 3.2);
      lift = Math.sin(this.hop * Math.PI) * 0.24;
    }
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - fdt);
      rot = Math.sin(time * 55) * 0.07 * Math.min(1, this.shake * 5);
    }
    const body = this.obj.userData.bodyMat;
    if (this.flash > 0) {
      this.flash = Math.max(0, this.flash - fdt * 2.4);
      body.emissive.copy(RED).multiplyScalar(this.flash * 0.8);
    } else if (body.emissive.r > 0) body.emissive.setScalar(0);
    this.inner.scale.set(sxz, sy, sxz);
    this.inner.position.y = lift;
    this.inner.rotation.y = rot;
    this.sync();
  }

  dispose() {
    this.gone = true;
    this.obj.parent?.remove(this.obj);
    this.obj.userData.bodyMat.dispose();
    for (const d of Object.values(this.decor)) d.userData.fadeMaterial?.dispose();
  }
}

export class World {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {HTMLElement} labelLayer 버스 위 꼬리표를 올릴 레이어
   * @param {object} ui 콜백 모음: toast, progress, slots, win, lose, sfx
   */
  constructor(canvas, labelLayer, ui) {
    this.stage = new Stage(canvas);
    this.ui = ui;
    this.labelLayer = labelLayer;
    this.fxGroup = new THREE.Group();
    this.stage.scene.add(this.fxGroup);
    this.crowd = new Crowd(this.stage.scene);
    this.actors = new Map();
    this.tweens = [];
    this.timers = [];
    this.labels = new Map();
    this.time = 0;
    this.game = null;
    this.hud = { top: 70, bottom: 100 };
    this.idle = 0;
    this.hintMove = null;
    this.autoHint = false;
    this.confetti = null;
    this._endCheck = 0;
    this._honk = 0;
  }

  // ───────────── 레벨 ─────────────

  clear() {
    for (const a of this.actors.values()) a.dispose();
    this.actors.clear();
    this.crowd.clear();
    this.tweens.length = 0;
    this.timers.length = 0;
    for (const el of this.labels.values()) el.remove();
    this.labels.clear();
    disposeGroup(this.fxGroup);
    this.obstacles = new Map();
    this.highlights = [];
    this.hintRing = null;
    this.hintMove = null;
    this.bayStuck = false;
    if (this.confetti) { this.stage.scene.remove(this.confetti.mesh); this.confetti = null; }
  }

  loadLevel(def, opts = {}) {
    this.clear();
    const game = new Game(def);
    this.game = game;
    this.autoHint = !!opts.autoHint;
    game.onEvent = (e) => this.onEvent(e);
    const L = this.stage.buildLevel(game);
    this.L = L;

    // 대기줄
    const rows = Math.ceil(game.queue.length / G.lanes);
    this.qPath = Stage.queuePath(rows, L.T);
    this.stage.buildQueueTrack(this.qPath, rows);
    this.qShift = 0;
    this.qPeople = game.queue.map((color, i) => {
      const pos = this.queuePos(i, 0);
      const p = this.crowd.add(color, pos.x, pos.z, pos.rot);
      if (p) p.face = pos.rot;
      return p;
    });

    this.buildHighlights();
    this.buildObstacles();
    for (const b of game.buses) {
      if (b.state !== 'parked') continue;
      const a = new BusActor(this, b);
      const [cx, cz] = L.spaceCenter(game.spaces[b.space]);
      a.place(cx, cz, DIR_ANGLE[b.dir]);
      this.actors.set(b.id, a);
    }
    this.stage.fit(this.hud);
    this.idle = 0;
    this.syncConvoy(true);
    this.loading = true; // 시작하자마자 드러나는 물음표 버스는 소리 없이 바꾼다
    game.start();
    this.loading = false;
    for (const a of this.actors.values()) this.refreshBadge(a);
    this.refreshBay();
  }

  /** 장애물: 화단(치울 수 없음)과 공사 중인 칸(버스가 정해진 수만큼 떠나면 치워짐) */
  buildObstacles() {
    const g = this.game, L = this.L;
    for (const sp of g.spaces) {
      const kind = g.obstacleAt(sp.id);
      if (!kind) continue;
      const [cx, cz] = L.spaceCenter(sp);
      const obj = kind === 'wall' ? makePlanter(sp.len) : makeWorkZone(sp.len);
      obj.position.set(cx, 0, cz);
      obj.rotation.y = THREE.MathUtils.degToRad(sp.angle);
      this.fxGroup.add(obj);
      const o = { kind, obj, anchor: { x: cx, z: cz } };
      this.obstacles.set(sp.id, o);
      if (kind === 'work') this.setLabel(o.anchor, String(g.workLeft(sp.id)), 'work', ICON.cone);
    }
  }

  /** 주차된 버스의 장치 꼬리표: 얼음(남은 수) · 자물쇠 · 물음표 · 열쇠 */
  refreshBadge(a) {
    const g = this.game, b = a.bus;
    if (b.state !== 'parked') return;
    const ice = g.iceLeft(b);
    if (ice > 0) this.setLabel(a, String(ice), 'ice', ICON.ice);
    else if (b.lock && !g.keyUsed(b.lock)) this.setLabel(a, '', 'lock', ICON.lock, keyColor(b.lock));
    else if (b.mystery && !b.revealed) this.setLabel(a, '?', 'q');
    else if (b.key) this.setLabel(a, '', 'key', ICON.key, keyColor(b.key));
    else this.removeLabel(a);
  }

  resize() {
    this.stage.fit(this.hud);
  }

  // ───────────── 좌표 ─────────────

  queuePos(i, head) {
    const row = Math.floor(i / G.lanes) - Math.floor(head / G.lanes);
    const lane = i % G.lanes;
    const s = 0.4 + Math.max(0, row) * G.rowGap;
    this.qPath.at(s, _s);
    const off = (lane - (G.lanes - 1) / 2) * G.laneGap;
    return { x: _s.x - _s.tz * off, z: _s.z + _s.tx * off, rot: Math.atan2(-_s.tx, -_s.tz) };
  }

  // 터미널(슬롯·하차장·들어오는 길)의 z는 config의 G 값에 L.T를 더한 것이다
  dockZ(actor) { return G.dockFrontZ + this.L.T + actor.len / 2; }
  bayZ(actor) { return G.bayFrontZ + this.L.T - actor.len / 2; }
  /** 들어오는 길에서 k번째(1부터)로 기다리는 자리 */
  waitZ(k, len) { return G.platformZ + this.L.T - 0.5 - (k - 1) * 3.3 - len / 2; }

  /** 주차 칸 → 슬롯: 화살표 방향으로 곧장 나와 둘레 길에 오르고, 길을 따라 위쪽 슬롯으로 들어간다 */
  pathToSlot(a, slot) {
    const L = this.L, ring = L.ring;
    const [dx, dz] = DIR_VEC[a.bus.dir];
    const sx = L.padX(slot), dock = this.dockZ(a);
    const q = ring.hit(a.x, a.z, dx, dz);
    // 곧장 위로 나왔는데 슬롯이 거의 정면이면, 직각으로 두 번 꺾지 않고 S자로 비켜 들어간다
    if (q.side === 'T' && Math.abs(dx) < 1e-6 && Math.abs(q.x - sx) < 1.2) {
      const z0 = ring.zt + 0.8, z1 = ring.zt - 0.8;
      return new Path([[a.x, a.z], [a.x, z0], ...sCurve([a.x, z0], [sx, z1]), [sx, dock]]);
    }
    const r = ring.best(q.s, ring.sOf(sx, ring.zt, 'T'), (h) => turnPenalty(dx, dz, h[0], h[1]));
    return new Path(fillet([[a.x, a.z], [q.x, q.z], ...r.pts, [sx, dock]], 0.62));
  }

  /**
   * 하차장 → 주차 칸: 길을 따라 그 칸의 줄 입구까지 간 뒤 줄을 따라 들어간다.
   * via 'front'면 화살표 쪽 입구를 살짝 지나쳐 섰다가 후진으로 들어간다. → [{ path, reverse }]
   */
  parkLegs(a, space, via) {
    const L = this.L, ring = L.ring;
    const [cx, cz] = L.spaceCenter(space);
    const [dx, dz] = DIR_VEC[a.bus.dir];
    const reverse = via === 'front';
    const q = ring.hit(cx, cz, reverse ? dx : -dx, reverse ? dz : -dz); // 줄 입구
    const r = ring.best(ring.sOf(G.bayX, ring.zt, 'T'), q.s, null, (h) => turnPenalty(h[0], h[1], dx, dz));
    const head = [[a.x, a.z], [G.bayX, ring.zt], ...r.pts];
    if (!reverse) return [{ path: new Path(fillet([...head, [cx, cz]], 0.62)), reverse: false }];
    const R0 = 0.86;
    const pass = [q.x + r.arrive[0] * R0, q.z + r.arrive[1] * R0];
    return [
      { path: new Path(fillet([...head, pass], 0.62)), reverse: false },
      { path: new Path(fillet([pass, [q.x, q.z], [cx, cz]], R0)), reverse: true },
    ];
  }

  /** 들어올 버스들을 길 위에 줄 세운다 (앞의 3대까지 보인다) */
  syncConvoy(instant = false) {
    const g = this.game;
    const x = G.bayX;
    g.upcoming().slice(0, 3).forEach((b, i) => {
      let a = this.actors.get(b.id);
      const z = this.waitZ(i + 1, busLength(b.len));
      if (!a) {
        a = new BusActor(this, b);
        this.actors.set(b.id, a);
        if (instant) a.place(x, z, DIR_ANGLE.D);
        else {
          const far = this.L.T - 40;
          a.place(x, far, DIR_ANGLE.D);
          a.run([{ path: new Path([[x, far], [x, z]]), dur: 1.1, ease: ease.outCubic }]);
        }
      } else if (Math.abs(a.z - z) > 0.05) {
        a.run([{ path: new Path([[x, a.z], [x, z]]), dur: 0.55, ease: ease.inOut }]);
      }
    });
  }

  // ───────────── 로직 사건 → 연출 ─────────────

  onEvent(e) {
    const g = this.game;
    const L = this.L;
    switch (e.type) {
      case 'exit': {
        // 화살표 방향으로 주차장을 빠져나와, 둘레 길을 따라 위쪽 슬롯까지 이어서 달린다
        const a = this.actors.get(e.id);
        const path = this.pathToSlot(a, e.slot);
        this.removeLabel(a); // 열쇠 꼬리표 등
        a.pop = 1;
        this.ui.sfx('go');
        a.run([
          { path, dur: Math.min(2.4, Math.max(0.45, path.length / 15)), ease: trapezoid(0.14, 0.2) },
          { call: () => { a.pop = 1; this.ui.sfx('dock'); g.busDocked(e.id); this.setLabel(a, `0/${a.bus.cap}`, 'seat'); } },
        ]);
        this.clearHint();
        this.refreshBay();
        this.refreshHud();
        break;
      }
      case 'board': {
        const a = this.actors.get(e.id);
        const p = this.qPeople[e.passenger];
        this.qPeople[e.passenger] = null;
        const doorX = a.x + (Math.random() - 0.5) * 0.3;
        const doorZ = G.dockFrontZ + L.T - 0.34;
        const seatIdx = e.seated;
        const onIn = () => {
          a.visualSeated++;
          a.pop = 1;
          this.setLabel(a, `${a.visualSeated}/${a.bus.cap}`, 'seat');
          this.ui.sfx('board', seatIdx / a.bus.cap);
          if (a.visualSeated >= a.bus.cap) this.depart(a);
        };
        if (p) {
          p.face = null;
          this.crowd.walk(p, doorX, doorZ, 7, () => {
            const x0 = p.x, z0 = p.z, x1 = a.x, z1 = a.z - a.len * 0.2;
            this.tween(0.15, (t) => {
              p.x = x0 + (x1 - x0) * t; p.z = z0 + (z1 - z0) * t;
              p.lift = Math.sin(t * Math.PI) * 0.4 + t * 0.35;
              p.scale = 1 - t * 0.72;
            }, () => { this.crowd.remove(p); onIn(); });
          });
        } else onIn();
        this.retargetQueue();
        this.refreshHud();
        break;
      }
      case 'arrive': {
        const b = g.buses[e.id];
        let a = this.actors.get(b.id);
        if (!a) {
          a = new BusActor(this, b);
          this.actors.set(b.id, a);
          a.place(G.bayX, L.T - 40, DIR_ANGLE.D);
        }
        this.removeLabel(a);
        const path = new Path([[G.bayX, a.z], [G.bayX, this.bayZ(a)]]);
        a.run([
          { path, dur: Math.min(1.0, Math.max(0.45, path.length / 9)), ease: ease.outCubic },
          { call: () => { a.pop = 1; this.ui.sfx('arrive'); this.alight(a); } },
        ]);
        this.syncConvoy();
        this.refreshHud();
        break;
      }
      case 'bayReady':
        this.refreshBay(true);
        break;
      case 'park': {
        // 하차장에서 길을 따라 그 칸의 줄 입구까지 간 뒤, 줄을 따라 들어간다
        const a = this.actors.get(e.id);
        const legs = this.parkLegs(a, g.spaces[e.space], e.via);
        let cleared = false;
        const clearBay = () => { if (!cleared) { cleared = true; g.bayCleared(e.id); } };
        const steps = [];
        for (const leg of legs) {
          if (leg.reverse) {
            steps.push({ wait: 0.12 });
            steps.push({ call: () => this.ui.sfx('reverse') });
            steps.push({ path: leg.path, reverse: true, dur: Math.max(0.55, leg.path.length / 6), ease: ease.inOut });
          } else {
            const len = leg.path.length;
            steps.push({
              path: leg.path, dur: Math.min(3, Math.max(0.5, len / 13)), ease: trapezoid(0.12, 0.22),
              onMove: (t) => { if (t * len > 2.4) clearBay(); }, // 하차장을 벗어나면 다음 버스가 들어올 수 있다
            });
          }
        }
        steps.push({ call: () => { clearBay(); a.pop = 1; this.ui.sfx('park'); g.parked(e.id); } });
        a.pop = 1;
        this.ui.sfx('go');
        this.removeLabel(a);
        a.run(steps);
        this.clearHint();
        this.refreshBay();
        break;
      }
      case 'parked': {
        const a = this.actors.get(e.id);
        if (a) this.refreshBadge(a);
        this.refreshBay();
        this.refreshHud();
        break;
      }
      // ── 장치 ──
      case 'departed':
        // 떠난 버스 수가 늘었다 → 얼음과 공사의 남은 수를 고쳐 적는다
        for (const a of this.actors.values()) if (a.bus.ice && a.bus.state === 'parked') this.refreshBadge(a);
        for (const [sid, o] of this.obstacles) {
          if (o.kind === 'work' && g.obstacleAt(sid) === 'work') this.setLabel(o.anchor, String(g.workLeft(sid)), 'work', ICON.cone);
        }
        break;
      case 'thaw': {
        const a = this.actors.get(e.id);
        if (a) { a.dropDecor('ice'); a.pop = 1; this.refreshBadge(a); }
        this.ui.sfx('thaw');
        break;
      }
      case 'frozen': {
        const a = this.actors.get(e.id);
        if (a) a.shake = 0.3;
        this.ui.sfx('deny');
        this.ui.toast(`꽁꽁 얼었어요. 버스 ${e.left}대가 더 떠나야 녹아요`);
        break;
      }
      case 'locked': {
        const a = this.actors.get(e.id);
        if (a) a.shake = 0.3;
        const kb = g.buses[e.key];
        const k = this.actors.get(e.key);
        if (k && kb && kb.state === 'parked') k.hop = 1;
        this.ui.sfx('deny');
        this.ui.toast(kb && kb.state === 'parked' ? '열쇠 버스를 먼저 내보내세요' : '열쇠 버스가 들어오면 세웠다가 내보내세요');
        break;
      }
      case 'unlock': {
        let any = false;
        for (const id of e.ids) {
          const a = this.actors.get(id);
          if (!a) continue;
          a.dropDecor('chain');
          a.pop = 1;
          this.refreshBadge(a);
          any = true;
        }
        if (any) { this.ui.sfx('unlock'); this.ui.toast('자물쇠가 풀렸어요!'); }
        break;
      }
      case 'reveal': {
        const a = this.actors.get(e.id);
        if (!a) break;
        a.setModel(a.bus.color);
        this.refreshBadge(a);
        if (!this.loading) { a.pop = 1; a.hop = 0.7; this.ui.sfx('reveal'); }
        break;
      }
      case 'workDone': {
        const o = this.obstacles.get(e.space);
        if (o) {
          this.obstacles.delete(e.space);
          this.removeLabel(o.anchor);
          this.tween(0.3, (t) => { o.obj.scale.setScalar(Math.max(0.001, 1 - ease.inOut(t))); }, () => { this.fxGroup.remove(o.obj); });
        }
        this.ui.sfx('unlock');
        this.ui.toast('공사가 끝났어요. 칸이 열렸어요!');
        this.refreshBay();
        break;
      }
      case 'bump': {
        const a = this.actors.get(e.id);
        const blocker = this.actors.get(e.blocker);
        const [dx, dz] = DIR_VEC[a.bus.dir];
        const d = Math.max(0.08, Math.min(e.dist, 6) - 0.02);
        const x0 = a.x, z0 = a.z;
        a.run([
          { dur: 0.08 + 0.05 * d, tween: (t) => { const k = t * t; a.x = x0 + dx * d * k; a.z = z0 + dz * d * k; } },
          { call: () => { a.flash = 0.6; if (blocker) { blocker.shake = 0.3; blocker.flash = 1; } this.ui.sfx('bump'); } },
          { dur: 0.22, tween: (t) => { const k = 1 - ease.out(t); a.x = x0 + dx * d * k; a.z = z0 + dz * d * k; } },
        ]);
        break;
      }
      case 'noSlot': {
        const a = this.actors.get(e.id);
        a.shake = 0.3;
        this.ui.slotsFull();
        this.ui.sfx('deny');
        this.ui.toast(g.extraSlots > 0 ? '빈 슬롯이 없어요. + 슬롯을 열 수 있어요' : '빈 슬롯이 없어요');
        break;
      }
      case 'parkFirst': {
        const a = this.actors.get(e.id);
        if (a) a.shake = 0.25;
        const bay = this.actors.get(e.bay);
        if (bay && g.buses[e.bay].state === 'bay') { bay.hop = 1; this.ui.toast('들어온 버스를 먼저 세워 주세요'); this.pulseHighlights(); }
        this.ui.sfx('deny');
        break;
      }
      case 'parkDenied': {
        const blocker = this.actors.get(e.blocker);
        if (blocker) { blocker.shake = 0.3; blocker.flash = 1; }
        const h = this.highlights[e.space];
        if (h) h.deny = 0.5;
        this.ui.sfx('deny');
        this.ui.toast(e.reason === 'wall' ? '화단을 보고 서면 나갈 수 없어요' : e.reason === 'deadlock' ? '마주 보고 서면 둘 다 못 나가요' : e.reason === 'path' ? '들어갈 길이 막혀 있어요' : '이 버스가 설 수 없는 칸이에요');
        break;
      }
      case 'slotUnlocked':
        this.stage.buildPads(g);
        this.ui.sfx('unlock');
        this.ui.toast(e.revived ? '슬롯을 열었어요. 이어서 하세요!' : '슬롯이 하나 열렸어요');
        this.refreshHud();
        break;
      case 'win':
        this.after(0.3, () => { this.burstConfetti(); this.ui.sfx('win'); });
        this.after(0.95, () => this.ui.win());
        break;
      case 'lose': {
        const bay = g.bayBus();
        const a = bay ? this.actors.get(bay.id) : null;
        if (e.reason === 'parking' && a) { a.shake = 0.9; a.flash = 1; this.ui.sfx('honk'); this.after(0.35, () => this.ui.sfx('honk')); }
        else { if (e.reason === 'slots') this.ui.slotsFull(); this.ui.sfx('fail'); }
        this.after(1.0, () => this.ui.lose(e.reason, e.canRevive));
        break;
      }
      default:
        break;
    }
  }

  /** 도착한 버스에서 손님이 내려 걸어 나간다 */
  alight(a) {
    const n = a.bus.cap;
    const side = G.bayX + 0.72;
    const laneX = G.bayX + 0.95;
    for (let k = 0; k < n; k++) {
      this.after(0.05 + k * 0.055, () => {
        const z = a.z + ((k % 4) - 1.5) * 0.42;
        const p = this.crowd.add(a.bus.color, a.x + 0.2, z, Math.PI / 2);
        if (!p) return;
        p.scale = 0.2;
        this.tween(0.13, (t) => { p.scale = 0.2 + 0.8 * ease.outBack(t); p.x = a.x + 0.2 + (side - a.x - 0.2) * t; }, () => {
          const tx = laneX + (Math.random() - 0.5) * 0.3;
          this.crowd.walk(p, tx, G.platformZ + this.L.T - 0.7 - Math.random() * 1.2, 4.2, () => {
            this.crowd.walk(p, tx, this.L.T - 26 - Math.random() * 3, 4.6, () => this.crowd.remove(p));
          });
        });
        if (k % 2 === 0) this.ui.sfx('pop', k / n);
      });
    }
    this.after(0.05 + n * 0.055 + 0.2, () => { if (!a.gone) this.game.arrivalReady(a.bus.id); });
  }

  /** 다 찬 버스가 떠난다: 뒤로 빠져 오른쪽을 본 다음 달려 나간다 */
  depart(a) {
    const g = this.game;
    const id = a.bus.id;
    const sx = a.x, dz = a.z;
    this.setLabel(a, '출발!', 'go');
    this.ui.sfx('full');
    a.hop = 1;
    g.departStarted(id);
    const road = this.L.ring.zt;
    const back = new Path(fillet([[sx, dz], [sx, road], [sx - 1.45, road]], 0.98));
    const out = new Path([[sx - 1.45, road], [this.stage.rightEdgeX() + 3.5, road]]);
    a.run([
      { wait: 0.26 },
      { call: () => this.removeLabel(a) },
      { path: back, reverse: true, dur: 0.44, ease: ease.inOut },
      { call: () => { g.slotCleared(id); this.ui.sfx('leave'); this.refreshHud(); } },
      { path: out, dur: 0.8, ease: ease.in },
      { call: () => { a.dispose(); this.actors.delete(id); } },
    ]);
    this.refreshHud();
  }

  retargetQueue() {
    const g = this.game;
    const shift = Math.floor(g.qHead / G.lanes);
    if (shift === this.qShift) return;
    this.qShift = shift;
    for (let i = g.qHead; i < this.qPeople.length; i++) {
      const p = this.qPeople[i];
      if (!p) continue;
      const pos = this.queuePos(i, g.qHead);
      this.crowd.walk(p, pos.x, pos.z, 3.1);
      p.face = pos.rot;
    }
  }

  // ───────────── 주차 칸 표시 ─────────────

  buildHighlights() {
    const g = this.game, L = this.L;
    this.highlights = [];
    const basic = (color, opacity = 1) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
    for (const sp of g.spaces) {
      const [cx, cz] = L.spaceCenter(sp);
      const turn = THREE.MathUtils.degToRad(sp.angle);
      const grp = new THREE.Group();
      grp.position.set(cx, 0, cz);
      const fill = new THREE.Mesh(flatRoundedRect(sp.len - 0.1, 0.9, 0.15), basic(0xffffff, 0.5));
      fill.position.y = 0.03;
      fill.rotation.y = turn;
      const rim = new THREE.Mesh(flatRoundedOutline(sp.len - 0.04, 0.96, 0.18, 0.075), basic(0xffffff, 0.95));
      rim.position.y = 0.034;
      rim.rotation.y = turn;
      const al = sp.len === 2 ? 0.95 : 1.55;
      const arrowEdge = new THREE.Mesh(flatArrow(al, 0.44, 0.04), basic(0x1f2440, 0.55));
      arrowEdge.position.y = 0.037;
      const arrow = new THREE.Mesh(flatArrow(al, 0.44), basic(0xffffff, 1));
      arrow.position.y = 0.04;
      const bar = new THREE.Mesh(flatRoundedRect(0.17, 0.66, 0.07), basic(0xe0202a, 1));
      bar.position.y = 0.043;
      const cross = new THREE.Mesh(flatCross(0.5, 0.12), basic(0xe0202a, 0.85));
      cross.position.y = 0.036;
      // 같은 자리에 겹쳐 그리므로 순서를 못박아 둔다 (흰 화살표가 테두리 위에 오도록)
      [fill, rim, cross, arrowEdge, arrow, bar].forEach((m, i) => { m.renderOrder = 2 + i; });
      grp.add(fill, rim, arrowEdge, arrow, bar, cross);
      grp.visible = false;
      this.fxGroup.add(grp);
      this.highlights.push({ grp, fill, rim, arrow, arrowEdge, bar, cross, mode: 'off', deny: 0, boost: 0, len: sp.len, al, x: cx });
    }
    // 힌트 고리
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.52, 0.7, 48), new THREE.MeshBasicMaterial({ color: 0xffe14a, transparent: true, opacity: 0.95, depthWrite: false, depthTest: false }));
    ring.rotation.x = -Math.PI / 2;
    ring.visible = false;
    ring.renderOrder = 5;
    this.fxGroup.add(ring);
    this.hintRing = ring;
  }

  /** 도착해 기다리는 버스에 맞춰, 설 수 있는 칸(빛남)과 막힌 칸(X)을 표시 */
  refreshBay(justArrived = false) {
    const g = this.game;
    if (!g) return;
    const bay = g.bayBus();
    const waiting = bay && bay.state === 'bay' ? bay : null;
    let eligible = 0;
    for (const sp of g.spaces) {
      const h = this.highlights[sp.id];
      if (!waiting) { h.mode = 'off'; h.grp.visible = false; continue; }
      const info = g.entryInfo(waiting, sp);
      const ok = info.ok;
      const blockedSpace = !ok && (info.reason === 'path' || info.reason === 'deadlock' || info.reason === 'wall');
      h.mode = ok ? 'ok' : blockedSpace ? 'blocked' : 'off';
      h.grp.visible = ok || blockedSpace;
      for (const m of [h.fill, h.rim, h.arrow, h.arrowEdge]) m.visible = ok;
      h.cross.visible = blockedSpace;
      h.bar.visible = false;
      if (!ok) continue;
      eligible++;
      const col = PALETTE[waiting.color];
      h.fill.material.color.set(col);
      h.rim.material.color.set(col);
      const ang = DIR_ANGLE[waiting.dir];
      h.arrow.rotation.y = ang;
      h.arrowEdge.rotation.y = ang;
      if (info.exitBlocker >= 0) {
        // 세울 수는 있지만, 지금은 화살표 앞이 막혀 있다
        const [dx, dz] = DIR_VEC[waiting.dir];
        const half = h.al / 2 + 0.12;
        h.bar.visible = true;
        h.bar.position.set(dx * half, 0.043, dz * half);
        h.bar.rotation.y = ang;
      }
    }
    const a = waiting ? this.actors.get(waiting.id) : null;
    if (a) {
      if (eligible === 0) {
        this.setLabel(a, '자리 없음!', 'alert');
        if (justArrived) { a.shake = 0.5; this.ui.sfx('honk'); this.ui.toast('설 자리가 없어요! 길을 터 주세요'); }
      } else this.setLabel(a, '어디에 세울까요?', 'ask', waiting.key ? ICON.key : '');
    }
    this.bayStuck = !!waiting && eligible === 0;
    this.refreshHud();
  }

  pulseHighlights() {
    for (const h of this.highlights) if (h.mode === 'ok') h.boost = 0.6;
  }

  // ───────────── HUD 데이터 ─────────────

  refreshHud() {
    const g = this.game;
    if (!g) return;
    const up = g.upcoming();
    const bay = g.bayBus();
    this.ui.progress(g.remainingPassengers(), g.queue.length, up.length + (bay && bay.state !== 'parking' ? 1 : 0));
    this.ui.slots(g.extraSlots);
    // 다음에 들어올 버스에 꼬리표를 단다
    if (up.length) {
      const a = this.actors.get(up[0].id);
      if (a) this.setLabel(a, '다음', 'next', up[0].key ? ICON.key : '');
    }
  }

  /**
   * 꼬리표를 단다. actor는 버스이거나 { x, z } 자리(공사 중인 칸)다.
   * icon = 글자 앞에 넣을 작은 그림(ICON), color = 바탕색(없으면 버스 색)
   */
  setLabel(actor, text, kind, icon = '', color = null) {
    let el = this.labels.get(actor);
    if (!el) {
      el = document.createElement('div');
      this.labelLayer.appendChild(el);
      this.labels.set(actor, el);
    }
    // 글자와 그림은 모두 코드에 적힌 것만 쓴다 (바깥에서 온 문자열을 넣지 않는다)
    const html = icon + (text ? `<span>${text}</span>` : '');
    if (el._html !== html) { el.innerHTML = html; el._html = html; }
    el.className = 'tag tag-' + kind;
    el._badge = BADGES.has(kind);
    const c = color ?? (actor.bus ? PALETTE[actor.bus.color] : 0xffffff);
    el.style.setProperty('--c', '#' + new THREE.Color(c).getHexString());
  }

  removeLabel(actor) {
    const el = this.labels.get(actor);
    if (el) { el.remove(); this.labels.delete(actor); }
  }

  // ───────────── 입력 ─────────────

  tapAt(clientX, clientY) {
    const g = this.game;
    if (!g || g.status !== 'playing') return;
    const hit = this.stage.pick(clientX, clientY);
    const L = this.L;
    this.idle = 0;
    // 점이 들어 있는 칸을 찾는다 (칸은 임의 각도의 사각형). 겹치면 가운데에 더 가까운 쪽
    const pickSpace = (pt, pad, want) => {
      if (!pt) return -1;
      const [px, py] = L.toLot(pt[0], pt[1]);
      let best = -1, bestD = Infinity;
      for (const sp of g.spaces) {
        if (!want(sp)) continue;
        const dx = px - sp.x, dy = py - sp.y;
        const along = Math.abs(dx * sp.ux + dy * sp.uy), side = Math.abs(-dx * sp.uy + dy * sp.ux);
        if (along > sp.len / 2 + pad || side > 0.5 + pad) continue;
        const d = Math.max(along / (sp.len / 2), side / 0.5);
        if (d < bestD) { bestD = d; best = sp.id; }
      }
      return best;
    };
    const parkedAt = (sp) => { const b = g.buses[g.spaceBus[sp.id]]; return !!b && b.state === 'parked'; }; // 장애물이 놓인 칸은 버스가 아니다
    // 주차된 버스 (지붕 높이에서 판정)
    const busSpace = pickSpace(hit.at(0.5), 0.07, parkedAt);
    if (busSpace >= 0) { this.tapBus(g.spaceBus[busSpace]); return; }
    const p = hit.at(0);
    if (!p) return;
    // 빈 칸
    const empty = pickSpace(p, 0.05, (sp) => g.spaceBus[sp.id] < 0);
    if (empty >= 0) {
      const bay = g.bayBus();
      if (bay && bay.state === 'bay') g.tapSpace(empty);
      return;
    }
    // 장애물을 누르면 왜 못 쓰는지 알려 준다
    const obs = pickSpace(p, 0.05, (sp) => !!g.obstacleAt(sp.id));
    if (obs >= 0) {
      const o = this.obstacles.get(obs);
      if (o) this.tween(0.25, (t) => { o.obj.scale.setScalar(1 + Math.sin(t * Math.PI) * 0.08); });
      this.ui.sfx('deny');
      this.ui.toast(g.obstacleAt(obs) === 'wall' ? '화단은 치울 수 없어요' : `공사 중! 버스 ${g.workLeft(obs)}대가 더 떠나면 열려요`);
      return;
    }
    // + 슬롯
    const open = g.slots.length;
    const tz = p[1] - L.T;
    if (g.extraSlots > 0 && Math.abs(p[0] - L.padX(open)) < 0.62 && tz > G.slotZ1 - 0.3 && tz < G.slotZ0 + 0.3) {
      this.unlockSlot();
      return;
    }
    // 기다리는 버스를 누르면 설 수 있는 칸을 다시 알려 준다
    const bay = g.bayBus();
    if (bay && bay.state === 'bay') {
      const a = this.actors.get(bay.id);
      if (a && Math.abs(p[0] - a.x) < 0.9 && Math.abs(p[1] - a.z) < 2) { a.hop = 1; this.pulseHighlights(); }
    }
  }

  tapBus(id) {
    const a = this.actors.get(id);
    if (!a || a.busy()) return;
    this.game.tapBus(id);
  }

  unlockSlot() {
    const g = this.game;
    if (!g || g.status !== 'playing') return false;
    const ok = g.unlockSlot();
    if (ok) g.checkEnd();
    return ok;
  }

  /** 실패한 판을 슬롯 하나를 열어 이어 간다 */
  revive() {
    return !!this.game && this.game.revive();
  }

  // ───────────── 힌트 ─────────────

  /**
   * 다음에 둘 만한 수를 찾아 고리로 표시한다.
   * → 'ok' 표시함 / 'busy' 버스가 움직이는 중 / 'dead' 여기서는 더 풀 수 없음 / 'unknown' 시간 안에 못 찾음
   */
  showHint() {
    const g = this.game;
    if (!g || g.status !== 'playing' || g.hasTransient() || g.boardingBus()) return 'busy';
    const r = solve(g, { maxNodes: 12000 });
    if (!r.solved) return r.limit ? 'unknown' : 'dead';
    if (!r.path.length) return 'busy';
    this.hintMove = r.path[0];
    this.hintT = 0;
    return 'ok';
  }

  clearHint() {
    this.hintMove = null;
    if (this.hintRing) this.hintRing.visible = false;
  }

  // ───────────── 시간 ─────────────

  tween(dur, fn, done) {
    this.tweens.push({ t: 0, dur, fn, done });
  }

  after(delay, fn) {
    this.timers.push({ t: delay, fn });
  }

  update(dt) {
    this.time += dt;
    const time = this.time;
    const g = this.game;
    if (!g) return;

    for (let i = 0; i < this.timers.length; i++) {
      const tm = this.timers[i];
      tm.t -= dt;
      if (tm.t <= 0) { this.timers.splice(i--, 1); tm.fn(); }
    }
    for (let i = 0; i < this.tweens.length; i++) {
      const tw = this.tweens[i];
      tw.t += dt;
      const t = Math.min(1, tw.t / tw.dur);
      tw.fn(t);
      if (t >= 1) { this.tweens.splice(i--, 1); if (tw.done) tw.done(); }
    }

    g.tick(dt);
    for (const a of this.actors.values()) a.update(dt, time);
    this.crowd.update(dt, time);

    // 주차 칸 표시 깜빡임
    const pulse = 0.5 + 0.5 * Math.sin(time * 5.2);
    for (const h of this.highlights) {
      if (h.mode === 'ok') {
        if (h.boost > 0) h.boost = Math.max(0, h.boost - dt);
        h.fill.material.opacity = 0.42 + 0.26 * pulse + (h.boost > 0 ? 0.28 : 0);
      }
      if (h.deny > 0) {
        h.deny = Math.max(0, h.deny - dt);
        h.grp.position.x = h.x + Math.sin(time * 60) * 0.05 * Math.min(1, h.deny * 4);
      }
    }

    // 설 자리가 없어 기다리는 버스는 가끔 경적을 울린다
    if (this.bayStuck && g.status === 'playing') {
      this._honk += dt;
      if (this._honk > 3.2) {
        this._honk = 0;
        const bay = g.bayBus();
        const a = bay && this.actors.get(bay.id);
        if (a) { a.shake = 0.4; this.ui.sfx('honk'); }
      }
    } else this._honk = 0;

    // 승패 확인 (움직임이 모두 멎었을 때 로직이 판정한다)
    this._endCheck += dt;
    if (this._endCheck > 0.35) { this._endCheck = 0; g.checkEnd(); }

    // 힌트
    this.idle += dt;
    if (this.autoHint && !this.hintMove && this.idle > 2.6 && g.status === 'playing') {
      if (this.showHint() === 'ok') this.idle = 0; else this.idle = 1.6;
    }
    this.updateHint(dt);
    this.updateLabels();
    if (this.confetti) this.updateConfetti(dt);
  }

  updateHint(dt) {
    const ring = this.hintRing;
    if (!ring) return;
    const m = this.hintMove;
    if (!m) { ring.visible = false; return; }
    const g = this.game;
    let x, z, y = 0.05;
    if (m.t === 'bus') {
      const a = this.actors.get(m.id);
      if (!a || g.buses[m.id].state !== 'parked') { this.clearHint(); return; }
      x = a.x; z = a.z; y = 0.86;
    } else {
      const bay = g.bayBus();
      if (!bay || bay.state !== 'bay') { this.clearHint(); return; }
      [x, z] = this.L.spaceCenter(g.spaces[m.id]);
    }
    this.hintT += dt;
    const k = (this.hintT * 1.3) % 1;
    ring.visible = true;
    ring.position.set(x, y, z);
    ring.scale.setScalar(0.75 + k * 0.8);
    ring.material.opacity = 1 - k;
  }

  updateLabels() {
    const p = {};
    const w = this.stage.view.w;
    // 장치 꼬리표는 버스에 붙여 그리고, 화면이 넓게 잡힌(버스가 작은) 레벨에서는 함께 작아진다
    const bs = Math.max(0.62, Math.min(1, this.stage.view.k / 42)).toFixed(3);
    for (const [actor, el] of this.labels) {
      if (el._badge) {
        const off = actor.badgeOffset ?? [0, 0];
        this.stage.toScreen(actor.x + off[0], 0.85, actor.z + off[1], p);
        el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -50%) scale(${bs})`;
        continue;
      }
      this.stage.toScreen(actor.x, 1.0, actor.z - 0.2, p);
      // 화면 밖으로 잘리지 않게 하고, 말풍선 꼬리는 버스를 계속 가리키게 한다
      const half = el.offsetWidth / 2 + 6;
      const x = Math.max(half, Math.min(w - half, p.x));
      el.style.setProperty('--tx', (p.x - x).toFixed(1) + 'px');
      el.style.transform = `translate(${x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -100%)`;
    }
  }

  // ───────────── 축하 ─────────────

  burstConfetti() {
    if (REDUCED) return;
    const n = 160;
    const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.2, 0.12), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), n);
    mesh.frustumCulled = false;
    const keys = Object.keys(PALETTE);
    const parts = [];
    const c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const ang = Math.random() * Math.PI * 2, sp = 2 + Math.random() * 5.5;
      parts.push({ x: (Math.random() - 0.5) * 2, y: 0.6, z: (Math.random() - 0.5) * 2, vx: Math.cos(ang) * sp, vy: 7 + Math.random() * 7, vz: Math.sin(ang) * sp, r: Math.random() * 6, vr: 4 + Math.random() * 9 });
      mesh.setColorAt(i, c.set(PALETTE[keys[i % keys.length]]));
    }
    this.stage.scene.add(mesh);
    this.confetti = { mesh, parts, t: 0 };
  }

  updateConfetti(dt) {
    const cf = this.confetti;
    cf.t += dt;
    const o = new THREE.Object3D();
    cf.parts.forEach((p, i) => {
      p.vy -= 13 * dt;
      p.vx *= 1 - 0.8 * dt; p.vz *= 1 - 0.8 * dt;
      p.x += p.vx * dt; p.y = Math.max(0.03, p.y + p.vy * dt); p.z += p.vz * dt;
      p.r += p.vr * dt;
      o.position.set(p.x, p.y, p.z);
      o.rotation.set(p.r, p.r * 0.7, p.r * 0.4);
      o.updateMatrix();
      cf.mesh.setMatrixAt(i, o.matrix);
    });
    cf.mesh.instanceMatrix.needsUpdate = true;
    if (cf.t > 4) { this.stage.scene.remove(cf.mesh); cf.mesh.geometry.dispose(); cf.mesh.material.dispose(); this.confetti = null; }
  }

  render() {
    this.stage.render();
  }
}
