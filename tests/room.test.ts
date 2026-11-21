import { describe, expect, it } from 'vitest';
import { BTN } from '../shared/constants';
import { InputTuple, ServerMsg } from '../shared/protocol';
import { newMoveState } from '../shared/physics';
import { Player, Room } from '../server/room';
import { RoomManager } from '../server/rooms';
import { parseClientMsg } from '../server/validate';

class FakeConn {
  msgs: ServerMsg[] = [];
  send(m: ServerMsg) { this.msgs.push(m); }
  of<T extends ServerMsg['t']>(t: T) { return this.msgs.filter((m) => m.t === t) as Extract<ServerMsg, { t: T }>[]; }
  events() { return this.of('ev').flatMap((m) => m.e); }
}

const TICK = 1000 / 30;
const opts = { rng: () => 0.5, respawnTime: 1, scoreLimit: 3, timeLimit: 60, endScreen: 2, reconnectGrace: 5 };

function duel() {
  let now = 1000;
  const room = new Room('TEST1', true, now, opts);
  const ca = new FakeConn(), cb = new FakeConn();
  const a = room.addPlayer('Alpha', ca, now) as Player;
  const b = room.addPlayer('Bravo', cb, now) as Player;
  // face each other in an open lane: A at z=-26 looking +z (yaw=PI), B 10 m away
  const place = () => {
    a.move = newMoveState(6, 0, -26); b.move = newMoveState(6, 0, -16);
    a.protectedUntil = 0; b.protectedUntil = 0;
  };
  place();
  let seqA = 0, seqB = 0;
  const step = (ms = TICK) => { now += ms; room.tick(now); };
  const fire = (n: number, buttons = BTN.FIRE, slot = 0, pitch = 0) => {
    const inputs: InputTuple[] = [];
    for (let i = 0; i < n; i++) inputs.push([++seqA, buttons, Math.PI, pitch, slot, now]);
    room.handleInputs(a, inputs);
  };
  const idleB = (n = 2) => {
    const inputs: InputTuple[] = [];
    for (let i = 0; i < n; i++) inputs.push([++seqB, 0, 0, 0, 0, now]);
    room.handleInputs(b, inputs);
  };
  return { room, a, b, ca, cb, step, fire, idleB, place, get now() { return now; } };
}

describe('server-authoritative combat', () => {
  it('hits, drains shields then health, kills, scores and respawns', () => {
    const t = duel();
    for (let i = 0; i < 60 && t.b.alive; i++) { t.fire(2); t.idleB(); t.step(); }
    expect(t.b.alive).toBe(false);
    expect(t.a.kills).toBe(1);
    expect(t.b.deaths).toBe(1);
    const kill = t.ca.events().find((e) => e.k === 'kill');
    expect(kill).toMatchObject({ k: 'kill', killer: t.a.id, victim: t.b.id, w: 0 });
    const shots = t.cb.events().filter((e) => e.k === 'shot' && e.v === t.b.id);
    expect(shots.length).toBeGreaterThanOrEqual(15); // eye-level aim = headshots (x1.5)
    expect(shots.every((e) => e.k === 'shot' && e.hs)).toBe(true);

    // respawn after respawnTime with full vitals
    for (let i = 0; i < 40; i++) t.step();
    expect(t.b.alive).toBe(true);
    expect(t.b.vitals.shield).toBe(70);
    expect(t.b.vitals.health).toBe(100);
    const snap = t.cb.of('snap').at(-1)!;
    expect(snap.me!.dead).toBe(false);
  });

  it('shots are blocked by world geometry', () => {
    const t = duel();
    // pillar at x[11.2,12.8] z[-12.8,-11.2] sits between shooter and target
    t.a.move = newMoveState(12, 0, -18); t.b.move = newMoveState(12, 0, -6);
    for (let i = 0; i < 20; i++) { t.fire(2); t.step(); }
    expect(t.b.vitals.shield).toBe(70);
  });

  it('spawn protection blocks damage until it expires', () => {
    const t = duel();
    t.b.protectedUntil = t.now + 10_000;
    for (let i = 0; i < 10; i++) { t.fire(2); t.step(); }
    expect(t.b.vitals.shield).toBe(70);
  });

  it('lag compensation hits where the shooter saw the target', () => {
    const t = duel();
    for (let i = 0; i < 5; i++) t.step(); // build history at z=-16
    const seenAt = t.now;
    t.b.move = newMoveState(9, 0, -16); // target has since strafed out of the line of fire
    t.step();
    t.room.handleInputs(t.a, [[1000, BTN.FIRE, Math.PI, 0, 0, seenAt]]);
    t.step();
    expect(t.b.vitals.shield).toBeLessThan(70);
    // the same shot with "current" view time misses
    const t2 = duel();
    for (let i = 0; i < 5; i++) t2.step();
    t2.b.move = newMoveState(9, 0, -16);
    t2.step();
    t2.room.handleInputs(t2.a, [[1000, BTN.FIRE, Math.PI, 0, 0, t2.now + TICK]]);
    t2.step();
    expect(t2.b.vitals.shield).toBe(70);
  });

  it('rewind is clamped so very old view times cannot be abused', () => {
    const t = duel();
    for (let i = 0; i < 40; i++) t.step(); // > 1s of history at z=-16
    t.b.move = newMoveState(9, 0, -16);
    for (let i = 0; i < 12; i++) t.step(); // 400 ms later
    t.room.handleInputs(t.a, [[1000, BTN.FIRE, Math.PI, 0, 0, t.now - 1000]]);
    t.step();
    expect(t.b.vitals.shield).toBe(70);
  });

  it('input floods are throttled to real time (no speed hacks)', () => {
    const t = duel();
    const inputs: InputTuple[] = [];
    for (let i = 1; i <= 30; i++) inputs.push([i, BTN.FWD | BTN.SPRINT, Math.PI, 0, 0, t.now]);
    for (let k = 0; k < 20; k++) t.room.handleInputs(t.a, inputs.map((x, i) => [k * 30 + i + 1, x[1], x[2], x[3], x[4], x[5]] as InputTuple));
    const z0 = t.a.move.z;
    t.step(); // one 33 ms tick
    expect(t.a.move.z - z0).toBeLessThan(9.4 * (22 / 60) + 0.01);
  });

  it('rejects malformed or out-of-range client messages', () => {
    expect(parseClientMsg('nope')).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'in', i: [[1, 999, 0, 0, 0, 0]] }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'in', i: [[1, 1, 0, 0, 5, 0]] }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'in', i: [[1, 1, 'x', 0, 0, 0]] }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'hit', target: 2, dmg: 999 }))).toBeNull();
    const ok = parseClientMsg(JSON.stringify({ t: 'in', i: [[1, 1, 7, 9, 1, 0]] }));
    expect(ok && ok.t === 'in' && ok.i[0][3]).toBeCloseTo(1.55); // pitch clamped
  });

  it('ends the match at the score limit and restarts with fresh scores', () => {
    const t = duel();
    for (let kill = 0; kill < 3; kill++) {
      t.place();
      for (let i = 0; i < 200 && t.b.alive; i++) { t.fire(2); t.step(); }
      for (let i = 0; i < 40 && !t.b.alive && t.room.match.state === 'playing'; i++) t.step();
    }
    expect(t.a.kills).toBe(3);
    expect(t.room.match.state).toBe('ended');
    expect(t.room.match.winner).toBe(t.a.id);
    expect(t.room.match.results?.[0].id).toBe(t.a.id);
    expect(t.ca.of('match').at(-1)!.m.state).toBe('ended');
    for (let i = 0; i < 70; i++) t.step();
    expect(t.room.match.state).toBe('playing');
    expect(t.a.kills).toBe(0);
    expect(t.b.alive && t.a.alive).toBe(true);
  });

  it('ends the match when time runs out', () => {
    const t = duel();
    t.step(61_000);
    expect(t.room.match.state).toBe('ended');
  });
});

