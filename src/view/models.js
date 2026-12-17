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

const busGeoCache = new Map();

/** 길이(칸)에 따른 버스 부품 지오메트리. 차체 앞 = +X, 바닥 y = 0 */
export function busGeometry(len) {
  if (busGeoCache.has(len)) return busGeoCache.get(len);
  const L = busLength(len), W = G.busW, H = G.busH, Y = G.busY;
  const cy = Y + H / 2;
  const top = Y + H;

  // 차체 + 창틀 기둥 (버스 색)
  const body = [part(new RoundedBoxGeometry(L, H, W, 6, 0.17), 0, cy, 0)];
  const winY = Y + H * 0.615, winH = 0.2;
  const sideLen = L - 0.5;
  const nWin = len === 2 ? 3 : 5;
  for (let i = 1; i < nWin; i++) {
    const x = -sideLen / 2 + (sideLen * i) / nWin - 0.02;
    for (const s of [-1, 1]) body.push(part(new THREE.BoxGeometry(0.055, winH + 0.03, 0.03), x, winY, s * (W / 2 - 0.002)));
  }

  // 아래쪽 띠 · 범퍼 (버스 색보다 어둡게)
  const skirt = [part(new RoundedBoxGeometry(L + 0.014, 0.17, W + 0.014, 4, 0.075), 0, Y + 0.09, 0)];

  // 지붕 판 (버스 색보다 밝게)
  const roofL = L - 0.34, roofW = W - 0.22;
  const roof = [part(new RoundedBoxGeometry(roofL, 0.07, roofW, 4, 0.03), -0.02, top + 0.006, 0)];
  if (len === 3) roof.push(part(new RoundedBoxGeometry(0.34, 0.07, 0.36, 3, 0.03), -roofL / 2 + 0.2, top + 0.05, 0)); // 에어컨

  // 유리
  const glass = [];
  for (const s of [-1, 1]) glass.push(part(new THREE.BoxGeometry(sideLen, winH, 0.02), -0.02, winY, s * (W / 2 - 0.006)));
  glass.push(part(new RoundedBoxGeometry(0.03, winH + 0.07, W - 0.22, 3, 0.012), L / 2 - 0.012, winY - 0.012, 0));
  glass.push(part(new RoundedBoxGeometry(0.03, winH + 0.01, W - 0.28, 3, 0.012), -L / 2 + 0.012, winY, 0));

  // 바퀴 (타이어 + 휠)
  const tires = [], hubs = [];
  const axles = len === 2 ? [L / 2 - 0.37, -L / 2 + 0.37] : [L / 2 - 0.42, -L / 2 + 0.74, -L / 2 + 0.38];
  for (const x of axles) for (const s of [-1, 1]) {
    tires.push(part(new THREE.CylinderGeometry(0.145, 0.145, 0.12, 18), x, 0.145, s * (W / 2 - 0.045), Math.PI / 2, 0, 0));
    hubs.push(part(new THREE.CylinderGeometry(0.075, 0.075, 0.13, 12), x, 0.145, s * (W / 2 - 0.045), Math.PI / 2, 0, 0));
  }

  // 전조등 · 후미등
  const lights = [], tails = [];
  for (const s of [-1, 1]) {
    lights.push(part(new RoundedBoxGeometry(0.03, 0.075, 0.15, 2, 0.012), L / 2 - 0.006, Y + 0.24, s * (W / 2 - 0.17)));
    tails.push(part(new RoundedBoxGeometry(0.03, 0.065, 0.11, 2, 0.012), -L / 2 + 0.006, Y + 0.24, s * (W / 2 - 0.15)));
  }

  // 지붕 화살표 (흰색) + 테두리 (어두운 버스 색)
  const arrowLen = len === 2 ? 0.84 : 1.42;
  const ax = len === 3 ? 0.14 : -0.02;
  const arrow = flatArrow(arrowLen, 0.4);
  arrow.translate(ax, top + 0.05, 0);
  const arrowEdge = flatArrow(arrowLen, 0.4, 0.035);
  arrowEdge.translate(ax, top + 0.046, 0);

  const out = {
    body: merge(body), skirt: merge(skirt), roof: merge(roof), glass: merge(glass),
    tires: merge(tires), hubs: merge(hubs), lights: merge(lights), tails: merge(tails),
    arrow, arrowEdge, length: L, top: top + 0.06,
  };
  busGeoCache.set(len, out);
  return out;
}

