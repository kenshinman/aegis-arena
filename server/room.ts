// A single match room: authoritative simulation, combat, scoring and match flow.
import { randomBytes } from 'node:crypto';
import {
  ARMOR_COLORS, MATCH, MAX_REWIND_MS, PLAYER, SIM_DT, VITALS, WEAPONS,
} from '../shared/constants';
import { ARENA, ArenaMap } from '../shared/map';
import { aimDir, HitTarget, isSprinting, MoveState, newMoveState, rayPlayers, rayWorld, stepPlayer, Vec3 } from '../shared/physics';
import {
  GameEvent, InputTuple, MatchInfo, PF, PlayerSnap, RosterEntry, SelfSnap, ServerMsg,
} from '../shared/protocol';
import { newWeaponState, stepWeapon, WeaponState } from '../shared/weapons';
import { applyDamage, fullVitals, pickSpawn, regenerate, Vitals } from './combat';

export interface Conn {
  send(msg: ServerMsg): void;
}

export interface RoomOptions {
  scoreLimit: number;
  timeLimit: number; // s
  endScreen: number; // s
  respawnTime: number; // s
  spawnProtection: number; // s
  maxPlayers: number;
  reconnectGrace: number; // s
  rng: () => number;
  map: ArenaMap;
}

export const defaultRoomOptions = (): RoomOptions => ({
  scoreLimit: MATCH.scoreLimit,
  timeLimit: MATCH.timeLimit,
  endScreen: MATCH.endScreen,
  respawnTime: VITALS.respawnTime,
  spawnProtection: VITALS.spawnProtection,
  maxPlayers: MATCH.maxPlayers,
  reconnectGrace: MATCH.reconnectGrace,
  rng: Math.random,
  map: ARENA,
});

export class Player {
  conn: Conn | null;
  connected = true;
  disconnectedAt = 0;
  move: MoveState = newMoveState();
  yaw = 0;
  pitch = 0;
  weapon: WeaponState = newWeaponState();
  vitals: Vitals = fullVitals();
  alive = false;
  respawnAt = 0;
  protectedUntil = 0;
  kills = 0;
  deaths = 0;
  ping = 0;
  queue: InputTuple[] = [];
  lastSeq = -1;
  budget = 10;
  lastInputAt = 0;
  idleAcc = 0;
  lastButtons = 0;

  constructor(public id: number, public name: string, public color: string, public token: string, conn: Conn) {
    this.conn = conn;
  }
  send(msg: ServerMsg) {
    if (this.connected && this.conn) this.conn.send(msg);
  }
}

interface HistoryFrame { t: number; pos: Map<number, { x: number; y: number; z: number }> }

const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

export class Room {
  readonly players = new Map<number, Player>();
  readonly opts: RoomOptions;
  match: MatchInfo;
  emptySince: number | null = null;
  private nextId = 1;
  private events: GameEvent[] = [];
  private history: HistoryFrame[] = [];
  private lastTick: number;
  private rosterDirty = false;
  private tickCount = 0;

  constructor(public readonly code: string, public readonly isPrivate: boolean, now: number, opts: Partial<RoomOptions> = {}) {
    this.opts = { ...defaultRoomOptions(), ...opts };
    this.lastTick = now;
    this.match = this.newMatch(now);
  }

  // ------------------------------------------------------------ membership
  /** Players holding a slot (connected or within reconnect grace). */
  get size(): number { return this.players.size; }
  get connectedCount(): number { let n = 0; for (const p of this.players.values()) if (p.connected) n++; return n; }
  isFull(): boolean { return this.players.size >= this.opts.maxPlayers; }

  addPlayer(rawName: string, conn: Conn, now: number): Player | 'ROOM_FULL' {
    if (this.isFull()) return 'ROOM_FULL';
    const name = this.uniqueName(rawName);
    const used = new Set([...this.players.values()].map((p) => p.color));
    const color = ARMOR_COLORS.find((c) => !used.has(c)) ?? ARMOR_COLORS[this.nextId % ARMOR_COLORS.length];
    const p = new Player(this.nextId++, name, color, randomBytes(16).toString('hex'), conn);
    this.players.set(p.id, p);
    p.lastInputAt = now;
    this.emptySince = null;
    if (this.match.state === 'playing') this.spawn(p, now);
    else { p.alive = false; p.respawnAt = Infinity; }
    this.sendWelcome(p, now);
    this.rosterDirty = true;
    return p;
  }

