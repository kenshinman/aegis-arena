import * as THREE from 'three';
import { glowTexture } from './world';

interface Tracer { mesh: THREE.Mesh; glow?: THREE.Mesh; life: number; max: number }
interface Flash { sprite: THREE.Sprite; life: number; max: number; size: number }

const MAX_PARTICLES = 800;
const cylGeo = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true).rotateX(Math.PI / 2);

/** Tracers, impact flashes, sparks, muzzle lights. */
export class Effects {
  private tracers: Tracer[] = [];
  private flashes: Flash[] = [];
  private light: THREE.PointLight;
  private lightLife = 0;
  private points: THREE.Points;
  private pPos = new Float32Array(MAX_PARTICLES * 3);
  private pCol = new Float32Array(MAX_PARTICLES * 3);
  private pVel = new Float32Array(MAX_PARTICLES * 3);
  private pLife = new Float32Array(MAX_PARTICLES);
  private pBase = new Float32Array(MAX_PARTICLES * 3);
  private pNext = 0;
  private carbineMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.8, 0.45).multiplyScalar(3), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  private lancerCore = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.9, 0.85, 1).multiplyScalar(4), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  private lancerGlow = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.6, 0.35, 1).multiplyScalar(1.6), transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false });

  constructor(private scene: THREE.Scene) {
    this.light = new THREE.PointLight(0xffc27a, 0, 9, 2);
    scene.add(this.light);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.pCol, 3));
    for (let i = 0; i < MAX_PARTICLES; i++) this.pPos[i * 3 + 1] = -999;
    this.points = new THREE.Points(g, new THREE.PointsMaterial({
      size: 0.09, map: glowTexture(), vertexColors: true, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, sizeAttenuation: true,
    }));
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  tracer(from: THREE.Vector3, to: THREE.Vector3, weapon: number) {
    const len = from.distanceTo(to);
    if (len < 0.05) return;
    const mid = from.clone().add(to).multiplyScalar(0.5);
    const make = (mat: THREE.Material, r: number) => {
      const m = new THREE.Mesh(cylGeo, mat.clone());
      m.position.copy(mid);
      m.lookAt(to);
      m.scale.set(r, r, len);
      this.scene.add(m);
      return m;
    };
    if (weapon === 1) {
      this.tracers.push({ mesh: make(this.lancerCore, 0.035), glow: make(this.lancerGlow, 0.09), life: 0.4, max: 0.4 });
    } else {
      // short streak travelling along the shot reads better than a full line
      this.tracers.push({ mesh: make(this.carbineMat, 0.012), life: 0.06, max: 0.06 });
    }
  }

  muzzle(pos: THREE.Vector3, weapon: number) {
    this.flashAt(pos, weapon === 1 ? 0xc9a8ff : 0xffd38a, weapon === 1 ? 0.9 : 0.5, 0.06);
    this.light.position.copy(pos);
    this.light.color.set(weapon === 1 ? 0xb58cff : 0xffc27a);
    this.light.intensity = weapon === 1 ? 14 : 7;
    this.lightLife = 0.06;
  }

  impact(pos: THREE.Vector3, weapon: number, kind: 'world' | 'shield' | 'flesh') {
    const color = kind === 'shield' ? 0x6ff3ff : kind === 'flesh' ? 0xff5a4a : weapon === 1 ? 0xb58cff : 0xffd38a;
    this.flashAt(pos, color, weapon === 1 ? 1.4 : 0.45, weapon === 1 ? 0.25 : 0.1);
    this.burst(pos, new THREE.Color(color), weapon === 1 ? 26 : 8, weapon === 1 ? 6 : 4, 0.4);
  }

  death(pos: THREE.Vector3, color: string) {
    const c = new THREE.Color(color);
    const center = pos.clone().add(new THREE.Vector3(0, 1, 0));
    this.flashAt(center, c.getHex(), 2.6, 0.35);
    this.burst(center, c, 60, 7, 1.1);
    this.burst(center, new THREE.Color(0x6ff3ff), 30, 5, 0.8);
  }

  spawn(pos: THREE.Vector3) {
    const center = pos.clone().add(new THREE.Vector3(0, 1, 0));
    this.flashAt(center, 0x6ff3ff, 2.2, 0.4);
    this.burst(center, new THREE.Color(0x6ff3ff), 30, 3, 0.7);
  }

  private flashAt(pos: THREE.Vector3, color: number, size: number, life: number) {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: new THREE.Color(color).multiplyScalar(2), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    sprite.position.copy(pos);
    sprite.scale.setScalar(size);
    this.scene.add(sprite);
    this.flashes.push({ sprite, life, max: life, size });
  }

  private burst(pos: THREE.Vector3, color: THREE.Color, n: number, speed: number, life: number) {
    for (let k = 0; k < n; k++) {
      const i = this.pNext;
      this.pNext = (this.pNext + 1) % MAX_PARTICLES;
      this.pPos[i * 3] = pos.x; this.pPos[i * 3 + 1] = pos.y; this.pPos[i * 3 + 2] = pos.z;
      const u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, s = speed * (0.3 + Math.random() * 0.7);
      const r = Math.sqrt(1 - u * u);
      this.pVel[i * 3] = r * Math.cos(th) * s; this.pVel[i * 3 + 1] = u * s + speed * 0.3; this.pVel[i * 3 + 2] = r * Math.sin(th) * s;
      this.pLife[i] = life * (0.5 + Math.random() * 0.5);
      this.pBase[i * 3] = color.r * 2; this.pBase[i * 3 + 1] = color.g * 2; this.pBase[i * 3 + 2] = color.b * 2;
    }
  }

  update(dt: number) {
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.life -= dt;
      const k = Math.max(0, t.life / t.max);
      (t.mesh.material as THREE.MeshBasicMaterial).opacity = k;
      if (t.glow) { (t.glow.material as THREE.MeshBasicMaterial).opacity = k * 0.5; t.glow.scale.x = t.glow.scale.y = 0.09 * (1.5 - k * 0.5); }
      if (t.life <= 0) {
        for (const m of [t.mesh, t.glow]) if (m) { this.scene.remove(m); (m.material as THREE.Material).dispose(); }
        this.tracers.splice(i, 1);
      }
    }
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i];
      f.life -= dt;
      const k = Math.max(0, f.life / f.max);
      f.sprite.material.opacity = k;
      f.sprite.scale.setScalar(f.size * (1.3 - 0.3 * k));
      if (f.life <= 0) { this.scene.remove(f.sprite); f.sprite.material.dispose(); this.flashes.splice(i, 1); }
    }
    this.lightLife -= dt;
    if (this.lightLife <= 0) this.light.intensity = 0;

    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (this.pLife[i] <= 0) continue;
      this.pLife[i] -= dt;
      if (this.pLife[i] <= 0) { this.pPos[i * 3 + 1] = -999; continue; }
      this.pVel[i * 3 + 1] -= 9 * dt;
      this.pPos[i * 3] += this.pVel[i * 3] * dt;
      this.pPos[i * 3 + 1] += this.pVel[i * 3 + 1] * dt;
      this.pPos[i * 3 + 2] += this.pVel[i * 3 + 2] * dt;
      if (this.pPos[i * 3 + 1] < 0.02) { this.pPos[i * 3 + 1] = 0.02; this.pVel[i * 3 + 1] *= -0.3; }
      const k = Math.min(1, this.pLife[i] * 3);
      this.pCol[i * 3] = this.pBase[i * 3] * k; this.pCol[i * 3 + 1] = this.pBase[i * 3 + 1] * k; this.pCol[i * 3 + 2] = this.pBase[i * 3 + 2] * k;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
    this.points.geometry.attributes.color.needsUpdate = true;
  }
}
