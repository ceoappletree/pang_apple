// 3D 모델: 장난감 같은 버스, 통통한 승객, 바닥에 그리는 도형과 무늬
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PALETTE, SCENE, G, busLength } from './config.js';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();

// 오래된 브라우저에는 canvas roundRect가 없다 → 각진 사각형으로 대신한다
if (typeof CanvasRenderingContext2D !== 'undefined' && !CanvasRenderingContext2D.prototype.roundRect) {
  CanvasRenderingContext2D.prototype.roundRect = function roundRect(x, y, w, h) { this.rect(x, y, w, h); };
}

let ENV = null;
/** 반사에 쓸 환경맵 (Stage가 한 번 넣어 준다) */
export function setEnvMap(tex) { ENV = tex; }

/** 변환을 적용하고, 합칠 수 있게 속성을 맞춘다 (position+normal, 인덱스 없음) */
function part(geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
  _e.set(rx, ry, rz);
  _q.setFromEuler(_e);
  _m.compose(new THREE.Vector3(x, y, z), _q, new THREE.Vector3(sx, sy, sz));
  g.applyMatrix4(_m);
  return g;
}

function merge(parts) {
  const g = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  g.computeBoundingSphere();
  return g;
}

export function roundedRectShape(w, h, r) {
  const s = new THREE.Shape();
  const x = -w / 2, y = -h / 2;
  r = Math.min(r, w / 2, h / 2);
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.absarc(x + w - r, y + r, r, -Math.PI / 2, 0, false);
  s.lineTo(x + w, y + h - r);
  s.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2, false);
  s.lineTo(x + r, y + h);
  s.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(x, y + r);
  s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5, false);
  return s;
}

/** 바닥에 눕힌 둥근 사각형 (가로 w = x축, 세로 h = z축) */
export function flatRoundedRect(w, h, r) {
  const g = new THREE.ShapeGeometry(roundedRectShape(w, h, r), 8);
  g.rotateX(-Math.PI / 2);
  return g;
}

/** 바닥에 눕힌 둥근 사각형 테두리 (선 굵기 t) */
export function flatRoundedOutline(w, h, r, t) {
  const outer = roundedRectShape(w, h, r);
  const inner = roundedRectShape(w - t * 2, h - t * 2, Math.max(0.01, r - t));
  outer.holes.push(new THREE.Path(inner.getPoints(8).reverse()));
  const g = new THREE.ShapeGeometry(outer, 8);
  g.rotateX(-Math.PI / 2);
  return g;
}

/** +x를 가리키는 화살표 (바닥에 눕힘). grow > 0 이면 그만큼 바깥으로 두꺼워진다(테두리용) */
export function flatArrow(length, width, grow = 0) {
  const L = length, W = width;
  const head = Math.min(L * 0.5, W * 0.98);
  const sw = W * 0.4;
  const g0 = grow;
  const s = new THREE.Shape();
  s.moveTo(-L / 2 - g0, -sw / 2 - g0);
  s.lineTo(L / 2 - head - g0 * 0.2, -sw / 2 - g0);
  s.lineTo(L / 2 - head - g0 * 0.2, -W / 2 - g0 * 2);
  s.lineTo(L / 2 + g0 * 1.6, 0);
  s.lineTo(L / 2 - head - g0 * 0.2, W / 2 + g0 * 2);
  s.lineTo(L / 2 - head - g0 * 0.2, sw / 2 + g0);
  s.lineTo(-L / 2 - g0, sw / 2 + g0);
  s.closePath();
  const g = new THREE.ShapeGeometry(s);
  g.rotateX(-Math.PI / 2);
  return g;
}

/** X표 (바닥에 눕힘) */
export function flatCross(size, t) {
  const a = part(new THREE.BoxGeometry(size, 0.012, t), 0, 0, 0, 0, Math.PI / 4, 0);
  const b = part(new THREE.BoxGeometry(size, 0.012, t), 0, 0, 0, 0, -Math.PI / 4, 0);
  return merge([a, b]);
}

