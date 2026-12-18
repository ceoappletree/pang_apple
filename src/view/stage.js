// 무대: 주차장과 터미널을 한 장면에 놓고, 위에서 내려다보는 카메라 하나로 그린다.
//   위쪽  = 터미널: 손님 줄, 승차 슬롯, 하차장
//   아래쪽 = 주차장: 주차 칸과 버스. 둘레에 길이 돌아 위쪽 승강장으로 이어진다
// 버스는 주차 칸에서 나와 이 길을 따라 슬롯까지 달리고, 들어오는 버스도 길을 따라 칸으로 들어간다.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SCENE, G } from './config.js';
import { fillet, Path } from './paths.js';
import { Ring } from './route.js';
import {
  setEnvMap, roundedRectShape, flatRoundedRect, flatRoundedOutline, tileTexture,
  padTexture, bayPadTexture, blobTexture, railMaterial,
} from './models.js';

const _v = new THREE.Vector3();
const rad = THREE.MathUtils.degToRad;
const PITCH = rad(67);          // 내려다보는 각도 (90 = 바로 위)
const ROAD = 1.08;              // 주차장 경계에서 둘레 길 중심까지
const ROAD_HALF = 0.64;         // 길 반폭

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

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(SCENE.sky);
    scene.add(new THREE.HemisphereLight(0xffffff, 0xa7b0c5, 1.3));
    const sun = new THREE.DirectionalLight(0xfffaf2, 2.1);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.03;
    sun.shadow.radius = 3.5;
    scene.add(sun, sun.target);
    this.scene = scene;
    this.sun = sun;
    this.level = new THREE.Group();
    this.actors = new THREE.Group();
    scene.add(this.level, this.actors);
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 200);
    this.ray = new THREE.Raycaster();
    this.quality = 0; // 0 높음 → 2 낮음 (느린 기기에서 자동으로 내려간다)
    this.view = { w: 1, h: 1, k: 1 };
    this.layout = null;
    this.queueTopZ = 0;
    this._tex = {};

    // 바닥: 광장 타일이 장면 전체에 깔린다
    const tile = tileTexture();
    const size = 260;
    tile.repeat.set(size / 1.55, size / 1.55);
    const plaza = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshStandardMaterial({ map: tile, roughness: 0.95 }));
    plaza.rotation.x = -Math.PI / 2;
    plaza.receiveShadow = true;
    scene.add(plaza);
  }

  tex(name, make) {
    return this._tex[name] || (this._tex[name] = make());
  }

  // ───────────── 레벨 ─────────────

  /**
   * 레벨에 따른 좌표 계산. 주차장 가운데가 원점이고(x 오른쪽, z 아래쪽),
   * 터미널(슬롯·하차장·손님 줄)은 config의 G 좌표를 z로 T만큼 옮겨 주차장 위쪽에 놓는다.
   */
  static computeLayout(game) {
    const b = game.bounds;
    const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
    const W = b.x1 - b.x0, H = b.y1 - b.y0;
    const nPads = game.slots.length + game.extraSlots;
    const xr = Math.max(W / 2 + ROAD, -G.bayX);
    const zb = H / 2 + ROAD;
    const ring = new Ring(-xr, xr, -zb, zb);
    const T = ring.zt - G.roadZ; // 터미널 좌표 → 장면 좌표
    return {
      W, H, nPads, ring, T,
      free: !!game.def.spaces, // 자유 배치(대각선 포함)인가
      padZ: (G.slotZ0 + G.slotZ1) / 2 + T,
      padX: (i) => G.slotX + (i - (nPads - 1) / 2) * G.slotPitch,
      spaceCenter: (sp) => [sp.x - cx, sp.y - cy],
      toLot: (x, z) => [x + cx, z + cy],
    };
  }

  buildLevel(game) {
    this.clearLevel();
    const L = Stage.computeLayout(game);
    this.layout = L;
    const grp = this.level;
    const { ring, T } = L;
    const white = 0xf7f8fb;

    // ── 길: 주차장을 두르는 고리 ──
    const oW = ring.w + ROAD_HALF * 2, oH = ring.h + ROAD_HALF * 2;
    grp.add(flatMesh(flatRoundedOutline(oW + 0.2, oH + 0.2, 2.0, ROAD_HALF * 2 + 0.2), white, 0.004, { roughness: 0.6 }));
    grp.add(flatMesh(flatRoundedOutline(oW, oH, 1.9, ROAD_HALF * 2), SCENE.asphaltEdge, 0.008));
    grp.add(flatMesh(flatRoundedOutline(oW - 0.26, oH - 0.26, 1.77, ROAD_HALF * 2 - 0.26), SCENE.asphalt, 0.012));

    // ── 승강장: 슬롯과 하차장이 놓이는 아스팔트 (위쪽 길에 붙는다) ──
    const pHalf = Math.max(G.platformHalf, ring.xr + ROAD_HALF + 0.15);
    const pz0 = G.platformZ + T, pz1 = ring.zt - ROAD_HALF + 0.3;
    const slab = (grow, color, y, rough = 0.9) => {
      const g = new THREE.ShapeGeometry(roundedRectShape(pHalf * 2 + grow * 2, pz1 - pz0 + grow * 2, 0.95 + grow), 10);
      g.rotateX(-Math.PI / 2);
      const m = flatMesh(g, color, y, { roughness: rough });
      m.position.z = (pz0 + pz1) / 2;
      grp.add(m);
    };
    slab(0.1, white, 0.005, 0.6);
    slab(0, SCENE.asphaltEdge, 0.009);
    slab(-0.13, SCENE.asphalt, 0.013);

    // ── 들어오는 길 (승강장 위로 뻗는다) ──
    const roadLen = 70;
    const road = flatMesh(new THREE.PlaneGeometry(1.55, roadLen).rotateX(-Math.PI / 2), SCENE.asphalt, 0.012);
    road.position.set(G.bayX, 0.012, pz0 - roadLen / 2 + 0.4);
    grp.add(road);
    for (const s of [-1, 1]) {
      const edge = flatMesh(new THREE.PlaneGeometry(0.1, roadLen).rotateX(-Math.PI / 2), white, 0.014, { roughness: 0.6 });
      edge.position.set(G.bayX + s * 0.8, 0.014, pz0 - roadLen / 2 + 0.05);
      grp.add(edge);
    }

    // ── 주차장: 길 안쪽 마당, 바닥판, 주차 칸 ──
    grp.add(flatMesh(flatRoundedRect(ring.w - ROAD_HALF * 2 + 0.3, ring.h - ROAD_HALF * 2 + 0.3, 0.75), SCENE.lotFloor, 0.01));
    const sw = L.W + 0.5, sh = L.H + 0.5;
    const corner = L.free ? Math.min(1.3, sw / 4, sh / 4) : 0.36;
    grp.add(flatMesh(flatRoundedRect(sw + 0.12, sh + 0.12, corner + 0.06), white, 0.016, { roughness: 0.7 }));
    grp.add(flatMesh(flatRoundedRect(sw, sh, corner), SCENE.lotSlab, 0.018));
    const fills = [], lines = [];
    for (const sp of game.spaces) {
      if (game.obstacleAt(sp.id) === 'wall') continue; // 화단 자리는 주차 칸으로 그리지 않는다
      const [cx, cz] = L.spaceCenter(sp);
      const turn = rad(sp.angle);
      const f = flatRoundedRect(sp.len - 0.1, 0.9, 0.15); f.rotateY(turn); f.translate(cx, 0, cz); fills.push(f);
      const o = flatRoundedOutline(sp.len - 0.07, 0.93, 0.17, 0.045); o.rotateY(turn); o.translate(cx, 0, cz); lines.push(o);
    }
    grp.add(flatMesh(mergeGeometries(fills), SCENE.lotSpace, 0.021));
    grp.add(flatMesh(mergeGeometries(lines), SCENE.line, 0.024, { roughness: 0.6 }));
    for (const g of [...fills, ...lines]) g.dispose();

    // ── 하차장 · 슬롯 패드 ──
    const bayLen = G.bayFrontZ + 0.12 - G.slotZ1;
    const bay = new THREE.Mesh(new THREE.PlaneGeometry(1.06, bayLen), new THREE.MeshBasicMaterial({ map: this.tex('bay', bayPadTexture), transparent: true, depthWrite: false }));
    bay.rotation.x = -Math.PI / 2;
    bay.position.set(G.bayX, 0.02, G.slotZ1 + bayLen / 2 + T);
    grp.add(bay);
    this.padGroup = new THREE.Group();
    grp.add(this.padGroup);
    this.buildPads(game);

    // 그림자 범위: 주차장 아래 끝에서 손님 줄 위쪽까지
    const sc = this.sun.shadow.camera;
    const half = pHalf + 4;
    const zNear = ring.zb + 3, zFar = pz0 - 26;
    const mid = (zNear + zFar) / 2;
    sc.left = -half; sc.right = half; sc.top = (zNear - zFar) / 2 + 2; sc.bottom = -(zNear - zFar) / 2 - 2; sc.near = 1; sc.far = 120;
    sc.updateProjectionMatrix();
    this.sun.target.position.set(0, 0, mid);
    this.sun.position.set(-9, 30, mid - 10);
    this.sun.target.updateMatrixWorld();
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
      m.position.set(L.padX(i), 0.02, L.padZ);
      m.userData.kind = kind;
      grp.add(m);
      this.padMeshes.push(m);
    }
  }

  /** 대기줄 중심선 (맨 앞에서 뒤로): 슬롯 위에서 시작해 좌우로 굽이치며 멀어진다. T = 터미널 좌표 이동량 */
  static queuePath(rows, T) {
    const x0 = G.slotX, zf = G.queueFrontZ + T;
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

    // 바닥 띠 + 끝막음
    const pos = [], idx = [];
    let n = 0, top = Infinity;
    for (let d = -0.2; d <= end + 0.001; d += 0.12) {
      path.at(Math.max(0, d), s);
      top = Math.min(top, s.z);
      const ex = d < 0 ? s.tx * d : 0, ez = d < 0 ? s.tz * d : 0;
      pos.push(s.x + ex + s.tz * half, 0, s.z + ez - s.tx * half, s.x + ex - s.tz * half, 0, s.z + ez + s.tx * half);
      if (n > 0) { const a = (n - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      n++;
    }
    this.queueTopZ = top - half; // 손님 줄이 차지하는 가장 위쪽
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
    this.level.add(walk);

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
    this.level.add(tube);
    for (const p of [pts[0], pts[pts.length - 1]]) {
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.15, 12, 10), mat);
      cap.position.copy(p);
      cap.castShadow = true;
      cap.userData.sharedMaterial = true;
      this.level.add(cap);
    }
  }

  clearLevel() {
    disposeGroup(this.level);
    this.padGroup = null;
    this.padMeshes = [];
  }

  // ───────────── 카메라 ─────────────

  /**
   * 화면 크기에 맞춰 카메라를 놓는다. hud = { top, bottom } 위·아래 버튼이 차지하는 높이(px).
   * 가로는 길과 승강장이 다 들어오게, 세로는 주차장 아래 끝부터 손님 줄 앞부분까지 들어오게 맞춘다.
   */
  fit(hud = { top: 70, bottom: 100 }) {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, [2, 1.5, 1][this.quality]));
    this.renderer.setSize(w, h, false);
    const L = this.layout;
    if (!L) return;
    const { ring, T } = L;
    const sin = Math.sin(PITCH), cos = Math.cos(PITCH);
    const xMin = Math.min(ring.xl - ROAD_HALF - 0.2, G.bayX - 0.95);
    const xMax = Math.max(ring.xr + ROAD_HALF + 0.2, 5.05);
    const zBot = ring.zb + ROAD_HALF + 0.25;
    const zNeed = T + G.queueFrontZ - 4.6;           // 손님 줄이 적어도 여기까지는 보여야 한다
    const zTop = Math.min(zNeed, Math.max(this.queueTopZ - 0.4, T + G.queueFrontZ - 9.5)); // 실제 줄 길이만큼 (너무 길면 화면 밖으로)
    const availNeed = h - hud.bottom - 56;           // 제목 아래로 꼭 보여야 하는 부분
    let k = Math.min(w / (xMax - xMin), availNeed / ((zBot - zNeed) * sin + 0.9 * cos));
    // 내용이 화면보다 짧으면 위아래 가운데로 모은다
    const contentPx = ((zBot - zTop) * sin + 1.0 * cos) * k;
    const band = h - hud.bottom - hud.top;
    const lift = Math.max(0, (band - contentPx) / 2);
    const yBot = h - hud.bottom - lift;              // 주차장 아래 끝이 놓일 화면 높이
    const zc = zBot - (yBot - h / 2) / (sin * k);
    const xc = (xMin + xMax) / 2;
    const cam = this.camera;
    cam.left = -w / (2 * k); cam.right = w / (2 * k); cam.top = h / (2 * k); cam.bottom = -h / (2 * k);
    cam.position.set(xc, sin * 80, zc + cos * 80);
    cam.lookAt(xc, 0, zc);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    this.view = { w, h, k, xc, zc, sin, cos };
  }

  /** 프레임이 계속 느리면 해상도와 그림자 품질을 한 단계 낮춘다. 더 낮출 수 없으면 false */
  lowerQuality() {
    if (this.quality >= 2) return false;
    this.quality++;
    this.sun.shadow.mapSize.set(1024, 1024);
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
    return true;
  }

  /** 화면 좌표 → 높이 y인 평면과 만나는 점을 구하는 함수 */
  pick(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const { w, h } = this.view;
    const ndc = new THREE.Vector2(((clientX - rect.left) / w) * 2 - 1, -((clientY - rect.top) / h) * 2 + 1);
    this.ray.setFromCamera(ndc, this.camera);
    const o = this.ray.ray.origin.clone(), d = this.ray.ray.direction.clone();
    return { at: (yy) => { const t = (yy - o.y) / d.y; return t > 0 ? [o.x + d.x * t, o.z + d.z * t] : null; } };
  }

  /** 월드 좌표 → 화면 픽셀 */
  toScreen(x, y, z, out = {}) {
    const { w, h } = this.view;
    _v.set(x, y, z).project(this.camera);
    out.x = (_v.x * 0.5 + 0.5) * w;
    out.y = (-_v.y * 0.5 + 0.5) * h;
    return out;
  }

  /** 화면 오른쪽 끝이 바닥과 만나는 x (버스가 화면 밖으로 달려 나갈 때 쓴다) */
  rightEdgeX() {
    const v = this.view;
    return v.xc + v.w / (2 * v.k);
  }

  render() {
    this.renderer.render(this.scene, this.camera);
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
