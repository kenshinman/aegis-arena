import * as THREE from 'three';

// Armored combatant built from primitives (original design: angular plates, horizontal visor, back reactor).

const suitMat = new THREE.MeshStandardMaterial({ color: 0x1d2129, roughness: 0.7, metalness: 0.3 });
const darkPlate = new THREE.MeshStandardMaterial({ color: 0x343a48, roughness: 0.4, metalness: 0.7 });
const visorMat = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: new THREE.Color(0xffb547), emissiveIntensity: 2.2, roughness: 0.2, metalness: 0.8 });

const shellVert = `
varying vec3 vN; varying vec3 vV;
void main(){
  vec4 mv = modelViewMatrix * vec4(position,1.0);
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;
const shellFrag = `
uniform vec3 color; uniform float intensity; uniform float time;
varying vec3 vN; varying vec3 vV;
void main(){
  float f = pow(1.0 - abs(dot(vN, vV)), 2.2);
  float bands = 0.65 + 0.35 * sin(gl_FragCoord.y * 0.6 + time * 20.0);
  gl_FragColor = vec4(color * (f * 1.8 + 0.12) * bands, (f + 0.08) * intensity);
}`;

function box(w: number, h: number, d: number, mat: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}

export class Avatar {
  root = new THREE.Group();
  private body = new THREE.Group();
  private torso = new THREE.Group();
  private head = new THREE.Group();
  private aim = new THREE.Group();
  private legL = new THREE.Group();
  private legR = new THREE.Group();
  private shinL = new THREE.Group();
  private shinR = new THREE.Group();
  private shell: THREE.Mesh;
  private shellMat: THREE.ShaderMaterial;
  private plate: THREE.MeshStandardMaterial;
  private accent: THREE.MeshBasicMaterial;
  private label: THREE.Sprite;
  private gunLancer: THREE.Group;
  private gunCarbine: THREE.Group;
  readonly muzzle = new THREE.Object3D();
  private phase = 0;
  private shieldFlash = 0;
  private dying = -1;
  protectedPulse = false;
  lastPos = new THREE.Vector3();

  constructor(public name: string, color: string) {
    this.plate = new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.55 });
    this.accent = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(2.4) });
    const plate = this.plate, accent = this.accent;

    // legs (pivot at hip)
    for (const [leg, shin, x] of [[this.legL, this.shinL, -0.14], [this.legR, this.shinR, 0.14]] as const) {
      leg.position.set(x, 0.95, 0);
      leg.add(box(0.2, 0.46, 0.24, suitMat, 0, -0.23, 0));
      leg.add(box(0.22, 0.26, 0.1, plate, 0, -0.2, -0.1)); // thigh plate
      leg.add(box(0.02, 0.18, 0.02, accent, x > 0 ? 0.11 : -0.11, -0.2, -0.08));
      shin.position.set(0, -0.47, 0);
      shin.add(box(0.19, 0.42, 0.22, plate, 0, -0.2, 0));
      shin.add(box(0.2, 0.12, 0.08, darkPlate, 0, -0.02, -0.12)); // knee pad
      shin.add(box(0.22, 0.09, 0.32, darkPlate, 0, -0.43, -0.04)); // boot
      leg.add(shin);
      this.body.add(leg);
    }

    // torso (pivot at waist)
    this.torso.position.y = 0.98;
    this.torso.add(box(0.4, 0.22, 0.26, suitMat, 0, 0.06, 0));
    this.torso.add(box(0.54, 0.46, 0.32, plate, 0, 0.36, 0));
    this.torso.add(box(0.46, 0.24, 0.08, darkPlate, 0, 0.42, -0.18)); // chest plate
    this.torso.add(box(0.3, 0.03, 0.02, accent, 0, 0.3, -0.225)); // chest light bar
    // shoulder pads
    for (const x of [-0.37, 0.37]) {
      this.torso.add(box(0.24, 0.14, 0.32, plate, x, 0.56, 0));
      this.torso.add(box(0.025, 0.025, 0.3, accent, x + Math.sign(x) * 0.12, 0.55, 0));
    }
    // back reactor
    this.torso.add(box(0.42, 0.42, 0.16, darkPlate, 0, 0.36, 0.23));
    const reactor = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.04, 16).rotateX(Math.PI / 2), accent);
    reactor.position.set(0, 0.38, 0.32);
    this.torso.add(reactor);

    // head
    this.head.position.y = 0.6;
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.17, 20, 14), plate);
    helmet.scale.set(1, 1.08, 1.12);
    helmet.position.y = 0.04;
    helmet.castShadow = true;
    this.head.add(helmet);
    this.head.add(box(0.27, 0.075, 0.12, visorMat, 0, 0.05, -0.12));
    this.head.add(box(0.035, 0.05, 0.3, darkPlate, 0, 0.2, 0)); // crest
    this.head.add(box(0.2, 0.07, 0.12, darkPlate, 0, -0.08, -0.08)); // jaw guard
    this.torso.add(this.head);

    // arms + weapon (pitch with aim)
    this.aim.position.set(0, 0.5, 0);
    const armR = box(0.13, 0.13, 0.42, suitMat, 0.28, -0.1, -0.2); armR.rotation.y = 0.25;
    const armL = box(0.13, 0.13, 0.45, suitMat, -0.18, -0.12, -0.28); armL.rotation.y = -0.55;
    this.aim.add(armR, armL);
    this.aim.add(box(0.15, 0.15, 0.2, plate, 0.3, -0.08, -0.05));
    this.aim.add(box(0.15, 0.15, 0.2, plate, -0.3, -0.08, -0.05));
    this.gunCarbine = new THREE.Group();
    this.gunCarbine.add(box(0.09, 0.13, 0.62, darkPlate, 0, 0, 0));
    this.gunCarbine.add(box(0.05, 0.14, 0.08, darkPlate, 0, -0.12, 0.05));
    this.gunCarbine.add(box(0.02, 0.03, 0.3, new THREE.MeshBasicMaterial({ color: new THREE.Color(0x3ff0ff).multiplyScalar(2) }), 0.05, 0.03, -0.05));
    this.gunLancer = new THREE.Group();
    this.gunLancer.add(box(0.13, 0.15, 0.6, new THREE.MeshStandardMaterial({ color: 0x4a3f66, metalness: 0.7, roughness: 0.3 }), 0, 0, 0));
    const coil = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xa77bff).multiplyScalar(2.5) });
    for (const z of [-0.18, -0.02, 0.14]) {
      const t = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.015, 6, 16), coil);
      t.position.z = z;
      this.gunLancer.add(t);
    }
    for (const g of [this.gunCarbine, this.gunLancer]) { g.position.set(0.14, -0.14, -0.5); this.aim.add(g); }
    this.muzzle.position.set(0.14, -0.12, -0.85);
    this.aim.add(this.muzzle);
    this.torso.add(this.aim);
    this.body.add(this.torso);
    this.root.add(this.body);

    // energy shield shell
    this.shellMat = new THREE.ShaderMaterial({
      vertexShader: shellVert, fragmentShader: shellFrag, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { color: { value: new THREE.Color(0x56e8ff) }, intensity: { value: 0 }, time: { value: 0 } },
    });
    this.shell = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), this.shellMat);
    this.shell.scale.set(0.58, 1.02, 0.46);
    this.shell.position.y = 0.97;
    this.shell.visible = false;
    this.root.add(this.shell);

    this.label = makeLabel(name, color);
    this.label.position.y = 2.25;
    this.root.add(this.label);
    this.setWeapon(0);
  }

  setName(name: string, color: string) {
    if (name === this.name) return;
    this.name = name;
    (this.label.material as THREE.SpriteMaterial).map?.dispose();
    this.root.remove(this.label);
    this.label = makeLabel(name, color);
    this.label.position.y = 2.25;
    this.root.add(this.label);
  }

  setWeapon(slot: number) {
    this.gunCarbine.visible = slot === 0;
    this.gunLancer.visible = slot === 1;
  }

  hitShield(broken: boolean) {
    this.shieldFlash = broken ? 1.6 : 1;
    this.shellMat.uniforms.color.value.set(broken ? 0xff6b5a : 0x56e8ff);
  }

  die() { this.dying = 0; }
  revive() {
    this.dying = -1;
    this.body.rotation.set(0, 0, 0);
    this.body.position.set(0, 0, 0);
    this.root.visible = true;
  }
  get isDying() { return this.dying >= 0; }

  /** pos is feet position; speed in m/s. */
  update(dt: number, pos: THREE.Vector3, yaw: number, pitch: number, onGround: boolean, sprint: boolean, time: number) {
    const moved = Math.hypot(pos.x - this.lastPos.x, pos.z - this.lastPos.z);
    const speed = dt > 0 ? Math.min(12, moved / dt) : 0;
    this.lastPos.copy(pos);
    this.root.position.copy(pos);
    this.root.rotation.y = yaw;

    if (this.dying >= 0) {
      this.dying += dt;
      const k = Math.min(1, this.dying / 0.55);
      this.body.rotation.x = k * k * 1.45;
      this.body.position.y = -k * 0.2;
      this.body.position.z = k * 0.6;
      this.label.visible = false;
      if (this.dying > 2.6) this.root.visible = false;
    } else {
      this.label.visible = true;
      this.phase += speed * dt * (sprint ? 1.5 : 1.9);
      const amp = Math.min(1, speed / 6) * (sprint ? 0.85 : 0.6);
      const swing = Math.sin(this.phase) * amp;
      if (onGround) {
        this.legL.rotation.x = swing; this.legR.rotation.x = -swing;
        this.shinL.rotation.x = Math.max(0, -Math.sin(this.phase)) * amp * 1.2;
        this.shinR.rotation.x = Math.max(0, Math.sin(this.phase)) * amp * 1.2;
      } else {
        this.legL.rotation.x = -0.5; this.legR.rotation.x = 0.2;
        this.shinL.rotation.x = 0.8; this.shinR.rotation.x = 0.4;
      }
      this.body.position.y = onGround ? Math.abs(Math.cos(this.phase)) * amp * 0.05 : 0;
      this.torso.rotation.x = sprint ? -0.25 : pitch * 0.15;
      this.head.rotation.x = pitch * 0.55;
      this.aim.rotation.x = sprint ? -0.6 : pitch * 0.85;
    }

    this.shieldFlash = Math.max(0, this.shieldFlash - dt * 3.5);
    const prot = this.protectedPulse ? 0.35 + 0.25 * Math.sin(time * 8) : 0;
    const intensity = Math.max(this.shieldFlash, prot);
    this.shell.visible = intensity > 0.01;
    this.shellMat.uniforms.intensity.value = intensity;
    this.shellMat.uniforms.time.value = time;
    if (this.protectedPulse && this.shieldFlash <= 0) this.shellMat.uniforms.color.value.set(0x9ff6ff);
  }

  dispose() {
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    this.plate.dispose();
    this.accent.dispose();
    this.shellMat.dispose();
    (this.label.material as THREE.SpriteMaterial).map?.dispose();
  }
}

function makeLabel(name: string, color: string): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const g = c.getContext('2d')!;
  g.font = '700 30px Rajdhani, "Segoe UI", system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = 6;
  g.strokeStyle = 'rgba(0,0,0,0.8)';
  g.strokeText(name, 128, 30);
  g.fillStyle = color;
  g.fillText(name, 128, 30);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  s.scale.set(1.6, 0.4, 1);
  return s;
}