const shared = {};
function sharedMaterials() {
  if (shared.glass) return shared;
  shared.glass = new THREE.MeshPhysicalMaterial({ color: SCENE.glass, roughness: 0.15, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.1, envMap: ENV, envMapIntensity: 0.55 });
  shared.tires = new THREE.MeshStandardMaterial({ color: SCENE.tire, roughness: 0.75 });
  shared.hubs = new THREE.MeshStandardMaterial({ color: SCENE.hub, roughness: 0.4, metalness: 0.2, envMap: ENV, envMapIntensity: 0.4 });
  shared.lights = new THREE.MeshStandardMaterial({ color: SCENE.cream, roughness: 0.3, emissive: SCENE.cream, emissiveIntensity: 0.45 });
  shared.tails = new THREE.MeshStandardMaterial({ color: SCENE.tail, roughness: 0.3, emissive: SCENE.tail, emissiveIntensity: 0.3 });
  shared.arrow = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, emissive: 0xffffff, emissiveIntensity: 0.3 });
  shared.blob = new THREE.MeshBasicMaterial({ map: blobTexture(), color: 0x161b36, transparent: true, opacity: 0.4, depthWrite: false });
  return shared;
}

const paintCache = new Map();
/** 색깔별 도장(차체·띠·지붕·화살표 테두리) — 같은 색 버스끼리 함께 쓴다 */
function paint(colorKey) {
  if (paintCache.has(colorKey)) return paintCache.get(colorKey);
  const base = new THREE.Color(PALETTE[colorKey]);
  const gloss = { roughness: 0.36, metalness: 0, clearcoat: 0.55, clearcoatRoughness: 0.2, envMap: ENV, envMapIntensity: 0.22 };
  const p = {
    skirt: new THREE.MeshPhysicalMaterial({ ...gloss, color: base.clone().multiplyScalar(0.62) }),
    roof: new THREE.MeshPhysicalMaterial({ ...gloss, color: base.clone().offsetHSL(0, 0, 0.035) }),
    edge: new THREE.MeshStandardMaterial({ color: base.clone().multiplyScalar(0.5), roughness: 0.6 }),
    gloss,
    base,
  };
  paintCache.set(colorKey, p);
  return p;
}

/** 버스 한 대 (Group). userData.inner 에 흔들림·찌그러짐 연출을 준다 */
export function makeBus(colorKey, len) {
  const geo = busGeometry(len);
  const mats = sharedMaterials();
  const pt = paint(colorKey);
  // 차체 재질만 버스마다 따로 둔다 (빨갛게 번쩍이는 연출용)
  const bodyMat = new THREE.MeshPhysicalMaterial({ ...pt.gloss, color: pt.base });
  const g = new THREE.Group();
  const inner = new THREE.Group();
  g.add(inner);
  const add = (geometry, material, cast = false) => {
    const m = new THREE.Mesh(geometry, material);
    m.castShadow = cast;
    m.userData.sharedGeometry = true;
    m.userData.sharedMaterial = true;
    inner.add(m);
    return m;
  };
  add(geo.body, bodyMat, true);
  add(geo.skirt, pt.skirt, true);
  add(geo.roof, pt.roof);
  add(geo.glass, mats.glass);
  add(geo.tires, mats.tires, true);
  add(geo.hubs, mats.hubs);
  add(geo.lights, mats.lights);
  add(geo.tails, mats.tails);
  add(geo.arrowEdge, pt.edge);
  add(geo.arrow, mats.arrow);
  // 바닥에 깔리는 부드러운 그림자 (차체 윤곽을 또렷하게 해 준다)
  const blob = new THREE.Mesh(blobPlane(), mats.blob);
  blob.scale.set(geo.length + 0.62, 1, G.busW + 0.62);
  blob.position.set(0.03, 0.012, 0.05);
  blob.userData.sharedGeometry = true;
  blob.userData.sharedMaterial = true;
  blob.renderOrder = 1;
  g.add(blob);
  g.userData = { inner, bodyMat, length: geo.length, top: geo.top };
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

// ───────────── 승객 ─────────────

let personGeo = null;
/** 통통한 사람 한 명. 발바닥 y = 0, 앞 = +Z */
export function personGeometry() {
  if (personGeo) return personGeo;
  const parts = [];
  parts.push(part(new THREE.CapsuleGeometry(0.112, 0.09, 5, 12), 0, 0.225, 0)); // 몸통
  parts.push(part(new THREE.SphereGeometry(0.124, 14, 11), 0, 0.452, 0)); // 머리
  for (const s of [-1, 1]) {
    parts.push(part(new THREE.CapsuleGeometry(0.05, 0.05, 3, 8), s * 0.056, 0.07, 0)); // 다리
    parts.push(part(new THREE.CapsuleGeometry(0.04, 0.09, 3, 8), s * 0.128, 0.24, 0, 0, 0, s * 0.2)); // 팔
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