// ───────────── 버스 ─────────────
// 차량이 수십 대가 되어도 가볍도록, 버스 한 대를 메시 두 개로 그린다:
//   도장(차체·아래 띠·지붕·화살표 테두리) = 버스 색의 명암 세 가지를 꼭짓점 색으로
//   부품(유리·바퀴·등·흰 화살표)          = 모든 버스가 같은 재질을 함께 쓴다

/** 지오메트리 전체에 한 가지 꼭짓점 색을 입힌다 */
function tint(geo, color) {
  const c = color.isColor ? color : new THREE.Color(color);
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

const partCache = new Map();
/** 길이(칸)에 따른 버스 부품. 차체 앞 = +X, 바닥 y = 0 */
function busParts(len) {
  if (partCache.has(len)) return partCache.get(len);
  const L = busLength(len), W = G.busW, H = G.busH, Y = G.busY;
  const cy = Y + H / 2;
  const top = Y + H;

  // 차체 + 창틀 기둥
  const body = [part(new RoundedBoxGeometry(L, H, W, 6, 0.17), 0, cy, 0)];
  const winY = Y + H * 0.615, winH = 0.2;
  const sideLen = L - 0.5;
  const nWin = len === 2 ? 3 : 5;
  for (let i = 1; i < nWin; i++) {
    const x = -sideLen / 2 + (sideLen * i) / nWin - 0.02;
    for (const s of [-1, 1]) body.push(part(new THREE.BoxGeometry(0.055, winH + 0.03, 0.03), x, winY, s * (W / 2 - 0.002)));
  }
  // 아래쪽 띠
  const skirt = [part(new RoundedBoxGeometry(L + 0.014, 0.17, W + 0.014, 4, 0.075), 0, Y + 0.09, 0)];
  // 지붕 판 (+ 긴 버스는 에어컨)
  const roofL = L - 0.34, roofW = W - 0.22;
  const roof = [part(new RoundedBoxGeometry(roofL, 0.07, roofW, 4, 0.03), -0.02, top + 0.006, 0)];
  if (len === 3) roof.push(part(new RoundedBoxGeometry(0.34, 0.07, 0.36, 3, 0.03), -roofL / 2 + 0.2, top + 0.05, 0));
  // 화살표 (흰색) + 테두리
  const arrowLen = len === 2 ? 0.84 : 1.42;
  const ax = len === 3 ? 0.14 : -0.02;
  const arrowEdge = part(flatArrow(arrowLen, 0.4, 0.035), ax, top + 0.046, 0);
  const arrow = part(flatArrow(arrowLen, 0.4), ax, top + 0.05, 0);

  // 유리
  const glass = [];
  for (const s of [-1, 1]) glass.push(part(new THREE.BoxGeometry(sideLen, winH, 0.02), -0.02, winY, s * (W / 2 - 0.006)));
  glass.push(part(new RoundedBoxGeometry(0.03, winH + 0.07, W - 0.22, 3, 0.012), L / 2 - 0.012, winY - 0.012, 0));
  glass.push(part(new RoundedBoxGeometry(0.03, winH + 0.01, W - 0.28, 3, 0.012), -L / 2 + 0.012, winY, 0));
  // 바퀴
  const tires = [], hubs = [];
  const axles = len === 2 ? [L / 2 - 0.37, -L / 2 + 0.37] : [L / 2 - 0.42, -L / 2 + 0.74, -L / 2 + 0.38];
  for (const x of axles) for (const s of [-1, 1]) {
    tires.push(part(new THREE.CylinderGeometry(0.145, 0.145, 0.12, 14), x, 0.145, s * (W / 2 - 0.045), Math.PI / 2, 0, 0));
    hubs.push(part(new THREE.CylinderGeometry(0.075, 0.075, 0.13, 10), x, 0.145, s * (W / 2 - 0.045), Math.PI / 2, 0, 0));
  }
  // 전조등 · 후미등
  const lights = [], tails = [];
  for (const s of [-1, 1]) {
    lights.push(part(new RoundedBoxGeometry(0.03, 0.075, 0.15, 2, 0.012), L / 2 - 0.006, Y + 0.24, s * (W / 2 - 0.17)));
    tails.push(part(new RoundedBoxGeometry(0.03, 0.065, 0.11, 2, 0.012), -L / 2 + 0.006, Y + 0.24, s * (W / 2 - 0.15)));
  }

  const details = merge([
    ...glass.map((g) => tint(g, SCENE.glass)), ...tires.map((g) => tint(g, SCENE.tire)), ...hubs.map((g) => tint(g, SCENE.hub)),
    ...lights.map((g) => tint(g, SCENE.cream)), ...tails.map((g) => tint(g, SCENE.tail)), tint(arrow, 0xffffff),
  ]);
  const out = { body: merge(body), skirt: merge(skirt), roof: merge(roof), arrowEdge, details, length: L, top: top + 0.06 };
  partCache.set(len, out);
  return out;
}

const paintedCache = new Map();
/** 색과 길이에 따른 도장 지오메트리 (같은 버스끼리 함께 쓴다) */
function paintedGeometry(colorKey, len) {
  const key = colorKey + len;
  if (paintedCache.has(key)) return paintedCache.get(key);
  const p = busParts(len);
  const base = new THREE.Color(colorKey === 'q' ? MYSTERY : PALETTE[colorKey]); // 'q' = 색을 숨긴 물음표 버스
  const geo = merge([
    tint(p.body.clone(), base),
    tint(p.skirt.clone(), base.clone().multiplyScalar(0.62)),
    tint(p.roof.clone(), base.clone().offsetHSL(0, 0, 0.035)),
    tint(p.arrowEdge.clone(), base.clone().multiplyScalar(0.5)),
  ]);
  paintedCache.set(key, geo);
  return geo;
}

/** 물음표 버스(색을 숨긴 버스)의 차체 색 */
export const MYSTERY = 0x8a90a6;
/** 열쇠·자물쇠 짝 번호에 따른 색: 금 · 은 · 구리 */
export const KEY_COLORS = [0xffc61a, 0xdfe6f2, 0xf08a52];
export const keyColor = (k) => KEY_COLORS[(Math.max(1, k) - 1) % KEY_COLORS.length];

const shared = {};
function sharedMaterials() {
  if (shared.details) return shared;
  shared.prop = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0, envMap: ENV, envMapIntensity: 0.12 });
  shared.metal = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.34, metalness: 0.55, envMap: ENV, envMapIntensity: 0.7 });
  shared.paint = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.36, metalness: 0, clearcoat: 0.55, clearcoatRoughness: 0.2, envMap: ENV, envMapIntensity: 0.22 });
  shared.details = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.05, envMap: ENV, envMapIntensity: 0.35 });
  shared.blob = new THREE.MeshBasicMaterial({ map: blobTexture(), color: 0x161b36, transparent: true, opacity: 0.4, depthWrite: false });
  return shared;
}

