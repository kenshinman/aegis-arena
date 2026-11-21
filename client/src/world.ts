import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ARENA, Box, Ramp } from '../../shared/map';

export class World {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  vmScene = new THREE.Scene();
  vmCamera = new THREE.PerspectiveCamera(58, 1, 0.01, 10);
  composer: EffectComposer;
  private bloom: UnrealBloomPass;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.camera = new THREE.PerspectiveCamera(85, 1, 0.05, 600);
    this.camera.rotation.order = 'YXZ';
    this.scene.fog = new THREE.FogExp2(0x1a2240, 0.0065);

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    const vmPass = new RenderPass(this.vmScene, this.vmCamera);
    vmPass.clear = false;
    vmPass.clearDepth = true;
    this.composer.addPass(vmPass);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.55, 0.45, 0.9);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.buildSky();
    this.buildLights();
    this.buildArena();
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.vmCamera.aspect = w / h;
    this.vmCamera.updateProjectionMatrix();
  }

  setFov(fov: number) {
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
  }

  render() { this.composer.render(); }

  // ------------------------------------------------------------------ sky
  private buildSky() {
    const geo = new THREE.SphereGeometry(400, 32, 16);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { sunDir: { value: new THREE.Vector3(0.5, 0.25, -0.8).normalize() } },
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `
        varying vec3 vDir; uniform vec3 sunDir;
        float hash(vec3 p){ p = fract(p*0.3183099+.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
        void main(){
          float h = vDir.y;
          vec3 top = vec3(0.02,0.03,0.09);
          vec3 mid = vec3(0.10,0.12,0.30);
          vec3 hor = vec3(0.95,0.45,0.28);
          vec3 col = mix(mid, top, smoothstep(0.05, 0.6, h));
          col = mix(hor, col, smoothstep(-0.08, 0.22, h));
          col = mix(col, vec3(0.05,0.06,0.12), smoothstep(0.0, -0.4, h));
          float s = max(dot(vDir, sunDir), 0.0);
          col += vec3(1.0,0.6,0.35) * pow(s, 400.0) * 3.0 + vec3(1.0,0.5,0.3) * pow(s, 12.0) * 0.35;
          vec3 cell = floor(vDir * 220.0);
          float star = step(0.9975, hash(cell)) * smoothstep(0.1, 0.5, h);
          col += vec3(star) * 1.4;
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    this.scene.add(new THREE.Mesh(geo, mat));

    // a large ringed gas giant on the horizon (original scenery)
    const planet = new THREE.Mesh(
      new THREE.SphereGeometry(60, 48, 32),
      new THREE.MeshBasicMaterial({ color: 0x2a3b78, fog: false }),
    );
    planet.position.set(-230, 70, -300);
    planet.scale.setScalar(0.7);
    const glow = new THREE.Mesh(new THREE.SphereGeometry(64, 48, 32), new THREE.MeshBasicMaterial({ color: 0x5f8dff, transparent: true, opacity: 0.18, fog: false, side: THREE.BackSide }));
    planet.add(glow);
    const band = new THREE.Mesh(new THREE.TorusGeometry(95, 3, 2, 96), new THREE.MeshBasicMaterial({ color: 0x9fc4ff, transparent: true, opacity: 0.35, fog: false }));
    band.rotation.set(1.2, 0.3, 0.2);
    planet.add(band);
    this.scene.add(planet);

    // floating rock islands below / around the arena
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x2b2f3d, roughness: 0.95, flatShading: true });
    const rnd = mulberry(7);
    for (let i = 0; i < 26; i++) {
      const r = 3 + rnd() * 9;
      const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 0), rockMat);
      const a = rnd() * Math.PI * 2, d = 70 + rnd() * 140;
      rock.position.set(Math.cos(a) * d, -20 - rnd() * 60 + (d > 120 ? 30 : 0), Math.sin(a) * d);
      rock.scale.y = 0.5 + rnd() * 0.8;
      rock.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3);
      this.scene.add(rock);
    }
  }

  private buildLights() {
    this.scene.add(new THREE.HemisphereLight(0xa9c4ff, 0x3a3040, 1.9));
    const sun = new THREE.DirectionalLight(0xffd2a8, 2.4);
    sun.position.set(40, 60, -55);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const c = sun.shadow.camera;
    c.left = -50; c.right = 50; c.top = 50; c.bottom = -50; c.near = 10; c.far = 180;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.04;
    this.scene.add(sun);

    const glow = (color: number, x: number, y: number, z: number, intensity: number, dist: number) => {
      const l = new THREE.PointLight(color, intensity, dist, 1.6);
      l.position.set(x, y, z);
      this.scene.add(l);
    };
    glow(0x3ff0ff, 0, 8, 0, 30, 24);
    glow(0xff8a3c, -30, 8, 0, 25, 22);
    glow(0xff8a3c, 30, 8, 0, 25, 22);
    glow(0x9a6bff, 0, 5, -30, 20, 20);
    glow(0x9a6bff, 0, 5, 30, 20, 20);

    // viewmodel lighting
    this.vmScene.add(new THREE.HemisphereLight(0xbfd8ff, 0x302838, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(1, 2, 1);
    this.vmScene.add(key);
  }

  // ------------------------------------------------------------------ arena
  private buildArena() {
    const half = ARENA.half;
    const panel = panelTexture();
    const floorTex = floorTexture();
    floorTex.repeat.set(half / 4, half / 4);
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(half * 2, half * 2).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.55, metalness: 0.35 }),
    );
    floor.receiveShadow = true;
    this.scene.add(floor);

    // underside of the floating arena slab
    const slab = new THREE.Mesh(
      new THREE.CylinderGeometry(half * 1.45, half * 0.6, 14, 8, 1).rotateY(Math.PI / 8),
      new THREE.MeshStandardMaterial({ color: 0x1b1f2b, roughness: 0.9, flatShading: true }),
    );
    slab.position.y = -7.05;
    this.scene.add(slab);

    const mats = {
      wall: new THREE.MeshStandardMaterial({ map: panel, color: 0x5a6378, roughness: 0.6, metalness: 0.5 }),
      platform: new THREE.MeshStandardMaterial({ map: panel, color: 0x7a8296, roughness: 0.5, metalness: 0.55 }),
      cover: new THREE.MeshStandardMaterial({ map: panel, color: 0xa4acbd, roughness: 0.55, metalness: 0.3 }),
      pillar: new THREE.MeshStandardMaterial({ map: panel, color: 0x4c5468, roughness: 0.45, metalness: 0.6 }),
      bridge: new THREE.MeshStandardMaterial({ map: panel, color: 0x8890a6, roughness: 0.4, metalness: 0.6 }),
      floor: new THREE.MeshStandardMaterial({ color: 0x333a4a }),
    };
    const trimCyan = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x3ff0ff).multiplyScalar(1.6) });
    const trimAmber = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff8a3c).multiplyScalar(1.6) });
    const trimViolet = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xa77bff).multiplyScalar(1.6) });

    for (const b of ARENA.boxes) {
      const mesh = new THREE.Mesh(boxGeometry(b), mats[b.kind]);
      mesh.castShadow = b.kind !== 'wall';
      mesh.receiveShadow = true;
      this.scene.add(mesh);
      const trim = b.kind === 'platform' || b.kind === 'bridge' ? trimAmber : b.kind === 'pillar' ? trimViolet : trimCyan;
      this.addTrim(b, trim);
    }
    // ramps are rendered double-sided so face winding never matters (three flips normals for back faces)
    const rampMat = mats.platform.clone();
    rampMat.side = THREE.DoubleSide;
    for (const r of ARENA.ramps) {
      const mesh = new THREE.Mesh(rampGeometry(r), rampMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.scene.add(mesh);
      this.addRampTrim(r, trimAmber);
    }

    // glowing floor emblems at the north/south bases
    for (const z of [-32, 32]) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(2.2, 2.5, 6).rotateX(-Math.PI / 2), trimViolet);
      ring.position.set(0, 0.02, z);
      this.scene.add(ring);
    }
  }

  private addTrim(b: Box, mat: THREE.Material) {
    const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max;
    const t = 0.07;
    const add = (w: number, h: number, d: number, x: number, y: number, z: number) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      this.scene.add(m);
    };
    if (b.kind === 'wall') {
      // horizontal light band on the inner face
      const inner = (x: number, z: number) => x * x + z * z; // pick face closer to centre
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      if (x1 - x0 > z1 - z0) {
        const z = inner(0, z0) < inner(0, z1) ? z0 - 0.01 : z1 + 0.01;
        add(x1 - x0, 0.12, 0.02, cx, 3.2, z);
        add(x1 - x0, 0.06, 0.02, cx, 0.4, z);
      } else {
        const x = inner(x0, 0) < inner(x1, 0) ? x0 - 0.01 : x1 + 0.01;
        add(0.02, 0.12, z1 - z0, x, 3.2, cz);
        add(0.02, 0.06, z1 - z0, x, 0.4, cz);
      }
      return;
    }
    if (b.kind === 'pillar') {
      for (const [x, z] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) add(t, y1 - y0, t, x, (y0 + y1) / 2, z);
      return;
    }
    // top edges
    add(x1 - x0, t, t, (x0 + x1) / 2, y1, z0);
    add(x1 - x0, t, t, (x0 + x1) / 2, y1, z1);
    add(t, t, z1 - z0, x0, y1, (z0 + z1) / 2);
    add(t, t, z1 - z0, x1, y1, (z0 + z1) / 2);
    if (b.kind === 'bridge') {
      add(x1 - x0, t, t, (x0 + x1) / 2, y0, z0);
      add(x1 - x0, t, t, (x0 + x1) / 2, y0, z1);
    }
  }

  private addRampTrim(r: Ramp, mat: THREE.Material) {
    const len = r.axis === 'x' ? r.x1 - r.x0 : r.z1 - r.z0;
    const rise = r.h0 - r.h1;
    const slopeLen = Math.hypot(len, rise);
    const angle = Math.atan2(rise, len);
    for (const side of [0, 1]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, slopeLen), mat);
      const midH = (r.h0 + r.h1) / 2 + 0.02;
      if (r.axis === 'z') {
        m.position.set(side ? r.x1 : r.x0, midH, (r.z0 + r.z1) / 2);
        m.rotation.x = Math.sign(r.to - r.from) * angle;
      } else {
        m.position.set((r.x0 + r.x1) / 2, midH, side ? r.z1 : r.z0);
        m.rotation.y = Math.PI / 2;
        m.rotation.x = -Math.sign(r.to - r.from) * angle;
      }
      this.scene.add(m);
    }
  }
}

// ------------------------------------------------------------------ helpers
function boxGeometry(b: Box): THREE.BufferGeometry {
  const w = b.max[0] - b.min[0], h = b.max[1] - b.min[1], d = b.max[2] - b.min[2];
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2);
  // world-scale UVs (1 texture tile = 2 m)
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    const face = Math.floor(i / 4);
    const [su, sv] = face < 2 ? [d, h] : face < 4 ? [w, d] : [w, h];
    uv.setXY(i, (uv.getX(i) * su) / 2, (uv.getY(i) * sv) / 2);
  }
  return g;
}

function rampGeometry(r: Ramp): THREE.BufferGeometry {
  // corners of the footprint with heights
  const hAt = (x: number, z: number) => {
    const c = r.axis === 'x' ? x : z;
    const t = (c - r.from) / (r.to - r.from);
    return r.h0 + t * (r.h1 - r.h0);
  };
  const P = (x: number, z: number, top: boolean) => new THREE.Vector3(x, top ? hAt(x, z) : 0, z);
  const a = P(r.x0, r.z0, true), b = P(r.x1, r.z0, true), c = P(r.x1, r.z1, true), d = P(r.x0, r.z1, true);
  const a0 = P(r.x0, r.z0, false), b0 = P(r.x1, r.z0, false), c0 = P(r.x1, r.z1, false), d0 = P(r.x0, r.z1, false);
  const tris: THREE.Vector3[] = [
    a, d, c, a, c, b, // top
    a0, b0, b, a0, b, a, // z0 side
    c0, d0, d, c0, d, c, // z1 side
    d0, a0, a, d0, a, d, // x0 side
    b0, c0, c, b0, c, b, // x1 side
  ];
  const pos = new Float32Array(tris.length * 3);
  tris.forEach((v, i) => { pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z; });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const uvs = new Float32Array(tris.length * 2);
  tris.forEach((v, i) => { uvs[i * 2] = (r.axis === 'x' ? v.z : v.x) / 2; uvs[i * 2 + 1] = (r.axis === 'x' ? v.x : v.z) / 2 + v.y / 2; });
  g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  g.computeVertexNormals();
  return g;
}

function panelTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#c9ced8'; g.fillRect(0, 0, 256, 256);
  const rnd = mulberry(3);
  for (let i = 0; i < 2200; i++) {
    g.fillStyle = `rgba(0,0,0,${rnd() * 0.05})`;
    g.fillRect(rnd() * 256, rnd() * 256, 2, 2);
  }
  g.strokeStyle = 'rgba(30,36,50,0.55)'; g.lineWidth = 3;
  g.strokeRect(2, 2, 252, 252);
  g.strokeStyle = 'rgba(30,36,50,0.3)'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(0, 128); g.lineTo(256, 128); g.moveTo(128, 0); g.lineTo(128, 128); g.stroke();
  g.fillStyle = 'rgba(255,255,255,0.25)'; g.fillRect(10, 10, 108, 4);
  g.fillStyle = 'rgba(40,46,60,0.5)';
  for (const [x, y] of [[12, 140], [236, 140], [12, 240], [236, 240]]) { g.beginPath(); g.arc(x, y, 4, 0, Math.PI * 2); g.fill(); }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function floorTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = '#3a4256'; g.fillRect(0, 0, 512, 512);
  const rnd = mulberry(11);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
    const v = 64 + Math.floor(rnd() * 12);
    g.fillStyle = `rgb(${v},${v + 6},${v + 18})`;
    g.fillRect(i * 128 + 3, j * 128 + 3, 122, 122);
  }
  g.strokeStyle = 'rgba(79,240,255,0.35)'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(0, 256); g.lineTo(512, 256); g.moveTo(256, 0); g.lineTo(256, 512); g.stroke();
  g.strokeStyle = 'rgba(255,255,255,0.06)'; g.lineWidth = 1;
  for (let i = 0; i < 512; i += 32) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 512); g.moveTo(0, i); g.lineTo(512, i); g.stroke(); }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function mulberry(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Radial glow sprite texture shared by effects. */
let glowTex: THREE.CanvasTexture | null = null;
export function glowTexture(): THREE.CanvasTexture {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.7)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  glowTex = new THREE.CanvasTexture(c);
  return glowTex;
}
