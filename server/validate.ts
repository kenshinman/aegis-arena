// Incoming message validation + rate limiting. Never trust the client.
import { WEAPONS } from '../shared/constants';
import { ClientMsg, InputTuple, JoinMode } from '../shared/protocol';

const MODES: JoinMode[] = ['quick', 'create', 'join', 'resume'];
export const MAX_INPUTS_PER_MSG = 30;
export const MAX_PITCH = 1.55;

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function parseClientMsg(raw: string): ClientMsg | null {
  if (raw.length > 8192) return null;
  let m: any;
  try { m = JSON.parse(raw); } catch { return null; }
  if (!m || typeof m !== 'object' || typeof m.t !== 'string') return null;
  switch (m.t) {
    case 'hello': {
      if (!isNum(m.v) || typeof m.name !== 'string' || m.name.length > 64) return null;
      if (!MODES.includes(m.mode)) return null;
      if (m.code !== undefined && (typeof m.code !== 'string' || m.code.length > 12)) return null;
      if (m.token !== undefined && (typeof m.token !== 'string' || m.token.length > 64)) return null;
      return { t: 'hello', v: m.v, name: m.name, mode: m.mode, code: m.code, token: m.token };
    }
    case 'in': {
      if (!Array.isArray(m.i) || m.i.length === 0 || m.i.length > MAX_INPUTS_PER_MSG) return null;
      const out: InputTuple[] = [];
      for (const it of m.i) {
        if (!Array.isArray(it) || it.length !== 6 || !it.every(isNum)) return null;
        const [seq, buttons, yaw, pitch, slot, vt] = it as number[];
        if (!Number.isInteger(seq) || seq < 0 || seq > 2 ** 31) return null;
        if (!Number.isInteger(buttons) || buttons < 0 || buttons > 255) return null;
        if (Math.abs(yaw) > 1e4 || !Number.isInteger(slot) || slot < 0 || slot >= WEAPONS.length) return null;
        out.push([seq, buttons, normalizeAngle(yaw), Math.max(-MAX_PITCH, Math.min(MAX_PITCH, pitch)), slot, vt]);
      }
      return { t: 'in', i: out };
    }
    case 'ping':
      if (!isNum(m.c)) return null;
      return { t: 'ping', c: m.c, r: isNum(m.r) ? Math.max(0, Math.min(9999, m.r)) : undefined };
    case 'leave':
      return { t: 'leave' };
    default:
      return null;
  }
}

export function normalizeAngle(a: number): number {
  const TAU = Math.PI * 2;
  a = a % TAU;
  if (a > Math.PI) a -= TAU;
  if (a < -Math.PI) a += TAU;
  return a;
}

/** 1–16 visible characters: letters, digits, spaces and a few symbols. */
export function sanitizeName(raw: string): string | null {
  const cleaned = raw.normalize('NFKC').replace(/[^\p{L}\p{N} _.\-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 16);
  return cleaned.length >= 1 ? cleaned : null;
}

export function normalizeCode(raw: string | undefined): string {
  return (raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

/** Token bucket. */
export class RateLimiter {
  private tokens: number;
  private last: number;
  constructor(private rate: number, private burst: number, now: number) {
    this.tokens = burst;
    this.last = now;
  }
  take(now: number, n = 1): boolean {
    this.tokens = Math.min(this.burst, this.tokens + ((now - this.last) / 1000) * this.rate);
    this.last = now;
    if (this.tokens < n) return false;
    this.tokens -= n;
    return true;
  }
}
