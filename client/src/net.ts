import { PROTOCOL_VERSION } from '../../shared/constants';
import { ClientMsg, ErrorCode, JoinMode, ServerMsg } from '../../shared/protocol';

/** ws(s)://host/ws — configurable for split frontend/backend hosting via VITE_SERVER_URL. */
export function serverUrl(): string {
  const env = (import.meta.env.VITE_SERVER_URL as string | undefined)?.trim();
  if (env) {
    const base = env.replace(/^http(s?):/, 'ws$1:').replace(/\/+$/, '');
    return base.endsWith('/ws') ? base : `${base}/ws`;
  }
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
}

export class JoinError extends Error {
  constructor(public code: ErrorCode | 'NETWORK', message: string) { super(message); }
}

export type WelcomeMsg = Extract<ServerMsg, { t: 'welcome' }>;

export class Net {
  private ws: WebSocket | null = null;
  onMessage: (m: ServerMsg) => void = () => {};
  /** Called when an established session drops unexpectedly. */
  onDrop: (info: { code: number; reason: string }) => void = () => {};
  rtt = 0;
  private offset = 0;
  private hasOffset = false;
  private pingTimer = 0;
  private intentional = false;
  lastMessageAt = 0;

  get connected() { return this.ws?.readyState === WebSocket.OPEN; }

  /** Server clock estimate in ms. */
  serverNow(): number { return performance.now() + this.offset; }

  connect(hello: { name: string; mode: JoinMode; code?: string; token?: string }, timeoutMs = 10000): Promise<WelcomeMsg> {
    this.close();
    this.intentional = false;
    return new Promise((resolve, reject) => {
      let settled = false;
      let ws: WebSocket;
      try { ws = new WebSocket(serverUrl()); } catch {
        return reject(new JoinError('NETWORK', 'Could not reach the game server.'));
      }
      this.ws = ws;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        ws.close();
        reject(new JoinError('NETWORK', 'Timed out connecting to the game server.'));
      }, timeoutMs);

      ws.onopen = () => {
        this.send({ t: 'hello', v: PROTOCOL_VERSION, ...hello });
        this.ping();
      };
      ws.onmessage = (ev) => {
        let m: ServerMsg;
        try { m = JSON.parse(ev.data); } catch { return; }
        this.lastMessageAt = performance.now();
        if (m.t === 'pong') { this.onPong(m.c, m.s); return; }
        if (!settled) {
          if (m.t === 'error') {
            settled = true; clearTimeout(timer);
            this.intentional = true;
            return reject(new JoinError(m.code, m.message));
          }
          if (m.t === 'welcome') {
            settled = true; clearTimeout(timer);
            if (!this.hasOffset) { this.offset = m.st - performance.now(); }
            this.pingTimer = window.setInterval(() => this.ping(), 2000);
            resolve(m);
          }
        }
        this.onMessage(m);
      };
      ws.onclose = (ev) => {
        clearInterval(this.pingTimer);
        if (!settled) {
          settled = true; clearTimeout(timer);
          return reject(new JoinError('NETWORK', 'Could not connect to the game server. Is it running?'));
        }
        if (this.ws === ws) this.ws = null;
        if (!this.intentional) this.onDrop({ code: ev.code, reason: ev.reason });
      };
      ws.onerror = () => { /* close follows */ };
    });
  }

  send(m: ClientMsg) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  leave() {
    this.intentional = true;
    this.send({ t: 'leave' });
    this.close();
  }

  close() {
    clearInterval(this.pingTimer);
    if (this.ws) {
      this.intentional = true;
      const ws = this.ws;
      this.ws = null;
      ws.onmessage = null;
      try { ws.close(); } catch { /* ignore */ }
    }
  }

  private ping() {
    this.send({ t: 'ping', c: performance.now(), r: Math.round(this.rtt) });
  }

  private onPong(c: number, s: number) {
    const now = performance.now();
    const rtt = now - c;
    this.rtt = this.rtt ? this.rtt * 0.7 + rtt * 0.3 : rtt;
    const sample = s + rtt / 2 - now;
    if (!this.hasOffset) { this.offset = sample; this.hasOffset = true; }
    else this.offset += (sample - this.offset) * 0.15;
  }
}
