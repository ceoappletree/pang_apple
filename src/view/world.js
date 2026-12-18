// 게임 화면: 규칙 로직(Game)의 사건을 받아 버스·승객을 움직이고, 탭을 로직에 전달한다
import * as THREE from 'three';
import { Game, DIR_VEC } from '../logic.js';
import { solve } from '../solver.js';
import { PALETTE, G, busLength, DIR_ANGLE } from './config.js';
import { fillet, Path, ease } from './paths.js';
import { makeBus, flatRoundedRect, flatRoundedOutline, flatArrow, flatCross } from './models.js';
import { Crowd } from './crowd.js';
import { Stage, disposeGroup } from './stage.js';

const _s = {};
const RED = new THREE.Color(0xff2a2a);
const REDUCED = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

class BusActor {
  constructor(world, bus, panel) {
    this.world = world;
    this.bus = bus;
    this.obj = makeBus(bus.color, bus.len);
    this.inner = this.obj.userData.inner;
    this.len = this.obj.userData.length;
    this.x = 0; this.z = 0; this.angle = 0;
    this.steps = [];
    this.stepT = 0;
    this.visualSeated = 0;
    this.pop = 0;      // 통통 튀는 연출 (1 → 0)
    this.shake = 0;    // 좌우로 떠는 연출 (초)
    this.flash = 0;    // 빨갛게 번쩍 (1 → 0)
    this.hop = 0;      // 제자리 점프 (1 → 0)
    this.gone = false;
    this.panel = null;
    this.setPanel(panel);
  }

  /** 'top' 터미널 화면 / 'bot' 주차장 화면 */
  setPanel(panel) {
    if (this.panel === panel) return;
    this.panel = panel;
    this.world.stage[panel].actors.add(this.obj);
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
    this.stage.bot.scene.add(this.fxGroup);
    this.crowd = new Crowd(this.stage.top.scene);
    this.actors = new Map();
    this.tweens = [];
    this.timers = [];
    this.labels = new Map();
    this.time = 0;
    this.game = null;
    this.hudBottom = 100;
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
    this.highlights = [];
    this.hintRing = null;
    this.hintMove = null;
    this.bayStuck = false;
    if (this.confetti) { this.stage.bot.scene.remove(this.confetti.mesh); this.confetti = null; }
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
    this.qPath = Stage.queuePath(rows);
    this.stage.buildQueueTrack(this.qPath, rows);
    this.qShift = 0;
    this.qPeople = game.queue.map((color, i) => {
      const pos = this.queuePos(i, 0);
      const p = this.crowd.add(color, pos.x, pos.z, pos.rot);
      if (p) p.face = pos.rot;
      return p;
    });

    this.buildHighlights();
    for (const b of game.buses) {
      if (b.state !== 'parked') continue;
      const a = new BusActor(this, b, 'bot');
      const [cx, cz] = L.spaceCenter(game.spaces[b.space]);
      a.place(cx, cz, DIR_ANGLE[b.dir]);
      this.actors.set(b.id, a);
    }
    this.stage.fit(this.hudBottom);
    this.idle = 0;
    this.syncConvoy(true);
    game.start();
    this.refreshBay();
  }

