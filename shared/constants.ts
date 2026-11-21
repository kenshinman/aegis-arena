// Gameplay constants shared by client prediction and the authoritative server.

export const PROTOCOL_VERSION = 1;

/** Fixed simulation step used for every player input (client and server). */
export const SIM_DT = 1 / 60;
export const SERVER_TICK_HZ = 30;
/** Remote players are rendered this far in the past for smooth interpolation. */
export const INTERP_DELAY_MS = 100;
/** Max distance back in time the server will rewind for lag compensation. */
export const MAX_REWIND_MS = 250;

export const PLAYER = {
  radius: 0.4,
  height: 1.8,
  eye: 1.62,
  walkSpeed: 6.4,
  sprintSpeed: 9.4,
  groundAccel: 14,
  airAccel: 2.5,
  gravity: 24,
  jumpSpeed: 8.4,
  stepHeight: 0.5,
  /** body hitbox */
  bodyHalfWidth: 0.42,
  bodyTop: 1.42,
  /** head hitbox (sphere) */
  headY: 1.62,
  headRadius: 0.25,
};

export const VITALS = {
  shieldMax: 70,
  healthMax: 100,
  shieldDelay: 4.0, // seconds without damage before shields recharge
  shieldRate: 40, // per second
  healthDelay: 6.0,
  healthRate: 15,
  respawnTime: 3.0,
  spawnProtection: 1.5,
};

export const MATCH = {
  scoreLimit: 15,
  timeLimit: 8 * 60, // seconds
  endScreen: 12, // seconds between matches
  maxPlayers: 8,
  reconnectGrace: 30, // seconds a disconnected player's slot is kept
  emptyRoomTtl: 60, // seconds an empty room survives (so the code still works)
};

export interface WeaponDef {
  id: number;
  name: string;
  short: string;
  auto: boolean;
  interval: number; // seconds between shots
  damage: number;
  shieldMult: number; // multiplier applied while the target still has shields
  headMult: number;
  mag: number;
  reload: number; // seconds
  spread: number; // radians (standing)
  moveSpread: number; // extra radians while moving / airborne
  range: number;
}

export const WEAPONS: WeaponDef[] = [
  {
    id: 0, name: 'VK-9 Pulse Carbine', short: 'CARBINE', auto: true, interval: 0.09, damage: 8,
    shieldMult: 1, headMult: 1.5, mag: 36, reload: 1.9, spread: 0.010, moveSpread: 0.018, range: 150,
  },
  {
    id: 1, name: 'Lancer Arc Cannon', short: 'LANCER', auto: false, interval: 0.85, damage: 48,
    shieldMult: 1.6, headMult: 2, mag: 6, reload: 2.4, spread: 0, moveSpread: 0.004, range: 220,
  },
];
export const WEAPON_SWITCH_TIME = 0.35;

/** Input button bitmask. */
export const BTN = {
  FWD: 1, BACK: 2, LEFT: 4, RIGHT: 8, JUMP: 16, SPRINT: 32, FIRE: 64, RELOAD: 128,
} as const;

export const ARMOR_COLORS = ['#3fa7ff', '#ff5b4a', '#43e08a', '#ffc53d', '#b277ff', '#ff7ad9', '#2fe0e0', '#ff9a3c'];
