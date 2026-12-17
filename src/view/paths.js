// 바닥(x,z) 위의 주행 경로: 꺾이는 곳을 둥글게 깎은 폴리라인

/** 꺾이는 점마다 반지름 radius의 호를 넣는다 → 촘촘한 점 목록 [[x,z], ...] */
export function fillet(points, radius = 0.55, step = 0.07) {
  const pts = dedupe(points);
  if (pts.length < 3) return pts;
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const A = out[out.length - 1];
    const B = pts[i];
    const C = pts[i + 1];
    const v1x = A[0] - B[0], v1z = A[1] - B[1];
    const v2x = C[0] - B[0], v2z = C[1] - B[1];
    const l1 = Math.hypot(v1x, v1z), l2 = Math.hypot(v2x, v2z);
    if (l1 < 1e-6 || l2 < 1e-6) continue;
    const u1x = v1x / l1, u1z = v1z / l1, u2x = v2x / l2, u2z = v2z / l2;
    const dot = Math.max(-1, Math.min(1, u1x * u2x + u1z * u2z));
    const theta = Math.acos(dot); // 두 변 사이의 각
    if (theta > Math.PI - 0.02 || theta < 0.02) { out.push(B); continue; }
    const t = Math.tan(theta / 2);
    // 다음 꼭짓점의 호와 겹치지 않도록 뒤쪽 변은 절반까지만 쓴다
    const lastSeg = i === pts.length - 2;
    const d = Math.min(radius / t, l1 * 0.999, lastSeg ? l2 * 0.999 : l2 / 2);
    const r = d * t;
    const sx = B[0] + u1x * d, sz = B[1] + u1z * d;
    const ex = B[0] + u2x * d, ez = B[1] + u2z * d;
    let bx = u1x + u2x, bz = u1z + u2z;
    const bl = Math.hypot(bx, bz);
    bx /= bl; bz /= bl;
    const h = r / Math.sin(theta / 2);
    const cx = B[0] + bx * h, cz = B[1] + bz * h;
    let a0 = Math.atan2(sz - cz, sx - cx);
    let a1 = Math.atan2(ez - cz, ex - cx);
    let da = a1 - a0;
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    const n = Math.max(3, Math.ceil((Math.abs(da) * r) / step));
    out.push([sx, sz]);
    for (let k = 1; k < n; k++) {
      const a = a0 + (da * k) / n;
      out.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
    }
    out.push([ex, ez]);
  }
  out.push(pts[pts.length - 1]);
  return dedupe(out);
}

function dedupe(points) {
  const out = [];
  for (const p of points) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-4) out.push(p);
  }
  return out;
}

/** 수직으로 나란한 두 점을 S자로 잇는 점 목록 (옆으로 조금만 옮겨 갈 때) */
export function sCurve(a, b, n = 14) {
  const out = [];
  const dz = b[1] - a[1];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const mt = 1 - t;
    // 양 끝 접선이 z축과 나란한 3차 베지어
    const x = mt * mt * mt * a[0] + 3 * mt * mt * t * a[0] + 3 * mt * t * t * b[0] + t * t * t * b[0];
    const z = mt * mt * mt * a[1] + 3 * mt * mt * t * (a[1] + dz * 0.5) + 3 * mt * t * t * (b[1] - dz * 0.5) + t * t * t * b[1];
    out.push([x, z]);
  }
  return out;
}

export class Path {
  constructor(points) {
    this.pts = dedupe(points);
    this.cum = [0];
    for (let i = 1; i < this.pts.length; i++) {
      const a = this.pts[i - 1], b = this.pts[i];
      this.cum.push(this.cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    this.length = this.cum[this.cum.length - 1];
  }

  /** 거리 s 지점 → { x, z, tx, tz } (tx,tz = 진행 방향 단위벡터) */
  at(s, out = {}) {
    const pts = this.pts, cum = this.cum;
    if (pts.length === 1) { out.x = pts[0][0]; out.z = pts[0][1]; out.tx = 1; out.tz = 0; return out; }
    s = Math.max(0, Math.min(this.length, s));
    let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= s) lo = mid; else hi = mid;
    }
    const a = pts[lo], b = pts[hi];
    const seg = cum[hi] - cum[lo] || 1;
    const t = (s - cum[lo]) / seg;
    out.x = a[0] + (b[0] - a[0]) * t;
    out.z = a[1] + (b[1] - a[1]) * t;
    out.tx = (b[0] - a[0]) / seg;
    out.tz = (b[1] - a[1]) / seg;
    return out;
  }
}

export const ease = {
  linear: (t) => t,
  inOut: (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  out: (t) => 1 - (1 - t) * (1 - t),
  outCubic: (t) => 1 - Math.pow(1 - t, 3),
  in: (t) => t * t,
  outBack: (t) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); },
};

/** 가속 구간 a, 감속 구간 b (0~1 비율)를 가진 사다리꼴 속도 곡선 */
export function trapezoid(a = 0.2, b = 0.25) {
  const v = 1 / (1 - a / 2 - b / 2);
  return (t) => {
    if (t < a) return (v * t * t) / (2 * a);
    if (t > 1 - b) { const u = 1 - t; return 1 - (v * u * u) / (2 * b); }
    return v * (t - a / 2);
  };
}