  findByToken(token: string): Player | undefined {
    for (const p of this.players.values()) if (p.token === token) return p;
    return undefined;
  }

  /** Re-attach a connection to a player that dropped. */
  resume(p: Player, conn: Conn, now: number): void {
    p.conn = conn;
    p.connected = true;
    p.queue = [];
    p.lastInputAt = now;
    this.emptySince = null;
    this.sendWelcome(p, now);
    this.rosterDirty = true;
  }

  /** Connection lost: keep the slot for a grace period so the player can reconnect. */
  disconnect(p: Player, now: number): void {
    if (!this.players.has(p.id)) return;
    p.connected = false;
    p.conn = null;
    p.disconnectedAt = now;
    p.queue = [];
    this.rosterDirty = true;
  }

  /** Explicit leave: free the slot immediately. */
  remove(p: Player, _now?: number): void {
    if (!this.players.delete(p.id)) return;
    p.connected = false;
    p.conn = null;
    this.rosterDirty = true;
  }

  private uniqueName(name: string): string {
    const taken = new Set([...this.players.values()].map((p) => p.name.toLowerCase()));
    if (!taken.has(name.toLowerCase())) return name;
    for (let i = 2; ; i++) {
      const n = `${name.slice(0, 13)} ${i}`;
      if (!taken.has(n.toLowerCase())) return n;
    }
  }

  private sendWelcome(p: Player, now: number) {
    p.send({ t: 'welcome', id: p.id, token: p.token, code: this.code, priv: this.isPrivate, st: now, match: this.match, roster: this.roster() });
  }

  // ------------------------------------------------------------ input
  handleInputs(p: Player, inputs: InputTuple[]): void {
    if (!p.connected) return;
    for (const inp of inputs) if (inp[0] > p.lastSeq) p.queue.push(inp);
    if (p.queue.length > 120) p.queue.splice(0, p.queue.length - 120); // drop flood
  }

  setPing(p: Player, rtt: number | undefined) {
    if (rtt !== undefined) p.ping = Math.round(rtt);
  }

  private processInput(p: Player, inp: InputTuple, now: number) {
    const [seq, buttons, yaw, pitch, slot, vt] = inp;
    if (seq <= p.lastSeq) return;
    p.lastSeq = seq;
    p.yaw = yaw;
    p.pitch = pitch;
    if (!p.alive) return;
    const b = this.match.state === 'playing' ? buttons : 0;
    p.lastButtons = b;
    stepPlayer(this.opts.map, p.move, b, yaw);
    if (stepWeapon(p.weapon, b, slot, SIM_DT)) this.fire(p, vt, now);
  }

  // ------------------------------------------------------------ combat
  private rewound(t: number): Map<number, { x: number; y: number; z: number }> | null {
    const h = this.history;
    if (h.length === 0 || t >= h[h.length - 1].t) return null;
    let i = h.length - 1;
    while (i > 0 && h[i - 1].t > t) i--;
    if (i === 0) return h[0].pos;
    const a = h[i - 1], b = h[i];
    const k = (t - a.t) / Math.max(1, b.t - a.t);
    const out = new Map<number, { x: number; y: number; z: number }>();
    for (const [id, pb] of b.pos) {
      const pa = a.pos.get(id) ?? pb;
      out.set(id, { x: pa.x + (pb.x - pa.x) * k, y: pa.y + (pb.y - pa.y) * k, z: pa.z + (pb.z - pa.z) * k });
    }
    return out;
  }

