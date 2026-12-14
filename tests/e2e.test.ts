// End-to-end: real HTTP/WebSocket server + raw WebSocket clients speaking the game protocol.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { BTN, PROTOCOL_VERSION } from '../shared/constants';
import { newMoveState } from '../shared/physics';
import { ClientMsg, InputTuple, JoinMode, ServerMsg } from '../shared/protocol';
import { createGameServer } from '../server/app';

type Srv = ReturnType<typeof createGameServer>;
let srv: Srv;
let port = 0;

beforeAll(async () => {
  srv = createGameServer({
    port: 0, host: '127.0.0.1', staticDir: null,
    manager: { room: { scoreLimit: 2, endScreen: 1, respawnTime: 0.5, timeLimit: 120, reconnectGrace: 5, spawnProtection: 0 } },
  });
  port = await srv.listen();
});
afterAll(async () => { await srv.close(); });

class Client {
  msgs: ServerMsg[] = [];
  seq = 0;
  id = -1;
  token = '';
  code = '';
  closed = false;
  closeCode = 0;
  private waiters: (() => void)[] = [];
  constructor(public ws: WebSocket) {
    ws.on('message', (d) => { this.msgs.push(JSON.parse(d.toString())); this.waiters.forEach((w) => w()); });
    ws.on('close', (c) => { this.closed = true; this.closeCode = c; this.waiters.forEach((w) => w()); });
  }
  static async open(): Promise<Client> {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
    return new Client(ws);
  }
  static async join(name: string, mode: JoinMode, code?: string, token?: string) {
    const c = await Client.open();
    c.send({ t: 'hello', v: PROTOCOL_VERSION, name, mode, code, token });
    const m = await c.waitFor((m) => m.t === 'welcome' || m.t === 'error');
    if (m.t === 'welcome') { c.id = m.id; c.token = m.token; c.code = m.code; }
    return { c, m };
  }
  send(m: ClientMsg | object) { this.ws.send(JSON.stringify(m)); }
  waitFor(pred: (m: ServerMsg) => boolean, timeout = 4000, from = 0): Promise<ServerMsg> {
    return new Promise((resolve, reject) => {
      const check = () => {
        const hit = this.msgs.slice(from).find(pred);
        if (hit) { done(); resolve(hit); }
      };
      const done = () => { clearTimeout(t); this.waiters = this.waiters.filter((w) => w !== check); };
      const t = setTimeout(() => { done(); reject(new Error('timeout waiting for message')); }, timeout);
      this.waiters.push(check);
      check();
    });
  }
  lastSnap() { return [...this.msgs].reverse().find((m) => m.t === 'snap') as Extract<ServerMsg, { t: 'snap' }> | undefined; }
  events() { return this.msgs.filter((m) => m.t === 'ev').flatMap((m) => (m as Extract<ServerMsg, { t: 'ev' }>).e); }
  input(n: number, buttons: number, yaw: number, pitch = 0, slot = 0) {
    const st = this.lastSnap()?.st ?? 0;
    const i: InputTuple[] = [];
    for (let k = 0; k < n; k++) i.push([++this.seq, buttons, yaw, pitch, slot, st - 100]);
    this.send({ t: 'in', i });
  }
  close() { this.ws.close(); }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const roomOf = (code: string) => srv.manager.get(code)!;

describe('multiplayer over WebSockets', () => {
  it('two clients join the same room, see each other move, fight, score, respawn, and the match restarts', async () => {
    const { c: a, m: wa } = await Client.join('Ember', 'create');
    expect(wa.t).toBe('welcome');
    const { c: b, m: wb } = await Client.join('Vesper', 'join', a.code.toLowerCase()); // codes are case-insensitive
    expect(wb.t).toBe('welcome');
    expect(b.code).toBe(a.code);

    const room = roomOf(a.code);
    const pa = room.players.get(a.id)!, pb = room.players.get(b.id)!;
    // stage a duel in an open lane (server-side setup only; all movement after this comes from inputs)
    pa.move = newMoveState(6, 0, -26); pb.move = newMoveState(6, 0, -16);

    // movement sync: B walks sideways (+x) and A's snapshots reflect it
    const startX = pb.move.x;
    for (let i = 0; i < 6; i++) { b.input(5, BTN.RIGHT, 0); await sleep(90); }
    await sleep(150);
    const seenByA = a.lastSnap()!.p.find((p) => p[0] === b.id)!;
    expect(seenByA[1]).toBeGreaterThan(startX + 1.5);
    const bSelf = b.lastSnap()!.me!;
    expect(bSelf.seq).toBe(b.seq); // server acknowledged every input for reconciliation

    // put B back in the lane and let A shoot (aim is all A sends — damage is computed by the server)
    pb.move = newMoveState(6, 0, -16);
    await sleep(120);
    const killsBefore = a.events().filter((e) => e.k === 'kill').length;
    for (let i = 0; i < 40 && a.events().filter((e) => e.k === 'kill').length === killsBefore; i++) {
      a.input(4, BTN.FIRE, Math.PI, -0.05); // aim at the body
      await sleep(70);
    }
    const kill = a.events().find((e) => e.k === 'kill');
    expect(kill).toMatchObject({ killer: a.id, victim: b.id });
    const hits = b.events().filter((e) => e.k === 'shot' && e.v === b.id);
    expect(hits.length).toBeGreaterThan(10);
    // shields absorbed damage before health
    const firstHit = hits[0] as Extract<typeof hits[number], { k: 'shot' }>;
    expect(firstHit.sh).toBeLessThan(70);
    expect(firstHit.hp).toBe(100);
    // victim sees itself dead, then respawned
    await b.waitFor((m) => m.t === 'snap' && !!m.me?.dead);
    await b.waitFor((m) => m.t === 'snap' && !!m.me && !m.me.dead && m.me.sh === 70, 3000, b.msgs.length);
    const roster = (await a.waitFor((m) => m.t === 'roster' && m.r.some((r) => r.id === a.id && r.kills === 1))) as Extract<ServerMsg, { t: 'roster' }>;
    expect(roster.r.find((r) => r.id === b.id)!.deaths).toBe(1);

    // second kill hits the score limit (2) -> match ends with results, then restarts.
    // A may need a full reload first, so allow up to ~10 s of firing (the loop stops as soon as the match ends).
    pa.move = newMoveState(6, 0, -26); pb.move = newMoveState(6, 0, -16);
    for (let i = 0; i < 150 && room.match.state === 'playing'; i++) { a.input(4, BTN.FIRE, Math.PI, -0.05); await sleep(70); }
    const ended = (await a.waitFor((m) => m.t === 'match' && m.m.state === 'ended')) as Extract<ServerMsg, { t: 'match' }>;
    expect(ended.m.winner).toBe(a.id);
    expect(ended.m.results![0]).toMatchObject({ id: a.id, kills: 2 });
    const restarted = (await b.waitFor((m) => m.t === 'match' && m.m.state === 'playing', 3000)) as Extract<ServerMsg, { t: 'match' }>;
    expect(restarted.m.state).toBe('playing');
    await sleep(100);
    expect(room.roster().every((r) => r.kills === 0 && r.deaths === 0)).toBe(true);
    a.close(); b.close();
  });

  it('ignores client-claimed hits and damage', async () => {
    const { c: a } = await Client.join('Cheater', 'create');
    const { c: b } = await Client.join('Victim', 'join', a.code);
    a.send({ t: 'hit', target: b.id, damage: 9999 });
    a.send({ t: 'dmg', id: b.id, hp: 0 });
    await sleep(150);
    const pb = roomOf(a.code).players.get(b.id)!;
    expect(pb.vitals.health).toBe(100);
    expect(pb.alive).toBe(true);
    a.close(); b.close();
  });

  it('quick play puts players together in a public room', async () => {
    const { c: a } = await Client.join('Q1', 'quick');
    const { c: b } = await Client.join('Q2', 'quick');
    expect(a.code).toBe(b.code);
    expect(roomOf(a.code).isPrivate).toBe(false);
    a.close(); b.close();
  });

  it('reports invalid room codes and full rooms clearly', async () => {
    const { m: bad, c: x } = await Client.join('Lost', 'join', 'NOPE1');
    expect(bad).toMatchObject({ t: 'error', code: 'ROOM_NOT_FOUND' });
    await sleep(50);
    expect(x.closed).toBe(true);

    const { c: host } = await Client.join('Host', 'create');
    const others: Client[] = [];
    for (let i = 0; i < 7; i++) others.push((await Client.join(`P${i}`, 'join', host.code)).c);
    const { m: full } = await Client.join('Ninth', 'join', host.code);
    expect(full).toMatchObject({ t: 'error', code: 'ROOM_FULL' });
    [host, ...others].forEach((c) => c.close());
  });

  it('rejects bad names and old protocol versions', async () => {
    const { m: n } = await Client.join('   ', 'quick');
    expect(n).toMatchObject({ t: 'error', code: 'BAD_NAME' });
    const c = await Client.open();
    c.send({ t: 'hello', v: 999, name: 'Old', mode: 'quick' });
    expect(await c.waitFor((m) => m.t === 'error')).toMatchObject({ code: 'VERSION_MISMATCH' });
  });

  it('keeps a dropped player\'s slot and score so they can reconnect', async () => {
    const { c: a } = await Client.join('Stayer', 'create');
    const { c: b } = await Client.join('Dropper', 'join', a.code);
    roomOf(a.code).players.get(b.id)!.kills = 3;
    b.ws.terminate(); // simulate network loss
    await a.waitFor((m) => m.t === 'roster' && m.r.some((r) => r.id === b.id && !r.connected));
    const { c: b2, m } = await Client.join('ignored', 'resume', undefined, b.token);
    expect(m).toMatchObject({ t: 'welcome', id: b.id, code: a.code });
    await a.waitFor((m) => m.t === 'roster' && m.r.some((r) => r.id === b.id && r.connected && r.kills === 3), 3000, a.msgs.length - 1);
    const { m: expired } = await Client.join('x', 'resume', undefined, 'not-a-real-token');
    expect(expired).toMatchObject({ t: 'error', code: 'SESSION_EXPIRED' });
    a.close(); b2.close();
  });

  it('keeps the match running after the room creator leaves', async () => {
    const { c: host } = await Client.join('Creator', 'create');
    const { c: guest } = await Client.join('Guest', 'join', host.code);
    host.send({ t: 'leave' });
    await sleep(200);
    const n = guest.msgs.length;
    await sleep(300);
    expect(guest.msgs.slice(n).filter((m) => m.t === 'snap').length).toBeGreaterThan(5);
    expect(srv.manager.get(host.code)).toBeDefined();
    const { m } = await Client.join('Late', 'join', host.code);
    expect(m.t).toBe('welcome');
    guest.close();
  });

  it('disconnects clients that flood garbage', async () => {
    const c = await Client.open();
    for (let i = 0; i < 80; i++) c.ws.send('{not json');
    await c.waitFor(() => c.closed, 3000).catch(() => undefined);
    await sleep(100);
    expect(c.closed).toBe(true);
  });

  it('serves a health check', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/healthz`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true });
  });
});
