import * as THREE from 'three';
import { glowTexture } from './world';

function box(w: number, h: number, d: number, mat: THREE.Material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  return m;
}

/** First-person weapon models + procedural animation. */
export class ViewModel {
  root = new THREE.Group();
  private guns: THREE.Group[] = [];
  private muzzles: THREE.Object3D[] = [];
  private flash: THREE.Sprite;
  private flashT = 0;
  private coilMat: THREE.MeshBasicMaterial;
  private glove: THREE.MeshStandardMaterial;
  private bobPhase = 0;
  private kick = 0;
  private sway = new THREE.Vector2();
  private sprintBlend = 0;
  private slot = 0;

  constructor(scene: THREE.Scene, color: string) {
    scene.add(this.root);
    const metal = new THREE.MeshStandardMaterial({ color: 0x2c323e, metalness: 0.75, roughness: 0.35 });
    const light = new THREE.MeshStandardMaterial({ color: 0x6b7488, metalness: 0.6, roughness: 0.4 });
    const cyan = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x3ff0ff).multiplyScalar(0.9) });
    this.glove = new THREE.MeshStandardMaterial({ color, metalness: 0.5, roughness: 0.4 });
    const suit = new THREE.MeshStandardMaterial({ color: 0x1d2129, roughness: 0.8 });

    // VK-9 Pulse Carbine
    const carbine = new THREE.Group();
    carbine.add(box(0.075, 0.1, 0.44, metal, 0, 0, 0));
    carbine.add(box(0.06, 0.035, 0.3, light, 0, 0.068, -0.02));
    carbine.add(box(0.07, 0.085, 0.2, light, 0, -0.005, -0.31));
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.14, 10).rotateX(Math.PI / 2), metal);
    barrel.position.set(0, 0.01, -0.47);
    carbine.add(barrel);
    const mag = box(0.05, 0.17, 0.08, metal, 0, -0.12, -0.08); mag.rotation.x = 0.15;
    carbine.add(mag);
    carbine.add(box(0.055, 0.1, 0.18, metal, 0, -0.02, 0.29));
    carbine.add(box(0.03, 0.03, 0.05, metal, 0, 0.1, -0.06)); // sight housing
    carbine.add(box(0.012, 0.006, 0.05, cyan, 0, 0.117, -0.06)); // sight emitter
    carbine.add(box(0.004, 0.025, 0.14, cyan, 0.039, 0.01, -0.02)); // ammo strip
    carbine.add(box(0.07, 0.07, 0.11, this.glove, 0.0, -0.09, 0.08)); // right hand
    carbine.add(box(0.075, 0.07, 0.12, this.glove, -0.02, -0.06, -0.28)); // left hand
    carbine.add(box(0.08, 0.08, 0.35, suit, 0.02, -0.12, 0.3)); // forearm
    const m0 = new THREE.Object3D(); m0.position.set(0, 0.01, -0.56); carbine.add(m0);

    // Lancer Arc Cannon
    const lancer = new THREE.Group();
    const violet = new THREE.MeshStandardMaterial({ color: 0x4a3f66, metalness: 0.7, roughness: 0.3 });
    lancer.add(box(0.12, 0.13, 0.46, violet, 0, 0, 0));
    lancer.add(box(0.09, 0.05, 0.36, metal, 0, 0.085, -0.02));
    for (const x of [-0.04, 0.04]) lancer.add(box(0.025, 0.035, 0.26, light, x, 0.01, -0.34));
    this.coilMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xa77bff) });
    for (const z of [-0.16, -0.06, 0.04]) {
      const t = new THREE.Mesh(new THREE.TorusGeometry(0.072, 0.01, 8, 20), this.coilMat);
      t.position.z = z;
      lancer.add(t);
    }
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 8), this.coilMat);
    core.position.set(0, 0.01, -0.44);
    lancer.add(core);
    lancer.add(box(0.07, 0.07, 0.11, this.glove, 0, -0.1, 0.12));
    lancer.add(box(0.075, 0.07, 0.12, this.glove, -0.03, -0.07, -0.2));
    lancer.add(box(0.08, 0.08, 0.35, suit, 0.02, -0.13, 0.33));
    const m1 = new THREE.Object3D(); m1.position.set(0, 0.01, -0.5); lancer.add(m1);

    lancer.scale.setScalar(0.8);
    lancer.position.set(0.01, -0.01, -0.04);
    this.guns = [carbine, lancer];
    this.muzzles = [m0, m1];
    for (const g of this.guns) this.root.add(g);

    this.flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: 0xffd38a, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    this.flash.visible = false;
    this.root.add(this.flash);
    this.setSlot(0);
  }

  setColor(color: string) { this.glove.color.set(color); }

  setSlot(slot: number) {
    this.slot = slot;
    this.guns.forEach((g, i) => (g.visible = i === slot));
  }

  /** World-space-free muzzle position in the viewmodel camera frame. */
  muzzleLocal(out: THREE.Vector3) {
    return this.muzzles[this.slot].getWorldPosition(out);
  }

  fire() {
    this.kick = this.slot === 1 ? 1.6 : 0.55;
    this.flashT = this.slot === 1 ? 0.09 : 0.045;
    const m = this.muzzles[this.slot];
    this.guns[this.slot].updateMatrix();
    this.flash.position.copy(m.position).applyMatrix4(this.guns[this.slot].matrix);
    const s = this.slot === 1 ? 0.35 : 0.22;
    this.flash.scale.setScalar(s * (0.8 + Math.random() * 0.5));
    (this.flash.material as THREE.SpriteMaterial).color.set(this.slot === 1 ? 0xc9a8ff : 0xffd38a);
    this.flash.material.rotation = Math.random() * Math.PI;
  }

  update(dt: number, p: {
    speed: number; sprint: boolean; onGround: boolean; look: [number, number];
    reload: number; reloadTotal: number; switchT: number; cooldown: number; visible: boolean;
  }) {
    this.root.visible = p.visible;
    const moving = p.onGround ? Math.min(1, p.speed / 6) : 0;
    this.bobPhase += dt * (p.sprint ? 13 : 9) * (moving > 0.05 ? 1 : 0);
    this.sprintBlend += ((p.sprint ? 1 : 0) - this.sprintBlend) * (1 - Math.exp(-dt * 10));
    this.kick *= Math.exp(-dt * (this.slot === 1 ? 7 : 18));
    this.sway.x += (-p.look[0] * 0.0006 - this.sway.x) * (1 - Math.exp(-dt * 8));
    this.sway.y += (p.look[1] * 0.0006 - this.sway.y) * (1 - Math.exp(-dt * 8));
    this.sway.clampScalar(-0.05, 0.05);

    const bobX = Math.sin(this.bobPhase) * 0.012 * moving;
    const bobY = -Math.abs(Math.cos(this.bobPhase)) * 0.012 * moving;
    const reloadK = p.reload > 0 ? Math.sin(Math.PI * (1 - p.reload / p.reloadTotal)) : 0;
    const switchK = Math.min(1, p.switchT / 0.35);

    this.root.position.set(
      0.2 + bobX + this.sway.x + this.sprintBlend * 0.04,
      -0.2 + bobY + this.sway.y - reloadK * 0.08 - switchK * 0.25 - this.sprintBlend * 0.04,
      -0.38 + this.kick * 0.05,
    );
    this.root.rotation.set(
      this.kick * 0.07 - reloadK * 0.6 - this.sprintBlend * 0.35 - switchK * 0.6,
      this.sprintBlend * 0.55 + reloadK * 0.3,
      this.sprintBlend * 0.25 - reloadK * 0.4,
    );

    this.flashT -= dt;
    this.flash.visible = this.flashT > 0;
    // lancer coils dim after a shot and glow back up as it recharges
    const charge = this.slot === 1 ? 1 - Math.min(1, p.cooldown / 0.85) : 1;
    const c = 0.2 + charge * 0.7;
    this.coilMat.color.setRGB(0.65 * c, 0.48 * c, 1.0 * c);
  }
}