  fire(shooter: Player, viewTime: number, now: number): void {
    const def = WEAPONS[shooter.weapon.slot];
    shooter.protectedUntil = 0; // firing ends spawn protection
    const rng = this.opts.rng;
    const moving = Math.hypot(shooter.move.vx, shooter.move.vz) > 1 || !shooter.move.onGround;
    const spread = def.spread + (moving ? def.moveSpread : 0);
    let d = aimDir(shooter.yaw, shooter.pitch);
    if (spread > 0) d = jitter(d, spread * Math.sqrt(rng()), rng() * Math.PI * 2);
    const o: Vec3 = { x: shooter.move.x, y: shooter.move.y + PLAYER.eye, z: shooter.move.z };

    // lag compensation: test against where the shooter saw everyone
    const t = Math.max(now - MAX_REWIND_MS, Math.min(now, viewTime));
    const past = this.rewound(t);
    const targets: HitTarget[] = [];
    for (const p of this.players.values()) {
      if (p === shooter || !p.alive || !p.connected) continue;
      const pos = past?.get(p.id) ?? p.move;
      targets.push({ id: p.id, x: pos.x, y: pos.y, z: pos.z });
    }
    const worldT = rayWorld(this.opts.map, o, d, def.range);
    const hit = rayPlayers(o, d, targets, worldT);
    const end = hit ? hit.t : worldT;
    const ev: GameEvent & { k: 'shot' } = {
      k: 'shot', s: shooter.id, w: def.id,
      o: [r2(o.x), r2(o.y), r2(o.z)], h: [r2(o.x + d.x * end), r2(o.y + d.y * end), r2(o.z + d.z * end)],
    };
    if (hit) {
      const victim = this.players.get(hit.id)!;
      ev.v = victim.id;
      ev.hs = hit.head;
      if (victim.protectedUntil <= now) {
        const res = applyDamage(victim.vitals, def, hit.head, now);
        if (res.killed) {
          ev.kill = true;
          this.kill(victim, shooter, def.id, hit.head, now);
        }
      }
      ev.sh = Math.round(victim.vitals.shield);
      ev.hp = Math.round(victim.vitals.health);
    }
    this.events.push(ev);
  }

  private kill(victim: Player, killer: Player, weapon: number, headshot: boolean, now: number) {
    victim.alive = false;
    victim.deaths++;
    victim.respawnAt = now + this.opts.respawnTime * 1000;
    victim.move.vx = victim.move.vz = 0;
    if (killer !== victim) killer.kills++;
    this.events.push({ k: 'kill', killer: killer.id, victim: victim.id, w: weapon, hs: headshot });
    this.rosterDirty = true;
    if (killer.kills >= this.opts.scoreLimit) this.endMatch(now, killer.id);
  }

  spawn(p: Player, now: number): void {
    const enemies = [...this.players.values()].filter((o) => o !== p && o.alive && o.connected).map((o) => o.move);
    const s = pickSpawn(this.opts.map.spawns, enemies, this.opts.rng);
    p.move = newMoveState(s.x, s.y, s.z);
    p.yaw = s.yaw;
    p.pitch = 0;
    p.weapon = newWeaponState();
    p.vitals = fullVitals();
    p.alive = true;
    p.protectedUntil = now + this.opts.spawnProtection * 1000;
    this.events.push({ k: 'spawn', id: p.id });
  }

  // ------------------------------------------------------------ match flow
  private newMatch(now: number): MatchInfo {
    return { state: 'playing', endsAt: now + this.opts.timeLimit * 1000, scoreLimit: this.opts.scoreLimit, timeLimit: this.opts.timeLimit };
  }

  endMatch(now: number, winner?: number): void {
    if (this.match.state === 'ended') return;
    const results = this.roster().sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
    this.match = {
      state: 'ended', endsAt: now + this.opts.endScreen * 1000, scoreLimit: this.opts.scoreLimit,
      timeLimit: this.opts.timeLimit, winner: winner ?? results[0]?.id, results,
    };
    this.broadcast({ t: 'match', m: this.match });
  }

  startMatch(now: number): void {
    this.match = this.newMatch(now);
    for (const p of this.players.values()) { p.kills = 0; p.deaths = 0; p.alive = false; }
    for (const p of this.players.values()) this.spawn(p, now);
    this.rosterDirty = true;
    this.broadcast({ t: 'match', m: this.match });
  }

