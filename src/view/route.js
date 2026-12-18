// 주차장을 두르는 길(사각 고리) 위에서 경로를 찾는다.
// 버스는 주차 칸에서 자기 화살표 방향으로 곧장 나와 이 길에 올라탄 뒤, 길을 따라 위쪽 승강장으로 간다.

export class Ring {
  /** xl·xr = 왼쪽·오른쪽 길의 중심 x, zt·zb = 위쪽·아래쪽 길의 중심 z */
  constructor(xl, xr, zt, zb) {
    this.xl = xl; this.xr = xr; this.zt = zt; this.zb = zb;
    this.w = xr - xl; this.h = zb - zt;
    this.P = 2 * (this.w + this.h);
    // 모서리의 둘레 좌표 (왼쪽 위에서 시계 방향)
    this.corners = [0, this.w, this.w + this.h, 2 * this.w + this.h];
  }

  /** 길 위의 점 → 둘레 좌표 s (왼쪽 위 모서리에서 시계 방향으로 잰 거리) */
  sOf(x, z, side) {
    if (side === 'T') return x - this.xl;
    if (side === 'R') return this.w + (z - this.zt);
    if (side === 'B') return this.w + this.h + (this.xr - x);
    return 2 * this.w + this.h + (this.zb - z);
  }

  pointAt(s) {
    s = ((s % this.P) + this.P) % this.P;
    if (s <= this.w) return [this.xl + s, this.zt];
    if (s <= this.w + this.h) return [this.xr, this.zt + (s - this.w)];
    if (s <= 2 * this.w + this.h) return [this.xr - (s - this.w - this.h), this.zb];
    return [this.xl, this.zb - (s - 2 * this.w - this.h)];
  }

  /** 고리 안쪽의 점 (px,pz)에서 방향 (dx,dz)로 나아가 길과 만나는 점 */
  hit(px, pz, dx, dz) {
    const tx = dx > 1e-6 ? (this.xr - px) / dx : dx < -1e-6 ? (this.xl - px) / dx : Infinity;
    const tz = dz > 1e-6 ? (this.zb - pz) / dz : dz < -1e-6 ? (this.zt - pz) / dz : Infinity;
    const t = Math.max(0, Math.min(tx, tz));
    const side = tx < tz ? (dx > 0 ? 'R' : 'L') : (dz > 0 ? 'B' : 'T');
    const x = Math.max(this.xl, Math.min(this.xr, px + dx * t));
    const z = Math.max(this.zt, Math.min(this.zb, pz + dz * t));
    return { x, z, side, s: this.sOf(x, z, side), t };
  }

  /** 둘레 좌표 s 근처에서 dir(+1 시계 / −1 반시계)로 달릴 때의 진행 방향 */
  heading(s, dir) {
    // 모서리에 딱 걸리면 방금 지나온 변을 기준으로 한다
    const q = (((s - dir * 1e-4) % this.P) + this.P) % this.P;
    let v;
    if (q < this.w) v = [1, 0];
    else if (q < this.w + this.h) v = [0, 1];
    else if (q < 2 * this.w + this.h) v = [-1, 0];
    else v = [0, -1];
    return [v[0] * dir, v[1] * dir];
  }

  /** s1에서 s2까지 dir 방향으로 가는 길 → { pts: 지나는 모서리들과 끝점, len } */
  path(s1, s2, dir) {
    const P = this.P;
    const len = dir > 0 ? (((s2 - s1) % P) + P) % P : (((s1 - s2) % P) + P) % P;
    const mids = [];
    for (const c of this.corners) {
      const d = dir > 0 ? (((c - s1) % P) + P) % P : (((s1 - c) % P) + P) % P;
      if (d > 1e-6 && d < len - 1e-6) mids.push([d, c]);
    }
    mids.sort((a, b) => a[0] - b[0]);
    return { pts: [...mids.map(([, c]) => this.pointAt(c)), this.pointAt(s2)], len };
  }

  /**
   * s1에서 s2까지 가는 두 방향 중 나은 쪽을 고른다.
   *   turnIn(heading)  출발할 때 꺾는 정도에 대한 벌점 (출발 직후의 진행 방향을 받는다)
   *   turnOut(heading) 도착해서 꺾는 정도에 대한 벌점 (도착 직전의 진행 방향을 받는다)
   * → { pts, len, dir, arrive: 도착 직전 진행 방향 }
   */
  best(s1, s2, turnIn = null, turnOut = null) {
    let pick = null;
    for (const dir of [1, -1]) {
      const r = this.path(s1, s2, dir);
      const leave = this.heading(s1 + dir * 1e-3, dir);
      const arrive = this.heading(s2, dir);
      const cost = r.len + (turnIn ? turnIn(leave) : 0) + (turnOut ? turnOut(arrive) : 0);
      if (!pick || cost < pick.cost) pick = { ...r, dir, arrive, leave, cost };
    }
    return pick;
  }
}

/** 두 방향이 서로 얼마나 꺾이는지에 따른 벌점: 뒤로 꺾을수록(급회전) 먼 길을 감수한다 */
export function turnPenalty(ax, az, bx, bz) {
  const dot = ax * bx + az * bz;
  return dot < -0.1 ? 3.5 : 0;
}