/** 버스 한 대 (Group). userData.inner 에 흔들림·찌그러짐 연출을 준다 */
export function makeBus(colorKey, len) {
  const parts = busParts(len);
  const mats = sharedMaterials();
  // 도장 재질만 버스마다 따로 둔다 (빨갛게 번쩍이는 연출용)
  const bodyMat = mats.paint.clone();
  const g = new THREE.Group();
  const inner = new THREE.Group();
  g.add(inner);
  const add = (parent, geometry, material, cast) => {
    const m = new THREE.Mesh(geometry, material);
    m.castShadow = cast;
    m.userData.sharedGeometry = true;
    m.userData.sharedMaterial = true;
    parent.add(m);
    return m;
  };
  add(inner, paintedGeometry(colorKey, len), bodyMat, true);
  add(inner, parts.details, mats.details, false);
  // 바닥에 깔리는 부드러운 그림자 (차체 윤곽을 또렷하게 해 준다)
  const blob = add(g, blobPlane(), mats.blob, false);
  blob.scale.set(parts.length + 0.62, 1, G.busW + 0.62);
  blob.position.set(0.03, 0.028, 0.05);
  blob.renderOrder = 1;
  g.userData = { inner, bodyMat, length: parts.length, top: parts.top };
  return g;
}

let _blobPlane = null;
function blobPlane() {
  if (!_blobPlane) { _blobPlane = new THREE.PlaneGeometry(1, 1); _blobPlane.rotateX(-Math.PI / 2); }
  return _blobPlane;
}

