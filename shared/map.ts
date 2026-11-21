// "Skyforge" — the arena. Pure data shared by physics, hit detection and rendering.

export type BoxKind = 'floor' | 'wall' | 'platform' | 'cover' | 'pillar' | 'bridge';

export interface Box {
  min: [number, number, number];
  max: [number, number, number];
  kind: BoxKind;
}

/** A wedge-shaped ramp. Height rises linearly along `axis` from h0 at `from` to h1 at `to`. */
export interface Ramp {
  x0: number; x1: number; z0: number; z1: number; // footprint (x0<x1, z0<z1)
  axis: 'x' | 'z';
  from: number; to: number; // coordinate along axis where height is h0 / h1
  h0: number; h1: number;
}

export interface Spawn { x: number; y: number; z: number; yaw: number }

export interface ArenaMap {
  name: string;
  half: number;
  boxes: Box[];
  ramps: Ramp[];
  spawns: Spawn[];
}

const b = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, kind: BoxKind): Box => ({
  min: [Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1)],
  max: [Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1)],
  kind,
});

function buildArena(): ArenaMap {
  const H = 36;
  const boxes: Box[] = [
    // perimeter walls
    b(-H - 1, 0, -H - 1, H + 1, 10, -H, 'wall'),
    b(-H - 1, 0, H, H + 1, 10, H + 1, 'wall'),
    b(-H - 1, 0, -H, -H, 10, H, 'wall'),
    b(H, 0, -H, H + 1, 10, H, 'wall'),

    // central core platform (4 m high) with low cover on top
    b(-7, 0, -7, 7, 4, 7, 'platform'),
    b(-4, 4, -1.2, -2.6, 5.1, 1.2, 'cover'),
    b(2.6, 4, -1.2, 4, 5.1, 1.2, 'cover'),

    // side walkways (4 m high)
    b(-34, 0, -24, -26, 4, 24, 'platform'),
    b(26, 0, -24, 34, 4, 24, 'platform'),
    // walkway parapets
    b(-26.6, 4, -10, -26, 5.1, -4, 'cover'),
    b(-26.6, 4, 4, -26, 5.1, 10, 'cover'),
    b(26, 4, -10, 26.6, 5.1, -4, 'cover'),
    b(26, 4, 4, 26.6, 5.1, 10, 'cover'),

    // bridges from core to walkways (you can walk underneath)
    b(-26, 3.5, -2, -7, 4, 2, 'bridge'),
    b(7, 3.5, -2, 26, 4, 2, 'bridge'),

    // pillars
    b(-12.8, 0, -12.8, -11.2, 7, -11.2, 'pillar'),
    b(11.2, 0, -12.8, 12.8, 7, -11.2, 'pillar'),
    b(-12.8, 0, 11.2, -11.2, 7, 12.8, 'pillar'),
    b(11.2, 0, 11.2, 12.8, 7, 12.8, 'pillar'),

    // base walls north / south (too tall to jump)
    b(-13, 0, -29.5, -4, 2.3, -28.5, 'cover'),
    b(4, 0, -29.5, 13, 2.3, -28.5, 'cover'),
    b(-13, 0, 28.5, -4, 2.3, 29.5, 'cover'),
    b(4, 0, 28.5, 13, 2.3, 29.5, 'cover'),

    // crates (jumpable)
    b(-17.5, 0, -1, -15.5, 1.2, 1, 'cover'),
    b(15.5, 0, -1, 17.5, 1.2, 1, 'cover'),
    b(-21, 0, -9, -19, 1.2, -7, 'cover'),
    b(19, 0, 7, 21, 1.2, 9, 'cover'),
    b(-21, 0, 7, -19, 1.2, 9, 'cover'),
    b(19, 0, -9, 21, 1.2, -7, 'cover'),
    b(-15, 0, -24, -11, 1.2, -22, 'cover'),
    b(11, 0, 22, 15, 1.2, 24, 'cover'),
    b(-15, 0, 22, -13, 2.4, 24, 'cover'),
    b(13, 0, -24, 15, 2.4, -22, 'cover'),
    b(-1, 0, -24, 1, 1.2, -20, 'cover'),
    b(-1, 0, 20, 1, 1.2, 24, 'cover'),
  ];

  const ramps: Ramp[] = [
    // core ramps north & south
    { x0: -2.5, x1: 2.5, z0: 7, z1: 17, axis: 'z', from: 7, to: 17, h0: 4, h1: 0 },
    { x0: -2.5, x1: 2.5, z0: -17, z1: -7, axis: 'z', from: -7, to: -17, h0: 4, h1: 0 },
    // walkway ramps
    { x0: -26, x1: -16, z0: 14, z1: 19, axis: 'x', from: -26, to: -16, h0: 4, h1: 0 },
    { x0: -26, x1: -16, z0: -19, z1: -14, axis: 'x', from: -26, to: -16, h0: 4, h1: 0 },
    { x0: 16, x1: 26, z0: 14, z1: 19, axis: 'x', from: 26, to: 16, h0: 4, h1: 0 },
    { x0: 16, x1: 26, z0: -19, z1: -14, axis: 'x', from: 26, to: 16, h0: 4, h1: 0 },
  ];

  const spawns: Spawn[] = [
    { x: -30, y: 0, z: -32, yaw: -Math.PI * 0.75 }, { x: 30, y: 0, z: -32, yaw: Math.PI * 0.75 },
    { x: -30, y: 0, z: 32, yaw: -Math.PI * 0.25 }, { x: 30, y: 0, z: 32, yaw: Math.PI * 0.25 },
    { x: 0, y: 0, z: -32, yaw: 0 }, { x: 0, y: 0, z: 32, yaw: Math.PI },
    { x: -30, y: 4, z: 0, yaw: -Math.PI / 2 }, { x: 30, y: 4, z: 0, yaw: Math.PI / 2 },
    { x: -20, y: 0, z: -26, yaw: -Math.PI * 0.8 }, { x: 20, y: 0, z: 26, yaw: Math.PI * 0.2 },
    { x: 0, y: 4, z: 0, yaw: 0 },
  ];
  // yaw convention: forward = (-sin(yaw), 0, -cos(yaw)); point every spawn roughly at the centre
  for (const s of spawns) s.yaw = Math.atan2(s.x, s.z);

  return { name: 'Skyforge', half: H, boxes, ramps, spawns };
}

export const ARENA = buildArena();

export function rampHeightAt(r: Ramp, x: number, z: number): number | null {
  if (x < r.x0 || x > r.x1 || z < r.z0 || z > r.z1) return null;
  const c = r.axis === 'x' ? x : z;
  const t = (c - r.from) / (r.to - r.from);
  return r.h0 + Math.max(0, Math.min(1, t)) * (r.h1 - r.h0);
}
