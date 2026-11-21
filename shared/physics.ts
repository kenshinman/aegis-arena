// Deterministic character movement + ray casting. Runs identically on the client
// (prediction / reconciliation) and the server (authority).
import { BTN, PLAYER, SIM_DT } from './constants';
import { ArenaMap, Box, rampHeightAt } from './map';

export interface MoveState {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  onGround: boolean;
}

export const newMoveState = (x = 0, y = 0, z = 0): MoveState => ({ x, y, z, vx: 0, vy: 0, vz: 0, onGround: true });
export const cloneMove = (s: MoveState): MoveState => ({ ...s });

/** Buttons after gameplay rules are applied (no sprinting while firing / backpedalling). */
export function effectiveButtons(buttons: number): number {
  let b = buttons;
  if (b & BTN.FIRE || !(b & BTN.FWD) || b & BTN.BACK) b &= ~BTN.SPRINT;
  return b;
}

export function isSprinting(buttons: number): boolean {
  return (effectiveButtons(buttons) & BTN.SPRINT) !== 0;
}

const EPS = 1e-4;

function overlapsXZ(bx: Box, x: number, z: number, r: number): boolean {
  return x + r > bx.min[0] && x - r < bx.max[0] && z + r > bx.min[2] && z - r < bx.max[2];
}

/** Highest walkable surface under (x,z) that the player could be standing on from height `feet`. */
export function floorHeight(map: ArenaMap, x: number, z: number, feet: number): number {
  const reach = feet + PLAYER.stepHeight;
  let best = 0;
  for (const bx of map.boxes) {
    const top = bx.max[1];
    if (top > best && top <= reach && overlapsXZ(bx, x, z, PLAYER.radius * 0.8)) best = top;
  }
  for (const r of map.ramps) {
    const h = rampHeightAt(r, x, z);
    if (h !== null && h > best && h <= reach) best = h;
  }
  return best;
}

function moveAxis(map: ArenaMap, s: MoveState, axis: 'x' | 'z', delta: number) {
  if (delta === 0) return;
  const R = PLAYER.radius;
  const prev = s[axis];
  s[axis] = prev + delta;
  const ai = axis === 'x' ? 0 : 2;
  for (const bx of map.boxes) {
    if (!overlapsXZ(bx, s.x, s.z, R)) continue;
    const top = bx.max[1];
    const feet = s.y;
    if (bx.min[1] >= feet + PLAYER.height || top <= feet) continue; // no vertical overlap
    if (top <= feet + PLAYER.stepHeight && s.onGround) { s.y = top; continue; } // step up
    // blocked: clamp to the face we came from
    if (delta > 0) s[axis] = Math.min(s[axis], bx.min[ai] - R - EPS);
    else s[axis] = Math.max(s[axis], bx.max[ai] + R + EPS);
    if (axis === 'x') s.vx = 0; else s.vz = 0;
  }
  for (const r of map.ramps) {
    const h = rampHeightAt(r, s.x, s.z);
    if (h === null) continue;
    if (h > s.y + PLAYER.stepHeight) {
      s[axis] = prev;
      if (axis === 'x') s.vx = 0; else s.vz = 0;
    }
  }
}

/** Advance one fixed step. `yaw` follows the camera convention: forward = (-sin yaw, 0, -cos yaw). */
export function stepPlayer(map: ArenaMap, s: MoveState, rawButtons: number, yaw: number, dt = SIM_DT): void {
  const buttons = effectiveButtons(rawButtons);
  let f = 0, st = 0;
  if (buttons & BTN.FWD) f += 1;
  if (buttons & BTN.BACK) f -= 1;
  if (buttons & BTN.RIGHT) st += 1;
  if (buttons & BTN.LEFT) st -= 1;
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  let wx = -sin * f + cos * st;
  let wz = -cos * f - sin * st;
  const len = Math.hypot(wx, wz);
  if (len > 0) { wx /= len; wz /= len; }
  const speed = buttons & BTN.SPRINT ? PLAYER.sprintSpeed : PLAYER.walkSpeed;
  const k = 1 - Math.exp(-dt * (s.onGround ? PLAYER.groundAccel : PLAYER.airAccel));
  s.vx += (wx * speed - s.vx) * k;
  s.vz += (wz * speed - s.vz) * k;

  if (buttons & BTN.JUMP && s.onGround) { s.vy = PLAYER.jumpSpeed; s.onGround = false; }
  s.vy -= PLAYER.gravity * dt;

  moveAxis(map, s, 'x', s.vx * dt);
  moveAxis(map, s, 'z', s.vz * dt);

  const prevFeet = s.y;
  const wasGround = s.onGround;
  s.y += s.vy * dt;

  // ceilings (e.g. jumping under a bridge)
  if (s.vy > 0) {
    for (const bx of map.boxes) {
      if (!overlapsXZ(bx, s.x, s.z, PLAYER.radius)) continue;
      const bottom = bx.min[1];
      if (bottom >= prevFeet + PLAYER.height - 0.01 && s.y + PLAYER.height > bottom) {
        s.y = bottom - PLAYER.height;
        s.vy = 0;
      }
    }
  }

  const floor = floorHeight(map, s.x, s.z, Math.max(prevFeet, s.y));
  if (s.y <= floor) {
    s.y = floor;
    if (s.vy < 0) s.vy = 0;
    s.onGround = true;
  } else if (wasGround && s.vy <= 0 && s.y - floor < 0.35) {
    s.y = floor; s.vy = 0; s.onGround = true; // stick to ramps / small drops
  } else {
    s.onGround = false;
  }
  // safety net: never fall through the world
  if (s.y < -5) { s.y = 0; s.vy = 0; }
}