let _blobTex = null;
/** 가장자리가 흐린 둥근 사각형 (접지 그림자용) */
export function blobTexture() {
  if (_blobTex) return _blobTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  ctx.shadowColor = '#fff';
  ctx.shadowBlur = 14;
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.roundRect(22, 22, 84, 84, 20);
  ctx.fill();
  ctx.fill();
  _blobTex = new THREE.CanvasTexture(c);
  return _blobTex;
}

// ───────────── 장치(기믹) ─────────────
// 길이 방향 = +X (버스와 같다). 모양마다 지오메트리를 한 번만 만들어 함께 쓴다.

const propCache = new Map();
function propMesh(key, build, material, cast = true) {
  let geo = propCache.get(key);
  if (!geo) { geo = merge(build()); propCache.set(key, geo); }
  const m = new THREE.Mesh(geo, material);
  m.castShadow = cast;
  m.receiveShadow = true;
  m.userData.sharedGeometry = true;
  m.userData.sharedMaterial = true;
  return m;
}

/** 화단: 칸 하나를 차지하는 나무 틀에 덤불과 꽃. 치울 수 없는 장애물 */
export function makePlanter(len) {
  return propMesh('planter' + len, () => {
    const L = len - 0.2, W = 0.8;
    const parts = [
      tint(part(new RoundedBoxGeometry(L, 0.3, W, 4, 0.09), 0, 0.15, 0), 0xc17a45),             // 나무 틀
      tint(part(new RoundedBoxGeometry(L - 0.14, 0.08, W - 0.14, 3, 0.03), 0, 0.29, 0), 0x70492c), // 흙
    ];
    const n = len === 2 ? 5 : 8;
    for (let i = 0; i < n; i++) {
      const x = -L / 2 + 0.3 + ((L - 0.6) * i) / (n - 1);
      const z = i % 2 ? 0.14 : -0.14;
      const r = 0.2 + 0.03 * ((i * 7) % 3);
      parts.push(tint(part(new THREE.IcosahedronGeometry(r, 1), x, 0.33 + r * 0.5, z), i % 3 === 1 ? 0x45c25a : 0x2fa647));
    }
    const petals = [0xff6fae, 0xffd640, 0xffffff];
    for (let i = 0; i < n + 3; i++) {
      const x = -L / 2 + 0.26 + (L - 0.52) * ((i * 0.618) % 1);
      const z = (((i * 0.37) % 1) - 0.5) * (W - 0.34);
      parts.push(tint(part(new THREE.SphereGeometry(0.065, 8, 6), x, 0.62 + 0.05 * (i % 2), z), petals[i % 3]));
    }
    return parts;
  }, sharedMaterials().prop);
}

