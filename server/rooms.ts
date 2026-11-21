// Room registry: quick play matchmaking, private room codes, cleanup.
import { MATCH } from '../shared/constants';
import { Player, Room, RoomOptions } from './room';

const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export interface ManagerOptions {
  maxRooms: number;
  emptyRoomTtl: number; // seconds
  room: Partial<RoomOptions>;
  rng: () => number;
}

export class RoomManager {
  readonly rooms = new Map<string, Room>();
  readonly opts: ManagerOptions;

  constructor(opts: Partial<ManagerOptions> = {}) {
    this.opts = { maxRooms: 200, emptyRoomTtl: MATCH.emptyRoomTtl, room: {}, rng: Math.random, ...opts };
  }

  private newCode(): string {
    for (;;) {
      let c = '';
      for (let i = 0; i < 5; i++) c += CODE_CHARS[Math.floor(this.opts.rng() * CODE_CHARS.length)];
      if (!this.rooms.has(c)) return c;
    }
  }

  create(isPrivate: boolean, now: number): Room | null {
    if (this.rooms.size >= this.opts.maxRooms) return null;
    const room = new Room(this.newCode(), isPrivate, now, { rng: this.opts.rng, ...this.opts.room });
    this.rooms.set(room.code, room);
    return room;
  }

  /** Busiest public room that still has space, otherwise a new public room. */
  quickPlay(now: number): Room | null {
    let best: Room | null = null;
    for (const r of this.rooms.values()) {
      if (r.isPrivate || r.isFull()) continue;
      if (!best || r.connectedCount > best.connectedCount) best = r;
    }
    return best ?? this.create(false, now);
  }

  get(code: string): Room | undefined {
    return this.rooms.get(code);
  }

  findByToken(token: string): { room: Room; player: Player } | null {
    for (const room of this.rooms.values()) {
      const player = room.findByToken(token);
      if (player) return { room, player };
    }
    return null;
  }

  tick(now: number): void {
    for (const [code, room] of this.rooms) {
      room.tick(now);
      // TTL starts once every slot is gone (incl. reconnect grace) so a room code survives brief gaps
      if (room.size > 0) room.emptySince = null;
      else if (room.emptySince === null) room.emptySince = now;
      if (room.emptySince !== null && now - room.emptySince > this.opts.emptyRoomTtl * 1000) {
        this.rooms.delete(code);
      }
    }
  }

  stats() {
    let players = 0;
    for (const r of this.rooms.values()) players += r.connectedCount;
    return { rooms: this.rooms.size, players };
  }
}