describe('room lifecycle', () => {
  it('creates private rooms with shareable codes and joins by code', () => {
    const m = new RoomManager({ rng: Math.random });
    const r = m.create(true, 0)!;
    expect(r.code).toMatch(/^[A-Z2-9]{5}$/);
    expect(m.get(r.code)).toBe(r);
    expect(m.get('ZZZZZ')).toBeUndefined();
  });

  it('quick play groups players and never puts them in private rooms', () => {
    const m = new RoomManager();
    const priv = m.create(true, 0)!;
    const q1 = m.quickPlay(0)!;
    expect(q1).not.toBe(priv);
    q1.addPlayer('A', new FakeConn(), 0);
    expect(m.quickPlay(0)).toBe(q1);
  });

  it('rejects the ninth player', () => {
    const r = new Room('FULL1', true, 0);
    for (let i = 0; i < 8; i++) expect(r.addPlayer(`P${i}`, new FakeConn(), 0)).toBeInstanceOf(Player);
    expect(r.addPlayer('Late', new FakeConn(), 0)).toBe('ROOM_FULL');
  });

  it('dedupes display names inside a room', () => {
    const r = new Room('NAMES', true, 0);
    const a = r.addPlayer('Ace', new FakeConn(), 0) as Player;
    const b = r.addPlayer('ace', new FakeConn(), 0) as Player;
    expect(a.name).toBe('Ace');
    expect(b.name).toBe('ace 2');
  });

  it('keeps running after the creator leaves', () => {
    const m = new RoomManager();
    const r = m.create(true, 0)!;
    const host = r.addPlayer('Host', new FakeConn(), 0) as Player;
    const guestConn = new FakeConn();
    r.addPlayer('Guest', guestConn, 0);
    r.remove(host, 10);
    for (let t = 1; t <= 10; t++) m.tick(10 + t * TICK);
    expect(m.get(r.code)).toBe(r);
    expect(r.match.state).toBe('playing');
    expect(guestConn.of('snap').length).toBeGreaterThan(5);
    expect(guestConn.of('roster').at(-1)!.r.map((p) => p.name)).toEqual(['Guest']);
  });

  it('lets a dropped player reconnect with their token and keeps their score', () => {
    const r = new Room('RECON', true, 0, opts);
    const p = r.addPlayer('Drop', new FakeConn(), 0) as Player;
    p.kills = 4;
    r.disconnect(p, 100);
    expect(r.roster()[0].connected).toBe(false);
    const c2 = new FakeConn();
    const found = r.findByToken(p.token)!;
    r.resume(found, c2, 2000);
    expect(found.id).toBe(p.id);
    expect(c2.of('welcome')[0]).toMatchObject({ id: p.id, code: 'RECON' });
    expect(r.roster()[0]).toMatchObject({ connected: true, kills: 4 });
  });

  it('frees a disconnected slot after the grace period and deletes empty rooms', () => {
    const m = new RoomManager({ emptyRoomTtl: 2, room: { reconnectGrace: 1 } });
    const r = m.create(true, 0)!;
    const p = r.addPlayer('Gone', new FakeConn(), 0) as Player;
    r.disconnect(p, 0);
    m.tick(500);
    expect(r.size).toBe(1);
    m.tick(1500);
    expect(r.size).toBe(0);
    m.tick(3000);
    expect(m.get(r.code)).toBe(r); // still within TTL
    m.tick(4000);
    expect(m.get(r.code)).toBeUndefined();
  });
});