let _hazard = null;
/** 노랑·검정 빗금 (공사 중인 칸의 바닥) */
function hazardTexture() {
  if (_hazard) return _hazard;
  const S = 64, P = 32;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffcf33';
  ctx.fillRect(0, 0, S, S);
  ctx.fillStyle = '#2a2d44';
  for (let k = -S; k < S * 2; k += P) {
    ctx.beginPath();
    ctx.moveTo(k, 0); ctx.lineTo(k + P / 2, 0); ctx.lineTo(k + P / 2 - S, S); ctx.lineTo(k - S, S);
    ctx.closePath();
    ctx.fill();
  }
  _hazard = canvasTexture(c, true);
  return _hazard;
}

/** 공사 중: 빗금 바닥 + 줄무늬 가로막 + 고깔 둘. 버스가 정해진 수만큼 떠나면 치워진다 */
export function makeWorkZone(len) {
  const g = new THREE.Group();
  const floor = new THREE.Mesh(flatRoundedRect(len - 0.1, 0.9, 0.15), new THREE.MeshBasicMaterial({ map: hazardTexture(), transparent: true, opacity: 0.9, depthWrite: false }));
  floor.position.y = 0.027;
  floor.renderOrder = 1;
  g.add(floor);
  g.add(propMesh('work' + len, () => {
    const parts = [];
    const ex = len / 2 - 0.4;
    for (const s of [-1, 1]) {
      parts.push(tint(part(new THREE.BoxGeometry(0.34, 0.04, 0.34), s * ex, 0.02, 0), 0xe0600f));        // 고깔 받침
      parts.push(tint(part(new THREE.ConeGeometry(0.14, 0.44, 14), s * ex, 0.26, 0), 0xff7a1a));         // 고깔
      parts.push(tint(part(new THREE.CylinderGeometry(0.062, 0.094, 0.1, 14), s * ex, 0.27, 0), 0xffffff)); // 흰 띠
    }
    // 가로막: 주황·흰 줄무늬 널빤지와 다리
    const bl = len - 1.36, seg = 5;
    for (let i = 0; i < seg; i++) {
      parts.push(tint(part(new THREE.BoxGeometry(bl / seg + 0.002, 0.13, 0.24), -bl / 2 + (bl * (i + 0.5)) / seg, 0.34, 0), i % 2 ? 0xffffff : 0xff7a1a));
    }
    for (const s of [-1, 1]) parts.push(tint(part(new THREE.BoxGeometry(0.06, 0.3, 0.3), s * (bl / 2 - 0.05), 0.15, 0), 0x565b72));
    return parts;
  }, sharedMaterials().prop));
  return g;
}

/** 얼음 덩어리: 버스를 통째로 감싼다. 재질은 덩어리마다 따로 둔다 (녹을 때 흐려지게) */
export function makeIce(len) {
  const L = busLength(len) + 0.2, H = G.busH + 0.26, W = G.busW + 0.2;
  const g = new THREE.Group();
  let geo = propCache.get('ice' + len);
  if (!geo) { geo = new RoundedBoxGeometry(L, H, W, 3, 0.13); propCache.set('ice' + len, geo); }
  const mat = new THREE.MeshPhysicalMaterial({ color: 0xb5e4ff, transparent: true, opacity: 0.3, roughness: 0.12, metalness: 0, clearcoat: 0.7, clearcoatRoughness: 0.1, envMap: ENV, envMapIntensity: 0.45, depthWrite: false });
  const block = new THREE.Mesh(geo, mat);
  block.position.y = G.busY + H / 2 - 0.05;
  block.renderOrder = 3;
  block.userData.sharedGeometry = true;
  g.add(block);
  // 서리: 모서리에 얹힌 흰 얼음 조각 (윤곽이 또렷해진다)
  const frost = propMesh('frost' + len, () => {
    const parts = [];
    const top = G.busY + H - 0.06;
    const spots = [[L / 2 - 0.16, W / 2 - 0.12, 0.13], [-L / 2 + 0.2, -W / 2 + 0.14, 0.15], [L / 2 - 0.5, -W / 2 + 0.1, 0.09], [-L / 2 + 0.55, W / 2 - 0.1, 0.1], [0.1, W / 2 - 0.06, 0.08]];
    for (const [x, z, r] of spots) parts.push(tint(part(new THREE.IcosahedronGeometry(r, 0), x, top, z, 0.4, x * 3, 0.2), 0xf4fbff));
    return parts;
  }, sharedMaterials().prop, false);
  g.add(frost);
  g.userData.fadeMaterial = mat;
  return g;
}

