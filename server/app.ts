// HTTP static hosting + WebSocket gateway.
import { existsSync, readFileSync, statSync } from 'node:fs';
import http from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { performance } from 'node:perf_hooks';
import { WebSocket, WebSocketServer } from 'ws';
import { PROTOCOL_VERSION, SERVER_TICK_HZ } from '../shared/constants';
import { ErrorCode, ServerMsg } from '../shared/protocol';
import { Player, Room } from './room';
import { ManagerOptions, RoomManager } from './rooms';
import { normalizeCode, parseClientMsg, RateLimiter, sanitizeName } from './validate';

export interface ServerOptions {
  port: number;
  host?: string;
  staticDir?: string | null;
  allowedOrigins?: string[];
  manager?: Partial<ManagerOptions>;
  maxConnectionsPerIp?: number;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2',
};

export const clock = () => performance.now();

export function createGameServer(opts: ServerOptions) {
  const manager = new RoomManager(opts.manager);
  const staticDir = opts.staticDir && existsSync(opts.staticDir) ? opts.staticDir : null;

  const httpServer = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://x');
    if (url.pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ ok: true, ...manager.stats() }));
    }
    if (!staticDir) {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end('Aegis Arena game server is running. Connect with the client over WebSocket.');
    }
    let p = decodeURIComponent(url.pathname);
    if (p === '/' || !extname(p)) p = '/index.html'; // SPA fallback
    const file = normalize(join(staticDir, p));
    if (!file.startsWith(staticDir + sep) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404); return res.end('Not found');
    }
    const immutable = file.includes(`${sep}assets${sep}`);
    res.writeHead(200, {
      'Content-Type': MIME[extname(file)] || 'application/octet-stream',
      'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    res.end(readFileSync(file));
  });

  const perIp = new Map<string, number>();
  const maxPerIp = opts.maxConnectionsPerIp ?? 16;
  const allowed = (opts.allowedOrigins || []).filter(Boolean);

  const wss = new WebSocketServer({
    server: httpServer,
    maxPayload: 16 * 1024,
    verifyClient: (info, cb) => {
      if (allowed.length && !allowed.includes(info.origin)) return cb(false, 403, 'Origin not allowed');
      cb(true);
    },
  });

  wss.on('connection', (ws: WebSocket & { alive?: boolean }, req) => {
    const ip = (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0].trim() || req.socket.remoteAddress || '?';
    const count = (perIp.get(ip) || 0) + 1;
    perIp.set(ip, count);
    const limiter = new RateLimiter(120, 240, clock());
    let strikes = 0;
    let room: Room | null = null;
    let player: Player | null = null;
    ws.alive = true;
    ws.on('pong', () => { ws.alive = true; });

    const send = (msg: ServerMsg) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg)); };
    const fail = (code: ErrorCode, message: string) => { send({ t: 'error', code, message, fatal: true }); ws.close(4000, code); };
    const conn = { send };

    if (count > maxPerIp) return fail('SERVER_FULL', 'Too many connections from your network.');

    ws.on('message', (data) => {
      const now = clock();
      if (!limiter.take(now)) {
        if (++strikes > 300) fail('RATE_LIMITED', 'Too many messages — disconnected.');
        return;
      }
      const msg = parseClientMsg(data.toString());
      if (!msg) {
        if (++strikes > 50) fail('BAD_REQUEST', 'Malformed messages.');
        return;
      }
      switch (msg.t) {
        case 'hello': {
          if (player) return;
          if (msg.v !== PROTOCOL_VERSION) return fail('VERSION_MISMATCH', 'Your game client is out of date. Refresh the page.');
          if (msg.mode === 'resume') {
            const found = msg.token ? manager.findByToken(msg.token) : null;
            if (!found) return fail('SESSION_EXPIRED', 'Your previous session has expired.');
            if (found.player.connected && found.player.conn) {
              // the old socket is still considered alive — take over the slot
              found.room.disconnect(found.player, now);
            }
            room = found.room; player = found.player;
            room.resume(player, conn, now);
            return;
          }
          const name = sanitizeName(msg.name);
          if (!name) return fail('BAD_NAME', 'Please enter a display name (letters and numbers).');
          let target: Room | null | undefined;
          if (msg.mode === 'quick') target = manager.quickPlay(now);
          else if (msg.mode === 'create') target = manager.create(true, now);
          else {
            const code = normalizeCode(msg.code);
            target = manager.get(code);
            if (!target) return fail('ROOM_NOT_FOUND', `No room found with code "${code || '?'}".`);
          }
          if (!target) return fail('SERVER_FULL', 'The server is at capacity. Try again soon.');
          const res = target.addPlayer(name, conn, now);
          if (res === 'ROOM_FULL') return fail('ROOM_FULL', `Room ${target.code} is full (${target.opts.maxPlayers}/${target.opts.maxPlayers}).`);
          room = target; player = res;
          return;
        }
        case 'in':
          if (room && player) room.handleInputs(player, msg.i);
          return;
        case 'ping':
          send({ t: 'pong', c: msg.c, s: now });
          if (room && player) room.setPing(player, msg.r);
          return;
        case 'leave':
          if (room && player) room.remove(player, now);
          room = null; player = null;
          ws.close(1000, 'left');
      }
    });

    ws.on('close', () => {
      const n = (perIp.get(ip) || 1) - 1;
      if (n <= 0) perIp.delete(ip); else perIp.set(ip, n);
      // only detach if this socket still owns the player (it may have been resumed elsewhere)
      if (room && player && player.conn === conn) room.disconnect(player, clock());
    });
  });

  const tickTimer = setInterval(() => manager.tick(clock()), 1000 / SERVER_TICK_HZ);
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients as Set<WebSocket & { alive?: boolean }>) {
      if (ws.alive === false) { ws.terminate(); continue; }
      ws.alive = false;
      ws.ping();
    }
  }, 10_000);

  return {
    httpServer, wss, manager,
    listen(): Promise<number> {
      return new Promise((resolve) => {
        httpServer.listen(opts.port, opts.host, () => {
          const addr = httpServer.address();
          resolve(typeof addr === 'object' && addr ? addr.port : opts.port);
        });
      });
    },
    async close() {
      clearInterval(tickTimer);
      clearInterval(heartbeat);
      for (const c of wss.clients) c.terminate();
      await new Promise<void>((r) => wss.close(() => r()));
      await new Promise<void>((r) => httpServer.close(() => r()));
    },
  };
}
