// 무대: 화면을 둘로 나눠 그린다.
//   위  = 터미널 (원근 카메라): 손님 줄, 승차 슬롯, 하차장
//   아래 = 주차장 (직교 카메라): 주차 칸과 버스
// 버스는 한쪽 화면 밖으로 나갔다가 다른 화면으로 들어온다.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SCENE, G } from './config.js';
import { fillet, Path } from './paths.js';
import {
  setEnvMap, roundedRectShape, flatRoundedRect, flatRoundedOutline, tileTexture, floorTexture,
  padTexture, bayPadTexture, blobTexture, railMaterial,
} from './models.js';

const _v = new THREE.Vector3();
const rad = THREE.MathUtils.degToRad;
const BOT_PITCH = rad(67);
const TOP_PITCH = rad(34);
const TOP_FOV = 34;

function makePanel(bg, sunPos) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(bg);
  scene.add(new THREE.HemisphereLight(0xffffff, 0xa7b0c5, 1.3));
  const sun = new THREE.DirectionalLight(0xfffaf2, 2.1);
  sun.position.copy(sunPos);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.03;
  sun.shadow.radius = 3.5;
  scene.add(sun, sun.target);
  const level = new THREE.Group();
  const actors = new THREE.Group();
  scene.add(level, actors);
  return { scene, sun, level, actors, camera: null };
}

function flatMesh(geo, color, y, opts = {}) {
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0, ...opts }));
  m.position.y = y;
  m.receiveShadow = true;
  return m;
}