/** 자물쇠가 걸린 버스: 차체를 묶은 쇠사슬 두 줄과 자물쇠 (k = 짝 번호 → 자물쇠 색) */
export function makeChains(len, k = 1) {
  const col = keyColor(k);
  return propMesh('chain' + len + '-' + col, () => {
    const L = busLength(len), W = G.busW, H = G.busH, Y = G.busY;
    const parts = [];
    for (const x of [L / 2 - 0.4, -L / 2 + 0.4]) parts.push(tint(part(new RoundedBoxGeometry(0.11, H + 0.1, W + 0.1, 2, 0.04), x, Y + H / 2 + 0.02, 0), 0x4a4f66));
    // 뒤쪽 사슬 위에 얹힌 자물쇠
    const x = -L / 2 + 0.4, y = Y + H + 0.1;
    parts.push(tint(part(new RoundedBoxGeometry(0.2, 0.08, 0.26, 2, 0.03), x, y, 0.03), col));
    parts.push(tint(part(new THREE.TorusGeometry(0.075, 0.026, 6, 14, Math.PI), x, y, -0.1, Math.PI / 2, 0, Math.PI), 0x8f95ab));
    return parts;
  }, sharedMaterials().metal);
}

/** 열쇠 버스: 지붕 뒤쪽에 가로로 놓인 열쇠 (k = 짝 번호 → 열쇠 색) */
export function makeKey(len, k = 1) {
  const col = keyColor(k);
  return propMesh('key' + len + '-' + col, () => {
    const L = busLength(len);
    const x = -L / 2 + (len === 3 ? 0.34 : 0.3), y = G.busY + G.busH + (len === 3 ? 0.16 : 0.1);
    return [
      tint(part(new THREE.TorusGeometry(0.095, 0.036, 8, 18), x, y, -0.16, Math.PI / 2, 0, 0), col), // 손잡이 고리
      tint(part(new THREE.BoxGeometry(0.06, 0.05, 0.36), x, y, 0.11), col),                           // 몸통
      tint(part(new THREE.BoxGeometry(0.11, 0.05, 0.06), x + 0.07, y, 0.17), col),                    // 이
      tint(part(new THREE.BoxGeometry(0.09, 0.05, 0.05), x + 0.06, y, 0.265), col),
    ];
  }, sharedMaterials().metal);
}

// ───────────── 승객 ─────────────

let personGeo = null;
/** 통통한 사람 한 명. 발바닥 y = 0, 앞 = +Z */
export function personGeometry() {
  if (personGeo) return personGeo;
  const parts = [];
  parts.push(part(new THREE.CapsuleGeometry(0.112, 0.09, 4, 10), 0, 0.225, 0)); // 몸통
  parts.push(part(new THREE.SphereGeometry(0.124, 12, 9), 0, 0.452, 0)); // 머리
  for (const s of [-1, 1]) {
    parts.push(part(new THREE.CapsuleGeometry(0.05, 0.05, 2, 6), s * 0.056, 0.07, 0)); // 다리
    parts.push(part(new THREE.CapsuleGeometry(0.04, 0.09, 2, 6), s * 0.128, 0.24, 0, 0, 0, s * 0.2)); // 팔
  }
  personGeo = merge(parts);
  return personGeo;
}

export function personMaterial() {
  return new THREE.MeshPhysicalMaterial({ roughness: 0.36, metalness: 0, clearcoat: 0.5, clearcoatRoughness: 0.2, envMap: ENV, envMapIntensity: 0.22 });
}