// ------------------------------------------------------------------ rays
export interface Vec3 { x: number; y: number; z: number }

export function aimDir(yaw: number, pitch: number): Vec3 {
  const cp = Math.cos(pitch);
  return { x: -Math.sin(yaw) * cp, y: Math.sin(pitch), z: -Math.cos(yaw) * cp };
}

/** Slab test. Returns distance along the ray or Infinity. */
export function rayBox(o: Vec3, d: Vec3, min: number[], max: number[], maxT: number): number {
  let t0 = 0, t1 = maxT;
  const os = [o.x, o.y, o.z], ds = [d.x, d.y, d.z];
  for (let i = 0; i < 3; i++) {
    if (Math.abs(ds[i]) < 1e-9) {
      if (os[i] < min[i] || os[i] > max[i]) return Infinity;
      continue;
    }
    const inv = 1 / ds[i];
    let a = (min[i] - os[i]) * inv, c = (max[i] - os[i]) * inv;
    if (a > c) [a, c] = [c, a];
    t0 = Math.max(t0, a); t1 = Math.min(t1, c);
    if (t0 > t1) return Infinity;
  }
  return t0;
}

export function raySphere(o: Vec3, d: Vec3, c: Vec3, r: number, maxT: number): number {
  const ox = o.x - c.x, oy = o.y - c.y, oz = o.z - c.z;
  const bq = ox * d.x + oy * d.y + oz * d.z;
  const cq = ox * ox + oy * oy + oz * oz - r * r;
  const disc = bq * bq - cq;
  if (disc < 0) return Infinity;
  const t = -bq - Math.sqrt(disc);
  return t >= 0 && t <= maxT ? t : Infinity;
}

/** First world hit (boxes, ramp surfaces, floor). */
export function rayWorld(map: ArenaMap, o: Vec3, d: Vec3, maxT: number): number {
  let best = maxT;
  for (const bx of map.boxes) {
    const t = rayBox(o, d, bx.min, bx.max, best);
    if (t < best) best = t;
  }
  for (const r of map.ramps) {
    // plane y = h0 + k*(c - from)
    const k = (r.h1 - r.h0) / (r.to - r.from);
    const oc = r.axis === 'x' ? o.x : o.z, dc = r.axis === 'x' ? d.x : d.z;
    const denom = d.y - k * dc;
    if (Math.abs(denom) < 1e-9) continue;
    const t = (r.h0 + k * (oc - r.from) - o.y) / denom;
    if (t < 0 || t >= best) continue;
    const px = o.x + d.x * t, pz = o.z + d.z * t;
    if (px >= r.x0 && px <= r.x1 && pz >= r.z0 && pz <= r.z1) best = t;
  }
  if (d.y < 0) {
    const t = -o.y / d.y;
    if (t >= 0 && t < best) best = t;
  }
  return best;
}

export interface HitTarget { id: number; x: number; y: number; z: number }

/** Ray vs player hitboxes. Returns closest hit within maxT. */
export function rayPlayers(o: Vec3, d: Vec3, targets: HitTarget[], maxT: number): { id: number; t: number; head: boolean } | null {
  let best: { id: number; t: number; head: boolean } | null = null;
  let bestT = maxT;
  for (const p of targets) {
    const head = raySphere(o, d, { x: p.x, y: p.y + PLAYER.headY, z: p.z }, PLAYER.headRadius, bestT);
    if (head < bestT) { bestT = head; best = { id: p.id, t: head, head: true }; }
    const w = PLAYER.bodyHalfWidth;
    const body = rayBox(o, d, [p.x - w, p.y, p.z - w], [p.x + w, p.y + PLAYER.bodyTop, p.z + w], bestT);
    if (body < bestT) { bestT = body; best = { id: p.id, t: body, head: false }; }
  }
  return best;
}