  // ------------------------------------------------------------ tick
  tick(now: number): void {
    const dt = Math.min(0.25, Math.max(0, (now - this.lastTick) / 1000));
    this.lastTick = now;
    this.tickCount++;

    // purge players whose reconnect grace expired
    for (const p of [...this.players.values()]) {
      if (!p.connected && now - p.disconnectedAt > this.opts.reconnectGrace * 1000) {
        this.players.delete(p.id);
        this.rosterDirty = true;
      }
    }

    if (this.match.state === 'playing' && now >= this.match.endsAt) this.endMatch(now);
    else if (this.match.state === 'ended' && now >= this.match.endsAt) this.startMatch(now);

    for (const p of this.players.values()) {
      if (!p.connected) continue;
      // inputs, rate-limited to real time (anti speed-hack) with a small burst allowance
      p.budget = Math.min(20, p.budget + dt * 60);
      let processed = 0;
      while (p.queue.length && p.budget >= 1) {
        this.processInput(p, p.queue.shift()!, now);
        p.budget -= 1;
        processed++;
      }
      if (processed > 0) { p.lastInputAt = now; p.idleAcc = 0; }
      else if (now - p.lastInputAt > 250 && p.alive) {
        // client stalled: keep simulating physics (gravity) without input
        p.idleAcc += dt * 60;
        while (p.idleAcc >= 1) { stepPlayer(this.opts.map, p.move, 0, p.yaw); p.idleAcc -= 1; p.budget = Math.max(0, p.budget - 1); }
        p.lastButtons = 0;
      }

      if (p.alive) regenerate(p.vitals, now, dt);
      else if (this.match.state === 'playing' && now >= p.respawnAt) this.spawn(p, now);
    }

    this.record(now);
    if (this.rosterDirty || this.tickCount % 60 === 0) { this.broadcast({ t: 'roster', r: this.roster() }); this.rosterDirty = false; }
    if (this.events.length) { this.broadcast({ t: 'ev', e: this.events }); this.events = []; }
    this.sendSnapshots(now);
  }

  private record(now: number) {
    const pos = new Map<number, { x: number; y: number; z: number }>();
    for (const p of this.players.values()) if (p.alive && p.connected) pos.set(p.id, { x: p.move.x, y: p.move.y, z: p.move.z });
    this.history.push({ t: now, pos });
    while (this.history.length && now - this.history[0].t > 1000) this.history.shift();
  }

  private sendSnapshots(now: number) {
    const list: PlayerSnap[] = [];
    for (const p of this.players.values()) {
      if (!p.connected) continue;
      let flags = 0;
      if (p.alive) flags |= PF.ALIVE;
      if (p.move.onGround) flags |= PF.GROUND;
      if (isSprinting(p.lastButtons)) flags |= PF.SPRINT;
      if (p.protectedUntil > now) flags |= PF.PROTECTED;
      if (p.weapon.reload > 0) flags |= PF.RELOADING;
      list.push([p.id, r3(p.move.x), r3(p.move.y), r3(p.move.z), r3(p.yaw), r3(p.pitch), flags, p.weapon.slot]);
    }
    const m = { s: this.match.state, tl: Math.max(0, Math.ceil((this.match.endsAt - now) / 1000)) };
    for (const p of this.players.values()) {
      if (!p.connected) continue;
      const w = p.weapon;
      const me: SelfSnap = {
        seq: p.lastSeq,
        x: p.move.x, y: p.move.y, z: p.move.z, vx: p.move.vx, vy: p.move.vy, vz: p.move.vz, g: p.move.onGround,
        sh: Math.round(p.vitals.shield * 10) / 10, hp: Math.round(p.vitals.health * 10) / 10,
        w: [w.slot, w.ammo[0], w.ammo[1], w.cooldown, w.reload, w.switchT, w.prevFire ? 1 : 0],
        dead: !p.alive,
        rs: p.alive ? 0 : Math.max(0, (p.respawnAt - now) / 1000),
      };
      p.send({ t: 'snap', st: now, p: list, me, m });
    }
  }

  roster(): RosterEntry[] {
    return [...this.players.values()].map((p) => ({
      id: p.id, name: p.name, color: p.color, kills: p.kills, deaths: p.deaths, ping: p.ping, connected: p.connected,
    }));
  }

  broadcast(msg: ServerMsg) {
    for (const p of this.players.values()) p.send(msg);
  }
}

function jitter(d: Vec3, angle: number, theta: number): Vec3 {
  // build an orthonormal basis around d
  const up = Math.abs(d.y) < 0.99 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  let ux = d.y * up.z - d.z * up.y, uy = d.z * up.x - d.x * up.z, uz = d.x * up.y - d.y * up.x;
  const ul = Math.hypot(ux, uy, uz); ux /= ul; uy /= ul; uz /= ul;
  const vx = d.y * uz - d.z * uy, vy = d.z * ux - d.x * uz, vz = d.x * uy - d.y * ux;
  const s = Math.sin(angle), c = Math.cos(angle);
  const ct = Math.cos(theta), st = Math.sin(theta);
  const x = d.x * c + (ux * ct + vx * st) * s;
  const y = d.y * c + (uy * ct + vy * st) * s;
  const z = d.z * c + (uz * ct + vz * st) * s;
  const l = Math.hypot(x, y, z);
  return { x: x / l, y: y / l, z: z / l };
}