export function railMaterial() {
  return new THREE.MeshPhysicalMaterial({ color: SCENE.rail, roughness: 0.35, clearcoat: 0.4, clearcoatRoughness: 0.25, envMap: ENV, envMapIntensity: 0.15 });
}

// ───────────── 바닥 무늬 ─────────────

const hex = (c) => '#' + new THREE.Color(c).getHexString();

function canvasTexture(c, repeat = false) {
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** 광장 타일 한 장 (밝은 줄눈) */
export function tileTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = hex(SCENE.plazaLine);
  ctx.fillRect(0, 0, 256, 256);
  const g = ctx.createLinearGradient(0, 0, 256, 256);
  g.addColorStop(0, '#d6dce6');
  g.addColorStop(1, '#cdd3de');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.roundRect(5, 5, 246, 246, 5);
  ctx.fill();
  return canvasTexture(c, true);
}

/** 아래 화면 바닥: 가운데가 살짝 밝은 단색 */
export function floorTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(128, 118, 20, 128, 128, 180);
  g.addColorStop(0, '#cfd4e0');
  g.addColorStop(1, '#bcc3d2');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  return canvasTexture(c);
}

/** 슬롯 패드. kind: 'open' 열림 / 'plus' 더하기로 열 수 있음 / 'lock' 잠김 */
export function padTexture(kind) {
  const c = document.createElement('canvas');
  c.width = 160; c.height = 368;
  const ctx = c.getContext('2d');
  const rr = () => { ctx.beginPath(); ctx.roundRect(10, 10, 140, 348, 34); };
  if (kind === 'open') {
    rr();
    const g = ctx.createLinearGradient(0, 0, 0, 368);
    g.addColorStop(0, '#a9acc2');
    g.addColorStop(1, '#9c9fb7');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(205,208,224,0.95)';
    ctx.stroke();
  } else {
    rr();
    ctx.fillStyle = 'rgba(104,107,134,0.6)';
    ctx.fill();
    ctx.setLineDash([20, 13]);
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(196,200,220,0.95)';
    ctx.stroke();
    ctx.setLineDash([]);
    if (kind === 'plus') {
      const cx = 80, cy = 184, a = 30;
      ctx.lineCap = 'round';
      const cross = () => { ctx.beginPath(); ctx.moveTo(cx - a, cy); ctx.lineTo(cx + a, cy); ctx.moveTo(cx, cy - a); ctx.lineTo(cx, cy + a); ctx.stroke(); };
      ctx.strokeStyle = '#11662a'; ctx.lineWidth = 34; cross();
      ctx.strokeStyle = '#2fd04e'; ctx.lineWidth = 22; cross();
      ctx.strokeStyle = 'rgba(190,255,200,0.75)'; ctx.lineWidth = 6;
      ctx.beginPath(); ctx.moveTo(cx - a + 4, cy - 6); ctx.lineTo(cx - 8, cy - 6); ctx.stroke();
    }
  }
  return canvasTexture(c);
}

/** 하차장 패드: 노란 점선 + 아래로 향한 갈매기 무늬 */
export function bayPadTexture() {
  const c = document.createElement('canvas');
  c.width = 160; c.height = 440;
  const ctx = c.getContext('2d');
  ctx.beginPath(); ctx.roundRect(10, 10, 140, 420, 34);
  ctx.fillStyle = 'rgba(255,205,40,0.2)';
  ctx.fill();
  ctx.setLineDash([22, 14]);
  ctx.lineWidth = 7;
  ctx.strokeStyle = 'rgba(255,214,64,1)';
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(255,226,120,0.95)';
  ctx.lineWidth = 11;
  for (const y of [150, 220, 290]) {
    ctx.beginPath(); ctx.moveTo(50, y - 18); ctx.lineTo(80, y + 16); ctx.lineTo(110, y - 18); ctx.stroke();
  }
  return canvasTexture(c);
}