export class Stage {
  constructor(canvas) {
    this.canvas = canvas;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer = renderer;

    // 광택 반사용 환경맵 (바닥에는 쓰지 않고 버스·사람·난간에만 준다)
    const pmrem = new THREE.PMREMGenerator(renderer);
    setEnvMap(pmrem.fromScene(new RoomEnvironment(), 0.03).texture);
    pmrem.dispose();

    this.top = makePanel(SCENE.sky, new THREE.Vector3(-7, 15, 7));
    this.bot = makePanel(SCENE.lotFloor, new THREE.Vector3(-6, 16, -7));
    this.top.camera = new THREE.PerspectiveCamera(TOP_FOV, 1, 2, 200);
    this.bot.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 140);
    this.top.scene.fog = new THREE.Fog(SCENE.sky, 40, 90);
    this.ray = new THREE.Raycaster();
    this.quality = 0; // 0 높음 → 2 낮음 (느린 기기에서 자동으로 내려간다)
    this.view = { w: 1, h: 1, seam: 1 };
    this.layout = null;
    this.onSeam = null;
    this._tex = {};
    this._buildTopStatic();
    this._buildBotStatic();
  }

  tex(name, make) {
    return this._tex[name] || (this._tex[name] = make());
  }

  // ───────────── 고정 배경 ─────────────

  _buildTopStatic() {
    const scene = this.top.scene;
    // 광장 타일
    const tile = tileTexture();
    const pw = 220, pd = 130;
    tile.repeat.set(pw / 1.55, pd / 1.55);
    const plaza = new THREE.Mesh(new THREE.PlaneGeometry(pw, pd), new THREE.MeshStandardMaterial({ map: tile, roughness: 0.95 }));
    plaza.rotation.x = -Math.PI / 2;
    plaza.position.set(0, 0, 6 - pd / 2);
    plaza.receiveShadow = true;
    scene.add(plaza);

    // 아스팔트 승강장: 흰 연석 → 밝은 테두리 → 아스팔트
    const half = G.platformHalf, z0 = G.platformZ, z1 = 6;
    const d = z1 - z0, cz = (z0 + z1) / 2;
    const slab = (grow, color, y, rough = 0.9) => {
      const g = new THREE.ShapeGeometry(roundedRectShape(half * 2 + grow * 2, d + grow * 2, 0.95 + grow), 10);
      g.rotateX(-Math.PI / 2);
      const m = flatMesh(g, color, y, { roughness: rough });
      m.position.z = cz;
      scene.add(m);
    };
    slab(0.13, 0xf7f8fb, 0.004, 0.6);
    slab(0, SCENE.asphaltEdge, 0.008);
    slab(-0.2, SCENE.asphalt, 0.012);

    // 들어오는 길
    const roadLen = 70;
    const road = flatMesh(new THREE.PlaneGeometry(1.55, roadLen).rotateX(-Math.PI / 2), SCENE.asphalt, 0.006);
    road.position.set(G.bayX, 0.006, G.platformZ - roadLen / 2 + 0.3);
    scene.add(road);
    for (const s of [-1, 1]) {
      const edge = flatMesh(new THREE.PlaneGeometry(0.1, roadLen).rotateX(-Math.PI / 2), 0xf7f8fb, 0.009, { roughness: 0.6 });
      edge.position.set(G.bayX + s * 0.8, 0.009, G.platformZ - roadLen / 2 + 0.1);
      scene.add(edge);
    }

    // 가로등 · 화단
    const pole = new THREE.MeshStandardMaterial({ color: 0x8b93a6, roughness: 0.45, metalness: 0.35 });
    const lampParts = [
      new THREE.CylinderGeometry(0.07, 0.09, 2.3, 10).translate(0, 1.15, 0),
      new THREE.BoxGeometry(0.9, 0.09, 0.2).translate(0.36, 2.3, 0),
      new THREE.CylinderGeometry(0.17, 0.2, 0.12, 12).translate(0, 0.06, 0),
    ].map((g) => { const n = g.toNonIndexed(); n.deleteAttribute('uv'); return n; });
    const lamp = mergeGeometries(lampParts);
    for (const [x, flip] of [[-5.25, 1], [5.75, -1]]) {
      const m = new THREE.Mesh(lamp, pole);
      m.position.set(x, 0, G.platformZ - 0.75);
      m.scale.x = flip;
      m.castShadow = true;
      scene.add(m);
    }
    const bushMat = new THREE.MeshStandardMaterial({ color: 0x93d42c, roughness: 0.6 });
    const potMat = new THREE.MeshStandardMaterial({ color: 0xb4bbcb, roughness: 0.65 });
    for (const [x, z] of [[-5.75, G.platformZ + 1.5], [6.0, G.platformZ + 1.5]]) {
      const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.44, 0.3, 16), potMat);
      pot.position.set(x, 0.15, z);
      pot.castShadow = true;
      const bush = new THREE.Mesh(new THREE.SphereGeometry(0.5, 16, 12), bushMat);
      bush.position.set(x, 0.56, z);
      bush.scale.set(1, 0.8, 1);
      bush.castShadow = true;
      scene.add(pot, bush);
    }
  }

  _buildBotStatic() {
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.MeshStandardMaterial({ map: floorTexture(), roughness: 0.95 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.bot.scene.add(floor);
    this._floor = floor;
  }

  // ───────────── 레벨 ─────────────

  /** 레벨에 따른 좌표 계산. 주차장은 화면 좌표 원점에 가운데가 오도록 옮겨 그린다 */
  static computeLayout(game) {
    const b = game.bounds;
    const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
    const nPads = game.slots.length + game.extraSlots;
    return {
      W: b.x1 - b.x0, H: b.y1 - b.y0, nPads,
      free: !!game.def.spaces, // 자유 배치(대각선 포함)인가
      padZ: (G.slotZ0 + G.slotZ1) / 2,
      padX: (i) => G.slotX + (i - (nPads - 1) / 2) * G.slotPitch,
      spaceCenter: (sp) => [sp.x - cx, sp.y - cy],
      toLot: (x, z) => [x + cx, z + cy],
    };
  }

  buildLevel(game) {
    this.clearLevel();
    const L = Stage.computeLayout(game);
    this.layout = L;

    // ── 아래: 주차장 ──
    const lot = this.bot.level;
    const sw = L.W + 0.5, sh = L.H + 0.5;
    const corner = L.free ? Math.min(1.5, sw / 4, sh / 4) : 0.36;
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: blobTexture(), color: 0x2a3050, transparent: true, opacity: 0.2, depthWrite: false }));
    shadow.scale.set(sw + 1.5, 1, sh + 1.5);
    shadow.position.set(0.06, 0.002, 0.12);
    lot.add(shadow);
    lot.add(flatMesh(flatRoundedRect(sw + 0.12, sh + 0.12, corner + 0.06), 0xf4f6fa, 0.004, { roughness: 0.7 }));
    lot.add(flatMesh(flatRoundedRect(sw, sh, corner), SCENE.lotSlab, 0.006));
    const fills = [], lines = [];
    for (const sp of game.spaces) {
      const [cx, cz] = L.spaceCenter(sp);
      const turn = rad(sp.angle);
      const f = flatRoundedRect(sp.len - 0.1, 0.9, 0.15); f.rotateY(turn); f.translate(cx, 0, cz); fills.push(f);
      const o = flatRoundedOutline(sp.len - 0.07, 0.93, 0.17, 0.045); o.rotateY(turn); o.translate(cx, 0, cz); lines.push(o);
    }
    lot.add(flatMesh(mergeGeometries(fills), SCENE.lotSpace, 0.009));
    lot.add(flatMesh(mergeGeometries(lines), SCENE.line, 0.012, { roughness: 0.6 }));
    for (const g of [...fills, ...lines]) g.dispose();

    // ── 위: 하차장 · 슬롯 ──
    const bayLen = G.bayFrontZ + 0.12 - G.slotZ1;
    const bay = new THREE.Mesh(new THREE.PlaneGeometry(1.06, bayLen), new THREE.MeshBasicMaterial({ map: this.tex('bay', bayPadTexture), transparent: true, depthWrite: false }));
    bay.rotation.x = -Math.PI / 2;
    bay.position.set(G.bayX, 0.016, G.slotZ1 + bayLen / 2);
    this.top.level.add(bay);
    this.padGroup = new THREE.Group();
    this.top.level.add(this.padGroup);
    this.buildPads(game);

    // 그림자 범위
    const st = this.top.sun.shadow.camera;
    st.left = -13; st.right = 13; st.top = 24; st.bottom = -10; st.near = 1; st.far = 70;
    st.updateProjectionMatrix();
    this.top.sun.target.position.set(0, 0, -7);
    this.top.sun.position.set(-7, 15, 0);
    const sb = this.bot.sun.shadow.camera;
    const ext = Math.max(L.W, L.H) / 2 + 10;
    sb.left = -ext; sb.right = ext; sb.top = ext; sb.bottom = -ext; sb.near = 1; sb.far = 70;
    sb.updateProjectionMatrix();
    return L;
  }

  /** 슬롯 패드 (열린 것 / + 로 열 수 있는 것 / 잠긴 것) */
  buildPads(game) {
    const L = this.layout;
    const grp = this.padGroup;
    disposeGroup(grp);
    const open = game.slots.length;
    this.padMeshes = [];
    for (let i = 0; i < L.nPads; i++) {
      const kind = i < open ? 'open' : (game.extraSlots > 0 && i === open ? 'plus' : 'lock');
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1.04, G.slotZ0 - G.slotZ1), new THREE.MeshBasicMaterial({ map: this.tex('pad-' + kind, () => padTexture(kind)), transparent: true, depthWrite: false }));
      m.rotation.x = -Math.PI / 2;
      m.position.set(L.padX(i), 0.016, L.padZ);
      m.userData.kind = kind;
      grp.add(m);
      this.padMeshes.push(m);
    }
  }

  /** 대기줄 중심선 (맨 앞에서 뒤로): 슬롯 위에서 시작해 좌우로 굽이치며 멀어진다 */
  static queuePath(rows) {
    const x0 = G.slotX, zf = G.queueFrontZ;
    const right = 3.5, left = -0.75, turn = 1.68, first = 1.9;
    const need = rows * G.rowGap + 4;
    const pts = [[x0, zf], [x0, zf - first], [right, zf - first]];
    let z = zf - first;
    let side = right;
    let len = first + (right - x0);
    while (len < need) {
      z -= turn * 2;
      pts.push([side, z]);
      side = side === right ? left : right;
      pts.push([side, z]);
      len += turn * 2 + (right - left);
    }
    return new Path(fillet(pts, turn, 0.09));
  }

  /** 대기줄 바닥과 난간: 줄 끝을 둥글게 막아 우리처럼 보이게 한다 */
  buildQueueTrack(path, rows) {
    const half = (G.lanes * G.laneGap) / 2 + 0.3;
    const end = Math.min(path.length, rows * G.rowGap + 0.38);
    const s = {};
    path.at(end, s);
    const E = { x: s.x, z: s.z, tx: s.tx, tz: s.tz };
    // 끝은 반원 대신 모서리만 둥근 납작한 모양으로 막는다
    const capPoint = (th, r) => {
      const c = Math.cos(th), sn = Math.sin(th);
      const a = Math.sign(c) * Math.pow(Math.abs(c), 0.42) * r, b = Math.pow(Math.abs(sn), 0.42) * 0.42;
      return [E.x - E.tz * a + E.tx * b, E.z + E.tx * a + E.tz * b];
    };

    // 바닥 띠 + 끝의 반원
    const pos = [], idx = [];
    let n = 0;
    for (let d = -0.2; d <= end + 0.001; d += 0.12) {
      path.at(Math.max(0, d), s);
      const ex = d < 0 ? s.tx * d : 0, ez = d < 0 ? s.tz * d : 0;
      pos.push(s.x + ex + s.tz * half, 0, s.z + ez - s.tx * half, s.x + ex - s.tz * half, 0, s.z + ez + s.tx * half);
      if (n > 0) { const a = (n - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      n++;
    }
    const c0 = pos.length / 3;
    pos.push(E.x, 0, E.z);
    const fan = 18;
    for (let i = 0; i <= fan; i++) { const [x, z] = capPoint((Math.PI * i) / fan, half); pos.push(x, 0, z); }
    for (let i = 0; i < fan; i++) idx.push(c0, c0 + 1 + i, c0 + 2 + i);
    const strip = new THREE.BufferGeometry();
    strip.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    strip.setIndex(idx);
    strip.computeVertexNormals();
    const walk = new THREE.Mesh(strip, new THREE.MeshStandardMaterial({ color: SCENE.walk, roughness: 0.9, side: THREE.DoubleSide }));
    walk.position.y = 0.014;
    walk.receiveShadow = true;
    this.top.level.add(walk);

    // 난간: 한쪽 → 끝을 돌아 → 반대쪽
    const mat = this.tex('rail', railMaterial);
    const pts = [];
    for (let d = 0.02; d < end; d += 0.2) { path.at(d, s); pts.push(new THREE.Vector3(s.x - s.tz * half, 0.15, s.z + s.tx * half)); }
    for (let i = 0; i <= 14; i++) { const [x, z] = capPoint((Math.PI * i) / 14, half); pts.push(new THREE.Vector3(x, 0.15, z)); }
    for (let d = end - 0.1; d > 0.02; d -= 0.2) { path.at(d, s); pts.push(new THREE.Vector3(s.x + s.tz * half, 0.15, s.z - s.tx * half)); }
    path.at(0.02, s); pts.push(new THREE.Vector3(s.x + s.tz * half, 0.15, s.z - s.tx * half));
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, pts.length * 3, 0.15, 10, false), mat);
    tube.castShadow = true;
    tube.receiveShadow = true;
    tube.userData.sharedMaterial = true;
    this.top.level.add(tube);
    for (const p of [pts[0], pts[pts.length - 1]]) {
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.15, 12, 10), mat);
      cap.position.copy(p);
      cap.castShadow = true;
      cap.userData.sharedMaterial = true;
      this.top.level.add(cap);
    }
  }

  clearLevel() {
    disposeGroup(this.top.level);
    disposeGroup(this.bot.level);
    this.padGroup = null;
    this.padMeshes = [];
  }

  // ───────────── 카메라 ─────────────

  /** 화면 크기에 맞춰 두 카메라를 놓는다. hudBottom = 아래 버튼들이 차지하는 높이(px) */
  fit(hudBottom = 100) {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, [2, 1.5, 1][this.quality]));
    this.renderer.setSize(w, h, false);
    const L = this.layout;
    if (!L) return;

    // 아래 화면: 주차장이 가로를 채우되, 세로가 모자라면 줄인다
    const sin = Math.sin(BOT_PITCH), cos = Math.cos(BOT_PITCH);
    let halfW = Math.max(L.W / 2 + 0.8, 3.25);
    let k = w / (2 * halfW);
    const lotH = (L.H + 0.8) * sin + 0.8 * cos;
    let seam = Math.round(h * 0.43);
    const need = () => hudBottom + lotH * k + 18;
    if (h - seam < need()) seam = Math.max(Math.round(h * 0.31), Math.round(h - need()));
    if (h - seam < need()) { k = (h - seam - hudBottom - 18) / lotH; halfW = w / (2 * k); }
    const hb = h - seam;
    const halfH = hb / (2 * k);
    const zc = hudBottom / (2 * k * sin) - 0.14;
    const cb = this.bot.camera;
    cb.left = -halfW; cb.right = halfW; cb.top = halfH; cb.bottom = -halfH;
    cb.position.set(0, sin * 50, zc + cos * 50);
    cb.lookAt(0, 0, zc);
    cb.updateProjectionMatrix();
    cb.updateMatrixWorld();
    this.bot.sun.target.position.set(0, 0, 0);

    // 위 화면: 맨 아래 선(z = seamZ)에서 반폭 topHalf가 보이게 한다
    const f = rad(TOP_FOV);
    const kt = w / (2 * G.topHalf);
    const cy = (seam * Math.sin(TOP_PITCH + f / 2)) / (2 * Math.sin(f / 2) * kt);
    const cz = G.seamZ + cy / Math.tan(TOP_PITCH + f / 2);
    const xc = 0.25;
    const ct = this.top.camera;
    ct.aspect = w / seam;
    ct.position.set(xc, cy, cz);
    ct.lookAt(xc, 0, cz - cy / Math.tan(TOP_PITCH));
    ct.updateProjectionMatrix();
    ct.updateMatrixWorld();
    const fog = this.top.scene.fog;
    fog.near = Math.hypot(cy, cz + 15);
    fog.far = Math.hypot(cy, cz + 52);

    this.view = { w, h, seam, halfW, halfH, zc, k, sin, cos };
    if (this.onSeam) this.onSeam(seam);
  }

  /** 프레임이 계속 느리면 해상도와 그림자 품질을 한 단계 낮춘다. 더 낮출 수 없으면 false */
  lowerQuality() {
    if (this.quality >= 2) return false;
    this.quality++;
    for (const p of [this.top, this.bot]) {
      p.sun.shadow.mapSize.set(1024, 1024);
      p.sun.shadow.map?.dispose();
      p.sun.shadow.map = null;
    }
    return true;
  }

  /** 주차장 화면에서 (x,z)의 버스가 (dx,dz) 방향(대각선 포함)으로 얼마나 가야 화면 밖으로 완전히 나가는가 */
  offDistance(x, z, dx, dz, len) {
    const v = this.view;
    const zTop = v.zc - v.halfH / v.sin - (0.8 * v.cos) / v.sin, zBot = v.zc + v.halfH / v.sin;
    let t = Infinity;
    if (dx > 1e-6) t = Math.min(t, (v.halfW - x) / dx);
    else if (dx < -1e-6) t = Math.min(t, (-v.halfW - x) / dx);
    if (dz > 1e-6) t = Math.min(t, (zBot - z) / dz);
    else if (dz < -1e-6) t = Math.min(t, (zTop - z) / dz);
    return Math.max(0, t) + len / 2 + 0.9;
  }

  /** 화면 좌표 → 어느 화면인지와, 높이 y인 평면과 만나는 점을 구하는 함수 */
  pick(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left, y = clientY - rect.top;
    const { w, h, seam } = this.view;
    const top = y < seam;
    const ndc = new THREE.Vector2((x / w) * 2 - 1, top ? -(y / seam) * 2 + 1 : -((y - seam) / (h - seam)) * 2 + 1);
    this.ray.setFromCamera(ndc, top ? this.top.camera : this.bot.camera);
    const o = this.ray.ray.origin.clone(), d = this.ray.ray.direction.clone();
    return {
      panel: top ? 'top' : 'bot',
      at: (yy) => { const t = (yy - o.y) / d.y; return t > 0 ? [o.x + d.x * t, o.z + d.z * t] : null; },
    };
  }

  /** 월드 좌표 → 화면 픽셀 */
  toScreen(panel, x, y, z, out = {}) {
    const { w, h, seam } = this.view;
    _v.set(x, y, z).project(this[panel].camera);
    out.x = (_v.x * 0.5 + 0.5) * w;
    out.y = panel === 'top' ? (-_v.y * 0.5 + 0.5) * seam : seam + (-_v.y * 0.5 + 0.5) * (h - seam);
    return out;
  }

  render() {
    const r = this.renderer;
    const { w, h, seam } = this.view;
    r.setScissorTest(true);
    r.setViewport(0, h - seam, w, seam);
    r.setScissor(0, h - seam, w, seam);
    r.render(this.top.scene, this.top.camera);
    r.setViewport(0, 0, w, h - seam);
    r.setScissor(0, 0, w, h - seam);
    r.render(this.bot.scene, this.bot.camera);
  }
}

export function disposeGroup(group) {
  if (!group) return;
  for (let i = group.children.length - 1; i >= 0; i--) {
    const c = group.children[i];
    group.remove(c);
    c.traverse?.((o) => {
      if (o.geometry && !o.userData.sharedGeometry) o.geometry.dispose?.();
      if (o.material && !o.userData.sharedMaterial) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) m.dispose?.();
      }
    });
  }
}
