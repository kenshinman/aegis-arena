// Wire protocol (JSON over WebSocket).

/** [seq, buttons, yaw, pitch, weaponSlot, viewTime(server ms the client was rendering)] */
export type InputTuple = [number, number, number, number, number, number];

export type JoinMode = 'quick' | 'create' | 'join' | 'resume';

export type ClientMsg =
  | { t: 'hello'; v: number; name: string; mode: JoinMode; code?: string; token?: string }
  | { t: 'in'; i: InputTuple[] }
  | { t: 'ping'; c: number; r?: number }
  | { t: 'leave' };

export interface RosterEntry {
  id: number; name: string; color: string;
  kills: number; deaths: number; ping: number; connected: boolean;
}

export interface MatchInfo {
  state: 'playing' | 'ended';
  endsAt: number; // server time (ms) when the current phase ends
  scoreLimit: number;
  timeLimit: number;
  winner?: number;
  results?: RosterEntry[];
}

/** [id, x, y, z, yaw, pitch, flags, weaponSlot] */
export type PlayerSnap = [number, number, number, number, number, number, number, number];
export const PF = { ALIVE: 1, GROUND: 2, SPRINT: 4, PROTECTED: 8, RELOADING: 16 } as const;

export interface SelfSnap {
  seq: number;
  x: number; y: number; z: number; vx: number; vy: number; vz: number; g: boolean;
  sh: number; hp: number;
  /** [slot, ammo0, ammo1, cooldown, reload, switchT, prevFire] */
  w: [number, number, number, number, number, number, number];
  dead: boolean;
  rs: number; // seconds until respawn
}

export type GameEvent =
  | { k: 'shot'; s: number; w: number; o: [number, number, number]; h: [number, number, number]; v?: number; hs?: boolean; sh?: number; hp?: number; kill?: boolean }
  | { k: 'kill'; killer: number; victim: number; w: number; hs: boolean }
  | { k: 'spawn'; id: number };

export type ErrorCode =
  | 'ROOM_NOT_FOUND' | 'ROOM_FULL' | 'BAD_REQUEST' | 'BAD_NAME' | 'RATE_LIMITED'
  | 'VERSION_MISMATCH' | 'SERVER_FULL' | 'SESSION_EXPIRED' | 'ORIGIN_REJECTED';

export type ServerMsg =
  | { t: 'welcome'; id: number; token: string; code: string; priv: boolean; st: number; match: MatchInfo; roster: RosterEntry[] }
  | { t: 'error'; code: ErrorCode; message: string; fatal: boolean }
  | { t: 'snap'; st: number; p: PlayerSnap[]; me?: SelfSnap; m: { s: 'playing' | 'ended'; tl: number } }
  | { t: 'ev'; e: GameEvent[] }
  | { t: 'roster'; r: RosterEntry[] }
  | { t: 'match'; m: MatchInfo }
  | { t: 'pong'; c: number; s: number };