  resize() {
    this.stage.fit(this.hudBottom);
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

  dockZ(actor) { return G.dockFrontZ + actor.len / 2; }
  bayZ(actor) { return G.bayFrontZ - actor.len / 2; }
  /** 들어오는 길에서 k번째(1부터)로 기다리는 자리 */
  waitZ(k, len) { return G.platformZ - 0.5 - (k - 1) * 3.3 - len / 2; }
  /** 위 화면 아래로 완전히 빠져나간 자리 */
  belowZ(actor) { return G.seamZ + actor.len / 2 + 1.5; }

  /** 들어올 버스들을 길 위에 줄 세운다 (앞의 3대까지 보인다) */
  syncConvoy(instant = false) {
    const g = this.game;
    const x = G.bayX;
    g.upcoming().slice(0, 3).forEach((b, i) => {
      let a = this.actors.get(b.id);
      const z = this.waitZ(i + 1, busLength(b.len));
      if (!a) {
        a = new BusActor(this, b, 'top');
        this.actors.set(b.id, a);
        if (instant) a.place(x, z, DIR_ANGLE.D);
        else {
          a.place(x, -40, DIR_ANGLE.D);
          a.run([{ path: new Path([[x, -40], [x, z]]), dur: 1.1, ease: ease.outCubic }]);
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
        // 주차장 화면 밖으로 달려 나간 뒤, 터미널 화면 아래에서 올라와 슬롯에 선다
        const a = this.actors.get(e.id);
        const [dx, dz] = DIR_VEC[a.bus.dir];
        const off = this.stage.offDistance(a.x, a.z, dx, dz, a.len);
        const out = new Path([[a.x, a.z], [a.x + dx * off, a.z + dz * off]]);
        const sx = L.padX(e.slot);
        const up = new Path([[sx, this.belowZ(a)], [sx, this.dockZ(a)]]);
        a.pop = 1;
        this.ui.sfx('go');
        a.run([
          { path: out, dur: Math.min(0.5, Math.max(0.2, off / 20)), ease: ease.in },
          { call: () => { a.setPanel('top'); a.place(sx, this.belowZ(a), DIR_ANGLE.U); } },
          { path: up, dur: 0.36, ease: ease.outCubic },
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
        const doorZ = G.dockFrontZ - 0.34;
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
          a = new BusActor(this, b, 'top');
          this.actors.set(b.id, a);
          a.place(G.bayX, -40, DIR_ANGLE.D);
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
        // 터미널 화면 아래로 빠져나간 뒤, 주차장 화면 가장자리에서 자기 줄을 따라 들어온다
        const a = this.actors.get(e.id);
        const [cx, cz] = L.spaceCenter(g.spaces[e.space]);
        const [dx, dz] = DIR_VEC[a.bus.dir];
        const reverse = e.via === 'front'; // 화살표 쪽에서 후진으로 / 아니면 뒤쪽에서 전진으로
        const sgn = reverse ? 1 : -1;
        const leave = new Path([[a.x, a.z], [a.x, this.belowZ(a)]]);
        const off = this.stage.offDistance(cx, cz, dx * sgn, dz * sgn, a.len);
        const sx = cx + dx * sgn * off, sz = cz + dz * sgn * off;
        const enter = new Path([[sx, sz], [cx, cz]]);
        a.pop = 1;
        this.ui.sfx('go');
        this.removeLabel(a);
        a.run([
          { path: leave, dur: 0.34, ease: ease.in },
          { call: () => {
            g.bayCleared(e.id);
            a.setPanel('bot');
            a.place(sx, sz, DIR_ANGLE[a.bus.dir]);
            if (reverse) this.ui.sfx('reverse');
          } },
          {
            path: enter, reverse,
            dur: reverse ? Math.max(0.6, off / 7.5) : Math.max(0.42, off / 13),
            ease: reverse ? ease.inOut : ease.outCubic,
          },
          { call: () => { a.pop = 1; this.ui.sfx('park'); g.parked(e.id); } },
        ]);
        this.clearHint();
        this.refreshBay();
        break;
      }
      case 'parked':
        this.refreshBay();
        this.refreshHud();
        break;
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
        this.ui.toast(e.reason === 'deadlock' ? '마주 보고 서면 둘 다 못 나가요' : e.reason === 'path' ? '들어갈 길이 막혀 있어요' : '이 버스가 설 수 없는 칸이에요');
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
        else { this.ui.slotsFull(); this.ui.sfx('fail'); }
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
          this.crowd.walk(p, tx, G.platformZ - 0.7 - Math.random() * 1.2, 4.2, () => {
            this.crowd.walk(p, tx, -26 - Math.random() * 3, 4.6, () => this.crowd.remove(p));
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
    const back = new Path(fillet([[sx, dz], [sx, G.roadZ], [sx - 1.45, G.roadZ]], 0.98));
    const out = new Path([[sx - 1.45, G.roadZ], [14, G.roadZ]]);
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
      fill.position.y = 0.016;
      fill.rotation.y = turn;
      const rim = new THREE.Mesh(flatRoundedOutline(sp.len - 0.04, 0.96, 0.18, 0.075), basic(0xffffff, 0.95));
      rim.position.y = 0.02;
      rim.rotation.y = turn;
      const al = sp.len === 2 ? 0.95 : 1.55;
      const arrowEdge = new THREE.Mesh(flatArrow(al, 0.44, 0.04), basic(0x1f2440, 0.55));
      arrowEdge.position.y = 0.022;
      const arrow = new THREE.Mesh(flatArrow(al, 0.44), basic(0xffffff, 1));
      arrow.position.y = 0.025;
      const bar = new THREE.Mesh(flatRoundedRect(0.17, 0.66, 0.07), basic(0xe0202a, 1));
      bar.position.y = 0.028;
      const cross = new THREE.Mesh(flatCross(0.5, 0.12), basic(0xe0202a, 0.85));
      cross.position.y = 0.02;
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
      const blockedSpace = !ok && (info.reason === 'path' || info.reason === 'deadlock');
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
        h.bar.position.set(dx * half, 0.028, dz * half);
        h.bar.rotation.y = ang;
      }
    }
    const a = waiting ? this.actors.get(waiting.id) : null;
    if (a) {
      if (eligible === 0) {
        this.setLabel(a, '자리 없음!', 'alert');
        if (justArrived) { a.shake = 0.5; this.ui.sfx('honk'); this.ui.toast('설 자리가 없어요! 길을 터 주세요'); }
      } else this.setLabel(a, '어디에 세울까요?', 'ask');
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
      if (a) this.setLabel(a, '다음', 'next');
    }
  }

  setLabel(actor, text, kind) {
    let el = this.labels.get(actor);
    if (!el) {
      el = document.createElement('div');
      this.labelLayer.appendChild(el);
      this.labels.set(actor, el);
    }
    if (el.textContent !== text) el.textContent = text;
    el.className = 'tag tag-' + kind;
    el.style.setProperty('--c', '#' + new THREE.Color(PALETTE[actor.bus.color]).getHexString());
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
    if (hit.panel === 'bot') {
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
      const parkedAt = (sp) => { const id = g.spaceBus[sp.id]; return id >= 0 && g.buses[id].state === 'parked'; };
      // 버스 (지붕 높이에서 판정)
      const busSpace = pickSpace(hit.at(0.5), 0.07, parkedAt);
      if (busSpace >= 0) { this.tapBus(g.spaceBus[busSpace]); return; }
      // 빈 칸
      const empty = pickSpace(hit.at(0), 0.05, (sp) => g.spaceBus[sp.id] < 0);
      if (empty >= 0) {
        const bay = g.bayBus();
        if (bay && bay.state === 'bay') g.tapSpace(empty);
      }
      return;
    }
    const p = hit.at(0);
    if (!p) return;
    // + 슬롯
    const open = g.slots.length;
    if (g.extraSlots > 0 && Math.abs(p[0] - L.padX(open)) < 0.62 && p[1] > G.slotZ1 - 0.3 && p[1] < G.slotZ0 + 0.3) {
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
    let x, z, y = 0.04;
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
    for (const [actor, el] of this.labels) {
      this.stage.toScreen(actor.panel, actor.x, 1.0, actor.z - (actor.panel === 'top' ? 0.2 : 0), p);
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
    this.stage.bot.scene.add(mesh);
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
    if (cf.t > 4) { this.stage.bot.scene.remove(cf.mesh); cf.mesh.geometry.dispose(); cf.mesh.material.dispose(); this.confetti = null; }
  }

  render() {
    this.stage.render();
  }
}
