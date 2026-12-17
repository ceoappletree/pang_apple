// 승객 군중: 한 번의 드로우콜로 수백 명을 그린다 (InstancedMesh)
import * as THREE from 'three';
import { personGeometry, personMaterial } from './models.js';
import { PALETTE, G } from './config.js';

const _o = new THREE.Object3D();
const _c = new THREE.Color();

export class Crowd {
  constructor(parent, max = 520) {
    const mat = personMaterial();
    this.mesh = new THREE.InstancedMesh(personGeometry(), mat, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = false;
    this.mesh.frustumCulled = false;
    this.max = max;
    this.people = [];
    this.freeIdx = [];
    for (let i = max - 1; i >= 0; i--) this.freeIdx.push(i);
    _o.position.set(0, -50, 0);
    _o.scale.setScalar(0.0001);
    _o.updateMatrix();
    for (let i = 0; i < max; i++) {
      this.mesh.setMatrixAt(i, _o.matrix);
      this.mesh.setColorAt(i, _c.set(0xffffff));
    }
    parent.add(this.mesh);
  }

  /** 사람 한 명 추가 → person 객체 (x,z 위치, rot 바라보는 각, scale, 목표점 tx,tz) */
  add(colorKey, x, z, rot = 0) {
    if (!this.freeIdx.length) return null;
    const i = this.freeIdx.pop();
    const p = {
      i, x, z, y: 0, rot, scale: 1, lift: 0,
      tx: x, tz: z, speed: 3.2, moving: false, phase: Math.random() * 6.28,
      face: null, onArrive: null, dead: false, wobble: Math.random() * 6.28,
    };
    this.mesh.setColorAt(i, _c.set(PALETTE[colorKey]));
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.people.push(p);
    return p;
  }

  remove(p) {
    if (!p || p.dead) return;
    p.dead = true;
    _o.position.set(0, -50, 0);
    _o.scale.setScalar(0.0001);
    _o.rotation.set(0, 0, 0);
    _o.updateMatrix();
    this.mesh.setMatrixAt(p.i, _o.matrix);
    this.freeIdx.push(p.i);
  }

  clear() {
    for (const p of this.people) this.remove(p);
    this.people.length = 0;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /** 목표 지점으로 걸어가게 한다 */
  walk(p, tx, tz, speed, onArrive = null) {
    p.tx = tx; p.tz = tz;
    if (speed) p.speed = speed;
    p.onArrive = onArrive;
    p.moving = true;
  }

  update(dt, time) {
    let alive = 0;
    const people = this.people;
    for (let k = 0; k < people.length; k++) {
      const p = people[k];
      if (p.dead) continue;
      if (p.moving) {
        const dx = p.tx - p.x, dz = p.tz - p.z;
        const d = Math.hypot(dx, dz);
        const step = p.speed * dt;
        if (d <= step || d < 1e-4) {
          p.x = p.tx; p.z = p.tz;
          p.moving = false;
          const cb = p.onArrive;
          p.onArrive = null;
          if (cb) cb(p);
        } else {
          p.x += (dx / d) * step;
          p.z += (dz / d) * step;
          p.phase += step * 8.5;
          const want = Math.atan2(dx, dz);
          let da = want - p.rot;
          while (da > Math.PI) da -= Math.PI * 2;
          while (da < -Math.PI) da += Math.PI * 2;
          p.rot += da * Math.min(1, dt * 14);
        }
      } else if (p.face !== null) {
        let da = p.face - p.rot;
        while (da > Math.PI) da -= Math.PI * 2;
        while (da < -Math.PI) da += Math.PI * 2;
        p.rot += da * Math.min(1, dt * 8);
      }
      if (p.dead) continue;
      const bob = p.moving ? Math.abs(Math.sin(p.phase)) * 0.1 : Math.sin(time * 2.1 + p.wobble) * 0.012;
      _o.position.set(p.x, p.y + p.lift + bob, p.z);
      _o.rotation.set(0, p.rot, p.moving ? Math.sin(p.phase) * 0.12 : 0);
      _o.scale.setScalar(p.scale * G.person);
      _o.updateMatrix();
      this.mesh.setMatrixAt(p.i, _o.matrix);
      people[alive++] = p;
    }
    people.length = alive;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
